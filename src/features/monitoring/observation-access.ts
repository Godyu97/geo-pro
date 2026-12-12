import "server-only";

import type { QueryConnection, TransactionConnection } from "../../lib/db/connection.ts";
import { BrandDao } from "../brands/dao.ts";
import { authorizeBrandActor, authorizeBrandViewer, type BrandReadScope } from "../team-access/brand-scope.ts";
import type { TeamRole } from "../team-access/contracts.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { brandDutyAllows } from "../team-access/rules.ts";

export type AccessibleObservationBrand = {
  id: string;
  canWrite: boolean;
  role: TeamRole;
};

/**
 * Lists active, unfrozen brands the actor can access through ownership or group grants.
 */
export async function listAccessibleObservationBrands(
  db: QueryConnection,
  actorId: string,
  now: string,
): Promise<AccessibleObservationBrand[]> {
  const brands = await new TeamAccessDao(db).accessibleBrands(actorId, now);
  return brands.map((brand) => ({
    id: brand.brandId,
    canWrite: brandDutyAllows(brand.role, "write"),
    role: brand.role,
  }));
}

/**
 * Resolves read authorization for an observation workspace brand.
 */
export function authorizeObservationRead(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now: string,
): Promise<BrandReadScope | null> {
  return authorizeBrandViewer(db, actorId, brandId, now);
}

/**
 * Locks the brand's owner row inside a transaction and re-verifies write permission.
 * Preserves the brand's original ownerId for all observation writes.
 */
export async function lockObservationWrite(
  tx: TransactionConnection,
  actorId: string,
  brandId: string,
  now: string,
): Promise<{ ownerId: string } | { error: "FORBIDDEN" | "NOT_FOUND" }> {
  const initial = await authorizeBrandActor(tx, actorId, brandId, "write", now);
  if (!initial) {
    const read = await authorizeBrandActor(tx, actorId, brandId, "read", now);
    return { error: read?.role === "read_only" ? "FORBIDDEN" : "NOT_FOUND" };
  }
  const brands = new BrandDao(tx);
  if (!await brands.lockOwner(initial.ownerId)) return { error: "NOT_FOUND" };
  let verified = await authorizeBrandActor(tx, actorId, brandId, "write", now);
  if (verified && verified.ownerId !== initial.ownerId) {
    if (!await brands.lockOwner(verified.ownerId)) return { error: "NOT_FOUND" };
    verified = await authorizeBrandActor(tx, actorId, brandId, "write", now);
  }
  if (!verified) {
    const read = await authorizeBrandActor(tx, actorId, brandId, "read", now);
    return { error: read?.role === "read_only" ? "FORBIDDEN" : "NOT_FOUND" };
  }
  const brand = await brands.owned(verified.ownerId, brandId);
  if (!brand || brand.status !== "active") return { error: "NOT_FOUND" };
  return { ownerId: verified.ownerId };
}
