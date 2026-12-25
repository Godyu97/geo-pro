import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import { businessFeedbackLines } from "./business-feedback";
import { presentSnapshotCost } from "./cost-copy";
import { conclusionSentence, executionSentence, visitSentences } from "./reading";
import {
  summaryMetricLabelKeys,
  type ComparisonSummaryData,
} from "./summary-export";

type ReportsTranslator = (
  key: keyof Messages["reports"],
  params?: Record<string, string | number>,
) => string;

function trackDisplay(track: string | null, t: ReportsTranslator) {
  if (track === "model_api") return `${t("trackModelApi")} (model_api)`;
  if (track === "consumer_ui") return `${t("trackConsumerUi")} (consumer_ui)`;
  return track ?? t("summaryTrackUnknown");
}

function gradeDisplay(grade: "exploratory" | "incomparable", t: ReportsTranslator) {
  return grade === "exploratory" ? t("summaryGradeExploratory") : t("summaryGradeIncomparable");
}

function windowDisplay(
  window: { start: string; endExclusive: string } | null | undefined,
  timezone: string,
  t: ReportsTranslator,
) {
  if (!window) return t("summaryWindowAbsent");
  return `${t("summaryWindowRange", { start: window.start, endExclusive: window.endExclusive })} · ${timezone}`;
}

export function SnapshotScopeMeta({
  summary,
  t,
}: {
  summary: ComparisonSummaryData;
  t: ReportsTranslator;
}) {
  const effectiveText = summary.publication
    ? t("summaryEffectiveVerified", {
      effectiveAt: summary.publication.effectiveAt,
      publicationId: summary.publication.id,
    })
    : t("summaryEffectiveNone");

  return (
    <div className="mt-3 space-y-2 rounded-lg border bg-muted/40 p-3 text-xs leading-5 sm:text-sm print:border-neutral-300 print:bg-white">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="min-w-0">
          <p className="text-muted-foreground print:text-neutral-600">{t("trackLabel")}</p>
          <p className="font-medium [overflow-wrap:anywhere]">{trackDisplay(summary.track, t)}</p>
        </div>
        <div className="min-w-0">
          <p className="text-muted-foreground print:text-neutral-600">{t("summaryGradeLabel")}</p>
          <p className="font-medium [overflow-wrap:anywhere]">{gradeDisplay(summary.grade, t)}</p>
        </div>
        <div className="min-w-0">
          <p className="text-muted-foreground print:text-neutral-600">{t("summaryWindowBefore")}</p>
          <p className="font-medium tabular-nums [overflow-wrap:anywhere]">
            {windowDisplay(summary.windows?.before, summary.timezone, t)}
          </p>
        </div>
        <div className="min-w-0">
          <p className="text-muted-foreground print:text-neutral-600">{t("summaryWindowAfter")}</p>
          <p className="font-medium tabular-nums [overflow-wrap:anywhere]">
            {windowDisplay(summary.windows?.after, summary.timezone, t)}
          </p>
        </div>
        <div className="min-w-0 sm:col-span-2">
          <p className="text-muted-foreground print:text-neutral-600">{t("summaryEffectivePoint")}</p>
          <p className="font-medium [overflow-wrap:anywhere]">{effectiveText}</p>
        </div>
        <div className="min-w-0 sm:col-span-2">
          <p className="text-muted-foreground print:text-neutral-600">{t("summaryContract")}</p>
          <p className="font-medium [overflow-wrap:anywhere]">
            {t("summaryContractValue", { metricsVersion: summary.metricsVersion, aggregation: summary.aggregation })}
          </p>
        </div>
      </div>
      <p className="text-muted-foreground print:text-neutral-600">{t("summaryTrackSeparation")}</p>
    </div>
  );
}

export function SnapshotLimitationsBlock({
  summary,
  t,
}: {
  summary: ComparisonSummaryData;
  t: ReportsTranslator;
}) {
  const lines = [...summary.limitations];
  const causality = t("summaryCausalityDisclaimer");
  if (!lines.includes(causality)) lines.push(causality);

  return (
    <div className="mt-3 space-y-2 rounded-lg border border-dashed p-3 text-xs leading-5 sm:text-sm print:break-inside-avoid print:border-neutral-300">
      <p className="font-medium">{t("summaryLimitationsHeading")}</p>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground print:text-neutral-700">
        {lines.map((line) => (
          <li key={line} className="[overflow-wrap:anywhere]">{line}</li>
        ))}
      </ul>
      {summary.nextAction ? (
        <p className="text-muted-foreground print:text-neutral-700">
          <span className="font-medium text-foreground print:text-neutral-900">{t("summaryNextActionHeading")}: </span>
          {summary.nextAction}
        </p>
      ) : null}
    </div>
  );
}

export function ComparisonSummaryDetail({
  summary,
  locale,
  t,
  includeScope = true,
  includeLimitations = true,
}: {
  summary: ComparisonSummaryData;
  locale: Locale;
  t: ReportsTranslator;
  includeScope?: boolean;
  includeLimitations?: boolean;
}) {
  const percent = new Intl.NumberFormat(locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const points = new Intl.NumberFormat(locale, { signDisplay: "exceptZero", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const formatRate = (value: number | null) => (value === null ? "N/A" : percent.format(value));
  const formatDelta = (value: number | null) => (value === null ? "N/A" : `${points.format(value)}pp`);

  return (
    <div className="min-w-0 space-y-4">
      {includeScope ? <SnapshotScopeMeta summary={summary} t={t} /> : null}

      <section className="space-y-1 print:break-inside-avoid" aria-labelledby={`summary-exec-${summary.snapshotId}`}>
        <h3 id={`summary-exec-${summary.snapshotId}`} className="text-sm font-semibold">{t("layerExecution")}</h3>
        <p className="text-sm leading-6 text-muted-foreground print:text-neutral-700">
          {executionSentence(locale, summary.execution)}
        </p>
      </section>

      <section className="space-y-2" aria-labelledby={`summary-vis-${summary.snapshotId}`}>
        <h3 id={`summary-vis-${summary.snapshotId}`} className="text-sm font-semibold">{t("layerVisibility")}</h3>
        {summary.searchEligibility ? (
          <div className="space-y-1 text-xs leading-5 text-muted-foreground tabular-nums print:text-neutral-700">
            {(["before", "after"] as const).map((side) => {
              const item = summary.searchEligibility![side];
              const reasons = Object.entries(item.ineligibleReasons).filter(([, count]) => count > 0);
              return (
                <div key={side} className="space-y-0.5">
                  <p>{t("searchEligibilityWindowLine", {
                    side: t(side === "before" ? "comparisonBefore" : "comparisonAfter"),
                    planned: item.planned,
                    valid: item.valid,
                    eligible: item.eligible,
                    triggered: item.searchDistribution.triggered,
                    notTriggered: item.searchDistribution.notTriggered,
                    unknown: item.searchDistribution.unknown,
                  })}</p>
                  {reasons.length > 0 ? (
                    <p>{t("searchEligibilityReasons", {
                      items: reasons
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([reason, count]) => `${t(`comparisonReason_${reason}` as Parameters<ReportsTranslator>[0])} ${count}`)
                        .join(" · "),
                    })}</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
        {summary.comparisons ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b bg-muted/50 print:bg-neutral-100">
                  <th scope="col" className="px-2.5 py-2 font-medium">{t("summaryMetricColumn")}</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">{t("summaryCommonColumn")}</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">{t("summarySamplesColumn")}</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">{t("summaryBeforeColumn")}</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">{t("summaryAfterColumn")}</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">{t("summaryDeltaColumn")}</th>
                  <th scope="col" className="px-2.5 py-2 font-medium">{t("summaryConclusionColumn")}</th>
                </tr>
              </thead>
              <tbody>
                {summary.comparisons.map((block) => (
                  <tr key={block.metric} className="border-b align-top">
                    <th scope="row" className="px-2.5 py-2 font-medium">{t(summaryMetricLabelKeys[block.metric])}</th>
                    <td className="px-2.5 py-2 tabular-nums">{block.commonQueryCount}/{block.frozenQueryCount}</td>
                    <td className="px-2.5 py-2 tabular-nums">{block.beforeSampleCount} / {block.afterSampleCount}</td>
                    <td className="px-2.5 py-2 tabular-nums">{formatRate(block.before)}</td>
                    <td className="px-2.5 py-2 tabular-nums">{formatRate(block.after)}</td>
                    <td className="px-2.5 py-2 tabular-nums">{formatDelta(block.deltaPp)}</td>
                    <td className="px-2.5 py-2">
                      <span>{conclusionSentence(locale, block.conclusion)}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground print:text-neutral-600">
                        {t(block.reason ? "comparisonInsufficient" : "comparisonExploratory")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm leading-6 text-muted-foreground print:text-neutral-700">{t("visibilityAbsent")}</p>
        )}
      </section>

      <section className="space-y-1 print:break-inside-avoid" aria-labelledby={`summary-visits-${summary.snapshotId}`}>
        <h3 id={`summary-visits-${summary.snapshotId}`} className="text-sm font-semibold">{t("layerVisits")}</h3>
        {visitSentences(locale, summary.visits).map((line) => (
          <p key={line} className="text-sm leading-6 text-muted-foreground print:text-neutral-700">{line}</p>
        ))}
      </section>

      <section className="space-y-1 print:break-inside-avoid" aria-labelledby={`summary-biz-${summary.snapshotId}`}>
        <h3 id={`summary-biz-${summary.snapshotId}`} className="text-sm font-semibold">{t("businessHeading")}</h3>
        {summary.business.state === "ready" ? (
          businessFeedbackLines(locale, summary.business.feedback).map((line) => (
            <p key={line} className="text-sm leading-6 text-muted-foreground print:text-neutral-700">{line}</p>
          ))
        ) : (
          <p className="text-sm leading-6 text-muted-foreground print:text-neutral-700">
            {t(summary.business.state === "absent" ? "businessAbsent" : "businessUnavailable")}
          </p>
        )}
      </section>

      <section className="space-y-1 print:break-inside-avoid" aria-labelledby={`summary-cost-${summary.snapshotId}`}>
        <h3 id={`summary-cost-${summary.snapshotId}`} className="text-sm font-semibold">{t("costLaborHeading")}</h3>
        {summary.cost.state === "ready" ? (
          (() => {
            const costLines = presentSnapshotCost(locale, summary.cost.cost, summary.cost.labor);
            return (
              <div className="space-y-1 text-sm leading-6 text-muted-foreground print:text-neutral-700">
                <p>{costLines.known}</p>
                <p>{costLines.pending}</p>
                {costLines.reason ? <p>{costLines.reason}</p> : null}
                <p>{costLines.labor}</p>
                <p>{costLines.laborReason}</p>
              </div>
            );
          })()
        ) : (
          <p className="text-sm leading-6 text-muted-foreground print:text-neutral-700">
            {t(summary.cost.state === "absent" ? "costAbsent" : "costUnavailable")}
          </p>
        )}
      </section>

      {includeLimitations ? <SnapshotLimitationsBlock summary={summary} t={t} /> : null}
    </div>
  );
}
