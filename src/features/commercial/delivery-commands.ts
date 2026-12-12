import "server-only";

import { randomUUID } from "node:crypto";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { authorizeBrandActor, authorizeBrandViewer } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { brandDutyAllows } from "../team-access/rules.ts";
import type { DeliveryView, DeliveryWorkspace, RegisterDeliveryInput } from "./delivery-contracts.ts";
import { DeliveryDao } from "./delivery-dao.ts";
import { acceptDelivery, disputeDelivery, registerDeliveryState, type DeliveryState } from "./delivery.ts";

function clock() {
  return new Date().toISOString();
}

function stateOf(delivery: DeliveryView): DeliveryState {
  return { status: delivery.status, disputeReason: delivery.disputeReason };
}

export async function listBrandDeliveries(db: QueryConnection, actorId: string, now = clock()) {
  const dao = new DeliveryDao(db);
  const accessDao = new TeamAccessDao(db);
  const [accessible, archivedOwned] = await Promise.all([
    accessDao.accessibleBrands(actorId, now),
    dao.archivedOwnedBrandIds(actorId),
  ]);
  const readableBrandIds = [...new Set([
    ...accessible.map((row) => row.brandId),
    ...archivedOwned.map((row) => row.id),
  ])];
  const deliveries = await dao.deliveriesForBrands(readableBrandIds);
  return { deliveries };
}

async function buildDeliveryWorkspace(
  db: QueryConnection,
  readableBrandIds: readonly string[],
  writableBrandIds: readonly string[],
  activeLabelIds: readonly string[],
): Promise<DeliveryWorkspace> {
  const dao = new DeliveryDao(db);
  const accessDao = new TeamAccessDao(db);
  const [labels, deliveries, snapshots, exportJobs] = await Promise.all([
    accessDao.brandLabels(activeLabelIds),
    dao.deliveriesForBrands(readableBrandIds),
    dao.snapshotsForBrands(writableBrandIds),
    dao.exportJobsForBrands(writableBrandIds),
  ]);

  const activeNameMap = new Map(labels.map((row) => [row.brandId, row.name]));
  const brands = writableBrandIds.map((id) => ({ id, name: activeNameMap.get(id) ?? id }));
  const brandNames: Record<string, string> = {};
  for (const label of labels) brandNames[label.brandId] = label.name;

  return {
    deliveries,
    brands,
    writableBrandIds: [...writableBrandIds],
    brandNames,
    snapshots,
    exportJobs,
  };
}

export async function loadDeliveryWorkspace(
  db: QueryConnection,
  actorId: string,
  now = clock(),
): Promise<DeliveryWorkspace> {
  const dao = new DeliveryDao(db);
  const accessDao = new TeamAccessDao(db);
  const [accessible, archivedOwned] = await Promise.all([
    accessDao.accessibleBrands(actorId, now),
    dao.archivedOwnedBrandIds(actorId),
  ]);
  const writableBrandIds = accessible
    .filter((row) => brandDutyAllows(row.role, "write"))
    .map((row) => row.brandId);
  const activeLabelIds = accessible.map((row) => row.brandId);
  const readableBrandIds = [...new Set([
    ...activeLabelIds,
    ...archivedOwned.map((row) => row.id),
  ])];

  return buildDeliveryWorkspace(db, readableBrandIds, writableBrandIds, activeLabelIds);
}

export async function loadDeliveryWorkspaceForBrand(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = clock(),
): Promise<DeliveryWorkspace | null> {
  if (!brandIdSchema.safeParse(brandId).success) return null;
  const readScope = await authorizeBrandViewer(db, actorId, brandId, now);
  if (!readScope) return null;
  const writeScope = readScope.role && brandDutyAllows(readScope.role, "write")
    ? await authorizeBrandActor(db, actorId, brandId, "write", now)
    : null;
  const writableBrandIds = writeScope ? [brandId] : [];
  return buildDeliveryWorkspace(db, [brandId], writableBrandIds, [brandId]);
}

export async function readBrandDelivery(
  db: QueryConnection,
  actorId: string,
  deliveryId: string,
  now = clock(),
): Promise<{ error: "NOT_FOUND" } | { delivery: DeliveryView }> {
  const found = await new DeliveryDao(db).deliveryById(deliveryId);
  if (!found) return { error: "NOT_FOUND" };
  const scope = await authorizeBrandActor(db, actorId, found.delivery.brandId, "read", now);
  if (!scope || scope.ownerId !== found.ownerId) return { error: "NOT_FOUND" };
  return { delivery: found.delivery };
}

export async function registerBrandDelivery(
  db: QueryConnection,
  actorId: string,
  input: RegisterDeliveryInput,
  now = clock(),
): Promise<{ error: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" } | { delivery: DeliveryView }> {
  const state = registerDeliveryState();
  if (state.status !== "pending" || state.disputeReason !== null) return { error: "INVALID_INPUT" };

  const writeScope = await authorizeBrandActor(db, actorId, input.brandId, "write", now);
  if (!writeScope) {
    const readScope = await authorizeBrandActor(db, actorId, input.brandId, "read", now);
    return { error: readScope && readScope.role === "read_only" ? "FORBIDDEN" : "NOT_FOUND" };
  }

  const snapshotId = input.snapshotId ?? null;
  const exportJobId = input.exportJobId ?? null;
  const dao = new DeliveryDao(db);
  const id = randomUUID();
  const inserted = await dao.insertForBrand({
    id,
    brandId: input.brandId,
    ownerId: writeScope.ownerId,
    title: input.title,
    snapshotId,
    exportJobId,
    state,
    createdAt: now,
  });
  if (!inserted) return { error: "NOT_FOUND" };

  if (snapshotId !== null || exportJobId !== null) {
    const created = await dao.deliveryById(id);
    if (created) return { delivery: created.delivery };
  }

  return {
    delivery: {
      id,
      brandId: input.brandId,
      title: input.title,
      snapshotId: null,
      exportJobId: null,
      snapshot: null,
      exportJob: null,
      status: state.status,
      disputeReason: state.disputeReason,
      createdAt: now,
    },
  };
}

async function applyTransition(
  db: QueryConnection,
  actorId: string,
  deliveryId: string,
  decide: (current: DeliveryState) => { ok: true; state: DeliveryState } | { ok: false; error: "CONFLICT" },
  now = clock(),
): Promise<{ error: "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" } | { delivery: DeliveryView }> {
  const dao = new DeliveryDao(db);
  const found = await dao.deliveryById(deliveryId);
  if (!found) return { error: "NOT_FOUND" };

  const writeScope = await authorizeBrandActor(db, actorId, found.delivery.brandId, "write", now);
  if (!writeScope) {
    const readScope = await authorizeBrandActor(db, actorId, found.delivery.brandId, "read", now);
    return {
      error: readScope && readScope.ownerId === found.ownerId && readScope.role === "read_only"
        ? "FORBIDDEN"
        : "NOT_FOUND",
    };
  }
  if (writeScope.ownerId !== found.ownerId) return { error: "NOT_FOUND" };

  const decision = decide(stateOf(found.delivery));
  if (!decision.ok) return { error: "CONFLICT" };
  const updated = await dao.applyAllowedTransition(deliveryId, found.delivery.brandId, found.ownerId, decision.state);
  if (updated) return { delivery: updated };
  const again = await dao.deliveryById(deliveryId);
  return again ? { error: "CONFLICT" } : { error: "NOT_FOUND" };
}

export function acceptBrandDelivery(db: QueryConnection, actorId: string, deliveryId: string, now = clock()) {
  return applyTransition(db, actorId, deliveryId, acceptDelivery, now);
}

export function disputeBrandDelivery(
  db: QueryConnection,
  actorId: string,
  deliveryId: string,
  reason: string,
  now = clock(),
) {
  return applyTransition(db, actorId, deliveryId, (current) => disputeDelivery(current, reason), now);
}
