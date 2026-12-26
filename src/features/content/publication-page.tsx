import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { isPublicPageFetchEnabled } from "@/lib/http/public-page-fetch";
import { formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { verifyPublicationAction } from "./actions";
import { readPublication } from "./commands";
import type { PublicationStatus } from "./contracts";
import { ManualEvidenceForm, type ManualEvidenceField } from "./manual-evidence-form";
import { publicationCitationsPath } from "./publication-citation-scope";
import { publicationCitationGrade } from "./publication-citations";
import { formatPublicationDateTime } from "./publication-time";
import { formatContentActor } from "./rules";
import type { publicationCheckEvidence } from "./verify";

export async function generateMetadata() {
  const t = await getTranslator("content");
  return { title: t("publicationDetail"), robots: { index: false, follow: false } };
}

const actionClass = "h-auto max-w-full whitespace-normal";
const relatedClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 break-words outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const evidenceErrorCodes = [
  "EVIDENCE_TYPE_REJECTED",
  "EVIDENCE_TOO_LARGE",
  "SCREENSHOT_REQUIRED",
  "EVIDENCE_REQUIRED",
  "MANUAL_CLAIM_MISMATCH",
  "INVALID_INPUT",
  "NOT_FOUND",
  "SERVICE_UNAVAILABLE",
  "PUBLICATION_CONFLICT",
  "PUBLICATION_PREDECESSOR_CONFLICT",
  "APPROVAL_REQUIRED",
  "APPROVAL_INVALID",
  "FORBIDDEN",
  "SEPARATION",
  "DUTY",
] as const;

const evidenceFieldValues = ["screenshot", "pageMarker", "observedAt", "bodyExcerpt", "claimChecks"] as const;

function parseEvidenceField(value: string | string[] | undefined): ManualEvidenceField | undefined {
  const field = Array.isArray(value) ? value[0] : value;
  return evidenceFieldValues.find((item) => item === field);
}

type Translate = Awaited<ReturnType<typeof getTranslator<"content">>>;
type HeaderAction = "check" | "manual";

const comparisonMessages = {
  not_run: "publicationComparisonNotRun",
  no_claims: "publicationComparisonNoClaims",
  legacy_missing: "publicationComparisonLegacyMissing",
  unavailable: "publicationComparisonUnavailable",
} as const;

function PublicationCheckDetails({
  t,
  locale,
  brandTimeZone,
  reason,
  comparison,
  instructionMarked,
  observedAt,
  reviewerNote,
  claimChecks,
  removalNote,
}: ReturnType<typeof publicationCheckEvidence> & { t: Translate; locale: Locale; brandTimeZone: string; removalNote: string | null }) {
  const matched = comparison.kind === "compared" ? comparison.matches.filter((item) => item.matched).length : 0;
  const notesByClaim = new Map(
    claimChecks.filter((item) => item.note).map((item) => [item.claim.trim(), item.note as string]),
  );
  return (
    <details className="mt-2 min-w-0 border-t pt-1">
      <summary className="min-h-10 cursor-pointer rounded py-2 font-medium text-primary [overflow-wrap:anywhere] focus-visible:ring-3 focus-visible:ring-ring/50">
        {comparison.kind === "compared"
          ? t("publicationComparisonCounts", {
            matched: formatNumber(locale, matched),
            unmatched: formatNumber(locale, comparison.matches.length - matched),
          })
          : t("publicationComparisonDetails")}
      </summary>
      <div className="space-y-2 pb-2 [overflow-wrap:anywhere]">
        {reason ? <p className="text-muted-foreground">{t(`publicationReason_${reason}`)}</p> : null}
        {observedAt ? (
          <p className="text-muted-foreground">
            {t("observedAt")}: <time dateTime={observedAt}>{formatPublicationDateTime(locale, observedAt, brandTimeZone)}</time>
          </p>
        ) : null}
        {reviewerNote ? (
          <p className="text-muted-foreground">{t("manualReviewerNote")}: {reviewerNote}</p>
        ) : null}
        {removalNote ? <p className="text-muted-foreground">{removalNote}</p> : null}
        {instructionMarked ? <p className="text-muted-foreground">{t("publicationCheckInstructionMarked")}</p> : null}
        {comparison.kind === "compared" ? (
          <ul className="space-y-2">
            {comparison.matches.map(({ claim, matched }) => {
              const note = notesByClaim.get(claim.trim());
              return (
                <li key={claim} className="space-y-1">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                    <Badge variant={matched ? "secondary" : "outline"}>{t(matched ? "publicationClaimMatched" : "publicationClaimUnmatched")}</Badge>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{claim}</span>
                  </div>
                  {note ? <p className="pl-1 text-xs text-muted-foreground">{t("manualClaimNotePrefix")}: {note}</p> : null}
                </li>
              );
            })}
          </ul>
        ) : <p>{t(comparisonMessages[comparison.kind])}</p>}
      </div>
    </details>
  );
}

function evidenceErrorCode(value: string | string[] | undefined) {
  const code = Array.isArray(value) ? value[0] : value;
  return evidenceErrorCodes.find((item) => item === code);
}

function PublicationCanvas({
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

function taskCopy(
  t: Translate,
  status: PublicationStatus,
  readOnly: boolean,
  readOnlyReason: "grant" | "archived" | null,
) {
  if (readOnly) return readOnlyReason === "grant" ? t("publicationReadOnlyGrant") : t("readOnly");
  if (status === "prepared" || status === "submitted" || status === "pending_check") return t("publicationTaskCheck");
  if (status === "draft_only") return t("publicationTaskDraft");
  if (status === "access_limited") return t("publicationTaskLimited");
  if (status === "verified_public") return t("publicationTaskPublic");
  if (status === "verified_manual") return t("publicationTaskManual");
  if (status === "mismatch") return t("publicationTaskMismatch");
  return t("publicationTaskRemoved");
}

function headerAction(status: PublicationStatus, readOnly: boolean): HeaderAction | null {
  if (readOnly) return null;
  if (status === "draft_only" || status === "access_limited") return "manual";
  if (status === "verified_public" || status === "verified_manual") return null;
  return "check";
}

function PublicCheckForm({
  publication,
  t,
  liveFetchEnabled,
}: {
  publication: { id: string; brandId: string };
  t: Translate;
  liveFetchEnabled: boolean;
}) {
  return (
    <form action={verifyPublicationAction} className="min-w-0 max-w-full space-y-3">
      <input type="hidden" name="brandId" value={publication.brandId} />
      <input type="hidden" name="publicationId" value={publication.id} />
      <Button type="submit" disabled={!liveFetchEnabled} className={actionClass}>{t("runPublicCheck")}</Button>
      <p className="break-words text-sm leading-6 text-muted-foreground">
        {liveFetchEnabled ? t("liveFetchEnabled") : t("liveFetchDisabled")}
      </p>
    </form>
  );
}

export default async function ContentPublicationPage({
  params,
  searchParams,
}: {
  params: Promise<{ publicationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const { publicationId } = await params;
  const query = await searchParams;
  const evidenceError = evidenceErrorCode(query.evidenceError);
  const evidenceField = parseEvidenceField(query.evidenceField);
  const verificationError = evidenceErrorCode(query.verificationError);
  const [t, locale] = await Promise.all([getTranslator("content"), getLocale()]);
  const citationText = await getTranslator("publicationCitations");
  const liveFetchEnabled = isPublicPageFetchEnabled();
  const href = `/dashboard/content/publications/${publicationId}`;
  const back = [{ href: "/dashboard/content", label: t("backToList") }];
  let detail: Awaited<ReturnType<typeof readPublication>>;
  try {
    detail = await readPublication(getConnection(), session.user.id, publicationId);
  } catch {
    console.error("content-publication-read-failed", { publicationId });
    detail = { error: "SERVICE_UNAVAILABLE" };
  }
  if ("error" in detail) {
    if (detail.error === "NOT_FOUND") notFound();
    return (
      <PublicationCanvas
        title={t("publicationDetail")}
        summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{t("publicationUnavailable")}</p>}
        primary={(
          <Button asChild className={actionClass}>
            <a href={href}>{t("reload")}</a>
          </Button>
        )}
        relatedLabel={t("relatedEntries")}
        related={back}
      />
    );
  }

  const { publication, brandTimeZone, approvedClaims, checks, actions, actors, version, channelVariant, readOnly, readOnlyReason } = detail;
  const canEdit = !readOnly;
  const status = publication.status;
  const action = headerAction(status, readOnly);
  const manualFormLabels = {
    submit: t("submitManualEvidence"),
    hint: t("manualEvidenceHint"),
    errorMessage: evidenceError ? t(evidenceError) : null,
    fieldErrors: {
      screenshot: t("manualEvidenceFieldError_screenshot"),
      pageMarker: t("manualEvidenceFieldError_pageMarker"),
      observedAt: t("manualEvidenceFieldError_observedAt"),
      bodyExcerpt: t("manualEvidenceFieldError_bodyExcerpt"),
      claimChecks: t("manualEvidenceFieldError_claimChecks"),
    },
    screenshotFile: t("screenshotFile"),
    screenshotFileHint: t("screenshotFileHint"),
    pageMarker: t("pageMarker"),
    observedAtWithZone: t("observedAtWithZone", { timeZone: brandTimeZone }),
    localTimeHint: t("localDateTimeZoneHint", { timeZone: brandTimeZone }),
    claimsTitle: t("manualClaimsChecklistTitle", { count: formatNumber(locale, approvedClaims.length) }),
    claimsHint: t("manualClaimsChecklistHint"),
    claimsEmpty: t("manualClaimsChecklistEmpty"),
    claimConfirm: t("manualClaimConfirmLabel"),
    claimNoteLabel: t("manualClaimNoteLabel"),
    claimNotePlaceholder: t("manualClaimNotePlaceholder"),
    claimInExcerpt: t("manualClaimInExcerpt"),
    claimMissingInExcerpt: t("manualClaimMissingInExcerpt"),
    bodyExcerpt: t("bodyExcerpt"),
    reviewerNote: t("manualReviewerNote"),
    reviewerNotePlaceholder: t("manualReviewerNotePlaceholder"),
  };
  const manualForm = (
    <ManualEvidenceForm
      brandId={publication.brandId}
      publicationId={publication.id}
      approvedClaims={approvedClaims}
      evidenceError={evidenceError}
      evidenceField={evidenceField}
      labels={manualFormLabels}
    />
  );
  const backHref = `/dashboard/content?brandId=${encodeURIComponent(publication.brandId)}`;
  const links = [
    ...(detail.canViewCitationSummary && publicationCitationGrade(publication) ? [{
      href: publicationCitationsPath(publication.id),
      label: citationText("title"),
    }] : []),
    ...(publication.predecessorId ? [{
      href: `/dashboard/content/publications/${publication.predecessorId}`,
      label: t(publication.effectiveAt ? "publicationPredecessor" : "publicationPredecessorPending"),
    }] : []),
    ...(publication.supersededBy ? [{
      href: `/dashboard/content/publications/${publication.supersededBy}`,
      label: t("publicationSuccessor"),
    }] : []),
    ...(channelVariant ? [{
      href: `/dashboard/content/versions/${version.id}/variants`,
      label: t("openChannelVariants"),
    }] : []),
    { href: `/dashboard/content/versions/${version.id}`, label: t("backToVersion") },
    { href: backHref, label: t("backToList") },
    { href: `/dashboard/brands/${publication.brandId}/facts`, label: t("brandFactsLink") },
    ...(status === "verified_public" || status === "verified_manual" ? [
      ...(canEdit && publication.effectiveAt ? [{
        href: `/dashboard/monitoring/new?brandId=${encodeURIComponent(publication.brandId)}&publicationId=${encodeURIComponent(publication.id)}`,
        label: t("startRetestMonitoring"),
      }] : []),
      { href: `/dashboard/reports?brandId=${encodeURIComponent(publication.brandId)}&publicationId=${encodeURIComponent(publication.id)}#comparison-heading`, label: t("openReportsLink") },
    ] : []),
  ];
  const checkForm = (
    <PublicCheckForm publication={publication} t={t} liveFetchEnabled={liveFetchEnabled} />
  );

  return (
    <PublicationCanvas
      title={t("publicationDetail")}
      summary={(
        <div className="max-w-2xl space-y-3">
          <p role="status" className="break-words text-sm leading-7 text-muted-foreground">
            {taskCopy(t, status, readOnly, readOnlyReason)}
          </p>
          <Badge variant="secondary">{status}</Badge>
          <p className="[overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">{publication.id}</p>
        </div>
      )}
      primary={action === "check" ? checkForm : action === "manual" ? manualForm : null}
      relatedLabel={t("relatedEntries")}
      related={links}
    >
      {verificationError ? <p role="alert" className="break-words text-sm text-destructive">{t(verificationError)}</p> : null}
      <section className="min-w-0 space-y-2 rounded-2xl border bg-card p-5 text-sm">
        <p>{t("pageUrl")}: <span className="[overflow-wrap:anywhere]">{publication.pageUrl}</span></p>
        <p>{t("targetAccount")}: <span className="[overflow-wrap:anywhere]">{publication.targetAccount}</span></p>
        <p>{t("claimedPublishedAt")}: <time dateTime={publication.claimedPublishedAt} className="[overflow-wrap:anywhere]">{formatPublicationDateTime(locale, publication.claimedPublishedAt, brandTimeZone)}</time></p>
        <p>{t("effectiveAt")}: {publication.effectiveAt ? <time dateTime={publication.effectiveAt} className="[overflow-wrap:anywhere]">{formatPublicationDateTime(locale, publication.effectiveAt, brandTimeZone)}</time> : <span className="[overflow-wrap:anywhere]">{t("noEffectiveAt")}</span>}</p>
        <p>{t("evidenceGrade")}: <span>{publication.evidenceGrade ?? t("none")}</span></p>
        <p>{t("channelDeclaration")}: <span className="[overflow-wrap:anywhere]">{publication.channelDeclaration}</span></p>
        <p>{t("publisher")}: <span className="[overflow-wrap:anywhere]">{formatContentActor(actors, publication.publisherId)}</span></p>
        <p>{t("contentVersion")}: <span className="[overflow-wrap:anywhere]">{version.title}</span></p>
        {channelVariant ? (
          <p>{t("publicationChannelVariant")}: <span className="[overflow-wrap:anywhere]">{channelVariant.channel} ({channelVariant.id})</span></p>
        ) : null}
        <p>{t("publicationApproval")}: <span className="[overflow-wrap:anywhere]">{publication.approvalId}</span></p>
      </section>

      <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-lg font-semibold">{t("checkHistory")}</h2>
        {checks.length === 0 ? <p className="text-sm text-muted-foreground">{t("checksEmpty")}</p> : (
          <ul className="space-y-2 text-sm">
            {checks.map((check) => (
              <li id={`publication-check-${check.id}`} key={check.id} className="min-w-0 rounded-md border px-3 py-2">
                <p className="[overflow-wrap:anywhere]">
                  <time dateTime={check.checkedAt}>{formatPublicationDateTime(locale, check.checkedAt, brandTimeZone)}</time> · {check.method} · {check.resultStatus}
                </p>
                <p className="[overflow-wrap:anywhere] text-xs text-muted-foreground">
                  {t("checkedBy")}: {formatContentActor(actors, check.actorId)}
                </p>
                <PublicationCheckDetails
                  t={t}
                  locale={locale}
                  brandTimeZone={brandTimeZone}
                  reason={check.reason}
                  comparison={check.comparison}
                  instructionMarked={check.instructionMarked}
                  observedAt={check.observedAt}
                  reviewerNote={check.reviewerNote}
                  claimChecks={check.claimChecks}
                  removalNote={check.resultStatus === "removed" && !check.reason ? check.notes : null}
                />
                {check.screenshotObjectId ? (
                  <p className="mt-1 break-words">
                    <a
                      href={`/api/content/publications/${publication.id}?evidence=${check.screenshotObjectId}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {t("downloadScreenshot")}
                    </a>
                    <span className="text-muted-foreground"> · {t("manualScreenshotNote")}</span>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-lg font-semibold">{t("maintenanceActions")}</h2>
        {actions.length === 0 ? <p className="text-sm text-muted-foreground">{t("actionsEmpty")}</p> : (
          <ul className="space-y-2 text-sm">
            {actions.map((item) => (
              <li key={item.id} className="min-w-0 rounded-md border px-3 py-2">
                <p>{item.kind} · {item.status}</p>
                <p className="break-words text-muted-foreground">{item.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canEdit && status === "mismatch" ? (
        <section id="manual-evidence-section" className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
          <h2 className="text-lg font-semibold">{t("manualEvidence")}</h2>
          {manualForm}
        </section>
      ) : null}

      {canEdit && action !== "check" ? (
        <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
          <h2 className="text-lg font-semibold">{t("runPublicCheck")}</h2>
          {checkForm}
        </section>
      ) : null}
    </PublicationCanvas>
  );
}
