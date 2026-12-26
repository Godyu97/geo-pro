import type { z } from "zod";
import type { SearchPolicy } from "../../lib/ai/native-search.ts";
import type { OfficialNetworkTrigger } from "../../lib/ai/official-sampling.ts";
import { primaryTypes, questionType } from "../prompts/contracts.ts";
import type { AnswerCluster } from "./answer-list.ts";
import type { TriState } from "./contracts.ts";
import {
  addReasonCount,
  emptySearchDistribution,
  evaluateSearchEligibility,
  normalizeNetworkTrigger,
  recordSearchTrigger,
  type SearchDistribution,
  type SearchIneligibleReason,
  type SearchReceiptAnomaly,
} from "./search-eligibility.ts";

export type MetricKind = "mentioned" | "recommended" | "officialSiteCited" | "ownedPageCited";
export type QuestionType = z.infer<typeof questionType> | "unknown";
export type PlanSlotStatus = "scheduled" | "completed" | "failed" | "paused";
type NetworkMode = "on" | "off" | "unknown";
type NetworkTrigger = "triggered" | "not_triggered" | "unknown";

export type OverviewSample = {
  observationId: string;
  questionKey: string;
  questionText: string;
  questionType: QuestionType;
  sourceMode: "model_api" | "consumer_ui";
  region: string;
  requestedNetworkMode: NetworkMode;
  capturedAt: string;
  evidenceState: "draft_evidence" | "complete" | "incomplete" | "contested";
  protocolQualified?: boolean;
  citationSetState: "complete" | "partial" | "unsupported" | "missing";
  mentioned: TriState;
  recommended: TriState;
  officialSiteCited: TriState;
  ownedPageCited: TriState;
  hasOfficialWebsite: boolean;
};

export type QuestionMissingReason =
  | "slot_failed"
  | "pending_ingest"
  | "slot_pending"
  | "plan_pending"
  | "draft_or_incomplete"
  | "protocol_ineligible"
  | "citation_incomplete"
  | "ownership_unknown"
  | "analysis_unknown"
  | "official_website_not_applicable";

export type FixedQuestionDefinition = {
  questionKey: string;
  questionText: string;
  cluster?: AnswerCluster | null;
};

export type RateBreakdown = {
  status: "ready" | "na";
  reason: string | null;
  equalWeight: number | null;
  pooled: { numerator: number; denominator: number; rate: number | null };
  coveredQuestions: number;
  fixedQuestions: number | null;
  unknownRatio: number | null;
  judgedCount: number;
  consideredCount: number;
  citationComplete: number | null;
  citationJudged: number | null;
  perQuestion: Array<{
    questionKey: string;
    questionText: string;
    numerator: number;
    denominator: number;
    rate: number | null;
    unknown: number;
    sampleIds: string[];
  }>;
};

export type OverviewMetrics = {
  viewStatus: "empty" | "partial" | "ready" | "insufficient";
  eligibleCount: number;
  sampleCount: number;
  smallSample: boolean;
  metrics: Record<MetricKind, RateBreakdown>;
  sampleIds: string[];
};

export const overviewMetricKinds = ["mentioned", "recommended", "officialSiteCited", "ownedPageCited"] as const;
export const clusterMetricKinds = ["mentioned", "recommended", "officialSiteCited"] as const;

type ClusterRate = Pick<RateBreakdown, "equalWeight" | "coveredQuestions">;
type ClusterMetricKind = (typeof clusterMetricKinds)[number];

export type QuestionClusterSummary = {
  cluster: AnswerCluster | null;
  questionKeys: string[];
  metrics: Record<ClusterMetricKind, ClusterRate>;
};

export type QuestionMetricCell = {
  numerator: number;
  denominator: number;
  rate: number | null;
  unknown: number;
};

export type QuestionMetricRow = {
  questionKey: string;
  questionText: string;
  cells: Record<MetricKind, QuestionMetricCell>;
};

type RecommendationConditions = {
  promptSetId: string;
  promptSetVersion: number;
  channel: string;
  protocolId: string;
  protocolVersion: number;
  timezone: string;
  targetRegion: string;
  observedRegion: string;
  language: string;
  requestedNetworkMode: NetworkMode;
  networkTrigger: NetworkTrigger;
  newSession: TriState;
  productMode: TriState;
  entityVersion: number;
  analysisRuleVersion: string;
};

export type RecommendationSlot = {
  slotId: string;
  observationId: string;
  questionKey: string;
  conditions: RecommendationConditions;
  recommended: TriState;
};

type RecommendationRepeat = {
  questionKey: string;
  conditions: RecommendationConditions;
  counts: Record<TriState, number>;
  samples: Pick<RecommendationSlot, "observationId" | "recommended">[];
};

/** The caller supplies eligible adopted official slots for a single brand and observation window. */
export function summarizeRecommendationRepeats(slots: readonly RecommendationSlot[]) {
  const seen = new Set<string>();
  const groups = new Map<string, RecommendationRepeat>();
  for (const { slotId, observationId, questionKey, conditions, recommended } of slots) {
    if (seen.has(slotId)) continue;
    seen.add(slotId);
    const key = JSON.stringify([questionKey, conditions]);
    let group = groups.get(key);
    if (!group) {
      group = { questionKey, conditions, counts: { true: 0, false: 0, unknown: 0 }, samples: [] };
      groups.set(key, group);
    }
    group.counts[recommended] += 1;
    group.samples.push({ observationId, recommended });
  }
  return Array.from(groups.values(), (group) => {
    const judged = group.counts.true + group.counts.false;
    const status = group.counts.true && group.counts.false
      ? "disagreement"
      : judged < 2 ? "insufficient" : "noDisagreement";
    return { ...group, judged, status } as const;
  });
}

const PRIMARY = primaryTypes;
const OWNED = new Set(["owned_domain", "owned_account"]);

function labelOf(sample: OverviewSample, kind: MetricKind): TriState {
  return sample[kind];
}

/** Owned-page judgement uses stored citation ownership only. Unknown ownership stays unknown. */
export function ownedPageJudgement(
  citationSetState: OverviewSample["citationSetState"],
  ownerships: readonly string[],
): TriState {
  if (citationSetState !== "complete") return "unknown";
  if (ownerships.some((item) => OWNED.has(item))) return "true";
  if (ownerships.some((item) => item === "unknown")) return "unknown";
  return "false";
}

function isEligible(sample: OverviewSample) {
  return sample.protocolQualified !== false
    && (sample.evidenceState === "complete" || sample.evidenceState === "contested");
}

function isPrimaryQuestion(sample: OverviewSample) {
  if (sample.questionType === "unknown") return true;
  return (PRIMARY as Set<string>).has(sample.questionType);
}

function rate(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return numerator / denominator;
}

function blankRate(
  reason: string,
  fixedQuestions: number | null,
  consideredCount: number,
  citationComplete: number | null,
  perQuestion: RateBreakdown["perQuestion"] = [],
): RateBreakdown {
  return {
    status: "na",
    reason,
    equalWeight: null,
    pooled: { numerator: 0, denominator: 0, rate: null },
    coveredQuestions: 0,
    fixedQuestions,
    unknownRatio: null,
    judgedCount: 0,
    consideredCount,
    citationComplete,
    citationJudged: citationComplete == null ? null : 0,
    perQuestion,
  };
}

function buildMetric(
  samples: OverviewSample[],
  kind: MetricKind,
  hasOfficialWebsite: boolean,
  fixedRoster: readonly FixedQuestionDefinition[] | null = null,
): RateBreakdown {
  const cites = kind === "officialSiteCited" || kind === "ownedPageCited";
  const population = kind === "officialSiteCited"
    ? samples.filter((item) => item.hasOfficialWebsite)
    : samples;
  const consideredCount = population.length;
  const citationComplete = population.filter((item) => item.citationSetState === "complete").length;
  const citationFields = cites ? citationComplete : null;
  const fixedCount = fixedRoster ? fixedRoster.length : null;

  if (kind === "officialSiteCited" && !hasOfficialWebsite) {
    const emptyRows: RateBreakdown["perQuestion"] = fixedRoster
      ? [...fixedRoster]
        .sort((a, b) => a.questionKey.localeCompare(b.questionKey))
        .map((question) => ({
          questionKey: question.questionKey,
          questionText: question.questionText,
          numerator: 0,
          denominator: 0,
          rate: null,
          unknown: 0,
          sampleIds: [],
        }))
      : [];
    return blankRate("official-website-not-applicable", fixedCount, 0, 0, emptyRows);
  }

  const byQuestion = new Map<string, OverviewSample[]>();
  const questionTexts = new Map<string, string>();
  if (fixedRoster !== null) {
    for (const question of fixedRoster) {
      if (!byQuestion.has(question.questionKey)) {
        byQuestion.set(question.questionKey, []);
      }
      if (!questionTexts.has(question.questionKey)) {
        questionTexts.set(question.questionKey, question.questionText);
      }
    }
  }
  for (const sample of population) {
    if (cites && sample.citationSetState !== "complete") continue;
    const list = byQuestion.get(sample.questionKey) ?? [];
    list.push(sample);
    byQuestion.set(sample.questionKey, list);
    if (!questionTexts.has(sample.questionKey)) {
      questionTexts.set(sample.questionKey, sample.questionText);
    }
  }

  const perQuestion: RateBreakdown["perQuestion"] = [];
  let pooledNum = 0;
  let pooledDen = 0;
  let equalSum = 0;
  let equalCount = 0;
  let unknownSlots = 0;
  let judgedSlots = 0;

  for (const [questionKey, group] of byQuestion) {
    let numerator = 0;
    let denominator = 0;
    let unknown = 0;
    const sampleIds: string[] = [];
    for (const sample of group) {
      sampleIds.push(sample.observationId);
      const value = labelOf(sample, kind);
      if (value === "unknown") {
        unknown += 1;
        unknownSlots += 1;
        continue;
      }
      judgedSlots += 1;
      denominator += 1;
      if (value === "true") numerator += 1;
    }
    const questionRate = rate(numerator, denominator);
    if (denominator > 0) {
      equalSum += questionRate ?? 0;
      equalCount += 1;
      pooledNum += numerator;
      pooledDen += denominator;
    }
    perQuestion.push({
      questionKey,
      questionText: questionTexts.get(questionKey) ?? group[0]?.questionText ?? questionKey,
      numerator,
      denominator,
      rate: questionRate,
      unknown,
      sampleIds,
    });
  }

  perQuestion.sort((a, b) => a.questionKey.localeCompare(b.questionKey));

  const unknownRatio = judgedSlots + unknownSlots > 0 ? unknownSlots / (judgedSlots + unknownSlots) : null;
  const shared = {
    judgedCount: judgedSlots,
    consideredCount,
    citationComplete: citationFields,
    citationJudged: cites ? judgedSlots : null,
    perQuestion,
  };

  if (equalCount === 0) {
    let reason = "no-judgable-samples";
    if (consideredCount === 0) reason = "no-eligible-samples";
    else if (cites && citationComplete === 0) reason = "no-complete-citations";
    else if (kind === "ownedPageCited") reason = "no-judgable-owned-citations";
    return {
      status: "na",
      reason,
      equalWeight: null,
      pooled: { numerator: 0, denominator: 0, rate: null },
      coveredQuestions: 0,
      fixedQuestions: fixedCount,
      unknownRatio,
      ...shared,
    };
  }

  return {
    status: "ready",
    reason: null,
    equalWeight: equalSum / equalCount,
    pooled: { numerator: pooledNum, denominator: pooledDen, rate: rate(pooledNum, pooledDen) },
    coveredQuestions: equalCount,
    fixedQuestions: fixedCount,
    unknownRatio,
    ...shared,
  };
}

export function aggregateOverviewMetrics(
  samples: OverviewSample[],
  hasOfficialWebsite = samples.some((sample) => sample.hasOfficialWebsite),
  fixedRoster: readonly FixedQuestionDefinition[] | null = null,
): OverviewMetrics {
  const eligible = samples.filter(isEligible);
  const primary = eligible.filter(isPrimaryQuestion);
  const metrics = {
    mentioned: buildMetric(primary, "mentioned", hasOfficialWebsite, fixedRoster),
    recommended: buildMetric(primary, "recommended", hasOfficialWebsite, fixedRoster),
    officialSiteCited: buildMetric(primary, "officialSiteCited", hasOfficialWebsite, fixedRoster),
    ownedPageCited: buildMetric(primary, "ownedPageCited", hasOfficialWebsite, fixedRoster),
  } satisfies Record<MetricKind, RateBreakdown>;

  const sampleIds = primary.map((item) => item.observationId);
  let viewStatus: OverviewMetrics["viewStatus"] = "empty";
  if (primary.length === 0) viewStatus = "empty";
  else if (Object.values(metrics).every((item) => item.status === "na")) viewStatus = "insufficient";
  else if (primary.length < 5) viewStatus = "partial";
  else viewStatus = "ready";

  return {
    viewStatus,
    eligibleCount: eligible.length,
    sampleCount: primary.length,
    smallSample: primary.length > 0 && primary.length < 5,
    metrics,
    sampleIds,
  };
}

export function summarizeQuestionClusters(
  metrics: OverviewMetrics["metrics"],
  clustersByObservation: ReadonlyMap<string, AnswerCluster | null>,
  clustersByQuestion?: ReadonlyMap<string, AnswerCluster | null>,
): QuestionClusterSummary[] {
  const groups = new Map<string | null, { cluster: AnswerCluster | null; questions: QuestionMetricRow[] }>();
  const questionClusters = new Map<string, AnswerCluster | null>();
  for (const question of metrics.mentioned.perQuestion) {
    if (question.sampleIds.length === 0) {
      questionClusters.set(question.questionKey, clustersByQuestion?.get(question.questionKey) ?? null);
      continue;
    }
    const cluster = clustersByObservation.get(question.sampleIds[0]) ?? null;
    // A single fixed question can span versions. Conflicting assignments leave it unassigned.
    const agrees = cluster && question.sampleIds.every((id) => clustersByObservation.get(id)?.id === cluster.id);
    questionClusters.set(question.questionKey, agrees ? cluster : null);
  }
  for (const question of questionMetricRows(metrics)) {
    const cluster = questionClusters.get(question.questionKey) ?? null;
    const key = cluster?.id ?? null;
    const group = groups.get(key);
    if (group) group.questions.push(question);
    else groups.set(key, { cluster, questions: [question] });
  }

  function summarize(questions: QuestionMetricRow[], kind: ClusterMetricKind): ClusterRate {
    let sum = 0;
    let coveredQuestions = 0;
    for (const question of questions) {
      const value = question.cells[kind].rate;
      if (value === null) continue;
      sum += value;
      coveredQuestions += 1;
    }
    return { equalWeight: rate(sum, coveredQuestions), coveredQuestions };
  }

  return [...groups.values()]
    .sort((left, right) => Number(!left.cluster) - Number(!right.cluster)
      || (left.cluster?.id ?? "").localeCompare(right.cluster?.id ?? ""))
    .map(({ cluster, questions }) => ({
      cluster,
      questionKeys: questions.map((question) => question.questionKey),
      metrics: {
        mentioned: summarize(questions, "mentioned"),
        recommended: summarize(questions, "recommended"),
        officialSiteCited: summarize(questions, "officialSiteCited"),
      },
    }));
}

const emptyQuestionCell = (): QuestionMetricCell => ({
  numerator: 0,
  denominator: 0,
  rate: null,
  unknown: 0,
});

/** Aligns one row per fixed question. A missing metric stays a zero-denominator cell. */
export function questionMetricRows(metrics: Record<MetricKind, RateBreakdown>): QuestionMetricRow[] {
  const indexes = new Map<MetricKind, Map<string, RateBreakdown["perQuestion"][number]>>();
  const questions = new Map<string, string>();
  for (const kind of overviewMetricKinds) {
    const index = new Map<string, RateBreakdown["perQuestion"][number]>();
    for (const row of metrics[kind].perQuestion) {
      index.set(row.questionKey, row);
      if (!questions.has(row.questionKey)) questions.set(row.questionKey, row.questionText);
    }
    indexes.set(kind, index);
  }
  return [...questions.keys()].sort((left, right) => left.localeCompare(right)).map((questionKey) => {
    const cells = {} as Record<MetricKind, QuestionMetricCell>;
    for (const kind of overviewMetricKinds) {
      const row = indexes.get(kind)?.get(questionKey);
      cells[kind] = row
        ? { numerator: row.numerator, denominator: row.denominator, rate: row.rate, unknown: row.unknown }
        : emptyQuestionCell();
    }
    return { questionKey, questionText: questions.get(questionKey) ?? questionKey, cells };
  });
}

export type CoveragePlanSlot = {
  id: string;
  at: string;
  status: PlanSlotStatus;
  sourceMode: "model_api" | "consumer_ui";
  regions: readonly string[];
  networks: readonly NetworkMode[];
};

export type OverviewIneligibleReason =
  | SearchIneligibleReason
  | "new_session_required"
  | "incomplete_citations";

export type CoverageAnswer = {
  planSlotId: string | null;
  evidenceState: OverviewSample["evidenceState"];
  citationSetState: OverviewSample["citationSetState"];
  requestedNetworkMode: NetworkMode;
  networkTrigger: NetworkTrigger;
  newSession: TriState;
  searchRequired: boolean;
  newSessionRequired: boolean;
  frozenOfficial?: boolean;
  consumerSearch?: boolean;
  searchPolicy?: SearchPolicy | null;
  protocolSearchPolicy?: SearchPolicy | null;
  hasProtocol?: boolean;
  nativeSearch?: string | null;
  channelModelVersion?: string | null;
  officialReceipt?: string | null;
  receiptAnomaly?: SearchReceiptAnomaly | null;
};

export type CoverageSummary = {
  status: "ready" | "na";
  reason: "no-frozen-plan-slots" | "no-due-slots" | "channel-selection-required" | "condition-selection-required" | null;
  planned: number;
  valid: number;
  eligible: number;
  failed: number;
  paused: number;
  pending: number;
  networkUnknown: number;
  validRate: number | null;
  eligibleRate: number | null;
  searchDistribution: SearchDistribution;
  ineligibleReasons: Partial<Record<OverviewIneligibleReason, number>>;
};

export type OverviewSearchEligibilitySummary = {
  valid: number;
  eligible: number;
  searchDistribution: SearchDistribution;
  ineligibleReasons: Partial<Record<OverviewIneligibleReason, number>>;
};

function emptyCoverage(reason: CoverageSummary["reason"]): CoverageSummary {
  return {
    status: "na",
    reason,
    planned: 0,
    valid: 0,
    eligible: 0,
    failed: 0,
    paused: 0,
    pending: 0,
    networkUnknown: 0,
    validRate: null,
    eligibleRate: null,
    searchDistribution: emptySearchDistribution(),
    ineligibleReasons: {},
  };
}

export function answerQuality(answer: CoverageAnswer) {
  const protocol = answerProtocolQuality(answer);
  const citationMissing = !answer.frozenOfficial && answer.citationSetState !== "complete";
  const qualified = protocol.qualified && !citationMissing;
  const ineligibleReasons: OverviewIneligibleReason[] = [...protocol.ineligibleReasons];
  if (protocol.valid && citationMissing) ineligibleReasons.push("incomplete_citations");
  return {
    qualified,
    valid: protocol.valid && (answer.frozenOfficial || answer.consumerSearch || qualified),
    networkUnknown: protocol.networkUnknown,
    effectiveTrigger: protocol.effectiveTrigger,
    ineligibleReasons,
  };
}

export function answerProtocolQuality(answer: Pick<CoverageAnswer,
  | "evidenceState"
  | "requestedNetworkMode"
  | "networkTrigger"
  | "newSession"
  | "searchRequired"
  | "newSessionRequired"
  | "searchPolicy"
  | "protocolSearchPolicy"
  | "hasProtocol"
  | "nativeSearch"
  | "channelModelVersion"
  | "officialReceipt"
  | "receiptAnomaly"
>): {
  qualified: boolean;
  valid: boolean;
  networkUnknown: boolean;
  effectiveTrigger: OfficialNetworkTrigger;
  ineligibleReasons: OverviewIneligibleReason[];
} {
  const evidenceOk = answer.evidenceState === "complete" || answer.evidenceState === "contested";
  if (!evidenceOk) {
    return {
      qualified: false,
      valid: false,
      networkUnknown: false,
      effectiveTrigger: normalizeNetworkTrigger(answer.networkTrigger),
      ineligibleReasons: [],
    };
  }
  const search = evaluateSearchEligibility({
    requestedNetworkMode: answer.requestedNetworkMode,
    networkTrigger: answer.networkTrigger,
    searchRequired: answer.searchRequired,
    searchPolicy: answer.searchPolicy,
    protocolSearchPolicy: answer.protocolSearchPolicy,
    hasProtocol: answer.hasProtocol,
    nativeSearch: answer.nativeSearch,
    channelModelVersion: answer.channelModelVersion,
    officialReceipt: answer.officialReceipt,
    receiptAnomaly: answer.receiptAnomaly,
  });
  const sessionOk = !answer.newSessionRequired || answer.newSession === "true";
  const ineligibleReasons: OverviewIneligibleReason[] = [];
  if (search.reason) ineligibleReasons.push(search.reason);
  if (!sessionOk) ineligibleReasons.push("new_session_required");
  const networkUnknown = !search.eligible && search.effectiveTrigger === "unknown";
  return {
    qualified: search.eligible && sessionOk,
    valid: true,
    networkUnknown,
    effectiveTrigger: search.effectiveTrigger,
    ineligibleReasons,
  };
}

export function summarizeOverviewSearchEligibility(
  answers: readonly CoverageAnswer[],
): OverviewSearchEligibilitySummary {
  let valid = 0;
  let eligible = 0;
  const searchDistribution = emptySearchDistribution();
  const ineligibleReasons: Partial<Record<OverviewIneligibleReason, number>> = {};
  for (const answer of answers) {
    const quality = answerProtocolQuality(answer);
    if (!quality.valid) continue;
    valid += 1;
    recordSearchTrigger(searchDistribution, quality.effectiveTrigger);
    if (quality.qualified) {
      eligible += 1;
    } else {
      for (const reason of quality.ineligibleReasons) addReasonCount(ineligibleReasons, reason);
    }
  }
  return { valid, eligible, searchDistribution, ineligibleReasons };
}

function slotInScope(
  slot: CoveragePlanSlot,
  scope: {
    sourceMode: "model_api" | "consumer_ui";
    region?: string;
    requestedNetworkMode?: NetworkMode;
    from?: string;
    to?: string;
  },
) {
  if (slot.sourceMode !== scope.sourceMode) return false;
  if (scope.region && !slot.regions.includes(scope.region)) return false;
  if (scope.requestedNetworkMode && !slot.networks.includes(scope.requestedNetworkMode)) return false;
  if (scope.from && slot.at < scope.from) return false;
  if (scope.to && slot.at > scope.to) return false;
  return true;
}

/** P counts due frozen plan slots. Failed and paused stay in the denominator; future slots do not. */
export function summarizeCoverage(input: {
  slots: readonly CoveragePlanSlot[];
  answers: readonly CoverageAnswer[];
  scope: {
    sourceMode: "model_api" | "consumer_ui";
    region?: string;
    requestedNetworkMode?: NetworkMode;
    from?: string;
    to?: string;
  };
  now: string;
}): CoverageSummary {
  const inScope = input.slots.filter((slot) => slotInScope(slot, input.scope));
  if (inScope.length === 0) return emptyCoverage("no-frozen-plan-slots");
  const due = inScope.filter((slot) => slot.at <= input.now);
  if (due.length === 0) return emptyCoverage("no-due-slots");

  const bySlot = new Map<string, CoverageAnswer[]>();
  for (const answer of input.answers) {
    if (!answer.planSlotId) continue;
    const list = bySlot.get(answer.planSlotId) ?? [];
    list.push(answer);
    bySlot.set(answer.planSlotId, list);
  }

  let valid = 0;
  let eligible = 0;
  let failed = 0;
  let paused = 0;
  let pending = 0;
  let networkUnknown = 0;
  const searchDistribution = emptySearchDistribution();
  const ineligibleReasons: Partial<Record<OverviewIneligibleReason, number>> = {};
  for (const slot of due) {
    if (slot.status === "failed") {
      failed += 1;
      continue;
    }
    if (slot.status === "paused") {
      paused += 1;
      continue;
    }
    if (slot.status === "scheduled") {
      pending += 1;
      continue;
    }
    const qualities = (bySlot.get(slot.id) ?? []).map(answerQuality);
    const qualified = qualities.some((item) => item.qualified);
    const validEntry = qualities.find((item) => item.valid);
    if (validEntry) {
      valid += 1;
      recordSearchTrigger(searchDistribution, validEntry.effectiveTrigger);
    }
    if (qualified) {
      eligible += 1;
      continue;
    }
    pending += 1;
    if (validEntry) {
      for (const reason of validEntry.ineligibleReasons) addReasonCount(ineligibleReasons, reason);
    }
    if (qualities.some((item) => item.networkUnknown)) networkUnknown += 1;
  }

  const planned = due.length;
  return {
    status: "ready",
    reason: null,
    planned,
    valid,
    eligible,
    failed,
    paused,
    pending,
    networkUnknown,
    validRate: rate(valid, planned),
    eligibleRate: rate(eligible, planned),
    searchDistribution,
    ineligibleReasons,
  };
}

export function latestCompleteCapture(samples: readonly { capturedAt: string; evidenceState: string }[]) {
  let latest: string | null = null;
  for (const sample of samples) {
    if (sample.evidenceState !== "complete") continue;
    if (!latest || sample.capturedAt > latest) latest = sample.capturedAt;
  }
  return latest;
}

export function capabilityIsExpired(expiresAt: readonly (string | null)[], now: string) {
  return expiresAt.some((value) => value !== null && value <= now);
}

export function filterSamplesByScope(
  samples: OverviewSample[],
  scope: {
    sourceMode?: "model_api" | "consumer_ui";
    region?: string;
    requestedNetworkMode?: "on" | "off" | "unknown";
    from?: string;
    to?: string;
  },
) {
  return samples.filter((sample) => {
    if (scope.sourceMode && sample.sourceMode !== scope.sourceMode) return false;
    if (scope.region && sample.region !== scope.region) return false;
    if (scope.requestedNetworkMode && sample.requestedNetworkMode !== scope.requestedNetworkMode) return false;
    if (scope.from && sample.capturedAt < scope.from) return false;
    if (scope.to && sample.capturedAt > scope.to) return false;
    return true;
  });
}
