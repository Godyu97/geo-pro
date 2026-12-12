import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { authorizeBrandActor, authorizeBrandViewer, workspaceBrandViewer, type BrandScope } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { brandDutyAllows } from "../team-access/rules.ts";
import { notifyNext } from "../external-connections/rules.ts";
import {
  registerNotificationEndpointSchema,
  requestNotificationDeliverySchema,
  type NotificationDeliveryView,
  type NotificationEndpointList,
  type NotificationEndpointView,
} from "./contracts.ts";
import {
  NotificationEndpointDao,
  type NotificationDeliveryRecord,
  type NotificationEndpointRecord,
} from "./dao.ts";
import { classifyNoticeBody } from "./rules.ts";

type Clock = () => string;
type EndpointResult = { endpoint: NotificationEndpointView } | { error: "NOT_FOUND" | "FORBIDDEN" | "INVALID_INPUT" };
type DeliveryResult = { endpoint: NotificationEndpointView; delivery: NotificationDeliveryView } | Extract<EndpointResult, { error: string }>;
type WriteScope = { scope: BrandScope } | { error: "FORBIDDEN" | "NOT_FOUND" };
type EndpointWriteOptions = { brandId?: string; clock?: Clock };

const systemClock: Clock = () => new Date().toISOString();

function bit(value: boolean): 0 | 1 {
  return value ? 1 : 0;
}

function toDelivery(row: NotificationDeliveryRecord): NotificationDeliveryView {
  return {
    id: row.id,
    mode: "local_receipt",
    sent: row.sent === 1,
    bodyHasCustomerText: row.bodyHasCustomerText === 1,
    bodyHash: row.bodyHash,
    createdAt: row.createdAt,
  };
}

function toEndpoint(row: NotificationEndpointRecord, deliveries: readonly NotificationDeliveryRecord[]): NotificationEndpointView {
  return {
    id: row.id,
    mode: "local_receipt",
    brandId: row.brandId,
    label: row.label,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deliveries: deliveries.filter((delivery) => delivery.endpointId === row.id).map(toDelivery),
  };
}

export async function listNotificationEndpoints(
  db: DatabaseConnection,
  actorId: string,
  requestedBrandId?: string,
): Promise<NotificationEndpointList | { error: "NOT_FOUND" }> {
  return db.transaction(async (tx) => {
    const now = systemClock();
    const scope = await workspaceBrandViewer(tx, actorId, requestedBrandId, now);
    if (!scope) {
      if (requestedBrandId) return { error: "NOT_FOUND" };
      return { brandId: null, brands: [], canWrite: false, endpoints: [] };
    }

    const access = new TeamAccessDao(tx);
    const accessible = await access.accessibleBrands(actorId, now);
    const ids = [...new Set([scope.brandId, ...accessible.map((brand) => brand.brandId)])];
    const labels = new Map((await access.brandLabels(ids)).map((brand) => [brand.brandId, brand.name]));
    const brands = ids.map((id) => ({ id, name: labels.get(id) ?? id }));
    const canWrite = !scope.isPlatformAdmin && Boolean(await authorizeBrandActor(tx, actorId, scope.brandId, "write", now));

    const dao = new NotificationEndpointDao(tx);
    const endpoints = await dao.endpointsForBrand(scope);
    const deliveries = await dao.deliveriesForEndpoints(scope, endpoints.map((row) => row.id));
    return { brandId: scope.brandId, brands, canWrite, endpoints: endpoints.map((row) => toEndpoint(row, deliveries)) };
  });
}

async function endpointScope(
  db: QueryConnection, dao: NotificationEndpointDao, actorId: string, endpointId: string, requestedBrandId?: string,
) {
  // Existing endpoint URLs can infer the brand from the endpoint ID, then check the same permissions.
  const brandId = requestedBrandId ?? await dao.endpointBrandId(endpointId);
  return brandId ? authorizeBrandActor(db, actorId, brandId, "read") : null;
}

export async function getNotificationEndpoint(
  db: DatabaseConnection, actorId: string, endpointId: string, requestedBrandId?: string,
): Promise<EndpointResult> {
  return db.transaction(async (tx) => {
    const dao = new NotificationEndpointDao(tx);
    // Cross-group access requires an explicit brand. Legacy links stay limited to brand actors.
    const scope = requestedBrandId
      ? await authorizeBrandViewer(tx, actorId, requestedBrandId)
      : await endpointScope(tx, dao, actorId, endpointId);
    if (!scope) return { error: "NOT_FOUND" };
    const endpoint = await dao.endpoint(scope, endpointId);
    if (!endpoint) return { error: "NOT_FOUND" };
    const deliveries = await dao.deliveriesForEndpoint(scope, endpoint.id);
    return { endpoint: toEndpoint(endpoint, deliveries) };
  });
}

async function resolveWriteScope(tx: QueryConnection, actorId: string, readScope: BrandScope): Promise<WriteScope> {
  const scope = await authorizeBrandActor(tx, actorId, readScope.brandId, "write");
  if (scope?.ownerId === readScope.ownerId) return { scope };
  const readable = await authorizeBrandActor(tx, actorId, readScope.brandId, "read");
  return { error: readable?.ownerId === readScope.ownerId ? "FORBIDDEN" as const : "NOT_FOUND" as const };
}

export async function registerNotificationEndpoint(
  db: DatabaseConnection,
  actorId: string,
  input: unknown,
  clock: Clock = systemClock,
): Promise<EndpointResult> {
  const parsed = registerNotificationEndpointSchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_INPUT" };
  return db.transaction(async (tx) => {
    const readScope = await authorizeBrandActor(tx, actorId, parsed.data.brandId, "read");
    if (!readScope) return { error: "NOT_FOUND" };
    if (!brandDutyAllows(readScope.role, "write")) return { error: "FORBIDDEN" };
    await new TeamAccessDao(tx).lockBrandActor(actorId, readScope.brandId);
    const access = await resolveWriteScope(tx, actorId, readScope);
    if ("error" in access) return access;
    const { ownerId, brandId } = access.scope;
    const now = clock();
    const row: NotificationEndpointRecord = {
      id: randomUUID(),
      brandId,
      ownerId,
      label: parsed.data.label,
      status: "verified",
      createdAt: now,
      updatedAt: now,
    };
    await new NotificationEndpointDao(tx).insertEndpoint(row);
    return { endpoint: toEndpoint(row, []) };
  });
}

async function lockEndpointForWrite(
  tx: QueryConnection, dao: NotificationEndpointDao, actorId: string, endpointId: string, brandId?: string,
): Promise<{ scope: BrandScope; endpoint: NotificationEndpointRecord } | Extract<WriteScope, { error: string }>> {
  const readScope = await endpointScope(tx, dao, actorId, endpointId, brandId);
  if (!readScope) return { error: "NOT_FOUND" as const };
  if (!brandDutyAllows(readScope.role, "write")) {
    const endpoint = await dao.endpoint(readScope, endpointId);
    return { error: endpoint ? "FORBIDDEN" as const : "NOT_FOUND" as const };
  }
  await new TeamAccessDao(tx).lockBrandActor(actorId, readScope.brandId);
  const endpoint = await dao.endpoint(readScope, endpointId, true);
  if (!endpoint) return { error: "NOT_FOUND" as const };
  const access = await resolveWriteScope(tx, actorId, readScope);
  if ("error" in access) return access;
  return { scope: access.scope, endpoint };
}

export async function revokeNotificationEndpoint(
  db: DatabaseConnection,
  actorId: string,
  endpointId: string,
  { brandId, clock = systemClock }: EndpointWriteOptions = {},
): Promise<EndpointResult> {
  return db.transaction(async (tx) => {
    const dao = new NotificationEndpointDao(tx);
    const access = await lockEndpointForWrite(tx, dao, actorId, endpointId, brandId);
    if ("error" in access) return access;
    const { endpoint: current, scope } = access;
    if (current.status === "revoked") {
      const deliveries = await dao.deliveriesForEndpoint(scope, current.id);
      return { endpoint: toEndpoint(current, deliveries) };
    }
    const now = clock();
    const saved = await dao.markRevoked(scope, current.id, now);
    if (!saved) return { error: "NOT_FOUND" };
    const deliveries = await dao.deliveriesForEndpoint(scope, current.id);
    return { endpoint: toEndpoint({ ...current, status: "revoked", updatedAt: now }, deliveries) };
  });
}

export async function requestNotificationDelivery(
  db: DatabaseConnection,
  actorId: string,
  endpointId: string,
  input: unknown,
  { brandId, clock = systemClock }: EndpointWriteOptions = {},
): Promise<DeliveryResult> {
  const parsed = requestNotificationDeliverySchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_INPUT" };
  return db.transaction(async (tx) => {
    const dao = new NotificationEndpointDao(tx);
    const access = await lockEndpointForWrite(tx, dao, actorId, endpointId, brandId);
    if ("error" in access) return access;
    const { endpoint, scope } = access;
    const classified = classifyNoticeBody(parsed.data.body);
    const decision = notifyNext({
      revoked: endpoint.status === "revoked",
      bodyHasCustomerText: classified.bodyHasCustomerText,
    });
    const delivery: NotificationDeliveryRecord = {
      id: randomUUID(),
      endpointId: endpoint.id,
      brandId: scope.brandId,
      ownerId: scope.ownerId,
      sent: bit(decision.send && !decision.historyDeleted),
      bodyHasCustomerText: bit(classified.bodyHasCustomerText),
      bodyHash: classified.bodyHash,
      createdAt: clock(),
    };
    await dao.insertDelivery(delivery);
    const deliveries = await dao.deliveriesForEndpoint(scope, endpoint.id);
    return { endpoint: toEndpoint(endpoint, deliveries), delivery: toDelivery(delivery) };
  });
}
