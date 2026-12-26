import { nativeSearchSchema, supportsSearch, type NativeSearch, type SearchPolicy } from "../../lib/ai/native-search.ts";
import { completedWebSearch, parseOfficialReceipt, type OfficialNetworkTrigger } from "../../lib/ai/official-sampling.ts";

export const searchIneligibleReasons = [
  "off_triggered_conflict",
  "search_not_triggered",
  "search_trigger_unknown",
  "tool_unsupported",
  "tool_ignored",
  "tool_execution_failed",
  "cache_substituted",
  "search_evidence_conflict",
  "unknown_mode_disallowed",
  "policy_mismatch",
] as const;

export type SearchIneligibleReason = (typeof searchIneligibleReasons)[number];

export const conditionChangeReasons = [
  "channel_version_changed",
  "search_tool_version_changed",
  "network_mode_changed",
  "search_policy_changed",
  "search_threshold_changed",
] as const;

export type ConditionChangeReason = (typeof conditionChangeReasons)[number];

export type SearchReceiptAnomaly =
  | "tool_unsupported"
  | "tool_ignored"
  | "tool_execution_failed"
  | "cache_substituted"
  | "search_evidence_conflict";

export type SearchDistribution = {
  triggered: number;
  notTriggered: number;
  unknown: number;
};

export function emptySearchDistribution(): SearchDistribution {
  return { triggered: 0, notTriggered: 0, unknown: 0 };
}

export function recordSearchTrigger(distribution: SearchDistribution, trigger: OfficialNetworkTrigger): void {
  if (trigger === "triggered") distribution.triggered += 1;
  else if (trigger === "not_triggered") distribution.notTriggered += 1;
  else distribution.unknown += 1;
}

export function addReasonCount<K extends string>(counts: Partial<Record<K, number>>, reason: K): void {
  counts[reason] = (counts[reason] ?? 0) + 1;
}

export function normalizeNetworkTrigger(value: string | null | undefined): OfficialNetworkTrigger {
  if (value === "triggered" || value === "not_triggered") return value;
  return "unknown";
}

export function parseNativeSearchProfile(raw: NativeSearch | string | null | undefined): NativeSearch | null {
  if (!raw) return null;
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const parsed = nativeSearchSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export type SearchConditionScope = {
  channelId: string | null;
  channelVersion: number | null;
  searchTool: string | null;
  searchToolVersion: string | null;
  searchToolSources?: string[] | null;
  requestedNetworkMode: "on" | "off" | "unknown";
  searchPolicy: SearchPolicy | null;
  searchRequired: boolean;
};

export function buildSearchConditionScope(input: {
  channelId?: string | null;
  channelVersion?: number | null;
  nativeSearch?: NativeSearch | string | null;
  requestedNetworkMode: string;
  searchPolicy?: SearchPolicy | null;
  protocolSearchPolicy?: SearchPolicy | null;
  searchRequired: boolean;
}): SearchConditionScope {
  const profile = parseNativeSearchProfile(input.nativeSearch);
  const requestedNetworkMode: SearchConditionScope["requestedNetworkMode"] =
    input.requestedNetworkMode === "on" || input.requestedNetworkMode === "off"
      ? input.requestedNetworkMode
      : "unknown";
  return {
    channelId: input.channelId ?? null,
    channelVersion: input.channelVersion ?? null,
    searchTool: profile?.tool ?? null,
    searchToolVersion: profile?.version ?? null,
    searchToolSources: profile?.sources?.length ? [...profile.sources].sort() : null,
    requestedNetworkMode,
    searchPolicy: input.protocolSearchPolicy ?? input.searchPolicy ?? null,
    searchRequired: Boolean(input.searchRequired),
  };
}

export function describeSearchConditionDiff(
  before: SearchConditionScope,
  after: SearchConditionScope,
): ConditionChangeReason[] {
  const changes: ConditionChangeReason[] = [];
  if (before.channelId !== after.channelId || before.channelVersion !== after.channelVersion) {
    changes.push("channel_version_changed");
  }
  const beforeSources = before.searchToolSources?.length ? [...before.searchToolSources].sort() : null;
  const afterSources = after.searchToolSources?.length ? [...after.searchToolSources].sort() : null;
  if (
    before.searchTool !== after.searchTool
    || before.searchToolVersion !== after.searchToolVersion
    || JSON.stringify(beforeSources) !== JSON.stringify(afterSources)
  ) {
    changes.push("search_tool_version_changed");
  }
  if (before.requestedNetworkMode !== after.requestedNetworkMode) {
    changes.push("network_mode_changed");
  }
  if (before.searchPolicy !== after.searchPolicy) {
    changes.push("search_policy_changed");
  }
  if (before.searchRequired !== after.searchRequired) {
    changes.push("search_threshold_changed");
  }
  return changes;
}

export type ParsedOfficialReceipt = NonNullable<ReturnType<typeof parseOfficialReceipt>>;

export type SearchEligibilityInput = {
  requestedNetworkMode: string;
  networkTrigger: string;
  searchRequired: boolean;
  searchPolicy?: SearchPolicy | null;
  protocolSearchPolicy?: SearchPolicy | null;
  hasProtocol?: boolean;
  nativeSearch?: NativeSearch | string | null;
  channelModelVersion?: string | null;
  officialReceipt?: string | ParsedOfficialReceipt | null;
  receiptAnomaly?: SearchReceiptAnomaly | null;
  officialApi?: boolean;
};

export type SearchEligibilityResult = {
  eligible: boolean;
  reason: SearchIneligibleReason | null;
  effectiveTrigger: OfficialNetworkTrigger;
  effectivePolicy: SearchPolicy | null;
  toolIdentity: string | null;
};

const failedOrPendingStatuses = new Set(["failed", "incomplete", "cancelled", "in_progress", "searching"]);

function resolveReceipt(input: SearchEligibilityInput["officialReceipt"]): ParsedOfficialReceipt | null {
  if (!input) return null;
  if (typeof input === "string") return parseOfficialReceipt(input);
  return input;
}

/**
 * Unified pure search eligibility rule (V -> E) aligned with docs/07-指标与证据合同.md#search-eligibility.
 * Never backfills a missing search_policy from requestedNetworkMode = "on", and never auto-relaxes legacy protocols.
 */
export function evaluateSearchEligibility(input: SearchEligibilityInput): SearchEligibilityResult {
  const receipt = resolveReceipt(input.officialReceipt);
  const effectiveTrigger: OfficialNetworkTrigger = receipt
    ? receipt.networkTrigger
    : normalizeNetworkTrigger(input.networkTrigger);
  const parsedNativeSearch = parseNativeSearchProfile(input.nativeSearch);
  const toolIdentity = parsedNativeSearch ? `${parsedNativeSearch.tool}@${parsedNativeSearch.version}` : null;
  const searchPolicy = input.searchPolicy ?? null;
  const protocolSearchPolicy = input.protocolSearchPolicy ?? null;
  const actions = receipt?.searchEvidence?.actions ?? [];
  const receiptReason = receipt?.searchEvidence?.reason;
  const hasCompletedWebSearch = actions.some(completedWebSearch);

  const reject = (reason: SearchIneligibleReason, effectivePolicy: SearchPolicy | null): SearchEligibilityResult => ({
    eligible: false,
    reason,
    effectiveTrigger,
    effectivePolicy,
    toolIdentity,
  });

  const accept = (effectivePolicy: SearchPolicy | null): SearchEligibilityResult => ({
    eligible: true,
    reason: null,
    effectiveTrigger,
    effectivePolicy,
    toolIdentity,
  });

  if (input.requestedNetworkMode === "off") {
    const effectivePolicy = searchPolicy ?? protocolSearchPolicy ?? null;
    if (input.searchRequired || (searchPolicy !== null && searchPolicy !== "off") || (protocolSearchPolicy !== null && protocolSearchPolicy !== "off")) {
      return reject("policy_mismatch", effectivePolicy);
    }
    if (effectiveTrigger === "triggered" || hasCompletedWebSearch) {
      return reject("off_triggered_conflict", effectivePolicy);
    }
    if (input.receiptAnomaly === "search_evidence_conflict" || receiptReason === "conflict") {
      return reject("search_evidence_conflict", effectivePolicy);
    }
    return accept(effectivePolicy);
  }

  if (input.requestedNetworkMode === "unknown") {
    if (input.searchRequired || (searchPolicy !== null && searchPolicy !== "off") || (protocolSearchPolicy !== null && protocolSearchPolicy !== "off")) {
      return reject("unknown_mode_disallowed", null);
    }
    if (input.receiptAnomaly === "search_evidence_conflict" || receiptReason === "conflict") {
      return reject("search_evidence_conflict", null);
    }
    return accept(null);
  }

  if (input.requestedNetworkMode !== "on") {
    return reject("unknown_mode_disallowed", null);
  }

  // requestedNetworkMode === "on": resolve frozen policy without ever backfilling null from "on".
  if (searchPolicy === "off" || protocolSearchPolicy === "off") {
    return reject("policy_mismatch", protocolSearchPolicy ?? searchPolicy);
  }
  if (protocolSearchPolicy !== null && searchPolicy !== null && protocolSearchPolicy !== searchPolicy) {
    return reject("policy_mismatch", protocolSearchPolicy);
  }
  if (input.hasProtocol && protocolSearchPolicy === null && searchPolicy !== null) {
    // Legacy protocol without an explicit policy cannot be relaxed to auto/forced by a run field.
    return reject("policy_mismatch", null);
  }
  const effectivePolicy = protocolSearchPolicy ?? searchPolicy ?? null;

  if (input.receiptAnomaly === "search_evidence_conflict" || receiptReason === "conflict") {
    return reject("search_evidence_conflict", effectivePolicy);
  }

  // Only verify channel tool capability when an explicit policy exists; legacy policy=null records keep prior behavior.
  if (effectivePolicy !== null && (input.nativeSearch !== undefined || input.channelModelVersion !== undefined)) {
    if (!supportsSearch(input.channelModelVersion ?? "unknown", parsedNativeSearch, effectivePolicy)) {
      return reject("tool_unsupported", effectivePolicy);
    }
  }

  if (
    input.receiptAnomaly === "tool_unsupported"
    || receiptReason === "toolUnsupported"
    || (actions.some((action) => action.access === "unsupported") && !hasCompletedWebSearch)
  ) {
    return reject("tool_unsupported", effectivePolicy);
  }

  if (input.receiptAnomaly === "tool_ignored" || receiptReason === "toolIgnored") {
    return reject("tool_ignored", effectivePolicy);
  }

  if (
    input.receiptAnomaly === "cache_substituted"
    || receiptReason === "cache"
    || (actions.some((action) => action.access === "cache") && !hasCompletedWebSearch)
  ) {
    return reject("cache_substituted", effectivePolicy);
  }

  if (
    input.receiptAnomaly === "tool_execution_failed"
    || (actions.some((action) => action.error || failedOrPendingStatuses.has(action.status)) && !hasCompletedWebSearch)
  ) {
    return reject("tool_execution_failed", effectivePolicy);
  }

  // Verified on-demand policy (on + auto + search_required=false):
  // triggered, explicit not_triggered, and action-invisible unknown all enter E.
  if (!input.searchRequired && effectivePolicy === "auto") {
    return accept(effectivePolicy);
  }

  // Required search, forced policy, or legacy missing policy: only confirmed triggered enters E.
  if (effectiveTrigger === "triggered") {
    return accept(effectivePolicy);
  }
  return reject(effectiveTrigger === "not_triggered" ? "search_not_triggered" : "search_trigger_unknown", effectivePolicy);
}
