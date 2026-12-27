import type { ReactNode } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime, statisticsTimeZone } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import { authorizeBrandActor, workspaceBrandViewer } from "@/features/team-access/brand-scope";
import { authorizePlatformAdmin } from "@/features/team-access/platform-role";
import { interventionsPath, observationsPath, retestHref } from "@/features/formal-retest/workspace";
import { feedbackHref, leadsPath, qualityPath, suggestionsPath } from "@/features/business-feedback/workspace";
import { brandIdSchema } from "@/features/brands/contracts";
import { brandIntakeOrigin } from "@/features/brands/intake";
import { ApplyMockRetestButton } from "@/features/functional-mock/run-buttons";
import { Button } from "@/components/ui/button";
import { ContentDao } from "@/features/content/dao";
import { canReadOriginalAnswer } from "@/features/evidence/commands";
import { SamplingProtocolDao } from "@/features/monitoring/protocol-dao";
import { isTimeZone } from "@/features/sampling-plans/due-window";
import { generateSavedSnapshotAction, reviseSavedSnapshotAction, saveReportDecisionAction } from "./actions";
import { businessFeedbackLines } from "./business-feedback";
import { presentSnapshotCost } from "./cost-copy";
import { listBrandDecisions, listReports, readFocusedSnapshot, readSnapshotSamples, snapshotViews, type ReportDecisionView, type SnapshotCostView, type SnapshotExclusion, type SnapshotSourceView, type SnapshotView } from "./commands";
import { reportDecisionActions, type ReportDecisionAction } from "./contracts";
import { conclusionSentence, executionSentence, verificationLabel, visitSentences } from "./reading";
import { ComparisonSummaryDetail, SnapshotLimitationsBlock, SnapshotScopeMeta } from "./comparison-summary-section";
import { PrintButton } from "./print-button";
import { PublicationSelection, RetestMonitoringLink, TodoPrefillLink, type ComparisonPrefill } from "./publication-selection";
import { ReportEntryPanel, type ReportPublicationOption } from "./report-entry-panel";
import { readSavedComparison, suggestPublicationWindows } from "./window-observations";
import { m0StageGate } from "./m0-stage-gate";
import { snapshotMetricLabels } from "./snapshot";
import { sampleWindowLabels, snapshotReadHref, snapshotSamplesHref, SnapshotDenominators, SnapshotSampleResults } from "./snapshot-sample-section";
import { snapshotSampleSelection } from "./snapshot-samples";
import { snapshotMetrics, type SnapshotMetric } from "./snapshot-comparisons";
import type { ReportError } from "./contracts";
import type { ReportSnapshotRow } from "./dao";

const actionClass = "h-auto max-w-full whitespace-normal";
const emptyClass = "rounded-2xl border border-dashed bg-card px-4 py-5 text-sm leading-6 text-muted-foreground";
const itemClass = "min-w-0 rounded-2xl border bg-card px-4 py-4 text-sm";
const relatedClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 break-words whitespace-normal outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const todoOutlineLinkClass = "inline-flex min-h-10 min-w-0 max-w-full items-center justify-center rounded-lg border border-input bg-background px-3 py-2 text-center text-sm font-medium leading-5 whitespace-normal break-words outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export async function generateMetadata() {
  const t = await getTranslator("reports");
  return { title: t("title"), robots: { index: false, follow: false } };
}

function relatedLinks(
  t: Awaited<ReturnType<typeof getTranslator<"reports">>>,
  brandId?: string,
  includeExplicitBrand = false,
) {
  const brandQuery = brandId && includeExplicitBrand ? `?brandId=${encodeURIComponent(brandId)}` : "";
  return [
    { href: retestHref(observationsPath, brandId), label: t("openObservations") },
    { href: retestHref(interventionsPath, brandId), label: t("openInterventions") },
    { href: feedbackHref(leadsPath, brandId), label: t("openLeads") },
    { href: feedbackHref(qualityPath, brandId), label: t("openLeadQuality") },
    { href: feedbackHref(suggestionsPath, brandId), label: t("openLeadSuggestions") },
    { href: `/dashboard/reports/shares${brandQuery}`, label: t("openShares") },
    { href: `/dashboard/reports/connector-events${brandQuery}`, label: t("openConnectorEvents") },
    { href: `/dashboard/reports/crawler-visits${brandQuery}`, label: t("openCrawlerVisits") },
  ] as const;
}

function SnapshotBusinessLines({
  brandId,
  view,
  locale,
  t,
}: {
  brandId: string;
  view: SnapshotView["business"] | undefined;
  locale: Locale;
  t: Awaited<ReturnType<typeof getTranslator<"reports">>>;
}) {
  if (!view || view.state === "unavailable") {
    return <p className="break-words leading-6 text-muted-foreground">{t("businessUnavailable")}</p>;
  }
  if (view.state === "absent") {
    return <p className="break-words leading-6 text-muted-foreground">{t("businessAbsent")}</p>;
  }
  return (
    <div className="space-y-1 break-words">
      {businessFeedbackLines(locale, view.feedback).map((line) => (
        <p key={line} className="leading-6 text-muted-foreground">{line}</p>
      ))}
      {view.feedback.lead_feedback?.records.length ? (
        <details>
          <summary className="cursor-pointer py-2 font-medium">{t("businessLeadRecords")}</summary>
          <ul className="space-y-1">
            {view.feedback.lead_feedback.records.map(({ leadId, feedbackId }, index) => (
              <li key={feedbackId}>
                <Link className="inline-flex min-h-10 items-center underline underline-offset-4"
                  href={`/dashboard/reports/leads?brandId=${brandId}&leadId=${leadId}&feedbackId=${feedbackId}#lead-record`}>
                  {t("businessLeadRecord", { number: new Intl.NumberFormat(locale).format(index + 1) })}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function SnapshotCostLines({
  view,
  locale,
  unavailable,
  absent,
}: {
  view: SnapshotCostView | undefined;
  locale: Locale;
  unavailable: string;
  absent: string;
}) {
  if (!view || view.state === "unavailable") {
    return <p className="mt-2 break-words text-muted-foreground">{unavailable}</p>;
  }
  if (view.state === "absent") {
    return <p className="mt-2 break-words text-muted-foreground">{absent}</p>;
  }
  const lines = presentSnapshotCost(locale, view.cost, view.labor);
  return (
    <div className="mt-2 space-y-1 break-words text-muted-foreground">
      <p>{lines.known}</p>
      <p>{lines.pending}</p>
      {lines.reason ? <p>{lines.reason}</p> : null}
      <p>{lines.labor}</p>
      <p>{lines.laborReason}</p>
    </div>
  );
}

const exclusionReason = {
  modified: "comparisonReason_modified",
  missing_side: "comparisonReason_missing_side",
  not_judgable: "comparisonReason_not_judgable",
  brand_question: "comparisonReason_brand_question",
  scope_mismatch: "comparisonReason_scope_mismatch",
} as const;

function SnapshotExclusions({
  excluded,
  t,
}: {
  excluded: readonly SnapshotExclusion[];
  t: Awaited<ReturnType<typeof getTranslator<"reports">>>;
}) {
  if (excluded.length === 0) return null;
  return (
    <div role="region" aria-label={t("excludedHeading")} className="mt-3 break-words">
      <p className="font-medium">{t("excludedHeading")}</p>
      <ul className="mt-1 space-y-1 text-muted-foreground">
        {excluded.map((item) => {
          const changes = item.conditionChanges?.length
            ? ` (${item.conditionChanges.map((code) => t(`comparisonReason_${code}` as Parameters<typeof t>[0])).join(" / ")})`
            : "";
          return (
            <li key={`${item.queryId}:${item.reason}:${item.conditionChanges?.join(",") ?? ""}`} className="[overflow-wrap:anywhere]">
              {t("excludedLine", { query: item.queryId, reason: `${t(exclusionReason[item.reason])}${changes}` })}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function SnapshotStatus({
  snapshot, view, canWrite, t,
}: {
  snapshot: ReportSnapshotRow & { legacyLoopClaimed?: boolean };
  view?: SnapshotView;
  canWrite: boolean;
  t: Awaited<ReturnType<typeof getTranslator<"reports">>>;
}) {
  const { brandId, grade, status, intent } = snapshot;
  const comparable = view?.summary?.comparisons?.filter((metric) => metric.grade === "exploratory").length;
  const historical = status === "superseded";
  const insufficient = grade === "incomparable";
  const legacy = snapshot.legacyLoopClaimed || view?.summary?.legacyLoopClaimed;
  const adjustHref = `/dashboard/reports?brandId=${encodeURIComponent(brandId)}#comparison-heading`;
  const stages = [
    [t("stagePublication"), view?.execution.state === "verified" ? t(verificationLabel[view.execution.publication.verification])
      : view?.execution.state === "diagnostic" ? t("publicationNoEffective") : t("stageUnknown")],
    [t("stageComparison"), historical ? t("summaryStatusSuperseded") : t("stageSaved")],
    [t("stageResult"), insufficient ? t("stageIncomparable")
      : comparable ? t("stageQualified", { count: comparable }) : t("summaryGradeExploratory")],
    [t("stageTodo"), !view ? t("stageUnknown") : !view.settledTodo ? t("stageUnsettled")
      : historical || insufficient ? t("stageHistorical") : t("stageSettled")],
  ];
  return (
    <div className="mt-3 space-y-2">
      <dl className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" data-report-stages="">
        {stages.map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-lg border bg-muted/30 p-3 [overflow-wrap:anywhere]">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {insufficient ? (
        <p role="note" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
          {t(legacy ? "summaryLegacyIncomparableLoopNotice" : "stageInsufficient")}
        </p>
      ) : null}
      {intent === "diagnostic" ? <p className="text-muted-foreground">{t("stageDiagnostic")}</p> : null}
      {view?.revision ? (
        <Link className={relatedClass} href={snapshotReadHref(brandId, view.revision.id)} prefetch={false}>
          {t("stageRevision", { grade: view.revision.grade })}
        </Link>
      ) : null}
      {insufficient && !historical && canWrite ? (
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button asChild className={actionClass}><a href={adjustHref}>{t("stageAdjust")}</a></Button>
          <Link className={relatedClass} href={`/dashboard/monitoring/capture?brandId=${brandId}`} prefetch={false}>{t("stageCapture")}</Link>
          <Link className={relatedClass} href={`/dashboard/monitoring/answers?brandId=${brandId}`} prefetch={false}>{t("stageAnswers")}</Link>
        </div>
      ) : null}
    </div>
  );
}

function SnapshotSourceNote({
  source,
  t,
}: {
  source: SnapshotSourceView | undefined;
  t: Awaited<ReturnType<typeof getTranslator<"reports">>>;
}) {
  if (!source?.sourceMissing) return null;
  let text = t("snapshotSourceMissing");
  if (source.missingObservationCount === 1) {
    text = t("snapshotSourceMissingCountOne", { count: source.missingObservationCount });
  } else if (source.missingObservationCount > 1) {
    text = t("snapshotSourceMissingCount", { count: source.missingObservationCount });
  }
  return <p className="mt-2 break-words leading-6" role="note">{text}</p>;
}

function SnapshotMetrics({ view, locale, t }: {
  view: SnapshotView | undefined;
  locale: Locale;
  t: Awaited<ReturnType<typeof getTranslator<"reports">>>;
}) {
  if (view?.comparisons) {
    const comparisons = view.comparisons;
    const summaryByMetric = new Map(view.summary?.comparisons?.map((block) => [block.metric, block]) ?? []);
    const percent = new Intl.NumberFormat(locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const points = new Intl.NumberFormat(locale, { signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const formatRate = (value: number | null) => (value === null ? "N/A" : percent.format(value));
    const formatDelta = (value: number | null) => (value === null ? "N/A" : `${points.format(value)}pp`);
    return (
      <dl className="space-y-2 break-words">
        {snapshotMetrics.map((metric) => {
          const { common_query_count, delta_pp } = comparisons[metric];
          const detail = summaryByMetric.get(metric);
          const label = t(snapshotMetricLabels[metric]);
          return (
            <div key={metric} role="group" aria-label={label} className="min-w-0">
              <div className="flex flex-wrap gap-x-2">
                <dt>{label}</dt>
                <dd className="text-muted-foreground tabular-nums">
                  {t(common_query_count === 1 ? "snapshotMetricCountOne" : "snapshotMetricCount", {
                    common: common_query_count, delta: delta_pp === null ? "N/A" : `${points.format(delta_pp)}pp`,
                  })}
                </dd>
              </div>
              {detail ? (
                <div className="space-y-0.5 text-xs leading-5 text-muted-foreground tabular-nums print:text-neutral-700">
                  <p>{t("comparisonCounts", {
                    common: detail.commonQueryCount,
                    frozen: detail.frozenQueryCount,
                    before: detail.beforeSampleCount,
                    after: detail.afterSampleCount,
                  })}</p>
                  <p>{t("comparisonValues", {
                    before: formatRate(detail.before),
                    after: formatRate(detail.after),
                    delta: formatDelta(detail.deltaPp),
                  })}</p>
                  <p>{t(detail.reason ? "comparisonInsufficient" : "comparisonExploratory")}</p>
                </div>
              ) : null}
              <p className="break-words leading-6 text-muted-foreground">
                {conclusionSentence(locale, view.conclusions[metric] ?? "missing")}
              </p>
            </div>
          );
        })}
      </dl>
    );
  }
  const label = view?.metric && Object.hasOwn(snapshotMetricLabels, view.metric)
    ? t(snapshotMetricLabels[view.metric as SnapshotMetric])
    : view?.metric;
  return (
    <div className="space-y-1">
      {label ? <p className="break-words text-muted-foreground">{t("snapshotLegacyMetric", { metric: label })}</p> : null}
      <p className="break-words leading-6 text-muted-foreground">{t("visibilityAbsent")}</p>
    </div>
  );
}

function SnapshotReading({
  id,
  brandId,
  view,
  locale,
  t,
}: {
  id: string;
  brandId: string;
  view: SnapshotView | undefined;
  locale: Locale;
  t: Awaited<ReturnType<typeof getTranslator<"reports">>>;
}) {
  const execution = view?.execution ?? { state: "unavailable" as const };
  const visits = view?.visits ?? { state: "unavailable" as const };
  return (
    <div className="mt-3 space-y-4">
      <section aria-labelledby={`${id}-execution`} className="min-w-0 space-y-1">
        <h3 id={`${id}-execution`} className="font-medium">{t("layerExecution")}</h3>
        <p className="break-words leading-6 text-muted-foreground">{executionSentence(locale, execution)}</p>
      </section>
      <section aria-labelledby={`${id}-visibility`} className="min-w-0 space-y-1">
        <h3 id={`${id}-visibility`} className="font-medium">{t("layerVisibility")}</h3>
        <SnapshotMetrics view={view} locale={locale} t={t} />
        <SnapshotExclusions excluded={view?.excluded ?? []} t={t} />
      </section>
      <section aria-labelledby={`${id}-visits`} className="min-w-0 space-y-1">
        <h3 id={`${id}-visits`} className="font-medium">{t("layerVisits")}</h3>
        {visitSentences(locale, visits).map((line) => (
          <p key={line} className="break-words leading-6 text-muted-foreground">{line}</p>
        ))}
      </section>
      <section aria-labelledby={`${id}-feedback`} className="min-w-0 space-y-1">
        <h3 id={`${id}-feedback`} className="font-medium">{t("businessHeading")}</h3>
        <SnapshotBusinessLines brandId={brandId} view={view?.business} locale={locale} t={t} />
      </section>
    </div>
  );
}

const decisionActionLabel: Record<ReportDecisionAction, "decisionContinueContent" | "decisionSupplementEvidence" | "decisionContinueObservation" | "decisionStop"> = {
  continue_content: "decisionContinueContent",
  supplement_evidence: "decisionSupplementEvidence",
  continue_observation: "decisionContinueObservation",
  stop: "decisionStop",
};

function SnapshotDecision({
  rows,
  canSave,
  brandId,
  snapshotId,
  t,
}: {
  rows: readonly ReportDecisionView[];
  canSave: boolean;
  brandId: string;
  snapshotId: string;
  t: Awaited<ReturnType<typeof getTranslator<"reports">>>;
}) {
  if (!canSave && rows.length === 0) return null;
  return (
    <div className="mt-3 min-w-0 space-y-2">
      <h3 className="font-medium">{t("decisionHeading")}</h3>
      {rows.length === 0 ? (
        <p className="break-words leading-6 text-muted-foreground">{t("decisionEmpty")}</p>
      ) : (
        <ol className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="min-w-0 break-all leading-6 text-muted-foreground">
              {t("decisionRecord", {
                action: t(decisionActionLabel[row.action]),
                time: row.decidedAt,
                decider: row.decidedBy,
              })}
            </li>
          ))}
        </ol>
      )}
      {canSave ? (
        <form action={saveReportDecisionAction} className="space-y-2 print:hidden">
          <input type="hidden" name="brandId" value={brandId} />
          <input type="hidden" name="snapshotId" value={snapshotId} />
          <fieldset className="min-w-0 space-y-2">
            <legend className="text-sm leading-6 text-muted-foreground">{t("decisionHint")}</legend>
            {reportDecisionActions.map((action) => (
              <label key={action} className="flex min-h-10 items-start gap-2 break-words">
                <input className="mt-1" type="radio" name="action" value={action} required />
                <span>{t(decisionActionLabel[action])}</span>
              </label>
            ))}
          </fieldset>
          <Button type="submit" variant="outline" className={actionClass}>{t("decisionSave")}</Button>
        </form>
      ) : null}
    </div>
  );
}

function nextSnapshot(snapshots: readonly ReportSnapshotRow[]) {
  const current = snapshots.find((item) => item.status === "created");
  if (current) return { kind: "current" as const, snapshot: current };
  if (snapshots.length > 0) return { kind: "history" as const, snapshot: null };
  return { kind: "empty" as const, snapshot: null };
}

function ReportCanvas({
  title,
  summary,
  primary,
  relatedLabel,
  monitoringLink,
  related,
  children,
}: {
  title: string;
  summary?: ReactNode;
  primary?: ReactNode;
  relatedLabel: string;
  monitoringLink?: ReactNode;
  related: ReadonlyArray<{ href: string; label: string }>;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0 max-w-full space-y-8">
      <header className="min-w-0 space-y-3">
        <h1 className="break-words text-2xl font-semibold tracking-tight">{title}</h1>
        {summary}
        {primary}
        <nav aria-label={relatedLabel} className="flex min-w-0 flex-wrap gap-2 print:hidden">
          {monitoringLink}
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

export default async function ReportsListPage({
  searchParams,
}: {
  searchParams: Promise<{ brandId?: string | string[]; publicationId?: string; snapshotId?: string | string[]; error?: string; notice?: string;
    metric?: string; question?: string; window?: string; prefill?: string; track?: string; timezone?: string }>;
}) {
  const session = await requireSession();
  const t = await getTranslator("reports");
  const locale = await getLocale();
  const params = await searchParams;
  const actionError = params.error === "INVALID_INPUT" || params.error === "LOOP_NOT_READY" || params.error === "CONFLICT"
    || params.error === "NOT_FOUND" || params.error === "SERVICE_UNAVAILABLE" || params.error === "WINDOW_NOT_DUE"
    || params.error === "FORBIDDEN" || params.error === "NO_COMPARISON"
    || params.error === "WINDOWS_NOT_ORDERED" || params.error === "WINDOWS_MISSING_ANSWERS"
    || params.error === "SNAPSHOT_MEMBERSHIP_UNAVAILABLE"
    || params.error === "BEFORE_WINDOW_AFTER_EFFECTIVE" || params.error === "AFTER_WINDOW_BEFORE_EFFECTIVE"
    ? params.error
    : null;
  const connection = getConnection();
  if (params.metric !== undefined || params.question !== undefined || params.window !== undefined) {
    const selection = snapshotSampleSelection.safeParse(params);
    if (!selection.success) notFound();
    const { brandId, snapshotId, metric, question, window } = selection.data;
    const result = await readSnapshotSamples(connection, session.user.id, selection.data).catch(() => {
      console.error("report-snapshot-samples-read-failed", { brandId });
      return { error: "SERVICE_UNAVAILABLE" as const };
    });
    if ("error" in result && result.error === "NOT_FOUND") notFound();
    return (
      <ReportCanvas
        title={t("snapshotSamplesTitle")}
        summary={"error" in result ? <p role="alert">{t("snapshotSamplesUnavailable")}</p> : (
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {t(snapshotMetricLabels[metric])} · {t(sampleWindowLabels[window])} · {t("comparisonQuestion")} {question}
          </p>
        )}
        primary={(
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button asChild variant="outline" className={actionClass}>
              <a href={`${snapshotReadHref(brandId, snapshotId)}#snapshot-denominators`}>{t("snapshotSamplesBack")}</a>
            </Button>
            {"error" in result ? (
              <Button asChild className={actionClass}>
                <a href={snapshotSamplesHref(selection.data)}>{t("reload")}</a>
              </Button>
            ) : null}
          </div>
        )}
        relatedLabel={t("relatedEntries")}
        related={[]}
      >
        {"error" in result ? null : <SnapshotSampleResults result={result} t={t} />}
      </ReportCanvas>
    );
  }
  const requestedBrand = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  const reportsHref = requestedBrand
    ? `/dashboard/reports?brandId=${encodeURIComponent(requestedBrand)}`
    : "/dashboard/reports";

  if (params.snapshotId !== undefined) {
    const focused = await readFocusedSnapshot(connection, session.user.id, {
      brandId: params.brandId, snapshotId: params.snapshotId,
    }).catch(() => {
      console.error("reports-focused-read-failed");
      return { error: "SERVICE_UNAVAILABLE" as const };
    });
    const backToReports = (
      <Button asChild variant="outline" className={actionClass}>
        <Link href={reportsHref} prefetch={false}>{t("backAllReports")}</Link>
      </Button>
    );
    if ("error" in focused) {
      const code = focused.error;
      const retryHref = typeof params.snapshotId === "string"
        ? `${reportsHref}${requestedBrand ? "&" : "?"}snapshotId=${encodeURIComponent(params.snapshotId)}`
        : reportsHref;
      return (
        <ReportCanvas
          title={t("summaryTitle")}
          summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{code === "SERVICE_UNAVAILABLE" ? t("reportsUnavailable") : t(code)}</p>}
          primary={(
            <div className="flex flex-wrap gap-2 print:hidden">
              {backToReports}
              {code === "SERVICE_UNAVAILABLE" ? (
                <Button asChild className={actionClass}><a href={retryHref}>{t("reload")}</a></Button>
              ) : null}
            </div>
          )}
          relatedLabel={t("relatedEntries")}
          related={[]}
        />
      );
    }
    const { scope, snapshot: requestedSnapshot, view: focusedView, decisions } = focused;
    const { brandId } = scope;
    const [canWriteFocused, canBrandDownload, isAdmin] = await Promise.all([
      authorizeBrandActor(connection, session.user.id, brandId, "write").then(Boolean),
      authorizeBrandActor(connection, session.user.id, brandId, "download").then(Boolean),
      authorizePlatformAdmin(connection, session.user.id).then(Boolean),
    ]);
    const canDownload = canBrandDownload || isAdmin;
    const focusedSummary = focusedView?.summary;
    const createdAt = new Date(requestedSnapshot.createdAt);
    const createdAtLabel = Number.isNaN(createdAt.getTime())
      ? requestedSnapshot.createdAt
      : `${formatDateTime(locale, createdAt, "UTC")} UTC`;
    return (
      <ReportCanvas
        title={t("summaryTitle")}
        summary={(
          <div className="max-w-2xl space-y-2">
            <p className="break-words text-sm leading-7 text-muted-foreground print:text-neutral-700">
              {t("summaryImmutableNotice")}
            </p>
            <p className="break-words text-sm leading-6 text-muted-foreground">
              {t("snapshotLine", {
                grade: requestedSnapshot.grade,
                intent: requestedSnapshot.intent,
                loop: requestedSnapshot.loopCompleted ? t("loopYes") : t("loopNo"),
              })}
              {" · "}
              {t("snapshotStatus", { status: requestedSnapshot.status })}
            </p>
          </div>
        )}
        primary={(
          <div className="flex flex-wrap gap-2 print:hidden">
            {backToReports}
            <PrintButton label={t("printSummary")} />
            {canDownload ? (
              <>
                <Button asChild className={actionClass}>
                  <a href={`/api/reports/snapshots/${requestedSnapshot.id}?format=summary-md`}>{t("exportSummaryMd")}</a>
                </Button>
                <Button asChild variant="outline" className={actionClass}>
                  <a href={`/api/reports/snapshots/${requestedSnapshot.id}?format=summary-html`}>{t("exportSummaryHtml")}</a>
                </Button>
                <Button asChild variant="outline" className={actionClass}>
                  <a href={`/api/reports/snapshots/${requestedSnapshot.id}?format=json`}>{t("downloadJson")}</a>
                </Button>
                <Button asChild variant="outline" className={actionClass}>
                  <a href={`/api/reports/snapshots/${requestedSnapshot.id}?format=html`}>{t("downloadHtml")}</a>
                </Button>
              </>
            ) : null}
          </div>
        )}
        relatedLabel={t("relatedEntries")}
        monitoringLink={canWriteFocused ? <RetestMonitoringLink brandId={brandId} label={t("openMonitoringNew")} className={relatedClass} /> : undefined}
        related={relatedLinks(t, brandId, Boolean(requestedBrand))}
      >
        <article className="min-w-0 space-y-4 rounded-2xl border bg-card p-5 text-sm print:border-0 print:p-0">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            {focusedSummary ? (
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-muted-foreground print:text-neutral-600">{t("summaryBrand")}</dt>
                <dd className="[overflow-wrap:anywhere]">{focusedSummary.brandName}</dd>
              </div>
            ) : null}
            <div className="min-w-0">
              <dt className="text-muted-foreground print:text-neutral-600">{t("summarySnapshotId")}</dt>
              <dd className="[overflow-wrap:anywhere]">{requestedSnapshot.id}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground print:text-neutral-600">{t("summaryCreatedAt")}</dt>
              <dd className="tabular-nums [overflow-wrap:anywhere]">
                <time dateTime={requestedSnapshot.createdAt}>{createdAtLabel}</time>
              </dd>
            </div>
          </dl>
          <SnapshotStatus snapshot={requestedSnapshot} view={focusedView} canWrite={canWriteFocused} t={t} />
          <SnapshotSourceNote source={focusedView?.source} t={t} />
          {focusedSummary ? (
            <ComparisonSummaryDetail summary={focusedSummary} locale={locale} t={t} />
          ) : (
            <SnapshotReading id={requestedSnapshot.id} brandId={brandId} view={focusedView} locale={locale} t={t} />
          )}
          {focusedView?.questions && canReadOriginalAnswer(scope.role, scope.isPlatformAdmin) ? (
            <SnapshotDenominators brandId={brandId} snapshotId={requestedSnapshot.id} metrics={focusedView.questions} t={t} />
          ) : null}
          <SnapshotExclusions excluded={focusedView?.excluded ?? []} t={t} />
          <SnapshotDecision
            rows={decisions}
            canSave={false}
            brandId={brandId}
            snapshotId={requestedSnapshot.id}
            t={t}
          />
        </article>
      </ReportCanvas>
    );
  }

  const scope = await workspaceBrandViewer(connection, session.user.id, requestedBrand);
  const brandsAction = (
    <Button asChild className={actionClass}>
      <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
    </Button>
  );
  const reloadAction = (
    <Button asChild className={actionClass}>
      <a href={reportsHref}>{t("reload")}</a>
    </Button>
  );

  if (!scope) {
    return (
      <ReportCanvas
        title={t("title")}
        summary={<p role={requestedBrand ? "alert" : undefined} className="max-w-2xl break-words text-sm leading-7 text-muted-foreground">{requestedBrand ? t("NOT_FOUND") : t("noBrand")}</p>}
        primary={brandsAction}
        relatedLabel={t("relatedEntries")}
        related={relatedLinks(t)}
      />
    );
  }
  const brandId = scope.brandId;

  let result: Awaited<ReturnType<typeof listReports>> | { error: ReportError };
  try {
    result = await listReports(connection, session.user.id, brandId);
  } catch {
    console.error("reports-read-failed", { brandId });
    result = { error: "SERVICE_UNAVAILABLE" };
  }
  let views = new Map<string, SnapshotView>();
  if (!("error" in result)) {
    try {
      views = await snapshotViews(connection, scope.ownerId, result.snapshots);
    } catch {
      console.error("reports-snapshot-read-failed", { brandId });
    }
  }
  const mockLane = brandIntakeOrigin(await headers())?.mode === "mock";
  const mockGate = m0StageGate({
    realBrand: false,
    officialAnswers: 0,
    consumerAnswers: 0,
    independentCompletions: 0,
  });
  const mockGateLabels: Record<string, string> = {
    real_brand: t("mockGateMissRealBrand"),
    official_api: t("mockGateMissOfficial"),
    consumer_manual: t("mockGateMissConsumer"),
    walkthrough: t("mockGateMissWalkthrough"),
  };
  if ("error" in result && result.error) {
    const code = result.error;
    return (
      <ReportCanvas
        title={t("title")}
        summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{code === "SERVICE_UNAVAILABLE" ? t("reportsUnavailable") : t(code)}</p>}
        primary={code === "NOT_FOUND" ? brandsAction : reloadAction}
        relatedLabel={t("relatedEntries")}
        related={relatedLinks(t)}
      />
    );
  }

  const [canWrite, canBrandDownload, isAdmin] = await Promise.all([
    authorizeBrandActor(connection, session.user.id, brandId, "write").then(Boolean),
    authorizeBrandActor(connection, session.user.id, brandId, "download").then(Boolean),
    authorizePlatformAdmin(connection, session.user.id).then(Boolean),
  ]);
  const canDownload = canBrandDownload || isAdmin;
  let publications: ReportPublicationOption[] = [];
  let publicationTimeZone: string | null = null;
  if (canWrite) {
    const protocol = new SamplingProtocolDao(connection).latestFrozenForBrand(scope.ownerId, brandId)
      .then((frozen) => frozen && isTimeZone(frozen.timezone) ? frozen.timezone : statisticsTimeZone)
      .catch(() => {
        console.error("reports-publication-timezone-read-failed", { brandId });
        return null;
      });
    try {
      const dao = new ContentDao(connection);
      const rows = await dao.listPublicationsForBrand(scope.ownerId, brandId, 20);
      const requestedPublication = brandIdSchema.safeParse(params.publicationId);
      if (requestedPublication.success && !rows.some((item) => item.id === requestedPublication.data)) {
        const row = await dao.getPublication(scope.ownerId, requestedPublication.data);
        if (row?.brandId === brandId) rows.unshift(row);
      }
      publications = rows.map((item) => ({ id: item.id, status: item.status, effectiveAt: item.effectiveAt }));
      for (const todo of result.todos) {
        const pub = todo.publication;
        if (pub && !publications.some((item) => item.id === pub.id)) {
          publications.push({ id: pub.id, status: pub.status, effectiveAt: pub.effectiveAt });
        }
      }
    } catch {
      console.error("reports-publication-read-failed", { brandId });
    }
    publicationTimeZone = await protocol;
  }
  const publicationId = publications.find((item) => item.id === params.publicationId)?.id;
  let initialPrefill: ComparisonPrefill | undefined;
  if (canWrite && params.prefill === "d7" && publicationId) {
    const selectedPub = publications.find((item) => item.id === publicationId);
    const prefillTz = typeof params.timezone === "string" && isTimeZone(params.timezone)
      ? params.timezone
      : (publicationTimeZone ?? statisticsTimeZone);
    const windows = selectedPub ? suggestPublicationWindows(selectedPub, prefillTz) : null;
    if (selectedPub && windows) {
      initialPrefill = {
        publicationId: selectedPub.id,
        track: params.track === "consumer_ui" ? "consumer_ui" : "model_api",
        intent: "business_loop",
        timezone: prefillTz,
        windows,
      };
    }
  }
  let decisionRows: ReportDecisionView[] = [];
  try {
    const listed = await listBrandDecisions(connection, session.user.id, brandId, result.snapshots.map((item) => item.id));
    if (!("error" in listed)) decisionRows = listed.decisions;
  } catch {
    console.error("report-decision-read-failed", { brandId });
  }
  const decisionsBySnapshot = new Map<string, ReportDecisionView[]>();
  for (const row of decisionRows) {
    const group = decisionsBySnapshot.get(row.snapshotId) ?? [];
    group.push(row);
    decisionsBySnapshot.set(row.snapshotId, group);
  }
  const openRetests = new Set(result.snapshots.filter((item) => item.status === "created").map((item) => item.retestId));
  const next = nextSnapshot(result.snapshots);
  const observationsHref = retestHref(observationsPath, brandId);
  const taskKey = next.kind === "current"
    ? "snapshotTaskCurrent"
    : next.kind === "history"
      ? "snapshotTaskHistory"
      : "snapshotTaskEmpty";
  const primary = next.snapshot
    ? (
      <div className="flex flex-wrap gap-2 print:hidden">
        {canDownload ? (
          <Button asChild className={actionClass}>
            <a href={`/api/reports/snapshots/${next.snapshot.id}?format=json`}>{t("downloadCurrentJson")}</a>
          </Button>
        ) : null}
        <PrintButton label={t("printView")} />
      </div>
    )
    : (
      <Button asChild className={`${actionClass} print:hidden`}>
        <Link href={observationsHref} prefetch={false}>{t("openObservations")}</Link>
      </Button>
    );

  const canvas = (
    <ReportCanvas
      title={t("title")}
      summary={(
        <div className="max-w-2xl space-y-2">
          <p role="status" className="break-words text-sm leading-7 text-muted-foreground">{t(taskKey)}</p>
          <p className="break-words text-sm leading-7 text-muted-foreground">{t("description")}</p>
        </div>
      )}
      primary={primary}
      relatedLabel={t("relatedEntries")}
      monitoringLink={canWrite ? <RetestMonitoringLink brandId={brandId} label={t("openMonitoringNew")} className={relatedClass} /> : undefined}
      related={relatedLinks(t, brandId, Boolean(requestedBrand)).filter((item) => next.snapshot || item.href !== observationsHref)}
    >
      {canWrite ? (
        <div className="print:hidden">
          <ReportEntryPanel
            brandId={brandId}
            publications={publications}
            publicationId={publicationId}
            publicationTimeZone={publicationTimeZone}
            initialPrefill={initialPrefill}
            error={actionError ? t(actionError) : null}
            linkToComparison={actionError === "SNAPSHOT_MEMBERSHIP_UNAVAILABLE"}
            downgraded={params.notice === "diagnostic-downgrade"}
            t={t}
          />
        </div>
      ) : (
        <>
          {actionError ? <p role="alert" className="break-words text-sm leading-6">{t(actionError)}</p> : null}
          {params.notice === "diagnostic-downgrade" ? <p role="status" className="break-words text-sm leading-6">{t("downgradeNotice")}</p> : null}
        </>
      )}
      {mockLane && canWrite && (
        <div className="space-y-2 print:hidden">
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("mockRetestNote")}</p>
          <ApplyMockRetestButton
            brandId={brandId}
            label={t("applyMockRetest")}
            pendingLabel={t("mockRetestPending")}
            doneLabel={t("mockRetestDone")}
            failedLabel={t("mockRetestFailed")}
          />
        </div>
      )}

      <section className="space-y-3 print:hidden" aria-labelledby="retests-heading">
        <h2 id="retests-heading" className="text-lg font-semibold">{t("retests")}</h2>
        {result.retests.length === 0 ? (
          <p className={emptyClass}>{t("empty")}</p>
        ) : (
          <ul className="space-y-3">
            {result.retests.map((item) => {
              const saved = readSavedComparison(item.comparisonJson);
              return (
                <li key={item.id} className={itemClass}>
                  <p className="break-words font-medium">{item.kind} · {item.status} · {item.intent}</p>
                  <p className="mt-1 break-all text-muted-foreground">{item.id}</p>
                  {saved ? (
                    <p className="mt-2 break-words">
                      {t("stageSaved")} · {saved.windows.before.start} – {saved.windows.before.endExclusive}
                      {" / "}{saved.windows.after.start} – {saved.windows.after.endExclusive} · {item.timezone}
                      {saved.grade ? ` · ${t(saved.grade === "exploratory" ? "summaryGradeExploratory" : "summaryGradeIncomparable")}` : null}
                      {item.intent === "diagnostic" ? ` · ${t("stageDiagnostic")}` : null}
                    </p>
                  ) : null}
                  {canWrite && saved && !openRetests.has(item.id)
                    && (item.status === "completed" || item.status === "inconclusive") ? (
                    <form action={generateSavedSnapshotAction} className="mt-3">
                      <input type="hidden" name="brandId" value={brandId} />
                      <input type="hidden" name="retestId" value={item.id} />
                      <Button type="submit" variant="outline" className={actionClass}>{t("generateSnapshot")}</Button>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3 print:hidden" aria-labelledby="todos-heading">
        <h2 id="todos-heading" className="text-lg font-semibold">{t("todos")}</h2>
        {result.todos.length === 0 ? (
          <p className={emptyClass}>{t("todosEmpty")}</p>
        ) : (
          <ul className="space-y-3">
            {result.todos.map((item) => {
              const original = item.completedSnapshot;
              const historical = original && (original.status === "superseded" || !original.loopCompleted);
              const statusLabel = historical ? t("stageHistorical") : item.status === "due"
                ? t("todoStatusDue")
                : item.status === "done"
                  ? t("todoStatusDone")
                  : item.status === "cancelled"
                    ? t("todoStatusCancelled")
                    : t("todoStatusScheduled");
              const trackLabel = item.track === "consumer_ui" ? t("trackConsumerUi") : t("trackModelApi");
              const dueDate = new Date(item.dueAt);
              const dueLabel = Number.isNaN(dueDate.getTime())
                ? item.dueAt
                : formatDateTime(locale, dueDate, item.timezone);
              const pub = item.publication;
              const verifiedPub = pub && item.windows && pub.effectiveAt
                && (pub.status === "verified_public" || pub.status === "verified_manual")
                ? pub
                : null;
              const effectiveDate = pub?.effectiveAt ? new Date(pub.effectiveAt) : null;
              const effectiveLabel = effectiveDate && !Number.isNaN(effectiveDate.getTime())
                ? formatDateTime(locale, effectiveDate, item.timezone)
                : (pub?.effectiveAt ?? t("publicationNoEffective"));
              const gradeLabel = pub?.evidenceGrade === "public"
                ? t("todoGradePublic")
                : pub?.evidenceGrade === "manual"
                  ? t("todoGradeManual")
                  : (pub?.status ?? "");
              const monitoringHref = verifiedPub
                ? `/dashboard/monitoring/new?${new URLSearchParams({ brandId, publicationId: verifiedPub.id }).toString()}`
                : null;
              const prefillHref = verifiedPub && item.windows
                ? `/dashboard/reports?${new URLSearchParams({
                  brandId,
                  publicationId: verifiedPub.id,
                  prefill: "d7",
                  track: item.track,
                  timezone: item.timezone,
                }).toString()}#comparison-heading`
                : null;
              const completedSnapshotHref = item.completedSnapshot
                ? `/dashboard/reports?${new URLSearchParams({
                  brandId,
                  snapshotId: item.completedSnapshot.id,
                }).toString()}`
                : null;

              return (
                <li key={item.id} id={`report-todo-${item.id}`} className={`${itemClass} space-y-2`}>
                  <p className="break-words font-medium">
                    <span data-todo-status={item.status}>
                      {t("todoHeaderLine", { status: statusLabel, track: trackLabel, due: dueLabel, timezone: item.timezone })}
                    </span>
                    {" "}
                    <time dateTime={item.dueAt} className="sr-only">{item.dueAt}</time>
                  </p>
                  {pub ? (
                    <div className="space-y-1 text-muted-foreground">
                      <p className="[overflow-wrap:anywhere]">{t("todoPublicationUrl", { url: pub.pageUrl })}</p>
                      <p className="break-words">
                        {t("todoPublicationMeta", { effective: effectiveLabel, timezone: item.timezone, grade: gradeLabel })}
                        {pub.effectiveAt ? <time dateTime={pub.effectiveAt} className="sr-only">{pub.effectiveAt}</time> : null}
                      </p>
                      <Link
                        href={`/dashboard/content/publications/${pub.id}`}
                        prefetch={false}
                        className="inline-flex min-h-10 items-center underline underline-offset-4 outline-none focus-visible:rounded-md focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        {t("todoOpenPublication")}
                      </Link>
                    </div>
                  ) : null}
                  {item.status === "scheduled" ? (
                    <p className="break-words text-muted-foreground">
                      {t("todoCountdown", {
                        timezone: item.timezone,
                        elapsed: item.progress.elapsedFullDays,
                        remaining: item.progress.remainingFullDays,
                      })}
                    </p>
                  ) : null}
                  {item.windows && item.entityVersion ? (
                    <p className="break-words text-muted-foreground">{t("stageWindows", {
                      version: item.entityVersion, before: item.windows.before.start, beforeEnd: item.windows.before.endExclusive,
                      after: item.windows.after.start, afterEnd: item.windows.after.endExclusive,
                    })}</p>
                  ) : null}
                  {item.status === "due" ? <p className="text-muted-foreground">{t("stageDueRule")}</p> : null}
                  {original?.grade === "incomparable" ? <p role="note">{t("summaryLegacyIncomparableLoopNotice")}</p> : null}
                  {original?.revision ? (
                    <Link className={relatedClass} href={snapshotReadHref(brandId, original.revision.id)} prefetch={false}>
                      {t("stageRevision", { grade: original.revision.grade })}
                    </Link>
                  ) : null}
                  {item.status === "done" && item.completedSnapshot && completedSnapshotHref ? (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <p className="break-words text-muted-foreground">
                        {t(historical ? "stageHistoricalLink" : "todoCompletedSnapshot", { grade: item.completedSnapshot.grade })}
                      </p>
                      <Link
                        href={completedSnapshotHref}
                        prefetch={false}
                        className="inline-flex min-h-10 items-center underline underline-offset-4 outline-none focus-visible:rounded-md focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        {t("todoOpenSnapshot")}
                      </Link>
                    </div>
                  ) : null}
                  {canWrite && verifiedPub && monitoringHref ? (
                    item.status === "scheduled" ? (
                      <div>
                        <Button asChild variant="outline" className={actionClass}>
                          <Link href={monitoringHref} prefetch={false}>{t("todoPrecheckMonitoring")}</Link>
                        </Button>
                      </div>
                    ) : item.status === "due" ? (
                      <div className="flex flex-wrap gap-2">
                        <Button asChild className={actionClass}>
                          <Link href={monitoringHref} prefetch={false}>{t("todoStartRetestMonitoring")}</Link>
                        </Button>
                        {prefillHref && item.windows ? (
                          <TodoPrefillLink
                            href={prefillHref}
                            preset={{
                              publicationId: verifiedPub.id,
                              track: item.track,
                              intent: "business_loop",
                              timezone: item.timezone,
                              windows: item.windows,
                            }}
                            label={t("todoPrefillComparison")}
                            className={todoOutlineLinkClass}
                          />
                        ) : null}
                      </div>
                    ) : null
                  ) : null}
                  <p className="text-muted-foreground">{t("noAutoCharge")}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="snapshots-heading">
        <h2 id="snapshots-heading" className="text-lg font-semibold">{t("snapshots")}</h2>
        {result.snapshots.length === 0 ? (
          <p className={emptyClass}>{t("snapshotsEmpty")}</p>
        ) : (
          <ul className="space-y-3">
            {result.snapshots.map((item) => {
              const view = views.get(item.id);
              const printHref = requestedBrand
                ? `/dashboard/reports?brandId=${encodeURIComponent(requestedBrand)}&snapshotId=${encodeURIComponent(item.id)}`
                : `/dashboard/reports?brandId=${encodeURIComponent(brandId)}&snapshotId=${encodeURIComponent(item.id)}`;
              return (
              <li key={item.id} id={`report-snapshot-${item.id}`} className={`${itemClass} scroll-mt-20 print:border-neutral-300`}>
                <p className="break-words font-medium">
                  {t("snapshotLine", {
                    grade: item.grade,
                    intent: item.intent,
                    loop: item.loopCompleted ? t("loopYes") : t("loopNo"),
                  })}
                </p>
                <p className="mt-1 [overflow-wrap:anywhere] text-muted-foreground">
                  {t("snapshotStatus", { status: item.status })}
                  {item.predecessorId ? ` · ${t("snapshotPrevious", { id: item.predecessorId })}` : ""}
                </p>
                <SnapshotStatus snapshot={item} view={view} canWrite={canWrite} t={t} />
                <SnapshotSourceNote source={view?.source ?? result.sources[item.id]} t={t} />
                {view?.summary ? <SnapshotScopeMeta summary={view.summary} t={t} /> : null}
                <SnapshotReading id={item.id} brandId={brandId} view={view} locale={locale} t={t} />
                <SnapshotDecision
                  rows={decisionsBySnapshot.get(item.id) ?? []}
                  canSave={Boolean(canWrite && view?.comparisons)}
                  brandId={brandId}
                  snapshotId={item.id}
                  t={t}
                />
                {canWrite && item.status === "created" && view?.comparisons ? (
                  <form action={reviseSavedSnapshotAction} className="mt-3 print:hidden">
                    <input type="hidden" name="brandId" value={brandId} />
                    <input type="hidden" name="snapshotId" value={item.id} />
                    <input type="hidden" name="operationId" value={item.id} />
                    <Button type="submit" variant="outline" className={actionClass}>{t("reviseSnapshot")}</Button>
                    <p className="mt-1 text-sm text-muted-foreground">{t("revisionScope")}</p>
                  </form>
                ) : null}
                {canWrite && item.status === "created" && view?.metric && !view.comparisons ? (
                  <div className="mt-3 space-y-1 print:hidden">
                    <p className="break-words">{t("SNAPSHOT_MEMBERSHIP_UNAVAILABLE")}</p>
                    <a href="#comparison-heading" className="underline">{t("requestTitle")}</a>
                  </div>
                ) : null}
                <SnapshotCostLines
                  view={view?.cost}
                  locale={locale}
                  unavailable={t("costUnavailable")}
                  absent={t("costAbsent")}
                />
                {view?.summary ? <SnapshotLimitationsBlock summary={view.summary} t={t} /> : null}
                <p className="mt-3 flex flex-wrap gap-3 print:hidden">
                  {canDownload ? (
                    <>
                      <Link href={`/api/reports/snapshots/${item.id}?format=json`} prefetch={false} className="underline underline-offset-4">
                        {t("downloadJson")}
                      </Link>
                      <Link href={`/api/reports/snapshots/${item.id}?format=html`} prefetch={false} className="underline underline-offset-4">
                        {t("downloadHtml")}
                      </Link>
                      <Link href={`/api/reports/snapshots/${item.id}?format=summary-md`} prefetch={false} className="underline underline-offset-4">
                        {t("exportSummaryMd")}
                      </Link>
                      <Link href={`/api/reports/snapshots/${item.id}?format=summary-html`} prefetch={false} className="underline underline-offset-4">
                        {t("exportSummaryHtml")}
                      </Link>
                    </>
                  ) : null}
                  <Link href={printHref} prefetch={false} className="underline underline-offset-4">
                    {t("printView")}
                  </Link>
                </p>
              </li>
              );
            })}
          </ul>
        )}
      </section>
      {mockLane && (
        <section className="space-y-3 rounded-2xl border bg-card px-4 py-4 print:hidden" aria-labelledby="mock-gate-heading">
          <h2 id="mock-gate-heading" className="text-lg font-semibold">{t("mockGateTitle")}</h2>
          <p className="text-sm leading-6 text-muted-foreground">{t("mockGateNote")}</p>
          <p className="text-sm leading-6">{t("mockGateInputs")}</p>
          <p className="text-sm font-medium">{mockGate.passed ? t("mockGatePassed") : t("mockGateRefused")}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">
            {mockGate.missing.map((code) => <li key={code}>{mockGateLabels[code] ?? code}</li>)}
          </ul>
          <p className="text-sm leading-6 text-muted-foreground">{t("mockGateContract")}</p>
        </section>
      )}
    </ReportCanvas>
  );

  if (!canWrite) return canvas;
  const verifiedIds = publications
    .filter((item) => item.effectiveAt && (item.status === "verified_public" || item.status === "verified_manual"))
    .map((item) => item.id);
  const selectionKey = `${publicationId ?? brandId}:${initialPrefill ? `${initialPrefill.track}:${initialPrefill.timezone}:d7` : "default"}`;
  return (
    <PublicationSelection key={selectionKey} initialId={publicationId} verifiedIds={verifiedIds}>
      {canvas}
    </PublicationSelection>
  );
}
