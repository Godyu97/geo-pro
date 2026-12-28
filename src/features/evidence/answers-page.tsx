import type { ReactNode } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatCount, formatNumber } from "@/lib/i18n/format";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIntakeOrigin } from "@/features/brands/intake";
import { ApplyMockEvidenceButton } from "@/features/functional-mock/run-buttons";
import { workspaceBrandViewer } from "../team-access/brand-scope";
import { WorkspaceFragmentFocus } from "@/components/layout/workspace-fragment-focus";
import { Button } from "@/components/ui/button";
import {
  answerListFilterActive,
  answerListFiltersFromSearch,
  answerListPath,
  clusterOptions,
  filterAnswerList,
  matchesFrozenQuestion,
} from "./answer-list";
import { answerListRows, readAnswerListContext } from "./answer-list-context";
import { ManualEvidenceForm } from "./manual-evidence-form";
import { canReadOriginalAnswer, readManualEvidenceContext } from "./commands";
import { readEvidenceAnswerList } from "./overview-commands";
import { overviewScopeFromSearch, overviewScopePath } from "./overview-contracts";
import { channelVersionLabel, conditionScopeLabel, OverviewScopeForm } from "./scope-form";

const actionClass = "h-auto max-w-full whitespace-normal text-left";
const relatedClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 break-words outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const itemClass = "min-w-0 rounded-2xl border bg-card p-4";
const emptyClass = "min-w-0 rounded-2xl border border-dashed bg-card px-4 py-8 text-center text-sm leading-7 break-words text-muted-foreground";

function relatedLinks(
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>,
  input: { overviewHref: string; competitorsHref: string; captureHref: string },
) {
  return [
    { href: input.overviewHref, label: t("backOverview") },
    { href: input.competitorsHref, label: t("competitors") },
    { href: input.captureHref, label: t("openCapture") },
  ] as const;
}

function AnswerCanvas({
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
  return { title: t("answersTitle"), robots: { index: false, follow: false } };
}

export default async function EvidenceAnswersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const locale = await getLocale();
  const messages = getMessages(locale).evidenceOverview;
  const t = await getTranslator("evidenceOverview");
  const te = await getTranslator("evidence");
  const connection = getConnection();
  const requested = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  const scope = await workspaceBrandViewer(connection, session.user.id, requested);
  const mockLane = brandIntakeOrigin(await headers())?.mode === "mock";
  const title = t("answersTitle");
  const brandsAction = (
    <Button asChild className={actionClass}>
      <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
    </Button>
  );

  const brandId = scope?.brandId;

  if (!brandId) {
    if (requested) notFound();
    return (
      <AnswerCanvas
        title={title}
        summary={<p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("answersNoBrand")}</p>}
        primary={brandsAction}
        relatedLabel={t("relatedEntries")}
        related={relatedLinks(t, {
          overviewHref: "/dashboard/monitoring/overview",
          competitorsHref: "/dashboard/monitoring/competitors",
          captureHref: "/dashboard/monitoring/capture",
        })}
      />
    );
  }

  const brandQuery = `?brandId=${encodeURIComponent(brandId)}`;
  const brandRelated = relatedLinks(t, {
    overviewHref: `/dashboard/monitoring/overview${brandQuery}`,
    competitorsHref: `/dashboard/monitoring/competitors${brandQuery}`,
    captureHref: `/dashboard/monitoring/capture${brandQuery}`,
  });
  const parsed = overviewScopeFromSearch(params, { brandId, sourceMode: "model_api" });
  if (!parsed.success) {
    return (
      <AnswerCanvas
        title={title}
        summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{t("invalidScope")}</p>}
        primary={brandId ? (
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/monitoring/answers?brandId=${brandId}`} prefetch={false}>{t("clearFilters")}</Link>
          </Button>
        ) : undefined}
        relatedLabel={t("relatedEntries")}
        related={brandRelated}
      />
    );
  }

  const filters = answerListFiltersFromSearch(params);
  const scopePath = overviewScopePath("/dashboard/monitoring/answers", parsed.data);
  if (!filters.success) {
    return (
      <AnswerCanvas
        title={title}
        summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{t("invalidListFilters")}</p>}
        primary={(
          <Button asChild variant="outline" className={actionClass}>
            <Link href={scopePath} prefetch={false}>{t("clearListFilters")}</Link>
          </Button>
        )}
        relatedLabel={t("relatedEntries")}
        related={brandRelated}
      >
        <OverviewScopeForm scope={parsed.data} t={t} />
      </AnswerCanvas>
    );
  }

  const answerList = await readEvidenceAnswerList(connection, session.user.id, parsed.data, filters.data.observedRegion);
  if ("error" in answerList) {
    return (
      <AnswerCanvas
        title={title}
        summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{te(answerList.error)}</p>}
        primary={answerList.error === "NOT_FOUND" ? brandsAction : undefined}
        relatedLabel={t("relatedEntries")}
        related={brandRelated}
      />
    );
  }

  const listContext = await readAnswerListContext(
    connection,
    session.user.id,
    parsed.data.brandId,
    answerList.answers.map((answer) => answer.observationId),
    Boolean(filters.data.q),
  );
  const details = answerListRows(answerList.answers, listContext);
  const rows = answerList.answers.map((answer) => {
    const detail = details.get(answer.observationId);
    return {
      ...answer,
      answerText: detail?.answerText ?? "",
      citationSetState: detail?.citationSetState ?? null,
      clusterId: detail?.cluster?.id ?? null,
      cluster: detail?.cluster ?? null,
    };
  });
  const visible = filterAnswerList(rows, filters.data);
  const clusters = clusterOptions(
    rows.flatMap((row) => row.cluster ? [row.cluster] : []),
    filters.data.cluster,
    (index) => t("clusterUnnamed", { index: formatNumber(locale, index) }),
  );
  const overviewHref = overviewScopePath("/dashboard/monitoring/overview", parsed.data);
  const { sourceMode, channel, channelId, condition } = parsed.data;
  const trackFiltered = sourceMode === "consumer_ui";
  const listFiltered = answerListFilterActive(filters.data);
  const citationStateLabels = {
    complete: te("complete"),
    partial: te("citationPartial"),
    missing: te("citationMissing"),
    unsupported: te("citationUnsupported"),
  };
  const canClearFilters = Boolean(channel || channelId || condition || trackFiltered || listFiltered);
  const clearScopePath = listFiltered ? scopePath : overviewScopePath("/dashboard/monitoring/answers", {
    ...parsed.data,
    sourceMode: "model_api",
    channel: undefined,
    channelId: undefined,
    condition: undefined,
  });
  const selectedChannel = answerList.channelOptions.find((option) => option.value === channel);
  const selectedCondition = answerList.conditionOptions.find((option) => option.value === condition);
  const selectedCluster = clusters.find((cluster) => cluster.id === filters.data.cluster);
  const selectedQuestion = filters.data.frozenQuestion;
  const questionAnswer = selectedQuestion ? answerList.answers.find((answer) => matchesFrozenQuestion(answer, selectedQuestion)) : undefined;
  const selectionBlocked = answerList.channelSelectionRequired
    || answerList.conditionSelectionRequired
    || answerList.conditionNotFound;
  const versions = new Set(rows.flatMap(({ analysisRuleVersion }) => analysisRuleVersion ? [analysisRuleVersion] : []));
  if (filters.data.analysisRuleVersion) versions.add(filters.data.analysisRuleVersion);
  const evidenceFields = [
    {
      name: "networkTrigger",
      label: t("searchTrigger"),
      options: new Map([
        ["triggered", te("networkTriggerTriggered")],
        ["not_triggered", te("networkTriggerNotTriggered")],
        ["unknown", te("networkTriggerUnknown")],
      ]),
    },
    {
      name: "eligibility",
      label: t("searchQualification"),
      options: new Map([["included", t("includedInE")], ["excluded", t("excludedFromE")]]),
    },
    {
      name: "analysisRuleVersion",
      label: t("analysisRuleVersion"),
      options: new Map([...versions].sort().map((version) => [version, version])),
    },
  ] as const;
  const activeFilters = [
    ...evidenceFields.flatMap(({ name, label, options }) => {
      const value = filters.data[name];
      return value ? [{ label, value: options.get(value) ?? value }] : [];
    }),
    { label: t("track"), value: t(sourceMode === "model_api" ? "trackApi" : "trackConsumer") },
    ...(channel ? [{
      label: t("officialChannelVersion"),
      value: channelVersionLabel(channel, selectedChannel?.displayName ?? null, t),
    }] : channelId ? [{ label: t("channel"), value: channelId }] : []),
    ...(condition ? [{
      label: t("conditionScopeTitle"),
      value: selectedCondition ? conditionScopeLabel(selectedCondition, t) : t("unavailableConditionOption"),
    }] : []),
    ...(filters.data.observedRegion ? [{
      label: t("observedRegion"),
      value: filters.data.observedRegion === "unknown" ? te("unknown") : filters.data.observedRegion,
    }] : []),
    ...(selectedCluster ? [{ label: t("cluster"), value: selectedCluster.label }] : []),
    ...(questionAnswer?.frozenQuestion ? [
      { label: t("question"), value: questionAnswer.questionText },
      { label: t("frozenQuestionVersion"), value: formatNumber(locale, questionAnswer.frozenQuestion.version) },
    ] : []),
    ...(filters.data.q ? [{ label: t("keyword"), value: filters.data.q }] : []),
    ...(["mentioned", "recommended", "officialSiteCited"] as const).flatMap((key) => {
      const value = filters.data[key];
      return value ? [{ label: te(key), value: te(value) }] : [];
    }),
    ...(filters.data.citationSetState ? [{
      label: te("nativeCitationCompleteness"),
      value: citationStateLabels[filters.data.citationSetState],
    }] : []),
  ];
  const canWrite = scope.role !== null && scope.role !== "read_only";
  const canOpenOriginal = canReadOriginalAnswer(scope.role, scope.isPlatformAdmin);
  const manualContext = canWrite ? await readManualEvidenceContext(connection, session.user.id, parsed.data.brandId) : null;
  const answerCount = formatCount(locale, visible.length, listFiltered
    ? { one: messages.listResultCountOne, other: messages.listResultCountOther }
    : { one: messages.answerCountOne, other: messages.answerCountOther });

  return (
    <AnswerCanvas
      title={title}
      summary={(
        <>
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("answersDescription")}</p>
          <p className="max-w-full break-words text-sm font-medium">{answerList.scope.brandName}</p>
        </>
      )}
      relatedLabel={t("relatedEntries")}
      related={relatedLinks(t, {
        overviewHref,
        competitorsHref: `/dashboard/monitoring/competitors${brandQuery}${trackFiltered || params.track ? `&track=${sourceMode}` : ""}`,
        captureHref: `/dashboard/monitoring/capture${brandQuery}`,
      })}
    >
      <OverviewScopeForm
        scope={parsed.data}
        t={t}
        channelOptions={answerList.channelOptions}
        conditionOptions={answerList.conditionOptions}
        list={{
          filter: filters.data,
          evidenceFields,
          clusters,
          labels: {
            keyword: t("keyword"),
            keywordHint: t("keywordHint"),
            cluster: t("cluster"),
            clusterAny: t("clusterAny"),
            mentioned: te("mentioned"),
            recommended: te("recommended"),
            officialSiteCited: te("officialSiteCited"),
            citationSetState: te("nativeCitationCompleteness"),
            citationStates: citationStateLabels,
            any: t("scopeAny"),
            yes: te("true"),
            no: te("false"),
            unknown: te("unknown"),
          },
        }}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <ul aria-label={t("activeFilters")} className="flex min-w-0 flex-wrap gap-2">
          {activeFilters.map(({ label, value }) => (
            <li key={label} className="max-w-full rounded-md border bg-secondary/40 px-2 py-1 text-xs wrap-anywhere">
              {t("filterLabel", { label, value })}
            </li>
          ))}
        </ul>
        {!selectionBlocked ? <p className="break-words text-sm text-muted-foreground">{answerCount}</p> : null}
        {canClearFilters ? (
          <Button asChild variant="outline" className={actionClass}>
            <Link href={clearScopePath} prefetch={false}>{t("clearListFilters")}</Link>
          </Button>
        ) : null}
      </div>
      {manualContext && (
        <ManualEvidenceForm mode="create" context={manualContext} messages={getMessages(locale).evidence} />
      )}
      {mockLane && canWrite && (
        <div className="min-w-0 space-y-2">
          <p className="max-w-2xl break-words text-sm leading-7 text-muted-foreground">{te("mockEvidenceNote")}</p>
          <ApplyMockEvidenceButton
            brandId={brandId}
            label={te("applyMockEvidence")}
            pendingLabel={te("mockEvidencePending")}
            doneLabel={te("mockEvidenceDone")}
            failedLabel={te("mockEvidenceFailed")}
          />
        </div>
      )}

      {answerList.channelSelectionRequired ? (
        <p className={emptyClass} role="status">{t("channelSelectionRequired")}</p>
      ) : answerList.conditionSelectionRequired ? (
        <section className="min-w-0 space-y-3 rounded-2xl border border-dashed bg-card p-5" role="status">
          <p className="break-words text-sm leading-6">{t("conditionSelectionRequired")}</p>
          <nav aria-label={t("conditionScopeTitle")} className="flex min-w-0 flex-wrap gap-2">
            {answerList.conditionOptions.map((option) => (
              <Link
                key={option.value}
                href={answerListPath("/dashboard/monitoring/answers", { ...parsed.data, condition: option.value }, filters.data)}
                prefetch={false}
                className={relatedClass}
              >
                {conditionScopeLabel(option, t)}
              </Link>
            ))}
          </nav>
        </section>
      ) : answerList.conditionNotFound ? (
        <section className="min-w-0 space-y-3 rounded-2xl border border-amber-300 bg-amber-50/70 p-5" role="status">
          <p className="break-words text-sm leading-6">{t("conditionNotFound")}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            {answerList.conditionOptions.map((option) => (
              <Link
                key={option.value}
                href={answerListPath("/dashboard/monitoring/answers", { ...parsed.data, condition: option.value }, filters.data)}
                prefetch={false}
                className={relatedClass}
              >
                {conditionScopeLabel(option, t)}
              </Link>
            ))}
            <Button asChild variant="outline" className={actionClass}>
              <Link href={overviewScopePath("/dashboard/monitoring/answers", { ...parsed.data, condition: undefined })} prefetch={false}>
                {t("clearConditionFilter")}
              </Link>
            </Button>
          </div>
        </section>
      ) : !answerList.hasScopedAnswers ? (
        <p className={emptyClass}>{t("emptyAnswers")}</p>
      ) : visible.length === 0 ? (
        <p className={emptyClass}>{t("noMatch")}</p>
      ) : (
        <ul className="min-w-0 space-y-3">
          <WorkspaceFragmentFocus key={locale} prefix="answer-" />
          {visible.map((answer) => (
            <li key={answer.observationId} id={`answer-${answer.observationId}`} tabIndex={-1} className={`${itemClass} scroll-mt-20 focus:ring-2 focus:ring-ring`}>
              <p className="text-sm font-medium break-words wrap-anywhere">{answer.questionText}</p>
              <dl className="mt-3 grid min-w-0 gap-2 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
                {evidenceFields.map(({ name, label, options }) => (
                  <div key={name} className="min-w-0 wrap-anywhere">
                    <dt>{label}</dt>
                    <dd className="font-medium text-foreground">{options.get(answer[name] ?? "") ?? t("notRecorded")}</dd>
                  </div>
                ))}
                <div className="min-w-0">
                  <dt className="break-words">{te("mentioned")}</dt>
                  <dd className="break-words">{te(answer.mentioned)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="break-words">{te("recommended")}</dt>
                  <dd className="break-words">{te(answer.recommended)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="break-words">{te("officialSiteCited")}</dt>
                  <dd className="break-words">{te(answer.officialSiteCited)}</dd>
                </div>
                {answer.citationSetState ? (
                  <div className="min-w-0">
                    <dt className="break-words">{te("nativeCitationCompleteness")}</dt>
                    <dd className="break-words">{citationStateLabels[answer.citationSetState]}</dd>
                  </div>
                ) : null}
              </dl>
              {canOpenOriginal ? (
                <div className="mt-4">
                  <Button asChild className={actionClass}>
                    <Link href={answerListPath(`/dashboard/monitoring/evidence/${answer.observationId}`, parsed.data, filters.data)} prefetch={false}>
                      {te("openEvidence")}
                    </Link>
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </AnswerCanvas>
  );
}
