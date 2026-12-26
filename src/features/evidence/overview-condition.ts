import "server-only";

import { createHash } from "node:crypto";
import type { SearchPolicy } from "../../lib/ai/native-search.ts";
import type { OverviewConditionOption } from "./overview-contracts.ts";
import { parseNativeSearchProfile } from "./search-eligibility.ts";

export type OfficialConditionInput = {
  protocolId: string | null;
  protocolVersion: number | null;
  nativeSearch: string | null;
  requestedNetworkMode: "on" | "off" | "unknown";
  runSearchPolicy: SearchPolicy | null;
  protocolSearchPolicy: SearchPolicy | null;
  searchRequired: boolean;
};

/**
 * Computes a deterministic frozen condition identity for official API sampling scopes.
 * Never backfills a missing search_policy from requestedNetworkMode = "on", and keeps
 * mismatched or legacy missing-policy records explicitly flagged as incomplete.
 */
export function resolveOfficialCondition(input: OfficialConditionInput): OverviewConditionOption {
  const profile = parseNativeSearchProfile(input.nativeSearch);
  const searchTool = profile?.tool ?? null;
  const searchToolVersion = profile?.version ?? null;
  const searchToolSources = profile?.sources?.length ? [...profile.sources].sort() : null;
  const hasProtocol = input.protocolId !== null && input.protocolVersion !== null;
  const protocolId = hasProtocol ? input.protocolId : null;
  const protocolVersion = hasProtocol ? input.protocolVersion : null;
  const rPol = input.runSearchPolicy ?? null;
  const pPol = input.protocolSearchPolicy ?? null;
  const searchRequired = Boolean(input.searchRequired);

  let policyMismatch = false;
  let searchPolicy: SearchPolicy | null = null;
  if (input.requestedNetworkMode === "off") {
    policyMismatch = searchRequired || (rPol !== null && rPol !== "off") || (pPol !== null && pPol !== "off");
    searchPolicy = policyMismatch ? (pPol ?? rPol) : (pPol ?? rPol ?? null);
  } else if (input.requestedNetworkMode === "unknown") {
    policyMismatch = searchRequired || (rPol !== null && rPol !== "off") || (pPol !== null && pPol !== "off");
    searchPolicy = null;
  } else {
    policyMismatch = rPol === "off"
      || pPol === "off"
      || (pPol !== null && rPol !== null && pPol !== rPol)
      || (hasProtocol && pPol === null && rPol !== null);
    searchPolicy = policyMismatch ? null : (pPol ?? rPol ?? null);
  }

  const incomplete = searchPolicy === null || input.requestedNetworkMode === "unknown" || policyMismatch;
  const hash = createHash("sha256")
    .update(JSON.stringify([
      "official-condition-v1",
      protocolId,
      protocolVersion,
      searchTool,
      searchToolVersion,
      searchToolSources,
      input.requestedNetworkMode,
      searchPolicy,
      policyMismatch,
      searchRequired,
    ]), "utf8")
    .digest("hex")
    .slice(0, 32);

  return {
    value: `cond_${hash}`,
    protocolId,
    protocolVersion,
    searchTool,
    searchToolVersion,
    searchToolSources,
    requestedNetworkMode: input.requestedNetworkMode,
    searchPolicy,
    policyMismatch,
    searchRequired,
    incomplete,
  };
}

const networkRank: Record<OverviewConditionOption["requestedNetworkMode"], number> = {
  on: 0,
  off: 1,
  unknown: 2,
};

const policyRank: Record<string, number> = {
  auto: 0,
  forced: 1,
  off: 2,
  null: 3,
};

export function sortOfficialConditions(options: readonly OverviewConditionOption[]): OverviewConditionOption[] {
  return [...options].sort((left, right) =>
    Number(left.incomplete) - Number(right.incomplete)
    || networkRank[left.requestedNetworkMode] - networkRank[right.requestedNetworkMode]
    || policyRank[String(left.searchPolicy)] - policyRank[String(right.searchPolicy)]
    || Number(left.searchRequired) - Number(right.searchRequired)
    || (left.protocolId ?? "").localeCompare(right.protocolId ?? "")
    || (left.protocolVersion ?? 0) - (right.protocolVersion ?? 0)
    || left.value.localeCompare(right.value));
}
