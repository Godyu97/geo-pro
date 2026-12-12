import { z } from "zod";
import { brandIdSchema } from "../brands/contracts.ts";
import { briefStatuses, targetChannelSchema, type BriefStatus } from "./contracts.ts";

export const briefStatusFilters = briefStatuses;
export const batchesPageSchema = z.string().regex(/^[1-9]\d{0,8}$/).transform(Number).catch(1);
export type BriefStatusFilter = BriefStatus | "";

export const versionStatusFilters = [
  "all",
  "pending_review",
  "deliverable",
  "published",
] as const;
export type VersionStatusFilter = (typeof versionStatusFilters)[number];

export type ContentListFilter = {
  q: string;
  briefStatus: BriefStatusFilter;
  versionStatus: VersionStatusFilter;
  channel: string;
};

const briefStatusSet = new Set<string>(briefStatusFilters);
const versionStatusSet = new Set<string>(versionStatusFilters);

function firstString(value: string | string[] | undefined): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

/** Parse and normalize URL searchParams for the content workspace list. */
export function parseContentFilter(
  params: Record<string, string | string[] | undefined>,
): ContentListFilter {
  const q = firstString(params.q).replaceAll("\0", "").trim().slice(0, 200);
  const rawBriefStatus = firstString(params.briefStatus).trim();
  const briefStatus: BriefStatusFilter = briefStatusSet.has(rawBriefStatus)
    ? (rawBriefStatus as BriefStatus)
    : "";
  const rawVersionStatus = (
    firstString(params.versionStatus).trim() || firstString(params.filter).trim()
  );
  const versionStatus: VersionStatusFilter = versionStatusSet.has(rawVersionStatus)
    ? (rawVersionStatus as VersionStatusFilter)
    : "all";
  const rawChannel = firstString(params.channel).trim();
  const parsedChannel = targetChannelSchema.safeParse(rawChannel);
  const channel = parsedChannel.success ? parsedChannel.data : "";
  return { q, briefStatus, versionStatus, channel };
}

export function hasActiveContentFilter(filter: Partial<ContentListFilter>): boolean {
  return Boolean(
    (filter.q && filter.q.trim())
    || filter.briefStatus
    || (filter.versionStatus && filter.versionStatus !== "all")
    || (filter.channel && filter.channel.trim()),
  );
}

export function contentFilterSearchParams(
  filter: Partial<ContentListFilter>,
): URLSearchParams {
  const search = new URLSearchParams();
  const q = filter.q?.trim() ?? "";
  const briefStatus = filter.briefStatus ?? "";
  const versionStatus = filter.versionStatus ?? "all";
  const channel = filter.channel?.trim() ?? "";
  if (q) search.set("q", q);
  if (briefStatus && briefStatusSet.has(briefStatus)) search.set("briefStatus", briefStatus);
  if (versionStatus && versionStatus !== "all" && versionStatusSet.has(versionStatus)) {
    search.set("versionStatus", versionStatus);
  }
  if (channel && targetChannelSchema.safeParse(channel).success) {
    search.set("channel", channel);
  }
  return search;
}

/** Build the /dashboard/content URL preserving brandId and active filters. */
export function contentListHref(
  brandId: string,
  filter: Partial<ContentListFilter> = {},
  extra: { op?: string; batchesPage?: number } = {},
): string {
  const search = new URLSearchParams();
  if (brandId) search.set("brandId", brandId);
  for (const [key, value] of contentFilterSearchParams(filter).entries()) {
    search.set(key, value);
  }
  if (extra.op) search.set("op", extra.op);
  if (extra.batchesPage && extra.batchesPage > 1) search.set("batchesPage", String(extra.batchesPage));
  const query = search.toString();
  return query ? `/dashboard/content?${query}` : "/dashboard/content";
}

/** Build a Brief detail URL, passing safe returnTo only when needed. */
export function contentBriefDetailHref(
  briefId: string,
  brandId: string,
  filter: Partial<ContentListFilter> = {},
  optimizationReturnTo?: string | null,
): string {
  const base = `/dashboard/content/briefs/${encodeURIComponent(briefId)}`;
  if (optimizationReturnTo) {
    return `${base}?returnTo=${encodeURIComponent(optimizationReturnTo)}`;
  }
  if (hasActiveContentFilter(filter)) {
    return `${base}?returnTo=${encodeURIComponent(contentListHref(brandId, filter))}`;
  }
  return base;
}

/** Build a Version detail URL, passing safe returnTo when filters are active. */
export function contentVersionDetailHref(
  versionId: string,
  brandId: string,
  filter: Partial<ContentListFilter> = {},
): string {
  const base = `/dashboard/content/versions/${encodeURIComponent(versionId)}`;
  if (hasActiveContentFilter(filter)) {
    return `${base}?returnTo=${encodeURIComponent(contentListHref(brandId, filter))}`;
  }
  return base;
}

/** Validate a returnTo target so it stays strictly on /dashboard/content. */
export function safeContentReturnTo(value: unknown, expectedBrandId?: string): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/dashboard/content") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  const parsed = URL.parse(trimmed, "https://local.invalid");
  if (!parsed || parsed.origin !== "https://local.invalid") return null;
  if (parsed.pathname !== "/dashboard/content") return null;

  const paramBrand = parsed.searchParams.get("brandId");
  if (paramBrand !== null) {
    if (!brandIdSchema.safeParse(paramBrand).success) return null;
    if (expectedBrandId && paramBrand !== expectedBrandId) return null;
  }

  const targetBrand = expectedBrandId ?? paramBrand ?? "";
  const filter = parseContentFilter(Object.fromEntries(parsed.searchParams.entries()));
  return contentListHref(targetBrand, filter);
}
