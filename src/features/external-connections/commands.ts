import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { BrandDao } from "../brands/dao.ts";
import { authorizeBrandActor, authorizeBrandViewer } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import type {
  ExternalActionView,
  ExternalConnectionList,
  ExternalConnectionView,
  ExternalConnectionWorkspace,
  RegisterConnectionInput,
  RetryActionInput,
  SubmitActionInput,
  UpdateConnectionInput,
} from "./contracts.ts";
import {
  ExternalConnectionDao,
  type ExternalActionInsert,
  type ExternalActionRecord,
  type ExternalConnectionRecord,
} from "./dao.ts";
import { receiptEffect, requestPublish, retryAction, type ConnectionScope } from "./rules.ts";

type Clock = () => string;
type ActionResult = { connection: ExternalConnectionView } | { error: "NOT_FOUND" | "FORBIDDEN" | "INVALID_INPUT" | "REVOKED" | "CONFLICT" };
type RegisterResult = { connection: ExternalConnectionView } | { error: "NOT_FOUND" | "FORBIDDEN" };
type BrandListResult = { connections: ExternalConnectionView[] } | { error: "NOT_FOUND" };
type StoredOutcome = Pick<ExternalActionInsert, "status" | "receiptKind" | "effectiveAt">;

const systemClock: Clock = () => new Date().toISOString();

function bit(value: boolean): 0 | 1 {
  return value ? 1 : 0;
}

function scopesOf(row: Pick<ExternalConnectionRecord, "canRead" | "canDraft" | "canPublish">): ConnectionScope[] {
  const scopes: ConnectionScope[] = [];
  if (row.canRead === 1) scopes.push("read");
  if (row.canDraft === 1) scopes.push("draft");
  if (row.canPublish === 1) scopes.push("publish");
  return scopes;
}

function toAction(connection: ExternalConnectionRecord, row: ExternalActionRecord): ExternalActionView {
  const decision = requestPublish({ scopes: scopesOf(connection), confirmed: row.confirmed === 1 });
  const effect = row.receiptKind ? receiptEffect(row.receiptKind) : { interventionEffective: false };
  return {
    id: row.id,
    idempotencyKey: row.idempotencyKey,
    confirmed: row.confirmed === 1,
    status: row.status,
    receiptKind: row.receiptKind,
    effectiveAt: row.effectiveAt,
    reason: decision.accepted ? "ok" : decision.reason,
    countsAsPublic: decision.countsAsPublic,
    interventionEffective: decision.accepted && effect.interventionEffective && row.effectiveAt !== null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toConnection(row: ExternalConnectionRecord, actions: readonly ExternalActionRecord[]): ExternalConnectionView {
  return {
    id: row.id,
    brandId: row.brandId,
    label: row.label,
    canRead: row.canRead === 1,
    canDraft: row.canDraft === 1,
    canPublish: row.canPublish === 1,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    actions: actions.filter((action) => action.connectionId === row.id).map((action) => toAction(row, action)),
  };
}

function acceptedOutcome(input: Pick<SubmitActionInput, "remoteState" | "receiptKind" | "effectiveAt">): StoredOutcome | { error: "INVALID_INPUT" } {
  if (input.remoteState === null || input.remoteState === "unknown" || input.remoteState === "failed") {
    if (input.receiptKind !== null || input.effectiveAt !== null) return { error: "INVALID_INPUT" };
    return { status: input.remoteState ?? "confirmed", receiptKind: null, effectiveAt: null };
  }
  if (input.receiptKind === "draft_created" && input.effectiveAt === null) {
    return { status: "acknowledged", receiptKind: "draft_created", effectiveAt: null };
  }
  if (input.receiptKind === "public_url" && input.effectiveAt !== null) {
    return { status: "acknowledged", receiptKind: "public_url", effectiveAt: input.effectiveAt };
  }
  if (input.receiptKind === null && input.effectiveAt === null) {
    return { status: "acknowledged", receiptKind: null, effectiveAt: null };
  }
  return { error: "INVALID_INPUT" };
}

async function authorizeBrandManage(tx: QueryConnection, actorId: string, brandId: string) {
  const viewer = await authorizeBrandActor(tx, actorId, brandId, "read");
  if (!viewer) return { error: "NOT_FOUND" } as const;
  if (viewer.role !== "owner" || viewer.delegated) return { error: "FORBIDDEN" } as const;

  // Recheck the active brand and grant after locking, before any connection or action write.
  await new TeamAccessDao(tx).lockBrandGrant(actorId, brandId);
  const scope = await authorizeBrandActor(tx, actorId, brandId, "write");
  if (!scope || scope.ownerId !== viewer.ownerId) return { error: "NOT_FOUND" } as const;
  if (scope.role !== "owner" || scope.delegated) return { error: "FORBIDDEN" } as const;
  return scope;
}

async function connectionForManagement(
  tx: QueryConnection,
  dao: ExternalConnectionDao,
  actorId: string,
  connectionId: string,
) {
  const identity = await dao.connectionIdentity(connectionId);
  if (!identity) return { error: "NOT_FOUND" } as const;
  const scope = await authorizeBrandManage(tx, actorId, identity.brandId);
  if ("error" in scope) return scope;
  if (scope.ownerId !== identity.ownerId) return { error: "NOT_FOUND" } as const;
  const connection = await dao.connectionForOwner(scope.ownerId, connectionId, true);
  if (!connection || connection.brandId !== scope.brandId) return { error: "NOT_FOUND" } as const;
  return { connection, ownerId: scope.ownerId };
}

export async function listExternalConnectionsWorkspace(
  db: DatabaseConnection,
  actorId: string,
  requestedBrandId?: string,
  now = systemClock(),
): Promise<ExternalConnectionWorkspace | { error: "NOT_FOUND" }> {
  return db.transaction(async (tx) => {
    const dao = new ExternalConnectionDao(tx);
    let scopes: { ownerId: string; brandId: string; canManage: boolean }[];
    if (requestedBrandId === undefined) {
      // A platform role alone must never enumerate other groups' connections.
      const accessible = await new TeamAccessDao(tx).accessibleBrands(actorId, now);
      scopes = accessible.map((row) => ({ ...row, canManage: row.role === "owner" && !row.delegated }));
    } else {
      if (!brandIdSchema.safeParse(requestedBrandId).success) return { error: "NOT_FOUND" as const };
      const scope = await authorizeBrandViewer(tx, actorId, requestedBrandId, now);
      if (!scope) return { error: "NOT_FOUND" as const };
      const brand = await new BrandDao(tx).owned(scope.ownerId, scope.brandId);
      if (!brand) return { error: "NOT_FOUND" as const };
      const canManage = brand.status === "active" && scope.role === "owner" && !scope.isPlatformAdmin && !scope.delegated;
      scopes = [{ ...scope, canManage }];
    }

    const connections = await dao.connectionsForScopes(scopes);
    const actions = await dao.actionsForScopedConnections(connections);
    return {
      brands: scopes.filter((row) => row.canManage).map(({ brandId }) => ({ id: brandId })),
      readableBrandIds: scopes.map(({ brandId }) => brandId),
      connections: connections.map((row) => toConnection(row, actions)),
    };
  });
}

export async function listExternalConnections(db: DatabaseConnection, actorId: string): Promise<ExternalConnectionList> {
  const result = await listExternalConnectionsWorkspace(db, actorId);
  if ("error" in result) return { brands: [], connections: [] };
  return { brands: result.brands, connections: result.connections };
}

export async function listBrandConnections(db: DatabaseConnection, actorId: string, brandId: string): Promise<BrandListResult> {
  const result = await listExternalConnectionsWorkspace(db, actorId, brandId);
  return "error" in result ? result : { connections: result.connections };
}

export async function readExternalActionTargets(db: QueryConnection, actorId: string, brandId: string) {
  const scope = await authorizeBrandActor(db, actorId, brandId, "write");
  if (!scope) return null;
  const rows = await new ExternalConnectionDao(db).connectionsForBrand(scope.ownerId, brandId);
  return {
    canManage: scope.role === "owner",
    targets: rows.map(({ id, label, status, canDraft, canPublish }) => ({
      id, label, status, canDraft: canDraft === 1, canPublish: canPublish === 1,
    })),
  };
}

export async function getExternalConnection(
  db: DatabaseConnection,
  actorId: string,
  connectionId: string,
  requestedBrandId?: string,
): Promise<ActionResult> {
  return db.transaction(async (tx) => {
    const dao = new ExternalConnectionDao(tx);
    const identity = await dao.connectionIdentity(connectionId);
    if (!identity || (requestedBrandId !== undefined && identity.brandId !== requestedBrandId)) {
      return { error: "NOT_FOUND" as const };
    }
    const scope = requestedBrandId !== undefined
      ? await authorizeBrandViewer(tx, actorId, identity.brandId)
      : await authorizeBrandActor(tx, actorId, identity.brandId, "read");
    if (!scope || scope.ownerId !== identity.ownerId) return { error: "NOT_FOUND" as const };
    const connection = await dao.connectionForOwner(scope.ownerId, connectionId, false);
    if (!connection || connection.brandId !== scope.brandId) return { error: "NOT_FOUND" as const };
    const actions = await dao.actionsForConnection(scope.ownerId, connection.id);
    return { connection: toConnection(connection, actions) };
  });
}

export async function registerExternalConnection(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterConnectionInput,
  clock: Clock = systemClock,
): Promise<RegisterResult> {
  return db.transaction(async (tx) => {
    const scope = await authorizeBrandManage(tx, actorId, input.brandId);
    if ("error" in scope) return scope;
    const now = clock();
    const row: ExternalConnectionRecord = {
      id: randomUUID(),
      brandId: input.brandId,
      ownerId: scope.ownerId,
      label: input.label,
      canRead: bit(input.canRead),
      canDraft: bit(input.canDraft),
      canPublish: bit(input.canPublish),
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
    await new ExternalConnectionDao(tx).insertConnection(row);
    return { connection: toConnection(row, []) };
  });
}

export async function updateExternalConnection(
  db: DatabaseConnection,
  actorId: string,
  input: UpdateConnectionInput,
  clock: Clock = systemClock,
): Promise<ActionResult> {
  return db.transaction(async (tx) => {
    const dao = new ExternalConnectionDao(tx);
    const access = await connectionForManagement(tx, dao, actorId, input.id);
    if ("error" in access) return access;
    const { connection: current, ownerId } = access;
    if (current.status === input.status) {
      const actions = await dao.actionsForConnection(ownerId, current.id);
      return { connection: toConnection(current, actions) };
    }
    if (input.status === "verified" && current.status !== "pending") return { error: "CONFLICT" as const };
    const now = clock();
    const saved = input.status === "verified"
      ? await dao.markVerified(ownerId, current.id, now)
      : await dao.markRevoked(ownerId, current.id, now);
    if (!saved) return { error: "CONFLICT" as const };
    const actions = await dao.actionsForConnection(ownerId, current.id);
    return { connection: toConnection({ ...current, status: input.status, updatedAt: now }, actions) };
  });
}

export async function submitExternalAction(
  db: DatabaseConnection,
  actorId: string,
  connectionId: string,
  input: SubmitActionInput,
  clock: Clock = systemClock,
): Promise<ActionResult> {
  return db.transaction(async (tx) => {
    const dao = new ExternalConnectionDao(tx);
    const access = await connectionForManagement(tx, dao, actorId, connectionId);
    if ("error" in access) return access;
    const { connection, ownerId } = access;
    const existing = await dao.actionByKey(ownerId, connection.id, input.idempotencyKey, true);
    if (existing && (existing.status === "acknowledged" || existing.status === "unknown")) {
      const decision = retryAction({ state: existing.status, sameKey: true });
      if (!decision.reconcile || decision.submit) return { error: "CONFLICT" as const };
      const now = clock();
      const saved = await dao.reconcile(ownerId, existing.id, now);
      if (!saved) return { error: "NOT_FOUND" as const };
      const actions = await dao.actionsForConnection(ownerId, connection.id);
      return { connection: toConnection(connection, actions) };
    }
    if (existing?.status === "reconciled") {
      const actions = await dao.actionsForConnection(ownerId, connection.id);
      return { connection: toConnection(connection, actions) };
    }
    if (connection.status === "revoked") return { error: "REVOKED" as const };
    const publish = requestPublish({ scopes: scopesOf(connection), confirmed: input.confirmed });
    const now = clock();
    if (!publish.accepted) {
      const confirmed = bit(input.confirmed);
      if (existing) {
        const saved = await dao.writeRefusal(ownerId, existing.id, confirmed, now);
        if (!saved) return { error: "NOT_FOUND" as const };
      } else {
        await dao.insertAction({
          id: randomUUID(),
          connectionId: connection.id,
          brandId: connection.brandId,
          ownerId,
          idempotencyKey: input.idempotencyKey,
          confirmed,
          status: "failed",
          receiptKind: null,
          effectiveAt: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      const actions = await dao.actionsForConnection(ownerId, connection.id);
      return { connection: toConnection(connection, actions) };
    }
    const outcome = acceptedOutcome(input);
    if ("error" in outcome) return outcome;
    if (existing) {
      const saved = await dao.writeOutcome(ownerId, existing.id, outcome, now);
      if (!saved) return { error: "NOT_FOUND" as const };
    } else {
      await dao.insertAction({
        id: randomUUID(),
        connectionId: connection.id,
        brandId: connection.brandId,
        ownerId,
        idempotencyKey: input.idempotencyKey,
        confirmed: 1,
        status: outcome.status,
        receiptKind: outcome.receiptKind,
        effectiveAt: outcome.effectiveAt,
        createdAt: now,
        updatedAt: now,
      });
    }
    const actions = await dao.actionsForConnection(ownerId, connection.id);
    return { connection: toConnection(connection, actions) };
  });
}

export async function retryExternalAction(
  db: DatabaseConnection,
  actorId: string,
  connectionId: string,
  actionId: string,
  input: RetryActionInput,
  clock: Clock = systemClock,
): Promise<ActionResult> {
  return db.transaction(async (tx) => {
    const dao = new ExternalConnectionDao(tx);
    const access = await connectionForManagement(tx, dao, actorId, connectionId);
    if ("error" in access) return access;
    const { connection, ownerId } = access;
    const action = await dao.actionForOwner(ownerId, actionId, true);
    if (!action || action.connectionId !== connection.id) return { error: "NOT_FOUND" as const };
    if (action.status === "acknowledged" || action.status === "unknown") {
      const decision = retryAction({ state: action.status, sameKey: true });
      if (!decision.reconcile || decision.submit) return { error: "CONFLICT" as const };
      const now = clock();
      const saved = await dao.reconcile(ownerId, action.id, now);
      if (!saved) return { error: "NOT_FOUND" as const };
      const actions = await dao.actionsForConnection(ownerId, connection.id);
      return { connection: toConnection(connection, actions) };
    }
    if (action.status === "reconciled" || (input.remoteState === null && input.receiptKind === null && input.effectiveAt === null)) {
      const actions = await dao.actionsForConnection(ownerId, connection.id);
      return { connection: toConnection(connection, actions) };
    }
    if (connection.status === "revoked") return { error: "REVOKED" as const };
    const publish = requestPublish({ scopes: scopesOf(connection), confirmed: action.confirmed === 1 });
    const now = clock();
    if (!publish.accepted) {
      const saved = await dao.writeRefusal(ownerId, action.id, action.confirmed, now);
      if (!saved) return { error: "NOT_FOUND" as const };
      const actions = await dao.actionsForConnection(ownerId, connection.id);
      return { connection: toConnection(connection, actions) };
    }
    const outcome = acceptedOutcome(input);
    if ("error" in outcome) return outcome;
    const saved = await dao.writeOutcome(ownerId, action.id, outcome, now);
    if (!saved) return { error: "NOT_FOUND" as const };
    const actions = await dao.actionsForConnection(ownerId, connection.id);
    return { connection: toConnection(connection, actions) };
  });
}
