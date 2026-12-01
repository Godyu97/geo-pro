import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { CacheStore } from "../../lib/cache/store.ts";
import { openCache } from "../../lib/cache/store.ts";
import type { DatabaseConnection } from "../../lib/db/connection.ts";
import { invalidateEvidenceOverview } from "../evidence/overview-cache.ts";
import { hasVerifiedEmail } from "../../lib/auth/verified-email.ts";
import { MaintenanceDao } from "../maintenance/dao.ts";
import { authorizeBrandOwner } from "../team-access/brand-scope.ts";
import { ensurePersonalGroup } from "../team-access/platform-role.ts";
import { brandDeadlineSchema, type BrandCommand, type BrandErrorCode, type BrandMutation } from "./contracts.ts";
import { BrandDao, type BrandRecord } from "./dao.ts";
import { PurgeDao } from "./purge-dao.ts";

type CommandResult = { mutation: BrandMutation } | { error: BrandErrorCode };
type DeletionState = NonNullable<Awaited<ReturnType<BrandDao["deletionState"]>>>;
export type BrandRecoverySession = { emailVerified: boolean; createdAt: Date };
const dayMs = 24 * 60 * 60 * 1000;
const recoveryLoginMs = 5 * 60 * 1000;

export function brandRecoveryError(brand: { frozenAt: string; restoreUntil: string }, session: BrandRecoverySession | undefined, now: Date) {
  if (now.getTime() >= Date.parse(brand.restoreUntil)) return "RECOVERY_EXPIRED";
  if (!hasVerifiedEmail(session)) return "IDENTITY_UNVERIFIED";
  const loginTime = session.createdAt.getTime();
  if (!(loginTime > Date.parse(brand.frozenAt) && loginTime <= now.getTime() && now.getTime() - loginTime < recoveryLoginMs)) {
    return "REAUTH_REQUIRED";
  }
  return null;
}

function deletionResult(id: string, revision: number, restoreUntil: string | null): CommandResult {
  return { mutation: { kind: "deletion", id, revision, restoreUntil } };
}

async function applyDeletion(
  dao: BrandDao, ownerId: string, current: DeletionState, command: Extract<BrandCommand, { action: "freeze" | "recover" }>,
  now: Date, session?: BrandRecoverySession,
): Promise<CommandResult> {
  if (current.revision !== command.expectedBrandRevision) return { error: "VERSION_CONFLICT" };
  if (command.action === "freeze") {
    if (current.frozenAt !== null) return { error: "NOT_FOUND" };
    const restoreUntil = new Date(now.getTime() + 30 * dayMs).toISOString();
    const revision = await dao.updateDeletion(ownerId, current, now.toISOString(), restoreUntil);
    if (!revision) return { error: "VERSION_CONFLICT" };
    await dao.rebaseDraft(ownerId, current.id, current.revision, revision);
    return deletionResult(current.id, revision, restoreUntil);
  }
  if (!current.frozenAt || !current.restoreUntil) return { error: "NOT_FOUND" };
  const error = brandRecoveryError({ frozenAt: current.frozenAt, restoreUntil: current.restoreUntil }, session, now);
  if (error) return { error };
  if (current.status === "active" && await dao.active(ownerId)) return { error: "LIMIT_REACHED" };
  const revision = await dao.updateDeletion(ownerId, current, null, null);
  if (!revision) return { error: "VERSION_CONFLICT" };
  await dao.rebaseDraft(ownerId, current.id, current.revision, revision);
  return deletionResult(current.id, revision, null);
}

function brandResult(brand: Pick<BrandRecord, "id" | "status" | "revision" | "entityVersion">): CommandResult {
  const { id, status, revision, entityVersion } = brand;
  return { mutation: { kind: "brand", id, status, revision, entityVersion } };
}

async function applyCommand(
  dao: BrandDao, ownerId: string, id: string | null, current: BrandRecord | null,
  command: Exclude<BrandCommand, { action: "freeze" | "recover" }>, time: string,
): Promise<CommandResult> {
  if (command.action === "archive" || command.action === "restore") {
    if (!current) return { error: "NOT_FOUND" };
    const status = command.action === "archive" ? "archived" : "active";
    if (current.status === status || current.revision !== command.expectedBrandRevision) return { error: "VERSION_CONFLICT" };
    if (status === "active" && await dao.active(ownerId)) return { error: "LIMIT_REACHED" };
    const updated = await dao.updateBrand(ownerId, current, status, current.entityVersion);
    return updated ? brandResult(updated) : { error: "VERSION_CONFLICT" };
  }

  if (command.action !== "discardDraft" && !current && await dao.active(ownerId)) return { error: "LIMIT_REACHED" };
  let acceptedPolicyVersion: number | null = null;
  if (!current && command.action === "submit") {
    const acceptance = await dao.requireCurrentRetention(command.acceptedPolicyVersion);
    if ("error" in acceptance) return acceptance;
    acceptedPolicyVersion = acceptance.version;
  }
  const scope = id ?? "new";
  const draft = await dao.draft(ownerId, scope);
  if ((draft?.version ?? null) !== command.expectedDraft) return { error: "VERSION_CONFLICT" };
  if (command.action === "discardDraft") {
    await dao.deleteDraft(ownerId, scope);
    return { mutation: { kind: "draft", version: null } };
  }

  if (current) {
    if (current.status !== "active" || command.target?.expectedBrandRevision !== current.revision ||
      (draft && draft.baseRevision !== current.revision)) return { error: "VERSION_CONFLICT" };
  }

  if (command.action === "saveDraft") {
    await dao.saveDraft(ownerId, scope, command.operationId, current?.revision ?? null, command.step, command.fields, time);
    return { mutation: { kind: "draft", version: command.operationId } };
  }

  if (current) {
    const updated = await dao.updateBrand(ownerId, current, "active", current.entityVersion + 1);
    if (!updated) return { error: "VERSION_CONFLICT" };
    await dao.insertVersion(updated.id, updated.entityVersion, command.fields, time);
    if (draft) await dao.deleteDraft(ownerId, scope);
    return brandResult(updated);
  }

  if (acceptedPolicyVersion === null) return { error: "RETENTION_UNPUBLISHED" };
  const brandId = randomUUID();
  const groupId = await ensurePersonalGroup(dao.connectionForWrite(), ownerId, undefined, time);
  await dao.insertBrand(ownerId, brandId, time, groupId);
  await dao.insertVersion(brandId, 1, command.fields, time);
  await dao.insertRetentionAcceptance(brandId, acceptedPolicyVersion, time);
  if (draft) await dao.deleteDraft(ownerId, scope);
  return brandResult({ id: brandId, status: "active", revision: 1, entityVersion: 1 });
}

export async function executeBrandCommand(
  connection: DatabaseConnection, actorId: string, command: BrandCommand,
  session?: BrandRecoverySession, clock = () => new Date(), cache?: CacheStore,
): Promise<CommandResult> {
  if (command.actorId !== actorId) return { error: "SESSION_CHANGED" };
  const fingerprint = createHash("sha256").update(JSON.stringify(command)).digest("hex");
  const brandId = "target" in command ? command.target?.brandId ?? null : command.brandId;

  // The owner lock serializes writes in PostgreSQL (SQLite uses BEGIN IMMEDIATE),
  // and group/brand owner authorization is re-verified after acquiring the lock.
  const committed = await connection.transaction(async (transaction): Promise<
    { result: CommandResult; brandOwnerId: string | null }
  > => {
    const dao = new BrandDao(transaction);
    const now = clock();
    const nowIso = now.toISOString();
    const deletion = command.action === "freeze" || command.action === "recover";
    let brandOwnerId = actorId;
    if (brandId) {
      const initial = await authorizeBrandOwner(transaction, actorId, brandId, { allowFrozen: deletion }, nowIso);
      if (!initial) return { result: { error: "NOT_FOUND" }, brandOwnerId: null };
      if (!await dao.lockOwner(initial.ownerId)) return { result: { error: "NOT_FOUND" }, brandOwnerId: null };
      let verified = await authorizeBrandOwner(transaction, actorId, brandId, { allowFrozen: deletion }, nowIso);
      if (verified && verified.ownerId !== initial.ownerId) {
        if (!await dao.lockOwner(verified.ownerId)) return { result: { error: "NOT_FOUND" }, brandOwnerId: null };
        verified = await authorizeBrandOwner(transaction, actorId, brandId, { allowFrozen: deletion }, nowIso);
      }
      if (!verified) return { result: { error: "NOT_FOUND" }, brandOwnerId: null };
      brandOwnerId = verified.ownerId;
    } else if (!await dao.lockOwner(actorId)) {
      return { result: { error: "SESSION_REQUIRED" }, brandOwnerId: null };
    }

    const state = deletion ? await dao.deletionState(brandOwnerId, command.brandId) : null;
    if (command.action === "recover" && state && await new PurgeDao(transaction).receipt({ ownerId: brandOwnerId, brandId: command.brandId })) {
      return { result: { error: "RECOVERY_EXPIRED" }, brandOwnerId };
    }
    const current = !deletion && brandId ? await dao.owned(brandOwnerId, brandId) : null;
    if (brandId && !state && !current) return { result: { error: "NOT_FOUND" }, brandOwnerId };
    const previous = await dao.operation(brandOwnerId, command.operationId);
    if (previous) {
      return {
        result: previous.fingerprint === fingerprint
          ? { mutation: previous.mutation }
          : { error: "OPERATION_CONFLICT" },
        brandOwnerId,
      };
    }
    const result = command.action === "freeze" || command.action === "recover"
      ? state ? await applyDeletion(dao, brandOwnerId, state, command, now, session) : { error: "NOT_FOUND" } as const
      : await applyCommand(dao, brandOwnerId, brandId, current, command, nowIso);
    if ("mutation" in result) {
      const scope = result.mutation.kind === "draft" ? brandId ?? "new" : result.mutation.id;
      await dao.recordOperation(brandOwnerId, command.operationId, fingerprint, result.mutation, nowIso, scope);
    }
    return { result, brandOwnerId };
  });
  if ("mutation" in committed.result && committed.result.mutation.kind !== "draft" && committed.brandOwnerId) {
    await invalidateEvidenceOverview(committed.brandOwnerId, committed.result.mutation.id, cache ?? openCache());
  }
  return committed.result;
}

// Controlled server CLI only. The operator verifies the earlier request using
// the approved private process and supplies its opaque request ID for audit.
export async function shortenBrandRecoveryDeadline(connection: DatabaseConnection, input: unknown, clock = () => new Date()): Promise<CommandResult> {
  const parsed = brandDeadlineSchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_INPUT" };
  const { ownerId, brandId, requestId, operatorId, expectedBrandRevision, restoreUntil } = parsed.data;
  const fingerprint = createHash("sha256").update(JSON.stringify(["shorten-recovery", parsed.data])).digest("hex");
  return connection.transaction(async (transaction) => {
    const dao = new BrandDao(transaction);
    const accounts = await new MaintenanceDao(transaction).lockAccounts([ownerId, operatorId]);
    if (!accounts.includes(ownerId) || !accounts.includes(operatorId)) return { error: "NOT_FOUND" };
    const current = await dao.deletionState(ownerId, brandId);
    if (!current) return { error: "NOT_FOUND" };
    if (await new PurgeDao(transaction).receipt({ ownerId, brandId })) return { error: "RECOVERY_EXPIRED" };
    const previous = await dao.operation(ownerId, requestId);
    if (previous) return previous.fingerprint === fingerprint ? { mutation: previous.mutation } : { error: "OPERATION_CONFLICT" };
    if (!current.frozenAt || !current.restoreUntil) return { error: "NOT_FOUND" };
    if (current.revision !== expectedBrandRevision) return { error: "VERSION_CONFLICT" };
    if (restoreUntil >= current.restoreUntil) return { error: "INVALID_INPUT" };
    const revision = await dao.updateDeletion(ownerId, current, current.frozenAt, restoreUntil);
    if (!revision) return { error: "VERSION_CONFLICT" };
    await dao.rebaseDraft(ownerId, brandId, current.revision, revision);
    const mutation = { kind: "deletion", id: brandId, revision, restoreUntil, operatorId } as const;
    await dao.recordOperation(ownerId, requestId, fingerprint, mutation, clock().toISOString(), brandId);
    return { mutation };
  });
}
