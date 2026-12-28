import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { EvidenceDao } from "./dao";
import { OverviewTrendPanel } from "./overview-trend-panel";
import Link from "next/link";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { workspaceBrandViewer } from "../team-access/brand-scope";
import { runLedgerHref } from "../monitoring/run-ledger";
import { Button } from "@/components/ui/button";
import { TaskSummaryList } from "../optimization/task-summary.tsx";
import { answerListPath, clusterLabel } from "./answer-list.ts";
import { ClusterMetricsTable } from "./cluster-metrics-table";
import { canReadOriginalAnswer } from "./commands";
import { CollectionLine, CoverageCard, MetricCard } from "./metric-card.tsx";
import { questionMetricRows, type MetricKind, type QuestionMetricCell, type QuestionMissingReason, type RateBreakdown } from "./metrics.ts";
import type { OverviewPayload } from "./overview-cache";
import { readEvidenceOverview } from "./overview-commands";
import { overviewScopeFromSearch, overviewScopePath } from "./overview-contracts";
import { QuestionRecommendationRepeats } from "./question-recommendation-repeats";
import { channelVersionLabel, conditionScopeLabel, OverviewScopeForm } from "./scope-form";

function formatRate(locale: Locale, value: number | null) {
  if (value == null) return "N/A";
  return formatPercent(locale, value);
}

function formatQuestionCell(
  locale: Locale,
  cell: QuestionMetricCell,
  unknownLabel: string,
) {
  const value = cell.denominator === 0
    ? "N/A"
    : `${formatNumber(locale, cell.numerator)}/${formatNumber(locale, cell.denominator)} (${formatRate(locale, cell.rate)})`;
  return { value, unknownLabel: cell.unknown > 0 ? unknownLabel : null };
}

function formatReasonList(
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>,
  locale: Locale,
  reasons: Record<string, number>,
) {
  const entries = Object.entries(reasons).filter(([, count]) => count > 0);
  if (entries.length === 0) return null;
  const labelFor = (reason: string) => {
    const key = `ineligibleReason_${reason}` as Parameters<typeof t>[0];
    return t(key);
  };
  return t("ineligibleReasonsLine", {
    items: entries
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([reason, count]) => `${labelFor(reason)} ${formatNumber(locale, count)}`)
      .join(" · "),
  });
}

function missingReasonText(
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>,
  reason: QuestionMissingReason,
) {
  const key = `missingReason_${reason}` as Parameters<typeof t>[0];
  return t(key);
}

function fixedCoverageHint(
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>,
  reason: OverviewPayload["fixedQuestionCoverage"]["reason"],
) {
  if (reason === "multiple-prompt-sets") return t("fixedCoverageMultipleHint");
  if (reason === "frozen-set-unavailable") return t("fixedCoverageUnavailableHint");
  return t("fixedCoverageUnknownHint");
}

function metricCoverageHints(
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>,
  locale: Locale,
  metric: RateBreakdown,
  key: "mentionRate" | "recommendRate" | "officialCiteRate" | "ownedCiteRate",
  hasOfficialWebsite: boolean,
) {
  if (key === "officialCiteRate" && !hasOfficialWebsite) {
    return { equalWeightHint: t("officialNa"), coverageHint: null, missingHint: null };
  }
  const equalWeightHint = metric.fixedQuestions === null
    ? t("equalWeightHintUnknown", { covered: formatNumber(locale, metric.coveredQuestions) })
    : t("equalWeightHint", {
      covered: formatNumber(locale, metric.coveredQuestions),
      fixed: formatNumber(locale, metric.fixedQuestions),
    });
  const missingCount = metric.fixedQuestions !== null
    ? Math.max(0, metric.fixedQuestions - metric.coveredQuestions)
    : 0;
  const missingHint = missingCount > 0 && metric.status === "ready"
    ? t("missingQuestionsLine", { count: formatNumber(locale, missingCount) })
    : null;
  return {
    equalWeightHint,
    coverageHint: metric.status === "na" ? equalWeightHint : null,
    missingHint,
  };
}

function metricLabels(
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>,
  locale: Locale,
  metric: RateBreakdown,
) {
  const judgedLabel = metric.consideredCount > 0
    ? t("judgedDenominator", {
      judged: formatNumber(locale, metric.judgedCount),
      considered: formatNumber(locale, metric.consideredCount),
    })
    : null;
  const citationLabel = metric.citationComplete != null && metric.consideredCount > 0
    ? t("citationCoverage", {
      complete: formatNumber(locale, metric.citationComplete),
      eligible: formatNumber(locale, metric.consideredCount),
      judged: formatNumber(locale, metric.citationJudged ?? 0),
    })
    : null;
  return { judgedLabel, citationLabel };
}

const actionClass = "h-auto max-w-full whitespace-normal text-left";
const relatedClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 break-words outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function relatedLinks(
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>,
  brandId?: string,
  includeExplicitBrand = false,
) {
  const brandQuery = brandId ? `?brandId=${encodeURIComponent(brandId)}` : "";
  const explicitBrandQuery = includeExplicitBrand ? brandQuery : "";
  return [
    { href: `/dashboard/monitoring/plans${explicitBrandQuery}`, label: t("openPlans") },
    { href: `/dashboard/monitoring/alerts${explicitBrandQuery}`, label: t("openAlerts") },
    { href: `/dashboard/monitoring/capture${explicitBrandQuery}`, label: t("openCapture") },
    { href: `/dashboard/monitoring/protocols${explicitBrandQuery}`, label: t("openProtocols") },
    { href: `/dashboard/monitoring/explorations${brandQuery}`, label: t("openExplorations") },
    { href: `/dashboard/monitoring/demo${brandQuery}`, label: t("openDemo") },
    { href: `/dashboard/assistant${brandQuery}`, label: t("openAssistant") },
  ] as const;
}

function EvidenceCanvas({
  title,
  summary,
  primary,
  relatedLabel,
  related,
  children,
}: {
  title: string;
  summary?: ReactNode;
  primary?: ReactNode;
  relatedLabel: string;
  related: ReadonlyArray<{ href: string; label: string }>;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-8">
      <header className="min-w-0 space-y-3">
        <h1 className="break-words text-2xl font-semibold tracking-tight">{title}</h1>
        {summary}
        {primary}
        <nav aria-label={relatedLabel} className="flex min-w-0 flex-wrap gap-2">
          {related.map((item) => (
            <Link key={item.href} href={item.href} prefetch={false} className={relatedClass}>
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      {children}
    </div>
  );
}

export async function generateMetadata() {
  const t = await getTranslator("evidenceOverview");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function EvidenceOverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const locale = await getLocale();
  const t = await getTranslator("evidenceOverview");
  const te = await getTranslator("evidence");
  const messages = getMessages(locale);
  const labels = messages.evidenceOverview;
  const connection = getConnection();
  const requested = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  const scope = await workspaceBrandViewer(connection, session.user.id, requested);
  const brandId = scope?.brandId;

  const brandsAction = (
    <Button asChild className={actionClass}>
      <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
    </Button>
  );

  if (!brandId && requested) notFound();
  if (!brandId) {
    return (
      <EvidenceCanvas
        title={t("title")}
        summary={<p className="max-w-2xl text-sm leading-7 text-muted-foreground">{requested ? te("NOT_FOUND") : t("noBrand")}</p>}
        primary={brandsAction}
        relatedLabel={t("relatedEntries")}
        related={relatedLinks(t)}
      />
    );
  }

  const parsed = overviewScopeFromSearch(params, { brandId, sourceMode: "model_api" });
  const related = [
    { href: runLedgerHref(brandId), label: messages.monitoring.ledgerTitle },
    ...relatedLinks(t, brandId, Boolean(requested)),
  ];
  if (!parsed.success) {
    return (
      <EvidenceCanvas
        title={t("title")}
        summary={<p role="alert" className="max-w-2xl text-sm leading-7">{t("invalidScope")}</p>}
        primary={brandId ? (
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/monitoring/overview?brandId=${brandId}`} prefetch={false}>{t("clearFilters")}</Link>
          </Button>
        ) : undefined}
        relatedLabel={t("relatedEntries")}
        related={related}
      />
    );
  }

  const overview = await readEvidenceOverview(connection, session.user.id, parsed.data);
  if ("error" in overview) {
    return (
      <EvidenceCanvas
        title={t("title")}
        summary={<p role="alert" className="max-w-2xl text-sm leading-7">{te(overview.error)}</p>}
        primary={overview.error === "NOT_FOUND" ? brandsAction : undefined}
        relatedLabel={t("relatedEntries")}
        related={related}
      />
    );
  }

  const trackLabel = t(parsed.data.sourceMode === "model_api" ? "trackApi" : "trackConsumer");
  const answersHref = answerListPath("/dashboard/monitoring/answers", parsed.data, {});
  const publications = await new EvidenceDao(connection).overviewPublications(scope.ownerId, brandId);
  const baseChannelScope = overview.channelOptions.length === 1 && !parsed.data.channel
    ? { ...parsed.data, channel: overview.channelOptions[0].value }
    : parsed.data;
  const drilldownScope = {
    ...baseChannelScope,
    ...(overview.activeCondition && !parsed.data.condition ? { condition: overview.activeCondition.value } : {}),
  };
  const selectionBlocked = overview.channelSelectionRequired
    || overview.conditionSelectionRequired
    || overview.conditionNotFound;
  const showConditionSwitcher = parsed.data.sourceMode === "model_api"
    && !overview.channelSelectionRequired
    && (overview.conditionOptions.length > 1 || overview.conditionNotFound);
  const primaryIds = new Set(overview.sampleIds);
  const answersById = new Map(overview.answers.map((answer) => [answer.observationId, answer]));
  const channelNames = new Map(overview.channelOptions.map(({ value, displayName }) => [value, displayName]));
  const repeatsByQuestion = new Map<string, typeof overview.recommendationRepeats>();
  for (const group of overview.recommendationRepeats) {
    const groups = repeatsByQuestion.get(group.questionKey) ?? [];
    groups.push(group);
    repeatsByQuestion.set(group.questionKey, groups);
  }
  const canReadOriginal = canReadOriginalAnswer(scope.role, scope.isPlatformAdmin);
  const canWrite = scope.role !== null && scope.role !== "read_only";
  const fixedCoverage = overview.fixedQuestionCoverage;
  const fixedEntriesByKey = new Map(fixedCoverage.questions.map((entry) => [entry.questionKey, entry]));
  const hasFixedRoster = fixedCoverage.status === "known" && (fixedCoverage.fixedCount ?? 0) > 0;
  const questionVersions = new Map<string, Map<string, (typeof overview.answers)[number]["frozenQuestion"]>>();
  for (const answer of overview.answers) {
    if (!primaryIds.has(answer.observationId) && !answer.frozenQuestion) continue;
    const versions = questionVersions.get(answer.questionKey) ?? new Map();
    versions.set(answer.frozenQuestion?.promptSetId ?? "", answer.frozenQuestion);
    questionVersions.set(answer.questionKey, versions);
  }
  const hasSamples = overview.viewStatus !== "empty" || overview.answers.length > 0;
  const showMetrics = hasSamples || hasFixedRoster || ((parsed.data.channel !== undefined || parsed.data.condition !== undefined) && overview.coverage.status === "ready");
  const clusterByQuestion = new Map<string, string>();
  const clusterRows = overview.questionClusters.map((row, index) => {
    const label = row.cluster
      ? clusterLabel(row.cluster, t("clusterUnnamed", { index: formatNumber(locale, index + 1) }))
      : t("clusterMissing");
    for (const questionKey of row.questionKeys) clusterByQuestion.set(questionKey, label);
    return { ...row, label };
  });

  return (
    <EvidenceCanvas
      title={t("title")}
      summary={(
        <>
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("description")}</p>
          <p className="max-w-full break-words text-sm font-medium">{overview.scope.brandName}</p>
        </>
      )}
      primary={hasSamples && !selectionBlocked ? (
        <Button asChild className={actionClass}>
          <Link href={overviewScopePath("/dashboard/monitoring/answers", parsed.data)} prefetch={false}>{t("viewAnswers")}</Link>
        </Button>
      ) : undefined}
      relatedLabel={t("relatedEntries")}
      related={related}
    >
      <OverviewScopeForm
        scope={parsed.data}
        t={t}
        channelOptions={overview.channelOptions}
        conditionOptions={overview.conditionOptions}
      />

      <nav aria-label={t("viewAnswers")} className="flex min-w-0 flex-wrap gap-2">
        <Link href={answersHref} prefetch={false} className={relatedClass}>
          {t("viewTrackAnswers", { track: trackLabel })}
        </Link>
        {overview.channelOptions.map(({ value, displayName }) => (
          <Link
            key={value}
            href={answerListPath("/dashboard/monitoring/answers", { ...parsed.data, channel: value, condition: undefined }, {})}
            prefetch={false}
            className={relatedClass}
          >
            {t("viewChannelAnswers", { channel: channelVersionLabel(value, displayName, t) })}
          </Link>
        ))}
      </nav>

      {showConditionSwitcher ? (
        <section aria-label={t("conditionScopeTitle")} className="min-w-0 space-y-3 rounded-2xl border bg-card p-4">
          <h2 className="text-sm font-semibold">{t("conditionScopeTitle")}</h2>
          <nav aria-label={t("conditionScopeTitle")} className="grid min-w-0 gap-2 md:grid-cols-2">
            {overview.conditionOptions.map((option) => {
              const selected = parsed.data.condition === option.value;
              const href = overviewScopePath("/dashboard/monitoring/overview", {
                ...baseChannelScope,
                condition: option.value,
              });
              return (
                <Link
                  key={option.value}
                  href={href}
                  prefetch={false}
                  aria-current={selected ? "page" : undefined}
                  className={[
                    "flex min-h-10 min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm leading-5 break-words outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                    selected
                      ? "border-primary bg-secondary text-foreground font-medium"
                      : option.incomplete
                        ? "border-amber-300 bg-amber-50/70 text-foreground"
                        : "bg-background hover:bg-secondary/50",
                  ].join(" ")}
                >
                  <span className="min-w-0 wrap-anywhere">{conditionScopeLabel(option, t, { includeIncompleteSuffix: false })}</span>
                  {option.incomplete ? (
                    <span className="shrink-0 rounded-md border border-amber-400/70 bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                      {t("incompleteConditionBadge")}
                    </span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
        </section>
      ) : null}

      {overview.channelSelectionRequired ? (
        <p className="rounded-xl border bg-card px-4 py-3 text-sm leading-6" role="status">{t("channelSelectionRequired")}</p>
      ) : overview.conditionSelectionRequired ? (
        <p className="rounded-xl border bg-card px-4 py-3 text-sm leading-6" role="status">{t("conditionSelectionRequired")}</p>
      ) : overview.conditionNotFound ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-3 text-sm leading-6" role="status">
          <p className="min-w-0 break-words">{t("conditionNotFound")}</p>
          <Button asChild variant="outline" className={actionClass}>
            <Link href={overviewScopePath("/dashboard/monitoring/overview", { ...parsed.data, condition: undefined })} prefetch={false}>
              {t("clearConditionFilter")}
            </Link>
          </Button>
        </div>
      ) : (
        <>
          {overview.activeCondition ? (
            <div className="min-w-0 space-y-2 rounded-xl border bg-secondary/70 px-4 py-3 text-sm leading-6">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 font-medium break-words wrap-anywhere">
                  {t("activeConditionSummary", { condition: conditionScopeLabel(overview.activeCondition, t) })}
                </p>
                <Link
                  href={answerListPath("/dashboard/monitoring/answers", drilldownScope, {})}
                  prefetch={false}
                  className="inline-flex min-h-9 shrink-0 items-center rounded-md border bg-background px-3 py-1 text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {t("viewConditionAnswers")}
                </Link>
              </div>
              {overview.activeCondition.incomplete ? (
                <p className="break-words text-xs leading-5 text-amber-900">
                  {overview.activeCondition.policyMismatch ? t("policyMismatchHint") : t("incompleteConditionHint")}
                </p>
              ) : null}
            </div>
          ) : null}
          <CollectionLine
            capture={overview.collection.lastCapturedAt
              ? t("lastCapture", { time: formatDateTime(locale, new Date(overview.collection.lastCapturedAt)) })
              : t("noCapture")}
            expired={overview.collection.capabilityExpired ? t("capabilityExpired") : null}
          />
        </>
      )}

      {overview.smallSample && !selectionBlocked ? (
        <p className="break-words rounded-xl border border-dashed bg-card px-4 py-3 text-sm leading-6 text-muted-foreground" role="status">
          {t("smallSample")}
        </p>
      ) : null}

      <OverviewTrendPanel overview={overview} scope={parsed.data} params={params} locale={locale} publications={publications} t={t} />

      {selectionBlocked ? null : !showMetrics ? (
        <section className="min-w-0 rounded-2xl border border-dashed bg-card px-4 py-8 text-center sm:px-6 sm:py-10">
          <h2 className="break-words font-medium">{t("emptyTitle")}</h2>
          <p className="mx-auto mt-2 max-w-lg break-words text-sm leading-7 text-muted-foreground">{t("emptyBody")}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            {overview.nextActions.map((action) => (
              <Button key={action.id} asChild variant={action.kind === "start_monitoring" ? "default" : "outline"} className={actionClass}>
                <Link href={action.href} prefetch={false}>
                  {action.kind === "start_monitoring"
                    ? t("startMonitoring")
                    : action.kind === "view_tasks"
                      ? t("viewTasks")
                      : t("viewAnswers")}
                </Link>
              </Button>
            ))}
          </div>
        </section>
      ) : (
        <>
          <div className="grid min-w-0 gap-4 lg:grid-cols-4">
            <CoverageCard
              title={t("coverageTitle")}
              validText={overview.coverage.status === "na"
                ? (overview.coverage.reason === "no-due-slots" ? t("coverageNotDue") : t("coverageNoPlan"))
                : t("coverageValid", {
                  rate: formatRate(locale, overview.coverage.validRate),
                  valid: formatNumber(locale, overview.coverage.valid),
                  planned: formatNumber(locale, overview.coverage.planned),
                })}
              eligibleText={overview.coverage.status === "ready"
                ? t("coverageEligible", {
                  rate: formatRate(locale, overview.coverage.eligibleRate),
                  eligible: formatNumber(locale, overview.coverage.eligible),
                  planned: formatNumber(locale, overview.coverage.planned),
                })
                : (overview.searchEligibility.valid > 0
                  ? t("scopeValidEligible", {
                    valid: formatNumber(locale, overview.searchEligibility.valid),
                    eligible: formatNumber(locale, overview.searchEligibility.eligible),
                  })
                  : null)}
              counts={overview.coverage.status === "ready"
                ? t("coverageCounts", {
                  valid: formatNumber(locale, overview.coverage.valid),
                  failed: formatNumber(locale, overview.coverage.failed),
                  pending: formatNumber(locale, overview.coverage.pending),
                  paused: formatNumber(locale, overview.coverage.paused),
                })
                : null}
              network={overview.coverage.status === "ready"
                ? t("coverageNetworkUnknown", { count: formatNumber(locale, overview.coverage.networkUnknown) })
                : null}
              distribution={(() => {
                const dist = overview.coverage.status === "ready"
                  ? overview.coverage.searchDistribution
                  : overview.searchEligibility.searchDistribution;
                const total = dist.triggered + dist.notTriggered + dist.unknown;
                return total > 0
                  ? t("searchDistributionLine", {
                    triggered: formatNumber(locale, dist.triggered),
                    notTriggered: formatNumber(locale, dist.notTriggered),
                    unknown: formatNumber(locale, dist.unknown),
                  })
                  : null;
              })()}
              reasons={formatReasonList(
                t,
                locale,
                overview.coverage.status === "ready"
                  ? overview.coverage.ineligibleReasons
                  : overview.searchEligibility.ineligibleReasons,
              )}
            />
            {([
              ["mentionRate", overview.metrics.mentioned] as const,
              ["recommendRate", overview.metrics.recommended] as const,
              ["officialCiteRate", overview.metrics.officialSiteCited] as const,
              ["ownedCiteRate", overview.metrics.ownedPageCited] as const,
            ]).map(([key, metric]) => {
              const labels = metricLabels(t, locale, metric);
              const hints = metricCoverageHints(t, locale, metric, key, overview.scope.hasOfficialWebsite);
              return (
                <MetricCard
                  key={key}
                  title={t(key)}
                  metric={metric}
                  locale={locale}
                  equalWeightHint={hints.equalWeightHint}
                  coverageHint={hints.coverageHint}
                  missingHint={hints.missingHint}
                  pooledHint={t("pooledHint", {
                    rate: formatRate(locale, metric.pooled.rate),
                    num: formatNumber(locale, metric.pooled.numerator),
                    den: formatNumber(locale, metric.pooled.denominator),
                  })}
                  unknownRatioLabel={t("unknownRatio", {
                    ratio: formatRate(locale, metric.unknownRatio),
                  })}
                  judgedLabel={labels.judgedLabel}
                  citationLabel={labels.citationLabel}
                  metricNa={t("metricNa")}
                  officialNa={t("officialNa")}
                  ownedNa={t("ownedNa")}
                  citationNa={t("citationNa")}
                />
              );
            })}
          </div>

          <ClusterMetricsTable
            rows={clusterRows}
            scope={drilldownScope}
            hasOfficialWebsite={overview.scope.hasOfficialWebsite}
            fixedKnown={fixedCoverage.status === "known"}
            locale={locale}
            t={t}
          />

          <section className="min-w-0 space-y-3" aria-labelledby="overview-per-question">
            <h2 id="overview-per-question" className="break-words text-lg font-semibold">{t("perQuestion")}</h2>
            <p className="max-w-3xl break-words text-sm leading-6 text-muted-foreground">{t("perQuestionNote")}</p>
            {fixedCoverage.status === "known" && fixedCoverage.promptSetId && fixedCoverage.promptSetVersion !== null ? (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/20 bg-secondary/70 px-4 py-2.5 text-xs leading-5">
                <p className="min-w-0 break-words font-medium">
                  {t("fixedCoverageKnownBanner", {
                    version: formatNumber(locale, fixedCoverage.promptSetVersion),
                    fixed: formatNumber(locale, fixedCoverage.fixedCount ?? 0),
                  })}
                </p>
                <Link
                  href={`/dashboard/brands/${encodeURIComponent(overview.scope.brandId)}/questions?version=${encodeURIComponent(fixedCoverage.promptSetId)}`}
                  prefetch={false}
                  className="inline-flex min-h-9 shrink-0 items-center rounded-md border bg-background px-3 py-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {t("viewFrozenPromptSet")}
                </Link>
              </div>
            ) : fixedCoverage.status === "unknown" ? (
              <p role="status" className="break-words rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-2.5 text-xs leading-5 text-amber-900">
                {fixedCoverageHint(t, fixedCoverage.reason)}
              </p>
            ) : null}
            <div
              id="overview-question-table"
              role="region"
              aria-labelledby="overview-per-question"
              tabIndex={0}
              className="max-w-full min-w-0 overflow-x-auto rounded-2xl border bg-card focus-visible:outline-2 focus-visible:outline-ring"
            >
              <table className="min-w-full text-left text-sm">
                <thead className="bg-secondary/50 text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium whitespace-nowrap">{t("question")}</th>
                    {(["mentionRate", "recommendRate", "officialCiteRate", "ownedCiteRate"] as const).map((label) => (
                      <th key={label} scope="col" className="px-4 py-3 font-medium whitespace-nowrap">{t(label)}</th>
                    ))}
                    <th scope="col" className="px-4 py-3 font-medium whitespace-nowrap">{t("cluster")}</th>
                    <th scope="col" className="px-4 py-3 font-medium whitespace-nowrap">{t("answersTitle")}</th>
                  </tr>
                </thead>
                <tbody>
                  {questionMetricRows(overview.metrics).map((row) => {
                    const entry = fixedEntriesByKey.get(row.questionKey);
                    const versions = [...(questionVersions.get(row.questionKey)?.values() ?? [])]
                      .sort((a, b) => (a?.version ?? Infinity) - (b?.version ?? Infinity));
                    const missingHref = entry?.sourceRunId
                      ? `/dashboard/monitoring/runs/${encodeURIComponent(entry.sourceRunId)}?brandId=${encodeURIComponent(overview.scope.brandId)}${entry.sourceSlotId ? `#slot-${encodeURIComponent(entry.sourceSlotId)}` : ""}`
                      : entry?.sourcePlanId && entry?.sourceWindowId
                        ? `/dashboard/monitoring/plans?planId=${encodeURIComponent(entry.sourcePlanId)}&windowId=${encodeURIComponent(entry.sourceWindowId)}&brandId=${encodeURIComponent(overview.scope.brandId)}`
                        : parsed.data.sourceMode === "consumer_ui" && canWrite
                          ? `/dashboard/monitoring/capture?brandId=${encodeURIComponent(overview.scope.brandId)}`
                          : `/dashboard/monitoring/plans?brandId=${encodeURIComponent(overview.scope.brandId)}`;
                    const missingLinkLabel = entry?.sourceRunId
                      ? t(canWrite ? "openSourceRun" : "openSourceRunSummary")
                      : entry?.sourcePlanId && entry?.sourceWindowId
                        ? t("openPlanWindow")
                        : parsed.data.sourceMode === "consumer_ui" && canWrite
                          ? t("openCaptureToBackfill")
                          : t("openPlansForMissing");
                    return (
                      <tr key={row.questionKey} className={["border-t", entry?.missingReason ? "bg-amber-50/40" : ""].join(" ")}>
                        <th scope="row" className="min-w-48 wrap-anywhere px-4 py-3 text-left font-normal">{row.questionText}</th>
                        {(["mentioned", "recommended", "officialSiteCited", "ownedPageCited"] as MetricKind[]).map((kind) => {
                          const cell = row.cells[kind];
                          const formatted = formatQuestionCell(
                            locale,
                            cell,
                            t("perQuestionUnknown", { count: formatNumber(locale, cell.unknown) }),
                          );
                          const cellReason = cell.denominator === 0
                            ? (kind === "officialSiteCited" && !overview.scope.hasOfficialWebsite
                              ? t("officialCellNa")
                              : entry?.metricReasons[kind]
                                ? missingReasonText(t, entry.metricReasons[kind]!)
                                : null)
                            : null;
                          return (
                            <td key={kind} className="px-4 py-3 whitespace-nowrap tabular-nums">
                              <span>{formatted.value}</span>
                              {cellReason ? (
                                <span className="mt-1 block text-xs leading-5 text-amber-900">{cellReason}</span>
                              ) : null}
                              {formatted.unknownLabel ? (
                                <span className="mt-1 block text-xs leading-5 text-muted-foreground">{formatted.unknownLabel}</span>
                              ) : null}
                            </td>
                          );
                        })}
                        <td className="min-w-32 px-4 py-3 wrap-anywhere">{clusterByQuestion.get(row.questionKey)}</td>
                        <td className="min-w-44 px-4 py-3">
                          {versions.length > 0 ? (
                            <ul className="space-y-1">
                              {versions.map((frozenQuestion) => frozenQuestion ? (
                                <li key={frozenQuestion.promptSetId}>
                                  <Link
                                    href={answerListPath("/dashboard/monitoring/answers", drilldownScope, { frozenQuestion })}
                                    prefetch={false}
                                    className="inline-flex min-h-10 items-center rounded-sm text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    {t("viewFrozenQuestionAnswers", { version: formatNumber(locale, frozenQuestion.version) })}
                                  </Link>
                                </li>
                              ) : (
                                <li key="legacy" className="text-xs text-muted-foreground">{t("frozenQuestionUnavailable")}</li>
                              ))}
                            </ul>
                          ) : null}
                          {entry?.missingReason ? (
                            <div className={versions.length > 0 ? "mt-2 space-y-1" : "space-y-1"}>
                              <span className="inline-flex items-center rounded-md border border-amber-400/70 bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                                {t("perQuestionMissingLabel", { reason: missingReasonText(t, entry.missingReason) })}
                              </span>
                              <div>
                                <Link
                                  href={missingHref}
                                  prefetch={false}
                                  className="inline-flex min-h-9 items-center rounded-sm text-xs font-medium text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  {missingLinkLabel}
                                </Link>
                              </div>
                            </div>
                          ) : null}
                          {parsed.data.sourceMode === "model_api" ? (
                            <QuestionRecommendationRepeats
                              groups={repeatsByQuestion.get(row.questionKey) ?? []}
                              overviewScope={drilldownScope}
                              answersById={answersById}
                              channels={channelNames}
                              canReadOriginal={canReadOriginal}
                              locale={locale}
                              t={t}
                              te={te}
                            />
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <section className="min-w-0 space-y-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <h2 className="break-words text-lg font-semibold">{t("suggestions")}</h2>
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/optimization?brandId=${overview.scope.brandId}`} prefetch={false}>
              {t("viewTasks")}
            </Link>
          </Button>
        </div>
        <TaskSummaryList items={overview.suggestions} messages={labels} empty={t("suggestionsEmpty")} />
      </section>

      <section className="min-w-0 space-y-3">
        <h2 className="break-words text-lg font-semibold">{t("activeTasks")}</h2>
        <TaskSummaryList items={overview.activeTasks} messages={labels} empty={t("activeTasksEmpty")} />
      </section>
    </EvidenceCanvas>
  );
}
