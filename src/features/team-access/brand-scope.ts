import "server-only";

import type { QueryConnection } from "../../lib/db/connection.ts";
import { TeamAccessDao } from "./dao.ts";
import { brandDutyAllows, type BrandAccessAction } from "./rules.ts";
import type { TeamRole } from "./contracts.ts";

export type BrandScope = {
  ownerId: string;
  brandId: string;
  role: TeamRole;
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
