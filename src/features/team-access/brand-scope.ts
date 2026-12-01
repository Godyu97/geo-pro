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
};

export type BrandReadScope = {
  ownerId: string;
  brandId: string;
  role: TeamRole | null;
  isPlatformAdmin: boolean;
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

export async function authorizeBrandActor(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  action: BrandAccessAction,
  now = new Date().toISOString(),
): Promise<BrandScope | null> {
  const row = await new TeamAccessDao(db).brandActor(actorId, brandId);
  if (!row || row.frozenAt) return null;
  const role = resolveBrandRole(row, actorId, now);
  if (!role || !brandDutyAllows(role, action)) return null;
  if (action !== "read" && row.status !== "active") return null;
  if (role !== "owner" && row.status !== "active") return null;
  return { ownerId: row.ownerId, brandId, role };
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
  const allowed = rows.filter((row) => brandDutyAllows(row.role, action));
  const own = allowed.find((row) => row.ownerId === actorId && row.role === "owner");
  const chosen = own ?? allowed[0];
  return chosen ? { ownerId: chosen.ownerId, brandId: chosen.brandId, role: chosen.role } : null;
}

export async function authorizeBrandViewer(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<BrandReadScope | null> {
  const row = await new TeamAccessDao(db).brandActor(actorId, brandId);
  if (!row || row.frozenAt) return null;
  const role = resolveBrandRole(row, actorId, now);
  if (role && brandDutyAllows(role, "read") && (role === "owner" || row.status === "active")) {
    return { ownerId: row.ownerId, brandId, role, isPlatformAdmin: false };
  }
  if (row.platformRole === "admin") {
    return { ownerId: row.ownerId, brandId, role: null, isPlatformAdmin: true };
  }
  return null;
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

const brandScopedWorkspacePaths = new Set([
  "/dashboard/commercial/deliveries",
  "/dashboard/commercial/orders",
  "/dashboard/commercial/entitlements",
  "/dashboard/settings/approval-policy",
  "/dashboard/reports/shares",
]);

export async function scopedWorkspaceBrandUnavailable(
  db: QueryConnection,
  actorId: string,
  requestPath: string | null,
  now = new Date().toISOString(),
) {
  if (!requestPath) return false;
  const url = new URL(requestPath, "http://localhost");
  if (!brandScopedWorkspacePaths.has(url.pathname)) return false;
  const brandIds = url.searchParams.getAll("brandId");
  if (brandIds.length === 0) return false;
  if (brandIds.length > 1) return true;
  const raw = brandIds[0]?.trim() ?? "";
  if (!raw) return url.pathname === "/dashboard/settings/approval-policy";
  if (!brandIdSchema.safeParse(raw).success) return true;
  try {
    return !(await authorizeBrandActor(db, actorId, raw, "read", now));
  } catch {
    return false;
  }
}
