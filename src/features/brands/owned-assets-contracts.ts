import { z } from "zod";
import { isNativeCitationOrigin } from "../evidence/contracts.ts";
import { normalizeUrl } from "../evidence/normalize-url.ts";
import { brandIdSchema, publicHttpUrl } from "./contracts.ts";

export const ownedAssetRecordTypes = ["owned_domain", "owned_account"] as const;
export type OwnedAssetRecordType = (typeof ownedAssetRecordTypes)[number];

export const ownedAssetStatuses = ["active", "revoked"] as const;
export type OwnedAssetStatus = (typeof ownedAssetStatuses)[number];

export const ownedAssetMatchKinds = ["exact_url", "account_prefix", "domain_exact", "subdomain"] as const;
export type OwnedAssetMatchKind = (typeof ownedAssetMatchKinds)[number];

export const ownedAssetErrors = {
  SESSION_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  SHARED_PLATFORM_DOMAIN_NOT_ALLOWED: 400,
  OWNED_DOMAIN_REQUIRES_ROOT: 400,
  OWNED_ACCOUNT_REQUIRES_SPECIFIC_PAGE: 400,
  DUPLICATE_ACTIVE_ASSET: 409,
  ALREADY_REVOKED: 409,
  OPERATION_CONFLICT: 409,
  SERVICE_UNAVAILABLE: 503,
} as const;
export type OwnedAssetError = keyof typeof ownedAssetErrors;

export const SHARED_PLATFORM_ROOT_DOMAINS: readonly string[] = [
  "zhihu.com",
  "weixin.qq.com",
  "qq.com",
  "baidu.com",
  "bilibili.com",
  "xiaohongshu.com",
  "xhslink.com",
  "douyin.com",
  "toutiao.com",
  "ixigua.com",
  "weibo.com",
  "weibo.cn",
  "kuaishou.com",
  "jianshu.com",
  "csdn.net",
  "cnblogs.com",
  "juejin.cn",
  "segmentfault.com",
  "oschina.net",
  "51cto.com",
  "infoq.cn",
  "36kr.com",
  "sspai.com",
  "douban.com",
  "sohu.com",
  "163.com",
  "sina.com.cn",
  "ifeng.com",
  "feishu.cn",
  "yuque.com",
  "notion.site",
  "github.com",
  "github.io",
  "pages.dev",
  "vercel.app",
  "wordpress.com",
  "blogspot.com",
  "b23.tv",
  "baidu.cn",
  "gitee.com",
  "medium.com",
  "youtube.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "reddit.com",
  "tiktok.com",
  "wikipedia.org",
];

const genericDirectorySegments = new Set([
  "org",
  "question",
  "answer",
  "article",
  "video",
  "post",
  "people",
  "column",
  "s",
  "u",
  "user",
  "users",
  "channel",
  "c",
  "profile",
  "home",
  "index",
  "explore",
  "hot",
  "search",
]);

function cleanHost(hostname: string) {
  return hostname.toLowerCase().replace(/\.$/, "");
}

function stripLeadingWww(hostname: string) {
  const host = cleanHost(hostname);
  return host.startsWith("www.") ? host.slice(4) : host;
}

export function isSharedPlatformHost(hostname: string): boolean {
  const host = cleanHost(hostname);
  if (!host) return false;
  return SHARED_PLATFORM_ROOT_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function normalizePathNoTrailingSlash(pathname: string) {
  if (!pathname || pathname === "/") return "/";
  return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

export type NormalizeOwnedAssetResult =
  | { ok: true; normalizedTarget: string }
  | { ok: false; error: Extract<OwnedAssetError, "INVALID_INPUT" | "SHARED_PLATFORM_DOMAIN_NOT_ALLOWED" | "OWNED_DOMAIN_REQUIRES_ROOT" | "OWNED_ACCOUNT_REQUIRES_SPECIFIC_PAGE"> };

export function normalizeOwnedAssetTarget(recordType: OwnedAssetRecordType, rawUrl: string): NormalizeOwnedAssetResult {
  const trimmed = rawUrl.trim();
  if (!trimmed || !publicHttpUrl(trimmed)) return { ok: false, error: "INVALID_INPUT" };
  const url = new URL(trimmed);
  if (url.port || Array.from(url.searchParams.keys()).some((key) =>
    /^(?:access_token|token|api[_-]?key|secret|password|session|auth|signature)$/i.test(key))) return { ok: false, error: "INVALID_INPUT" };
  const host = cleanHost(url.hostname);

  if (recordType === "owned_domain") {
    if (isSharedPlatformHost(host) || /^(?:com|net|org|gov|edu|co|ac)\.[a-z]{2}$/.test(host)) {
      return { ok: false, error: "SHARED_PLATFORM_DOMAIN_NOT_ALLOWED" };
    }
    const pathname = url.pathname || "/";
    if (pathname !== "/" || url.search.length > 0) {
      return { ok: false, error: "OWNED_DOMAIN_REQUIRES_ROOT" };
    }
    return { ok: true, normalizedTarget: `https://${host}` };
  }

  const normalizedUrl = new URL(normalizeUrl(url.href));
  const pathname = normalizePathNoTrailingSlash(normalizedUrl.pathname);
  if (pathname === "/" || pathname.includes("//")) {
    return { ok: false, error: "OWNED_ACCOUNT_REQUIRES_SPECIFIC_PAGE" };
  }
  if (!normalizedUrl.searchParams.get("id") && !normalizedUrl.searchParams.get("__biz")) {
    const segments = pathname.split("/").filter(Boolean);
    if (segments.length === 1 && genericDirectorySegments.has(segments[0].toLowerCase())) {
      return { ok: false, error: "OWNED_ACCOUNT_REQUIRES_SPECIFIC_PAGE" };
    }
  }
  normalizedUrl.searchParams.sort();
  if (normalizedUrl.href.length > 2048) return { ok: false, error: "INVALID_INPUT" };
  return { ok: true, normalizedTarget: normalizedUrl.href };
}

function boundedText(min: number, max: number) {
  return z.string().trim().refine((value) => {
    return [...value].length >= min && value.length <= max && value.isWellFormed() && !value.includes("\0");
  });
}

export const ownedAssetRecordSchema = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1).max(128),
  recordType: z.enum(ownedAssetRecordTypes),
  rawUrl: z.string().min(1).max(2048),
  normalizedTarget: z.string().min(1).max(2048),
  platformName: z.string().min(1).max(80),
  proofNote: z.string().min(2).max(500),
  status: z.enum(ownedAssetStatuses),
  createdBy: z.string().min(1).max(128),
  createdAt: z.iso.datetime({ precision: 3 }),
  revokedBy: z.string().min(1).max(128).nullable(),
  revokedAt: z.iso.datetime({ precision: 3 }).nullable(),
  revokeReason: z.string().max(500).nullable(),
});
export type OwnedAssetRecord = z.infer<typeof ownedAssetRecordSchema>;

export const matchingAssetSchema = ownedAssetRecordSchema.pick({
  id: true, recordType: true, normalizedTarget: true, platformName: true,
  proofNote: true, status: true, createdAt: true,
});
export type MatchingAsset = z.infer<typeof matchingAssetSchema>;

export const citationOwnershipSuggestionSchema = z.object({
  assetId: brandIdSchema,
  suggestedOwnership: z.enum(ownedAssetRecordTypes),
  matchKind: z.enum(ownedAssetMatchKinds),
  platformName: z.string().min(1).max(80),
  normalizedTarget: z.string().min(1).max(2048),
  proofNote: z.string().min(2).max(500),
});
export type CitationOwnershipSuggestion = z.infer<typeof citationOwnershipSuggestionSchema>;

export const createOwnedAssetSchema = z.strictObject({
  action: z.literal("create"),
  operationId: brandIdSchema,
  recordType: z.enum(ownedAssetRecordTypes),
  rawUrl: boundedText(1, 2048),
  platformName: boundedText(1, 80),
  proofNote: boundedText(2, 500),
});
export type CreateOwnedAssetInput = z.infer<typeof createOwnedAssetSchema>;

export const revokeOwnedAssetSchema = z.strictObject({
  action: z.literal("revoke"),
  operationId: brandIdSchema,
  assetId: brandIdSchema,
  reason: z.string().trim().max(500).refine((value) => value.isWellFormed() && !value.includes("\0")).nullable().optional(),
});
export type RevokeOwnedAssetInput = z.infer<typeof revokeOwnedAssetSchema>;

export const ownedAssetCommandSchema = z.discriminatedUnion("action", [
  createOwnedAssetSchema,
  revokeOwnedAssetSchema,
]);
export type OwnedAssetCommand = z.infer<typeof ownedAssetCommandSchema>;

type SuggestionCitationCandidate = {
  id: string;
  rawUrl: string;
  normalizedUrl?: string;
  citationOrigin: string;
};

type MatchCandidate = {
  suggestion: CitationOwnershipSuggestion;
  rank: number;
  specificity: number;
  createdAt: string;
  id: string;
};

const matchKindRank: Record<OwnedAssetMatchKind, number> = {
  exact_url: 4,
  account_prefix: 3,
  domain_exact: 2,
  subdomain: 1,
};

function compareMatches(left: MatchCandidate, right: MatchCandidate) {
  if (left.rank !== right.rank) return right.rank - left.rank;
  if (left.specificity !== right.specificity) return right.specificity - left.specificity;
  if (left.createdAt !== right.createdAt) return left.createdAt > right.createdAt ? -1 : 1;
  return left.id.localeCompare(right.id);
}

// Only known account routes own descendants. An arbitrary shared page is exact-only.
function isAccountPath(host: string, path: string) {
  switch (host) {
    case "zhihu.com": return /^\/(org|people)\/[^/]+$/.test(path);
    case "space.bilibili.com": return /^\/\d+$/.test(path);
    case "xiaohongshu.com": return /^\/user\/profile\/[^/]+$/.test(path);
    case "douyin.com": return /^\/user\/[^/]+$/.test(path);
    default: return false;
  }
}

export function matchCitationAgainstOwnedAssets(
  citation: SuggestionCitationCandidate,
  assets: readonly MatchingAsset[],
): CitationOwnershipSuggestion | null {
  if (!isNativeCitationOrigin(citation.citationOrigin)) return null;
  const citNormalized = normalizeUrl(citation.normalizedUrl ?? citation.rawUrl);
  const citUrl = URL.parse(citNormalized);
  if (!citUrl || citUrl.username || citUrl.password || citUrl.port || (citUrl.protocol !== "http:" && citUrl.protocol !== "https:")) return null;

  const citHost = cleanHost(citUrl.hostname);
  const citCanonicalHost = stripLeadingWww(citHost);
  const citPath = normalizePathNoTrailingSlash(citUrl.pathname);
  citUrl.searchParams.sort();

  let best: MatchCandidate | null = null;
  for (const asset of assets) {
    if (asset.status !== "active") continue;
    const assetUrl = URL.parse(asset.normalizedTarget);
    if (!assetUrl || (assetUrl.protocol !== "http:" && assetUrl.protocol !== "https:")) continue;

    const assetHost = cleanHost(assetUrl.hostname);
    let matchKind: OwnedAssetMatchKind | null = null;
    let specificity = 0;

    if (asset.recordType === "owned_account") {
      const assetPath = normalizePathNoTrailingSlash(assetUrl.pathname);
      if (assetPath === "/" || citCanonicalHost !== stripLeadingWww(assetHost)) continue;
      // Preserve identity parameters, including duplicates. normalizeUrl removes tracking keys.
      assetUrl.searchParams.sort();
      if (citUrl.searchParams.toString() !== assetUrl.searchParams.toString()) continue;
      if (citPath === assetPath) {
        matchKind = "exact_url";
        specificity = assetPath.length;
      } else if (!assetUrl.search && isAccountPath(citCanonicalHost, assetPath) && citPath.startsWith(`${assetPath}/`)) {
        matchKind = "account_prefix";
        specificity = assetPath.length;
      }
    } else {
      // Defense-in-depth: never auto-match a shared platform domain as owned_domain.
      if (isSharedPlatformHost(assetHost) || isSharedPlatformHost(citHost)) continue;
      if (citHost === assetHost) {
        matchKind = "domain_exact";
        specificity = assetHost.length;
      } else if (citHost.endsWith(`.${assetHost}`)) {
        matchKind = "subdomain";
        specificity = assetHost.length;
      }
    }

    if (!matchKind) continue;
    const candidate: MatchCandidate = {
      suggestion: {
        assetId: asset.id,
        suggestedOwnership: asset.recordType,
        matchKind,
        platformName: asset.platformName,
        normalizedTarget: asset.normalizedTarget,
        proofNote: asset.proofNote,
      },
      rank: matchKindRank[matchKind],
      specificity,
      createdAt: asset.createdAt,
      id: asset.id,
    };
    if (!best || compareMatches(candidate, best) < 0) best = candidate;
  }

  return best?.suggestion ?? null;
}

export function suggestCitationOwnerships(
  citations: readonly SuggestionCitationCandidate[],
  activeAssets: readonly MatchingAsset[],
): Record<string, CitationOwnershipSuggestion> {
  const suggestions: Record<string, CitationOwnershipSuggestion> = {};
  if (activeAssets.length === 0) return suggestions;
  for (const citation of citations) {
    const match = matchCitationAgainstOwnedAssets(citation, activeAssets);
    if (match) suggestions[citation.id] = match;
  }
  return suggestions;
}
