import "server-only";

import { randomUUID } from "node:crypto";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { authorizeBrandActor, authorizeBrandViewer } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { brandDutyAllows } from "../team-access/rules.ts";
import type {
  EntitlementView,
  EntitlementWorkspace,
  RecordUsageInput,
  RegisterEntitlementInput,
  ReviseEntitlementInput,
  UsageView,
} from "./entitlement-contracts.ts";
import { EntitlementDao } from "./entitlement-dao.ts";

function clock() {
  return new Date().toISOString();
}

export async function listServiceEntitlements(
  db: QueryConnection,
  actorId: string,
  now = clock(),
  brandId?: string,
): Promise<{ error: "NOT_FOUND" } | { entitlements: EntitlementView[] }> {
  const dao = new EntitlementDao(db);
  if (brandId !== undefined) {
    const scope = await authorizeBrandViewer(db, actorId, brandId, now);
    if (!scope) return { error: "NOT_FOUND" };
    return { entitlements: await dao.entitlementsForBrands([brandId]) };
  }
  const accessDao = new TeamAccessDao(db);
  const [accessible, archivedOwned] = await Promise.all([
    accessDao.accessibleBrands(actorId, now),
    dao.archivedOwnedBrandIds(actorId),
  ]);
  const readableBrandIds = [...new Set([
    ...accessible.map((row) => row.brandId),
    ...archivedOwned.map((row) => row.id),
  ])];
  const entitlements = await dao.entitlementsForBrands(readableBrandIds);
  return { entitlements };
}

async function buildEntitlementWorkspace(
  db: QueryConnection,
  readableBrandIds: readonly string[],
  writableBrandIds: readonly string[],
  activeLabelIds: readonly string[],
): Promise<EntitlementWorkspace> {
  const dao = new EntitlementDao(db);
  const accessDao = new TeamAccessDao(db);
  const [labels, entitlements] = await Promise.all([
    accessDao.brandLabels(activeLabelIds),
    dao.entitlementsForBrands(readableBrandIds),
  ]);
  const activeNameMap = new Map(labels.map((row) => [row.brandId, row.name]));
  const brands = writableBrandIds.map((id) => ({ id, name: activeNameMap.get(id) ?? id }));
  const brandNames: Record<string, string> = {};
  for (const label of labels) brandNames[label.brandId] = label.name;
  return {
    entitlements,
    brands,
    writableBrandIds: [...writableBrandIds],
    brandNames,
  };
}

export async function loadEntitlementWorkspace(
  db: QueryConnection,
  actorId: string,
  now = clock(),
): Promise<EntitlementWorkspace> {
  const dao = new EntitlementDao(db);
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
  return buildEntitlementWorkspace(db, readableBrandIds, writableBrandIds, activeLabelIds);
}

export async function loadEntitlementWorkspaceForBrand(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = clock(),
): Promise<EntitlementWorkspace | null> {
  if (!brandIdSchema.safeParse(brandId).success) return null;
  const readScope = await authorizeBrandViewer(db, actorId, brandId, now);
  if (!readScope) return null;
  const writeScope = readScope.role && brandDutyAllows(readScope.role, "write")
    ? await authorizeBrandActor(db, actorId, brandId, "write", now)
    : null;
  const writableBrandIds = writeScope ? [brandId] : [];
  return buildEntitlementWorkspace(db, [brandId], writableBrandIds, [brandId]);
}

export async function readServiceEntitlement(
  db: QueryConnection,
  actorId: string,
  entitlementId: string,
  now = clock(),
): Promise<{ error: "NOT_FOUND" } | { entitlement: EntitlementView }> {
  const found = await new EntitlementDao(db).entitlementById(entitlementId);
  if (!found) return { error: "NOT_FOUND" };
  const scope = await authorizeBrandActor(db, actorId, found.entitlement.brandId, "read", now);
  if (!scope || scope.ownerId !== found.ownerId) return { error: "NOT_FOUND" };
  return { entitlement: found.entitlement };
}

export async function registerServiceEntitlement(
  db: QueryConnection,
  actorId: string,
  input: RegisterEntitlementInput,
  now = clock(),
): Promise<{ error: "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" } | { entitlement: EntitlementView }> {
  const writeScope = await authorizeBrandActor(db, actorId, input.brandId, "write", now);
  if (!writeScope) {
    const readScope = await authorizeBrandActor(db, actorId, input.brandId, "read", now);
    return { error: readScope && readScope.role === "read_only" ? "FORBIDDEN" : "NOT_FOUND" };
  }

  const id = randomUUID();
  const saved = await new EntitlementDao(db).insertRegistered({
    id,
    brandId: input.brandId,
    ownerId: writeScope.ownerId,
    kind: input.kind,
    monitoringQuota: input.monitoringQuota,
    contentQuota: input.contentQuota,
    laborQuota: input.laborQuota,
    createdAt: now,
  });
  if (saved === "CONFLICT") return { error: "CONFLICT" };
  if (!saved) return { error: "NOT_FOUND" };
  return { entitlement: saved };
}

async function authorizeExistingEntitlementWrite(
  db: QueryConnection,
  actorId: string,
  entitlementId: string,
  now: string,
): Promise<{ error: "FORBIDDEN" | "NOT_FOUND" } | { ownerId: string }> {
  const dao = new EntitlementDao(db);
  const found = await dao.entitlementById(entitlementId);
  if (!found) return { error: "NOT_FOUND" };

  const writeScope = await authorizeBrandActor(db, actorId, found.entitlement.brandId, "write", now);
  if (!writeScope) {
    const readScope = await authorizeBrandActor(db, actorId, found.entitlement.brandId, "read", now);
    return {
      error: readScope && readScope.ownerId === found.ownerId && readScope.role === "read_only"
        ? "FORBIDDEN"
        : "NOT_FOUND",
    };
  }
  if (writeScope.ownerId !== found.ownerId) return { error: "NOT_FOUND" };
  return { ownerId: found.ownerId };
}

export async function reviseServiceEntitlement(
  db: QueryConnection,
  actorId: string,
  entitlementId: string,
  input: ReviseEntitlementInput,
  now = clock(),
): Promise<{ error: "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" } | { entitlement: EntitlementView }> {
  const gate = await authorizeExistingEntitlementWrite(db, actorId, entitlementId, now);
  if ("error" in gate) return gate;

  const id = randomUUID();
  const saved = await new EntitlementDao(db).insertRevision({
    id,
    sourceId: entitlementId,
    ownerId: gate.ownerId,
    kind: input.kind,
    monitoringQuota: input.monitoringQuota,
    contentQuota: input.contentQuota,
    laborQuota: input.laborQuota,
    createdAt: now,
  });
  if (saved === "CONFLICT") return { error: "CONFLICT" };
  if (!saved) return { error: "NOT_FOUND" };
  return { entitlement: saved };
}

export async function recordEntitlementUsage(
  db: QueryConnection,
  actorId: string,
  entitlementId: string,
  input: RecordUsageInput,
  now = clock(),
): Promise<{ error: "FORBIDDEN" | "NOT_FOUND" } | { usage: UsageView }> {
  const gate = await authorizeExistingEntitlementWrite(db, actorId, entitlementId, now);
  if ("error" in gate) return gate;

  const saved = await new EntitlementDao(db).insertUsage({
    id: randomUUID(),
    entitlementId,
    ownerId: gate.ownerId,
    kind: input.kind,
    quantity: input.quantity,
    createdAt: now,
  });
  if (!saved) return { error: "NOT_FOUND" };
  return { usage: saved };
}
