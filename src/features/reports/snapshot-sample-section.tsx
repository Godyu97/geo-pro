import type { getTranslator } from "@/lib/i18n/server";
import { snapshotMetricLabels } from "./snapshot";
import {
  snapshotSampleWindows,
  type SnapshotSamples,
  type SnapshotSampleSelection,
  type snapshotQuestionCounts,
} from "./snapshot-samples";

type Translator = Awaited<ReturnType<typeof getTranslator<"reports">>>;
export const sampleWindowLabels = { before: "comparisonBefore", after: "comparisonAfter" } as const;

export function snapshotReadHref(brandId: string, snapshotId: string) {
  return `/dashboard/reports?${new URLSearchParams({ brandId, snapshotId })}`;
}

export function snapshotSamplesHref(selection: SnapshotSampleSelection) {
  const { brandId, snapshotId, metric, question, window } = selection;
  return `${snapshotReadHref(brandId, snapshotId)}&${new URLSearchParams({ metric, question, window })}`;
}

export function SnapshotDenominators({ brandId, snapshotId, metrics, t }: {
  brandId: string;
  snapshotId: string;
  metrics: ReturnType<typeof snapshotQuestionCounts>;
  t: Translator;
}) {
  return (
    <section id="snapshot-denominators" className="scroll-mt-20 space-y-3 print:hidden" aria-labelledby="snapshot-denominator-heading">
      <h2 id="snapshot-denominator-heading" className="font-semibold">{t("snapshotDenominators")}</h2>
      {metrics.length === 0 ? <p className="text-muted-foreground">{t("snapshotDenominatorsEmpty")}</p> : null}
      {metrics.map(({ metric, questions }) => (
        <section key={metric} className="space-y-1" aria-labelledby={`snapshot-${metric}-denominators`}>
          <h3 id={`snapshot-${metric}-denominators`} className="font-medium">{t(snapshotMetricLabels[metric])}</h3>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full table-fixed text-left text-xs sm:text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th scope="col" className="p-2 font-medium">{t("comparisonQuestion")}</th>
                  {snapshotSampleWindows.map((window) => (
                    <th key={window} scope="col" className="p-2 font-medium">{t(sampleWindowLabels[window])}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {questions.map((question) => (
                  <tr key={question.id} className="border-t align-top">
                    <th scope="row" className="p-2 text-left font-normal [overflow-wrap:anywhere]">{question.id}</th>
                    {snapshotSampleWindows.map((window) => {
                      const { numerator, denominator } = question[window];
                      return (
                        <td key={window} className="p-2 tabular-nums">
                          {denominator ? (
                            <a className="inline-flex min-h-10 items-center text-primary underline underline-offset-4"
                              href={snapshotSamplesHref({ brandId, snapshotId, metric, question: question.id, window })}
                              aria-label={t("snapshotSamplesOpen", { numerator, denominator, window: t(sampleWindowLabels[window]) })}>
                              {numerator}/{denominator}
                            </a>
                          ) : <span>{numerator}/{denominator}</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </section>
  );
}

export function SnapshotSampleResults({ result, t }: { result: SnapshotSamples; t: Translator }) {
  const judgment = (value: string | null) => t(value === "true" ? "snapshotSampleYes" : value === "false" ? "snapshotSampleNo" : "snapshotSampleUnknown");
  return (
    <section className="min-w-0 space-y-3 print:hidden" aria-label={t("snapshotSamplesTitle")}>
      <p className="font-medium tabular-nums">{t("snapshotSamplesCount", { numerator: result.numerator, denominator: result.denominator })}</p>
      {result.state === "membership_unavailable" ? <p role="status">{t("snapshotSamplesMembershipMissing")}</p>
        : result.samples.length ? (
          <ol className="space-y-3">
            {result.samples.map((sample) => (
              <li key={sample.observationId} className="min-w-0 space-y-2 rounded-2xl border bg-card p-4 text-sm [overflow-wrap:anywhere]">
                <h2 className="font-medium">{t("snapshotSampleId", { id: sample.observationId })}</h2>
                {sample.state === "source_missing" ? <p>{t("snapshotSampleSourceMissing")}</p> : (
                  <>
                    <p className="font-medium" lang={sample.language}>{sample.questionText}</p>
                    <time className="text-muted-foreground" dateTime={sample.capturedAt}>{sample.capturedAt}</time>
                    <blockquote lang={sample.language} className="whitespace-pre-wrap rounded-md border bg-muted/40 p-3">{sample.answerText}</blockquote>
                    {sample.state === "analysis_unavailable" ? <p>{t("snapshotSampleAnalysisMissing")}</p> : (
                      <div className="space-y-2">
                        <p className="font-medium">{t("snapshotSampleVersion", { version: sample.analysis.version, rule: sample.analysis.ruleVersion ?? "" })}</p>
                        <dl className="grid gap-2 sm:grid-cols-3">
                          {([
                            ["mention_rate", sample.analysis.mentioned],
                            ["recommendation_rate", sample.analysis.recommended],
                            ["official_site_citation_rate", sample.analysis.officialSiteCited],
                          ] as const).map(([metric, value]) => (
                            <div key={metric}>
                              <dt className="text-muted-foreground">{t(snapshotMetricLabels[metric])}</dt>
                              <dd>{judgment(value)}</dd>
                            </div>
                          ))}
                        </dl>
                        {sample.analysis.evidenceSpan ? <p className="whitespace-pre-wrap" lang={sample.language}>{sample.analysis.evidenceSpan}</p> : null}
                      </div>
                    )}
                  </>
                )}
              </li>
            ))}
          </ol>
        ) : <p>{t("snapshotSamplesEmpty")}</p>}
    </section>
  );
}
