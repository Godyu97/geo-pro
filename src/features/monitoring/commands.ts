import "server-only";

import { matchesNetwork, matchesProtocol, searchBlocker } from "../../lib/ai/native-search.ts";
import type { OfficialPriceTable } from "../../lib/ai/official-sampling.ts";
import {
  evaluateSearchToolCeiling,
  resolveEffectiveSearchPricing,
  searchPricingBlocker,
  type SearchToolPricing,
} from "../../lib/ai/search-pricing.ts";
import { randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { CapabilityDao } from "../capabilities/dao.ts";
import { formalRunEligibility } from "../capabilities/rules.ts";
import { PromptDao } from "../prompts/dao.ts";
import { canReadOriginalAnswer } from "../evidence/commands.ts";
import { authorizeBrandActor, authorizeBrandViewer, type BrandScope } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { QuotaDao } from "../quotas/dao.ts";
import { grantState } from "../quotas/ledger.ts";
import { SamplingPlanDao } from "../sampling-plans/dao.ts";
import { SamplingDueDao } from "../sampling-plans/due-dao.ts";
import { readOfficialPlanWindow } from "../sampling-plans/official-registration.ts";
import {
  acceptRequestSchema,
  previewRequestSchema,
  previewSnapshotSchema,
  type AcceptRequest,
  type MonitoringError,
  type MonitoringNextStep,
  type PreviewRequest,
  type PreviewSnapshot,
} from "./contracts.ts";
import { MonitoringDao, type MonitoringAttemptRow, type MonitoringRunRow, type MonitoringSlotRow } from "./dao.ts";
import { SamplingProtocolDao } from "./protocol-dao.ts";
import { expiresAtFor, previewToken, previewTokenMatches, runFingerprint, scaleMinor } from "./rules.ts";

export type OfficialPricingSource = {
  productEntry: string;
  priceTable: OfficialPriceTable;
};

export type SearchCostPreviewItem = {
  channelId: string;
  version: number;
  priceVersion: string | null;
  billingMode: SearchToolPricing["billingMode"] | null;
  currency: string | null;
  unitMinor: number;
  retrievalIncluded: boolean;
  retrievalMinorPerCall: number;
  maxToolCalls: number | null;
  maxBilledUnits: number | null;
  extraSearchUpperMinor: number;
};

type Denied = { error: MonitoringError; next: MonitoringNextStep | null };
type Prepared = {
  snapshot: PreviewSnapshot;
  questions: Array<{ id: string; natural: 0 | 1 }>;
  upperMinor: number | null;
  estimateHighMinor: number | null;
  searchCostPreview: SearchCostPreviewItem[];
  planWindow: { timezone: string; replace: { id: string; runId: string } | null } | null;
};

export type StoredRun = MonitoringRunRow & {
  slots: MonitoringSlotRow[];
  attempts: MonitoringAttemptRow[];
  replayed?: boolean;
};

function denied(error: MonitoringError, next: MonitoringNextStep | null = null): Denied {
  return { error, next };
}

async function authorizeMonitoringBrandWrite(
  connection: QueryConnection,
  actorId: string,
  brandId: string,
  now: string,
): Promise<BrandScope | Denied> {
  const write = await authorizeBrandActor(connection, actorId, brandId, "write", now);
  if (write) return write;
  const read = await authorizeBrandActor(connection, actorId, brandId, "read", now);
  if (!read) return denied("NOT_FOUND");
  if (read.role === "read_only") return denied("FORBIDDEN");
  return denied("NOT_ENTITLED");
}

function isDenied(value: Prepared | Denied | StoredRun): value is Denied {
  return "error" in value;
}

function sameScope(left: PreviewSnapshot, right: PreviewSnapshot) {
  const channels = (items: PreviewSnapshot["channels"]) => [...items]
    .sort((a, b) => a.channelId.localeCompare(b.channelId))
    .map((item) => `${item.channelId}.${item.version}`).join(",");
  return left.brandId === right.brandId && left.track === right.track && left.promptSetId === right.promptSetId
    && left.promptSetVersion === right.promptSetVersion && left.repeats === right.repeats
    && left.samplingProtocol?.protocolId === right.samplingProtocol?.protocolId
    && left.samplingProtocol?.version === right.samplingProtocol?.version
    && left.searchPolicy === right.searchPolicy
    && left.requestedNetworkMode === right.requestedNetworkMode && channels(left.channels) === channels(right.channels)
    && left.grantVersion === right.grantVersion
    && left.ceiling?.currency === right.ceiling?.currency && left.ceiling?.upperMinor === right.ceiling?.upperMinor
    && left.questionCount === right.questionCount && left.naturalCount === right.naturalCount
    && left.region === right.region && left.language === right.language;
}

async function loadScope(
  connection: QueryConnection,
  actorId: string,
  ownerId: string,
  input: PreviewRequest,
  now: string,
  requireQuota: boolean,
  officialPricing: OfficialPricingSource | null = null,
): Promise<Prepared | Denied> {
  const monitoring = new MonitoringDao(connection);
  if (input.track === "model_api" && !(await monitoring.emailVerified(actorId))) return denied("EMAIL_UNVERIFIED", "verify-email");
  if (input.track === "model_api" && !input.ceiling) return denied("NO_TRUSTED_CEILING", "confirm-ceiling");
  if (input.track === "consumer_ui" && input.ceiling) return denied("INVALID_INPUT");
  if (new Set(input.channelIds).size !== input.channelIds.length) return denied("INVALID_INPUT");

  const prompt = await new PromptDao(connection, input.brandId).version(input.promptSetId);
  if (!prompt) return denied("NOT_FOUND");
  if (input.track === "consumer_ui" && input.searchPolicy) return denied("INVALID_INPUT");
  const searchPolicy = input.track === "model_api"
    ? input.searchPolicy ?? (input.requestedNetworkMode === "on" ? "auto" : "off")
    : undefined;
  if (searchPolicy && !matchesNetwork(input.requestedNetworkMode, searchPolicy)) return denied("POLICY_MISMATCH", "adjust-scope");
  if (input.samplingProtocol) {
    const { protocolId, version } = input.samplingProtocol;
    const protocol = await new SamplingProtocolDao(connection).versionForOwner(ownerId, protocolId, version);
    if (protocol?.brandId !== input.brandId || protocol.status !== "frozen") return denied("PROTOCOL_UNAVAILABLE");
    if (protocol.targetRegion !== prompt.region) return denied("PROTOCOL_REGION_MISMATCH");
    if (!matchesProtocol(protocol.searchPolicy, searchPolicy)) return denied("POLICY_MISMATCH", "adjust-scope");
    if (protocol.searchRequired === 1 && input.requestedNetworkMode !== "on") return denied("NETWORK_REQUIRED");
  }
  const confirmed = prompt.content.questions
    .filter((question) => question.status === "confirmed")
    .sort((left, right) => left.id.localeCompare(right.id));
  const naturalCount = confirmed.filter((question) => question.primary).length;
  if (confirmed.length === 0 || naturalCount < 3) return denied("NOT_READY", "add-primary");

  const channels = await new CapabilityDao(connection).latestByIds(input.channelIds);
  if (channels.length !== input.channelIds.length) return denied("CHANNEL_UNVERIFIED", "verify-channel");
  const ordered = [...channels].sort((left, right) => left.channelId.localeCompare(right.channelId));
  if (ordered.some((channel) => channel.kind !== input.track || formalRunEligibility(channel, now) !== "eligible")) {
    return denied("CHANNEL_UNVERIFIED", "verify-channel");
  }
  const blocker = searchPolicy && searchBlocker(ordered, searchPolicy);
  if (blocker) return denied(blocker, "adjust-scope");
  const searchCostPreview: SearchCostPreviewItem[] = [];
  if (input.track === "model_api" && searchPolicy) {
    const pricingEntries = ordered.map((channel) => {
      const tablePricing = officialPricing && channel.productEntry === officialPricing.productEntry
        ? officialPricing.priceTable.models[channel.modelVersion]?.searchTool
        : undefined;
      const resolved = resolveEffectiveSearchPricing(channel.searchPricing ?? null, tablePricing);
      return { channel, pricing: resolved.pricing, pricingConflict: resolved.conflict };
    });
    const pricingBlocked = searchPricingBlocker(
      pricingEntries.map((entry) => ({ searchPricing: entry.pricing, pricingConflict: entry.pricingConflict })),
      searchPolicy,
      input.ceiling,
    );
    if (pricingBlocked) return denied(pricingBlocked.error, "confirm-ceiling");
    for (const entry of pricingEntries) {
      const evaluation = evaluateSearchToolCeiling({
        searchPolicy,
        pricing: entry.pricing,
        ceiling: input.ceiling,
      });
      searchCostPreview.push({
        channelId: entry.channel.channelId,
        version: entry.channel.version,
        priceVersion: entry.pricing?.priceVersion ?? (officialPricing && entry.channel.productEntry === officialPricing.productEntry
          ? officialPricing.priceTable.version ?? null
          : null),
        billingMode: entry.pricing?.billingMode ?? null,
        currency: entry.pricing?.currency ?? null,
        unitMinor: entry.pricing?.unitMinor ?? 0,
        retrievalIncluded: entry.pricing?.retrievalIncluded ?? true,
        retrievalMinorPerCall: entry.pricing?.retrievalMinorPerCall ?? 0,
        maxToolCalls: evaluation.maxToolCalls,
        maxBilledUnits: evaluation.maxBilledUnits,
        extraSearchUpperMinor: evaluation.extraSearchUpperMinor,
      });
    }
  }
  const expectedChannels = input.expectedChannelVersions;
  if (expectedChannels && (expectedChannels.length !== ordered.length || ordered.some((channel) =>
    !expectedChannels.some((expected) => expected.channelId === channel.channelId && expected.version === channel.version)))) {
    return denied("VERSION_CONFLICT", "refresh-preview");
  }

  const slotCount = confirmed.length * ordered.length * input.repeats;
  let planWindow: Prepared["planWindow"] = null;
  if (input.planWindow) {
    const windowRef = input.planWindow;
    const plan = await new SamplingPlanDao(connection).latest(ownerId, windowRef.planId);
    if (!plan || plan.brandId !== input.brandId) return denied("NOT_FOUND");
    if (plan.version !== windowRef.version) return denied("VERSION_CONFLICT", "refresh-preview");
    const window = await readOfficialPlanWindow(connection, plan, windowRef.windowId, now);
    if ("error" in window && window.error === "PLAN_BUDGET_INSUFFICIENT") {
      return denied("QUOTA_INSUFFICIENT", "adjust-scope");
    }
    if (!("slot" in window) || window.slot.id !== windowRef.slotId || input.promptSetId !== window.promptSetId
      || input.repeats !== plan.repeatCount || input.track !== "model_api" || ordered.length !== 1
      || ordered[0]?.channelId !== window.slot.channelId || !input.ceiling || input.ceiling.currency !== plan.currency) {
      return denied("VERSION_CONFLICT", "refresh-preview");
    }
    const upper = scaleMinor(input.ceiling.upperMinor, slotCount);
    if (upper === null || upper > window.slot.costMinor) return denied("QUOTA_INSUFFICIENT", "adjust-scope");
    planWindow = { timezone: window.timezone, replace: window.replace };
  }
  let grantVersion: number | null = null;
  let upperMinor: number | null = null;
  let estimateHighMinor: number | null = null;
  if (input.track === "model_api" && input.ceiling) {
    const total = scaleMinor(input.ceiling.upperMinor, slotCount);
    if (total === null) return denied("INVALID_INPUT");
    const quota = new QuotaDao(connection);
    const grant = await quota.grant(input.brandId, "sampling");
    if (requireQuota || input.planWindow) {
      if (!grant || grantState(grant, now) !== "active") return denied("NOT_ENTITLED", "request-quota");
      if (grant.currency !== input.ceiling.currency) return denied("NOT_ENTITLED", "confirm-ceiling");
      const ledger = await quota.ledger(input.brandId, "sampling");
      if (ledger.reserved + ledger.settled + slotCount > grant.countLimit || ledger.committedMinor + total > grant.budgetMinor) {
        return denied("QUOTA_INSUFFICIENT", "adjust-scope");
      }
      grantVersion = grant.version;
    } else if (grant && grantState(grant, now) === "active" && grant.currency === input.ceiling.currency) {
      grantVersion = grant.version;
    }
    upperMinor = input.ceiling.upperMinor;
    estimateHighMinor = total;
  }

  return {
    snapshot: previewSnapshotSchema.parse({
      brandId: input.brandId,
      track: input.track,
      promptSetId: prompt.id,
      promptSetVersion: prompt.version,
      ...(input.samplingProtocol && { samplingProtocol: input.samplingProtocol }),
      ...(input.planWindow && { planWindow: input.planWindow }),
      repeats: input.repeats,
      requestedNetworkMode: input.requestedNetworkMode,
      searchPolicy,
      channels: ordered.map((channel) => ({ channelId: channel.channelId, version: channel.version })),
      grantVersion,
      ceiling: input.ceiling,
      questionCount: confirmed.length,
      naturalCount,
      region: prompt.region,
      language: prompt.language,
      previewedAt: now,
      expiresAt: expiresAtFor(now),
    }),
    questions: confirmed.map((question) => ({ id: question.id, natural: question.primary ? 1 as const : 0 as const })),
    upperMinor,
    estimateHighMinor,
    searchCostPreview,
    planWindow,
  };
}

export async function previewMonitoringRun(
  connection: DatabaseConnection,
  actorId: string,
  input: PreviewRequest,
  secret: string,
  now = () => new Date().toISOString(),
  officialPricing: OfficialPricingSource | null = null,
) {
  const parsed = previewRequestSchema.parse(input);
  try {
    const time = now();
    const result = await connection.transaction(async (transaction) => {
      const access = await authorizeMonitoringBrandWrite(transaction, actorId, parsed.brandId, time);
      if ("error" in access) return access;
      const brand = await new QuotaDao(transaction).lockBrand(parsed.brandId, access.ownerId);
      if (!brand) return denied("NOT_FOUND");
      if (brand !== "active") return denied("NOT_ENTITLED");
      return loadScope(transaction, actorId, access.ownerId, parsed, time, false, officialPricing);
    });
    if (isDenied(result)) return result;
    return {
      snapshot: result.snapshot,
      token: previewToken(result.snapshot, secret),
      searchCostPreview: result.searchCostPreview,
    };
  } catch {
    return denied("SERVICE_UNAVAILABLE");
  }
}

async function withSlots(dao: MonitoringDao, run: MonitoringRunRow, replayed = false): Promise<StoredRun> {
  const [slots, attempts] = await Promise.all([dao.slots([run.id]), dao.attempts([run.id])]);
  return { ...run, slots, attempts, replayed };
}

export async function acceptMonitoringRun(
  connection: DatabaseConnection,
  actorId: string,
  input: AcceptRequest,
  secret: string,
  now = () => new Date().toISOString(),
  officialPricing: OfficialPricingSource | null = null,
) {
  const parsed = acceptRequestSchema.parse(input);
  const time = now();
  if (!previewTokenMatches(parsed, parsed.token, secret)) return denied("INVALID_INPUT");
  if (parsed.expiresAt !== expiresAtFor(parsed.previewedAt) || Date.parse(parsed.previewedAt) > Date.parse(time)) {
    return denied("INVALID_INPUT");
  }
  try {
    return await connection.transaction(async (transaction) => {
      const access = await authorizeMonitoringBrandWrite(transaction, actorId, parsed.brandId, time);
      if ("error" in access) return access;
      const quota = new QuotaDao(transaction);
      const brand = await quota.lockBrand(parsed.brandId, access.ownerId);
      if (!brand) return denied("NOT_FOUND");
      await new TeamAccessDao(transaction).lockBrandActor(actorId, parsed.brandId);
      const currentAccess = await authorizeMonitoringBrandWrite(transaction, actorId, parsed.brandId, now());
      if ("error" in currentAccess) return currentAccess;
      if (currentAccess.ownerId !== access.ownerId) return denied("NOT_FOUND");
      const monitoring = new MonitoringDao(transaction);
      const existing = await monitoring.runByOperation(parsed.brandId, parsed.operationId);
      if (existing) {
        if (existing.fingerprint !== runFingerprint(parsed)) return denied("OPERATION_CONFLICT", "refresh-preview");
        return withSlots(monitoring, existing, true);
      }
      if (Date.parse(parsed.expiresAt) <= Date.parse(time)) return denied("PREVIEW_EXPIRED", "refresh-preview");
      if (brand !== "active") return denied("NOT_ENTITLED");
      const current = await loadScope(transaction, actorId, access.ownerId, {
        action: "preview",
        brandId: parsed.brandId,
        track: parsed.track,
        promptSetId: parsed.promptSetId,
        samplingProtocol: parsed.samplingProtocol,
        planWindow: parsed.planWindow,
        repeats: parsed.repeats,
        requestedNetworkMode: parsed.requestedNetworkMode, searchPolicy: parsed.searchPolicy,
        channelIds: parsed.channels.map((channel) => channel.channelId),
        ceiling: parsed.ceiling,
      }, time, true, officialPricing);
      if (isDenied(current)) return current;
      if (!sameScope(current.snapshot, parsed)) return denied("VERSION_CONFLICT", "refresh-preview");

      const runId = randomUUID();
      const slots: MonitoringSlotRow[] = [];
      for (const question of current.questions) {
        for (const channel of current.snapshot.channels) {
          for (let repeatIndex = 1; repeatIndex <= parsed.repeats; repeatIndex += 1) {
            const id = randomUUID();
            slots.push({
              id, runId, brandId: parsed.brandId, questionId: question.id, natural: question.natural,
              channelId: channel.channelId, channelVersion: channel.version,
              repeatIndex: repeatIndex as 1 | 2 | 3,
              reservationId: parsed.track === "model_api" ? id : null,
              status: "queued", adoptedAttemptId: null, late: 0, createdAt: time,
            });
          }
        }
      }
      if (parsed.track === "model_api" && current.snapshot.grantVersion !== null && current.upperMinor !== null) {
        await monitoring.insertReservations(parsed.brandId, current.snapshot.grantVersion,
          slots.map((slot) => ({ id: slot.id, upperMinor: current.upperMinor ?? 0 })), time);
      }
      const run: MonitoringRunRow = {
        id: runId, brandId: parsed.brandId, ownerId: access.ownerId, operationId: parsed.operationId,
        fingerprint: runFingerprint(parsed), track: parsed.track, promptSetId: parsed.promptSetId,
        promptSetVersion: parsed.promptSetVersion, repeatCount: parsed.repeats,
        questionCount: parsed.questionCount, naturalCount: parsed.naturalCount,
        channelCount: parsed.channels.length, slotCount: slots.length, region: parsed.region,
        language: parsed.language, requestedNetworkMode: parsed.requestedNetworkMode, searchPolicy: parsed.searchPolicy ?? null,
        currency: parsed.ceiling?.currency ?? null, upperMinor: current.upperMinor,
        estimateHighMinor: current.estimateHighMinor, customerPayableMinor: 0,
        status: "queued", samplingComplete: 0, createdAt: time,
      };
      await monitoring.insertRun(run);
      if (current.snapshot.samplingProtocol) {
        await new SamplingProtocolDao(transaction).insertPin({
          ...current.snapshot.samplingProtocol,
          runId,
          brandId: run.brandId,
          ownerId: run.ownerId,
          createdAt: time,
        });
      }
      await monitoring.insertSlots(slots);
      if (parsed.planWindow && current.planWindow) {
        const { planId, version, windowId, slotId } = parsed.planWindow;
        const due = new SamplingDueDao(transaction);
        const { timezone, replace } = current.planWindow;
        if (replace) {
          const changed = await due.replaceRegisteredRun(run.ownerId, replace.id, replace.runId, runId, version);
          if (!changed) throw new Error("PLAN_WINDOW_CONFLICT");
        } else {
          await due.insertRun({
            id: randomUUID(), planId, planVersion: version, brandId: run.brandId, ownerId: run.ownerId,
            channelId: current.snapshot.channels[0].channelId, windowId, slotId, timezone,
            kind: "official", status: "registered", monitoringRunId: runId, chargedMinor: 0,
            promptSetId: null, promptSetVersion: null, promptIdsJson: null, createdAt: time,
          });
        }
      }
      await new PromptDao(transaction, parsed.brandId).reference(
        parsed.promptSetId, current.questions.map((question) => question.id), runId,
      );
      return { ...run, slots, attempts: [], replayed: false };
    });
  } catch {
    return denied("SERVICE_UNAVAILABLE");
  }
}

export async function readRunForViewer(connection: DatabaseConnection, actorId: string, runId: string) {
  const dao = new MonitoringDao(connection);
  const identity = await dao.runIdentity(runId);
  if (!identity) return null;
  const scope = await authorizeBrandViewer(connection, actorId, identity.brandId);
  if (!scope || scope.ownerId !== identity.ownerId) return null;
  const run = await dao.runForOwner(scope.ownerId, runId);
  if (!run || run.brandId !== scope.brandId) return null;

  const canReadOriginal = canReadOriginalAnswer(scope.role, scope.isPlatformAdmin);
  const result = await withSlots(dao, run);
  if (!canReadOriginal) {
    // Covers every attempt, including retries and reanalysis of the original answer.
    result.attempts = result.attempts.map((attempt) => ({ ...attempt, rawText: null, receipt: null }));
  }
  return { run: result, role: scope.role, canReadOriginal };
}

export async function readMonitoringRun(connection: DatabaseConnection, actorId: string, runId: string) {
  try {
    const view = await readRunForViewer(connection, actorId, runId);
    return view?.run ?? denied("NOT_FOUND");
  } catch {
    return denied("SERVICE_UNAVAILABLE");
  }
}
