import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { authorizeBrandOwner, authorizeBrandViewer } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { agencyAccess, portfolioRow } from "./delegation.ts";
import {
  normalizeDelegationActions,
  parseDelegationActions,
  type CanonicalDelegationActions,
  type DelegationActionScope,
  type DelegationActionView,
  type DelegationPortfolioStatus,
  type DelegationWorkspace,
  type ManagedDelegationView,
  type PortfolioRowView,
  type PortfolioWorkspaceRow,
  type RegisterDelegationInput,
  type RegisterMembershipInput,
} from "./contracts.ts";
import { DelegationDao, type DelegationAccess } from "./dao.ts";

function clock() {
  return new Date().toISOString();
}

function isUniqueViolation(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return /unique|duplicate key/i.test(message);
}

function evidenceIds(scope: string) {
  return scope.split(",").filter((part) => part.length > 0);
}

function grantOpen(delegation: { active: boolean; expiresAt: string }, now: string) {
  return delegation.active && delegation.expiresAt > now;
}

function projectDelegation(delegation: DelegationAccess["delegations"][number], now: string, queued: boolean) {
  const decision = agencyAccess({
    agencyMember: true,
    grantActive: grantOpen(delegation, now),
    queued,
  });
  const row = portfolioRow({
    brandId: delegation.brandId,
    grantActive: decision.allowed,
    evidenceIds: evidenceIds(delegation.scope),
  });
  return { decision, row };
}

function portfolioEntry(delegation: DelegationAccess["delegations"][number], now: string): PortfolioRowView {
  const { row } = projectDelegation(delegation, now, false);
  return { delegationId: delegation.id, brandId: row.brandId, summary: row.summary, evidenceIds: row.evidenceIds };
}

function portfolioStatus(
  delegation: DelegationAccess["delegations"][number], now: string, expiringBy: number,
): DelegationPortfolioStatus {
  if (!delegation.grantActive) return "revoked";
  if (delegation.expiresAt <= now) return "expired";
  return Date.parse(delegation.expiresAt) <= expiringBy ? "expiring" : "active";
}

function actionsFrom(access: DelegationAccess): DelegationActionView[] {
  return access.delegations.flatMap((delegation) => delegation.actions.map((action) => ({
    id: action.id,
    delegationId: delegation.id,
    brandId: delegation.brandId,
    status: action.status,
  })));
}

export async function listDelegationWorkspace(
  db: QueryConnection, userId: string, now = clock(), requestedBrandId?: string,
): Promise<DelegationWorkspace> {
  const dao = new DelegationDao(db);
  const { access, activity } = await dao.portfolioForUser(userId, now);
  const managed = await dao.managedForOwner(userId, now);
  const brands = await dao.manageableBrands(userId, now, requestedBrandId);
  const expiringBy = Date.parse(now) + 7 * 24 * 60 * 60 * 1000;
  const portfolioActions: Record<string, DelegationActionScope[]> = {};
  for (const delegation of access.delegations) {
    portfolioActions[delegation.id] = parseDelegationActions(delegation.allowedActions);
  }
  return {
    memberships: access.memberships,
    portfolio: access.delegations.map((delegation): PortfolioWorkspaceRow => {
      const row = portfolioEntry(delegation, now);
      const status = portfolioStatus(delegation, now, expiringBy);
      if (row.summary === "blocked") return { ...row, summary: "blocked", status };
      const summary = activity.get(row.brandId);
      return {
        ...row, summary: "visible", status, brandName: delegation.brandName, expiresAt: delegation.expiresAt,
        latestRunStatus: summary?.latestRunStatus ?? null, latestSnapshotAt: summary?.latestSnapshotAt ?? null,
      };
    }),
    portfolioActions,
    actions: actionsFrom(access),
    managed: managed.map((row): ManagedDelegationView => ({
      id: row.delegationId,
      brandId: row.brandId,
      organizationId: row.organizationId,
      active: row.delegationActive,
      expiresAt: row.expiresAt,
      allowedActions: row.allowedActions,
    })),
    brands: brands.map((brand) => ({ id: brand.brandId, name: brand.name ?? brand.brandId })),
  };
}

export async function listDelegationWorkspaceForBrand(
  db: QueryConnection,
  userId: string,
  brandId: string,
  now = clock(),
): Promise<DelegationWorkspace | null> {
  if (!brandIdSchema.safeParse(brandId).success) return null;
  const scope = await authorizeBrandViewer(db, userId, brandId, now);
  if (!scope) return null;
  if (!scope.isPlatformAdmin) {
    return listDelegationWorkspace(db, userId, now, brandId);
  }
  const [managed, labels] = await Promise.all([
    new DelegationDao(db).managedForBrand(brandId),
    new TeamAccessDao(db).brandLabels([brandId]),
  ]);
  const brandNames: Record<string, string> = {};
  for (const label of labels) brandNames[label.brandId] = label.name;
  return {
    memberships: [],
    portfolio: [],
    portfolioActions: {},
    actions: [],
    managed: managed.map((row): ManagedDelegationView => ({
      id: row.delegationId,
      brandId: row.brandId,
      organizationId: row.organizationId,
      active: row.delegationActive,
      expiresAt: row.expiresAt,
      allowedActions: row.allowedActions,
    })),
    brands: [],
    brandNames,
    readOnly: true,
  };
}

export async function portfolioForUser(db: QueryConnection, userId: string, now = clock()) {
  const access = await new DelegationDao(db).accessForUser(userId, now);
  return { rows: access.delegations.map((delegation) => portfolioEntry(delegation, now)) };
}

export async function readDelegatedBrand(db: QueryConnection, userId: string, brandId: string, now = clock()): Promise<
  | { error: "NOT_FOUND" }
  | { error: "FORBIDDEN"; reason: "grant" | "membership" }
  | { brandId: string; summary: "blocked" | "visible"; evidenceIds: string[]; reason: "ok" }
> {
  const access = await new DelegationDao(db).accessForUser(userId, now);
  const matches = access.delegations.filter((delegation) => delegation.brandId === brandId);
  if (!matches.length) return { error: "NOT_FOUND" as const };
  const open = matches.find((delegation) => grantOpen(delegation, now));
  const selected = open ?? matches[0];
  if (!selected) return { error: "NOT_FOUND" as const };
  const { decision, row } = projectDelegation(selected, now, false);
  if (!decision.allowed) {
    return { error: "FORBIDDEN" as const, reason: decision.reason === "membership" ? "membership" : "grant" };
  }
  return { brandId: row.brandId, summary: row.summary, evidenceIds: row.evidenceIds, reason: "ok" as const };
}

export async function registerAgencyMember(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterMembershipInput,
  now = clock(),
): Promise<
  | { error: "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" }
  | { membership: { id: string; organizationId: string; userId: string; active: 1 } }
> {
  try {
    return await db.transaction(async (tx) => {
      const dao = new DelegationDao(tx);
      if (!await dao.userExists(input.userId)) return { error: "NOT_FOUND" as const };
      if (input.userId !== actorId && !await dao.activeMember(input.organizationId, actorId)) {
        return { error: "FORBIDDEN" as const };
      }
      const id = randomUUID();
      await dao.insertMembership({ id, organizationId: input.organizationId, userId: input.userId, createdAt: now });
      return { membership: { id, organizationId: input.organizationId, userId: input.userId, active: 1 as const } };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { error: "CONFLICT" as const };
    throw error;
  }
}

export async function registerBrandDelegation(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterDelegationInput,
  now?: string,
): Promise<
  | { error: "INVALID_INPUT" | "NOT_FOUND" | "CONFLICT" }
  | {
    delegation: {
      id: string;
      brandId: string;
      organizationId: string;
      active: 1;
      expiresAt: string;
      allowedActions: CanonicalDelegationActions;
    };
    action: { id: string; status: "queued" };
  }
> {
  if (input.expiresAt <= (now ?? clock())) return { error: "INVALID_INPUT" as const };
  const allowedActions = normalizeDelegationActions(input.actions);
  try {
    return await db.transaction(async (tx) => {
      const dao = new DelegationDao(tx);
      await new TeamAccessDao(tx).lockBrandGrant(actorId, input.brandId);
      const writeTime = now ?? clock();
      if (input.expiresAt <= writeTime) return { error: "INVALID_INPUT" as const };
      if (!await authorizeBrandOwner(tx, actorId, input.brandId, undefined, writeTime)) {
        return { error: "NOT_FOUND" as const };
      }
      const brand = await dao.brandGate(input.brandId);
      if (!brand || brand.status !== "active" || brand.frozenAt) {
        return { error: "NOT_FOUND" as const };
      }
      if (brand.groupId && brand.groupId === input.organizationId) {
        return { error: "INVALID_INPUT" as const };
      }
      if (!await dao.organizationHasMember(input.organizationId)) return { error: "NOT_FOUND" as const };
      const id = randomUUID();
      const actionId = randomUUID();
      await dao.insertDelegation({
        id,
        brandId: input.brandId,
        organizationId: input.organizationId,
        expiresAt: input.expiresAt,
        scope: input.scope,
        allowedActions,
        createdAt: writeTime,
      });
      await dao.insertAction({ id: actionId, delegationId: id, createdAt: writeTime });
      return {
        delegation: {
          id,
          brandId: input.brandId,
          organizationId: input.organizationId,
          active: 1 as const,
          expiresAt: input.expiresAt,
          allowedActions,
        },
        action: { id: actionId, status: "queued" as const },
      };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { error: "CONFLICT" as const };
    throw error;
  }
}

export async function expireBrandDelegation(db: DatabaseConnection, actorId: string, delegationId: string, now?: string): Promise<
  | { error: "NOT_FOUND" }
  | { delegation: { id: string; brandId: string; organizationId: string; active: 0; expiresAt: string } }
> {
  return db.transaction(async (tx) => {
    const dao = new DelegationDao(tx);
    const current = await dao.delegationById(delegationId);
    if (!current) return { error: "NOT_FOUND" as const };
    await new TeamAccessDao(tx).lockBrandGrant(actorId, current.brandId);
    const writeTime = now ?? clock();
    if (!await authorizeBrandOwner(tx, actorId, current.brandId, undefined, writeTime)) {
      return { error: "NOT_FOUND" as const };
    }
    await dao.expire(current.id, writeTime);
    await dao.stopQueued(current.id);
    return {
      delegation: {
        id: current.id,
        brandId: current.brandId,
        organizationId: current.organizationId,
        active: 0 as const,
        expiresAt: current.expiresAt,
      },
    };
  });
}

export async function executeDelegationAction(db: DatabaseConnection, actorId: string, actionId: string, now = clock()): Promise<
  | { error: "NOT_FOUND" }
  | { action: DelegationActionView; reason: "grant" | "membership" | "ok" }
  | { action: DelegationActionView; reason: "ok"; evidenceIds: string[] }
> {
  return db.transaction(async (tx) => {
    const dao = new DelegationDao(tx);
    const access = await dao.accessForUser(actorId, now);
    const delegation = access.delegations.find((item) => item.actions.some((action) => action.id === actionId));
    const action = delegation?.actions.find((item) => item.id === actionId);
    if (!delegation || !action) return { error: "NOT_FOUND" as const };
    const { decision, row } = projectDelegation(delegation, now, action.status === "queued");
    if (!decision.allowed || !decision.runQueued) {
      if (action.status === "queued") await dao.stopAction(action.id);
      return {
        action: { id: action.id, delegationId: delegation.id, brandId: delegation.brandId, status: "stopped" as const },
        reason: decision.reason,
      };
    }
    return {
      action: { id: action.id, delegationId: delegation.id, brandId: delegation.brandId, status: "queued" as const },
      reason: "ok" as const,
      evidenceIds: row.evidenceIds,
    };
  });
}
