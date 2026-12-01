import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { CacheStore } from "../../lib/cache/store.ts";
import { openCache } from "../../lib/cache/store.ts";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { BrandDao } from "../brands/dao.ts";
import { invalidateEvidenceOverview } from "../evidence/overview-cache.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import {
  authorizePlatformAdmin,
  deactivateGroupMembershipIfUnused,
  ensureGroupMembership,
  ensurePersonalGroup,
} from "../team-access/platform-role.ts";
import { leaveWorkspace } from "../team-access/rules.ts";
import {
  adminBrandUpdateSchema,
  adminMemberCommandSchema,
  adminSearchQuerySchema,
  type AdminAuditItem,
  type AdminBrandDetailView,
  type AdminBrandListItem,
  type AdminBrandUpdateInput,
  type AdminError,
  type AdminGroupSummary,
  type AdminMemberCommand,
  type AdminSearchQuery,
} from "./contracts.ts";
import { AdminDao } from "./dao.ts";

function nowIso(clock = () => new Date()) {
  return clock().toISOString();
}

function isUniqueViolation(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return /unique|duplicate key/i.test(message);
}

function clipSummary(value: string) {
  const chars = Array.from(value);
  return chars.length <= 500 ? value : chars.slice(0, 500).join("");
}

async function computeCrossGroup(
  dao: AdminDao,
  groupId: string | null,
  ownerId: string,
  actorId: string,
): Promise<0 | 1> {
  if (groupId) {
    return (await dao.isActiveGroupMember(groupId, actorId)) ? 0 : 1;
  }
  return ownerId === actorId ? 0 : 1;
}

export async function loadAdminWorkspace(
  db: QueryConnection,
  actorId: string,
  rawQuery: Partial<AdminSearchQuery> = {},
  clock = () => new Date(),
): Promise<
  | { status: "allowed"; brands: AdminBrandListItem[]; groups: AdminGroupSummary[]; audits: AdminAuditItem[]; filter: AdminSearchQuery }
  | { status: "denied"; error: "FORBIDDEN" | "INVALID_INPUT" }
> {
  if (!await authorizePlatformAdmin(db, actorId)) {
    return { status: "denied", error: "FORBIDDEN" };
  }
  const parsed = adminSearchQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    return { status: "denied", error: "INVALID_INPUT" };
  }
  const dao = new AdminDao(db);
  const now = nowIso(clock);
  const [brands, groups, audits] = await Promise.all([
    dao.searchBrands(parsed.data, now),
    dao.listGroups(),
    dao.listRecentAudits(),
  ]);
  return { status: "allowed", brands, groups, audits, filter: parsed.data };
}

export async function loadAdminBrandDetail(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  clock = () => new Date(),
): Promise<
  | { status: "allowed"; detail: AdminBrandDetailView }
  | { status: "denied"; error: AdminError }
> {
  if (!await authorizePlatformAdmin(db, actorId)) {
    return { status: "denied", error: "FORBIDDEN" };
  }
  if (!brandIdSchema.safeParse(brandId).success) {
    return { status: "denied", error: "INVALID_INPUT" };
  }
  const detail = await new AdminDao(db).brandDetail(brandId, nowIso(clock));
  if (!detail) return { status: "denied", error: "NOT_FOUND" };
  return { status: "allowed", detail };
}

export async function updateAdminBrandProfile(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
  input: AdminBrandUpdateInput,
  clock = () => new Date(),
  cache?: CacheStore,
): Promise<
  | {
    mutation: { kind: "brand"; id: string; status: "active" | "archived"; revision: number; entityVersion: number };
    audit: AdminAuditItem | null;
  }
  | { error: AdminError }
> {
  if (!brandIdSchema.safeParse(brandId).success) return { error: "INVALID_INPUT" };
  const parsed = adminBrandUpdateSchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_INPUT" };
  if (!await authorizePlatformAdmin(db, actorId)) return { error: "FORBIDDEN" };

  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ actorId, brandId, ...parsed.data }))
    .digest("hex");

  const committed = await db.transaction(async (tx): Promise<
    {
      result:
        | { mutation: { kind: "brand"; id: string; status: "active" | "archived"; revision: number; entityVersion: number }; auditId: string | null }
        | { error: AdminError };
      ownerId: string | null;
    }
  > => {
    const adminDao = new AdminDao(tx);
    const brandDao = new BrandDao(tx);
    const locked = await adminDao.lockBrand(brandId);
    if (!locked || locked.frozenAt) return { result: { error: "NOT_FOUND" }, ownerId: null };
    if (!await brandDao.lockOwner(locked.ownerId)) return { result: { error: "NOT_FOUND" }, ownerId: null };
    if (!await authorizePlatformAdmin(tx, actorId)) return { result: { error: "FORBIDDEN" }, ownerId: null };

    const previous = await brandDao.operation(locked.ownerId, parsed.data.operationId);
    if (previous) {
      if (previous.fingerprint !== fingerprint || previous.mutation.kind !== "brand") {
        return { result: { error: "OPERATION_CONFLICT" }, ownerId: locked.ownerId };
      }
      return { result: { mutation: previous.mutation, auditId: null }, ownerId: locked.ownerId };
    }

    if (locked.status !== "active") return { result: { error: "CONFLICT" }, ownerId: locked.ownerId };
    if (locked.revision !== parsed.data.expectedBrandRevision) {
      return { result: { error: "VERSION_CONFLICT" }, ownerId: locked.ownerId };
    }

    const updated = await brandDao.updateBrand(
      locked.ownerId,
      {
        id: locked.id,
        status: locked.status,
        revision: locked.revision,
        entityVersion: locked.entityVersion,
        createdAt: locked.createdAt,
      },
      "active",
      locked.entityVersion + 1,
    );
    if (!updated) return { result: { error: "VERSION_CONFLICT" }, ownerId: locked.ownerId };

    const occurredAt = nowIso(clock);
    await brandDao.insertVersion(updated.id, updated.entityVersion, parsed.data.fields, occurredAt);
    await brandDao.rebaseDraft(locked.ownerId, updated.id, locked.revision, updated.revision);

    const crossGroup = await computeCrossGroup(adminDao, locked.groupId, locked.ownerId, actorId);
    const auditId = randomUUID();
    await adminDao.insertAudit({
      id: auditId,
      actorId,
      targetBrandId: updated.id,
      targetGroupId: locked.groupId,
      targetUserId: locked.ownerId,
      action: "brand.profile.update",
      crossGroup,
      summary: clipSummary(JSON.stringify({
        entityVersion: updated.entityVersion,
        name: parsed.data.fields.name,
      })),
      occurredAt,
    });

    const mutation = {
      kind: "brand" as const,
      id: updated.id,
      status: updated.status,
      revision: updated.revision,
      entityVersion: updated.entityVersion,
    };
    await brandDao.recordOperation(
      locked.ownerId,
      parsed.data.operationId,
      fingerprint,
      mutation,
      occurredAt,
      `admin:${updated.id}`,
    );
    return { result: { mutation, auditId }, ownerId: locked.ownerId };
  });

  if ("error" in committed.result) return committed.result;
  if (committed.ownerId) {
    try {
      await invalidateEvidenceOverview(committed.ownerId, brandId, cache ?? openCache());
    } catch {
      console.error("admin-brand-cache-invalidation-failed", { brandId });
    }
  }
  const { mutation, auditId } = committed.result;
  const audits = auditId
    ? await new AdminDao(db).listAuditsForBrand(brandId, 10)
    : [];
  const audit = auditId
    ? audits.find((item) => item.id === auditId) ?? null
    : null;
  return { mutation, audit };
}

export async function manageAdminBrandMember(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
  input: AdminMemberCommand,
  clock = () => new Date(),
): Promise<
  | { ok: true; grantId: string; audit: AdminAuditItem | null }
  | { error: AdminError }
> {
  if (!brandIdSchema.safeParse(brandId).success) return { error: "INVALID_INPUT" };
  const parsed = adminMemberCommandSchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_INPUT" };
  if (!await authorizePlatformAdmin(db, actorId)) return { error: "FORBIDDEN" };

  const now = nowIso(clock);
  if (parsed.data.action === "grantMember" && parsed.data.expiresAt && parsed.data.expiresAt <= now) {
    return { error: "INVALID_INPUT" };
  }

  try {
    const committed = await db.transaction(async (tx): Promise<{ auditId: string; grantId: string } | { error: AdminError }> => {
      const adminDao = new AdminDao(tx);
      const teamDao = new TeamAccessDao(tx);
      const brandDao = new BrandDao(tx);
      const locked = await adminDao.lockBrand(brandId);
      if (!locked || locked.frozenAt) return { error: "NOT_FOUND" };
      if (!await brandDao.lockOwner(locked.ownerId)) return { error: "NOT_FOUND" };
      if (!await authorizePlatformAdmin(tx, actorId)) return { error: "FORBIDDEN" };

      const brandGroupId = locked.groupId ?? await ensurePersonalGroup(tx, locked.ownerId, undefined, now);
      const crossGroup = await computeCrossGroup(adminDao, brandGroupId, locked.ownerId, actorId);
      const cmd = parsed.data;

      if (cmd.action === "grantMember") {
        if (locked.status !== "active") return { error: "CONFLICT" };
        const targetUserId = await teamDao.resolveUserId({ userId: cmd.userId, email: cmd.email });
        if (!targetUserId) return { error: "NOT_FOUND" };

        const existingGrants = await teamDao.membersForBrands([brandId]);
        if (existingGrants.length === 0 && targetUserId !== locked.ownerId) {
          await ensureGroupMembership(tx, brandGroupId, locked.ownerId, now);
          await teamDao.insertGrant({
            id: randomUUID(),
            userId: locked.ownerId,
            brandId,
            role: "owner",
            expiresAt: null,
            createdAt: now,
          });
        }

        await ensureGroupMembership(tx, brandGroupId, targetUserId, now);
        const existing = await teamDao.pair(targetUserId, brandId);
        const grantId = existing?.id ?? randomUUID();
        if (existing) {
          if (!await teamDao.reactivate(existing.id, cmd.role, cmd.expiresAt ?? null)) {
            return { error: "CONFLICT" };
          }
        } else {
          await teamDao.insertGrant({
            id: grantId,
            userId: targetUserId,
            brandId,
            role: cmd.role,
            expiresAt: cmd.expiresAt ?? null,
            createdAt: now,
          });
        }
        const auditId = randomUUID();
        await adminDao.insertAudit({
          id: auditId,
          actorId,
          targetBrandId: brandId,
          targetGroupId: brandGroupId,
          targetUserId,
          action: "brand.member.grant",
          crossGroup,
          summary: clipSummary(JSON.stringify({ role: cmd.role, grantId })),
          occurredAt: now,
        });
        return { auditId, grantId };
      }

      if (cmd.action === "revokeMember") {
        const grant = await teamDao.grantById(cmd.grantId);
        if (!grant || grant.brandId !== brandId) return { error: "NOT_FOUND" };
        if (grant.role === "owner" && grant.active === 1 && !(grant.expiresAt !== null && grant.expiresAt <= now)) {
          const others = await teamDao.otherOwnerCounts([brandId], grant.userId, now);
          if (!leaveWorkspace({ actorIsLastOwner: (others.get(brandId) ?? 0) === 0 }).allowed) {
            return { error: "CONFLICT" };
          }
        }
        if (!await teamDao.revoke(grant.id, now)) return { error: "CONFLICT" };
        await deactivateGroupMembershipIfUnused(tx, brandGroupId, grant.userId, now);
        const auditId = randomUUID();
        await adminDao.insertAudit({
          id: auditId,
          actorId,
          targetBrandId: brandId,
          targetGroupId: brandGroupId,
          targetUserId: grant.userId,
          action: "brand.member.revoke",
          crossGroup,
          summary: clipSummary(JSON.stringify({ previousRole: grant.role, grantId: grant.id })),
          occurredAt: now,
        });
        return { auditId, grantId: grant.id };
      }

      if (locked.status !== "active") return { error: "CONFLICT" };
      const grant = await teamDao.grantById(cmd.grantId);
      if (!grant || grant.brandId !== brandId || grant.role !== "member" || grant.active !== 1) {
        return { error: "NOT_FOUND" };
      }
      if (grant.expiresAt !== null && grant.expiresAt <= now) return { error: "NOT_FOUND" };
      if (!await teamDao.promoteMemberToOwner(grant.id, now)) return { error: "CONFLICT" };

      let fromUserId = locked.ownerId;
      if (fromUserId === grant.userId) {
        const members = await teamDao.membersForBrands([brandId]);
        const other = members.find((m) => m.userId !== grant.userId && m.active === 1);
        fromUserId = other?.userId ?? actorId;
      }
      if (fromUserId !== grant.userId) {
        await teamDao.insertOwnerTransfer({
          id: randomUUID(),
          brandId,
          fromUserId,
          toUserId: grant.userId,
          actorId,
          createdAt: now,
        });
      }
      const auditId = randomUUID();
      await adminDao.insertAudit({
        id: auditId,
        actorId,
        targetBrandId: brandId,
        targetGroupId: brandGroupId,
        targetUserId: grant.userId,
        action: "brand.member.promote",
        crossGroup,
        summary: clipSummary(JSON.stringify({ fromUserId, toUserId: grant.userId, grantId: grant.id })),
        occurredAt: now,
      });
      return { auditId, grantId: grant.id };
    });

    if ("error" in committed) return committed;
    const audits = await new AdminDao(db).listAuditsForBrand(brandId, 10);
    return {
      ok: true,
      grantId: committed.grantId,
      audit: audits.find((item) => item.id === committed.auditId) ?? null,
    };
  } catch (error) {
    if (isUniqueViolation(error)) return { error: "CONFLICT" };
    throw error;
  }
}
