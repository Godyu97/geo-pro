import "server-only";

import type { QueryConnection, TransactionConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { BrandDao } from "../brands/dao.ts";
import { authorizeBrandActor } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { authorizePlatformAdmin } from "../team-access/platform-role.ts";
import { brandDutyAllows } from "../team-access/rules.ts";

export type LocalPresenceBrandScope = {
  brandId: string;
  ownerId: string;
  canWrite: boolean;
};

export type LocalPresenceWriteScope = {
  brandId: string;
  ownerId: string;
};

const industryPacksPath = "/dashboard/brands/industry-packs";
const scopedPaths = new Set([
  industryPacksPath,
  "/dashboard/brands/stores",
  "/dashboard/brands/local-observations",
  "/dashboard/content/media-reviews",
]);

export function brandOwnerPredicate(scopes: readonly { ownerId: string; brandId: string }[], alias?: "b") {
  const brandIdsByOwner = new Map<string, string[]>();
  for (const { ownerId, brandId } of scopes) {
    const ids = brandIdsByOwner.get(ownerId) ?? [];
    ids.push(brandId);
    brandIdsByOwner.set(ownerId, ids);
  }
  const ownerColumn = alias ? `${alias}.owner_id` : "owner_id";
  const brandColumn = alias ? `${alias}.brand_id` : "brand_id";
  const idColumn = alias ? `${alias}.id` : "brand_id";
  const groups = [...brandIdsByOwner];
  return {
    sql: groups.map(([, ids]) => {
      const targetColumn = alias ? idColumn : brandColumn;
      const brandMatch = ids.length === 1 ? "= ?" : `IN (${ids.map(() => "?").join(", ")})`;
      return `(${ownerColumn} = ? AND ${targetColumn} ${brandMatch})`;
    }).join(" OR "),
    values: groups.flatMap(([ownerId, ids]) => [ownerId, ...ids]),
  };
}

export async function readLocalPresenceBrandAccess(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<LocalPresenceBrandScope | null> {
  if (!brandIdSchema.safeParse(brandId).success) return null;
  const scope = await authorizeBrandActor(db, actorId, brandId, "read", now);
  if (scope) {
    const brand = await new BrandDao(db).owned(scope.ownerId, brandId);
    if (!brand) return null;
    return {
      brandId: scope.brandId,
      ownerId: scope.ownerId,
      canWrite: brand.status === "active" && brandDutyAllows(scope.role, "write"),
    };
  }
  if (await authorizePlatformAdmin(db, actorId)) {
    const brand = await new TeamAccessDao(db).brandActor(actorId, brandId);
    if (brand && !brand.frozenAt) {
      return {
        brandId,
        ownerId: brand.ownerId,
        canWrite: false,
      };
    }
  }
  return null;
}

export async function readIndustryPackBrandAccess(
  db: QueryConnection,
  actorId: string,
  brandId: string,
): Promise<LocalPresenceBrandScope | null> {
  const scope = await authorizeBrandActor(db, actorId, brandId, "read");
  if (scope) {
    const brand = await new BrandDao(db).owned(scope.ownerId, brandId);
    if (brand?.status === "active") return { ...scope, canWrite: brandDutyAllows(scope.role, "write") };
  }
  if (await authorizePlatformAdmin(db, actorId)) {
    const brand = await new TeamAccessDao(db).brandActor(actorId, brandId);
    if (brand?.status === "active" && !brand.frozenAt) return { brandId, ownerId: brand.ownerId, canWrite: false };
  }
  return null;
}

export async function authorizeLocalPresenceWrite(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<LocalPresenceWriteScope | { error: "FORBIDDEN" | "NOT_FOUND" }> {
  if (!brandIdSchema.safeParse(brandId).success) return { error: "NOT_FOUND" };
  const scope = await authorizeBrandActor(db, actorId, brandId, "write", now);
  if (scope) return { brandId: scope.brandId, ownerId: scope.ownerId };
  const read = await readLocalPresenceBrandAccess(db, actorId, brandId, now);
  if (!read) return { error: "NOT_FOUND" };
  const brand = await new BrandDao(db).owned(read.ownerId, brandId);
  return { error: brand?.status === "active" ? "FORBIDDEN" : "NOT_FOUND" };
}

export async function lockLocalPresenceWrite(
  tx: TransactionConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<LocalPresenceWriteScope | { error: "FORBIDDEN" | "NOT_FOUND" }> {
  const pre = await authorizeLocalPresenceWrite(tx, actorId, brandId, now);
  if ("error" in pre) return pre;
  if (!await new BrandDao(tx).lockOwner(pre.ownerId)) return { error: "NOT_FOUND" };
  const current = await authorizeLocalPresenceWrite(tx, actorId, brandId, now);
  if ("error" in current) return current;
  if (current.ownerId !== pre.ownerId) return { error: "NOT_FOUND" };
  return current;
}

export async function resolveLocalPresenceScopes(
  db: QueryConnection,
  actorId: string,
  requestedBrandId?: string,
  now = new Date().toISOString(),
): Promise<LocalPresenceBrandScope[] | null> {
  if (requestedBrandId !== undefined) {
    const scope = await readLocalPresenceBrandAccess(db, actorId, requestedBrandId, now);
    return scope ? [scope] : null;
  }
  const rows = await new TeamAccessDao(db).accessibleBrands(actorId, now);
  return rows.map((row) => ({
    brandId: row.brandId,
    ownerId: row.ownerId,
    canWrite: brandDutyAllows(row.role, "write"),
  }));
}

export async function localPresenceBrandUnavailable(
  db: QueryConnection,
  actorId: string,
  requestPath: string | null,
) {
  if (!requestPath) return false;
  const url = new URL(requestPath, "http://localhost");
  if (!scopedPaths.has(url.pathname)) return false;
  const brandIds = url.searchParams.getAll("brandId");
  if (brandIds.length === 0) return false;
  if (brandIds.length > 1) return true;
  const isIndustryPacks = url.pathname === industryPacksPath;
  const raw = isIndustryPacks ? brandIds[0] : brandIds[0]?.trim();
  if (!raw) return isIndustryPacks;
  if (!brandIdSchema.safeParse(raw).success) return true;
  try {
    const readAccess = isIndustryPacks ? readIndustryPackBrandAccess : readLocalPresenceBrandAccess;
    return !(await readAccess(db, actorId, raw));
  } catch {
    return false;
  }
}
