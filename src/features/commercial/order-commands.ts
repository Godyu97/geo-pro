import "server-only";

import { randomUUID } from "node:crypto";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { authorizeBrandActor, authorizeBrandViewer } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { brandDutyAllows } from "../team-access/rules.ts";
import { recordOrder } from "./billing.ts";
import type { OrderView, OrderWorkspace, RegisterOrderInput } from "./order-contracts.ts";
import { OrderDao } from "./order-dao.ts";

function clock() {
  return new Date().toISOString();
}

export async function listServiceOrders(
  db: QueryConnection,
  actorId: string,
  now = clock(),
  brandId?: string,
): Promise<{ error: "NOT_FOUND" } | { orders: OrderView[] }> {
  const dao = new OrderDao(db);
  if (brandId !== undefined) {
    const scope = await authorizeBrandViewer(db, actorId, brandId, now);
    if (!scope) return { error: "NOT_FOUND" };
    return { orders: await dao.ordersForBrands([brandId]) };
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
  const orders = await dao.ordersForBrands(readableBrandIds);
  return { orders };
}

async function buildOrderWorkspace(
  db: QueryConnection,
  readableBrandIds: readonly string[],
  writableBrandIds: readonly string[],
  activeLabelIds: readonly string[],
): Promise<OrderWorkspace> {
  const dao = new OrderDao(db);
  const accessDao = new TeamAccessDao(db);
  const [labels, orders] = await Promise.all([
    accessDao.brandLabels(activeLabelIds),
    dao.ordersForBrands(readableBrandIds),
  ]);
  const activeNameMap = new Map(labels.map((row) => [row.brandId, row.name]));
  const brands = writableBrandIds.map((id) => ({ id, name: activeNameMap.get(id) ?? id }));
  const brandNames: Record<string, string> = {};
  for (const label of labels) brandNames[label.brandId] = label.name;
  return { orders, brands, brandNames };
}

export async function loadOrderWorkspace(
  db: QueryConnection,
  actorId: string,
  now = clock(),
): Promise<OrderWorkspace> {
  const dao = new OrderDao(db);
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
  return buildOrderWorkspace(db, readableBrandIds, writableBrandIds, activeLabelIds);
}

export async function loadOrderWorkspaceForBrand(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = clock(),
): Promise<OrderWorkspace | null> {
  if (!brandIdSchema.safeParse(brandId).success) return null;
  const readScope = await authorizeBrandViewer(db, actorId, brandId, now);
  if (!readScope) return null;
  const writeScope = readScope.role && brandDutyAllows(readScope.role, "write")
    ? await authorizeBrandActor(db, actorId, brandId, "write", now)
    : null;
  const writableBrandIds = writeScope ? [brandId] : [];
  return buildOrderWorkspace(db, [brandId], writableBrandIds, [brandId]);
}

export async function readServiceOrder(
  db: QueryConnection,
  actorId: string,
  orderId: string,
  now = clock(),
): Promise<{ error: "NOT_FOUND" } | { order: OrderView }> {
  const found = await new OrderDao(db).orderById(orderId);
  if (!found) return { error: "NOT_FOUND" };
  const scope = await authorizeBrandActor(db, actorId, found.order.brandId, "read", now);
  if (!scope || scope.ownerId !== found.ownerId) return { error: "NOT_FOUND" };
  return { order: found.order };
}

export async function registerServiceOrder(
  db: QueryConnection,
  actorId: string,
  input: RegisterOrderInput,
  now = clock(),
): Promise<{ error: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" } | { order: OrderView }> {
  const decision = recordOrder({ paymentConnected: false, quoted: input.quoted });
  if (decision.state !== "draft" && decision.state !== "awaiting_payment") return { error: "INVALID_INPUT" };

  const writeScope = await authorizeBrandActor(db, actorId, input.brandId, "write", now);
  if (!writeScope) {
    const readScope = await authorizeBrandActor(db, actorId, input.brandId, "read", now);
    return { error: readScope && readScope.role === "read_only" ? "FORBIDDEN" : "NOT_FOUND" };
  }

  const quoted = input.quoted ? 1 : 0;
  const id = randomUUID();
  const inserted = await new OrderDao(db).insertForOwner({
    id,
    brandId: input.brandId,
    ownerId: writeScope.ownerId,
    quoted,
    status: decision.state,
    amount: input.amount,
    currency: input.currency,
    createdAt: now,
  });
  if (!inserted) return { error: "NOT_FOUND" };
  return {
    order: {
      id,
      brandId: input.brandId,
      quoted,
      status: decision.state,
      paid: 0,
      amount: input.amount,
      currency: input.currency,
      createdAt: now,
    },
  };
}
