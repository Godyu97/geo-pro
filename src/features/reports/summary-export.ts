import { z } from "zod";
import en from "../../lib/i18n/messages/en.json" with { type: "json" };
import zhCN from "../../lib/i18n/messages/zh-CN.json" with { type: "json" };
import { isLocale, type Locale } from "../../lib/i18n/locale.ts";
import { createTranslator } from "../../lib/i18n/translate.ts";
import { hasGuaranteeCopy } from "../commercial/share-contracts.ts";
import {
  businessFeedbackLines,
  readSnapshotBusiness,
  type SnapshotBusinessView,
} from "./business-feedback.ts";
import { presentSnapshotCost } from "./cost-copy.ts";
import { snapshotCostSchema, snapshotLaborSchema, type SnapshotCost, type SnapshotLabor } from "./cost.ts";
import {
  conclusionSentence,
  executionSentence,
  readExecution,
  readMetricConclusions,
  readVisits,
  visitSentences,
  type ExecutionReading,
  type MetricConclusion,
  type VisitReading,
} from "./reading.ts";
import type { SnapshotMetric } from "./snapshot-comparisons.ts";

export const summaryMetrics = ["mention_rate", "recommendation_rate", "official_site_citation_rate"] as const;

export const summaryMetricLabelKeys = {
  mention_rate: "metricMention",
  recommendation_rate: "metricRecommendation",
  official_site_citation_rate: "metricOfficialCitation",
} as const;

export type SnapshotSummaryInput = {
  snapshotId: string;
  brandId: string;
  brandName: string;
  status: "created" | "superseded";
  grade: "exploratory" | "incomparable";
  intent: "business_loop" | "diagnostic";
  loopCompleted: boolean;
  entityVersion: number;
  timezone: string;
  track: string | null;
  predecessorId: string | null;
  createdAt: string;
  sourceMissing: boolean;
  missingObservationCount: number;
  document: unknown;
  share?: {
    id: string;
    expiresAt: string;
    createdAt: string;
  };
};

const queryWindowSideSchema = z.object({
  numerator: z.number().int().nonnegative(),
  denominator: z.number().int().nonnegative(),
  rate: z.number().finite().nullable(),
});

const queryComparisonSchema = z.object({
  query_id: z.string(),
  query_version: z.string().optional(),
  before: queryWindowSideSchema,
  after: queryWindowSideSchema,
});

const excludedQuerySchema = z.object({
  queryId: z.string(),
  side: z.enum(["before", "after", "both"]).optional(),
  reason: z.string(),
  conditionChanges: z.array(z.string()).optional(),
});

const excludedSampleSchema = z.object({
  observation_id: z.string(),
  query_id: z.string().nullable().optional(),
  reason: z.string(),
});

const metricBlockSchema = z.object({
  grade: z.enum(["exploratory", "incomparable"]).optional(),
  common_query_count: z.number().int().nonnegative(),
  frozen_query_count: z.number().int().nonnegative(),
  before_sample_count: z.number().int().nonnegative(),
  after_sample_count: z.number().int().nonnegative(),
  before: z.number().finite().nullable(),
  after: z.number().finite().nullable(),
  delta_pp: z.number().finite().nullable(),
  reason: z.string().nullable().optional(),
  conclusion: z.string().optional(),
  queries: z.array(queryComparisonSchema).default([]),
  excluded_queries: z.array(excludedQuerySchema).default([]),
  excluded_samples: z.object({
    before: z.array(excludedSampleSchema).default([]),
    after: z.array(excludedSampleSchema).default([]),
  }).optional(),
  unavailable_observation_count: z.object({
    before: z.number().int().nonnegative().default(0),
    after: z.number().int().nonnegative().default(0),
  }).optional(),
});

const windowBoundsSchema = z.object({
  start: z.string().min(1),
  endExclusive: z.string().min(1),
});

const windowSearchEligibilitySchema = z.object({
  planned: z.number().int().nonnegative(),
  valid: z.number().int().nonnegative(),
  eligible: z.number().int().nonnegative(),
  searchDistribution: z.object({
    triggered: z.number().int().nonnegative(),
    notTriggered: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
  }),
  ineligibleReasons: z.record(z.string(), z.number().int().nonnegative()).default({}),
});

const snapshotDocSchema = z.object({
  schema_version: z.string().optional(),
  report_id: z.string().optional(),
  created_at: z.string().optional(),
  predecessor_id: z.string().nullable().optional(),
  search_eligibility: z.object({
    before: windowSearchEligibilitySchema,
    after: windowSearchEligibilitySchema,
  }).optional(),
  brand: z.object({
    id: z.string().optional(),
    name: z.string().optional(),
    entity_version: z.union([z.string(), z.number()]).optional(),
  }).optional(),
  grade: z.enum(["exploratory", "incomparable"]).optional(),
  intent: z.enum(["business_loop", "diagnostic"]).optional(),
  loop_completed: z.boolean().optional(),
  metrics_version: z.string().optional(),
  aggregation: z.string().optional(),
  causality: z.string().optional(),
  timezone: z.string().optional(),
  windows: z.object({
    before: windowBoundsSchema,
    after: windowBoundsSchema,
  }).optional(),
  publication: z.object({
    id: z.string(),
    effectiveAt: z.string(),
    verification: z.string(),
  }).nullable().optional(),
  comparisons: z.object({
    mention_rate: metricBlockSchema.optional(),
    recommendation_rate: metricBlockSchema.optional(),
    official_site_citation_rate: metricBlockSchema.optional(),
  }).optional(),
  evidence: z.record(z.string(), z.object({
    scope: z.object({ track: z.string().optional() }).optional(),
  })).optional(),
  metric: z.string().optional(),
  limitations: z.array(z.string()).optional(),
  next_action: z.string().optional(),
  source_missing: z.boolean().optional(),
  cost: z.unknown().optional(),
  labor: z.unknown().optional(),
});

export type SummaryMetricComparison = {
  metric: SnapshotMetric;
  grade: "exploratory" | "incomparable";
  commonQueryCount: number;
  frozenQueryCount: number;
  beforeSampleCount: number;
  afterSampleCount: number;
  before: number | null;
  after: number | null;
  deltaPp: number | null;
  reason: string | null;
  conclusion: MetricConclusion;
  queries: Array<{
    queryId: string;
    before: { numerator: number; denominator: number; rate: number | null };
    after: { numerator: number; denominator: number; rate: number | null };
  }>;
  excludedQueries: Array<{ queryId: string; side?: "before" | "after" | "both"; reason: string; conditionChanges?: string[] }>;
  excludedSamples: {
    before: Array<{ observationId: string; queryId: string | null; reason: string }>;
    after: Array<{ observationId: string; queryId: string | null; reason: string }>;
  };
  unavailableObservationCount: { before: number; after: number };
};

export type ComparisonSummaryData = {
  snapshotId: string;
  brandId: string;
  brandName: string;
  entityVersion: string;
  status: "created" | "superseded";
  grade: "exploratory" | "incomparable";
  intent: "business_loop" | "diagnostic";
  loopCompleted: boolean;
  legacyLoopClaimed: boolean;
  track: string | null;
  timezone: string;
  createdAt: string;
  predecessorId: string | null;
  metricsVersion: string;
  aggregation: string;
  windows: {
    before: { start: string; endExclusive: string };
    after: { start: string; endExclusive: string };
  } | null;
  searchEligibility?: {
    before: z.infer<typeof windowSearchEligibilitySchema>;
    after: z.infer<typeof windowSearchEligibilitySchema>;
  };
  publication: { id: string; effectiveAt: string; verification: string } | null;
  execution: ExecutionReading;
  visits: VisitReading;
  business: SnapshotBusinessView;
  cost: { state: "ready"; cost: SnapshotCost; labor: SnapshotLabor } | { state: "absent" } | { state: "unavailable" };
  comparisons: SummaryMetricComparison[] | null;
  legacyMetric: string | null;
  limitations: string[];
  nextAction: string | null;
  sourceMissing: boolean;
  missingObservationCount: number;
  share?: {
    id: string;
    expiresAt: string;
    createdAt: string;
  };
};

function inferTrackFromEvidence(evidence: z.infer<typeof snapshotDocSchema>["evidence"]): string | null {
  if (!evidence) return null;
  const tracks = new Set<string>();
  for (const entry of Object.values(evidence)) {
    const track = entry.scope?.track?.trim();
    if (track) tracks.add(track);
  }
  return tracks.size === 1 ? [...tracks][0] : null;
}

/** Extract deterministic comparison summary fields strictly from immutable snapshot data. */
export function extractComparisonSummaryData(input: SnapshotSummaryInput): ComparisonSummaryData {
  const parsed = snapshotDocSchema.safeParse(input.document);
  const doc = parsed.success ? parsed.data : undefined;
  const conclusions = readMetricConclusions(input.document);
  const execution = readExecution(input.document);
  const visits = readVisits(input.document);
  const business = readSnapshotBusiness(input.document);

  let cost: ComparisonSummaryData["cost"] = { state: "absent" };
  if (doc && (doc.cost !== undefined || doc.labor !== undefined)) {
    const parsedCost = snapshotCostSchema.safeParse(doc.cost);
    const parsedLabor = snapshotLaborSchema.safeParse(doc.labor);
    cost = parsedCost.success && parsedLabor.success
      ? { state: "ready", cost: parsedCost.data, labor: parsedLabor.data }
      : { state: "unavailable" };
  } else if (!parsed.success && input.document !== undefined) {
    cost = { state: "unavailable" };
  }

  const grade = doc?.grade ?? input.grade;
  const intent = doc?.intent ?? input.intent;
  const rawLoopCompleted = doc?.loop_completed ?? input.loopCompleted;
  const legacyLoopClaimed = rawLoopCompleted && grade === "incomparable";
  const loopCompleted = rawLoopCompleted && grade !== "incomparable";
  const sourceMissing = input.sourceMissing || Boolean(doc?.source_missing);

  const comparisons: SummaryMetricComparison[] | null = doc?.comparisons
    ? summaryMetrics.flatMap((metric) => {
      const block = doc.comparisons?.[metric];
      if (!block) return [];
      return [{
        metric,
        grade: block.grade ?? grade,
        commonQueryCount: block.common_query_count,
        frozenQueryCount: block.frozen_query_count,
        beforeSampleCount: block.before_sample_count,
        afterSampleCount: block.after_sample_count,
        before: block.before,
        after: block.after,
        deltaPp: block.delta_pp,
        reason: block.reason ?? null,
        conclusion: conclusions[metric] ?? "missing",
        queries: block.queries.map((q) => ({
          queryId: q.query_id,
          before: q.before,
          after: q.after,
        })),
        excludedQueries: block.excluded_queries,
        excludedSamples: {
          before: (block.excluded_samples?.before ?? []).map((item) => ({
            observationId: item.observation_id,
            queryId: item.query_id ?? null,
            reason: item.reason,
          })),
          after: (block.excluded_samples?.after ?? []).map((item) => ({
            observationId: item.observation_id,
            queryId: item.query_id ?? null,
            reason: item.reason,
          })),
        },
        unavailableObservationCount: {
          before: block.unavailable_observation_count?.before ?? 0,
          after: block.unavailable_observation_count?.after ?? 0,
        },
      }];
    })
    : null;

  const rawLimitations = (doc?.limitations ?? [])
    .map((line) => line.trim())
    .filter((line) => !(legacyLoopClaimed && (line === zhCN.reports.snapshotLoopObservation || line === en.reports.snapshotLoopObservation)))
    .filter((line) => line.length > 0 && (!input.share || !hasGuaranteeCopy(line)));

  const brandName = doc?.brand?.name?.trim() || input.brandName;
  const entityVersion = doc?.brand?.entity_version !== undefined
    ? String(doc.brand.entity_version)
    : String(input.entityVersion);

  return {
    snapshotId: doc?.report_id?.trim() || input.snapshotId,
    brandId: doc?.brand?.id?.trim() || input.brandId,
    brandName,
    entityVersion,
    status: input.status,
    grade,
    intent,
    loopCompleted,
    legacyLoopClaimed,
    track: input.track ?? inferTrackFromEvidence(doc?.evidence),
    timezone: doc?.timezone?.trim() || input.timezone,
    createdAt: doc?.created_at?.trim() || input.createdAt,
    predecessorId: doc?.predecessor_id ?? input.predecessorId,
    metricsVersion: doc?.metrics_version?.trim() || "metrics-v3",
    aggregation: doc?.aggregation?.trim() || "question_equal_weight",
    windows: doc?.windows ?? null,
    ...(doc?.search_eligibility ? { searchEligibility: doc.search_eligibility } : {}),
    publication: doc?.publication ?? null,
    execution,
    visits,
    business,
    cost,
    comparisons: comparisons && comparisons.length > 0 ? comparisons : null,
    legacyMetric: doc?.metric ?? null,
    limitations: rawLimitations,
    nextAction: legacyLoopClaimed ? null : doc?.next_action?.trim() || null,
    sourceMissing,
    missingObservationCount: input.missingObservationCount,
    ...(input.share ? { share: input.share } : {}),
  };
}

function reportsCatalog(locale: string) {
  const resolved: Locale = isLocale(locale) ? locale : "zh-CN";
  const catalog = resolved === "en" ? en.reports : zhCN.reports;
  return { resolved, catalog, t: createTranslator(resolved, catalog, zhCN.reports) };
}

function formatTrackText(track: string | null, t: ReturnType<typeof reportsCatalog>["t"]) {
  if (track === "model_api") return `${t("trackModelApi")} (model_api)`;
  if (track === "consumer_ui") return `${t("trackConsumerUi")} (consumer_ui)`;
  return track ? track : t("summaryTrackUnknown");
}

function formatGradeText(grade: "exploratory" | "incomparable", t: ReturnType<typeof reportsCatalog>["t"]) {
  return grade === "exploratory" ? t("summaryGradeExploratory") : t("summaryGradeIncomparable");
}

function formatIntentText(intent: "business_loop" | "diagnostic", t: ReturnType<typeof reportsCatalog>["t"]) {
  return intent === "business_loop" ? t("intentBusinessLoop") : t("intentDiagnostic");
}

function formatReason(reason: string, catalog: Record<string, string>, t: ReturnType<typeof reportsCatalog>["t"]) {
  const key = `comparisonReason_${reason}`;
  if (Object.hasOwn(catalog, key)) {
    return t(key as keyof typeof zhCN.reports);
  }
  return reason;
}

function formatSourceMissingText(
  sourceMissing: boolean,
  missingCount: number,
  t: ReturnType<typeof reportsCatalog>["t"],
) {
  if (!sourceMissing) return null;
  if (missingCount === 1) return t("snapshotSourceMissingCountOne", { count: missingCount });
  if (missingCount > 1) return t("snapshotSourceMissingCount", { count: missingCount });
  return t("snapshotSourceMissing");
}

function formatWindowText(
  window: { start: string; endExclusive: string },
  timezone: string,
  t: ReturnType<typeof reportsCatalog>["t"],
) {
  return `${t("summaryWindowRange", { start: window.start, endExclusive: window.endExclusive })} · ${timezone}`;
}

function formatEffectivePointText(
  publication: ComparisonSummaryData["publication"],
  t: ReturnType<typeof reportsCatalog>["t"],
) {
  if (!publication) return t("summaryEffectiveNone");
  return t("summaryEffectiveVerified", {
    effectiveAt: publication.effectiveAt,
    publicationId: publication.id,
  });
}

function buildEffectiveLimitations(
  data: ComparisonSummaryData,
  t: ReturnType<typeof reportsCatalog>["t"],
) {
  const lines = [...data.limitations];
  const gradeLine = formatGradeText(data.grade, t);
  if (!lines.includes(gradeLine)) lines.push(gradeLine);
  const causalityLine = t("summaryCausalityDisclaimer");
  if (!lines.includes(causalityLine)) lines.push(causalityLine);
  const missingLine = formatSourceMissingText(data.sourceMissing, data.missingObservationCount, t);
  if (missingLine && !lines.includes(missingLine)) lines.push(missingLine);
  if (data.legacyLoopClaimed) {
    const legacyLine = t("summaryLegacyIncomparableLoopNotice");
    if (!lines.includes(legacyLine)) lines.push(legacyLine);
  }
  return lines;
}

function escapeMdCell(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replaceAll("\r", " ").replaceAll("\n", " ");
}

function escapeHtml(value: string | number | boolean) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function comparisonExclusions(
  block: SummaryMetricComparison,
  catalog: Record<string, string>,
  t: ReturnType<typeof reportsCatalog>["t"],
) {
  const sideLabel = { before: "comparisonBefore", after: "comparisonAfter", both: "comparisonBoth" } as const;
  const items: string[] = [];
  for (const item of block.excludedQueries) {
    const side = item.side ? t(sideLabel[item.side]) : t("comparisonBoth");
    const changes = item.conditionChanges?.length
      ? ` (${item.conditionChanges.map((code) => formatReason(code, catalog, t)).join(" / ")})`
      : "";
    items.push(`${item.queryId} · ${side} · ${formatReason(item.reason, catalog, t)}${changes}`);
  }
  for (const side of ["before", "after"] as const) {
    for (const item of block.excludedSamples[side]) {
      items.push(`${item.queryId ?? item.observationId} · ${t(sideLabel[side])} · ${formatReason(item.reason, catalog, t)}`);
    }
    const count = block.unavailableObservationCount[side];
    if (count > 0) {
      items.push(t("comparisonUnavailableObservations", { side: t(sideLabel[side]), count }));
    }
  }
  return items;
}

/** Deterministically render an immutable report snapshot comparison summary as UTF-8 Markdown. */
export function renderComparisonSummaryMarkdown(input: SnapshotSummaryInput, locale: string): string {
  const data = extractComparisonSummaryData(input);
  const { resolved, catalog, t } = reportsCatalog(locale);
  const percent = new Intl.NumberFormat(resolved, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const points = new Intl.NumberFormat(resolved, { signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const formatRate = (value: number | null) => (value === null ? "N/A" : percent.format(value));
  const formatDelta = (value: number | null) => (value === null ? "N/A" : `${points.format(value)}pp`);

  const title = data.share ? t("summaryWhitelabelTitle") : t("summaryTitle");
  const lines: string[] = [
    `# ${title}`,
    "",
    `> ${t("summaryImmutableNotice")}`,
    "",
    `## ${t("summaryScopeHeading")}`,
    "",
    `- **${t("summaryBrand")}**: ${data.brandName} (${t("summaryEntityVersion")} v${data.entityVersion})`,
    `- **${t("summarySnapshotId")}**: \`${data.snapshotId}\``,
    `- **${t("summaryStatus")}**: ${t(data.status === "created" ? "summaryStatusCreated" : "summaryStatusSuperseded")} (\`${data.status}\`)`,
    ...(data.predecessorId ? [`- **${t("summaryPredecessor")}**: \`${data.predecessorId}\``] : []),
    `- **${t("summaryCreatedAt")}**: ${data.createdAt}`,
    ...(data.share
      ? [
        `- **${t("summaryShareId")}**: \`${data.share.id}\``,
        `- **${t("summaryShareExpiresAt")}**: ${data.share.expiresAt}`,
      ]
      : []),
    `- **${t("trackLabel")}**: ${formatTrackText(data.track, t)}`,
    `- **${t("summaryTrackNote")}**: ${t("summaryTrackSeparation")}`,
    `- **${t("summaryGradeLabel")}**: ${formatGradeText(data.grade, t)} (\`${data.grade}\`)`,
    `- **${t("intentLabel")}**: ${formatIntentText(data.intent, t)} (${data.loopCompleted ? t("loopYes") : t("loopNo")})`,
    `- **${t("timezoneLabel")}**: ${data.timezone}`,
    `- **${t("summaryWindowBefore")}**: ${data.windows ? formatWindowText(data.windows.before, data.timezone, t) : t("summaryWindowAbsent")}`,
    `- **${t("summaryWindowAfter")}**: ${data.windows ? formatWindowText(data.windows.after, data.timezone, t) : t("summaryWindowAbsent")}`,
    `- **${t("summaryEffectivePoint")}**: ${formatEffectivePointText(data.publication, t)}`,
    `- **${t("summaryContract")}**: ${t("summaryContractValue", { metricsVersion: data.metricsVersion, aggregation: data.aggregation })}`,
  ];

  const sourceWarning = formatSourceMissingText(data.sourceMissing, data.missingObservationCount, t);
  if (sourceWarning) {
    lines.push("", `> **Warning**: ${sourceWarning}`);
  }

  lines.push("", `## ${t("layerExecution")}`, "", executionSentence(resolved, data.execution));

  lines.push("", `## ${t("layerVisibility")}`, "");
  if (data.comparisons) {
    lines.push(
      `| ${escapeMdCell(t("summaryMetricColumn"))} | ${escapeMdCell(t("summaryCommonColumn"))} | ${escapeMdCell(t("summarySamplesColumn"))} | ${escapeMdCell(t("summaryBeforeColumn"))} | ${escapeMdCell(t("summaryAfterColumn"))} | ${escapeMdCell(t("summaryDeltaColumn"))} | ${escapeMdCell(t("summaryConclusionColumn"))} |`,
      "| --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const block of data.comparisons) {
      const label = t(summaryMetricLabelKeys[block.metric]);
      lines.push(
        `| ${escapeMdCell(label)} | ${block.commonQueryCount}/${block.frozenQueryCount} | ${block.beforeSampleCount} / ${block.afterSampleCount} | ${escapeMdCell(formatRate(block.before))} | ${escapeMdCell(formatRate(block.after))} | ${escapeMdCell(formatDelta(block.deltaPp))} | ${escapeMdCell(conclusionSentence(resolved, block.conclusion))} |`,
      );
    }

    for (const block of data.comparisons) {
      const label = t(summaryMetricLabelKeys[block.metric]);
      lines.push("", `### ${label}`, "");
      lines.push(`- ${t("comparisonCounts", {
        common: block.commonQueryCount,
        frozen: block.frozenQueryCount,
        before: block.beforeSampleCount,
        after: block.afterSampleCount,
      })}`);
      lines.push(`- ${t("comparisonValues", {
        before: formatRate(block.before),
        after: formatRate(block.after),
        delta: formatDelta(block.deltaPp),
      })}`);
      lines.push(`- ${conclusionSentence(resolved, block.conclusion)}`);
      lines.push(`- ${t(block.reason ? "comparisonInsufficient" : "comparisonExploratory")}`);
      if (block.reason) {
        lines.push(`- ${t("summaryReasonLabel", { reason: block.reason })}`);
      }
      if (block.queries.length > 0) {
        lines.push(
          "",
          `| ${escapeMdCell(t("comparisonQuestion"))} | ${escapeMdCell(t("comparisonBefore"))} | ${escapeMdCell(t("comparisonAfter"))} |`,
          "| --- | --- | --- |",
        );
        for (const q of block.queries) {
          lines.push(
            `| ${escapeMdCell(q.queryId)} | ${q.before.numerator}/${q.before.denominator} (${formatRate(q.before.rate)}) | ${q.after.numerator}/${q.after.denominator} (${formatRate(q.after.rate)}) |`,
          );
        }
      }
      const exclusions = comparisonExclusions(block, catalog, t);
      if (exclusions.length > 0) {
        lines.push("", `**${t("comparisonExcluded")}**`, "");
        for (const item of exclusions) {
          lines.push(`- ${item}`);
        }
      }
    }
  } else {
    if (data.legacyMetric) {
      const label = Object.hasOwn(summaryMetricLabelKeys, data.legacyMetric)
        ? t(summaryMetricLabelKeys[data.legacyMetric as SnapshotMetric])
        : data.legacyMetric;
      lines.push(t("snapshotLegacyMetric", { metric: label }), "");
    }
    lines.push(t("visibilityAbsent"));
  }

  lines.push("", `## ${t("layerVisits")}`, "");
  for (const line of visitSentences(resolved, data.visits)) {
    lines.push(`- ${line}`);
  }

  lines.push("", `## ${t("businessHeading")}`, "");
  if (data.business.state === "ready") {
    for (const line of businessFeedbackLines(resolved, data.business.feedback)) {
      lines.push(`- ${line}`);
    }
  } else {
    lines.push(t(data.business.state === "absent" ? "businessAbsent" : "businessUnavailable"));
  }

  lines.push("", `## ${t("costLaborHeading")}`, "");
  if (data.cost.state === "ready") {
    const costLines = presentSnapshotCost(resolved, data.cost.cost, data.cost.labor);
    lines.push(`- ${costLines.known}`, `- ${costLines.pending}`);
    if (costLines.reason) lines.push(`- ${costLines.reason}`);
    lines.push(`- ${costLines.labor}`, `- ${costLines.laborReason}`);
  } else {
    lines.push(t(data.cost.state === "absent" ? "costAbsent" : "costUnavailable"));
  }

  lines.push("", `## ${t("summaryLimitationsHeading")}`, "");
  for (const line of buildEffectiveLimitations(data, t)) {
    lines.push(`- ${line}`);
  }
  if (data.nextAction) {
    lines.push("", `## ${t("summaryNextActionHeading")}`, "", data.nextAction);
  }

  return `${lines.join("\n")}\n`;
}

/** Deterministically render an immutable report snapshot comparison summary as print-ready UTF-8 HTML. */
export function renderComparisonSummaryHtml(input: SnapshotSummaryInput, locale: string): string {
  const data = extractComparisonSummaryData(input);
  const { resolved, catalog, t } = reportsCatalog(locale);
  const percent = new Intl.NumberFormat(resolved, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const points = new Intl.NumberFormat(resolved, { signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const formatRate = (value: number | null) => (value === null ? "N/A" : percent.format(value));
  const formatDelta = (value: number | null) => (value === null ? "N/A" : `${points.format(value)}pp`);

  const title = data.share ? t("summaryWhitelabelTitle") : t("summaryTitle");
  const sourceWarning = formatSourceMissingText(data.sourceMissing, data.missingObservationCount, t);

  const metaItems: Array<[string, string]> = [
    [t("summaryBrand"), `${data.brandName} (${t("summaryEntityVersion")} v${data.entityVersion})`],
    [t("summarySnapshotId"), data.snapshotId],
    [t("summaryStatus"), `${t(data.status === "created" ? "summaryStatusCreated" : "summaryStatusSuperseded")} (${data.status})`],
    ...(data.predecessorId ? [[t("summaryPredecessor"), data.predecessorId] as [string, string]] : []),
    [t("summaryCreatedAt"), data.createdAt],
    ...(data.share
      ? [
        [t("summaryShareId"), data.share.id] as [string, string],
        [t("summaryShareExpiresAt"), data.share.expiresAt] as [string, string],
      ]
      : []),
    [t("trackLabel"), formatTrackText(data.track, t)],
    [t("summaryGradeLabel"), `${formatGradeText(data.grade, t)} (${data.grade})`],
    [t("intentLabel"), `${formatIntentText(data.intent, t)} (${data.loopCompleted ? t("loopYes") : t("loopNo")})`],
    [t("timezoneLabel"), data.timezone],
    [t("summaryWindowBefore"), data.windows ? formatWindowText(data.windows.before, data.timezone, t) : t("summaryWindowAbsent")],
    [t("summaryWindowAfter"), data.windows ? formatWindowText(data.windows.after, data.timezone, t) : t("summaryWindowAbsent")],
    [t("summaryEffectivePoint"), formatEffectivePointText(data.publication, t)],
    [t("summaryContract"), t("summaryContractValue", { metricsVersion: data.metricsVersion, aggregation: data.aggregation })],
  ];

  const overviewTable = data.comparisons
    ? `<table>
      <thead>
        <tr>
          <th scope="col">${escapeHtml(t("summaryMetricColumn"))}</th>
          <th scope="col">${escapeHtml(t("summaryCommonColumn"))}</th>
          <th scope="col">${escapeHtml(t("summarySamplesColumn"))}</th>
          <th scope="col">${escapeHtml(t("summaryBeforeColumn"))}</th>
          <th scope="col">${escapeHtml(t("summaryAfterColumn"))}</th>
          <th scope="col">${escapeHtml(t("summaryDeltaColumn"))}</th>
          <th scope="col">${escapeHtml(t("summaryConclusionColumn"))}</th>
        </tr>
      </thead>
      <tbody>
        ${data.comparisons.map((block) => `<tr>
          <th scope="row">${escapeHtml(t(summaryMetricLabelKeys[block.metric]))}</th>
          <td class="num">${block.commonQueryCount}/${block.frozenQueryCount}</td>
          <td class="num">${block.beforeSampleCount} / ${block.afterSampleCount}</td>
          <td class="num">${escapeHtml(formatRate(block.before))}</td>
          <td class="num">${escapeHtml(formatRate(block.after))}</td>
          <td class="num">${escapeHtml(formatDelta(block.deltaPp))}</td>
          <td>${escapeHtml(conclusionSentence(resolved, block.conclusion))}</td>
        </tr>`).join("")}
      </tbody>
    </table>`
    : `<div class="notice">
      ${data.legacyMetric ? `<p>${escapeHtml(t("snapshotLegacyMetric", {
      metric: Object.hasOwn(summaryMetricLabelKeys, data.legacyMetric)
        ? t(summaryMetricLabelKeys[data.legacyMetric as SnapshotMetric])
        : data.legacyMetric,
    }))}</p>` : ""}
      <p>${escapeHtml(t("visibilityAbsent"))}</p>
    </div>`;

  const metricDetails = data.comparisons
    ? data.comparisons.map((block) => {
      const exclusions = comparisonExclusions(block, catalog, t);
      return `<section id="metric-${escapeHtml(block.metric)}" class="card">
        <h3>${escapeHtml(t(summaryMetricLabelKeys[block.metric]))}</h3>
        <p class="num">${escapeHtml(t("comparisonCounts", {
          common: block.commonQueryCount,
          frozen: block.frozenQueryCount,
          before: block.beforeSampleCount,
          after: block.afterSampleCount,
        }))}</p>
        <p class="num">${escapeHtml(t("comparisonValues", {
          before: formatRate(block.before),
          after: formatRate(block.after),
          delta: formatDelta(block.deltaPp),
        }))}</p>
        <p>${escapeHtml(conclusionSentence(resolved, block.conclusion))}</p>
        <p class="muted">${escapeHtml(t(block.reason ? "comparisonInsufficient" : "comparisonExploratory"))}</p>
        ${block.reason ? `<p class="muted">${escapeHtml(t("summaryReasonLabel", { reason: block.reason }))}</p>` : ""}
        ${block.queries.length > 0 ? `<table>
          <thead>
            <tr>
              <th scope="col">${escapeHtml(t("comparisonQuestion"))}</th>
              <th scope="col">${escapeHtml(t("comparisonBefore"))}</th>
              <th scope="col">${escapeHtml(t("comparisonAfter"))}</th>
            </tr>
          </thead>
          <tbody>
            ${block.queries.map((q) => `<tr>
              <th scope="row">${escapeHtml(q.queryId)}</th>
              <td class="num">${q.before.numerator}/${q.before.denominator} (${escapeHtml(formatRate(q.before.rate))})</td>
              <td class="num">${q.after.numerator}/${q.after.denominator} (${escapeHtml(formatRate(q.after.rate))})</td>
            </tr>`).join("")}
          </tbody>
        </table>` : ""}
        ${exclusions.length > 0 ? `<h4>${escapeHtml(t("comparisonExcluded"))}</h4><ul>${exclusions.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""}
      </section>`;
    }).join("\n")
    : "";

  const visitsHtml = visitSentences(resolved, data.visits)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("\n");

  const businessHtml = data.business.state === "ready"
    ? businessFeedbackLines(resolved, data.business.feedback).map((line) => `<p>${escapeHtml(line)}</p>`).join("\n")
    : `<p>${escapeHtml(t(data.business.state === "absent" ? "businessAbsent" : "businessUnavailable"))}</p>`;

  const costHtml = data.cost.state === "ready"
    ? (() => {
      const costLines = presentSnapshotCost(resolved, data.cost.cost, data.cost.labor);
      return `<p>${escapeHtml(costLines.known)}</p>
        <p>${escapeHtml(costLines.pending)}</p>
        ${costLines.reason ? `<p>${escapeHtml(costLines.reason)}</p>` : ""}
        <p>${escapeHtml(costLines.labor)}</p>
        <p>${escapeHtml(costLines.laborReason)}</p>`;
    })()
    : `<p>${escapeHtml(t(data.cost.state === "absent" ? "costAbsent" : "costUnavailable"))}</p>`;

  const limitationsHtml = buildEffectiveLimitations(data, t)
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("\n");

  return `<!doctype html>
<html lang="${resolved}">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${escapeHtml(title)} · ${escapeHtml(data.brandName)}</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0 auto;
      max-width: 920px;
      padding: 28px 20px 40px;
      font-family: Arial, "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #111827;
      background: #ffffff;
      line-height: 1.55;
      font-size: 14px;
      overflow-wrap: anywhere;
    }
    h1 { margin: 0 0 8px; font-size: 22px; }
    h2 { margin: 22px 0 10px; font-size: 16px; border-bottom: 1px solid #d1d5db; padding-bottom: 4px; }
    h3 { margin: 0 0 8px; font-size: 15px; }
    h4 { margin: 12px 0 6px; font-size: 13px; }
    p { margin: 6px 0; }
    ul { margin: 6px 0; padding-left: 20px; }
    li { margin: 4px 0; }
    .notice {
      margin: 12px 0;
      padding: 10px 12px;
      border: 1px solid #d1d5db;
      border-radius: 6px;
      background: #f9fafb;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 10px 16px;
      padding: 12px;
      border: 1px solid #d1d5db;
      border-radius: 8px;
      background: #f9fafb;
    }
    .meta-item { min-width: 0; }
    .meta-label { display: block; font-size: 12px; color: #4b5563; }
    .meta-value { font-weight: 600; }
    .card {
      margin-top: 12px;
      padding: 12px;
      border: 1px solid #d1d5db;
      border-radius: 8px;
      break-inside: avoid;
    }
    .muted { color: #4b5563; }
    .num { font-variant-numeric: tabular-nums; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 10px;
      font-size: 13px;
    }
    th, td {
      border: 1px solid #d1d5db;
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
    }
    th { background: #f3f4f6; font-weight: 600; }
    @page { margin: 14mm; }
    @media print {
      body { max-width: none; padding: 0; font-size: 12px; }
      section, .card, .meta-grid, .notice { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(title)}</h1>
    <p class="muted">${escapeHtml(t("summaryImmutableNotice"))}</p>
    ${sourceWarning ? `<p class="notice" role="note">${escapeHtml(sourceWarning)}</p>` : ""}
  </header>
  <section id="scope" aria-labelledby="scope-heading">
    <h2 id="scope-heading">${escapeHtml(t("summaryScopeHeading"))}</h2>
    <div class="meta-grid">
      ${metaItems.map(([label, value]) => `<div class="meta-item"><span class="meta-label">${escapeHtml(label)}</span><span class="meta-value">${escapeHtml(value)}</span></div>`).join("")}
    </div>
    <p class="muted">${escapeHtml(t("summaryTrackSeparation"))}</p>
  </section>
  <section id="execution" aria-labelledby="execution-heading">
    <h2 id="execution-heading">${escapeHtml(t("layerExecution"))}</h2>
    <p>${escapeHtml(executionSentence(resolved, data.execution))}</p>
  </section>
  <section id="visibility" aria-labelledby="visibility-heading">
    <h2 id="visibility-heading">${escapeHtml(t("layerVisibility"))}</h2>
    ${overviewTable}
    ${metricDetails}
  </section>
  <section id="crawler-visits" class="card" aria-labelledby="visits-heading">
    <h2 id="visits-heading">${escapeHtml(t("layerVisits"))}</h2>
    ${visitsHtml}
  </section>
  <section id="business-feedback" class="card" aria-labelledby="business-heading">
    <h2 id="business-heading">${escapeHtml(t("businessHeading"))}</h2>
    ${businessHtml}
  </section>
  <section id="snapshot-cost" class="card" aria-labelledby="cost-heading">
    <h2 id="cost-heading">${escapeHtml(t("costLaborHeading"))}</h2>
    ${costHtml}
  </section>
  <section id="limitations" class="card" aria-labelledby="limitations-heading">
    <h2 id="limitations-heading">${escapeHtml(t("summaryLimitationsHeading"))}</h2>
    <ul>${limitationsHtml}</ul>
    ${data.nextAction ? `<h3>${escapeHtml(t("summaryNextActionHeading"))}</h3><p>${escapeHtml(data.nextAction)}</p>` : ""}
  </section>
</body>
</html>
`;
}
