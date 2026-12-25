import { z } from "zod";
import type { SearchPolicy } from "./native-search.ts";

export const searchBillingModes = ["included", "per_call", "per_query", "tiered", "unobservable"] as const;
export type SearchBillingMode = (typeof searchBillingModes)[number];

export const searchToolPricingSchema = z.strictObject({
  priceVersion: z.string().trim().min(1).max(80),
  currency: z.string().regex(/^[A-Z]{3}$/),
  billingMode: z.enum(searchBillingModes),
  unitMinor: z.number().int().nonnegative().max(100_000_000),
  retrievalIncluded: z.boolean(),
  retrievalMinorPerCall: z.number().int().nonnegative().max(100_000_000).default(0),
  maxToolCalls: z.number().int().min(1).max(20).nullable(),
  maxBilledUnitsPerRequest: z.number().int().min(1).max(100).nullable().optional().default(null),
}).superRefine((value, ctx) => {
  if (value.billingMode === "included" && value.unitMinor !== 0) {
    ctx.addIssue({
      code: "custom",
      path: ["unitMinor"],
      message: "Included search billing mode must use unitMinor 0 to avoid double-counting.",
    });
  }
  if (value.retrievalIncluded && value.retrievalMinorPerCall !== 0) {
    ctx.addIssue({
      code: "custom",
      path: ["retrievalMinorPerCall"],
      message: "Included retrieval content must use retrievalMinorPerCall 0 to avoid double-counting.",
    });
  }
});

export type SearchToolPricing = z.infer<typeof searchToolPricingSchema>;

export type SearchCeilingIssue =
  | "CURRENCY_MISMATCH"
  | "TIERED_PRICING_UNBOUNDED"
  | "UNOBSERVABLE_TOOL_USAGE"
  | "MISSING_MAX_TOOL_CALLS"
  | "MISSING_MAX_BILLED_UNITS"
  | "UNBOUNDED_RETRIEVAL_COST"
  | "CEILING_BELOW_TOOL_UPPER"
  | "PRICING_CONFLICT";

export type SearchCeilingEvaluation = {
  trusted: boolean;
  issue: SearchCeilingIssue | null;
  toolUpperMinor: number;
  retrievalUpperMinor: number;
  extraSearchUpperMinor: number;
  maxToolCalls: number | null;
  maxBilledUnits: number | null;
};

export function sameSearchPricing(
  left: SearchToolPricing | null | undefined,
  right: SearchToolPricing | null | undefined,
): boolean {
  if (!left && !right) return true;
  if (!left || !right) return false;
  return left.priceVersion === right.priceVersion
    && left.currency === right.currency
    && left.billingMode === right.billingMode
    && left.unitMinor === right.unitMinor
    && left.retrievalIncluded === right.retrievalIncluded
    && (left.retrievalMinorPerCall ?? 0) === (right.retrievalMinorPerCall ?? 0)
    && left.maxToolCalls === right.maxToolCalls
    && (left.maxBilledUnitsPerRequest ?? null) === (right.maxBilledUnitsPerRequest ?? null);
}

export function resolveEffectiveSearchPricing(
  channelPricing: SearchToolPricing | null | undefined,
  tablePricing: SearchToolPricing | null | undefined,
): { pricing: SearchToolPricing | null; conflict: boolean } {
  if (channelPricing && tablePricing) {
    if (!sameSearchPricing(channelPricing, tablePricing)) {
      return { pricing: null, conflict: true };
    }
    return { pricing: channelPricing, conflict: false };
  }
  return { pricing: channelPricing ?? tablePricing ?? null, conflict: false };
}

const untrustedZero = (issue: SearchCeilingIssue, maxToolCalls: number | null = null, maxBilledUnits: number | null = null): SearchCeilingEvaluation => ({
  trusted: false,
  issue,
  toolUpperMinor: 0,
  retrievalUpperMinor: 0,
  extraSearchUpperMinor: 0,
  maxToolCalls,
  maxBilledUnits,
});

export function evaluateSearchToolCeiling(input: {
  searchPolicy: SearchPolicy | null | undefined;
  pricing: SearchToolPricing | null | undefined;
  ceiling: { currency: string; upperMinor: number } | null;
}): SearchCeilingEvaluation {
  if (!input.searchPolicy || input.searchPolicy === "off" || !input.pricing) {
    return {
      trusted: true,
      issue: null,
      toolUpperMinor: 0,
      retrievalUpperMinor: 0,
      extraSearchUpperMinor: 0,
      maxToolCalls: null,
      maxBilledUnits: null,
    };
  }
  const pricing = input.pricing;
  const maxToolCalls = pricing.maxToolCalls;
  const retrievalPerCall = pricing.retrievalMinorPerCall ?? 0;
  const maxBilledUnitsPerRequest = pricing.maxBilledUnitsPerRequest ?? null;

  if (pricing.billingMode === "tiered") {
    return untrustedZero("TIERED_PRICING_UNBOUNDED", maxToolCalls, maxBilledUnitsPerRequest);
  }
  if (pricing.billingMode === "unobservable") {
    return untrustedZero("UNOBSERVABLE_TOOL_USAGE", maxToolCalls, maxBilledUnitsPerRequest);
  }
  if (input.ceiling && pricing.currency !== input.ceiling.currency) {
    return untrustedZero("CURRENCY_MISMATCH", maxToolCalls, maxBilledUnitsPerRequest);
  }

  let retrievalUpperMinor = 0;
  if (!pricing.retrievalIncluded) {
    if (maxToolCalls === null || retrievalPerCall <= 0) {
      return untrustedZero("UNBOUNDED_RETRIEVAL_COST", maxToolCalls, maxBilledUnitsPerRequest);
    }
    retrievalUpperMinor = retrievalPerCall * maxToolCalls;
    if (!Number.isSafeInteger(retrievalUpperMinor)) {
      return untrustedZero("UNBOUNDED_RETRIEVAL_COST", maxToolCalls, maxBilledUnitsPerRequest);
    }
  }

  let toolUpperMinor = 0;
  let maxBilledUnits: number | null = maxToolCalls;
  if (pricing.billingMode === "included") {
    toolUpperMinor = 0;
    maxBilledUnits = maxToolCalls;
  } else if (pricing.billingMode === "per_call") {
    if (pricing.unitMinor > 0 && maxToolCalls === null) {
      return untrustedZero("MISSING_MAX_TOOL_CALLS", maxToolCalls, maxBilledUnitsPerRequest);
    }
    toolUpperMinor = pricing.unitMinor * (maxToolCalls ?? 0);
    maxBilledUnits = maxToolCalls;
  } else if (pricing.billingMode === "per_query") {
    if (pricing.unitMinor > 0 && maxBilledUnitsPerRequest === null) {
      return untrustedZero("MISSING_MAX_BILLED_UNITS", maxToolCalls, maxBilledUnitsPerRequest);
    }
    toolUpperMinor = pricing.unitMinor * (maxBilledUnitsPerRequest ?? 0);
    maxBilledUnits = maxBilledUnitsPerRequest;
  }

  const extraSearchUpperMinor = toolUpperMinor + retrievalUpperMinor;
  if (!Number.isSafeInteger(toolUpperMinor) || !Number.isSafeInteger(extraSearchUpperMinor)) {
    return untrustedZero("MISSING_MAX_BILLED_UNITS", maxToolCalls, maxBilledUnits);
  }

  if (input.ceiling !== null && input.ceiling.upperMinor < extraSearchUpperMinor) {
    return {
      trusted: false,
      issue: "CEILING_BELOW_TOOL_UPPER",
      toolUpperMinor,
      retrievalUpperMinor,
      extraSearchUpperMinor,
      maxToolCalls,
      maxBilledUnits,
    };
  }

  return {
    trusted: true,
    issue: null,
    toolUpperMinor,
    retrievalUpperMinor,
    extraSearchUpperMinor,
    maxToolCalls,
    maxBilledUnits,
  };
}

export function searchPricingBlocker(
  channels: readonly { searchPricing?: SearchToolPricing | null; pricingConflict?: boolean }[],
  searchPolicy: SearchPolicy | null | undefined,
  ceiling: { currency: string; upperMinor: number } | null,
): { error: "NO_TRUSTED_CEILING"; issue: SearchCeilingIssue; extraSearchUpperMinor: number } | null {
  if (!searchPolicy || searchPolicy === "off") return null;
  for (const channel of channels) {
    if (channel.pricingConflict) {
      return { error: "NO_TRUSTED_CEILING", issue: "PRICING_CONFLICT", extraSearchUpperMinor: 0 };
    }
    const evaluation = evaluateSearchToolCeiling({
      searchPolicy,
      pricing: channel.searchPricing,
      ceiling,
    });
    if (!evaluation.trusted && evaluation.issue) {
      return {
        error: "NO_TRUSTED_CEILING",
        issue: evaluation.issue,
        extraSearchUpperMinor: evaluation.extraSearchUpperMinor,
      };
    }
  }
  return null;
}

export function hasExtraSearchCharge(pricing: SearchToolPricing | null | undefined): boolean {
  if (!pricing) return false;
  return pricing.billingMode !== "included" || !pricing.retrievalIncluded;
}
