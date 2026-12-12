import "server-only";

import type { DatabaseConnection, QueryConnection, TransactionConnection } from "../../lib/db/connection.ts";
import { BrandDao } from "../brands/dao.ts";
import { authorizeBrandActor, authorizeBrandViewer, type BrandScope } from "../team-access/brand-scope.ts";
import { brandOwnedBy } from "./dao.ts";

export async function authorizeAssetViewer(db: QueryConnection, actorId: string, brandId: string, now: string) {
  const scope = await authorizeBrandViewer(db, actorId, brandId, now);
  if (!scope) return null;
  const brand = await brandOwnedBy(db, scope.ownerId, brandId);
  if (!brand || brand.status !== "active" || brand.frozenAt !== null) return null;
  return scope;
}

export async function authorizeAssetRead(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now: string,
): Promise<BrandScope | null> {
  const scope = await authorizeBrandActor(db, actorId, brandId, "read", now);
  if (!scope) return null;
  const brand = await brandOwnedBy(db, scope.ownerId, brandId);
  if (!brand || brand.status !== "active" || brand.frozenAt !== null) return null;
  return scope;
}

export async function authorizeAssetWrite(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now: string,
): Promise<{ scope: BrandScope } | { error: "FORBIDDEN" | "NOT_FOUND" }> {
  const scope = await authorizeBrandActor(db, actorId, brandId, "write", now);
  if (scope) {
    const brand = await brandOwnedBy(db, scope.ownerId, brandId);
    if (!brand || brand.status !== "active" || brand.frozenAt !== null) return { error: "NOT_FOUND" };
    return { scope };
  }
  const read = await authorizeAssetRead(db, actorId, brandId, now);
  if (read && read.role === "read_only") return { error: "FORBIDDEN" };
  return { error: "NOT_FOUND" };
}

export async function withLockedAssetWrite<T>(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
  now: string,
  work: (tx: TransactionConnection, ownerId: string) => Promise<T>,
): Promise<T | { error: "FORBIDDEN" | "NOT_FOUND" }> {
  return db.transaction(async (tx) => {
    const initial = await authorizeAssetWrite(tx, actorId, brandId, now);
    if ("error" in initial) return { error: initial.error };
    if (!await new BrandDao(tx).lockOwner(initial.scope.ownerId)) return { error: "NOT_FOUND" };
    const verified = await authorizeAssetWrite(tx, actorId, brandId, now);
    if ("error" in verified) return { error: verified.error };
    return work(tx, verified.scope.ownerId);
  });
}
