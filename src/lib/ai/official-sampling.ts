import { z } from "zod";
import type { SearchPolicy } from "./native-search.ts";
import {
  evaluateSearchToolCeiling,
  resolveEffectiveSearchPricing,
  searchToolPricingSchema,
  type SearchToolPricing,
} from "./search-pricing.ts";

export const officialNetworkTriggers = ["triggered", "not_triggered", "unknown"] as const;
export const officialCitationStates = ["complete", "partial", "missing", "unsupported"] as const;
export type OfficialNetworkTrigger = (typeof officialNetworkTriggers)[number];
export type OfficialCitationState = (typeof officialCitationStates)[number];

const MAX_TEXT = 8000;
const citationAnchorSchema = z.strictObject({
  partStart: z.int().min(0).max(MAX_TEXT),
  partLength: z.int().min(1).max(MAX_TEXT),
  start: z.int().min(0).max(MAX_TEXT),
  end: z.int().min(1).max(MAX_TEXT),
}).refine(({ partStart, partLength, start, end }) =>
  start < end && end <= partLength && partStart + partLength <= MAX_TEXT);

type CitationAnchor = z.infer<typeof citationAnchorSchema>;

export type OfficialCitation = {
  url: string;
  title: string | null;
  position: number;
  anchors?: CitationAnchor[];
};

const reportedModelIdSchema = z.string().trim().min(1).max(80);
const reportedModelSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("reported"), value: reportedModelIdSchema }),
  z.strictObject({ state: z.literal("not_provided") }),
  z.strictObject({ state: z.literal("unavailable") }),
]);

export type ToolUsageSource = "usage" | "actions" | "verified_zero" | "missing" | "not_applicable";

export type OfficialCostBreakdown = {
  priceVersion: string | null;
  modelCostMinor: number | null;
  toolCostMinor: number | null;
  retrievalCostMinor: number | null;
  toolBilledUnits: number | null;
  visibleQueryCount: number;
  nativeCitationCount: number;
  toolUsageSource: ToolUsageSource;
};

type OfficialSampleBase = {
  synthetic: false;
  responseId: string | null;
  reportedModel: z.infer<typeof reportedModelSchema>;
  networkTrigger: OfficialNetworkTrigger;
  citations: OfficialCitation[];
  searchResults: OfficialCitation[];
  searchEvidence?: SearchEvidence;
  citationSetState: OfficialCitationState;
  costBreakdown: OfficialCostBreakdown;
};

export type OfficialSample =
  | (OfficialSampleBase & {
    disposition: "adopted";
    rawText: string;
    actualMinor: number;
    currency: string;
    costState: "known";
    reconciliationRequired: false;
  })
  | (OfficialSampleBase & {
    disposition: "safe_failure";
    rawText: null;
    actualMinor: null;
    costState: "known";
    reconciliationRequired: false;
  })
  | (OfficialSampleBase & {
    disposition: "unknown";
    rawText: string | null;
    actualMinor: null;
    costState: "unknown";
    reconciliationRequired: true;
  });

export type OfficialPriceRate = {
  inputMinorPerMillion: number;
  outputMinorPerMillion: number;
  searchTool?: SearchToolPricing;
};

export type OfficialPriceTable = {
  version?: string;
  currency: string;
  models: Record<string, OfficialPriceRate>;
};

export type OfficialSamplingConfig = {
  baseUrl: string;
  apiKey: string;
  productEntry: string;
  priceTable: OfficialPriceTable;
  timeoutMs?: number;
};

const MILLION = 1_000_000;

function parseCredentialFreeHttpUrl(value: string) {
  const url = URL.parse(value);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  return url.username || url.password ? null : url;
}

const rateSchema = z.strictObject({
  inputMinorPerMillion: z.number().int().nonnegative(),
  outputMinorPerMillion: z.number().int().nonnegative(),
  searchTool: searchToolPricingSchema.optional(),
});

export const officialPriceTableSchema = z.strictObject({
  version: z.string().trim().min(1).max(80).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  models: z.record(z.string().trim().min(1).max(80), rateSchema),
});

export const officialSamplingConfigSchema = z.strictObject({
  baseUrl: z.string().trim().min(1).max(300).refine((value) => !value.includes("#") && parseCredentialFreeHttpUrl(value) !== null),
  apiKey: z.string().trim().min(1).max(500),
  productEntry: z.string().trim().min(1).max(200),
  priceTable: officialPriceTableSchema,
  timeoutMs: z.number().int().min(50).max(120_000).optional(),
});

const citationItemSchema = z.looseObject({
  url: z.string().optional(),
  title: z.string().max(200).optional(),
});

const geoSamplingSchema = z.looseObject({
  network_trigger: z.enum(officialNetworkTriggers).optional(),
  tool_status: z.enum(["supported", "unsupported", "ignored"]).optional(),
  citation_support: z.enum(officialCitationStates).optional(),
  citations: z.array(citationItemSchema).max(50).optional(),
  search_results: z.array(citationItemSchema).max(50).optional(),
});

const annotationSchema = z.looseObject({
  type: z.string().optional(),
  url: z.string().optional(),
  title: z.string().optional(),
  start_index: z.unknown().optional(),
  end_index: z.unknown().optional(),
  index_unit: z.unknown().optional(),
});

const outputPartSchema = z.looseObject({
  type: z.string(),
  text: z.string().optional(),
  annotations: z.array(annotationSchema).optional(),
});

const outputItemSchema = z.looseObject({
  type: z.string(),
  kind: z.string().optional(),
  status: z.string().optional(),
  content: z.array(outputPartSchema).optional(),
  action: z.looseObject({
    type: z.string().optional(),
    sources: z.array(z.looseObject({
      type: z.string().optional(),
      url: z.string().optional(),
      title: z.string().optional(),
    })).nullish(),
  }).nullish(),
});

const officialPayloadSchema = z.looseObject({
  id: z.string().optional(),
  status: z.string().optional(),
  model: z.string().optional(),
  output_text: z.string().nullish(),
  output: z.array(outputItemSchema).optional(),
  tools: z.array(z.looseObject({ type: z.string() })).optional().catch(undefined),
  tool_usage: z.unknown().optional(),
  usage: z.looseObject({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative(),
    tool_usage: z.unknown().optional(),
    tool_usage_details: z.unknown().optional(),
    server_tool_use: z.unknown().optional(),
    x_tools: z.unknown().optional(),
    web_search_calls: z.unknown().optional(),
    billed_search_queries: z.unknown().optional(),
  }).nullish(),
  error: z.looseObject({ message: z.string().optional() }).nullish(),
  geo_sampling: geoSamplingSchema.optional(),
});

export type OfficialPayload = z.infer<typeof officialPayloadSchema>;

function trimToUndefined(value: string | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function parseOfficialSamplingConfig(env: Record<string, string | undefined>) {
  const priceText = trimToUndefined(env.GEO_OFFICIAL_SAMPLING_PRICE_TABLE);
  let priceTable: unknown;
  if (priceText) {
    try {
      priceTable = JSON.parse(priceText);
    } catch {
      priceTable = null;
    }
  }
  const timeoutText = trimToUndefined(env.GEO_OFFICIAL_SAMPLING_TIMEOUT_MS);
  return officialSamplingConfigSchema.safeParse({
    baseUrl: trimToUndefined(env.GEO_OFFICIAL_SAMPLING_BASE_URL),
    apiKey: trimToUndefined(env.GEO_OFFICIAL_SAMPLING_API_KEY),
    productEntry: trimToUndefined(env.GEO_OFFICIAL_SAMPLING_PRODUCT_ENTRY),
    priceTable,
    timeoutMs: timeoutText ? Number(timeoutText) : undefined,
  });
}

export function officialResponsesUrl(baseUrl: string) {
  return `${baseUrl.replace(/\/+$/, "")}/responses`;
}

function emptyCostBreakdown(toolUsageSource: ToolUsageSource): OfficialCostBreakdown {
  return {
    priceVersion: null,
    modelCostMinor: null,
    toolCostMinor: null,
    retrievalCostMinor: null,
    toolBilledUnits: null,
    visibleQueryCount: 0,
    nativeCitationCount: 0,
    toolUsageSource,
  };
}

export function unknownOfficialSample(rawText: string | null = null): OfficialSample {
  return {
    disposition: "unknown",
    synthetic: false,
    responseId: null,
    rawText: rawText && rawText.length <= MAX_TEXT ? rawText : null,
    reportedModel: { state: "unavailable" },
    networkTrigger: "unknown",
    citations: [],
    searchResults: [],
    citationSetState: "missing",
    actualMinor: null,
    costState: "unknown",
    reconciliationRequired: true,
    costBreakdown: emptyCostBreakdown("missing"),
  };
}

export function safeFailureOfficialSample(): OfficialSample {
  return {
    disposition: "safe_failure",
    synthetic: false,
    responseId: null,
    rawText: null,
    reportedModel: { state: "unavailable" },
    networkTrigger: "unknown",
    citations: [],
    searchResults: [],
    citationSetState: "missing",
    actualMinor: null,
    costState: "known",
    reconciliationRequired: false,
    costBreakdown: emptyCostBreakdown("not_applicable"),
  };
}

export function officialNetworkFacts(trigger: OfficialNetworkTrigger, searchRequired: 0 | 1) {
  if (trigger === "triggered") {
    return {
      actualNetwork: "true" as const,
      triggerEvidence: "observed" as const,
      qualifiesRequiredSearch: searchRequired === 1 ? 1 as const : 0 as const,
    };
  }
  if (trigger === "not_triggered") {
    return { actualNetwork: "false" as const, triggerEvidence: "none" as const, qualifiesRequiredSearch: 0 as const };
  }
  return { actualNetwork: "unknown" as const, triggerEvidence: "none" as const, qualifiesRequiredSearch: 0 as const };
}

function citationUrl(value: string | undefined) {
  if (!value || value.length > 2000) return null;
  const href = parseCredentialFreeHttpUrl(value)?.href;
  return href && href.length <= 2000 ? href : null;
}

function citationsFrom(items: Array<{ url?: string; title?: string }> | undefined) {
  const citations: OfficialCitation[] = [];
  let invalid = 0;
  for (const item of items ?? []) {
    const url = citationUrl(item.url);
    if (!url) {
      invalid += 1;
      continue;
    }
    citations.push({
      url,
      title: item.title?.trim() ? item.title.trim().slice(0, 200) : null,
      position: citations.length + 1,
    });
  }
  return { citations, invalid };
}

function answerParts(payload: OfficialPayload) {
  return (payload.output ?? []).flatMap((item) =>
    item.type === "message" ? (item.content ?? []).filter((part) => part.type === "output_text" && part.text) : [],
  );
}

function isCharacterBoundary(text: string, offset: number) {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return !(before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff);
}

export function officialCitationRange(anchor: CitationAnchor, answer: string) {
  const { partStart, partLength, start, end } = anchor;
  const range = { start: partStart + start, end: partStart + end };
  const partEnd = partStart + partLength;
  if (partEnd > answer.length
    || ![partStart, range.start, range.end, partEnd].every((offset) => isCharacterBoundary(answer, offset))) return null;
  return range;
}

const providerIndexSchema = z.int().min(0).lt(MAX_TEXT);

function annotationAnchor(
  annotation: z.infer<typeof annotationSchema>,
  text: string,
  partStart: number,
  codePointOffsets: number[],
): CitationAnchor | null {
  const first = providerIndexSchema.safeParse(annotation.start_index).data;
  const last = providerIndexSchema.safeParse(annotation.end_index).data;
  if (first === undefined || last === undefined || first > last) return null;

  // Responses describes the first and last characters. Store a half-open UTF-16 range for the DOM.
  const utf16End = last + 1;
  const codePointStart = codePointOffsets[first];
  const codePointEnd = codePointOffsets[utf16End];
  const unit = annotation.index_unit;
  if (unit === undefined && (first !== codePointStart || utf16End !== codePointEnd)) return null;
  if (unit !== undefined && unit !== "utf16" && unit !== "unicode_code_point") return null;
  const start = unit === "unicode_code_point" ? codePointStart : first;
  const end = unit === "unicode_code_point" ? codePointEnd : utf16End;
  if (start === undefined || end === undefined || end > text.length
    || !isCharacterBoundary(text, start) || !isCharacterBoundary(text, end)) return null;
  return { partStart, partLength: text.length, start, end };
}

function attachCitationAnchors(citations: OfficialCitation[], parts: ReturnType<typeof answerParts>) {
  const byUrl = new Map<string, OfficialCitation>();
  for (const citation of citations) {
    if (!byUrl.has(citation.url)) byUrl.set(citation.url, citation);
  }
  let partStart = 0;
  for (const part of parts) {
    const text = part.text ?? "";
    if (partStart + text.length > MAX_TEXT) break;
    const offsets = [0];
    for (const character of text) offsets.push(offsets[offsets.length - 1] + character.length);
    for (const annotation of part.annotations ?? []) {
      if (annotation.type !== "url_citation") continue;
      const url = citationUrl(annotation.url);
      const citation = url && byUrl.get(url);
      if (!citation || (citation.anchors?.length ?? 0) >= 40) continue;
      const anchor = annotationAnchor(annotation, text, partStart, offsets);
      if (anchor) (citation.anchors ??= []).push(anchor);
    }
    partStart += text.length;
  }
}

function classifyCitations(
  parts: ReturnType<typeof answerParts>,
  geo: OfficialPayload["geo_sampling"],
  capability: "complete" | "partial" | "unsupported",
): { citationSetState: OfficialCitationState; citations: OfficialCitation[] } {
  const annotations = citationsFrom(parts.flatMap((part) =>
    (part.annotations ?? []).filter((annotation) => annotation.type === "url_citation"),
  ));
  const provider = citationsFrom(geo?.citations);
  const providerUrls = new Set(provider.citations.map((citation) => citation.url));
  const additional = annotations.citations.filter((citation) => !providerUrls.has(citation.url));
  const citations = [...provider.citations, ...additional].map((citation, index) => ({ ...citation, position: index + 1 }));
  attachCitationAnchors(citations, parts);
  const support = geo?.citation_support;
  if (capability === "unsupported" || support === "unsupported") return { citationSetState: "unsupported", citations };

  const allPartsObserved = parts.length > 0 && parts.every((part) => part.annotations !== undefined);
  // Legacy replies with a single text part or only top-level text can use an answer-level list.
  const hasProviderList = geo?.citations !== undefined;
  const complete = capability === "complete" && support !== "partial" && support !== "missing"
    && (allPartsObserved || (parts.length <= 1 && hasProviderList))
    && annotations.invalid === 0 && provider.invalid === 0
    && (!hasProviderList || additional.length === 0);
  const citationSetState = complete ? "complete" : citations.length > 0 ? "partial" : "missing";
  return { citationSetState, citations };
}

const searchActionSchema = z.strictObject({
  id: z.string().max(200).nullable(),
  type: z.enum(["search", "image_search", "open_page", "find_in_page", "unknown"]),
  status: z.enum(["completed", "in_progress", "searching", "failed", "incomplete", "cancelled", "unknown"]),
  access: z.enum(["web", "cache", "unsupported", "unspecified"]),
  error: z.boolean(),
  queries: z.array(z.string().min(1).max(2000)),
  // Positions in searchResults. A missing list is different from an observed empty list.
  sources: z.array(z.int().positive()).nullable(),
});

const searchEvidenceSchema = z.strictObject({
  reason: z.enum([
    "completed",
    "offGuaranteed",
    "exhaustive",
    "conflict",
    "toolUnsupported",
    "toolIgnored",
    "cache",
    "unverified",
    "noCall",
  ]),
  actions: z.array(searchActionSchema),
  truncated: z.boolean(),
});
export type SearchEvidence = z.infer<typeof searchEvidenceSchema>;
type SearchAction = z.infer<typeof searchActionSchema>;

// These guarantees belong to the selected adapter, never to a response extension.
type SearchGuarantee = "offGuaranteed" | "exhaustive";

function classifySearchActionType(itemKind: unknown, rawActionType: unknown): {
  type: SearchAction["type"];
  conflict: boolean;
} {
  let kindType: SearchAction["type"] | null = null;
  if (itemKind !== undefined && itemKind !== null) {
    if (typeof itemKind !== "string") {
      kindType = "unknown";
    } else {
      const normalized = itemKind.trim().toLowerCase();
      if (normalized === "web_search" || normalized === "search" || normalized === "deep_search") {
        kindType = "search";
      } else if (normalized === "image_search" || normalized === "deep_image_search") {
        kindType = "image_search";
      } else if (
        normalized === "open_page"
        || normalized === "fetch"
        || normalized === "web_fetch"
        || normalized === "read_url"
        || normalized === "deepseek_read_url"
      ) {
        kindType = "open_page";
      } else if (normalized === "find_in_page") {
        kindType = "find_in_page";
      } else {
        kindType = "unknown";
      }
    }
  }

  let actionType: SearchAction["type"] | null = null;
  if (rawActionType !== undefined && rawActionType !== null) {
    const parsed = searchActionSchema.shape.type.catch("unknown").parse(rawActionType);
    actionType = parsed;
  }

  if (kindType === "image_search" || kindType === "open_page" || kindType === "find_in_page") {
    if (actionType === null || actionType === "search" || actionType === kindType) {
      return { type: kindType, conflict: false };
    }
    return { type: kindType, conflict: true };
  }
  if (kindType === "unknown") {
    return { type: "unknown", conflict: actionType === "search" };
  }
  if (kindType === "search") {
    if (actionType !== null && actionType !== "search") {
      return { type: actionType, conflict: true };
    }
    return { type: "search", conflict: false };
  }
  return { type: actionType ?? "unknown", conflict: false };
}

function searchAccess(fields: Record<string, unknown>[], allowedSet: ReadonlySet<string>): SearchAction["access"] {
  let access: SearchAction["access"] = "unspecified";
  for (const field of fields) {
    if (field.external_web_access === false || field.access_mode === "cache") return "cache";
    const sourceAllowed = field.source === undefined
      || field.source === "web"
      || (typeof field.source === "string" && allowedSet.has(field.source));
    if ((field.external_web_access !== undefined && field.external_web_access !== true)
      || (field.access_mode !== undefined && field.access_mode !== "live" && field.access_mode !== "web")
      || !sourceAllowed) return "unsupported";
    if (field.external_web_access === true || field.access_mode === "live") access = "web";
  }
  return access;
}

export function completedWebSearch(action: SearchAction) {
  return action.type === "search" && action.status === "completed" && !action.error
    && action.access !== "cache" && action.access !== "unsupported";
}

function inspectSearch(
  payload: OfficialPayload,
  requested: "on" | "off" | "unknown",
  guarantee?: SearchGuarantee,
  allowedSources?: readonly string[] | null,
) {
  const allowedSet = new Set(allowedSources ?? []);
  const actions: SearchAction[] = [];
  const tools = payload.tools?.filter((tool) => tool.type === "web_search" || tool.type === "web_search_preview" || tool.type === "deepseek_web_search") ?? [];
  const byId = new Map<string, SearchAction>();
  let toolAccess = searchAccess([payload, payload.geo_sampling ?? {}, ...tools], allowedSet);
  for (const tool of tools) {
    if (!("sources" in tool) || tool.sources === undefined) continue;
    const rawSources = tool.sources;
    if (!Array.isArray(rawSources) || rawSources.length === 0
      || !rawSources.every((entry) => typeof entry === "string" && (entry === "web" || allowedSet.has(entry)))) {
      toolAccess = "unsupported";
    }
  }
  const searchResults: OfficialCitation[] = [];
  const positions = new Map<string, number>();
  let truncated = false;
  function addCandidate(source: { url?: string; title?: string }) {
    const url = citationUrl(source.url);
    if (!url) {
      truncated = true;
      return null;
    }
    const existing = positions.get(url);
    if (existing) return existing;
    const position = searchResults.length + 1;
    searchResults.push({ url, title: source.title?.trim().slice(0, 200) || null, position });
    positions.set(url, position);
    return position;
  }
  for (const item of payload.output ?? []) {
    if (item.type !== "web_search_call") continue;
    const raw = item.action;
    const id = responseLocator(typeof item.id === "string" ? item.id : undefined);
    const { type, conflict } = classifySearchActionType(item.kind, raw?.type);
    const status = searchActionSchema.shape.status.catch("unknown").parse(item.status);
    const localAccess = searchAccess([item, raw ?? {}], allowedSet);
    const access = toolAccess === "cache" || toolAccess === "unsupported" || localAccess === "unspecified"
      ? toolAccess : localAccess;
    let action = id ? byId.get(id) : undefined;
    if (!action) {
      action = { id, type, status, access, error: false, queries: [], sources: null };
      actions.push(action);
      if (id) byId.set(id, action);
    }
    // Keep terminal failures and access restrictions even if a later event omits them.
    if (action.type === "unknown") action.type = type;
    else if (type !== "unknown" && type !== action.type) {
      action.error = true;
      if (action.type === "search") action.type = type;
    }
    if (conflict) action.error = true;
    const failed = ["failed", "incomplete", "cancelled"].includes(status);
    if (failed || (!action.error && action.status !== "completed")) action.status = status;
    if (access !== "unspecified" && action.access !== "cache" && action.access !== "unsupported") action.access = access;
    if (item.error != null || raw?.error != null || item.tool_error != null || raw?.tool_error != null
      || failed) action.error = true;
    if (action.type !== "search") continue;
    const queries = raw?.queries ?? (raw?.query ? [raw.query] : []);
    if (Array.isArray(queries)) {
      for (const query of queries) {
        if (typeof query !== "string" || !query.trim() || query.length > 2000 || query.includes("\0")) {
          truncated = true;
        } else if (action.queries.length >= 2000) {
          truncated = true;
        } else if (!action.queries.includes(query)) action.queries.push(query);
      }
    }
    for (const source of raw?.sources ?? []) {
      if (source.type !== undefined && source.type !== "url"
        && !(typeof source.type === "string" && allowedSet.has(source.type))) {
        action.access = "unsupported";
        continue;
      }
      const position = addCandidate(source);
      if (position && position <= 40 && !action.sources?.includes(position)) (action.sources ??= []).push(position);
      if (position && position > 40) truncated = true;
    }
    if (raw?.sources?.length === 0 && status === "completed" && !truncated) action.sources ??= [];
  }
  for (const source of payload.geo_sampling?.search_results ?? []) addCandidate(source);

  const completed = actions.some(completedWebSearch);
  const explicit = payload.geo_sampling?.network_trigger;
  const negative = !actions.length && !payload.geo_sampling?.search_results?.length && !payload.error && payload.status === "completed"
    && ((guarantee === "offGuaranteed" && requested === "off") || (guarantee === "exhaustive" && payload.output !== undefined));
  let reason: SearchEvidence["reason"] = actions.length ? "unverified" : "noCall";
  if (payload.error || payload.tool_error || payload.geo_sampling?.tool_error || (completed && (requested === "off" || explicit === "not_triggered"))
    || (!completed && explicit === "triggered")) reason = "conflict";
  else if (completed) reason = "completed";
  else if (negative) reason = guarantee;
  else if (requested === "on") {
    if (payload.geo_sampling?.tool_status === "unsupported" || toolAccess === "unsupported") reason = "toolUnsupported";
    else if (payload.geo_sampling?.tool_status === "ignored"
      || (Array.isArray(payload.tools) && payload.tools.length === 0 && actions.length === 0)) reason = "toolIgnored";
    else if (toolAccess === "cache") reason = "cache";
  }
  const networkTrigger: OfficialNetworkTrigger = reason === "completed" ? "triggered"
    : reason === "offGuaranteed" || reason === "exhaustive" ? "not_triggered" : "unknown";
  return { networkTrigger, searchEvidence: { reason, actions, truncated }, searchResults };
}

export function priceMinor(usage: { input_tokens: number; output_tokens: number } | null | undefined, model: string, table: OfficialPriceTable) {
  const rate = Object.hasOwn(table.models, model) ? table.models[model] : undefined;
  if (!usage || !rate) return null;
  const numerator = usage.input_tokens * rate.inputMinorPerMillion + usage.output_tokens * rate.outputMinorPerMillion;
  if (!Number.isSafeInteger(numerator) || numerator < 0) return null;
  return Math.ceil(numerator / MILLION);
}

type ParsedCount =
  | { present: false }
  | { present: true; valid: true; value: number }
  | { present: true; valid: false };

function parseNonNegSafeInt(value: unknown): ParsedCount {
  if (value === undefined || value === null) return { present: false };
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return { present: true, valid: true, value };
  }
  return { present: true, valid: false };
}

function combineParsedCounts(values: ParsedCount[]): ParsedCount {
  let agreed: number | null = null;
  for (const parsed of values) {
    if (!parsed.present) continue;
    if (!parsed.valid) return { present: true, valid: false };
    if (agreed !== null && agreed !== parsed.value) return { present: true, valid: false };
    agreed = parsed.value;
  }
  return agreed === null ? { present: false } : { present: true, valid: true, value: agreed };
}

function combineUsageCounts(values: unknown[]): ParsedCount {
  return combineParsedCounts(values.map(parseNonNegSafeInt));
}

function readToolUsageObject(raw: unknown): { ok: true; record: Record<string, unknown> } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, record: {} };
  if (typeof raw !== "object" || Array.isArray(raw)) return { ok: false };
  return { ok: true, record: raw as Record<string, unknown> };
}

function readCountOrNested(raw: unknown, keys: readonly string[]): ParsedCount {
  if (raw === undefined || raw === null) return { present: false };
  if (typeof raw === "number") return parseNonNegSafeInt(raw);
  if (typeof raw !== "object" || Array.isArray(raw)) return { present: true, valid: false };
  const record = raw as Record<string, unknown>;
  const extracted = combineUsageCounts(keys.map((key) => record[key]));
  return extracted.present ? extracted : { present: true, valid: false };
}

function sumRecordValues(record: Record<string, unknown>): ParsedCount {
  const keys = Object.keys(record);
  if (keys.length === 0) return { present: true, valid: false };
  let total = 0;
  for (const key of keys) {
    const parsed = parseNonNegSafeInt(record[key]);
    if (!parsed.present || !parsed.valid) return { present: true, valid: false };
    total += parsed.value;
    if (!Number.isSafeInteger(total)) return { present: true, valid: false };
  }
  return { present: true, valid: true, value: total };
}

function readToolUsageDetailsCount(rawDetails: unknown, allowedSet: ReadonlySet<string>): ParsedCount {
  if (rawDetails === undefined || rawDetails === null) return { present: false };
  if (typeof rawDetails !== "object" || Array.isArray(rawDetails)) return { present: true, valid: false };
  const record = rawDetails as Record<string, unknown>;
  if (Object.hasOwn(record, "web_search") && record.web_search !== undefined && record.web_search !== null) {
    const entry = record.web_search;
    if (typeof entry === "number") return parseNonNegSafeInt(entry);
    if (typeof entry !== "object" || Array.isArray(entry)) return { present: true, valid: false };
    return sumRecordValues(entry as Record<string, unknown>);
  }
  const keys = Object.keys(record);
  if (allowedSet.size > 0 && keys.length > 0 && keys.every((key) => allowedSet.has(key))) {
    return sumRecordValues(record);
  }
  return { present: false };
}

function extractToolUsage(input: {
  usage: OfficialPayload["usage"];
  topLevelToolUsage?: unknown;
  allowedSources?: readonly string[] | null;
  requestedNetworkMode: "on" | "off" | "unknown";
  networkTrigger: OfficialNetworkTrigger;
  searchEvidence: SearchEvidence;
  citationCount: number;
  billingMode: SearchToolPricing["billingMode"] | null;
}): {
  toolBilledUnits: number | null;
  callCount: number | null;
  visibleQueryCount: number;
  nativeCitationCount: number;
  toolUsageSource: ToolUsageSource;
  unexpectedOnOff: boolean;
  invalidUsageField: boolean;
  hasUnpricedExtraServerTools: boolean;
} {
  const allowedSet = new Set(input.allowedSources ?? []);
  const actions = input.searchEvidence.actions;
  const visibleQueryCount = actions.reduce((sum, action) => sum + action.queries.length, 0);
  const nativeCitationCount = input.citationCount;
  const completedCallCount = actions.filter(completedWebSearch).length;
  const allActionsComplete = actions.length > 0 && !input.searchEvidence.truncated
    && actions.every((action) => action.status === "completed" && !action.error);

  const toolUsageObj = readToolUsageObject(input.usage?.tool_usage);
  const serverToolUseObj = readToolUsageObject(input.usage?.server_tool_use);
  const xToolsObj = readToolUsageObject(input.usage?.x_tools);
  const topLevelToolUsageObj = readToolUsageObject(input.topLevelToolUsage);
  const invalidToolObj = !toolUsageObj.ok || !serverToolUseObj.ok || !xToolsObj.ok || !topLevelToolUsageObj.ok;
  const tu = toolUsageObj.ok ? toolUsageObj.record : {};
  const stu = serverToolUseObj.ok ? serverToolUseObj.record : {};
  const xt = xToolsObj.ok ? xToolsObj.record : {};
  const topTu = topLevelToolUsageObj.ok ? topLevelToolUsageObj.record : {};
  const nestedCountKeys = ["count", "num_requests", "calls"] as const;

  const tuCallUsage: ParsedCount = toolUsageObj.ok
    ? combineParsedCounts([
      readCountOrNested(tu.web_search, nestedCountKeys),
      readCountOrNested(tu.deepseek_web_search, nestedCountKeys),
      readCountOrNested(tu.search_calls, nestedCountKeys),
    ])
    : { present: true, valid: false };
  const webSearchCallsUsage = parseNonNegSafeInt(input.usage?.web_search_calls);
  const toolUsageDetails = readToolUsageDetailsCount(input.usage?.tool_usage_details, allowedSet);
  const serverToolSearchUsage: ParsedCount = serverToolUseObj.ok
    ? combineUsageCounts([stu.tool_search, stu.web_search_requests])
    : { present: true, valid: false };
  const toolFetch = serverToolUseObj.ok ? parseNonNegSafeInt(stu.tool_fetch) : ({ present: true, valid: false } as const);
  const toolImageSearch = serverToolUseObj.ok ? parseNonNegSafeInt(stu.tool_image_search) : ({ present: true, valid: false } as const);
  const xToolsCallUsage: ParsedCount = xToolsObj.ok
    ? readCountOrNested(xt.web_search, nestedCountKeys)
    : { present: true, valid: false };
  const topLevelCallUsage: ParsedCount = topLevelToolUsageObj.ok
    ? readCountOrNested(topTu.web_search, nestedCountKeys)
    : { present: true, valid: false };

  const callUsage: ParsedCount = invalidToolObj
    ? { present: true, valid: false }
    : combineParsedCounts([
      tuCallUsage,
      webSearchCallsUsage,
      toolUsageDetails,
      serverToolSearchUsage,
      xToolsCallUsage,
      topLevelCallUsage,
    ]);

  const hasExplicitToolUsageTotal = tuCallUsage.present
    || webSearchCallsUsage.present
    || toolUsageDetails.present
    || xToolsCallUsage.present
    || topLevelCallUsage.present;
  const positiveFetch = toolFetch.present && toolFetch.valid && toolFetch.value > 0;
  const positiveImageSearch = toolImageSearch.present && toolImageSearch.valid && toolImageSearch.value > 0;
  const hasUnpricedExtraServerTools = !hasExplicitToolUsageTotal && (positiveFetch || positiveImageSearch);

  const explicitQueryUsage: ParsedCount = invalidToolObj
    ? { present: true, valid: false }
    : combineParsedCounts([
      parseNonNegSafeInt(input.usage?.billed_search_queries),
      parseNonNegSafeInt(tu.billed_search_queries),
      parseNonNegSafeInt(tu.search_queries),
      serverToolUseObj.ok ? parseNonNegSafeInt(stu.tool_search) : { present: true, valid: false },
    ]);
  const queryUsage: ParsedCount = explicitQueryUsage.present
    ? explicitQueryUsage
    : invalidToolObj
      ? { present: true, valid: false }
      : readCountOrNested(tu.web_search, nestedCountKeys);
  const invalidUsageField = (callUsage.present && !callUsage.valid)
    || (queryUsage.present && !queryUsage.valid)
    || (toolFetch.present && !toolFetch.valid)
    || (toolImageSearch.present && !toolImageSearch.valid);

  if (input.requestedNetworkMode === "off") {
    const positiveCall = callUsage.present && callUsage.valid && callUsage.value > 0;
    const positiveQuery = queryUsage.present && queryUsage.valid && queryUsage.value > 0;
    const unexpectedOnOff = actions.length > 0 || positiveCall || positiveQuery
      || positiveFetch || positiveImageSearch || invalidUsageField;
    if (!unexpectedOnOff) {
      return {
        toolBilledUnits: 0,
        callCount: 0,
        visibleQueryCount,
        nativeCitationCount,
        toolUsageSource: "not_applicable",
        unexpectedOnOff: false,
        invalidUsageField: false,
        hasUnpricedExtraServerTools: false,
      };
    }
    const observedUnits = input.billingMode === "per_query"
      ? (queryUsage.present && queryUsage.valid ? queryUsage.value : null)
      : (callUsage.present && callUsage.valid ? callUsage.value : (allActionsComplete ? actions.length : null));
    const callCount = callUsage.present && callUsage.valid
      ? callUsage.value
      : (allActionsComplete ? actions.length : null);
    return {
      toolBilledUnits: observedUnits,
      callCount,
      visibleQueryCount,
      nativeCitationCount,
      toolUsageSource: observedUnits === null
        ? "missing"
        : (input.billingMode === "per_query" ? "usage" : (callUsage.present && callUsage.valid ? "usage" : "actions")),
      unexpectedOnOff: true,
      invalidUsageField,
      hasUnpricedExtraServerTools,
    };
  }

  // Resolve call count for retrieval fees and max_tool_calls enforcement.
  let callCount: number | null = null;
  if (callUsage.present) {
    if (callUsage.valid && callUsage.value >= completedCallCount) {
      callCount = callUsage.value;
    }
  } else if (allActionsComplete) {
    callCount = actions.length;
  } else if (input.networkTrigger === "not_triggered" && actions.length === 0) {
    callCount = 0;
  }

  // For per_query billing, ONLY explicit billed query usage is trusted (never visible queries or citations).
  if (input.billingMode === "per_query") {
    if (queryUsage.present) {
      if (queryUsage.valid && !invalidToolObj && queryUsage.value >= completedCallCount) {
        return {
          toolBilledUnits: queryUsage.value,
          callCount,
          visibleQueryCount,
          nativeCitationCount,
          toolUsageSource: "usage",
          unexpectedOnOff: false,
          invalidUsageField: (toolFetch.present && !toolFetch.valid) || (toolImageSearch.present && !toolImageSearch.valid),
          hasUnpricedExtraServerTools,
        };
      }
      return {
        toolBilledUnits: null,
        callCount,
        visibleQueryCount,
        nativeCitationCount,
        toolUsageSource: "missing",
        unexpectedOnOff: false,
        invalidUsageField: true,
        hasUnpricedExtraServerTools,
      };
    }
    if (input.networkTrigger === "not_triggered" && actions.length === 0) {
      return {
        toolBilledUnits: 0,
        callCount: 0,
        visibleQueryCount,
        nativeCitationCount,
        toolUsageSource: "verified_zero",
        unexpectedOnOff: false,
        invalidUsageField: false,
        hasUnpricedExtraServerTools,
      };
    }
    return {
      toolBilledUnits: null,
      callCount,
      visibleQueryCount,
      nativeCitationCount,
      toolUsageSource: "missing",
      unexpectedOnOff: false,
      invalidUsageField,
      hasUnpricedExtraServerTools,
    };
  }

  // per_call / included / null pricing: prefer explicit usage, else complete deduplicated actions, else verified zero.
  if (callUsage.present) {
    if (callUsage.valid && !invalidToolObj && callUsage.value >= completedCallCount) {
      return {
        toolBilledUnits: callUsage.value,
        callCount: callUsage.value,
        visibleQueryCount,
        nativeCitationCount,
        toolUsageSource: "usage",
        unexpectedOnOff: false,
        invalidUsageField: (toolFetch.present && !toolFetch.valid) || (toolImageSearch.present && !toolImageSearch.valid),
        hasUnpricedExtraServerTools,
      };
    }
    return {
      toolBilledUnits: null,
      callCount: null,
      visibleQueryCount,
      nativeCitationCount,
      toolUsageSource: "missing",
      unexpectedOnOff: false,
      invalidUsageField: true,
      hasUnpricedExtraServerTools,
    };
  }
  if (allActionsComplete) {
    return {
      toolBilledUnits: actions.length,
      callCount: actions.length,
      visibleQueryCount,
      nativeCitationCount,
      toolUsageSource: "actions",
      unexpectedOnOff: false,
      invalidUsageField,
      hasUnpricedExtraServerTools,
    };
  }
  if (input.networkTrigger === "not_triggered" && actions.length === 0) {
    return {
      toolBilledUnits: 0,
      callCount: 0,
      visibleQueryCount,
      nativeCitationCount,
      toolUsageSource: "verified_zero",
      unexpectedOnOff: false,
      invalidUsageField,
      hasUnpricedExtraServerTools,
    };
  }
  return {
    toolBilledUnits: null,
    callCount: null,
    visibleQueryCount,
    nativeCitationCount,
    toolUsageSource: "missing",
    unexpectedOnOff: false,
    invalidUsageField,
    hasUnpricedExtraServerTools,
  };
}

function priceOfficialSample(input: {
  usage: OfficialPayload["usage"];
  topLevelToolUsage?: unknown;
  allowedSources?: readonly string[] | null;
  model: string | null;
  table: OfficialPriceTable;
  searchPolicy: SearchPolicy | null;
  requestedNetworkMode: "on" | "off" | "unknown";
  searchPricing: SearchToolPricing | null | undefined;
  networkTrigger: OfficialNetworkTrigger;
  searchEvidence: SearchEvidence;
  citationCount: number;
  upperMinor: number | null;
}): { totalMinor: number | null; costBreakdown: OfficialCostBreakdown } {
  const rate = input.model && Object.hasOwn(input.table.models, input.model) ? input.table.models[input.model] : undefined;
  const resolved = resolveEffectiveSearchPricing(input.searchPricing, rate?.searchTool);
  const pricing = resolved.pricing;
  const modelCostMinor = input.model ? priceMinor(input.usage, input.model, input.table) : null;
  const priceVersion = pricing?.priceVersion ?? input.table.version ?? null;
  const extracted = extractToolUsage({
    usage: input.usage,
    topLevelToolUsage: input.topLevelToolUsage,
    allowedSources: input.allowedSources,
    requestedNetworkMode: input.requestedNetworkMode,
    networkTrigger: input.networkTrigger,
    searchEvidence: input.searchEvidence,
    citationCount: input.citationCount,
    billingMode: pricing?.billingMode ?? null,
  });
  const baseBreakdown: OfficialCostBreakdown = {
    priceVersion,
    modelCostMinor,
    toolCostMinor: null,
    retrievalCostMinor: null,
    toolBilledUnits: extracted.toolBilledUnits,
    visibleQueryCount: extracted.visibleQueryCount,
    nativeCitationCount: extracted.nativeCitationCount,
    toolUsageSource: extracted.toolUsageSource,
  };

  if (resolved.conflict) {
    return { totalMinor: null, costBreakdown: baseBreakdown };
  }
  if (pricing && pricing.currency !== input.table.currency) {
    return { totalMinor: null, costBreakdown: baseBreakdown };
  }

  const hasExtraToolFee = Boolean(pricing && pricing.billingMode !== "included"
    && (pricing.billingMode === "tiered" || pricing.billingMode === "unobservable" || pricing.unitMinor > 0));
  const hasExtraRetrievalFee = Boolean(pricing && !pricing.retrievalIncluded);

  // If unexpected tool activity appears while off and extra search charges apply, reconcile instead of billing 0.
  if (input.requestedNetworkMode === "off" && extracted.unexpectedOnOff && (hasExtraToolFee || hasExtraRetrievalFee)) {
    return { totalMinor: null, costBreakdown: baseBreakdown };
  }

  // When no extra search tool or retrieval fee applies, total equals modelCostMinor (still enforce maxToolCalls if set).
  if (!pricing || (!hasExtraToolFee && !hasExtraRetrievalFee)) {
    if (pricing?.maxToolCalls != null && input.requestedNetworkMode === "on"
      && ((extracted.callCount !== null && extracted.callCount > pricing.maxToolCalls)
        || input.searchEvidence.actions.length > pricing.maxToolCalls)) {
      return { totalMinor: null, costBreakdown: { ...baseBreakdown, toolCostMinor: 0, retrievalCostMinor: 0 } };
    }
    const costBreakdown: OfficialCostBreakdown = {
      ...baseBreakdown,
      toolCostMinor: 0,
      retrievalCostMinor: 0,
    };
    return { totalMinor: modelCostMinor, costBreakdown };
  }

  const effectivePolicy: SearchPolicy = input.searchPolicy ?? (input.requestedNetworkMode === "on" ? "auto" : "off");
  const ceilingCheck = evaluateSearchToolCeiling({
    searchPolicy: effectivePolicy,
    pricing,
    ceiling: input.upperMinor === null ? null : { currency: input.table.currency, upperMinor: input.upperMinor },
  });
  if (!ceilingCheck.trusted) {
    return { totalMinor: null, costBreakdown: baseBreakdown };
  }

  if (extracted.toolBilledUnits === null || extracted.invalidUsageField || extracted.hasUnpricedExtraServerTools) {
    return { totalMinor: null, costBreakdown: baseBreakdown };
  }

  if (pricing.maxToolCalls != null
    && (input.searchEvidence.actions.length > pricing.maxToolCalls
      || (extracted.callCount !== null && extracted.callCount > pricing.maxToolCalls)
      || (pricing.billingMode === "per_call" && extracted.toolBilledUnits > pricing.maxToolCalls))) {
    return { totalMinor: null, costBreakdown: baseBreakdown };
  }
  if (pricing.billingMode === "per_query" && pricing.maxBilledUnitsPerRequest != null
    && extracted.toolBilledUnits > pricing.maxBilledUnitsPerRequest) {
    return { totalMinor: null, costBreakdown: baseBreakdown };
  }

  const toolCostMinor = pricing.billingMode === "included" ? 0 : extracted.toolBilledUnits * pricing.unitMinor;
  if (!Number.isSafeInteger(toolCostMinor) || toolCostMinor < 0) {
    return { totalMinor: null, costBreakdown: baseBreakdown };
  }

  let retrievalCostMinor: number | null = 0;
  if (hasExtraRetrievalFee) {
    if (extracted.callCount === null) {
      return { totalMinor: null, costBreakdown: { ...baseBreakdown, toolCostMinor } };
    }
    if (pricing.maxToolCalls != null && extracted.callCount > pricing.maxToolCalls) {
      return { totalMinor: null, costBreakdown: { ...baseBreakdown, toolCostMinor } };
    }
    retrievalCostMinor = extracted.callCount * (pricing.retrievalMinorPerCall ?? 0);
    if (!Number.isSafeInteger(retrievalCostMinor) || retrievalCostMinor < 0) {
      return { totalMinor: null, costBreakdown: { ...baseBreakdown, toolCostMinor } };
    }
  }

  const totalMinor = modelCostMinor === null ? null : modelCostMinor + toolCostMinor + retrievalCostMinor;
  const safeTotal = totalMinor !== null && Number.isSafeInteger(totalMinor) && totalMinor >= 0 ? totalMinor : null;
  return {
    totalMinor: safeTotal,
    costBreakdown: {
      ...baseBreakdown,
      toolCostMinor,
      retrievalCostMinor,
    },
  };
}

export function interpretOfficialPayload(input: {
  httpStatus: number;
  payload: unknown;
  searchGuarantee?: SearchGuarantee;
  searchPolicy?: SearchPolicy | null;
  searchPricing?: SearchToolPricing | null;
  allowedSources?: readonly string[] | null;
  requestedModel: string;
  requestedNetworkMode: "on" | "off" | "unknown";
  citationCapability: "complete" | "partial" | "unsupported";
  priceTable: OfficialPriceTable;
  currency: string | null;
  upperMinor: number | null;
}): OfficialSample {
  const parsed = officialPayloadSchema.safeParse(input.payload);
  const successful = input.httpStatus >= 200 && input.httpStatus < 300;
  const rejected = [400, 401, 403, 404, 405, 413, 415, 422, 429].includes(input.httpStatus);
  if (rejected && !payloadAccepted(input.payload)) return safeFailureOfficialSample();
  if (!parsed.success) return unknownOfficialSample();
  const payload = parsed.data;
  const parts = answerParts(payload);
  const text = parts.length > 0 ? parts.map((part) => part.text).join("") : payload.output_text ?? "";
  const responseId = responseLocator(payload.id);
  const model = reportedModelIdSchema.safeParse(payload.model);
  const reportedModel: OfficialSampleBase["reportedModel"] = model.success
    ? { state: "reported", value: model.data }
    : { state: payload.model === undefined ? "not_provided" : "unavailable" };
  const priced = payload.model === undefined || payload.model === input.requestedModel ? input.requestedModel : null;
  const citations = classifyCitations(parts, payload.geo_sampling, input.citationCapability);
  const search = inspectSearch(payload, input.requestedNetworkMode, input.searchGuarantee, input.allowedSources);
  const { totalMinor: amount, costBreakdown } = priceOfficialSample({
    usage: payload.usage,
    topLevelToolUsage: payload.tool_usage,
    allowedSources: input.allowedSources,
    model: priced,
    table: input.priceTable,
    searchPolicy: input.searchPolicy ?? null,
    requestedNetworkMode: input.requestedNetworkMode,
    searchPricing: input.searchPricing,
    networkTrigger: search.networkTrigger,
    searchEvidence: search.searchEvidence,
    citationCount: citations.citations.length,
    upperMinor: input.upperMinor,
  });
  const currencyMatches = Boolean(input.currency) && input.priceTable.currency === input.currency;
  const withinCeiling = amount !== null && (input.upperMinor === null || amount <= input.upperMinor);
  if (successful && (!payload.status || payload.status === "completed")
    && text.length >= 2 && text.length <= MAX_TEXT && !text.includes("\0")
    && amount !== null && currencyMatches && withinCeiling && !payload.error) {
    return {
      disposition: "adopted",
      synthetic: false,
      responseId,
      rawText: text,
      actualMinor: amount,
      currency: input.priceTable.currency,
      costState: "known",
      reconciliationRequired: false,
      reportedModel,
      costBreakdown,
      ...search,
      ...citations,
    };
  }
  return {
    ...unknownOfficialSample(text),
    responseId,
    reportedModel,
    costBreakdown,
    ...search,
    ...citations,
  };
}

const receiptFields = z.strictObject({
  responseId: z.string().min(1).max(200).nullable(),
  networkTrigger: z.enum(officialNetworkTriggers),
  citationSetState: z.enum(officialCitationStates),
  citations: z.array(z.strictObject({
    url: z.string().min(1).max(2000),
    title: z.string().min(1).max(200).nullable(),
    position: z.int().positive().max(50),
    anchors: z.array(citationAnchorSchema.optional().catch(undefined)).max(40)
      .transform((anchors) => anchors.filter((anchor) => anchor !== undefined)).optional().catch(undefined),
  })).max(40),
  searchEvidence: searchEvidenceSchema.optional().catch(undefined),
  searchResults: z.array(z.strictObject({
    url: z.string().min(1).max(2000),
    title: z.string().min(1).max(200).nullable(),
    position: z.int().positive().max(50),
  })).max(40).optional(),
});

const currentReceiptSchema = receiptFields.extend({ reportedModel: reportedModelSchema });
export const officialReceiptSchema = z.union([
  currentReceiptSchema,
  receiptFields.extend({ modelVersion: z.string().min(1).max(80).nullable() }),
]);

export function parseOfficialReceipt(value: string | null) {
  if (!value) return null;
  try {
    const parsed = officialReceiptSchema.safeParse(JSON.parse(value));
    if (!parsed.success) return null;
    const receipt = parsed.data;
    const evidence = receipt.searchEvidence;
    const confirmed = evidence?.reason === "completed" && evidence.actions.some(completedWebSearch);
    const excluded = (evidence?.reason === "offGuaranteed" || evidence?.reason === "exhaustive")
      && !evidence.actions.length && !receipt.searchResults?.length;
    const trigger = confirmed ? "triggered" : excluded ? "not_triggered" : "unknown";
    if (receipt.networkTrigger !== trigger) {
      receipt.networkTrigger = "unknown";
      if (evidence) evidence.reason = "conflict";
    }
    return receipt;
  } catch {
    return null;
  }
}

export function serializeOfficialReceipt(sample: Pick<OfficialSample,
  "responseId" | "reportedModel" | "networkTrigger" | "citationSetState" | "citations" | "searchEvidence"
> & { searchResults?: OfficialCitation[] }) {
  const citations: OfficialCitation[] = [];
  const body: z.infer<typeof currentReceiptSchema> = {
    responseId: responseLocator(sample.responseId ?? undefined),
    reportedModel: sample.reportedModel,
    networkTrigger: sample.networkTrigger,
    citationSetState: sample.citationSetState,
    citations,
  };
  const proof = sample.searchEvidence?.actions.find(completedWebSearch);
  if (sample.searchEvidence) {
    const { reason, truncated } = sample.searchEvidence;
    const saved: SearchEvidence = { reason, actions: [], truncated };
    body.searchEvidence = saved;
    // Reserve the decisive action even if the event stream is longer than the receipt.
    if (proof) saved.actions.push({ ...proof, queries: [], sources: proof.sources?.slice(0, 40) ?? null });
  }
  // Keep the URLs intact and mark any loss of completeness when hitting the storage limit.
  const anchoredCitations: Array<{ saved: OfficialCitation; anchors: CitationAnchor[] }> = [];
  for (const item of sample.citations) {
    if (citations.length === 40) break;
    const url = citationUrl(item.url);
    if (!url) continue;
    const saved = { url, title: item.title?.trim().slice(0, 200) || null, position: citations.length + 1 };
    citations.push(saved);
    if (JSON.stringify(body).length > 8000) {
      citations.pop();
      break;
    }
    if (item.anchors?.length) anchoredCitations.push({ saved, anchors: item.anchors });
  }
  if (citations.length !== sample.citations.length && body.citationSetState === "complete") {
    body.citationSetState = citations.length ? "partial" : "missing";
  }
  if (body.searchEvidence && sample.searchEvidence) {
    const saved = body.searchEvidence;
    const proofRecord = saved.actions[0];
    const retained = new Map<SearchAction, SearchAction>();
    if (proof) retained.set(proof, proofRecord);
    for (const action of sample.searchEvidence.actions) {
      if (action === proof) continue;
      const record = { ...action, queries: [], sources: action.sources?.slice(0, 40) ?? null };
      saved.actions.push(record);
      if (JSON.stringify(body).length > 8000) {
        saved.actions.pop();
        saved.truncated = true;
        break;
      }
      retained.set(action, record);
    }
    saved.actions = sample.searchEvidence.actions.flatMap((action) => retained.get(action) ?? []);
    for (const [original, action] of retained) {
      for (const query of original.queries) {
        action.queries.push(query);
        if (JSON.stringify(body).length > 8000) {
          action.queries.pop();
          body.searchEvidence.truncated = true;
          break;
        }
      }
    }
  }
  const searchResults: OfficialCitation[] = [];
  for (const item of sample.searchResults ?? []) {
    if (searchResults.length === 40) break;
    const url = citationUrl(item.url);
    if (!url) continue;
    searchResults.push({ url, title: item.title?.trim().slice(0, 200) || null, position: searchResults.length + 1 });
    body.searchResults = searchResults;
    if (JSON.stringify(body).length > 8000) {
      searchResults.pop();
      break;
    }
  }
  if (searchResults.length === 0) delete body.searchResults;
  if (body.searchEvidence && searchResults.length !== sample.searchResults?.length) {
    body.searchEvidence.truncated = true;
    for (const action of body.searchEvidence.actions) {
      if (!action.sources?.length) continue;
      const kept = action.sources.filter((position) => position <= searchResults.length);
      action.sources = kept.length ? kept : null;
    }
  }
  // Optional anchors use the remaining space after native URLs and search results.
  for (const { saved, anchors } of anchoredCitations) {
    saved.anchors = [];
    for (const anchor of anchors.slice(0, 40)) {
      const parsed = citationAnchorSchema.safeParse(anchor);
      if (!parsed.success) continue;
      saved.anchors.push(parsed.data);
      if (JSON.stringify(body).length <= 8000) continue;
      saved.anchors.pop();
      break;
    }
    if (saved.anchors.length === 0) delete saved.anchors;
  }
  return JSON.stringify(body);
}

function responseLocator(value: string | undefined) {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length > 200 || !/^[\w.:-]+$/.test(trimmed)) return null;
  return trimmed;
}

function payloadAccepted(payload: unknown) {
  if (!payload || typeof payload !== "object") return false;
  return ("id" in payload && typeof payload.id === "string" && payload.id.length > 0)
    || ("usage" in payload && payload.usage != null)
    || ("output" in payload && Array.isArray(payload.output) && payload.output.length > 0)
    || ("output_text" in payload && typeof payload.output_text === "string" && payload.output_text.length > 0);
}
