import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import { competitorSourcesPath, sourceCitationReturn } from "../competitors/citation-navigation";
import { formatMinorUnits } from "../monitoring/format";
import { publicationCitationReturn, publicationCitationsPath } from "../content/publication-citation-scope";
import { canReturnToPublicationCitations } from "../content/publication-citations";
import { Button } from "@/components/ui/button";
import { WorkspaceBrandSync } from "@/components/layout/workspace-brand-context";
import { WorkspaceFragmentFocus } from "@/components/layout/workspace-fragment-focus";
import { listActionDrafts } from "../optimization/action-drafts";
import { generateOptimizationAction } from "../optimization/actions";
import { listTasksForObservation } from "../optimization/commands";
import { ActionDraftPanel } from "../optimization/draft-panel";
import { optimizationDetailHref } from "../optimization/filters";
import { TaskSummaryList } from "../optimization/task-summary";
import { authorizeBrandActor } from "../team-access/brand-scope";
import { AnalysisDraftPanel } from "./analysis-draft-form";
import { CitationOwnershipForm } from "./citation-ownership-form";
import { CitationAnswerText, CitationPassageNavigation, LocateCitationPassage } from "./citation-passages";
import { readManualEvidenceContext, readObservation } from "./commands";
import { canAppendReferenceLink, isNativeCitationOrigin, isReferenceLinkOrigin } from "./contracts";
import { ReferenceLinkForm } from "./reference-link-form";
import { ManualEvidenceForm } from "./manual-evidence-form";
import { EvidenceDetailStatus } from "./detail-status";
import { answerListFiltersFromSearch, answerListPath } from "./answer-list";
import { overviewScopeForReturn, overviewScopePath } from "./overview-contracts";
import { ReviseAnalysisForm } from "./revise-form";

const panelClass = "min-w-0 space-y-3 rounded-2xl border bg-card p-4 sm:p-5";
const returnActionClass = "h-auto min-h-10 max-w-full px-3 py-2 text-left whitespace-normal";
const citationFocusClass = "scroll-mt-20 focus:outline-2 focus:outline-ring";

export async function generateMetadata() {
  const t = await getTranslator("evidence");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function EvidenceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ observationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const { observationId } = await params;
  const query = await searchParams;
  const locale = await getLocale();
  const t = await getTranslator("evidence");
  const overview = await getTranslator("evidenceOverview");
  const optimization = await getTranslator("optimization");
  let detail;
  try {
    detail = await readObservation(getConnection(), session.user.id, observationId);
  } catch {
    console.error("evidence-detail-read-unavailable");
    return <EvidenceDetailStatus state="failed" />;
  }
  if (!detail) notFound();

  const { observation, citations, citationSuggestions, analyses, latestAnalysis, citationPool, drafts, capture, source, officialModels, citationPassages, searchEvidence, consumerSearchEvidence, officialSiteCitation } = detail;
  const { requestedModel, reportedModel } = officialModels ?? {};
  const isDraft = observation.evidenceState === "draft_evidence";
  const evidenceMessages = getMessages(locale).evidence;
  const citationReturn = publicationCitationReturn(query);
  const [actionDrafts, writeScope, returnAllowed, linkedTasks] = await Promise.all([
    listActionDrafts(getConnection(), session.user.id, observation.brandId, observation.id),
    authorizeBrandActor(getConnection(), session.user.id, observation.brandId, "write"),
    citationReturn && canReturnToPublicationCitations(getConnection(), session.user.id, citationReturn.publicationId, observation.brandId),
    isDraft ? [] : listTasksForObservation(getConnection(), observation).catch(() => {
      console.error("evidence-linked-tasks-read-unavailable");
      return null;
    }),
  ]);
  const publicationHref = citationReturn && returnAllowed
    ? `${publicationCitationsPath(citationReturn.publicationId, citationReturn.scope)}#answer-${observation.id}`
    : null;
  const sourceReturn = sourceCitationReturn(query);
  const targetCitation = sourceReturn && citations.find((item) => item.id === sourceReturn.targetId);
  const sourcesFragment = targetCitation ? `source-${targetCitation.id}` : "citation-sources";
  const sourcesHref = sourceReturn
    ? `${competitorSourcesPath({ brandId: observation.brandId, track: observation.sourceMode }, {
      ...sourceReturn.page, citationId: targetCitation ? sourceReturn.page.citationId : undefined,
    })}#${sourcesFragment}`
    : null;
  const canWrite = Boolean(writeScope);
  const label = (value: "true" | "false" | "unknown") => t(value);
  const requestedNetwork = observation.requestedNetworkMode === "on"
    ? "requestedNetworkOn"
    : observation.requestedNetworkMode === "off"
      ? "requestedNetworkOff"
      : "requestedNetworkUnknown";
  const networkTrigger = observation.networkTrigger === "triggered"
    ? "networkTriggerTriggered"
    : observation.networkTrigger === "not_triggered"
      ? "networkTriggerNotTriggered"
      : "networkTriggerUnknown";
  const preserved = overviewScopeForReturn(query, {
    brandId: observation.brandId,
    sourceMode: observation.sourceMode,
  });
  const parsedFilters = answerListFiltersFromSearch(query);
  const answersHref = `${parsedFilters.success
    ? answerListPath("/dashboard/monitoring/answers", preserved, parsedFilters.data)
    : overviewScopePath("/dashboard/monitoring/answers", preserved)}#answer-${observation.id}`;
  const overviewHref = overviewScopePath("/dashboard/monitoring/overview", preserved);
  const manualContext = isDraft
    && observation.sourceMode === "consumer_ui"
    && (observation.captureMethod === "manual" || observation.captureMethod === "assisted")
    ? await readManualEvidenceContext(getConnection(), session.user.id, observation.brandId)
    : null;
  const costText = capture.costState === "known" && capture.actualMinor !== null && capture.currency
    ? t("costKnown", { amount: formatMinorUnits(locale, capture.actualMinor, capture.currency) })
    : capture.costState === "none"
      ? t("costNone")
      : t("costPending");
  const capturedDate = new Date(observation.capturedAt);
  const capturedAtText = Number.isNaN(capturedDate.getTime())
    ? observation.capturedAt
    : formatDateTime(locale, capturedDate);

  const hasCitationPassages = Object.keys(citationPassages).length > 0;
  const content = (
    <div className="min-w-0 space-y-6">
      <WorkspaceBrandSync brandId={observation.brandId} />
      <header className="min-w-0 space-y-3">
        <h1 className="wrap-anywhere text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("description")}</p>
        <nav aria-label={overview("relatedEntries")} className="flex flex-wrap gap-2">
          {sourcesHref ? (
            <Button asChild className={returnActionClass}>
              <a href={sourcesHref}>{getMessages(locale).competitorAnalysis.backToCitations}</a>
            </Button>
          ) : null}
          {publicationHref ? (
            <Button asChild className={returnActionClass}>
              <Link href={publicationHref} prefetch={false}>{getMessages(locale).publicationCitations.backToMatches}</Link>
            </Button>
          ) : null}
          <Button asChild variant={sourcesHref || publicationHref ? "outline" : "default"} className={returnActionClass}>
            <Link href={answersHref} prefetch={false}>{overview("backAnswers")}</Link>
          </Button>
          <Button asChild variant="outline" className={returnActionClass}>
            <Link href={overviewHref} prefetch={false}>{overview("backOverview")}</Link>
          </Button>
        </nav>
        {sourceReturn && !targetCitation ? (
          <p role="status" className="text-sm text-muted-foreground">{t("sourceCitationMissing")}</p>
        ) : null}
      </header>
      <div className={panelClass}>
        <section className="space-y-2">
          <h2 className="font-semibold">{t("question")}</h2>
          <p className="wrap-anywhere text-sm leading-6">{observation.questionText}</p>
        </section>
        {hasCitationPassages ? (
          <CitationAnswerText text={observation.answerText} label={t("rawAnswer")} returnLabel={t("citationPassageReturn")} />
        ) : (
          <section aria-labelledby="answer-text-heading" className="space-y-2">
            <h2 id="answer-text-heading" className="font-semibold">{t("rawAnswer")}</h2>
            <p className="wrap-anywhere whitespace-pre-wrap rounded-lg border bg-background p-3 text-sm leading-6">{observation.answerText}</p>
          </section>
        )}
        <dl className="grid gap-3 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div>
            <dt className="text-muted-foreground">{t("evidenceState")}</dt>
            <dd>{t(observation.evidenceState)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("fingerprint")}</dt>
            <dd className="wrap-anywhere">{observation.fingerprint}</dd>
          </div>
        </dl>
      </div>
      {!isDraft && (
        <section aria-labelledby="linked-tasks" className="min-w-0 space-y-3">
          <h2 id="linked-tasks" className="text-lg font-semibold">{t("linkedTasks")}</h2>
          {linkedTasks ? (
            <TaskSummaryList
              items={linkedTasks.map((task) => ({ ...task, href: optimizationDetailHref(task.id) }))}
              messages={getMessages(locale).evidenceOverview}
              empty={t("linkedTasksEmpty")}
            />
          ) : (
            <p role="alert" className="text-sm text-muted-foreground">{t("linkedTasksUnavailable")}</p>
          )}
        </section>
      )}
      <section className={panelClass}>
        <h2 className="font-semibold">{t("samplingConditions")}</h2>
        <dl className="grid gap-3 text-sm wrap-anywhere sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">{t("targetRegion")}</dt>
            <dd>{observation.targetRegion}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("observedRegion")}</dt>
            <dd>{observation.observedRegion === "unknown" ? t("observedRegionUnknown") : observation.observedRegion}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("newSession")}</dt>
            <dd>{label(observation.newSession)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("productMode")}</dt>
            <dd>{label(observation.productMode)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("requestedNetwork")}</dt>
            <dd>{t(requestedNetwork)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("networkTrigger")}</dt>
            <dd>{t(networkTrigger)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("captureCost")}</dt>
            <dd>{costText}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("capturedAt")}</dt>
            <dd><time dateTime={observation.capturedAt}>{capturedAtText}</time></dd>
          </div>
          {source ? (
            <>
              <div>
                <dt className="text-muted-foreground">{t("channelVersion")}</dt>
                <dd>{t("channelVersionValue", {
                  name: source.channelDisplayName ?? source.channelId,
                  version: formatNumber(locale, source.channelVersion),
                })}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("sourceRun")}</dt>
                <dd>
                  <Link
                    className="underline underline-offset-4"
                    href={`/dashboard/monitoring/runs/${encodeURIComponent(source.runId)}#slot-${encodeURIComponent(source.slotId)}`}
                    prefetch={false}
                  >
                    {t("openSourceRun", { id: source.runId })}
                  </Link>
                </dd>
              </div>
            </>
          ) : null}
          {reportedModel ? (
            <>
              <div>
                <dt className="text-muted-foreground">{t("requestedModel")}</dt>
                <dd>{requestedModel ?? t("requestedModelUnavailable")}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("reportedModel")}</dt>
                <dd>{reportedModel.state === "reported" ? reportedModel.value : t(`reportedModel_${reportedModel.state}`)}</dd>
              </div>
            </>
          ) : null}
          {observation.collectorId ? (
            <div>
              <dt className="text-muted-foreground">{t("manualCollector")}</dt>
              <dd>{observation.collectorId}</dd>
            </div>
          ) : null}
          {observation.locatorRef ? (
            <div>
              <dt className="text-muted-foreground">{t("manualLocator")}</dt>
              <dd>{observation.locatorRef}</dd>
            </div>
          ) : null}
        </dl>
        {officialModels && (
          <div id="search-evidence" className="space-y-2 border-t pt-3 text-sm wrap-anywhere">
            <h3 className="font-medium">{t("searchBasis")}</h3>
            <p>{searchEvidence ? t(`searchReason_${searchEvidence.reason}`) : t("searchLegacy")}</p>
            {searchEvidence?.actions.map((action, index) => (
              <div key={index} className="space-y-1 rounded-lg border p-3">
                <p className="font-medium">
                  {action.id ?? `#${index + 1}`} · {action.type} · {action.status}
                </p>
                <p>{t(`searchAccess_${action.access}`)}{action.error && ` · ${t("searchError")}`}</p>
                {action.type === "search" && (
                  <>
                    <p>{t("searchQueries")} · {action.queries.join(" / ") || t("searchMissing")}</p>
                    <p>{t("search_candidate")} · {action.sources === null ? t("searchMissing")
                      : action.sources.length ? action.sources.join(" · ") : t("searchEmpty")}</p>
                  </>
                )}
              </div>
            ))}
            {searchEvidence?.truncated && <p>{t("searchTruncated")}</p>}
          </div>
        )}
        {observation.sourceMode === "consumer_ui" && (
          <div id="consumer-search-evidence" className="space-y-2 border-t pt-3 text-sm wrap-anywhere">
            <h3 className="font-medium">{t("consumerSearchBasis")}</h3>
            <p className="font-medium">
              {t(observation.networkTrigger === "triggered"
                ? "consumerSearchTriggerTrue"
                : observation.networkTrigger === "not_triggered"
                  ? "consumerSearchTriggerFalse"
                  : "consumerSearchTriggerUnknown")}
            </p>
            {consumerSearchEvidence ? (
              <div className="space-y-1.5">
                <p>
                  {t("consumerSearchObservedStateLabel")} · {t(`consumerSearchState_${consumerSearchEvidence.state}`)}
                </p>
                <p
                  role={consumerSearchEvidence.conflict ? "status" : undefined}
                  className={consumerSearchEvidence.conflict
                    ? "rounded-lg border border-destructive/40 bg-card p-3 text-destructive"
                    : undefined}
                >
                  {t(`consumerSearchReason_${consumerSearchEvidence.reason}`)}
                </p>
                <p>
                  {t("searchQueries")} · {consumerSearchEvidence.visibleQueries.join(" / ") || t("searchMissing")}
                </p>
                {consumerSearchEvidence.note ? (
                  <p>{t("consumerSearchNoteLabel")} · {consumerSearchEvidence.note}</p>
                ) : null}
              </div>
            ) : (
              <p className="text-muted-foreground">{t("consumerSearchLegacy")}</p>
            )}
            <p className="text-xs text-muted-foreground">{t("consumerSearchNoOfficialBackfill")}</p>
          </div>
        )}
      </section>
      <section className={panelClass}>
        <h2 className="font-semibold">{t("citationPool")}</h2>
        <p className="wrap-anywhere text-sm">
          {citationPool.inC
            ? citationPool.cited
              ? t("cited")
              : t("notCited")
            : t("notInC", { reason: citationPool.reason ?? observation.citationSetState })}
        </p>
        <h3 className="text-sm font-medium">{t("nativeCitations")}</h3>
        {citations.some((item) => isNativeCitationOrigin(item.citationOrigin)) ? (
          <ul className="space-y-2 text-sm">
            {citations.filter((item) => isNativeCitationOrigin(item.citationOrigin)).map((item) => (
              <li key={item.id} id={`citation-${item.id}`} tabIndex={-1}
                className={`wrap-anywhere space-y-2 rounded-lg border p-3 ${citationFocusClass}`}>
                <p>{t(item.citationOrigin)}</p>
                <p>{t("citationNormalized")}: {item.normalizedUrl}</p>
                <p>{t("citationRaw")}: {item.rawUrl}</p>
                <p>{t(`ownership_${item.ownership}`)} · {t(`pageStatus_${item.pageStatus}`)}</p>
                {officialModels && item.citationOrigin === "provider_native" && (
                  citationPassages[item.id]?.length ? (
                    <div className="flex flex-wrap gap-2">
                      {citationPassages[item.id].map((passage, index) => (
                        <LocateCitationPassage key={`${passage.start}-${passage.end}`} passage={passage}
                          label={t("citationPassageLocate", { number: index + 1 })} />
                      ))}
                    </div>
                  ) : <p className="text-muted-foreground">{t("citationPassageUnavailable")}</p>
                )}
                {canWrite ? (
                  <CitationOwnershipForm
                    brandId={observation.brandId}
                    observationId={observation.id}
                    citationId={item.id}
                    initialOwnership={item.ownership}
                    initialPageStatus={item.pageStatus}
                    suggestion={citationSuggestions[item.id] ?? null}
                    messages={evidenceMessages}
                  />
                ) : citationSuggestions[item.id] ? (
                  <aside className="min-w-0 space-y-1 rounded-lg border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
                    <p className="font-semibold text-foreground">
                      {t("suggestionTitle")} · {t(`ownership_${citationSuggestions[item.id].suggestedOwnership}`)} · {t(`suggestionMatch_${citationSuggestions[item.id].matchKind}`)}
                    </p>
                    <p className="break-words">
                      {t("suggestionBasis", {
                        platform: citationSuggestions[item.id].platformName,
                        target: citationSuggestions[item.id].normalizedTarget,
                      })}
                    </p>
                    <p className="break-words">{citationSuggestions[item.id].proofNote}</p>
                  </aside>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm">{t("nativeCitationsEmpty")}</p>
        )}
        {citations.some((item) => isReferenceLinkOrigin(item.citationOrigin)) && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium">{t("referenceLinks")}</h3>
            <ul className="space-y-2 text-sm">
              {citations.filter((item) => isReferenceLinkOrigin(item.citationOrigin)).map((item) => (
                <li key={item.id} id={`citation-${item.id}`} tabIndex={-1}
                  className={`wrap-anywhere rounded-lg border p-3 ${citationFocusClass}`}>
                  <p>{t(item.citationOrigin)}</p>
                  <p>{t("citationNormalized")}: {item.normalizedUrl}</p>
                  <p>{t("citationRaw")}: {item.rawUrl}</p>
                  <p>{t(`ownership_${item.ownership}`)} · {t(`pageStatus_${item.pageStatus}`)}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
        {citations.some((item) => !isNativeCitationOrigin(item.citationOrigin) && !isReferenceLinkOrigin(item.citationOrigin)) && (
          <ul className="space-y-2 text-sm">
            {citations.filter((item) => !isNativeCitationOrigin(item.citationOrigin) && !isReferenceLinkOrigin(item.citationOrigin)).map((item) => (
                <li key={item.id} id={`citation-${item.id}`} tabIndex={-1}
                  className={`wrap-anywhere rounded-lg border p-3 ${citationFocusClass}`}>
                <p>{t(item.citationOrigin)}</p>
                <p>{t("citationNormalized")}: {item.normalizedUrl}</p>
                <p>{t("citationRaw")}: {item.rawUrl}</p>
                <p>{t(`ownership_${item.ownership}`)} · {t(`pageStatus_${item.pageStatus}`)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      {targetCitation ? <WorkspaceFragmentFocus prefix="citation-" /> : null}
      {canWrite && canAppendReferenceLink(observation.evidenceState) && (
        <ReferenceLinkForm
          brandId={observation.brandId}
          observationId={observation.id}
          messages={getMessages(locale).evidence}
        />
      )}
      {canWrite && (
        <AnalysisDraftPanel
          locale={locale}
          observationId={observation.id}
          expectedVersion={latestAnalysis?.version ?? null}
          drafts={drafts}
          officialSiteCitation={officialSiteCitation}
          messages={getMessages(locale).evidence}
        />
      )}
      {latestAnalysis && (
        <section className={panelClass}>
          <h2 className="font-semibold">{t("analysisHistory")}</h2>
          <ul className="space-y-2 text-sm">
            {analyses.map((item) => (
              <li key={item.id} className="wrap-anywhere rounded-lg border p-3">
                <p>{t("version", { version: item.version })} · {item.status}</p>
                <p>{t("mentioned")}: {label(item.mentioned)}</p>
                <p>{t("recommended")}: {label(item.recommended)}</p>
                <p>{t("officialSiteCited")}: {label(item.officialSiteCited)}</p>
                {item.reason && <p className="text-muted-foreground">{item.reason}</p>}
              </li>
            ))}
          </ul>
          {canWrite && (
            <ReviseAnalysisForm
              brandId={observation.brandId}
              observationId={observation.id}
              expectedVersion={latestAnalysis.version}
              initial={{
                mentioned: latestAnalysis.mentioned,
                recommended: latestAnalysis.recommended,
                officialSiteCited: officialSiteCitation.value,
              }}
              officialSiteCitation={officialSiteCitation}
              messages={getMessages(locale).evidence}
            />
          )}
        </section>
      )}
      {"error" in actionDrafts ? (
        <p role="alert" className="text-sm">{optimization(actionDrafts.error)}</p>
      ) : (
        <ActionDraftPanel
          locale={locale}
          brandId={observation.brandId}
          evidenceIds={isDraft ? undefined : [observation.id]}
          drafts={actionDrafts.drafts}
          canWrite={canWrite}
          messages={getMessages(locale).optimization}
        />
      )}
      {manualContext && (
        <ManualEvidenceForm
          mode="complete"
          context={manualContext}
          observationId={observation.id}
          initial={{
            questionText: observation.questionText,
            answerText: observation.answerText,
            targetRegion: observation.targetRegion,
            observedRegion: observation.observedRegion,
            newSession: observation.newSession,
            productMode: observation.productMode,
            requestedNetworkMode: observation.requestedNetworkMode,
            consumerSearchEvidence,
            citationSetState: observation.citationSetState,
            citationUrls: citations
              .filter((item) => item.citationOrigin === "consumer_visible")
              .map((item) => item.rawUrl)
              .join("\n"),
            collectorId: observation.collectorId ?? "",
            locatorRef: observation.locatorRef ?? "",
            missingReason: observation.missingReason,
          }}
          messages={getMessages(locale).evidence}
        />
      )}
      {canWrite && !isDraft ? (
        <section className="space-y-3 rounded-2xl border px-4 py-4">
          <form action={generateOptimizationAction} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="brandId" value={observation.brandId} />
            <input type="hidden" name="observationId" value={observation.id} />
            <Button type="submit" className="h-auto max-w-full text-left whitespace-normal">{t("generateOptimization")}</Button>
            <Button asChild variant="outline" className="h-auto max-w-full text-left whitespace-normal">
              <Link href={`/dashboard/optimization?brandId=${encodeURIComponent(observation.brandId)}`} prefetch={false}>
                {t("openOptimizationTasks")}
              </Link>
            </Button>
          </form>
        </section>
      ) : null}
    </div>
  );
  return hasCitationPassages
    ? <CitationPassageNavigation key={observation.id}>{content}</CitationPassageNavigation>
    : content;
}
