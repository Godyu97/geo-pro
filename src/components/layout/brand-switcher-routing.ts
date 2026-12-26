import { brandIdSchema } from "../../features/brands/contracts.ts";
import { resolveSidebarBrandId } from "./sidebar-brand.ts";
import { normalizeWorkspacePath } from "./workspace-section.ts";

const staticBrandQueryRoutes = new Set([
  "/dashboard/brands/questions",
  "/dashboard/brands/local-observations",
  "/dashboard/brands/stores",
  "/dashboard/brands/industry-packs",
]);

const nonBrandContextRoutes = new Set([
  "/dashboard/brands",
  "/dashboard/brands/new",
]);

/**
 * Query parameters that represent module-level preferences rather than
 * sub-resources bound to a specific brand (e.g. promptSetId, cluster, snapshotId).
 */
const crossBrandQueryKeys = new Set([
  "track",
  "sourceMode",
  "region",
  "requestedNetworkMode",
  "from",
  "to",
  "status",
  "priority",
  "kind",
  "state",
  "currency",
]);

export function resolveActiveBrandId({
  pathname,
  brandIds,
  contextBrandId,
  accessibleBrandIds,
  defaultBrandId,
}: {
  pathname: string;
  brandIds: readonly string[];
  contextBrandId?: string | null;
  accessibleBrandIds: readonly string[];
  defaultBrandId: string | null;
}): string | null {
  const urlBrandId = resolveSidebarBrandId(pathname, brandIds, contextBrandId);
  if (urlBrandId) {
    return accessibleBrandIds.includes(urlBrandId) ? urlBrandId : null;
  }

  if (accessibleBrandIds.length === 1) {
    return accessibleBrandIds[0] ?? null;
  }

  const normPath = normalizeWorkspacePath(pathname);
  if (
    nonBrandContextRoutes.has(normPath)
    || normPath === "/dashboard/admin"
    || normPath.startsWith("/dashboard/admin/")
    || normPath === "/dashboard/maintenance"
    || normPath.startsWith("/dashboard/maintenance/")
  ) {
    return null;
  }

  return defaultBrandId && accessibleBrandIds.includes(defaultBrandId)
    ? defaultBrandId
    : null;
}

function searchEntries(searchParams: URLSearchParams | Readonly<Record<string, string | string[] | undefined>>) {
  if (searchParams instanceof URLSearchParams) {
    return [...searchParams.entries()];
  }
  const entries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === "string") entries.push([key, value]);
    else if (Array.isArray(value)) {
      for (const item of value) entries.push([key, item]);
    }
  }
  return entries;
}

export function buildBrandSwitchHref(
  pathname: string,
  searchParams: URLSearchParams | Readonly<Record<string, string | string[] | undefined>>,
  targetBrandId: string,
): string {
  const normPath = normalizeWorkspacePath(pathname);
  const encodedBrand = encodeURIComponent(targetBrandId);

  if (normPath === "/dashboard/brands" || normPath === "/dashboard/brands/new") {
    return `/dashboard/brands/${encodedBrand}`;
  }

  if (!staticBrandQueryRoutes.has(normPath)) {
    const brandRouteMatch = normPath.match(/^\/dashboard\/brands\/([^/]+)(\/.*)?$/);
    if (brandRouteMatch && brandIdSchema.safeParse(brandRouteMatch[1]).success) {
      const rest = brandRouteMatch[2] ?? "";
      return `/dashboard/brands/${encodedBrand}${rest}`;
    }
  }

  if (normPath.startsWith("/dashboard/monitoring/runs/")) {
    return `/dashboard/monitoring/overview?brandId=${encodedBrand}`;
  }
  if (normPath.startsWith("/dashboard/monitoring/evidence/")) {
    return `/dashboard/monitoring/answers?brandId=${encodedBrand}`;
  }
  if (normPath.startsWith("/dashboard/optimization/")) {
    return `/dashboard/optimization?brandId=${encodedBrand}`;
  }
  if (
    normPath.startsWith("/dashboard/content/briefs/")
    || normPath.startsWith("/dashboard/content/batches/")
    || normPath.startsWith("/dashboard/content/versions/")
    || normPath.startsWith("/dashboard/content/publications/")
  ) {
    return `/dashboard/content?brandId=${encodedBrand}`;
  }
  if (normPath.startsWith("/dashboard/reports/shares/")) {
    return `/dashboard/reports/shares?brandId=${encodedBrand}`;
  }
  if (
    normPath === "/dashboard/admin"
    || normPath.startsWith("/dashboard/admin/")
    || normPath === "/dashboard/maintenance"
    || normPath.startsWith("/dashboard/maintenance/")
  ) {
    return `/dashboard?brandId=${encodedBrand}`;
  }

  const nextParams = new URLSearchParams();
  nextParams.set("brandId", targetBrandId);
  for (const [key, value] of searchEntries(searchParams)) {
    if (crossBrandQueryKeys.has(key) && value.trim()) {
      nextParams.append(key, value);
    }
  }
  return `${normPath}?${nextParams.toString()}`;
}
