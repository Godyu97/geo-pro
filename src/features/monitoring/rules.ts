import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { PreviewSnapshot } from "./contracts.ts";
import { previewTtlMs } from "./contracts.ts";

const maximumInteger = 2_147_483_647;

export function expiresAtFor(previewedAt: string) {
  return new Date(Date.parse(previewedAt) + previewTtlMs).toISOString();
}

export function scaleMinor(upperMinor: number, slots: number) {
  if (slots < 1 || upperMinor < 0) return null;
  if (upperMinor > 0 && slots > Math.floor(maximumInteger / upperMinor)) return null;
  return upperMinor * slots;
}

export function previewMaterial(snapshot: PreviewSnapshot) {
  const channels = [...snapshot.channels].sort((left, right) => left.channelId.localeCompare(right.channelId));
  return [
    snapshot.brandId,
    snapshot.track,
    snapshot.promptSetId,
    snapshot.promptSetVersion,
    snapshot.repeats,
    snapshot.requestedNetworkMode,
    ...(snapshot.searchPolicy ? [snapshot.searchPolicy] : []),
    channels.map((item) => `${item.channelId}.${item.version}`).join(","),
    snapshot.grantVersion ?? "",
    snapshot.ceiling ? `${snapshot.ceiling.currency}:${snapshot.ceiling.upperMinor}` : "",
    snapshot.questionCount,
    snapshot.naturalCount,
    snapshot.region,
    snapshot.language,
    snapshot.previewedAt,
    snapshot.expiresAt,
    ...(snapshot.samplingProtocol ? [snapshot.samplingProtocol.protocolId, snapshot.samplingProtocol.version] : []),
    ...(snapshot.planWindow ? [
      snapshot.planWindow.planId, snapshot.planWindow.version, snapshot.planWindow.windowId, snapshot.planWindow.slotId,
    ] : []),
  ].join("|");
}

export function previewToken(snapshot: PreviewSnapshot, secret: string) {
  return createHmac("sha256", secret).update(previewMaterial(snapshot)).digest("hex");
}

export function previewTokenMatches(snapshot: PreviewSnapshot, token: string, secret: string) {
  const expected = Buffer.from(previewToken(snapshot, secret));
  const received = Buffer.from(token);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function runFingerprint(snapshot: PreviewSnapshot) {
  return createHash("sha256").update(previewMaterial(snapshot)).digest("hex");
}

/** Resolves the preselected frozen prompt set for run registration and flags unverified explicit selections. */
export function selectRegistrationPromptSet<T extends { id: string }>(
  versions: readonly T[],
  requestedPromptSetId: string | undefined,
  extraMatched: T | null = null,
): {
  sets: T[];
  selectedPromptSetId: string | null;
  promptSetMismatch: boolean;
} {
  const hasExplicit = requestedPromptSetId !== undefined;
  const sets = extraMatched && !versions.some((item) => item.id === extraMatched.id)
    ? [extraMatched, ...versions]
    : [...versions];
  if (!hasExplicit) {
    return {
      sets,
      selectedPromptSetId: sets[0]?.id ?? null,
      promptSetMismatch: false,
    };
  }
  const normalized = requestedPromptSetId.trim();
  const matched = sets.find((item) => item.id === normalized) ?? null;
  if (!matched) {
    return {
      sets,
      selectedPromptSetId: null,
      promptSetMismatch: true,
    };
  }
  return {
    sets,
    selectedPromptSetId: matched.id,
    promptSetMismatch: false,
  };
}

export type PlanRegistrationSlot = {
  id: string;
  channelId: string;
  at: string;
  status: "scheduled" | "completed" | "failed" | "paused";
  manual: boolean;
};

export type PlanRegistrationChannel = {
  channelId: string;
  kind: "model_api" | "consumer_ui" | "custom_pipeline";
};

/** Pick the monitoring track and preselected channel IDs from a plan's due or scheduled slots. */
export function selectPlanRegistrationChannels(
  slots: readonly PlanRegistrationSlot[],
  channels: readonly PlanRegistrationChannel[],
  now: string,
): {
  track: "model_api" | "consumer_ui";
  channelIds: string[];
  missingChannelIds: string[];
} {
  const scheduled = slots
    .filter((slot) => slot.status === "scheduled")
    .sort((left, right) => left.at.localeCompare(right.at) || left.id.localeCompare(right.id));
  const dueScheduled = scheduled.filter((slot) => slot.at <= now);
  const targetSlots = dueScheduled.length > 0
    ? dueScheduled
    : scheduled.length > 0
      ? scheduled
      : [...slots].sort((left, right) => right.at.localeCompare(left.at) || left.id.localeCompare(right.id));
  const primary = targetSlots[0];
  if (!primary) {
    return { track: "model_api", channelIds: [], missingChannelIds: [] };
  }
  const track: "model_api" | "consumer_ui" = primary.manual ? "consumer_ui" : "model_api";
  const trackChannelSet = new Set(
    channels.filter((channel) => channel.kind === track).map((channel) => channel.channelId),
  );
  const uniquePlanChannelIds = [
    ...new Set(
      targetSlots
        .filter((slot) => (slot.manual ? "consumer_ui" : "model_api") === track)
        .map((slot) => slot.channelId),
    ),
  ];
  return {
    track,
    channelIds: uniquePlanChannelIds.filter((id) => trackChannelSet.has(id)).slice(0, 5),
    missingChannelIds: uniquePlanChannelIds.filter((id) => !trackChannelSet.has(id)),
  };
}
