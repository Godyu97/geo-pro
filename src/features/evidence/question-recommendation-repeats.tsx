import Link from "next/link";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { getTranslator } from "@/lib/i18n/server";
import { answerListPath } from "./answer-list";
import type { OverviewPayload } from "./overview-cache";
import type { OverviewUrlScope } from "./overview-contracts";
import { channelVersionLabel } from "./scope-form";

export function QuestionRecommendationRepeats({
  groups, overviewScope, answersById, channels, canReadOriginal, locale, t, te,
}: {
  groups: OverviewPayload["recommendationRepeats"];
  overviewScope: OverviewUrlScope;
  answersById: ReadonlyMap<string, OverviewPayload["answers"][number]>;
  channels: ReadonlyMap<string, string | null>;
  canReadOriginal: boolean;
  locale: Locale;
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>;
  te: Awaited<ReturnType<typeof getTranslator<"evidence">>>;
}) {
  const number = (value: number) => formatNumber(locale, value);
  const states = {
    disagreement: t("repeatDisagreement"),
    insufficient: t("repeatInsufficient"),
    noDisagreement: t("repeatNoDisagreement"),
  };
  return (
    <details className="mt-2 w-64 max-w-full rounded-lg border px-3 py-1 text-xs leading-5">
      <summary className="min-h-10 cursor-pointer rounded-sm py-2 font-medium text-primary focus-visible:ring-2 focus-visible:ring-ring">
        {t("repeatDetails")}
        {groups.some(({ status }) => status === "disagreement") ? (
          <span className="ml-2 inline-block text-foreground">{states.disagreement}</span>
        ) : null}
      </summary>
      {groups.length === 0 ? (
        <p className="pb-2 text-muted-foreground">{t("repeatUnavailable")}</p>
      ) : (
        <ul className="divide-y">
          {groups.map(({ questionKey, conditions, counts, judged, status, samples }) => (
            <li key={samples[0].observationId} className="space-y-2 py-2 wrap-anywhere">
              <p className="font-medium">{t("repeatChannelAndQuestion", {
                channel: channelVersionLabel(conditions.channel, channels.get(conditions.channel) ?? null, t),
                version: number(conditions.promptSetVersion),
              })}</p>
              <p className="text-muted-foreground">{t("repeatProtocol", {
                protocol: conditions.protocolId,
                version: number(conditions.protocolVersion),
                timezone: conditions.timezone,
              })}</p>
              <p className="text-muted-foreground">{t("repeatConditions", {
                target: conditions.targetRegion,
                observed: conditions.observedRegion === "unknown" ? te("unknown") : conditions.observedRegion,
                language: conditions.language,
                request: t(conditions.requestedNetworkMode === "on" ? "networkOn"
                  : conditions.requestedNetworkMode === "off" ? "networkOff" : "networkUnknown"),
                trigger: te(conditions.networkTrigger === "triggered" ? "networkTriggerTriggered"
                  : conditions.networkTrigger === "not_triggered" ? "networkTriggerNotTriggered" : "networkTriggerUnknown"),
                session: te(conditions.newSession),
                productMode: te(conditions.productMode),
              })}</p>
              <p className="text-muted-foreground">{t("repeatJudgmentScope", {
                version: number(conditions.entityVersion),
                rule: conditions.analysisRuleVersion,
              })}</p>
              <p className="font-medium">{states[status]}</p>
              <p className="tabular-nums">{t("repeatCounts", {
                total: number(judged + counts.unknown),
                positive: number(counts.true), negative: number(counts.false),
                unknown: number(counts.unknown), judged: number(judged),
              })}</p>
              <ul className="space-y-1">
                {samples.map(({ observationId, recommended }, index) => {
                  const answer = answersById.get(observationId);
                  if (!answer) return null;
                  const label = t("repeatSample", { index: number(index + 1), judgment: te(recommended) });
                  return (
                    <li key={observationId}>
                      {canReadOriginal ? (
                        <Link
                          href={answerListPath(`/dashboard/monitoring/evidence/${observationId}`, {
                            ...overviewScope, channel: conditions.channel, channelId: undefined,
                          }, { frozenQuestion: { promptSetId: conditions.promptSetId, questionId: questionKey } })}
                          prefetch={false}
                          className="inline-flex min-h-8 items-center rounded-sm text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {label}
                        </Link>
                      ) : <span>{label}</span>}
                      <time dateTime={answer.capturedAt} className="ml-2 text-muted-foreground">
                        {formatDateTime(locale, new Date(answer.capturedAt), conditions.timezone)}
                      </time>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
