import "server-only";

import type { QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { BrandDao } from "../brands/dao.ts";
import { authorizeBrandActor } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { authorizePlatformAdmin } from "../team-access/platform-role.ts";
import { brandDutyAllows } from "../team-access/rules.ts";

export type DataConnectionBrandScope = {
  brandId: string;
  ownerId: string;
  canWrite: boolean;
};

export type DataConnectionWriteScope = {
  brandId: string;
  ownerId: string;
};

const scopedPaths = new Set([
  "/dashboard/settings/data-connections",
  "/dashboard/settings/sync-authorizations",
  "/dashboard/reports/connector-events",
  "/dashboard/reports/crawler-visits",
]);

export async function readConnectionBrandAccess(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<DataConnectionBrandScope | null> {
  if (!brandIdSchema.safeParse(brandId).success) return null;
  const scope = await authorizeBrandActor(db, actorId, brandId, "read", now);
  if (scope) {
    return {
      brandId: scope.brandId,
      ownerId: scope.ownerId,
      canWrite: brandDutyAllows(scope.role, "write"),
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

export async function authorizeConnectionWrite(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<DataConnectionWriteScope | { error: "FORBIDDEN" | "NOT_FOUND" }> {
  if (!brandIdSchema.safeParse(brandId).success) return { error: "NOT_FOUND" };
  const scope = await authorizeBrandActor(db, actorId, brandId, "write", now);
  if (scope) return { brandId: scope.brandId, ownerId: scope.ownerId };
  const read = await readConnectionBrandAccess(db, actorId, brandId, now);
  if (!read) return { error: "NOT_FOUND" };
  const brand = await new BrandDao(db).owned(read.ownerId, brandId);
  return { error: brand?.status === "active" ? "FORBIDDEN" : "NOT_FOUND" };
}

export async function resolveConnectionScopes(
  db: QueryConnection,
  actorId: string,
  requestedBrandId?: string,
  now = new Date().toISOString(),
): Promise<DataConnectionBrandScope[] | null> {
  if (requestedBrandId !== undefined) {
    const scope = await readConnectionBrandAccess(db, actorId, requestedBrandId, now);
    if (!scope) return null;
    const brand = await new BrandDao(db).owned(scope.ownerId, scope.brandId);
    if (!brand) return null;
    return [{
      ...scope,
      canWrite: scope.canWrite && brand.status === "active",
    }];
  }
  const rows = await new TeamAccessDao(db).accessibleBrands(actorId, now);
  return rows.map((row) => ({
    brandId: row.brandId,
    ownerId: row.ownerId,
    canWrite: brandDutyAllows(row.role, "write"),
  }));
}

export async function dataConnectionsBrandUnavailable(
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
  const raw = brandIds[0]?.trim() ?? "";
  if (!raw) return false;
  if (!brandIdSchema.safeParse(raw).success) return true;
  try {
    return !(await readConnectionBrandAccess(db, actorId, raw));
  } catch {
    return false;
  }
}
