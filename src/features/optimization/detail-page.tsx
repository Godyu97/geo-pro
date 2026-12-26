import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime, statisticsTimeZone } from "@/lib/i18n/format";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { listBriefsForTask } from "../content/commands";
import type { PublicationWithTitleRow } from "../content/dao";
import { authorizeBrandActor } from "../team-access/brand-scope";
import { isVerifiedPublication, readTaskDetail, readTaskEvidenceOptions } from "./commands";
import type { PageCheckRow } from "./dao";
import { optimizationListHref, parseOptimizationFilter } from "./filters";
import { taskDisplayLabels, taskStatusOptions } from "./task-labels.ts";
import { TaskUpdateForm, type TaskEvidenceOption } from "./task-update-form";

const panelClass = "min-w-0 space-y-3 rounded-2xl border bg-card p-4 sm:p-5";
const actionClass = "h-auto min-h-9 max-w-full whitespace-normal text-left";

function truncateOptionLabel(value: string, maxLength = 72): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function formatIsoInstant(locale: Parameters<typeof formatDateTime>[0], iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : formatDateTime(locale, date, statisticsTimeZone);
}

function formatPublicationGrade(
  t: Awaited<ReturnType<typeof getTranslator<"optimization">>>,
  pub: Pick<PublicationWithTitleRow, "status" | "evidenceGrade" | "effectiveAt">,
): string {
  if (isVerifiedPublication(pub)) {
    return pub.evidenceGrade === "public" ? t("publicationGradePublic") : t("publicationGradeManual");
  }
  return t("publicationGradeOther", { status: pub.status });
}

function publicationOptionLabel(
  t: Awaited<ReturnType<typeof getTranslator<"optimization">>>,
  pub: PublicationWithTitleRow,
): string {
  const titlePart = truncateOptionLabel(pub.contentTitle || pub.targetAccount, 28);
  const urlPart = truncateOptionLabel(pub.pageUrl, 34);
  const gradePart = isVerifiedPublication(pub)
    ? (pub.evidenceGrade === "public" ? t("publicationGradePublic") : t("publicationGradeManual"))
    : pub.status;
  return truncateOptionLabel(`${titlePart} · ${urlPart} (${gradePart})`, 96);
}

function pageCheckOptionLabel(
  publicStatusLabels: Record<PageCheckRow["publicStatus"], string>,
  check: PageCheckRow,
): string {
  const urlPart = truncateOptionLabel(check.normalizedUrl, 40);
  const statusPart = publicStatusLabels[check.publicStatus];
  return truncateOptionLabel(`${urlPart} · ${statusPart} (${check.checkedAt.slice(0, 10)})`, 96);
}

export async function generateMetadata() {
  const t = await getTranslator("optimization");
  return { title: t("detailTitle"), robots: { index: false, follow: false } };
}

export default async function OptimizationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ taskId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const [{ taskId }, query] = await Promise.all([params, searchParams]);
  const filter = parseOptimizationFilter(query);
  const locale = await getLocale();
  const messages = getMessages(locale).evidenceOverview;
  const t = await getTranslator("optimization");
  const connection = getConnection();
  const detail = await readTaskDetail(connection, session.user.id, taskId);
  if ("error" in detail) notFound();

  const { task, findings, checks, originalAnswerIds, linkedPublication, linkedPageCheck } = detail;
  const backHref = optimizationListHref(task.brandId, filter);
  const createBriefHref = `/dashboard/content?brandId=${encodeURIComponent(task.brandId)}&taskId=${encodeURIComponent(task.id)}&cluster=${encodeURIComponent(task.questionCluster)}&primaryPage=${encodeURIComponent(task.targetPage)}&returnTo=${encodeURIComponent(backHref)}#new-brief-heading`;
  const [writeAccess, linkedBriefs] = await Promise.all([
    authorizeBrandActor(connection, session.user.id, task.brandId, "write"),
    listBriefsForTask(connection, task).catch(() => {
      console.error("optimization-task-briefs-read-failed", { taskId: task.id });
      return null;
    }),
  ]);
  const canWrite = Boolean(writeAccess);
  const labels = taskDisplayLabels(messages, task);
  const publicStatusLabels: Record<PageCheckRow["publicStatus"], string> = {
    reachable: t("fixtureReachable"),
    restricted: t("fixtureRestricted"),
    pending_verification: t("pageCheckPending"),
    not_applicable: t("pageCheckNotApplicable"),
  };

  let evidenceOptionsUnavailable = false;
  let publicationOptions: TaskEvidenceOption[] = [];
  let pageCheckOptions: TaskEvidenceOption[] = [];
  if (canWrite) {
    try {
      const options = await readTaskEvidenceOptions(connection, task.ownerId, task.brandId);
      const pubs = [...options.verifiedPublications];
      if (linkedPublication && !pubs.some((item) => item.id === linkedPublication.id)) {
        pubs.push(linkedPublication);
      }
      publicationOptions = pubs.map((pub) => ({
        id: pub.id,
        label: publicationOptionLabel(t, pub),
      }));

      const pageCheckList = [...options.brandPageChecks];
      if (linkedPageCheck && !pageCheckList.some((item) => item.id === linkedPageCheck.id)) {
        pageCheckList.push(linkedPageCheck);
      }
      pageCheckOptions = pageCheckList.map((check) => ({
        id: check.id,
        label: pageCheckOptionLabel(publicStatusLabels, check),
      }));
    } catch {
      console.error("optimization-task-evidence-options-read-failed", { taskId: task.id });
      evidenceOptionsUnavailable = true;
      if (linkedPublication) {
        publicationOptions = [{ id: linkedPublication.id, label: publicationOptionLabel(t, linkedPublication) }];
      }
      if (linkedPageCheck) {
        pageCheckOptions = [{ id: linkedPageCheck.id, label: pageCheckOptionLabel(publicStatusLabels, linkedPageCheck) }];
      }
    }
  }

  const isVerifiedLinked = Boolean(linkedPublication && isVerifiedPublication(linkedPublication));
  const isRetestStage = task.status === "implemented" || task.status === "retest_pending";
  const showCompletionRetestSection = isRetestStage || Boolean(linkedPublication) || Boolean(linkedPageCheck);
  const retestMonitoringHref = isVerifiedLinked && linkedPublication
    ? `/dashboard/monitoring/new?brandId=${encodeURIComponent(task.brandId)}&publicationId=${encodeURIComponent(linkedPublication.id)}`
    : `/dashboard/monitoring/new?brandId=${encodeURIComponent(task.brandId)}`;
  const retestReportHref = isVerifiedLinked && linkedPublication
    ? `/dashboard/reports?brandId=${encodeURIComponent(task.brandId)}&publicationId=${encodeURIComponent(linkedPublication.id)}#comparison-heading`
    : `/dashboard/reports?brandId=${encodeURIComponent(task.brandId)}#comparison-heading`;

  const savedDetails = [
    { label: t("completionNote"), value: task.completionNote },
    { label: t("dismissReason"), value: task.dismissReason },
    { label: t("manualRank"), value: task.manualRank == null ? null : new Intl.NumberFormat(locale).format(task.manualRank) },
    { label: t("reorderReason"), value: task.reorderReason },
  ].filter(({ value }) => value);

  return (
    <div className="min-w-0 space-y-6">
      <header className="min-w-0 space-y-3">
        <Button asChild variant="outline" className={actionClass}>
          <Link href={backHref} prefetch={false}>
            {t("backToList")}
          </Link>
        </Button>
        <h1 className="wrap-anywhere text-2xl font-semibold tracking-tight">{task.title}</h1>
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline">{labels.priority}</Badge>
          <Badge variant="secondary">{labels.status}</Badge>
        </div>
        {canWrite ? (
          <div className="flex flex-wrap gap-2">
            <Button asChild className={actionClass}>
              <a href="#update-status">{t("updateTitle")}</a>
            </Button>
            <Button asChild variant="outline" className={actionClass}>
              <Link
                href={createBriefHref}
                prefetch={false}
              >
                {t("createBrief")}
              </Link>
            </Button>
          </div>
        ) : null}
        <dl className="wrap-anywhere max-w-2xl space-y-1 text-sm">
          <dt className="font-medium">{t("targetPage")}</dt>
          <dd className="text-muted-foreground">{task.targetPage}</dd>
        </dl>
      </header>

      {linkedBriefs === null || linkedBriefs.length > 0 ? (
        <section aria-labelledby="linked-briefs" className={panelClass}>
          <h2 id="linked-briefs" className="text-lg font-semibold">{t("linkedBriefs")}</h2>
          {linkedBriefs ? (
            <ul className="space-y-2">
              {linkedBriefs.map((brief) => (
                <li key={brief.id}>
                  <Button asChild variant="outline" className={`${actionClass} wrap-anywhere`}>
                    <Link
                      href={`/dashboard/content/briefs/${brief.id}?brandId=${encodeURIComponent(task.brandId)}`}
                      prefetch={false}
                    >
                      {brief.title}
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p role="alert" className="text-sm text-muted-foreground">{t("linkedBriefsUnavailable")}</p>
          )}
        </section>
      ) : null}

      <section className={panelClass}>
        <h2 className="text-lg font-semibold">{t("findings")}</h2>
        <ul className="space-y-4">
          {findings.map((finding) => (
            <li key={finding.id} className="wrap-anywhere rounded-xl border px-4 py-4 text-sm leading-7">
              <p className="font-medium">{finding.problemStatement}</p>
              <p className="mt-2 text-muted-foreground">{finding.hypothesis}</p>
              <p className="mt-2">{finding.evidenceSummary}</p>
              {finding.observationId && originalAnswerIds.has(finding.observationId) ? (
                <Button asChild variant="outline" className={`${actionClass} mt-2`}>
                  <Link href={`/dashboard/monitoring/evidence/${finding.observationId}`} prefetch={false}>
                    {t("viewOriginalAnswer")}
                  </Link>
                </Button>
              ) : null}
              <p className="mt-2 text-xs text-muted-foreground">
                {t("assumption")}: {finding.assumptionLevel}
              </p>
              <ol className="mt-3 list-decimal space-y-1 pl-5">
                {(JSON.parse(finding.stepsJson) as string[]).map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p className="mt-3"><span className="font-medium">{t("completion")}:</span> {finding.completionCriteria}</p>
              <p><span className="font-medium">{t("retest")}:</span> {finding.retestMethod}</p>
            </li>
          ))}
        </ul>
      </section>

      {checks.length > 0 ? (
        <section aria-labelledby="task-page-checks" className={panelClass}>
          <h2 id="task-page-checks" className="text-lg font-semibold">{t("pageChecks")}</h2>
          <ul className="space-y-3">
            {checks.map((check) => (
              <li key={check.id} className="wrap-anywhere rounded-xl border px-4 py-3 text-sm">
                <p className="font-medium">{check.normalizedUrl}</p>
                <p className="mt-1 text-muted-foreground">{publicStatusLabels[check.publicStatus]} · {check.accessCondition}</p>
                <p className="mt-2">{check.discoverabilityNotes}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {showCompletionRetestSection ? (
        <section aria-labelledby="task-completion-retest" className={panelClass}>
          <h2 id="task-completion-retest" className="text-lg font-semibold">{t("completionRetestTitle")}</h2>
          {isRetestStage ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                <Badge variant={isVerifiedLinked ? "default" : "outline"} className="h-auto whitespace-normal py-1 text-left">
                  {isVerifiedLinked ? t("retestBadgeVerified") : t("retestBadgeDiagnostic")}
                </Badge>
              </div>
              {!isVerifiedLinked ? (
                <p role="note" className="rounded-lg border border-dashed bg-muted/40 px-3 py-2 text-sm leading-6 text-muted-foreground">
                  {t("retestWarningNoPublication")}
                </p>
              ) : null}
              {canWrite ? (
                <div className="flex flex-wrap gap-2">
                  <Button asChild className={actionClass}>
                    <Link href={retestMonitoringHref} prefetch={false}>
                      {isVerifiedLinked ? t("launchRetestMonitoring") : t("launchDiagnosticMonitoring")}
                    </Link>
                  </Button>
                  <Button asChild variant="outline" className={actionClass}>
                    <Link href={retestReportHref} prefetch={false}>
                      {isVerifiedLinked ? t("openComparableRetest") : t("openDiagnosticReport")}
                    </Link>
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {linkedPublication ? (
            <div className="wrap-anywhere space-y-2 rounded-xl border bg-muted/20 p-4 text-sm">
              <h3 className="font-medium">{t("linkedPublicationTitle")}</h3>
              <p className="font-medium">{linkedPublication.contentTitle || linkedPublication.targetAccount}</p>
              <dl className="space-y-2">
                <div>
                  <dt className="font-medium">{t("linkedPublicationUrl")}</dt>
                  <dd className="text-muted-foreground">{linkedPublication.pageUrl}</dd>
                </div>
                <div>
                  <dt className="font-medium">{t("linkedPublicationGrade")}</dt>
                  <dd className="text-muted-foreground">{formatPublicationGrade(t, linkedPublication)}</dd>
                </div>
                <div>
                  <dt className="font-medium">{t("linkedPublicationEffectiveAt")}</dt>
                  <dd className="text-muted-foreground">
                    {linkedPublication.effectiveAt ? (
                      <time dateTime={linkedPublication.effectiveAt}>
                        {formatIsoInstant(locale, linkedPublication.effectiveAt)}
                      </time>
                    ) : t("linkedPublicationNoEffective")}
                  </dd>
                </div>
              </dl>
              <Button asChild variant="outline" className={actionClass}>
                <Link href={`/dashboard/content/publications/${encodeURIComponent(linkedPublication.id)}`} prefetch={false}>
                  {t("openPublicationDetail")}
                </Link>
              </Button>
            </div>
          ) : null}

          {linkedPageCheck ? (
            <div className="wrap-anywhere space-y-2 rounded-xl border bg-muted/20 p-4 text-sm">
              <h3 className="font-medium">{t("linkedPageCheckTitle")}</h3>
              {linkedPageCheck.title ? <p className="font-medium">{linkedPageCheck.title}</p> : null}
              <p className="text-muted-foreground">{linkedPageCheck.normalizedUrl}</p>
              <p className="text-muted-foreground">
                {publicStatusLabels[linkedPageCheck.publicStatus]} · {linkedPageCheck.accessCondition}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("linkedPageCheckTime")}:{" "}
                <time dateTime={linkedPageCheck.checkedAt}>
                  {formatIsoInstant(locale, linkedPageCheck.checkedAt)}
                </time>
              </p>
              <p>{linkedPageCheck.discoverabilityNotes}</p>
            </div>
          ) : null}
        </section>
      ) : null}

      {canWrite || savedDetails.length > 0 ? (
        <section id="update-status" tabIndex={-1} aria-labelledby="task-update-title" className={`${panelClass} scroll-mt-20`}>
          <h2 id="task-update-title" className="text-lg font-semibold">{canWrite ? t("updateTitle") : t("recordedDetails")}</h2>
          {savedDetails.length > 0 ? (
            <div role="group" aria-labelledby="task-recorded-details" className="wrap-anywhere space-y-2 rounded-lg bg-muted/50 p-3 text-sm">
              <h3 id="task-recorded-details" className="font-semibold">{t("recordedDetails")}</h3>
              <dl className="space-y-2">
                {savedDetails.map(({ label, value }) => (
                  <div key={label}>
                    <dt className="font-medium">{label}</dt>
                    <dd className="whitespace-pre-wrap text-muted-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
          {canWrite ? (
            <>
              <p id="task-update-hint" className="text-sm leading-6 text-muted-foreground">{t("updateHint")}</p>
              {evidenceOptionsUnavailable ? (
                <p role="alert" className="text-sm text-muted-foreground">{t("evidenceOptionsUnavailable")}</p>
              ) : null}
              <TaskUpdateForm
                key={task.id}
                brandId={task.brandId}
                taskId={task.id}
                initialStatus={task.status}
                initialPublicationId={task.publicationId}
                initialPageCheckId={task.pageCheckId}
                publicationOptions={publicationOptions}
                pageCheckOptions={pageCheckOptions}
                options={taskStatusOptions(messages)}
                labels={{
                  status: t("status"),
                  completionNote: t("completionNote"),
                  linkedPublication: t("linkedPublicationLabel"),
                  linkedPublicationNone: t("linkedPublicationNone"),
                  linkedPublicationEmpty: t("linkedPublicationEmpty"),
                  linkedPageCheck: t("linkedPageCheckLabel"),
                  linkedPageCheckNone: t("linkedPageCheckNone"),
                  linkedPageCheckEmpty: t("linkedPageCheckEmpty"),
                  dismissReason: t("dismissReason"),
                  manualRank: t("manualRank"),
                  reorderReason: t("reorderReason"),
                  save: t("save"),
                  saving: t("savingTask"),
                }}
                feedback={{
                  saved: t("taskSaved"),
                  INVALID_INPUT: t("taskUpdateInvalid"),
                  FORBIDDEN: t("FORBIDDEN"),
                  NOT_FOUND: t("NOT_FOUND"),
                  SERVICE_UNAVAILABLE: t("SERVICE_UNAVAILABLE"),
                }}
              />
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
