import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatNumber, formatPercent } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import { getTranslator } from "@/lib/i18n/server";
import { overviewScopePath, type OverviewUrlScope } from "../evidence/overview-contracts";
import { channelVersionLabel } from "../evidence/scope-form";
import type { SupportScope } from "./contracts";
import { unknownReasons, type readAnswerSupport } from "./support";

type Summary = Awaited<ReturnType<typeof readAnswerSupport>>;
type ChannelOptions = Array<{ value: string; displayName: string | null }>;
const networkLabels = { on: "networkOn", off: "networkOff", unknown: "networkUnknown" } as const;
const triggerLabels = {
  triggered: "networkTriggerTriggered", not_triggered: "networkTriggerNotTriggered", unknown: "networkTriggerUnknown",
} as const;

export function SupportScopeFields({ scope }: { scope: SupportScope }) {
  return (
    <>
      {scope.channel ? <input type="hidden" name="channel" value={scope.channel} /> : null}
      {scope.from ? <input type="hidden" name="from" value={scope.from} /> : null}
      {scope.to ? <input type="hidden" name="to" value={scope.to} /> : null}
    </>
  );
}

export async function AnswerSupportPanel({
  locale, answerScope, filters, valid, version, options, summary, gapSelection,
}: {
  locale: Locale;
  answerScope: OverviewUrlScope;
  filters: SupportScope;
  valid: boolean;
  version?: number;
  options: ChannelOptions;
  summary: Summary;
  gapSelection?: readonly string[];
}) {
  const t = await getTranslator("competitorAnalysis");
  const te = await getTranslator("evidenceOverview");
  const evidence = await getTranslator("evidence");
  const number = (value: number) => formatNumber(locale, value);
  const percent = (value: number | null) => value === null ? t("shareNa") : formatPercent(locale, value);
  const versionLabel = (value: string) => channelVersionLabel(value, options.find((option) => option.value === value)?.displayName ?? null, te);
  const choices = filters.channel && !options.some((option) => option.value === filters.channel)
    ? [...options, { value: filters.channel, displayName: null }]
    : options;
  const fieldClass = "mt-1 h-10 w-full min-w-0 rounded-md border bg-background px-3";

  return (
    <div className="min-w-0 space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{t("thirdPartySupportHeading")}</h2>
      <p className="text-sm text-muted-foreground">{t("thirdPartySupportNote")}</p>
      <form method="get" className="flex min-w-0 flex-wrap items-end gap-3">
        <input type="hidden" name="brandId" value={answerScope.brandId} />
        <input type="hidden" name="track" value={answerScope.sourceMode} />
        {version === undefined ? null : <input type="hidden" name="version" value={version} />}
        {gapSelection === undefined ? null : ["", ...gapSelection].map((label) => (
          <input key={label} type="hidden" name="gapCompetitor" value={label} />
        ))}
        <label className="w-full min-w-0 max-w-xs text-sm">
          {t("supportChannelVersion")}
          <select name="channel" defaultValue={filters.channel ?? ""} className={fieldClass}>
            <option value="">{t("supportAllVersions")}</option>
            {choices.map(({ value }) => <option key={value} value={value}>{versionLabel(value)}</option>)}
          </select>
        </label>
        <label className="w-full min-w-0 max-w-xs text-sm">
          {te("from")}
          <input name="from" defaultValue={filters.from ?? ""} className={fieldClass} maxLength={24}
            autoComplete="off" spellCheck={false} aria-describedby="support-time-hint" />
        </label>
        <label className="w-full min-w-0 max-w-xs text-sm">
          {te("to")}
          <input name="to" defaultValue={filters.to ?? ""} className={fieldClass} maxLength={24}
            autoComplete="off" spellCheck={false} aria-describedby="support-time-hint" />
        </label>
        <Button type="submit" variant="outline" className="max-w-full whitespace-normal">{te("applyFilters")}</Button>
        <p id="support-time-hint" className="basis-full text-xs text-muted-foreground">{te("timeHint")}</p>
      </form>
      {!valid ? <p role="alert" className="text-sm">{t("supportInvalidScope")}</p>
        : summary.insufficient ? <p className="text-sm">{t("supportInsufficient")}</p>
          : summary.groups.length === 0 ? <p className="text-sm">{t("supportNoEligible")}</p> : null}
      {valid && summary.groups.map((group) => {
        const scope = group.conditions;
        const conditions = t("supportSamplingConditions", {
          target: scope.targetRegion,
          observed: scope.observedRegion === "unknown" ? evidence("networkTriggerUnknown") : scope.observedRegion,
          language: scope.language,
          network: te(networkLabels[scope.requestedNetworkMode]),
          trigger: evidence(triggerLabels[scope.networkTrigger]),
          session: evidence(scope.newSession),
          product: evidence(scope.productMode),
        });
        return (
          <div key={group.key} className="space-y-3 rounded-xl border p-3 [overflow-wrap:anywhere]">
            <h3 className="text-sm font-semibold">{versionLabel(scope.channel)}</h3>
            <p className="text-xs text-muted-foreground">{conditions}</p>
            <p className="text-xs text-muted-foreground">{t("supportVersionConditions", {
              prompt: number(scope.promptSetVersion),
              entity: number(scope.entityVersion),
              protocol: scope.protocolId && scope.protocolVersion
                ? t("supportProtocolVersion", { id: scope.protocolId.slice(0, 8), version: number(scope.protocolVersion) })
                : t("supportRunConditions"),
              timezone: scope.timezone,
              rule: scope.analysisRuleVersion ?? t("shareNa"),
            })}</p>
            <dl className="grid grid-cols-1 gap-2 text-sm tabular-nums sm:grid-cols-3">
              <div><dt>{t("supportEqualWeight")}</dt><dd className="font-medium">{percent(group.equalWeight)}</dd>
                <dd className="text-xs text-muted-foreground">{t("supportQuestionCoverage", { covered: number(group.coveredQuestions), fixed: number(group.questions.length) })}</dd>
              </div>
              <div><dt>{t("supportPooled")}</dt><dd>{percent(group.totals.judged ? group.totals.positive / group.totals.judged : null)} ({number(group.totals.positive)}/{number(group.totals.judged)})</dd></div>
              <div><dt>{t("supportJudgedCoverage")}</dt><dd>{number(group.totals.judged)}/{number(group.totals.eligible)}</dd></div>
            </dl>
            {group.equalWeight === null ? <p className="text-sm">{t("supportNoJudged")}</p> : null}
            {group.totals.eligible < 5 ? <p className="text-xs text-muted-foreground">{te("smallSample")}</p> : null}
            <ul className="space-y-2 text-sm">
              {group.questions.map((question) => {
                const rate = percent(question.judged ? question.positive / question.judged : null);
                const reasons = unknownReasons.flatMap((reason) => {
                  const count = question.reasons[reason];
                  return count ? [t("supportReasonCount", { reason: t(`supportUnknown_${reason}`), count: number(count) })] : [];
                });
                return (
                  <li key={question.id} className="space-y-1 rounded-lg bg-secondary/40 p-3">
                    <p className="font-medium">{question.text}</p>
                    <p className="tabular-nums">{t("supportQuestionResult", {
                      rate, positive: number(question.positive), judged: number(question.judged), eligible: number(question.eligible),
                    })}</p>
                    {question.eligible === 0 ? <p className="text-muted-foreground">{t("supportQuestionEmpty")}</p> : null}
                    {reasons.length ? <ul className="text-xs text-muted-foreground">
                      {reasons.map((reason) => <li key={reason}>{reason}</li>)}
                    </ul> : null}
                    {question.answers.length ? (
                      <details className="pt-1 text-xs">
                        <summary className="cursor-pointer rounded-sm py-1 focus-visible:outline focus-visible:outline-primary">{t("supportAnswers")}</summary>
                        <ul className="space-y-1 pt-1">
                          {question.answers.map((answer) => (
                            <li key={answer.id}>
                              <Link className="rounded-sm underline underline-offset-4 focus-visible:outline focus-visible:outline-primary"
                                href={overviewScopePath(`/dashboard/monitoring/evidence/${answer.id}`, {
                                  ...answerScope,
                                  channel: answerScope.sourceMode === "model_api" ? scope.channel : undefined,
                                  channelId: answerScope.sourceMode === "consumer_ui" ? scope.channel.split("@")[0] : undefined,
                                })} prefetch={false}>
                                {t("supportAnswerLink", { id: answer.id.slice(0, 8), verdict: t(`supportVerdict_${answer.verdict}`) })}
                              </Link>
                              {answer.reasons.length ? <span className="ml-2 text-muted-foreground">{answer.reasons.map((reason) => t(`supportUnknown_${reason}`)).join(" · ")}</span> : null}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
