import "server-only";

import type { QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { TeamAccessDao } from "./dao.ts";
import { brandDutyAllows, type BrandAccessAction } from "./rules.ts";
import type { TeamRole } from "./contracts.ts";

export type BrandScope = {
  ownerId: string;
  brandId: string;
  role: TeamRole;
  delegated?: boolean;
  allowedActions?: readonly BrandAccessAction[];
};

export type BrandReadScope = {
  ownerId: string;
  brandId: string;
  role: TeamRole | null;
  isPlatformAdmin: boolean;
  delegated?: boolean;
  allowedActions?: readonly BrandAccessAction[];
};

function expired(expiresAt: string | null, now: string) {
  return expiresAt !== null && expiresAt <= now;
}

function resolveBrandRole(
  row: NonNullable<Awaited<ReturnType<TeamAccessDao["brandActor"]>>>,
  actorId: string,
  now: string,
): TeamRole | null {
  if (row.groupId !== null && row.groupActive === 0) return null;
  const grantOpen = row.role !== null && row.active === 1 && !expired(row.expiresAt, now);
  if (grantOpen && row.role) return row.role;
  if (row.ownerId === actorId && row.hasGrant !== 1) return "owner";
  return null;
}

function delegatedRole(actions: ReadonlySet<BrandAccessAction>): TeamRole {
  return actions.has("write") ? "member" : "read_only";
}

export async function authorizeBrandActor(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  action: BrandAccessAction,
  now = new Date().toISOString(),
): Promise<BrandScope | null> {
  const dao = new TeamAccessDao(db);
  const row = await dao.brandActor(actorId, brandId);
  if (!row || row.frozenAt) return null;
  const role = resolveBrandRole(row, actorId, now);
  if (role) {
    if (!brandDutyAllows(role, action)) return null;
    if (action !== "read" && row.status !== "active") return null;
    if (role !== "owner" && row.status !== "active") return null;
    return { ownerId: row.ownerId, brandId, role };
  }
  if (row.status !== "active") return null;
  const actions = await dao.delegatedBrandAccess(actorId, brandId, now);
  if (!actions || !actions.has(action)) return null;
  return {
    ownerId: row.ownerId,
    brandId,
    role: delegatedRole(actions),
    delegated: true,
    allowedActions: [...actions],
  };
}

export async function authorizeBrandOwner(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  options?: { allowFrozen?: boolean },
  now = new Date().toISOString(),
): Promise<BrandScope | null> {
  const row = await new TeamAccessDao(db).brandActor(actorId, brandId);
  if (!row) return null;
  if (row.frozenAt && !options?.allowFrozen) return null;
  const role = resolveBrandRole(row, actorId, now);
  if (role !== "owner") return null;
  return { ownerId: row.ownerId, brandId, role: "owner" };
}

export async function workspaceBrand(
  db: QueryConnection,
  actorId: string,
  requested: string | undefined,
  action: BrandAccessAction,
  now = new Date().toISOString(),
): Promise<BrandScope | null> {
  if (requested !== undefined && requested.trim() !== "") {
    return authorizeBrandActor(db, actorId, requested.trim(), action, now);
  }
  const rows = await new TeamAccessDao(db).accessibleBrands(actorId, now);
  const allowed = rows.filter((row) => brandDutyAllows(row.role, action) || (action === "download" && row.canDownload));
  const own = allowed.find((row) => !row.delegated && row.ownerId === actorId && row.role === "owner");
  const internal = allowed.find((row) => !row.delegated);
  const chosen = own ?? internal ?? allowed[0];
  return chosen ? {
    ownerId: chosen.ownerId,
    brandId: chosen.brandId,
    role: chosen.role,
    ...(chosen.delegated ? { delegated: true } : {}),
  } : null;
}

export async function authorizeBrandViewer(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<BrandReadScope | null> {
  const dao = new TeamAccessDao(db);
  const row = await dao.brandActor(actorId, brandId);
  if (!row || row.frozenAt) return null;
  const role = resolveBrandRole(row, actorId, now);
  if (role && brandDutyAllows(role, "read") && (role === "owner" || row.status === "active")) {
    return { ownerId: row.ownerId, brandId, role, isPlatformAdmin: false };
  }
  if (row.status === "active") {
    const actions = await dao.delegatedBrandAccess(actorId, brandId, now);
    if (actions && actions.has("read")) {
      return {
        ownerId: row.ownerId,
        brandId,
        role: delegatedRole(actions),
        isPlatformAdmin: false,
        delegated: true,
        allowedActions: [...actions],
      };
    }
  }
  if (row.platformRole === "admin") {
    return { ownerId: row.ownerId, brandId, role: null, isPlatformAdmin: true };
  }
  return null;
}

export type WorkspaceBrandOption = {
  brandId: string;
  name: string;
  role: TeamRole;
  delegated: boolean;
  isOwn: boolean;
};

export type WorkspaceBrandContext = {
  brands: WorkspaceBrandOption[];
  defaultBrandId: string | null;
};

export async function loadWorkspaceBrandContext(
  db: QueryConnection,
  actorId: string,
  now = new Date().toISOString(),
): Promise<WorkspaceBrandContext> {
  const dao = new TeamAccessDao(db);
  const accessible = await dao.accessibleBrands(actorId, now);
  if (!accessible.length) return { brands: [], defaultBrandId: null };

  const own = accessible.find((row) => !row.delegated && row.ownerId === actorId && row.role === "owner");
  const internal = accessible.find((row) => !row.delegated);
  const defaultBrandId = (own ?? internal ?? accessible[0])?.brandId ?? null;

  const scopes = await dao.brandScopes(accessible.map((row) => row.brandId));
  const nameById = new Map(scopes.map((scope) => [scope.brandId, scope.name]));

  const brands: WorkspaceBrandOption[] = accessible
    .map((row) => ({
      brandId: row.brandId,
      name: nameById.get(row.brandId) ?? row.brandId,
      role: row.role,
      delegated: row.delegated,
      isOwn: !row.delegated && row.ownerId === actorId && row.role === "owner",
    }))
    .sort((left, right) => {
      const leftRank = left.isOwn ? 0 : left.delegated ? 2 : 1;
      const rightRank = right.isOwn ? 0 : right.delegated ? 2 : 1;
      if (leftRank !== rightRank) return leftRank - rightRank;
      const byName = left.name.localeCompare(right.name);
      return byName !== 0 ? byName : left.brandId.localeCompare(right.brandId);
    });

  return { brands, defaultBrandId };
}

export async function workspaceBrandViewer(
  db: QueryConnection,
  actorId: string,
  requested: string | undefined,
  now = new Date().toISOString(),
): Promise<BrandReadScope | null> {
  if (requested !== undefined && requested.trim() !== "") {
    return authorizeBrandViewer(db, actorId, requested.trim(), now);
  }
  const scope = await workspaceBrand(db, actorId, undefined, "read", now);
  return scope ? { ...scope, isPlatformAdmin: false } : null;
}

const brandViewerWorkspacePaths = new Set([
  "/dashboard",
  "/dashboard/commercial/deliveries",
  "/dashboard/commercial/entitlements",
  "/dashboard/commercial/orders",
  "/dashboard/monitoring/alerts",
  "/dashboard/monitoring/answers",
  "/dashboard/monitoring/capture",
  "/dashboard/monitoring/competitors",
  "/dashboard/monitoring/overview",
  "/dashboard/monitoring/plans",
  "/dashboard/monitoring/protocols",
  "/dashboard/reports/shares",
  "/dashboard/settings/approval-policy",
  "/dashboard/settings/connections",
  "/dashboard/settings/delegations",
  "/dashboard/settings/usage",
]);

const brandDetailPathPattern = /^\/dashboard\/brands\/([^/]+)$/;

export async function scopedWorkspaceBrandUnavailable(
  db: QueryConnection,
  actorId: string,
  requestPath: string | null,
  now = new Date().toISOString(),
) {
  if (!requestPath) return false;
  const url = new URL(requestPath, "http://localhost");
  const detailMatch = brandDetailPathPattern.exec(url.pathname);
  if (detailMatch && brandIdSchema.safeParse(detailMatch[1]).success) {
    try {
      const scope = await authorizeBrandViewer(db, actorId, detailMatch[1], now);
      return !scope;
    } catch {
      return false;
    }
  }
  const requiresExplicitBrand = url.pathname === "/dashboard/monitoring/runs";
  if (!requiresExplicitBrand && !brandViewerWorkspacePaths.has(url.pathname)) return false;
  const brandIds = url.searchParams.getAll("brandId");
  if (requiresExplicitBrand && !brandIdSchema.safeParse(brandIds[0]).success) return true;
  if (brandIds.length === 0) return false;
  if (brandIds.length > 1) return true;
  const raw = brandIds[0]?.trim() ?? "";
  if (!raw) return url.pathname === "/dashboard/settings/approval-policy"
    || url.pathname === "/dashboard/settings/connections"
    || url.pathname === "/dashboard/monitoring/protocols"
    || url.pathname === "/dashboard/settings/usage";
  if (!brandIdSchema.safeParse(raw).success) return true;
  try {
    const scope = await authorizeBrandViewer(db, actorId, raw, now);
    return !scope;
  } catch {
    return false;
  }
}
