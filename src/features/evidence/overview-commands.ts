import "server-only";

import { createHash } from "node:crypto";
import type { CacheStore } from "../../lib/cache/store.ts";
import { openCache } from "../../lib/cache/store.ts";
import type { DatabaseConnection } from "../../lib/db/connection.ts";
import { listPrioritizedTasks } from "../optimization/commands.ts";
import { z } from "zod";
import { primaryTypes } from "../prompts/contracts.ts";
import { SamplingPlanDao, type SamplingPlanRecord, type SamplingSlotRecord } from "../sampling-plans/dao.ts";
import { clusterForAnswer, type AnswerCluster } from "./answer-list.ts";
import { readAnswerClusterSources } from "./answer-list-context.ts";
import type { EvidenceError } from "./contracts.ts";
import { aggregateTrend, type TrendEvent } from "./overview-trend.ts";
import { defaultLoopTimezone } from "./operating-loop.ts";
import { isTimeZone } from "../sampling-plans/due-window.ts";
import { EvidenceDao } from "./dao.ts";
import {
  aggregateOverviewMetrics,
  answerProtocolQuality,
  capabilityIsExpired,
  latestCompleteCapture,
  ownedPageJudgement,
  summarizeCoverage,
  summarizeOverviewSearchEligibility,
  summarizeQuestionClusters,
  summarizeRecommendationRepeats,
  type CoverageAnswer,
  type CoveragePlanSlot,
  type FixedQuestionDefinition,
  type MetricKind,
  type OverviewIneligibleReason,
  type OverviewSample,
  type QuestionMissingReason,
  type QuestionType,
  type RecommendationSlot,
} from "./metrics.ts";
import {
  overviewCacheIdentity,
  overviewPayloadSchema,
  readOverviewCache,
  storeOverviewCache,
  type OverviewPayload,
} from "./overview-cache.ts";
import {
  officialChannelKey,
  overviewScopePath,
  unknownOfficialChannel,
  type OverviewConditionOption,
  type OverviewScope,
} from "./overview-contracts.ts";
import { resolveOfficialCondition, sortOfficialConditions } from "./overview-condition.ts";
import { analysisRuleVersion, consumerSearchFacts } from "./rules.ts";
import { authorizeBrandViewer } from "../team-access/brand-scope.ts";

type Failure = { error: EvidenceError };
type Clock = () => string;
const systemClock: Clock = () => new Date().toISOString();

function denied(error: EvidenceError): Failure {
  return { error };
}

function questionKeyOf(questionId: string | null, questionText: string) {
  if (questionId) return questionId;
  return createHash("sha256").update(questionText.trim(), "utf8").digest("hex").slice(0, 32);
}

type PlanLink = Awaited<ReturnType<EvidenceDao["overviewPlanLinks"]>>[number];

function planChannel(channelId: string, links: readonly PlanLink[]) {
  const keys = new Set(links
    .filter((link) => link.runId && link.channelId === channelId)
    .map((link) => officialChannelKey(link.channelId, link.channelVersion)));
  return keys.size === 1 ? [...keys][0] : unknownOfficialChannel;
}

function parsePromptIdsJson(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = z.array(z.string()).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function slotLinkPriority(
  slot: { slotId: string; slotStatus: string },
  ingestedSlotIds: ReadonlySet<string>,
) {
  if (slot.slotStatus === "succeeded" && !ingestedSlotIds.has(slot.slotId)) return 0;
  if (slot.slotStatus === "failed" || slot.slotStatus === "reconciliation_required" || slot.slotStatus === "cancelled") return 1;
  if (slot.slotStatus === "queued" || slot.slotStatus === "running" || slot.slotStatus === "paused") return 2;
  return 3;
}

function resolveMetricReason(
  kind: MetricKind,
  denominator: number,
  hasOfficialWebsite: boolean,
  eligibleSamplesForQuestion: number,
  missingReason: QuestionMissingReason | null,
  eligibleSamples: readonly OverviewSample[],
): QuestionMissingReason | null {
  if (denominator > 0) return null;
  if (kind === "officialSiteCited" && !hasOfficialWebsite) return "official_website_not_applicable";
  if (eligibleSamplesForQuestion === 0) return missingReason;
  if (kind === "officialSiteCited" || kind === "ownedPageCited") {
    return eligibleSamples.some((sample) => sample.citationSetState === "complete")
      ? "ownership_unknown"
      : "citation_incomplete";
  }
  return "analysis_unknown";
}

function inTimeWindow(at: string, scope: OverviewScope, capturedNow: string) {
  return at <= capturedNow
    && (!scope.from || at >= scope.from)
    && (!scope.to || at <= scope.to);
}

function linkInScope(link: PlanLink, scope: OverviewScope) {
  return (!scope.region || scope.region === link.region)
    && (!scope.requestedNetworkMode || scope.requestedNetworkMode === link.requestedNetworkMode);
}

export async function readEvidenceOverview(
  db: DatabaseConnection,
  ownerId: string,
  scope: OverviewScope,
  cache: CacheStore = openCache(),
  now: Clock = systemClock,
): Promise<OverviewPayload | Failure> {
  const adopted = await authorizeBrandViewer(db, ownerId, scope.brandId, now());
  if (!adopted) return denied("NOT_FOUND");
  return readOverviewForOwner(db, adopted.ownerId, scope, cache, now);
}

export async function readEvidenceAnswerList(
  db: DatabaseConnection,
  actorId: string,
  scope: OverviewScope,
  observedRegion?: string,
  cache: CacheStore = openCache(),
  now: Clock = systemClock,
) {
  const adopted = await authorizeBrandViewer(db, actorId, scope.brandId, now());
  if (!adopted) return denied("NOT_FOUND");
  const overview = await readOverviewForOwner(db, adopted.ownerId, scope, cache, now);
  if ("error" in overview) return overview;

  const { answers, channelOptions, channelSelectionRequired, conditionOptions, conditionSelectionRequired, conditionNotFound, activeCondition } = overview;
  const matchingIds = observedRegion && answers.length > 0
    ? await new EvidenceDao(db).listScopedObservationIds({ ...scope, ownerId: adopted.ownerId, observedRegion })
    : null;
  return {
    scope: { ...overview.scope, ...(observedRegion && { observedRegion }) },
    channelOptions,
    channelSelectionRequired,
    conditionOptions,
    conditionSelectionRequired,
    conditionNotFound,
    activeCondition,
    hasScopedAnswers: answers.length > 0,
    answers: matchingIds ? answers.filter((answer) => matchingIds.has(answer.observationId)) : answers,
  };
}

async function readOverviewForOwner(
  db: DatabaseConnection,
  ownerId: string,
  scope: OverviewScope,
  cache: CacheStore,
  now: Clock,
): Promise<OverviewPayload | Failure> {
  const dao = new EvidenceDao(db);
  const context = await dao.overviewReadContext(ownerId, scope.brandId);
  if (!context) return denied("NOT_FOUND");

  const brandName = context.name;
  const timezone = isTimeZone(context.trendTimezone) ? context.trendTimezone : defaultLoopTimezone;
  const hasOfficialWebsite = scope.hasOfficialWebsite ?? context.hasOfficialWebsite;
  const identity = overviewCacheIdentity({
    ownerId,
    brandId: scope.brandId,
    scope,
    hasOfficialWebsite,
    token: context.token,
  });
  const cached = await readOverviewCache(cache, identity, {
    brandId: scope.brandId,
    sourceMode: scope.sourceMode,
    channel: scope.channel,
    channelId: scope.channelId,
    condition: scope.condition,
    hasOfficialWebsite,
  });
  if (cached) return cached;

  const capturedNow = now();
  const observationScope = { ...scope, ownerId };
  const plans = new SamplingPlanDao(db);
  const [scopedRows, monitoringSlots, optionRows, planRows, links] = await Promise.all([
    dao.listScopedObservations(observationScope),
    dao.listScopedMonitoringSlots(observationScope),
    scope.channel ? dao.listScopedOfficialChannels(observationScope) : null,
    plans.plansForBrand(scope.brandId, ownerId),
    dao.overviewPlanLinks(ownerId, scope.brandId),
  ]);
  const latestPlan = new Map<string, SamplingPlanRecord>();
  for (const plan of planRows) {
    const current = latestPlan.get(plan.id);
    if (!current || plan.version > current.version) latestPlan.set(plan.id, plan);
  }
  const planIds = [...latestPlan.entries()].filter(([, plan]) => plan.phase !== "draft").map(([id]) => id);
  const planSlots = planIds.length ? await plans.slotsForPlans(ownerId, planIds) : [];
  const planSlotById = new Map<string, SamplingSlotRecord>(planSlots.map((slot) => [slot.id, slot]));
  const linksByRunChannel = new Map<string, PlanLink>();
  const planSlotsByRunChannel = new Map<string, SamplingSlotRecord[]>();
  const linksBySlot = new Map<string, PlanLink[]>();
  for (const link of links) {
    if (link.runId) {
      const key = `${link.runId}:${link.channelId}`;
      if (!linksByRunChannel.has(key)) linksByRunChannel.set(key, link);
      const pslot = planSlotById.get(link.planSlotId);
      if (pslot) {
        const list = planSlotsByRunChannel.get(key) ?? [];
        list.push(pslot);
        planSlotsByRunChannel.set(key, list);
      }
    }
    const list = linksBySlot.get(link.planSlotId) ?? [];
    list.push(link);
    linksBySlot.set(link.planSlotId, list);
  }
  const observedRunIds = new Set(scopedRows.flatMap((row) => row.runId ? [row.runId] : []));
  const dueInWindowSlots = monitoringSlots.filter((slot) => {
    if (observedRunIds.has(slot.runId)) return true;
    const linkedPlanSlots = planSlotsByRunChannel.get(`${slot.runId}:${slot.channelId}`) ?? [];
    if (linkedPlanSlots.length > 0) {
      return linkedPlanSlots.some((pslot) => inTimeWindow(pslot.at, scope, capturedNow));
    }
    return inTimeWindow(slot.runCreatedAt, scope, capturedNow);
  });
  const channelKeys = new Set<string>();
  const availableRows = optionRows ?? scopedRows;
  const scopedPlanSlots = scope.channelId ? planSlots.filter((slot) => slot.channelId === scope.channelId) : planSlots;
  const planChannelIds = [...new Set(planSlots.map((slot) => slot.channelId))];
  const channelIds = [...new Set([
    ...planChannelIds,
    ...availableRows.flatMap((row) => row.channelId ? [row.channelId] : []),
    ...dueInWindowSlots.map((slot) => slot.channelId),
  ])];
  if (scope.sourceMode === "model_api") {
    for (const row of availableRows) channelKeys.add(officialChannelKey(row.channelId, row.channelVersion));
    for (const slot of dueInWindowSlots) {
      if (!scope.channel) channelKeys.add(officialChannelKey(slot.channelId, slot.channelVersion));
    }
    for (const slot of scopedPlanSlots) {
      if ((scope.from && slot.at < scope.from) || (scope.to && slot.at > scope.to)) continue;
      const related = (linksBySlot.get(slot.id) ?? []).filter((link) => link.channelId === slot.channelId);
      const key = planChannel(slot.channelId, related);
      if (key !== unknownOfficialChannel && related.some((link) => linkInScope(link, scope))) channelKeys.add(key);
    }
  }
  const channelSelectionRequired = scope.sourceMode === "model_api" && !scope.channel && channelKeys.size > 1;
  const [channelKinds, capabilities] = await Promise.all([
    dao.channelKinds(planChannelIds),
    dao.overviewCapabilities(channelIds),
  ]);

  type ScopedRow = (typeof scopedRows)[number];
  type ScopedMonitoringSlot = (typeof dueInWindowSlots)[number];
  const rowConditionCache = new Map<string, OverviewConditionOption>();
  function rowCondition(row: ScopedRow): OverviewConditionOption {
    const existing = rowConditionCache.get(row.observation.id);
    if (existing) return existing;
    const computed = resolveOfficialCondition({
      protocolId: row.protocol?.id ?? null,
      protocolVersion: row.protocol?.version ?? null,
      nativeSearch: row.channelNativeSearch,
      requestedNetworkMode: row.observation.requestedNetworkMode,
      runSearchPolicy: row.runSearchPolicy,
      protocolSearchPolicy: row.protocolSearchPolicy,
      searchRequired: row.searchRequired,
    });
    rowConditionCache.set(row.observation.id, computed);
    return computed;
  }

  function slotCondition(slot: ScopedMonitoringSlot): OverviewConditionOption {
    const capKey = officialChannelKey(slot.channelId, slot.channelVersion);
    return resolveOfficialCondition({
      protocolId: slot.protocolId,
      protocolVersion: slot.protocolVersion,
      nativeSearch: capabilities.get(capKey)?.nativeSearch ?? slot.channelNativeSearch,
      requestedNetworkMode: slot.requestedNetworkMode,
      runSearchPolicy: slot.runSearchPolicy,
      protocolSearchPolicy: slot.protocolSearchPolicy,
      searchRequired: slot.searchRequired,
    });
  }

  function linkCondition(link: PlanLink): OverviewConditionOption {
    const capKey = link.channelVersion ? officialChannelKey(link.channelId, link.channelVersion) : link.channelId;
    return resolveOfficialCondition({
      protocolId: link.protocolId,
      protocolVersion: link.protocolVersion,
      nativeSearch: capabilities.get(capKey)?.nativeSearch ?? null,
      requestedNetworkMode: link.requestedNetworkMode ?? "unknown",
      runSearchPolicy: link.runSearchPolicy,
      protocolSearchPolicy: link.protocolSearchPolicy,
      searchRequired: link.searchRequired,
    });
  }

  const conditionMap = new Map<string, OverviewConditionOption>();
  if (scope.sourceMode === "model_api" && !channelSelectionRequired) {
    for (const row of scopedRows) {
      if (row.naturalQuestion === 0) continue;
      const cond = rowCondition(row);
      if (!conditionMap.has(cond.value)) conditionMap.set(cond.value, cond);
    }
    for (const slot of dueInWindowSlots) {
      if (slot.naturalQuestion === 0) continue;
      const cond = slotCondition(slot);
      if (!conditionMap.has(cond.value)) conditionMap.set(cond.value, cond);
    }
    for (const slot of scopedPlanSlots) {
      if ((scope.from && slot.at < scope.from) || (scope.to && slot.at > scope.to)) continue;
      if (channelKinds.get(slot.channelId) !== "model_api") continue;
      const allLinks = linksBySlot.get(slot.id) ?? [];
      if (scope.channel && planChannel(slot.channelId, allLinks) !== scope.channel) continue;
      for (const link of allLinks) {
        if (link.channelId !== slot.channelId || !linkInScope(link, scope) || !link.runId || !link.requestedNetworkMode) continue;
        const cond = linkCondition(link);
        if (!conditionMap.has(cond.value)) conditionMap.set(cond.value, cond);
      }
    }
  }
  const conditionOptions = sortOfficialConditions([...conditionMap.values()]);
  const conditionSelectionRequired = scope.sourceMode === "model_api"
    && !channelSelectionRequired
    && !scope.condition
    && conditionOptions.length > 1;
  const conditionNotFound = scope.sourceMode === "model_api"
    && !channelSelectionRequired
    && Boolean(scope.condition)
    && !conditionMap.has(scope.condition!);
  const activeCondition = scope.sourceMode === "model_api" && !channelSelectionRequired
    ? (scope.condition
      ? (conditionMap.get(scope.condition) ?? null)
      : (conditionOptions.length === 1 ? conditionOptions[0] : null))
    : null;
  const selectionBlocked = channelSelectionRequired || conditionSelectionRequired || conditionNotFound;

  const trendRows = scope.sourceMode === "model_api" && scope.condition
    ? scopedRows.filter((row) => row.naturalQuestion !== 0 && rowCondition(row).value === scope.condition)
    : scopedRows;
  const rows = selectionBlocked ? [] : trendRows;
  const activeDueSlots = selectionBlocked
    ? []
    : (scope.sourceMode === "model_api" && scope.condition
      ? dueInWindowSlots.filter((slot) => slot.naturalQuestion !== 0 && slotCondition(slot).value === scope.condition)
      : dueInWindowSlots);
  const slotIds = trendRows.flatMap((row) => row.questionId && row.observation.slotId ? [row.observation.slotId] : []);
  const observationIds = rows.map((row) => row.observation.id);
  const [refs, ownership] = await Promise.all([
    slotIds.length ? dao.adoptedPromptRefs(ownerId, scope.brandId, slotIds) : new Map(),
    observationIds.length ? dao.citationOwnership(scope.brandId, observationIds) : new Map<string, string[]>(),
  ]);

  const coverageSlots: CoveragePlanSlot[] = [];
  const inScopeDuePlanSlots: Array<{ slot: SamplingSlotRecord; relatedLinks: PlanLink[] }> = [];
  const watchedChannels: string[] = [];
  const trendPlans: { slot: CoveragePlanSlot; link?: PlanLink; setId: string | null }[] = [];
  for (const slot of scopedPlanSlots) {
    const kind = channelKinds.get(slot.channelId);
    if (kind !== "model_api" && kind !== "consumer_ui") continue;
    const allLinks = linksBySlot.get(slot.id) ?? [];
    if (scope.channel && planChannel(slot.channelId, allLinks) !== scope.channel) continue;
    if (scope.sourceMode === "model_api" && scope.condition) {
      const matched = allLinks.some((link) =>
        link.channelId === slot.channelId
        && linkInScope(link, scope)
        && Boolean(link.runId)
        && Boolean(link.requestedNetworkMode)
        && linkCondition(link).value === scope.condition);
      if (!matched) continue;
    }
    const related = scope.channel
      ? allLinks.filter((link) => link.channelId === slot.channelId && linkInScope(link, scope))
      : allLinks;
    if (!selectionBlocked && kind === scope.sourceMode) watchedChannels.push(slot.channelId);
    const coverageSlot: CoveragePlanSlot = {
      id: slot.id,
      at: slot.at,
      status: slot.status,
      sourceMode: kind,
      regions: related.flatMap((item) => item.region ? [item.region] : []),
      networks: related.flatMap((item) => item.requestedNetworkMode ? [item.requestedNetworkMode] : []),
    };
    if (!selectionBlocked) coverageSlots.push(coverageSlot);
    if (
      coverageSlot.sourceMode === scope.sourceMode
      && (!scope.region || coverageSlot.regions.includes(scope.region))
      && (!scope.requestedNetworkMode || coverageSlot.networks.includes(scope.requestedNetworkMode))
      && inTimeWindow(coverageSlot.at, scope, capturedNow)
    ) {
      const link = related.find(item => item.channelId === slot.channelId && linkInScope(item, scope)
        && (!scope.condition || linkCondition(item).value === scope.condition));
      trendPlans.push({ slot: coverageSlot, link, setId: link?.runPromptSetId ?? link?.sheetPromptSetId
        ?? latestPlan.get(slot.planId)?.promptSetId ?? null });
      if (!selectionBlocked) inScopeDuePlanSlots.push({ slot, relatedLinks: related });
    }
  }
  for (const row of rows) {
    if (row.channelId) watchedChannels.push(row.channelId);
  }
  for (const slot of activeDueSlots) {
    watchedChannels.push(slot.channelId);
  }

  const planPromptSetIds = inScopeDuePlanSlots.flatMap(({ slot, relatedLinks }) => {
    const ids: string[] = [];
    const planPromptSetId = latestPlan.get(slot.planId)?.promptSetId;
    if (planPromptSetId) ids.push(planPromptSetId);
    for (const link of relatedLinks) {
      if (link.sheetPromptSetId) ids.push(link.sheetPromptSetId);
      if (link.runPromptSetId) ids.push(link.runPromptSetId);
    }
    return ids;
  });
  const sources = await readAnswerClusterSources(db, scope.brandId, [
    ...trendRows.map((row) => row.promptSetId),
    ...Array.from(refs.values(), (ref) => ref.promptSetId),
    ...activeDueSlots.map((slot) => slot.promptSetId),
    ...planPromptSetIds,
    ...trendPlans.map(plan => plan.setId),
  ]);
  const typeByQuestionId = new Map<string, QuestionType>();
  type ListFacts = Pick<OverviewPayload["answers"][number], "networkTrigger" | "eligibility" | "analysisRuleVersion">;
  const samples: (OverviewSample & ListFacts)[] = [];
  const coverageAnswers: CoverageAnswer[] = [];
  const captured: Array<{ capturedAt: string; evidenceState: string }> = [];
  const primaryRows: Array<{ row: ScopedRow; questionKey: string; type: QuestionType }> = [];
  const nonEligiblePrimaryByQuestion = new Map<string, { hasCompleteOrContested: boolean; hasDraftOrIncomplete: boolean }>();
  const allObservationsByQuestion = new Set<string>();
  const ingestedSlotIds = new Set<string>();

  const trendEvents: TrendEvent[] = [];
  const byPlan = new Map<string, TrendEvent>();
  for (const row of trendRows) {
    if (row.observation.slotId) ingestedSlotIds.add(row.observation.slotId);
    if (row.naturalQuestion === 0) continue;
    let type: QuestionType = "unknown";
    if (row.questionId && row.observation.slotId) {
      const cachedType = typeByQuestionId.get(row.questionId);
      if (cachedType) {
        type = cachedType;
      } else {
        const ref = refs.get(row.observation.slotId);
        const found = ref
          ? sources.linked.get(ref.promptSetId)?.questions.find((item) => item.id === row.questionId)?.type
          : row.promptSetId
            ? sources.linked.get(row.promptSetId)?.questions.find((item) => item.id === row.questionId)?.type
            : undefined;
        if (found) {
          type = found;
          typeByQuestionId.set(row.questionId, type);
        }
      }
    }

    if (type === "exploration") continue;
    if (type === "unknown") type = "discovery";
    const questionKey = questionKeyOf(row.questionId, row.observation.questionText);
    allObservationsByQuestion.add(questionKey);
    if (primaryTypes.has(type)) {
      primaryRows.push({ row, questionKey, type });
    }

    const link = row.runId && row.channelId ? linksByRunChannel.get(`${row.runId}:${row.channelId}`) : undefined;
    const frozenOfficial = scope.sourceMode === "model_api" && row.channelVersion !== null;
    const consumer = row.observation.sourceMode === "consumer_ui";
    const ownedPageCited = ownedPageJudgement(
      row.observation.citationSetState,
      ownership.get(row.observation.id) ?? [],
    );
    if (!selectionBlocked) captured.push({ capturedAt: row.observation.capturedAt, evidenceState: row.observation.evidenceState });
    const coverageAnswer: CoverageAnswer = {
      planSlotId: link?.planSlotId ?? null,
      evidenceState: row.observation.evidenceState,
      citationSetState: row.observation.citationSetState,
      requestedNetworkMode: row.observation.requestedNetworkMode,
      newSession: row.observation.newSession,
      searchRequired: (consumer || frozenOfficial || Boolean(link)) && row.searchRequired,
      newSessionRequired: (consumer || frozenOfficial || Boolean(link)) && row.newSessionRequired,
      frozenOfficial,
      consumerSearch: consumer && Boolean(row.observation.consumerSearchEvidence),
      searchPolicy: row.runSearchPolicy,
      protocolSearchPolicy: row.protocolSearchPolicy,
      hasProtocol: row.protocol !== null,
      ...(consumer ? consumerSearchFacts(row.observation.requestedNetworkMode, row.observation.consumerSearchEvidence) : {
        networkTrigger: row.observation.networkTrigger,
      }),
      ...(frozenOfficial ? {
        nativeSearch: row.channelNativeSearch,
        channelModelVersion: row.channelModelVersion,
        officialReceipt: row.officialReceipt,
      } : {}),
    };
    if (!selectionBlocked) coverageAnswers.push(coverageAnswer);
    const conflictReasons = new Set<OverviewIneligibleReason>([
      "off_triggered_conflict",
      "search_evidence_conflict",
      "unknown_mode_disallowed",
      "policy_mismatch",
      "tool_unsupported",
      "tool_ignored",
      "tool_execution_failed",
      "cache_substituted",
    ]);
    const quality = answerProtocolQuality(coverageAnswer);
    const protocolQualified = frozenOfficial || (consumer && (coverageAnswer.searchRequired || coverageAnswer.newSessionRequired))
      ? quality.qualified
      : (quality.ineligibleReasons.some((reason) => conflictReasons.has(reason)) ? false : undefined);
    const isCompleteOrContested = row.observation.evidenceState === "complete" || row.observation.evidenceState === "contested";
    if (primaryTypes.has(type)) {
      const tracker = nonEligiblePrimaryByQuestion.get(questionKey) ?? { hasCompleteOrContested: false, hasDraftOrIncomplete: false };
      if (isCompleteOrContested && protocolQualified === false) tracker.hasCompleteOrContested = true;
      else if (!isCompleteOrContested) tracker.hasDraftOrIncomplete = true;
      nonEligiblePrimaryByQuestion.set(questionKey, tracker);
    }
    const sample: OverviewSample & ListFacts = {
      networkTrigger: quality.effectiveTrigger,
      eligibility: quality.qualified ? "included" : "excluded",
      analysisRuleVersion: row.analysisRuleVersion,
      observationId: row.observation.id,
      questionKey,
      questionText: row.observation.questionText,
      questionType: type,
      sourceMode: row.observation.sourceMode,
      region: row.observation.targetRegion,
      requestedNetworkMode: row.observation.requestedNetworkMode,
      capturedAt: row.observation.capturedAt,
      evidenceState: row.observation.evidenceState,
      protocolQualified,
      citationSetState: row.observation.citationSetState,
      mentioned: row.mentioned ?? "unknown",
      recommended: row.recommended ?? "unknown",
      officialSiteCited: row.officialSiteCited ?? "unknown",
      ownedPageCited,
      hasOfficialWebsite,
    };
    if (!selectionBlocked) samples.push(sample);
    const event = {
      sample, answer: coverageAnswer,
      channel: scope.sourceMode === "model_api" ? officialChannelKey(row.channelId, row.channelVersion) : null,
      condition: scope.sourceMode === "model_api" ? rowCondition(row) : null,
      setId: row.promptSetId, version: row.promptSetVersion, entity: row.observation.entityVersion,
    };
    trendEvents.push(event);
    if (link) byPlan.set(link.planSlotId, event);
  }

  for (const { slot, link, setId } of trendPlans) {
    const matched = byPlan.get(slot.id);
    const set = setId ? sources.linked.get(setId) : undefined;
    trendEvents.push({
      slot, setId: matched?.setId ?? setId, version: matched?.version ?? link?.runPromptSetVersion ?? link?.sheetPromptSetVersion ?? set?.version ?? null,
      channel: matched?.channel ?? (link?.channelVersion ? officialChannelKey(link.channelId, link.channelVersion) : null),
      condition: matched?.condition ?? (link?.runId ? linkCondition(link) : null),
      entity: matched?.entity ?? null,
    });
  }

  const coverage = summarizeCoverage({
    slots: coverageSlots,
    answers: coverageAnswers,
    scope: {
      sourceMode: scope.sourceMode,
      region: scope.region,
      requestedNetworkMode: scope.requestedNetworkMode,
      from: scope.from,
      to: scope.to,
    },
    now: capturedNow,
  });
  if (channelSelectionRequired) coverage.reason = "channel-selection-required";
  else if (conditionSelectionRequired) coverage.reason = "condition-selection-required";
  const watchedVersion = scope.channel ?? (channelKeys.size === 1 ? [...channelKeys][0] : undefined);
  const collection = {
    lastCapturedAt: latestCompleteCapture(captured),
    capabilityExpired: capabilityIsExpired(
      watchedVersion
        ? [capabilities.get(watchedVersion)?.expiresAt ?? null]
        : [...new Set(watchedChannels)].map((channelId) => capabilities.get(channelId)?.expiresAt ?? null),
      capturedNow,
    ),
  };

  const naturalDueSlots = activeDueSlots.filter((slot) => slot.naturalQuestion === 1);
  let fixedRoster: FixedQuestionDefinition[] | null = null;
  let fixedQuestionCoverage: OverviewPayload["fixedQuestionCoverage"];
  const clustersByQuestion = new Map<string, AnswerCluster | null>();

  if (selectionBlocked) {
    fixedQuestionCoverage = {
      status: "empty",
      reason: channelSelectionRequired
        ? "channel-selection-required"
        : conditionSelectionRequired
          ? "condition-selection-required"
          : "condition-not-found",
      promptSetId: null,
      promptSetVersion: null,
      fixedCount: null,
      questions: [],
    };
  } else if (primaryRows.length === 0 && naturalDueSlots.length === 0 && inScopeDuePlanSlots.length === 0) {
    fixedQuestionCoverage = {
      status: "empty",
      reason: "no-scope-records",
      promptSetId: null,
      promptSetVersion: null,
      fixedCount: null,
      questions: [],
    };
  } else if (primaryRows.some(({ row }) => !row.promptSetId || !row.questionId)) {
    fixedQuestionCoverage = {
      status: "unknown",
      reason: "unlinked-legacy-records",
      promptSetId: null,
      promptSetVersion: null,
      fixedCount: null,
      questions: [],
    };
  } else {
    const candidateSetIds = new Set<string>();
    const expectedVersions = new Map<string, number>();
    let anyPlanHasPromptSet = false;
    const manualSheetQuestionIds = new Set<string>();

    const recordSetRef = (setId: string, version: number | null) => {
      candidateSetIds.add(setId);
      if (version !== null && !expectedVersions.has(setId)) expectedVersions.set(setId, version);
    };

    for (const { row } of primaryRows) {
      if (row.promptSetId) recordSetRef(row.promptSetId, row.promptSetVersion);
    }
    for (const slot of naturalDueSlots) {
      recordSetRef(slot.promptSetId, slot.promptSetVersion);
    }
    for (const { slot, relatedLinks } of inScopeDuePlanSlots) {
      const planPromptSetId = latestPlan.get(slot.planId)?.promptSetId ?? null;
      if (planPromptSetId) {
        anyPlanHasPromptSet = true;
        recordSetRef(planPromptSetId, null);
      }
      for (const link of relatedLinks) {
        if (link.runPromptSetId) recordSetRef(link.runPromptSetId, link.runPromptSetVersion);
        if (link.sheetPromptSetId) {
          recordSetRef(link.sheetPromptSetId, link.sheetPromptSetVersion);
          for (const qId of parsePromptIdsJson(link.promptIdsJson)) {
            manualSheetQuestionIds.add(qId);
          }
        }
      }
    }

    if (candidateSetIds.size > 1) {
      fixedQuestionCoverage = {
        status: "unknown",
        reason: "multiple-prompt-sets",
        promptSetId: null,
        promptSetVersion: null,
        fixedCount: null,
        questions: [],
      };
    } else {
      const onlySetId = candidateSetIds.size === 1 ? [...candidateSetIds][0] : null;
      const frozenSet = onlySetId ? sources.linked.get(onlySetId) : undefined;
      const expectedVersion = onlySetId ? expectedVersions.get(onlySetId) : undefined;
      const frozenQuestionIds = frozenSet ? new Set(frozenSet.questions.map((item) => item.id)) : null;
      const primaryRefMissing = frozenQuestionIds
        ? primaryRows.some(({ row }) => row.questionId !== null && !frozenQuestionIds.has(row.questionId))
        : true;
      if (!onlySetId || !frozenSet || (expectedVersion !== undefined && frozenSet.version !== expectedVersion) || primaryRefMissing) {
        fixedQuestionCoverage = {
          status: "unknown",
          reason: "frozen-set-unavailable",
          promptSetId: null,
          promptSetVersion: null,
          fixedCount: null,
          questions: [],
        };
      } else {
        const slotsByQuestion = new Map<string, ScopedMonitoringSlot[]>();
        for (const slot of activeDueSlots) {
          const list = slotsByQuestion.get(slot.questionId) ?? [];
          list.push(slot);
          slotsByQuestion.set(slot.questionId, list);
        }
        const naturalSlotQuestionIds = new Set(naturalDueSlots.map((slot) => slot.questionId));
        const primaryRowQuestionIds = new Set(primaryRows.map(({ row }) => row.questionId).filter((id): id is string => Boolean(id)));
        const pureManualSheet = primaryRows.length === 0
          && naturalDueSlots.length === 0
          && !anyPlanHasPromptSet
          && manualSheetQuestionIds.size > 0;
        const clusterMap = new Map(frozenSet.clusters.map((cluster) => [cluster.id, cluster]));
        const resolvedRoster: FixedQuestionDefinition[] = [];
        for (const question of frozenSet.questions) {
          if (question.status !== "confirmed" || !primaryTypes.has(question.type)) continue;
          const allSlotsForQ = slotsByQuestion.get(question.id) ?? [];
          if (allSlotsForQ.length > 0 && allSlotsForQ.every((slot) => slot.naturalQuestion === 0)) continue;
          const included = question.primary
            || naturalSlotQuestionIds.has(question.id)
            || primaryRowQuestionIds.has(question.id);
          if (!included) continue;
          if (pureManualSheet && !manualSheetQuestionIds.has(question.id)) continue;
          const cluster = clusterMap.get(question.clusterId) ?? null;
          clustersByQuestion.set(question.id, cluster);
          resolvedRoster.push({
            questionKey: question.id,
            questionText: question.text,
            cluster,
          });
        }
        fixedRoster = resolvedRoster;
        fixedQuestionCoverage = {
          status: "known",
          reason: null,
          promptSetId: frozenSet.id,
          promptSetVersion: frozenSet.version,
          fixedCount: resolvedRoster.length,
          questions: [],
        };
      }
    }
  }

  const metrics = aggregateOverviewMetrics(samples, hasOfficialWebsite, fixedRoster);

  if (fixedRoster !== null && fixedQuestionCoverage.status === "known" && fixedQuestionCoverage.promptSetId && fixedQuestionCoverage.promptSetVersion !== null) {
    const eligiblePrimaryByQuestion = new Map<string, OverviewSample[]>();
    for (const sample of samples) {
      const ok = sample.protocolQualified !== false
        && (sample.evidenceState === "complete" || sample.evidenceState === "contested");
      if (!ok || !primaryTypes.has(sample.questionType === "unknown" ? "discovery" : sample.questionType)) continue;
      const list = eligiblePrimaryByQuestion.get(sample.questionKey) ?? [];
      list.push(sample);
      eligiblePrimaryByQuestion.set(sample.questionKey, list);
    }
    const naturalSlotsByQuestion = new Map<string, ScopedMonitoringSlot[]>();
    for (const slot of naturalDueSlots) {
      const list = naturalSlotsByQuestion.get(slot.questionId) ?? [];
      list.push(slot);
      naturalSlotsByQuestion.set(slot.questionId, list);
    }
    const metricCellIndex = new Map<MetricKind, Map<string, number>>();
    for (const kind of ["mentioned", "recommended", "officialSiteCited", "ownedPageCited"] as const) {
      const index = new Map<string, number>();
      for (const row of metrics.metrics[kind].perQuestion) {
        index.set(row.questionKey, row.denominator);
      }
      metricCellIndex.set(kind, index);
    }
    const fallbackPlanWindow = inScopeDuePlanSlots.length > 0
      ? {
        planId: inScopeDuePlanSlots[0].slot.planId,
        windowId: inScopeDuePlanSlots[0].relatedLinks[0]?.windowId ?? inScopeDuePlanSlots[0].slot.at.slice(0, 10),
      }
      : null;

    fixedQuestionCoverage.questions = [...fixedRoster]
      .sort((a, b) => a.questionKey.localeCompare(b.questionKey))
      .map((question) => {
        const qSlots = naturalSlotsByQuestion.get(question.questionKey) ?? [];
        const uniqueSlotIds = new Set(qSlots.map((slot) => slot.slotId));
        const qEligibleSamples = eligiblePrimaryByQuestion.get(question.questionKey) ?? [];
        const eligibleSamples = qEligibleSamples.length;
        const nonEligible = nonEligiblePrimaryByQuestion.get(question.questionKey);
        const hasPendingIngest = qSlots.some((slot) => slot.slotStatus === "succeeded" && !ingestedSlotIds.has(slot.slotId));
        const hasFailedSlot = qSlots.some((slot) =>
          slot.slotStatus === "failed" || slot.slotStatus === "reconciliation_required" || slot.slotStatus === "cancelled");
        const hasPendingSlot = qSlots.some((slot) =>
          slot.slotStatus === "queued" || slot.slotStatus === "running" || slot.slotStatus === "paused");

        let missingReason: QuestionMissingReason | null = null;
        if (eligibleSamples === 0) {
          if (nonEligible?.hasCompleteOrContested) missingReason = "protocol_ineligible";
          else if (nonEligible?.hasDraftOrIncomplete) missingReason = "draft_or_incomplete";
          else if (hasPendingIngest) missingReason = "pending_ingest";
          else if (hasFailedSlot) missingReason = "slot_failed";
          else if (hasPendingSlot) missingReason = "slot_pending";
          else missingReason = "plan_pending";
        }

        const chosenSlot = [...qSlots].sort((left, right) =>
          slotLinkPriority(left, ingestedSlotIds) - slotLinkPriority(right, ingestedSlotIds)
          || right.runCreatedAt.localeCompare(left.runCreatedAt)
          || left.slotId.localeCompare(right.slotId))[0] ?? null;
        const chosenLink = chosenSlot
          ? linksByRunChannel.get(`${chosenSlot.runId}:${chosenSlot.channelId}`)
          : undefined;
        const manualFallback = inScopeDuePlanSlots.flatMap(({ relatedLinks }) =>
          relatedLinks.filter((link) => link.kind === "manual" && parsePromptIdsJson(link.promptIdsJson).includes(question.questionKey)))[0];
        const sourcePlanId = chosenLink?.planId ?? manualFallback?.planId ?? (qSlots.length === 0 ? fallbackPlanWindow?.planId ?? null : null);
        const sourceWindowId = chosenLink?.windowId ?? manualFallback?.windowId ?? (qSlots.length === 0 ? fallbackPlanWindow?.windowId ?? null : null);

        return {
          questionKey: question.questionKey,
          questionText: question.questionText,
          promptSetId: fixedQuestionCoverage.promptSetId!,
          promptSetVersion: fixedQuestionCoverage.promptSetVersion!,
          clusterId: question.cluster?.id ?? null,
          plannedSlots: uniqueSlotIds.size,
          eligibleSamples,
          missingReason,
          metricReasons: {
            mentioned: resolveMetricReason("mentioned", metricCellIndex.get("mentioned")?.get(question.questionKey) ?? 0, hasOfficialWebsite, eligibleSamples, missingReason, qEligibleSamples),
            recommended: resolveMetricReason("recommended", metricCellIndex.get("recommended")?.get(question.questionKey) ?? 0, hasOfficialWebsite, eligibleSamples, missingReason, qEligibleSamples),
            officialSiteCited: resolveMetricReason("officialSiteCited", metricCellIndex.get("officialSiteCited")?.get(question.questionKey) ?? 0, hasOfficialWebsite, eligibleSamples, missingReason, qEligibleSamples),
            ownedPageCited: resolveMetricReason("ownedPageCited", metricCellIndex.get("ownedPageCited")?.get(question.questionKey) ?? 0, hasOfficialWebsite, eligibleSamples, missingReason, qEligibleSamples),
          },
          sourceRunId: chosenSlot?.runId ?? null,
          sourceSlotId: chosenSlot?.slotId ?? null,
          sourcePlanId,
          sourceWindowId,
          hasScopedObservations: allObservationsByQuestion.has(question.questionKey),
        };
      });
  }
  const primaryIds = new Set(metrics.sampleIds);
  const clusters = new Map<string, AnswerCluster | null>();
  const frozenQuestions = new Map<string, OverviewPayload["answers"][number]["frozenQuestion"]>();
  const recommendationSlots: RecommendationSlot[] = [];
  for (const row of rows) {
    const { promptSetId, questionId } = row;
    const { observation, protocol } = row;
    const source = promptSetId ? sources.linked.get(promptSetId) : undefined;
    const question = source?.questions.find((item) => item.id === questionId);
    if (promptSetId && questionId && source && question) {
      frozenQuestions.set(observation.id, { promptSetId, questionId, version: source.version });
    }
    if (!primaryIds.has(observation.id)) continue;
    clusters.set(observation.id, clusterForAnswer({
      questionText: observation.questionText,
      questionId: row.promptSetId ? row.questionId : null,
      promptSetId: row.promptSetId,
    }, sources.linked, sources.latest));
    if (scope.sourceMode !== "model_api" || !row.adoptedProtocolSlotId || !row.channelId || !row.channelVersion
      || !protocol || !promptSetId || !row.promptSetVersion || !questionId
      || source?.version !== row.promptSetVersion || question?.text !== observation.questionText
      || protocol.targetRegion !== observation.targetRegion) continue;

    const currentJudgment = row.analysisEntityVersion === observation.entityVersion && row.analysisStatus !== "pending";
    recommendationSlots.push({
      slotId: row.adoptedProtocolSlotId,
      observationId: observation.id,
      questionKey: questionId,
      conditions: {
        promptSetId,
        promptSetVersion: row.promptSetVersion,
        channel: officialChannelKey(row.channelId, row.channelVersion),
        protocolId: protocol.id,
        protocolVersion: protocol.version,
        timezone: protocol.timezone,
        targetRegion: observation.targetRegion,
        observedRegion: observation.observedRegion,
        language: observation.language,
        requestedNetworkMode: observation.requestedNetworkMode,
        networkTrigger: observation.networkTrigger,
        newSession: observation.newSession,
        productMode: observation.productMode,
        entityVersion: observation.entityVersion,
        analysisRuleVersion: (currentJudgment ? row.analysisRuleVersion : null) ?? analysisRuleVersion,
      },
      recommended: (currentJudgment ? row.recommended : null) ?? "unknown",
    });
  }
  const answers = samples
    .filter((item) => item.evidenceState === "complete" || item.evidenceState === "contested")
    .map((item) => ({
      observationId: item.observationId,
      questionKey: item.questionKey,
      questionText: item.questionText,
      networkTrigger: item.networkTrigger,
      eligibility: item.eligibility,
      analysisRuleVersion: item.analysisRuleVersion,
      frozenQuestion: frozenQuestions.get(item.observationId) ?? null,
      sourceMode: item.sourceMode,
      region: item.region,
      requestedNetworkMode: item.requestedNetworkMode,
      capturedAt: item.capturedAt,
      mentioned: item.mentioned,
      recommended: item.recommended,
      officialSiteCited: item.officialSiteCited,
    }));

  const answerHref = overviewScopePath("/dashboard/monitoring/answers", scope);
  const tasksHref = `/dashboard/optimization?brandId=${scope.brandId}`;
  const nextActions: Array<{ id: string; kind: "start_monitoring" | "view_answers" | "view_tasks"; href: string }> = [];
  if (metrics.viewStatus === "empty" && !selectionBlocked && answers.length === 0) {
    nextActions.push({
      id: "start",
      kind: "start_monitoring",
      href: `/dashboard/monitoring/new?brandId=${encodeURIComponent(scope.brandId)}`,
    });
  }
  nextActions.push({ id: "answers", kind: "view_answers", href: answerHref });

  const prioritized = await listPrioritizedTasks(db, ownerId, scope.brandId, 1_000);
  const openTasks = "error" in prioritized ? [] : prioritized.tasks;
  const toLink = (task: (typeof openTasks)[number]) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    priorityBucket: task.priorityBucket,
    href: `/dashboard/optimization/${task.id}`,
  });
  const suggestions = openTasks.slice(0, 3).map(toLink);
  const activeTasks = openTasks
    .filter((task) => task.status === "doing" || task.status === "blocked")
    .map(toLink);
  if (suggestions.length > 0 || activeTasks.length > 0) {
    nextActions.push({ id: "tasks", kind: "view_tasks", href: tasksHref });
  }

  const searchEligibility = summarizeOverviewSearchEligibility(coverageAnswers);
  // Multi-condition overviews have no combined roster. Restore the same natural
  // questions a single-condition read would include, even without a primary flag.
  const naturalByScope = new Map<string, Set<string>>();
  for (const slot of dueInWindowSlots) {
    if (slot.naturalQuestion !== 1) continue;
    const key = JSON.stringify([slot.promptSetId, officialChannelKey(slot.channelId, slot.channelVersion), slotCondition(slot).value]);
    const ids = naturalByScope.get(key) ?? new Set<string>();
    ids.add(slot.questionId);
    naturalByScope.set(key, ids);
  }
  const trend = aggregateTrend(trendEvents, timezone, scope, capturedNow, hasOfficialWebsite, ({ setId, version, channel, condition }, observations) => {
    if (!setId) return null;
    if (setId === fixedQuestionCoverage.promptSetId && version === fixedQuestionCoverage.promptSetVersion) return fixedRoster;
    const set = sources.linked.get(setId);
    if (!set || set.version !== version) return null;
    const natural = naturalByScope.get(JSON.stringify([setId, channel, condition?.value]));
    const observed = new Set(observations.filter(s => s.questionType !== "unknown" && primaryTypes.has(s.questionType)).map(s => s.questionKey));
    if ([...observed].some(id => !set.questions.some(q => q.id === id))) return null;
    return set.questions.filter(q => q.status === "confirmed" && primaryTypes.has(q.type)
      && (q.primary || natural?.has(q.id) || observed.has(q.id)))
      .map(q => ({ questionKey: q.id, questionText: q.text }));
  });
  const payload = overviewPayloadSchema.parse({
    trend,
    scope: {
      brandId: scope.brandId,
      brandName,
      sourceMode: scope.sourceMode,
      channel: scope.channel ?? null,
      ...(scope.channelId ? { channelId: scope.channelId } : {}),
      condition: scope.condition ?? null,
      region: scope.region ?? null,
      requestedNetworkMode: scope.requestedNetworkMode ?? null,
      from: scope.from ?? null,
      to: scope.to ?? null,
      hasOfficialWebsite,
    },
    ...metrics,
    channelSelectionRequired,
    channelOptions: [...channelKeys].sort().map((value) => ({
      value,
      displayName: capabilities.get(value)?.displayName ?? null,
    })),
    conditionSelectionRequired,
    conditionNotFound,
    conditionOptions,
    activeCondition,
    questionClusters: summarizeQuestionClusters(metrics.metrics, clusters, clustersByQuestion),
    recommendationRepeats: summarizeRecommendationRepeats(recommendationSlots),
    coverage,
    searchEligibility,
    fixedQuestionCoverage,
    collection,
    answers,
    suggestions,
    activeTasks,
    nextActions: nextActions.slice(0, 3),
    demo: false,
  });
  await storeOverviewCache(cache, identity, ownerId, scope.brandId, payload);
  return payload;
}
