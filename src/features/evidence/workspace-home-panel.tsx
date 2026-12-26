import Link from "next/link";

import { workspaceEntryHrefs } from "@/components/layout/module-links";
import { Button } from "@/components/ui/button";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/i18n/format";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { TaskSummaryList } from "../optimization/task-summary.tsx";
import { CollectionLine, CoverageCard, MetricCard } from "./metric-card.tsx";
import type { RateBreakdown } from "./metrics.ts";
import { OperatingLoopCard } from "./operating-loop-card.tsx";
import { overviewScopePath } from "./overview-contracts.ts";
import { conditionScopeLabel } from "./scope-form.tsx";
import { readWorkspaceHome } from "./workspace-home.ts";

const entryOrder = ["brands", "monitoring", "optimization", "content", "reports"] as const;

function formatRate(locale: "zh-CN" | "en", value: number | null) {
  if (value == null) return "N/A";
  return formatPercent(locale, value);
}

export async function WorkspaceHomePanel({
  ownerId,
  brandId,
}: {
  ownerId: string;
  brandId?: string;
}) {
  const locale = await getLocale();
  const dashboard = await getTranslator("dashboard");
  const overview = await getTranslator("evidenceOverview");
  const evidence = await getTranslator("evidence");
  const messages = getMessages(locale);
  const home = await readWorkspaceHome(getConnection(), ownerId, undefined, brandId);
  const entries = entryOrder.map((id) => ({ id, href: workspaceEntryHrefs[id] }));

  if (home.state === "no-brand") {
    return (
      <section aria-labelledby="home-summary-title" className="space-y-5 rounded-2xl border bg-card p-6">
        <div>
          <h2 id="home-summary-title" className="text-lg font-semibold">{dashboard("noBrandTitle")}</h2>
          <p className="mt-2 max-w-2xl text-sm leading-7 text-muted-foreground">{dashboard("noBrandBody")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href={workspaceEntryHrefs.brands} prefetch={false}>{dashboard("goBrands")}</Link>
          </Button>
        </div>
        <EntryNav label={dashboard("entriesTitle")} entries={entries.filter((item) => item.id !== "brands")} titleFor={(id) => messages.modules[moduleTitleKey(id)]} openLabel={(title) => dashboard("openEntry", { title })} />
      </section>
    );
  }

  if (home.state === "unavailable") {
    return (
      <section aria-labelledby="home-summary-title" className="rounded-2xl border bg-card p-6">
        <h2 id="home-summary-title" className="text-lg font-semibold">{overview("title")}</h2>
        <p role="alert" className="mt-3 text-sm leading-7">{evidence(home.error)}</p>
      </section>
    );
  }

  const view = home.overview;
  const selectionBlocked = view.channelSelectionRequired || view.conditionSelectionRequired;
  const homeChannelScope = {
    brandId: view.scope.brandId,
    sourceMode: view.scope.sourceMode,
    ...(view.channelOptions.length === 1 ? { channel: view.channelOptions[0].value } : {}),
  };
  const scopedEntries = brandId
    ? entryOrder.map((id) => ({
      id,
      href: id === "brands"
        ? `/dashboard/brands/${encodeURIComponent(view.scope.brandId)}`
        : `${workspaceEntryHrefs[id]}?brandId=${encodeURIComponent(view.scope.brandId)}`,
    }))
    : entries;
  const metrics = [
    ["mentionRate", view.metrics.mentioned] as const,
    ["recommendRate", view.metrics.recommended] as const,
    ["officialCiteRate", view.metrics.officialSiteCited] as const,
    ["ownedCiteRate", view.metrics.ownedPageCited] as const,
  ];

  return (
    <section aria-labelledby="home-summary-title" className="space-y-6">
      <div className="space-y-3">
        <h2 id="home-summary-title" className="text-lg font-semibold">{overview("title")}</h2>
        <p className="max-w-2xl text-sm leading-7 text-muted-foreground">
          {dashboard("scopeDefault", { brand: view.scope.brandName })}
        </p>
        <EntryNav
          label={dashboard("entriesTitle")}
          entries={scopedEntries}
          titleFor={(id) => messages.modules[moduleTitleKey(id)]}
          openLabel={(title) => dashboard("openEntry", { title })}
        />
      </div>

      {home.operatingLoop ? (
        <OperatingLoopCard progress={home.operatingLoop} locale={locale} messages={messages.operatingLoop} />
      ) : (
        <section aria-labelledby="operating-loop-title" className="rounded-2xl border bg-card p-5">
          <h2 id="operating-loop-title" className="text-lg font-semibold">{messages.operatingLoop.title}</h2>
          <p role="alert" className="mt-2 text-sm leading-6 text-muted-foreground">{messages.operatingLoop.unavailable}</p>
        </section>
      )}

      {view.channelSelectionRequired ? (
        <p className="rounded-xl border px-4 py-3 text-sm" role="status">
          {overview("channelSelectionRequired")}{" "}
          <Link className="underline" href={overviewScopePath("/dashboard/monitoring/overview", {
            brandId: view.scope.brandId,
            sourceMode: view.scope.sourceMode,
          })}>{overview("title")}</Link>
        </p>
      ) : view.conditionSelectionRequired ? (
        <section aria-label={overview("conditionScopeTitle")} className="min-w-0 space-y-3 rounded-xl border border-dashed bg-card px-4 py-4 text-sm" role="status">
          <p className="break-words leading-6">
            {overview("conditionSelectionRequired")}{" "}
            <Link className="underline underline-offset-4" href={overviewScopePath("/dashboard/monitoring/overview", homeChannelScope)}>
              {overview("title")}
            </Link>
          </p>
          <nav aria-label={overview("conditionScopeTitle")} className="flex min-w-0 flex-wrap gap-2">
            {view.conditionOptions.map((option) => (
              <Link
                key={option.value}
                href={overviewScopePath("/dashboard/monitoring/overview", {
                  ...homeChannelScope,
                  condition: option.value,
                })}
                prefetch={false}
                className={[
                  "inline-flex min-h-10 min-w-0 max-w-full flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs leading-5 break-words outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                  option.incomplete
                    ? "border-amber-300 bg-amber-50/70 text-foreground"
                    : "bg-background hover:bg-secondary/50",
                ].join(" ")}
              >
                <span className="min-w-0 wrap-anywhere">{conditionScopeLabel(option, overview, { includeIncompleteSuffix: false })}</span>
                {option.incomplete ? (
                  <span className="shrink-0 rounded-md border border-amber-400/70 bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                    {overview("incompleteConditionBadge")}
                  </span>
                ) : null}
              </Link>
            ))}
          </nav>
        </section>
      ) : (
        <div className="space-y-2">
          {view.activeCondition ? (
            <p className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border bg-secondary/70 px-4 py-2.5 text-xs leading-5">
              <span className="min-w-0 font-medium break-words wrap-anywhere">
                {overview("activeConditionSummary", { condition: conditionScopeLabel(view.activeCondition, overview, { includeIncompleteSuffix: false }) })}
              </span>
              {view.activeCondition.incomplete ? (
                <span className="shrink-0 rounded-md border border-amber-400/70 bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                  {overview("incompleteConditionBadge")}
                </span>
              ) : null}
              <Link
                href={overviewScopePath("/dashboard/monitoring/overview", {
                  ...homeChannelScope,
                  condition: view.activeCondition.value,
                })}
                prefetch={false}
                className="shrink-0 text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
              >
                {overview("openConditionOverview")}
              </Link>
            </p>
          ) : null}
          <CollectionLine
            capture={view.collection.lastCapturedAt
              ? overview("lastCapture", { time: formatDateTime(locale, new Date(view.collection.lastCapturedAt)) })
              : overview("noCapture")}
            expired={view.collection.capabilityExpired ? overview("capabilityExpired") : null}
          />
        </div>
      )}

      {view.smallSample && !selectionBlocked ? (
        <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground" role="status">
          {overview("smallSample")}
        </p>
      ) : null}

      {selectionBlocked ? null : <div className="space-y-3">
        <h3 className="text-base font-semibold">{dashboard("metricsTitle")}</h3>
        {view.fixedQuestionCoverage.status === "unknown" && view.sampleCount > 0 ? (
          <p role="status" className="break-words rounded-xl border border-amber-300 bg-amber-50/70 px-4 py-2.5 text-xs leading-5 text-amber-900">
            {view.fixedQuestionCoverage.reason === "multiple-prompt-sets"
              ? overview("fixedCoverageMultipleHint")
              : view.fixedQuestionCoverage.reason === "frozen-set-unavailable"
                ? overview("fixedCoverageUnavailableHint")
                : overview("fixedCoverageUnknownHint")}
          </p>
        ) : view.fixedQuestionCoverage.status === "known" && view.fixedQuestionCoverage.questions.some((q) => q.missingReason !== null) ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/20 bg-secondary/70 px-4 py-2.5 text-xs leading-5">
            <p className="min-w-0 break-words font-medium">
              {overview("fixedCoverageKnownBanner", {
                version: formatNumber(locale, view.fixedQuestionCoverage.promptSetVersion ?? 1),
                fixed: formatNumber(locale, view.fixedQuestionCoverage.fixedCount ?? 0),
              })}
            </p>
            <Link
              href={overviewScopePath("/dashboard/monitoring/overview", homeChannelScope)}
              prefetch={false}
              className="shrink-0 font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
            >
              {overview("openConditionOverview")}
            </Link>
          </div>
        ) : null}
        <div className="grid gap-4 lg:grid-cols-4">
          <CoverageCard
            title={overview("coverageTitle")}
            validText={view.coverage.status === "na"
              ? (view.coverage.reason === "no-due-slots" ? overview("coverageNotDue") : overview("coverageNoPlan"))
              : overview("coverageValid", {
                rate: formatRate(locale, view.coverage.validRate),
                valid: formatNumber(locale, view.coverage.valid),
                planned: formatNumber(locale, view.coverage.planned),
              })}
            eligibleText={view.coverage.status === "ready"
              ? overview("coverageEligible", {
                rate: formatRate(locale, view.coverage.eligibleRate),
                eligible: formatNumber(locale, view.coverage.eligible),
                planned: formatNumber(locale, view.coverage.planned),
              })
              : (view.searchEligibility.valid > 0
                ? overview("scopeValidEligible", {
                  valid: formatNumber(locale, view.searchEligibility.valid),
                  eligible: formatNumber(locale, view.searchEligibility.eligible),
                })
                : null)}
            counts={view.coverage.status === "ready"
              ? overview("coverageCounts", {
                valid: formatNumber(locale, view.coverage.valid),
                failed: formatNumber(locale, view.coverage.failed),
                pending: formatNumber(locale, view.coverage.pending),
                paused: formatNumber(locale, view.coverage.paused),
              })
              : null}
            network={view.coverage.status === "ready"
              ? overview("coverageNetworkUnknown", { count: formatNumber(locale, view.coverage.networkUnknown) })
              : null}
            distribution={(() => {
              const dist = view.coverage.status === "ready"
                ? view.coverage.searchDistribution
                : view.searchEligibility.searchDistribution;
              const total = dist.triggered + dist.notTriggered + dist.unknown;
              return total > 0
                ? overview("searchDistributionLine", {
                  triggered: formatNumber(locale, dist.triggered),
                  notTriggered: formatNumber(locale, dist.notTriggered),
                  unknown: formatNumber(locale, dist.unknown),
                })
                : null;
            })()}
            reasons={(() => {
              const reasonCounts = view.coverage.status === "ready"
                ? view.coverage.ineligibleReasons
                : view.searchEligibility.ineligibleReasons;
              const entries = Object.entries(reasonCounts).filter(([, count]) => count > 0);
              if (entries.length === 0) return null;
              return overview("ineligibleReasonsLine", {
                items: entries
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([reason, count]) => `${overview(`ineligibleReason_${reason}` as Parameters<typeof overview>[0])} ${formatNumber(locale, count)}`)
                  .join(" · "),
              });
            })()}
          />
          {metrics.map(([key, metric]) => {
            const labels = homeMetricLabels(overview, locale, metric);
            const noWebsite = key === "officialCiteRate" && !view.scope.hasOfficialWebsite;
            const equalWeightHint = noWebsite
              ? overview("officialNa")
              : metric.fixedQuestions === null
                ? overview("equalWeightHintUnknown", {
                  covered: formatNumber(locale, metric.coveredQuestions),
                })
                : overview("equalWeightHint", {
                  covered: formatNumber(locale, metric.coveredQuestions),
                  fixed: formatNumber(locale, metric.fixedQuestions),
                });
            const missingCount = !noWebsite && metric.fixedQuestions !== null
              ? Math.max(0, metric.fixedQuestions - metric.coveredQuestions)
              : 0;
            return (
              <MetricCard
                key={key}
                title={overview(key)}
                metric={metric}
                locale={locale}
                equalWeightHint={equalWeightHint}
                coverageHint={!noWebsite && metric.status === "na" ? equalWeightHint : null}
                missingHint={missingCount > 0 && metric.status === "ready"
                  ? overview("missingQuestionsLine", { count: formatNumber(locale, missingCount) })
                  : null}
                pooledHint={overview("pooledHint", {
                  rate: formatRate(locale, metric.pooled.rate),
                  num: formatNumber(locale, metric.pooled.numerator),
                  den: formatNumber(locale, metric.pooled.denominator),
                })}
                unknownRatioLabel={overview("unknownRatio", {
                  ratio: formatRate(locale, metric.unknownRatio),
                })}
                judgedLabel={labels.judgedLabel}
                citationLabel={labels.citationLabel}
                metricNa={overview("metricNa")}
                officialNa={overview("officialNa")}
                ownedNa={overview("ownedNa")}
                citationNa={overview("citationNa")}
              />
            );
          })}
        </div>
      </div>}

      <div className="space-y-3">
        <h3 className="text-base font-semibold">{overview("suggestions")}</h3>
        <TaskSummaryList items={view.suggestions} messages={messages.evidenceOverview} empty={overview("suggestionsEmpty")} />
      </div>

      <div className="space-y-3">
        <h3 className="text-base font-semibold">{overview("activeTasks")}</h3>
        <TaskSummaryList items={view.activeTasks} messages={messages.evidenceOverview} empty={overview("activeTasksEmpty")} />
      </div>

      <div className="space-y-3">
        <h3 className="text-base font-semibold">{dashboard("nextTitle")}</h3>
        <div className="flex flex-wrap gap-2">
          {view.nextActions
            .filter((action) => !(home.readOnly && action.kind === "start_monitoring"))
            .map((action) => (
              <Button key={action.id} asChild variant={action.kind === "start_monitoring" ? "default" : "outline"}>
                <Link href={action.href} prefetch={false}>{nextLabel(overview, action.kind)}</Link>
              </Button>
            ))}
        </div>
      </div>
    </section>
  );
}

function homeMetricLabels(
  overview: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>,
  locale: "zh-CN" | "en",
  metric: RateBreakdown,
) {
  const judgedLabel = metric.consideredCount > 0
    ? overview("judgedDenominator", {
      judged: formatNumber(locale, metric.judgedCount),
      considered: formatNumber(locale, metric.consideredCount),
    })
    : null;
  const citationLabel = metric.citationComplete != null && metric.consideredCount > 0
    ? overview("citationCoverage", {
      complete: formatNumber(locale, metric.citationComplete),
      eligible: formatNumber(locale, metric.consideredCount),
      judged: formatNumber(locale, metric.citationJudged ?? 0),
    })
    : null;
  return { judgedLabel, citationLabel };
}

function moduleTitleKey(id: (typeof entryOrder)[number]) {
  switch (id) {
    case "brands": return "brandsTitle" as const;
    case "monitoring": return "monitoringTitle" as const;
    case "optimization": return "optimizationTitle" as const;
    case "content": return "contentTitle" as const;
    case "reports": return "reportsTitle" as const;
  }
}

function nextLabel(
  overview: (key: "startMonitoring" | "viewAnswers" | "viewTasks") => string,
  kind: "start_monitoring" | "view_answers" | "view_tasks",
) {
  switch (kind) {
    case "start_monitoring": return overview("startMonitoring");
    case "view_answers": return overview("viewAnswers");
    case "view_tasks": return overview("viewTasks");
  }
}

function EntryNav({
  label,
  entries,
  titleFor,
  openLabel,
}: {
  label: string;
  entries: Array<{ id: (typeof entryOrder)[number]; href: string }>;
  titleFor: (id: (typeof entryOrder)[number]) => string;
  openLabel: (title: string) => string;
}) {
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-2">
        {entries.map((entry) => {
          const title = titleFor(entry.id);
          return (
            <li key={entry.id}>
              <Button asChild variant="outline">
                <Link href={entry.href} prefetch={false}>{openLabel(title)}</Link>
              </Button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
