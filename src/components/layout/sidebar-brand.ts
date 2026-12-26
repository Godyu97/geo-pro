import { brandIdSchema } from "../../features/brands/contracts.ts";
import { normalizeWorkspacePath } from "./workspace-section.ts";

const brandRoutePattern = /^\/dashboard\/brands\/([^/]+)(?:\/|$)/;

const brandScopedSections = new Set([
  "monitoring",
  "prompts",
  "citations",
  "competitors",
  "optimization",
  "content",
  "reports",
  "assistant",
  "settings",
]);

function validBrandId(raw: string | undefined) {
  if (!raw) return undefined;
  const parsed = brandIdSchema.safeParse(raw.trim());
  return parsed.success ? parsed.data : undefined;
}

/** Extracts a single valid brand UUID from `/dashboard/brands/[id]`, authorized resource context, or `?brandId=…`. */
export function resolveSidebarBrandId(
  pathname: string,
  brandIds: readonly string[],
  contextBrandId?: string | null,
) {
  const pathMatch = normalizeWorkspacePath(pathname).match(brandRoutePattern);
  const pathBrandId = validBrandId(pathMatch?.[1]);
  if (pathBrandId) return pathBrandId;
  const resourceBrandId = validBrandId(contextBrandId ?? undefined);
  if (resourceBrandId) return resourceBrandId;
  return brandIds.length === 1 ? validBrandId(brandIds[0]) : undefined;
}

/** Appends `?brandId=…` only to sidebar entries that accept brand context. */
export function sidebarEntryHref(section: string, href: string, brandId?: string) {
  if (!brandId || !brandScopedSections.has(section)) return href;
  return `${href}?brandId=${encodeURIComponent(brandId)}`;
}
