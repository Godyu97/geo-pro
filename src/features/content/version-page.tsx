import { randomUUID } from "node:crypto";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatNumber } from "@/lib/i18n/format";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WorkspaceBrandSync } from "@/components/layout/workspace-brand-context";
import {
  exportConfirmAction,
  exportPreflightAction,
  registerAssetAction,
  reviewVersionAction,
  submitPublicationAction,
  updateVariantAction,
} from "./actions";
import { brandIdSchema } from "../brands/contracts";
import { readContentVersion, readExportJob, readRegisteredAsset } from "./commands";
import { safeContentReturnTo } from "./filters";
import { exportUiError, MAX_VERSION_IMAGES, type ContentVersionImageOption, type VersionStatus } from "./contracts";
import { ExternalActionPreview } from "./external-action-preview";
import { ImageExportBlockers } from "./image-export-blockers";
import { MediaExportBlockers, VersionMediaReviews } from "./version-media-reviews";
import { PublicationTargetFields } from "./publication-target-fields";
import { PrimaryPageExportBlocker } from "./primary-page-export-blocker";
import { formatPublicationDateTime } from "./publication-time";
import { formatContentActor } from "./rules";
import { VersionImagePicker, type VersionImagePickerItem } from "./version-image-picker";
import { VersionComplianceSection } from "./version-compliance-section";
import { VersionDiffPanel, type VersionDiffLabels } from "./version-diff-panel";

export async function generateMetadata() {
  const t = await getTranslator("content");
  return { title: t("versionDetail"), robots: { index: false, follow: false } };
}

const assetErrorCodes = ["ASSET_TYPE_REJECTED", "ASSET_TOO_LARGE", "ASSET_UNREVIEWED", "IMAGE_RIGHTS_INVALID", "INVALID_INPUT", "NOT_FOUND", "SERVICE_UNAVAILABLE"] as const;
const reviewErrorCodes = ["SEPARATION", "DUTY", "FORBIDDEN", "FACT_INVALID", "UNGROUNDED_CLAIM", "INVALID_INPUT", "OPERATION_CONFLICT", "NOT_FOUND"] as const;
const publicationErrorCodes = [
  "INVALID_INPUT", "FORBIDDEN", "NOT_FOUND", "APPROVAL_REQUIRED", "APPROVAL_INVALID", "OPERATION_CONFLICT", "PUBLICATION_PREDECESSOR_CONFLICT",
] as const;

function assetErrorCode(value: string | string[] | undefined) {
  const code = Array.isArray(value) ? value[0] : value;
  return assetErrorCodes.find((item) => item === code);
}

function reviewErrorCode(value: string | string[] | undefined) {
  const code = Array.isArray(value) ? value[0] : value;
  return reviewErrorCodes.find((item) => item === code);
}

const actionClass = "h-auto max-w-full whitespace-normal";
const inputClass = "h-10 w-full min-w-0 max-w-full rounded-md border bg-background px-3";
const areaClass = "w-full min-w-0 max-w-full rounded-md border bg-background px-3 py-2";
const relatedClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 break-words outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type Translate = Awaited<ReturnType<typeof getTranslator<"content">>>;
type ReviewName = "submit-review" | "approve-content" | "reject-content";

function VersionCanvas({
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

function ReviewButton({
  action,
  version,
  label,
  variant,
  disabled,
  describedBy,
}: {
  action: ReviewName;
  version: { id: string; brandId: string };
  label: string;
  variant?: "outline";
  disabled?: boolean;
  describedBy?: string;
}) {
  return (
    <form action={reviewVersionAction}>
      <input type="hidden" name="brandId" value={version.brandId} />
      <input type="hidden" name="versionId" value={version.id} />
      <input type="hidden" name="action" value={action} />
      <Button type="submit" variant={variant} disabled={disabled} aria-describedby={describedBy} className={actionClass}>{label}</Button>
    </form>
  );
}

function ExportPreflightForm({
  version,
  t,
}: {
  version: { id: string; brandId: string };
  t: Translate;
}) {
  return (
    <form action={exportPreflightAction} className="flex min-w-0 max-w-full flex-wrap items-end gap-3">
      <input type="hidden" name="brandId" value={version.brandId} />
      <input type="hidden" name="versionId" value={version.id} />
      <label className="block w-full min-w-0 max-w-full text-sm sm:w-auto">
        <span className="mb-1 block text-muted-foreground">{t("exportMode")}</span>
        <select id="export-preflight-mode" name="mode" defaultValue="auto" className={inputClass}>
          <option value="auto">{t("modeAuto")}</option>
          <option value="formal">{t("modeFormal")}</option>
          <option value="review">{t("modeReview")}</option>
        </select>
      </label>
      <Button type="submit" className={actionClass}>{t("runPreflight")}</Button>
    </form>
  );
}

function rightsLabel(t: Translate, status: ContentVersionImageOption["rightsStatus"]) {
  if (status === "active") return t("imageRightsActive");
  if (status === "revoked") return t("invalidImage_revoked");
  if (status === "expired") return t("invalidImage_expired");
  return null;
}

function reviewLabel(t: Translate, status: ContentVersionImageOption["reviewStatus"]) {
  if (status === "pending") return t("imageReviewPending");
  if (status === "approved") return t("imageReviewApproved");
  if (status === "rejected") return t("imageReviewRejected");
  return null;
}

function kindLabel(t: Translate, kind: ContentVersionImageOption["kind"]) {
  if (kind === "cover") return t("imageKindCover");
  if (kind === "inline") return t("imageKindInline");
  if (kind === "other") return t("imageKindOther");
  return null;
}

function toPickerItem(t: Translate, item: ContentVersionImageOption): VersionImagePickerItem {
  return {
    id: item.id,
    label: item.label,
    secondaryRef: item.fileName && item.contentRef && item.contentRef !== item.fileName ? item.contentRef : null,
    attached: item.attached,
    versionLabel: item.assetVersion !== null ? t("invalidImageVersion", { version: item.assetVersion }) : null,
    rightsLabel: rightsLabel(t, item.rightsStatus),
    reviewLabel: reviewLabel(t, item.reviewStatus),
    visibilityLabel: item.visibility === "public" ? t("assetPublic") : item.visibility === "internal" ? t("assetInternal") : null,
    kindLabel: kindLabel(t, item.kind),
    invalidReason: item.invalidReason,
  };
}

function taskCopy(t: Translate, status: VersionStatus, approvalCurrent: boolean, readOnlyReason: "grant" | "archived" | null) {
  if (readOnlyReason === "grant") return t("versionReadOnlyGrant");
  if (readOnlyReason === "archived") return t("readOnly");
  if (status === "draft") return t("versionTaskDraft");
  if (status === "in_review") return t("versionTaskReview");
  if (status === "rejected") return t("versionTaskRejected");
  if (status === "invalidated") return t("versionTaskInvalidated");
  return approvalCurrent ? t("approvalCurrent") : t("approvalStale");
}

export default async function ContentVersionPage({
  params,
  searchParams,
}: {
  params: Promise<{ versionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const { versionId } = await params;
  const query = await searchParams;
  const rawReturnTo = Array.isArray(query.returnTo) ? query.returnTo[0] : query.returnTo;
  const fallbackReturnTo = safeContentReturnTo(rawReturnTo);
  const [t, locale] = await Promise.all([getTranslator("content"), getLocale()]);
  const href = `/dashboard/content/versions/${versionId}`;
  const back = [{ href: fallbackReturnTo ?? "/dashboard/content", label: t("backToList") }];
  let detail: Awaited<ReturnType<typeof readContentVersion>>;
  try {
    detail = await readContentVersion(getConnection(), session.user.id, versionId);
  } catch {
    console.error("content-version-read-failed", { versionId });
    detail = { error: "SERVICE_UNAVAILABLE" };
  }
  if ("error" in detail) {
    if (detail.error === "NOT_FOUND") notFound();
    return (
      <VersionCanvas
        title={t("versionDetail")}
        summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{t("versionUnavailable")}</p>}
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

  const db = getConnection();
  const { version, approvals, actors, packages, assets, imageUses, imageOptions, publications, publicationPredecessors, brandTimeZone, approvalCurrent, readOnly, readOnlyReason, boundFacts, unboundClaims, versionDiff } = detail;
  const canAccessDelivery = readOnlyReason !== "grant";
  const invalidBoundFacts = boundFacts.filter((fact) => !fact.usable);
  const hasInvalidFacts = invalidBoundFacts.length > 0;
  const hasComplianceAlert = hasInvalidFacts || unboundClaims.length > 0;
  const diffActorLabels = Object.fromEntries(
    Object.keys(actors).map((id) => [id, formatContentActor(actors, id)]),
  );
  const diffLabels: VersionDiffLabels = {
    heading: t("diffHeading"),
    emptyBaseline: t("diffEmptyBaseline"),
    legacyApprovalOnly: t("diffLegacyApprovalOnly"),
    baselineLabels: {
      last_approved: t("diffBaselineLastApproved"),
      previous_saved: t("diffBaselinePreviousSaved"),
      prior_brief_version: t("diffBaselinePriorBriefVersion"),
      legacy_approval_only: t("diffBaselineLegacyApprovalOnly"),
      none: t("diffBaselineNone"),
    },
    fingerprintLabel: t("fingerprint"),
    fingerprintChanged: t("diffFingerprintChanged"),
    fingerprintUnchanged: t("diffFingerprintUnchanged"),
    capturedAtLabel: t("diffCapturedAt"),
    actorLabel: t("operator"),
    invalidationReasonsLabel: t("diffInvalidationReasons"),
    reasonLabels: {
      title: t("diffReason_title"),
      body: t("diffReason_body"),
      images: t("diffReason_images"),
      channel: t("diffReason_channel"),
      labeling_version: t("diffReason_labeling_version"),
      labeling_status: t("diffReason_labeling_status"),
      facts: t("diffReason_facts"),
    },
    titleLabel: t("titleField"),
    bodyLabel: t("bodyMarkdown"),
    imagesLabel: t("diffImagesLabel"),
    channelLabel: t("channel"),
    labelingLabel: t("diffLabelingLabel"),
    factsLabel: t("diffFactsLabel"),
    noChanges: t("diffNoChanges"),
    addedLabel: t("diffAdded"),
    removedLabel: t("diffRemoved"),
    beforeLabel: t("diffBefore"),
    afterLabel: t("diffAfter"),
    unchangedCount: t("diffUnchangedCount"),
    imagesCountSummary: t("diffImagesCountSummary"),
    imagesDeltaSummary: t("diffImagesDeltaSummary"),
    collapsedLinesLabel: t("diffCollapsedLines"),
  };
  const operationId = typeof query.op === "string" ? query.op : null;
  const exportError = exportUiError(query.exportError);
  const exported = operationId && canAccessDelivery
    ? await readExportJob(db, session.user.id, version.brandId, operationId)
    : null;
  const job = exported && !("error" in exported) ? exported : null;
  const canEdit = !readOnly;
  const imageIds = [...new Set([...(JSON.parse(version.imageAssetIdsJson) as string[]), ...imageUses.map((image) => image.id)])];
  const registeredId = brandIdSchema.safeParse(query.registeredAsset);
  const registered = canEdit && registeredId.success
    ? await readRegisteredAsset(db, session.user.id, version.brandId, registeredId.data)
    : null;
  const registeredName = registered
    ? (imageOptions.find((item) => item.id === registered.id)?.label ?? registered.contentRef)
    : null;
  const pickerOptions = canEdit ? imageOptions.map((item) => toPickerItem(t, item)) : [];
  const pickerKey = imageOptions.filter((item) => item.attached).map((item) => item.id).sort().join(",");
  const countLabels = canEdit
    ? Array.from({ length: MAX_VERSION_IMAGES + 1 }, (_, count) => t("imageSelectionCount", { count, max: MAX_VERSION_IMAGES }))
    : [];
  const assetError = assetErrorCode(query.assetError);
  const reviewError = reviewErrorCode(query.reviewError);
  const publicationError = publicationErrorCodes.find((code) => code === query.publicationError);
  const publicationField = Array.isArray(query.publicationField) ? query.publicationField[0] : query.publicationField;
  const status = version.status;
  const headerPreflight = canEdit && status === "approved" && approvalCurrent;
  const canPreviewExternalAction = headerPreflight && detail.canPreviewExternalAction;
  const previewOpen = canPreviewExternalAction && query.preview === "external";
  const external = canPreviewExternalAction ? await getTranslator("externalConnections") : null;
  const backHref = safeContentReturnTo(rawReturnTo, version.brandId)
    ?? `/dashboard/content?brandId=${encodeURIComponent(version.brandId)}`;
  const links = [
    ...(detail.briefRevision ? [{
      href: `/dashboard/content/briefs/${version.briefId}?fromVersion=${version.id}`,
      label: t("sourceBrief", { revision: formatNumber(locale, detail.briefRevision) }),
    }] : []),
    { href: backHref, label: t("backToList") },
    { href: `/dashboard/content/versions/${version.id}/variants`, label: t("openChannelVariants") },
    { href: `/dashboard/brands/${version.brandId}/facts`, label: t("brandFactsLink") },
    ...(canEdit ? [{ href: "#version-media-reviews", label: t("manageMediaReviews") }] : []),
    ...(canAccessDelivery ? [{ href: `/dashboard/content/assets?brandId=${version.brandId}`, label: t("assetsLink") }] : []),
    ...(canAccessDelivery ? [{ href: `/dashboard/content/sources?brandId=${encodeURIComponent(version.brandId)}`, label: t("sourcesLink") }] : []),
    ...(external && !previewOpen ? [{ href: `${href}?preview=external#external-action-preview`, label: external("previewTitle") }] : []),
  ];

  return (
    <VersionCanvas
      title={t("versionDetail")}
      summary={(
        <div className="max-w-2xl space-y-3">
          <p role="status" className="break-words text-sm leading-7 text-muted-foreground">
            {taskCopy(t, status, approvalCurrent, readOnlyReason)}
          </p>
          {reviewError ? <p role="alert" className="break-words text-sm leading-7 text-destructive">{t(reviewError)}</p> : null}
          {hasComplianceAlert ? (
            <div
              id="version-compliance-alert"
              role="alert"
              className="rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm leading-6 text-destructive"
            >
              <p className="break-words">
                {t("headerComplianceAlert", {
                  invalidFacts: invalidBoundFacts.length,
                  unboundClaims: unboundClaims.length,
                })}
              </p>
              <div className="mt-1 flex flex-wrap gap-3 text-xs">
                <a href="#version-compliance" className="font-medium underline underline-offset-4">
                  {t("jumpToCompliance")}
                </a>
                <Link href={`/dashboard/brands/${encodeURIComponent(version.brandId)}/facts`} prefetch={false} className="underline underline-offset-4">
                  {t("openFactPage")}
                </Link>
              </div>
            </div>
          ) : null}
          <Badge variant="secondary">{status}</Badge>
          <p className="[overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">{version.id}</p>
        </div>
      )}
      primary={canEdit && (status === "draft" || status === "rejected" || status === "invalidated") ? (
        <ReviewButton
          action="submit-review"
          version={version}
          label={t("submit-review")}
          disabled={hasInvalidFacts}
          describedBy={hasComplianceAlert ? "version-compliance-alert" : undefined}
        />
      ) : canEdit && status === "in_review" ? (
        <ReviewButton action="approve-content" version={version} label={t("approve-content")} />
      ) : headerPreflight ? (
        <ExportPreflightForm version={version} t={t} />
      ) : null}
      relatedLabel={t("relatedEntries")}
      related={links}
    >
      <WorkspaceBrandSync brandId={version.brandId} />
      {previewOpen && <ExternalActionPreview db={db} actorId={session.user.id} version={version} />}
      <section className="min-w-0 space-y-2">
        <h2 className="text-lg font-semibold">{t("titleField")}</h2>
        <p className="[overflow-wrap:anywhere] text-sm leading-6">{version.title}</p>
      </section>

      <section className="min-w-0 space-y-2 rounded-2xl border bg-card p-5 text-sm">
        <p className="[overflow-wrap:anywhere]">{t("channel")}: {version.targetChannel}</p>
        <p className="[overflow-wrap:anywhere]">{t("labelingVersion")}: {version.labelingProfileVersion}</p>
        <p>{t("labelingStatus")}: {t(version.labelingProfileStatus)}</p>
        {canAccessDelivery ? <p>{t("imagesAttached")}: {imageIds.length}</p> : null}
        {version.authorId ? (
          <p className="[overflow-wrap:anywhere]">{t("lastEditedBy")}: {formatContentActor(actors, version.authorId)}</p>
        ) : null}
        {version.submittedBy ? (
          <p className="[overflow-wrap:anywhere]">{t("submittedBy")}: {formatContentActor(actors, version.submittedBy)}</p>
        ) : null}
        <p className="[overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">{t("fingerprint")}: {detail.currentFingerprint}</p>
        {canEdit && status === "in_review" ? (
          <div className="pt-2">
            <ReviewButton action="reject-content" version={version} label={t("reject-content")} variant="outline" />
          </div>
        ) : null}
      </section>

      <VersionDiffPanel
        comparisons={versionDiff}
        defaultOpen={status === "invalidated" || (versionDiff.primary.baselineKind === "last_approved" && versionDiff.primary.fingerprintChanged)}
        actorLabels={diffActorLabels}
        labels={diffLabels}
        statusLabels={{ verified: t("verified"), unverified: t("unverified") }}
      />

      <VersionComplianceSection
        brandId={version.brandId}
        boundFacts={boundFacts}
        unboundClaims={unboundClaims}
        canEdit={canEdit}
        t={t}
      />

      {canEdit ? (
        <section id="version-editor" className="min-w-0 scroll-mt-24 space-y-3 rounded-2xl border bg-card p-5">
          <h2 className="text-lg font-semibold">{t("saveVariant")}</h2>
          <p className="break-words text-sm leading-6 text-muted-foreground">{t("variantHint")}</p>
          <form action={updateVariantAction} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <input type="hidden" name="brandId" value={version.brandId} />
            <input type="hidden" name="versionId" value={version.id} />
            <label className="block min-w-0 text-sm sm:col-span-2">
              <span className="mb-1 block text-muted-foreground">{t("titleField")}</span>
              <input name="title" required defaultValue={version.title} className={inputClass} />
            </label>
            <label className="block min-w-0 text-sm sm:col-span-2">
              <span className="mb-1 block text-muted-foreground">{t("bodyMarkdown")}</span>
              <textarea name="bodyMarkdown" rows={10} required defaultValue={version.bodyMarkdown} className={areaClass} />
            </label>
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("channel")}</span>
              <input name="targetChannel" required defaultValue={version.targetChannel} className={inputClass} />
            </label>
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("labelingVersion")}</span>
              <input name="labelingProfileVersion" required defaultValue={version.labelingProfileVersion} className={inputClass} />
            </label>
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("labelingStatus")}</span>
              <select name="labelingProfileStatus" defaultValue={version.labelingProfileStatus} className={inputClass}>
                <option value="unverified">{t("unverified")}</option>
                <option value="verified">{t("verified")}</option>
              </select>
            </label>
            <VersionImagePicker
              key={pickerKey}
              options={pickerOptions}
              legend={t("imageSelectionLegend")}
              hint={t("imageSelectionHint")}
              countLabels={countLabels}
              limitReachedLabel={t("imageSelectionLimit", { max: MAX_VERSION_IMAGES })}
              emptyLabel={t("imageSelectionEmpty")}
              assetsLinkLabel={t("assetsLink")}
              assetsHref={`/dashboard/content/assets?brandId=${encodeURIComponent(version.brandId)}`}
              versionChangedLabel={t("invalidImage_version_changed")}
            />
            {registeredName || assetError ? (
              <div className="min-w-0 space-y-2 text-sm sm:col-span-2">
                {registeredName ? <p role="status" className="[overflow-wrap:anywhere]">{t("registeredImageNotice", { name: registeredName })}</p> : null}
                {assetError ? <p role="alert" className="break-words text-destructive">{t(assetError)}</p> : null}
              </div>
            ) : null}
            <div className="sm:col-span-2">
              <Button type="submit" className={actionClass}>{t("saveVariant")}</Button>
            </div>
          </form>
        </section>
      ) : (
        <section aria-labelledby="version-body-heading" className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
          <h2 id="version-body-heading" className="text-lg font-semibold">{t("bodyMarkdown")}</h2>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-6">{version.bodyMarkdown}</p>
        </section>
      )}

      <section hidden={!canAccessDelivery} className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-lg font-semibold">{t("assetsRegistered")}</h2>
        {assets.length ? (
          <ul className="space-y-2 text-sm">
            {assets.map((asset) => (
              <li key={asset.id} className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="[overflow-wrap:anywhere]">{asset.id}</span>
                <Badge variant="outline">{asset.kind}</Badge>
                <Badge variant="outline">{asset.visibility === "public" ? t("assetPublic") : t("assetInternal")}</Badge>
                <Badge variant="outline">{asset.reviewStatus}</Badge>
                {asset.visibility === "public" && asset.reviewStatus !== "approved" ? (
                  <span className="text-muted-foreground">{t("ASSET_UNREVIEWED")}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {canEdit ? (
          <form action={registerAssetAction} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <input type="hidden" name="brandId" value={version.brandId} />
            <input type="hidden" name="versionId" value={version.id} />
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("assetKind")}</span>
              <select name="kind" defaultValue="inline" className={inputClass}>
                <option value="cover">cover</option>
                <option value="inline">inline</option>
                <option value="other">other</option>
              </select>
            </label>
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("assetVisibility")}</span>
              <select name="visibility" defaultValue="public" className={inputClass}>
                <option value="public">{t("assetPublic")}</option>
                <option value="internal">{t("assetInternal")}</option>
              </select>
            </label>
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("assetSource")}</span>
              <input name="source" required className={inputClass} />
            </label>
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("assetRights")}</span>
              <input name="rightsStatement" required className={inputClass} />
            </label>
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("assetReview")}</span>
              <select name="reviewStatus" defaultValue="pending" className={inputClass}>
                <option value="pending">pending</option>
                <option value="approved">approved</option>
                <option value="rejected">rejected</option>
              </select>
            </label>
            <label className="block min-w-0 text-sm">
              <span className="mb-1 block text-muted-foreground">{t("assetRef")}</span>
              <input name="contentRef" required className={inputClass} />
            </label>
            <label className="block min-w-0 text-sm sm:col-span-2">
              <span className="mb-1 block text-muted-foreground">{t("assetFile")}</span>
              <input name="file" type="file" accept="image/jpeg,image/png,image/webp" className={inputClass} />
              <span className="mt-1 block break-words text-xs text-muted-foreground">{t("assetFileHint")}</span>
            </label>
            <div className="sm:col-span-2">
              <Button type="submit" variant="outline" className={actionClass}>{t("registerAsset")}</Button>
            </div>
          </form>
        ) : null}
      </section>

      {canEdit ? <VersionMediaReviews db={db} version={version} imageUses={imageUses} result={query.mediaReview} t={t} /> : null}

      <section className="min-w-0 space-y-3">
        <h2 className="text-lg font-semibold">{t("approvalHistory")}</h2>
        {approvals.length === 0 ? (
          <p className="rounded-2xl border border-dashed bg-card px-4 py-5 text-sm leading-6 text-muted-foreground">{t("approvalsEmpty")}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {approvals.map((approval) => (
              <li key={approval.id} className="min-w-0 rounded-2xl border bg-card px-4 py-3">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <Badge variant="outline">{approval.decision}</Badge>
                  <span className="text-xs text-muted-foreground">{approval.createdAt}</span>
                </div>
                <p className="mt-2 [overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
                  {t("operator")}: {formatContentActor(actors, approval.actorId)}
                </p>
                <p className="mt-1 [overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
                  {t("fingerprint")}: {approval.contentFingerprint}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section hidden={!canAccessDelivery} className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-lg font-semibold">{t("exportTitle")}</h2>
        <p className="break-words text-sm leading-6 text-muted-foreground">{t("exportHint")}</p>
        {exportError ? <p role="alert" className="break-words text-sm leading-6">{t(exportError)}</p> : null}
        {canEdit && !headerPreflight ? <ExportPreflightForm version={version} t={t} /> : null}

        {job ? (
          <div className="min-w-0 space-y-3 text-sm">
            <h3 className="font-medium">{t("preflightResult")}</h3>
            <ul className="space-y-2">
              {job.items.map((item) => (
                <li key={item.versionId} className="min-w-0 rounded-xl border px-4 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge variant={item.eligible ? "secondary" : "outline"}>
                      {item.eligible ? t("eligible") : t("blocked")}
                    </Badge>
                    <Badge variant="outline">{item.kind === "formal" ? t("formal") : t("review")}</Badge>
                  </div>
                  {item.blockers.length ? (
                    <ul className="mt-2 list-disc pl-5 break-words text-muted-foreground" aria-label={t("blockers")}>
                      {item.blockers.map((code) => (
                        <li key={code}>
                          {code === "PRIMARY_PAGE_MISSING"
                            ? <PrimaryPageExportBlocker brandId={version.brandId} sourceBriefId={item.sourceBriefId} t={t} />
                            : code === "UNGROUNDED_CLAIM"
                              ? (
                                <span>
                                  {t("blocker_UNGROUNDED_CLAIM")}
                                  {item.unboundClaims?.length
                                    ? ` (${item.unboundClaims.map((claim) => claim.token).join(", ")})`
                                    : ""}
                                </span>
                              )
                              : t(code)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <MediaExportBlockers items={item.invalidMediaReviews} brandId={version.brandId} versionId={item.versionId} t={t} />
                  <ImageExportBlockers
                    images={item.invalidImageAssets}
                    editHref={item.versionId === version.id ? "#version-images" : `/dashboard/content/versions/${item.versionId}#version-images`}
                    t={t}
                  />
                </li>
              ))}
            </ul>
            {job.job.status === "queued" && job.eligibleVersionIds.length > 0 && canEdit ? (
              <form action={exportConfirmAction}>
                <input type="hidden" name="brandId" value={version.brandId} />
                <input type="hidden" name="versionId" value={version.id} />
                <input type="hidden" name="operationId" value={job.job.operationId} />
                <input type="hidden" name="chosenVersionIds" value={job.eligibleVersionIds.join("\n")} />
                <Button type="submit" className={actionClass}>{t("confirmExport")}</Button>
              </form>
            ) : null}
            {job.job.status === "ready" ? <p role="status">{t("exportDone")}</p> : null}
            {job.job.status === "failed" ? <p role="alert" className="[overflow-wrap:anywhere]">{t("exportFailed")}: {job.job.error}</p> : null}
          </div>
        ) : null}
      </section>

      <section hidden={!canAccessDelivery} className="min-w-0 space-y-3">
        <h2 className="text-lg font-semibold">{t("packages")}</h2>
        {packages.length === 0 ? (
          <p className="rounded-2xl border border-dashed bg-card px-4 py-5 text-sm leading-6 text-muted-foreground">{t("packagesEmpty")}</p>
        ) : (
          <ul className="space-y-3">
            {packages.map((pkg) => (
              <li key={pkg.id} className="min-w-0 rounded-2xl border bg-card px-4 py-4 text-sm">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge variant="secondary">{pkg.kind === "formal" ? t("formal") : t("review")}</Badge>
                  {pkg.nonPublishable ? <Badge variant="outline">{t("nonPublishable")}</Badge> : null}
                  {pkg.doNotReuse ? <Badge variant="outline">{t("doNotReuse")}</Badge> : null}
                  <span className="[overflow-wrap:anywhere] text-xs text-muted-foreground">{pkg.targetChannel} · {pkg.createdAt}</span>
                </div>
                <p className="mt-2 flex min-w-0 flex-wrap gap-3">
                  {[
                    "content.md", "content.html", "manifest.json", "public-sources.json", "publish-checklist.md",
                    ...(typeof pkg.manifest.imageCount === "number" && pkg.manifest.imageCount > 0 ? ["public-images.json"] : []),
                  ].map((file) => (
                    <a
                      key={file}
                      href={`/api/content/packages/${pkg.id}?file=${file}&download=signed`}
                      className="underline-offset-4 hover:underline"
                    >
                      {t("download")} {file}
                    </a>
                  ))}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-lg font-semibold">{t("publications")}</h2>
        <p className="break-words text-sm leading-6 text-muted-foreground">{t("publicationHint")}</p>
        {publications.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("publicationsEmpty")}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {publications.map((item) => (
              <li key={item.id} className="min-w-0 rounded-md border px-3 py-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Link
                    href={`/dashboard/content/publications/${item.id}`}
                    prefetch={false}
                    className="[overflow-wrap:anywhere] underline-offset-4 hover:underline"
                  >
                    {item.status} · {item.pageUrl}
                  </Link>
                  {item.channelVariantId ? (
                    <Badge variant="outline">{t("publicationVariantBadge", { channel: item.channelDeclaration })}</Badge>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("claimedPublishedAt")}: <time dateTime={item.claimedPublishedAt}>{formatPublicationDateTime(locale, item.claimedPublishedAt, brandTimeZone)}</time>
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("effectiveAt")}: {item.effectiveAt ? <time dateTime={item.effectiveAt}>{formatPublicationDateTime(locale, item.effectiveAt, brandTimeZone)}</time> : t("noEffectiveAt")}
                </p>
              </li>
            ))}
          </ul>
        )}
        {canEdit && version.status === "approved" && approvalCurrent ? (
          <form id="publication-backfill" action={submitPublicationAction} className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">
            <input type="hidden" name="brandId" value={version.brandId} />
            <input type="hidden" name="versionId" value={version.id} />
            <input type="hidden" name="operationId" value={randomUUID()} />
            {publicationError ? (
              <p role="alert" className="break-words text-sm text-destructive sm:col-span-2">{t(publicationError)}</p>
            ) : null}
            <PublicationTargetFields
              candidates={publicationPredecessors}
              inputClass={inputClass}
              labels={{
                pageUrl: t("pageUrl"),
                targetAccount: t("targetAccount"),
                predecessor: t("publicationPredecessorField"),
                hint: t("publicationPredecessorHint"),
                empty: t("publicationPredecessorEmpty"),
              }}
            >
              <label className="block min-w-0 text-sm">
                <span className="mb-1 block text-muted-foreground">{t("claimedPublishedAtWithZone", { timeZone: brandTimeZone })}</span>
                <input
                  id="publication-backfill-claimed-at"
                  name="claimedPublishedAt"
                  type="datetime-local"
                  required
                  aria-invalid={publicationField === "claimedPublishedAt" || undefined}
                  aria-describedby={publicationField === "claimedPublishedAt" ? "publication-backfill-claimed-at-hint publication-backfill-claimed-at-error" : "publication-backfill-claimed-at-hint"}
                  className={inputClass}
                />
                <span id="publication-backfill-claimed-at-hint" className="mt-1 block break-words text-xs text-muted-foreground">
                  {t("localDateTimeZoneHint", { timeZone: brandTimeZone })}
                </span>
                {publicationField === "claimedPublishedAt" ? (
                  <span id="publication-backfill-claimed-at-error" className="mt-1 block break-words text-xs text-destructive">
                    {t("publicationFieldError_claimedPublishedAt")}
                  </span>
                ) : null}
              </label>
            </PublicationTargetFields>
            <label className="block min-w-0 text-sm sm:col-span-2">
              <span className="mb-1 block text-muted-foreground">{t("channelDeclaration")}</span>
              <input name="channelDeclaration" required className={inputClass} />
            </label>
            <div className="sm:col-span-2">
              <Button type="submit" className={actionClass}>{t("submitPublication")}</Button>
            </div>
          </form>
        ) : null}
      </section>
    </VersionCanvas>
  );
}
