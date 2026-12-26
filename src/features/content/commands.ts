import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { normalizeWorkspacePath } from "../../components/layout/workspace-section.ts";
import type { DatabaseConnection, QueryConnection, TransactionConnection } from "../../lib/db/connection.ts";
import {
  fetchPublicPage,
  isPublicPageFetchEnabled,
  type PublicPageFetcher,
} from "../../lib/http/public-page-fetch.ts";
import { containsExecutableInstruction } from "../../lib/http/public-page-policy.ts";
import { statisticsTimeZone } from "../../lib/i18n/format.ts";
import { SamplingProtocolDao } from "../monitoring/protocol-dao.ts";
import { isTimeZone } from "../sampling-plans/due-window.ts";
import {
  delegatedOwnerId,
  effectiveContentAuthorId,
  openApprovalScope,
  rejectIfSeparated,
  type ApprovalScope,
} from "../approval-policy/enforce.ts";
import { ApprovalPolicyDao } from "../approval-policy/dao.ts";
import { BrandDao } from "../brands/dao.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { authorizeBrandActor, authorizeBrandViewer, type BrandReadScope } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import type { BrandAccessAction } from "../team-access/rules.ts";
import { normalizeUrl } from "../evidence/normalize-url.ts";
import { FactDao } from "../brand-facts/dao.ts";
import { MediaReviewDao } from "../local-presence/media-dao.ts";
import {
  loadLinkedMediaReviews,
  loadMediaDeliveryBlockers,
  maxMediaReviewLinks,
  mediaDeliveryBlockers,
  mediaLinks,
  mediaMaterial,
} from "./media-delivery.ts";
import { usableFactVersions, withEligibleFacts } from "../brand-facts/service.ts";
import {
  activeImageUses,
  insertImageAsset,
  insertImageAssetUse,
  listOwnedImageAssets,
  loadImageAssetsByIds,
  supersedeImageUses,
  type ImageAssetRow,
} from "../asset-reuse/image-asset-dao.ts";
import { OptimizationDao } from "../optimization/dao.ts";
import { applyQuotaLedger, grantState } from "../quotas/ledger.ts";
import { QuotaDao } from "../quotas/dao.ts";
import {
  defaultLabelingProfileVersion,
  defaultTargetChannel,
  targetChannelSchema,
  type ApproveContentInput,
  type BatchControlInput,
  type BriefDraftFields,
  type ConfirmBriefInput,
  type ContentError,
  type ContentVersionImageOption,
  type ApproveChannelVariantInput,
  type BlockChannelVariantInput,
  type ExportChannelVariantInput,
  type ExportConfirmInput,
  type ExportMode,
  type ExportPreflightInput,
  type InvalidImageAsset,
  type LinkMediaReviewInput,
  type MediaDeliveryBlocker,
  type SaveChannelVariantInput,
  type GenerateBatchInput,
  type MarkPublicationRemovedInput,
  type PackageKind,
  type PreflightBlockerCode,
  type RegisterAssetInput,
  type RejectContentInput,
  type SaveBriefDraftInput,
  type SubmitManualEvidenceInput,
  type SubmitPublicationInput,
  type SubmitReviewInput,
  type UpdateVariantInput,
  type VerifyPublicationInput,
} from "./contracts.ts";
import { BrandStoreDao } from "../local-presence/store-dao.ts";
import { ContentDao, type AssetRow, type BriefVersionRow, type ChannelVariantRow, type ContentVersionRow, type PackageRow, type PublicationRow, type UnitRow } from "./dao.ts";
import type { ContentListFilter, VersionStatusFilter } from "./filters.ts";
import { ContentMaintenanceAbort, openLinkedPublicationMaintenance } from "./maintenance.ts";
import { ChannelProfileDao } from "../channel-variants/dao.ts";
import {
  channelVariantFingerprint,
  exceedsPinnedCharacterLimit,
  normalizeChannelVariantMarkdown,
  variantNeedsOwnApproval,
  variantRejection,
  type VariantRejectionCode,
} from "../channel-variants/rules.ts";
import {
  buildPackageFiles,
  computeApprovalFingerprint,
  inlinePackageFiles,
  packageContentType,
  packageSha256,
  packageUtf8,
  preflightBlockers,
  resealPackageManifest,
  resolveExportKind,
  storedPackageIndex,
  validateExportSubset,
  type PackageFact,
  type PackageFileDescriptor,
  type PackageFileName,
  type PackageStoredMedia,
  type StoredPackageIndex,
} from "./package.ts";
import { createObjectStorage, parseStorageEnvironment } from "../../lib/storage/index.ts";
import { presignStoredObject, saveStoredObject, type ObjectStorageClient } from "../stored-objects/commands.ts";
import { CONTENT_TYPES, MAX_STORED_OBJECT_BYTES, sanitizeObjectFileName } from "../stored-objects/contracts.ts";
import { loadBrandObjectsByIds, markObjectFailed, type StoredObjectRow } from "../stored-objects/dao.ts";
import {
  briefDisplayTitle,
  buildClusterPlanViews,
  canCancel,
  canPause,
  canResume,
  canRetryFailed,
  contentBriefGaps,
  coverageFromCluster,
  deriveBatchStatus,
  fillDraftFromTemplate,
  normalizeBriefPrimaryPage,
  type BriefGap,
} from "./rules.ts";
import {
  evaluateManualEvidence,
  evaluatePublicCheck,
  manualScreenshotSummary,
  nextEffectiveAt,
  normalizeText,
  publicationCheckEvidence,
  type FixturePage,
  type SavedManualClaimCheck,
} from "./verify.ts";
import { normalizePublicationTimestamp } from "./publication-time.ts";
import {
  buildBoundFactDetails,
  buildVersionDiffComparisons,
  buildVersionSnapshot,
  computeLineDiff,
  detectUnboundNumericClaims,
  type UnboundClaimFinding,
} from "./version-review.ts";

async function resolveBrandTimeZone(db: QueryConnection, ownerId: string, brandId: string): Promise<string> {
  const protocol = await new SamplingProtocolDao(db).latestFrozenForBrand(ownerId, brandId);
  return protocol && isTimeZone(protocol.timezone) ? protocol.timezone : statisticsTimeZone;
}

type Clock = () => string;
export type ExportBlocker = {
  versionId: string;
  codes: PreflightBlockerCode[];
  sourceBriefId?: string;
  invalidImageAssets?: InvalidImageAsset[];
  invalidMediaReviews?: MediaDeliveryBlocker[];
  unboundClaims?: UnboundClaimFinding[];
};
type Failure = {
  error: ContentError;
  gaps?: Array<{ code: string }>;
  blockers?: ExportBlocker[];
};

function denied(error: ContentError, gaps?: Array<{ code: string }>, blockers?: ExportBlocker[]): Failure {
  return { error, ...(gaps ? { gaps } : {}), ...(blockers ? { blockers } : {}) };
}

async function adoptOwner(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  action: BrandAccessAction,
  now = new Date().toISOString(),
) {
  const scope = await authorizeBrandActor(db, actorId, brandId, action, now);
  return scope?.ownerId ?? null;
}

async function resolveContentAccess(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  action: BrandAccessAction,
  now = new Date().toISOString(),
): Promise<{ ok: true; ownerId: string; role: "owner" | "member" | "read_only" } | { ok: false; error: "FORBIDDEN" | "NOT_FOUND" }> {
  const scope = await authorizeBrandActor(db, actorId, brandId, action, now);
  if (scope) return { ok: true, ownerId: scope.ownerId, role: scope.role };
  if (action !== "read") {
    const readScope = await authorizeBrandActor(db, actorId, brandId, "read", now);
    if (readScope?.role === "read_only") return { ok: false, error: "FORBIDDEN" };
  }
  return { ok: false, error: "NOT_FOUND" };
}

async function resolveContentApprovalAccess(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<{ ok: true; ownerId: string; scope: ApprovalScope } | { ok: false; error: "FORBIDDEN" | "NOT_FOUND" }> {
  const scope = await openApprovalScope(db, actorId, brandId, "content");
  if (!("error" in scope)) {
    return { ok: true, ownerId: scope.brandOwnerId, scope };
  }
  const writeScope = await authorizeBrandActor(db, actorId, brandId, "write", now);
  if (!writeScope) {
    const readScope = await authorizeBrandActor(db, actorId, brandId, "read", now);
    return { ok: false, error: readScope?.role === "read_only" ? "FORBIDDEN" : "NOT_FOUND" };
  }
  const policy = await new ApprovalPolicyDao(db).policy(brandId);
  const dual = policy?.dualControl === 1;
  return {
    ok: true,
    ownerId: writeScope.ownerId,
    scope: {
      brandOwnerId: writeScope.ownerId,
      dual,
      actorIsOwner: writeScope.role === "owner",
      matchingDuty: !dual,
    },
  };
}

async function resolveActorLabels(db: QueryConnection, ids: readonly (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return {} as Record<string, { name: string; email: string }>;
  const map = await new TeamAccessDao(db).userIdentities(unique);
  const result: Record<string, { name: string; email: string }> = {};
  for (const [id, item] of map) {
    result[id] = { name: item.name, email: item.email };
  }
  return result;
}

function parseFields(version: BriefVersionRow): BriefDraftFields {
  return {
    audience: version.audience,
    targetGap: version.targetGap,
    applicableBoundary: version.applicableBoundary,
    primaryPage: normalizeBriefPrimaryPage(version.primaryPage),
    conversionAction: version.conversionAction,
    templateKind: version.templateKind,
    titleCandidates: JSON.parse(version.titleCandidatesJson) as string[],
    factVersionIds: JSON.parse(version.factVersionIdsJson) as string[],
    competitorSource: version.competitorSource,
  };
}

function versionFromFields(
  id: string,
  briefId: string,
  brandId: string,
  revision: number,
  fields: BriefDraftFields,
  store: BriefVersionRow["store"],
  createdAt: string,
  confirmedAt: string | null,
): BriefVersionRow {
  return {
    id,
    briefId,
    brandId,
    revision,
    audience: fields.audience,
    targetGap: fields.targetGap,
    applicableBoundary: fields.applicableBoundary,
    primaryPage: normalizeBriefPrimaryPage(fields.primaryPage),
    conversionAction: fields.conversionAction,
    templateKind: fields.templateKind,
    titleCandidatesJson: JSON.stringify(fields.titleCandidates),
    factVersionIdsJson: JSON.stringify(fields.factVersionIds),
    competitorSource: fields.competitorSource ?? null,
    store,
    confirmedAt,
    createdAt,
  };
}

async function ensureClusterPlan(
  dao: ContentDao,
  ownerId: string,
  brandId: string,
  questionCluster: string,
  now: string,
) {
  const existing = await dao.getPlanByCluster(ownerId, brandId, questionCluster);
  if (existing) return existing;
  const id = randomUUID();
  const coverageJson = JSON.stringify(coverageFromCluster({
    questionCluster,
    existingPages: [],
    pendingPages: [],
    gapPages: [],
  }));
  const row = {
    id,
    brandId,
    ownerId,
    questionCluster,
    coverageJson,
    createdAt: now,
    updatedAt: now,
  };
  await dao.insertPlan(row);
  return row;
}

async function syncClusterPlanCoverage(
  dao: ContentDao,
  ownerId: string,
  brandId: string,
  planId: string,
  now: string,
  ownedCitations?: Awaited<ReturnType<ContentDao["listOwnedPageCitations"]>>,
  publications?: Awaited<ReturnType<ContentDao["listClusterPublications"]>>,
) {
  const plan = await dao.getPlan(ownerId, brandId, planId);
  if (!plan) return;
  const planBriefs = await dao.listBriefsByPlan(ownerId, brandId, planId, 100);
  const versionsByBrief = await dao.latestBriefVersionsByBriefIds(
    brandId,
    planBriefs.map((item) => item.id),
  );
  const citations = ownedCitations ?? await dao.listOwnedPageCitations(ownerId, brandId, 200);
  const pubs = publications ?? await dao.listClusterPublications(ownerId, brandId, 200);
  const briefInputs = planBriefs.map((brief) => {
    const version = versionsByBrief.get(brief.id) ?? null;
    const gaps = version ? contentBriefGaps(parseFields(version)) : [];
    return {
      id: brief.id,
      planId: brief.planId,
      status: brief.status,
      title: briefDisplayTitle(brief.id, version),
      primaryPage: version?.primaryPage ?? "",
      gaps,
    };
  });
  const [view] = buildClusterPlanViews({
    plans: [{ ...plan, coverageJson: "{}" }],
    briefs: briefInputs,
    ownedCitations: citations,
    publications: pubs,
  });
  const coverage = coverageFromCluster({
    questionCluster: plan.questionCluster,
    existingPages: view ? view.existingPages.map((item) => item.url) : [],
    pendingPages: view ? view.plannedPages.map((item) => item.url) : [],
    gapPages: view ? view.gaps.map((item) => item.primaryPage || item.briefId) : [],
  });
  await dao.updatePlanCoverage(plan.id, JSON.stringify(coverage), now);
}

export async function saveBriefDraft(
  db: DatabaseConnection,
  ownerId: string,
  input: SaveBriefDraftInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const now = clock();
  return db.transaction(async (tx) => {
    const adopted = await adoptOwner(tx, ownerId, input.brandId, "write", now);
    if (!adopted) return denied("NOT_FOUND");
    const effectiveOwnerId = adopted;
    const brands = new BrandDao(tx);
    if (!await brands.lockOwner(effectiveOwnerId)) return denied("NOT_FOUND");
    if (await adoptOwner(tx, ownerId, input.brandId, "write", now) !== effectiveOwnerId) return denied("NOT_FOUND");
    const brand = await brands.owned(effectiveOwnerId, input.brandId);
    if (!brand || brand.status !== "active") return denied("NOT_FOUND");

    const dao = new ContentDao(tx);
    let planId = input.planId ?? null;
    const brief = input.briefId ? await dao.getBrief(effectiveOwnerId, input.brandId, input.briefId) : null;
    if (input.briefId && !brief) return denied("NOT_FOUND");
    if (brief?.status === "invalidated") return denied("INVALID_INPUT");
    const latest = brief ? await dao.latestBriefVersion(brief.id) : null;
    const storeId = input.storeId === undefined ? latest?.store?.id : input.storeId;
    let store: BriefVersionRow["store"] = null;
    const fields = { ...input.fields };
    if (storeId) {
      const [selected] = await new BrandStoreDao(tx).storesByIds(effectiveOwnerId, [storeId]);
      if (selected?.brandId !== input.brandId) return denied("BRIEF_STORE_UNAVAILABLE");
      const proposedArea = fields.applicableBoundary.trim();
      if (proposedArea && proposedArea !== selected.serviceArea) return denied("BRIEF_STORE_AREA_MISMATCH");
      store = { id: selected.id, name: selected.name, serviceArea: selected.serviceArea };
      fields.applicableBoundary = store.serviceArea;
    }

    if (brief) {
      const briefId = brief.id;
      if (input.questionCluster) {
        const plan = await ensureClusterPlan(dao, effectiveOwnerId, input.brandId, input.questionCluster, now);
        planId = plan.id;
      } else {
        planId = planId ?? brief.planId;
      }
      const revision = (latest?.revision ?? 0) + 1;
      const versionId = randomUUID();
      await dao.insertBriefVersion(
        versionFromFields(versionId, briefId, input.brandId, revision, fields, store, now, null),
      );
      if (planId !== brief.planId) {
        await dao.updateBriefPlanAndStatus(briefId, planId, "draft", now);
      } else {
        await dao.updateBriefStatus(briefId, "draft", now);
      }
      const planIdsToSync = [...new Set([brief.planId, planId].filter((id): id is string => Boolean(id)))];
      if (planIdsToSync.length > 0) {
        const ownedCitations = await dao.listOwnedPageCitations(effectiveOwnerId, input.brandId, 200);
        const publications = await dao.listClusterPublications(effectiveOwnerId, input.brandId, 200);
        for (const syncId of planIdsToSync) {
          await syncClusterPlanCoverage(dao, effectiveOwnerId, input.brandId, syncId, now, ownedCitations, publications);
        }
      }
      return { briefId, versionId, planId, gaps: contentBriefGaps(fields) };
    }

    if (input.optimizationTaskId && !await new OptimizationDao(tx).getTask(effectiveOwnerId, input.brandId, input.optimizationTaskId)) {
      return denied("NOT_FOUND");
    }
    if (input.questionCluster) {
      const plan = await ensureClusterPlan(dao, effectiveOwnerId, input.brandId, input.questionCluster, now);
      planId = plan.id;
    }

    const briefId = randomUUID();
    const versionId = randomUUID();
    await dao.insertBrief({
      id: briefId,
      brandId: input.brandId,
      ownerId: effectiveOwnerId,
      planId,
      optimizationTaskId: input.optimizationTaskId ?? null,
      status: "draft",
      createdAt: now,
      updatedAt: now,
    });
    await dao.insertBriefVersion(versionFromFields(versionId, briefId, input.brandId, 1, fields, store, now, null));
    if (planId) {
      await syncClusterPlanCoverage(dao, effectiveOwnerId, input.brandId, planId, now);
    }
    return { briefId, versionId, planId, gaps: contentBriefGaps(fields) };
  });
}

export async function confirmBrief(
  db: DatabaseConnection,
  ownerId: string,
  input: ConfirmBriefInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const adopted = await adoptOwner(db, ownerId, input.brandId, "write", clock());
  if (!adopted) return denied("NOT_FOUND");
  ownerId = adopted;
  const brands = new BrandDao(db);
  const brand = await brands.owned(ownerId, input.brandId);
  if (!brand || brand.status !== "active") return denied("NOT_FOUND");

  const dao = new ContentDao(db);
  const brief = await dao.getBrief(ownerId, input.brandId, input.briefId);
  if (!brief) return denied("NOT_FOUND");
  if (brief.status === "invalidated") return denied("INVALID_INPUT");

  const latest = await dao.latestBriefVersion(brief.id);
  if (!latest) return denied("INVALID_INPUT");
  const fields = parseFields(latest);
  const gaps = contentBriefGaps(fields);
  if (gaps.length) return denied("EVIDENCE_REQUIRED", gaps);

  const now = clock();
  await dao.markBriefVersionConfirmed(latest.id, now);
  await dao.updateBriefStatus(brief.id, "confirmed", now);
  return { briefId: brief.id, status: "confirmed" as const, versionId: latest.id };
}

type CostLedger = {
  mode: "quota" | "unknown_pending";
  reservationId: string | null;
  attempts: Array<{ attemptId: string; briefId: string; outcome: string }>;
  upperMinor: number;
  currency: string;
};

async function settleGeneration(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  reservationId: string,
  clock: Clock,
) {
  await applyQuotaLedger(db, ownerId, {
    action: "settle",
    brandId,
    kind: "generation",
    reservationId,
  }, clock);
}

async function generateOneUnit(params: {
  db: DatabaseConnection;
  ownerId: string;
  authorId: string;
  brandId: string;
  unit: UnitRow;
  version: BriefVersionRow;
  fields: BriefDraftFields;
  failSet: Set<string>;
  reservationId: string | null;
  useQuota: boolean;
  upperMinor: number;
  currency: string;
  clock: Clock;
  ledger: CostLedger;
}) {
  const {
    db, ownerId, authorId, brandId, unit, version, fields, failSet, reservationId,
    useQuota, upperMinor, currency, clock, ledger,
  } = params;
  const dao = new ContentDao(db);
  const now = clock();
  const running: UnitRow = {
    ...unit,
    status: "running",
    attemptCount: unit.attemptCount + 1,
    lastError: null,
    blockedReason: null,
    updatedAt: now,
  };
  await dao.updateUnit(running);

  if (failSet.has(unit.briefId)) {
    const failed: UnitRow = {
      ...running,
      status: "failed",
      lastError: "fixture_forced_failure",
      updatedAt: clock(),
    };
    await dao.updateUnit(failed);
    ledger.attempts.push({ attemptId: randomUUID(), briefId: unit.briefId, outcome: "failed" });
    return failed;
  }

  const gaps = contentBriefGaps(fields);
  if (gaps.length) {
    const blocked: UnitRow = {
      ...running,
      status: "blocked",
      blockedReason: gaps.map((gap) => gap.code).join(","),
      updatedAt: clock(),
    };
    await dao.updateUnit(blocked);
    ledger.attempts.push({ attemptId: randomUUID(), briefId: unit.briefId, outcome: "blocked" });
    return blocked;
  }

  const contentVersionId = randomUUID();
  const attemptId = randomUUID();

  if (useQuota && reservationId) {
    const started = await applyQuotaLedger(db, ownerId, {
      action: "start",
      brandId,
      kind: "generation",
      reservationId,
      attemptId,
      upperMinor,
      currency: currency as "CNY" | "USD" | "JPY",
    }, clock);
    if (started !== "applied" && started !== "replayed") {
      const blocked: UnitRow = {
        ...running,
        status: "blocked",
        blockedReason: `quota_${started}`,
        updatedAt: clock(),
      };
      await dao.updateUnit(blocked);
      ledger.attempts.push({ attemptId, briefId: unit.briefId, outcome: "blocked" });
      return blocked;
    }
  }

  const bound = await withEligibleFacts(
    db,
    { ownerId, brandId },
    { factVersionIds: fields.factVersionIds, contentVersionId, stage: "review" },
    async (tx, facts) => {
      const filled = fillDraftFromTemplate({
        templateKind: fields.templateKind,
        titleCandidates: fields.titleCandidates,
        audience: fields.audience,
        targetGap: fields.targetGap,
        applicableBoundary: version.store
          ? `${version.store.name}: ${version.store.serviceArea}`
          : fields.applicableBoundary,
        primaryPage: fields.primaryPage,
        conversionAction: fields.conversionAction,
        competitorSource: fields.competitorSource,
        facts: facts.map((fact) => ({ id: fact.id, claim: fact.claim })),
      });
      const txDao = new ContentDao(tx);
      const draftTime = clock();
      await txDao.insertContentVersion({
        id: contentVersionId,
        brandId,
        ownerId,
        briefId: unit.briefId,
        briefVersionId: version.id,
        batchUnitId: unit.id,
        templateKind: fields.templateKind,
        title: filled.title,
        bodyMarkdown: filled.bodyMarkdown,
        claimsJson: JSON.stringify(filled.claims),
        status: "draft",
        fingerprint: filled.fingerprint,
        targetChannel: defaultTargetChannel,
        labelingProfileVersion: defaultLabelingProfileVersion,
        labelingProfileStatus: "unverified",
        imageAssetIdsJson: "[]",
        factVersionIdsJson: JSON.stringify(fields.factVersionIds),
        createdAt: draftTime,
        updatedAt: draftTime,
        authorId,
        submittedBy: null,
      });
      return filled;
    },
    () => new Date(clock()),
  );

  if ("error" in bound) {
    if (useQuota && reservationId) {
      await applyQuotaLedger(db, ownerId, {
        action: "reconcile",
        brandId,
        kind: "generation",
        reservationId,
        attemptId,
        actualMinor: 0,
        currency: currency as "CNY" | "USD" | "JPY",
      }, clock);
    }
    if (bound.error === "factInvalid") {
      await dao.updateBriefStatus(unit.briefId, "invalidated", clock());
      const blocked: UnitRow = {
        ...running,
        status: "blocked",
        blockedReason: "facts_unusable",
        updatedAt: clock(),
      };
      await dao.updateUnit(blocked);
      ledger.attempts.push({ attemptId, briefId: unit.briefId, outcome: "blocked" });
      return blocked;
    }
    const failed: UnitRow = {
      ...running,
      status: "failed",
      lastError: String(bound.error),
      updatedAt: clock(),
    };
    await dao.updateUnit(failed);
    ledger.attempts.push({ attemptId, briefId: unit.briefId, outcome: "failed" });
    return failed;
  }

  if (useQuota && reservationId) {
    await applyQuotaLedger(db, ownerId, {
      action: "reconcile",
      brandId,
      kind: "generation",
      reservationId,
      attemptId,
      actualMinor: 0,
      currency: currency as "CNY" | "USD" | "JPY",
    }, clock);
  }

  const succeeded: UnitRow = {
    ...running,
    status: "succeeded",
    contentVersionId,
    lastError: null,
    blockedReason: null,
    updatedAt: clock(),
  };
  await dao.updateUnit(succeeded);
  ledger.attempts.push({ attemptId, briefId: unit.briefId, outcome: "succeeded" });
  return succeeded;
}

export async function generateBatch(
  db: DatabaseConnection,
  actorId: string,
  input: GenerateBatchInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const adopted = await adoptOwner(db, actorId, input.brandId, "write", clock());
  if (!adopted) return denied("NOT_FOUND");
  const ownerId = adopted;
  const brands = new BrandDao(db);
  const brand = await brands.owned(ownerId, input.brandId);
  if (!brand || brand.status !== "active") return denied("NOT_FOUND");

  const dao = new ContentDao(db);
  const existing = await dao.getBatchByOperation(input.brandId, input.operationId);
  if (existing) {
    const units = await dao.listUnits(existing.id);
    if (units.length === input.briefIds.length
      && input.briefIds.every((id) => units.some((unit) => unit.briefId === id))) {
      return { batch: existing, units, replayed: true as const };
    }
    return denied("OPERATION_CONFLICT");
  }

  const briefPayloads: Array<{ briefId: string; version: BriefVersionRow; fields: BriefDraftFields }> = [];
  for (const briefId of input.briefIds) {
    const brief = await dao.getBrief(ownerId, input.brandId, briefId);
    if (!brief) return denied("NOT_FOUND");
    if (brief.status !== "confirmed") {
      const latest = await dao.latestBriefVersion(briefId);
      const gaps = latest ? contentBriefGaps(parseFields(latest)) : [{ code: "factsMissing" }];
      return denied("EVIDENCE_REQUIRED", gaps);
    }
    const version = await dao.latestBriefVersion(briefId);
    if (!version?.confirmedAt) return denied("INVALID_INPUT");
    const fields = parseFields(version);
    const gaps = contentBriefGaps(fields);
    if (gaps.length) return denied("EVIDENCE_REQUIRED", gaps);
    briefPayloads.push({ briefId, version, fields });
  }

  const now = clock();
  const quotaDao = new QuotaDao(db);
  const grant = await quotaDao.grant(input.brandId, "generation");
  const activeGrant = grant && grantState(grant, now) === "active" ? grant : null;
  // Batch generation fills a local template and consumes a batch count without a provider charge.
  const upperMinor = 0;
  const currency = activeGrant?.currency ?? "CNY";
  const reservationId = activeGrant ? randomUUID() : null;
  const ledger: CostLedger = {
    mode: activeGrant ? "quota" : "unknown_pending",
    reservationId,
    attempts: [],
    upperMinor,
    currency,
  };

  if (activeGrant && reservationId) {
    const reserved = await applyQuotaLedger(db, ownerId, {
      action: "reserve",
      brandId: input.brandId,
      kind: "generation",
      reservationId,
      version: activeGrant.version,
      upperMinor,
      currency: currency as "CNY" | "USD" | "JPY",
    }, clock);
    if (reserved !== "applied" && reserved !== "replayed") {
      return denied("GENERATION_QUOTA_UNAVAILABLE");
    }
  }

  const batchId = randomUUID();
  await dao.insertBatch({
    id: batchId,
    brandId: input.brandId,
    ownerId,
    status: "running",
    reservationId,
    operationId: input.operationId,
    costLedgerJson: JSON.stringify(ledger),
    createdAt: now,
    updatedAt: now,
  });

  const failSet = new Set(input.fixtures?.failBriefIds ?? []);
  const pauseAfter = input.fixtures?.pauseAfter;
  const units: UnitRow[] = [];
  let processed = 0;
  for (const item of briefPayloads) {
    const unitId = randomUUID();
    const unit: UnitRow = {
      id: unitId,
      batchId,
      briefId: item.briefId,
      brandId: input.brandId,
      status: "queued",
      attemptCount: 0,
      contentVersionId: null,
      lastError: null,
      blockedReason: null,
      createdAt: now,
      updatedAt: now,
    };
    await dao.insertUnit(unit);
    if (pauseAfter !== undefined && processed >= pauseAfter) {
      units.push(unit);
      continue;
    }
    const result = await generateOneUnit({
      db,
      ownerId,
      authorId: actorId,
      brandId: input.brandId,
      unit,
      version: item.version,
      fields: item.fields,
      failSet,
      reservationId,
      useQuota: Boolean(activeGrant && reservationId),
      upperMinor,
      currency,
      clock,
      ledger,
    });
    units.push(result);
    processed += 1;
  }

  const paused = pauseAfter !== undefined && units.some((unit) => unit.status === "queued");
  if (!paused && activeGrant && reservationId) {
    await settleGeneration(db, ownerId, input.brandId, reservationId, clock);
  }

  const status = paused ? "paused" as const : deriveBatchStatus(units);
  await dao.updateBatch({
    id: batchId,
    status,
    reservationId,
    costLedgerJson: JSON.stringify(ledger),
    updatedAt: clock(),
  });
  const batch = await dao.getBatch(ownerId, input.brandId, batchId);
  return { batch: batch!, units, replayed: false as const };
}

export async function pauseBatch(
  db: DatabaseConnection,
  ownerId: string,
  input: BatchControlInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const adopted = await adoptOwner(db, ownerId, input.brandId, "write", clock());
  if (!adopted) return denied("NOT_FOUND");
  ownerId = adopted;
  const dao = new ContentDao(db);
  const batch = await dao.getBatch(ownerId, input.brandId, input.batchId);
  if (!batch) return denied("NOT_FOUND");
  if (!canPause(batch.status)) return denied("INVALID_INPUT");
  await dao.updateBatch({
    id: batch.id,
    status: "paused",
    reservationId: batch.reservationId,
    costLedgerJson: batch.costLedgerJson,
    updatedAt: clock(),
  });
  return { batchId: batch.id, status: "paused" as const };
}

export async function cancelBatch(
  db: DatabaseConnection,
  ownerId: string,
  input: BatchControlInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const adopted = await adoptOwner(db, ownerId, input.brandId, "write", clock());
  if (!adopted) return denied("NOT_FOUND");
  ownerId = adopted;
  const dao = new ContentDao(db);
  const batch = await dao.getBatch(ownerId, input.brandId, input.batchId);
  if (!batch) return denied("NOT_FOUND");
  if (!canCancel(batch.status)) return denied("INVALID_INPUT");
  const now = clock();
  const units = await dao.listUnits(batch.id);
  for (const unit of units) {
    if (unit.status === "queued" || unit.status === "running") {
      await dao.updateUnit({
        ...unit,
        status: "failed",
        lastError: "cancelled",
        updatedAt: now,
      });
    }
  }
  if (batch.reservationId) {
    const ledger = JSON.parse(batch.costLedgerJson) as CostLedger;
    if (ledger.mode === "quota") {
      await applyQuotaLedger(db, ownerId, {
        action: "release",
        brandId: input.brandId,
        kind: "generation",
        reservationId: batch.reservationId,
        noFurtherResult: true,
      }, clock).catch(() => undefined);
    }
  }
  await dao.updateBatch({
    id: batch.id,
    status: "cancelled",
    reservationId: batch.reservationId,
    costLedgerJson: batch.costLedgerJson,
    updatedAt: now,
  });
  return { batchId: batch.id, status: "cancelled" as const };
}

export async function resumeBatch(
  db: DatabaseConnection,
  actorId: string,
  input: BatchControlInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const adopted = await adoptOwner(db, actorId, input.brandId, "write", clock());
  if (!adopted) return denied("NOT_FOUND");
  const ownerId = adopted;
  const brands = new BrandDao(db);
  const brand = await brands.owned(ownerId, input.brandId);
  if (!brand || brand.status !== "active") return denied("NOT_FOUND");

  const dao = new ContentDao(db);
  const batch = await dao.getBatch(ownerId, input.brandId, input.batchId);
  if (!batch) return denied("NOT_FOUND");
  if (!canResume(batch.status)) return denied("INVALID_INPUT");

  const ledger = JSON.parse(batch.costLedgerJson) as CostLedger;
  const units = await dao.listUnits(batch.id);
  const results: UnitRow[] = [];

  for (const unit of units) {
    if (unit.status === "succeeded") {
      results.push(unit);
      continue;
    }
    if (unit.status !== "queued" && unit.status !== "failed" && unit.status !== "blocked" && unit.status !== "running") {
      results.push(unit);
      continue;
    }

    const brief = await dao.getBrief(ownerId, input.brandId, unit.briefId);
    const version = await dao.latestBriefVersion(unit.briefId);
    if (!brief || !version) {
      const blocked: UnitRow = {
        ...unit,
        status: "blocked",
        blockedReason: "brief_missing",
        updatedAt: clock(),
      };
      await dao.updateUnit(blocked);
      results.push(blocked);
      continue;
    }
    const fields = parseFields(version);
    const result = await generateOneUnit({
      db,
      ownerId,
      authorId: actorId,
      brandId: input.brandId,
      unit: { ...unit, contentVersionId: null },
      version,
      fields,
      failSet: new Set(),
      reservationId: batch.reservationId,
      useQuota: ledger.mode === "quota" && Boolean(batch.reservationId),
      upperMinor: ledger.upperMinor ?? 100,
      currency: ledger.currency || "CNY",
      clock,
      ledger,
    });
    results.push(result);
  }

  if (ledger.mode === "quota" && batch.reservationId) {
    await settleGeneration(db, ownerId, input.brandId, batch.reservationId, clock).catch(() => undefined);
  }

  const status = deriveBatchStatus(results);
  await dao.updateBatch({
    id: batch.id,
    status,
    reservationId: batch.reservationId,
    costLedgerJson: JSON.stringify(ledger),
    updatedAt: clock(),
  });
  return { batchId: batch.id, status, units: results };
}

export async function retryFailed(
  db: DatabaseConnection,
  actorId: string,
  input: BatchControlInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const adopted = await adoptOwner(db, actorId, input.brandId, "write", clock());
  if (!adopted) return denied("NOT_FOUND");
  const ownerId = adopted;
  const brands = new BrandDao(db);
  const brand = await brands.owned(ownerId, input.brandId);
  if (!brand || brand.status !== "active") return denied("NOT_FOUND");

  const dao = new ContentDao(db);
  const batch = await dao.getBatch(ownerId, input.brandId, input.batchId);
  if (!batch) return denied("NOT_FOUND");
  if (!canRetryFailed(batch.status)) return denied("INVALID_INPUT");

  const ledger = JSON.parse(batch.costLedgerJson) as CostLedger;
  const units = await dao.listUnits(batch.id);
  const succeededSnapshot = units
    .filter((unit) => unit.status === "succeeded")
    .map((unit) => ({ id: unit.id, contentVersionId: unit.contentVersionId }));

  const results: UnitRow[] = [];
  for (const unit of units) {
    if (unit.status !== "failed") {
      results.push(unit);
      continue;
    }
    const version = await dao.latestBriefVersion(unit.briefId);
    if (!version) {
      const blocked: UnitRow = {
        ...unit,
        status: "blocked",
        blockedReason: "brief_missing",
        updatedAt: clock(),
      };
      await dao.updateUnit(blocked);
      results.push(blocked);
      continue;
    }
    const fields = parseFields(version);
    // Clear fixture fail on retry so AC-2 can succeed after forced failure.
    const result = await generateOneUnit({
      db,
      ownerId,
      authorId: actorId,
      brandId: input.brandId,
      unit,
      version,
      fields,
      failSet: new Set(),
      reservationId: batch.reservationId,
      useQuota: ledger.mode === "quota" && Boolean(batch.reservationId),
      upperMinor: ledger.upperMinor ?? 100,
      currency: ledger.currency || "CNY",
      clock,
      ledger,
    });
    results.push(result);
  }

  if (ledger.mode === "quota" && batch.reservationId) {
    // Same reservation: additional attempts do not open a new reservation.
    await settleGeneration(db, ownerId, input.brandId, batch.reservationId, clock).catch(() => undefined);
  }

  const status = deriveBatchStatus(results);
  await dao.updateBatch({
    id: batch.id,
    status,
    reservationId: batch.reservationId,
    costLedgerJson: JSON.stringify(ledger),
    updatedAt: clock(),
  });

  for (const prior of succeededSnapshot) {
    const current = results.find((unit) => unit.id === prior.id);
    if (!current || current.contentVersionId !== prior.contentVersionId) {
      return denied("OPERATION_CONFLICT");
    }
  }

  return { batchId: batch.id, status, units: results, preservedSuccesses: succeededSnapshot };
}

export async function readPlan(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  planId: string,
) {
  const adopted = await authorizeBrandViewer(db, ownerId, brandId);
  if (!adopted) return denied("NOT_FOUND");
  ownerId = adopted.ownerId;
  const dao = new ContentDao(db);
  const plan = await dao.getPlan(ownerId, brandId, planId);
  if (!plan) return denied("NOT_FOUND");
  const [briefs, ownedCitations, publications] = await Promise.all([
    dao.listBriefsByPlan(ownerId, brandId, planId, 100),
    adopted.role === "read_only" ? [] : dao.listOwnedPageCitations(ownerId, brandId, 200),
    dao.listClusterPublications(ownerId, brandId, 200),
  ]);
  const versionsByBrief = await dao.latestBriefVersionsByBriefIds(
    brandId,
    briefs.map((item) => item.id),
  );
  const briefInputs = briefs.map((brief) => {
    const version = versionsByBrief.get(brief.id) ?? null;
    const gaps = version ? contentBriefGaps(parseFields(version)) : [];
    return {
      id: brief.id,
      planId: brief.planId,
      status: brief.status,
      title: briefDisplayTitle(brief.id, version),
      primaryPage: version?.primaryPage ?? "",
      gaps,
    };
  });
  const [clusterPlan] = buildClusterPlanViews({
    plans: [plan],
    briefs: briefInputs,
    ownedCitations,
    publications,
  });
  return { plan, clusterPlan };
}

function resolveReadOnlyReason(role: "owner" | "member" | "read_only" | null, brandStatus: string): "grant" | "archived" | null {
  if (role === null || role === "read_only") return "grant";
  return brandStatus === "archived" ? "archived" : null;
}

/** Read Brief links for a task already authorized for brand read. */
export async function listBriefsForTask(
  db: QueryConnection,
  task: { ownerId: string; brandId: string; id: string },
) {
  const rows = await new ContentDao(db).listBriefTitlesForTask(task.ownerId, task.brandId, task.id);
  return rows.map((row) => ({ id: row.id, title: briefDisplayTitle(row.id, row) }));
}

export async function listBriefs(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  limit = 20,
  now = new Date().toISOString(),
  filter?: Pick<Partial<ContentListFilter>, "q" | "briefStatus">,
) {
  const adopted = await authorizeBrandViewer(db, ownerId, brandId, now);
  if (!adopted) return denied("NOT_FOUND");
  ownerId = adopted.ownerId;
  const brands = new BrandDao(db);
  const brand = await brands.owned(ownerId, brandId);
  if (!brand) return denied("NOT_FOUND");
  const readOnlyReason = resolveReadOnlyReason(adopted.role, brand.status);
  const dao = new ContentDao(db);
  const hasBriefFilter = Boolean(filter?.q?.trim() || filter?.briefStatus);
  const [filteredResult, planBriefs, plans, ownedCitations, publications] = await Promise.all([
    dao.listFilteredBriefs(ownerId, brandId, { q: filter?.q, briefStatus: filter?.briefStatus }, limit),
    hasBriefFilter ? dao.listBriefs(ownerId, brandId, limit) : Promise.resolve(null),
    dao.listPlans(ownerId, brandId, limit),
    adopted.role === "read_only" ? [] : dao.listOwnedPageCitations(ownerId, brandId, 200),
    dao.listClusterPublications(ownerId, brandId, 200),
  ]);
  const briefs = filteredResult.briefs;
  const allBriefsForPlans = planBriefs ?? briefs;
  const versionsByBrief = await dao.latestBriefVersionsByBriefIds(
    brandId,
    [...briefs, ...allBriefsForPlans].map((brief) => brief.id),
  );
  const withVersions = briefs.map((brief) => {
    const version = versionsByBrief.get(brief.id) ?? null;
    const gaps: BriefGap[] = version ? contentBriefGaps(parseFields(version)) : [];
    return { brief, version, gaps };
  });
  const planBriefInputs = allBriefsForPlans.map((brief) => {
    const version = versionsByBrief.get(brief.id) ?? null;
    const gaps: BriefGap[] = version ? contentBriefGaps(parseFields(version)) : [];
    return {
      id: brief.id,
      planId: brief.planId,
      status: brief.status,
      title: briefDisplayTitle(brief.id, version),
      primaryPage: version?.primaryPage ?? "",
      gaps,
    };
  });
  const clusterPlans = buildClusterPlanViews({
    plans,
    briefs: planBriefInputs,
    ownedCitations,
    publications,
  });
  return {
    briefs: withVersions,
    briefTotalCount: filteredResult.totalCount,
    plans,
    clusterPlans,
    readOnly: readOnlyReason !== null,
    readOnlyReason,
  };
}

/** List latest approved, gap-free brand facts available for content brief binding. */
export async function listApprovedBriefFacts(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
) {
  const adopted = await authorizeBrandViewer(db, actorId, brandId, now);
  if (!adopted) return [] as Array<{ id: string; title: string; claim: string }>;
  const today = now.slice(0, 10);
  const scope = { ownerId: adopted.ownerId, brandId };
  const versions = await new FactDao(db, scope).latestVersions();
  return (await usableFactVersions(db, scope, versions, today))
    .map((fact) => ({ id: fact.id, title: fact.fields.title, claim: fact.fields.claim }));
}

export async function listBriefStores(db: DatabaseConnection, actorId: string, brandId: string, requestedStoreId?: string) {
  const scope = await authorizeBrandActor(db, actorId, brandId, "write");
  if (!scope) return [];
  const dao = new BrandStoreDao(db);
  const stores = await dao.storesForBrand(scope.ownerId, brandId);
  if (requestedStoreId && !stores.some((store) => store.id === requestedStoreId)) {
    const [requested] = await dao.storesByIds(scope.ownerId, [requestedStoreId]);
    if (requested?.brandId === brandId) stores.push(requested);
  }
  return stores.map(({ id, name, serviceArea }) => ({ id, name, serviceArea }));
}

export async function listContentBatches(db: QueryConnection, scope: BrandReadScope, page: number) {
  const pageSize = 5;
  const rows = await new ContentDao(db).listBatchSummaries(
    scope.ownerId, scope.brandId, pageSize + 1, (page - 1) * pageSize,
  );
  return { batches: rows.slice(0, pageSize), hasNext: rows.length > pageSize };
}

export async function readBatch(
  db: DatabaseConnection,
  ownerId: string,
  batchId: string,
) {
  const dao = new ContentDao(db);
  const identity = await dao.batchIdentity(batchId);
  if (!identity) return denied("NOT_FOUND");
  const scope = await authorizeBrandViewer(db, ownerId, identity.brandId);
  if (!scope || scope.ownerId !== identity.ownerId) return denied("NOT_FOUND");
  ownerId = scope.ownerId;
  const brand = await new BrandDao(db).owned(ownerId, identity.brandId);
  if (!brand) return denied("NOT_FOUND");
  const batch = await dao.getBatchByIdForOwner(ownerId, batchId);
  if (!batch) return denied("NOT_FOUND");
  const units = await dao.listUnits(batch.id);
  const titleRows = await dao.listBriefTitlesByIds(
    ownerId,
    batch.brandId,
    units.map((unit) => unit.briefId),
  );
  const briefTitles: Record<string, string> = {};
  for (const unit of units) {
    if (!(unit.briefId in briefTitles)) {
      briefTitles[unit.briefId] = briefDisplayTitle(unit.briefId, titleRows.get(unit.briefId) ?? null);
    }
  }
  const readOnlyReason = resolveReadOnlyReason(scope.role, brand.status);
  return { batch, units, briefTitles, readOnly: readOnlyReason !== null, readOnlyReason };
}

function buildVersionImageOptions({
  attachedContentIds,
  contentAssets,
  ledgerAssets,
  activeUses,
  storedFileNames,
}: {
  attachedContentIds: ReadonlySet<string>;
  contentAssets: readonly AssetRow[];
  ledgerAssets: readonly ImageAssetRow[];
  activeUses: readonly Awaited<ReturnType<typeof activeImageUses>>[number][];
  storedFileNames: ReadonlyMap<string, string>;
}): ContentVersionImageOption[] {
  const contentById = new Map<string, AssetRow>();
  for (const item of contentAssets) {
    if (!contentById.has(item.id)) contentById.set(item.id, item);
  }
  const ledgerById = new Map(ledgerAssets.map((item) => [item.id, item]));
  const useById = new Map(activeUses.map((item) => [item.id, item]));
  const orderedIds = [
    ...new Set([
      ...attachedContentIds,
      ...activeUses.map((item) => item.id),
      ...ledgerAssets.map((item) => item.id),
      ...contentAssets.map((item) => item.id),
    ]),
  ];

  const options: ContentVersionImageOption[] = [];
  for (const id of orderedIds) {
    const attached = attachedContentIds.has(id) || useById.has(id);
    const ledger = ledgerById.get(id);
    const use = useById.get(id);
    const content = contentById.get(id);
    const rightsStatus = ledger?.rightsStatus ?? use?.rightsStatus ?? null;
    if (!attached) {
      if (rightsStatus !== null && rightsStatus !== "active") continue;
      if (rightsStatus === null && !content) continue;
    }
    const fileName = ledger?.fileName
      ?? use?.fileName
      ?? (content?.storedObjectId ? (storedFileNames.get(content.storedObjectId) ?? null) : null);
    const contentRef = content?.contentRef ?? null;
    const invalidReason: ContentVersionImageOption["invalidReason"] = use
      ? (use.rightsStatus !== "active" ? use.rightsStatus : use.assetVersion !== use.version ? "version_changed" : null)
      : rightsStatus && rightsStatus !== "active"
        ? rightsStatus
        : null;

    options.push({
      id,
      label: fileName ?? contentRef ?? id,
      fileName,
      contentRef,
      kind: content?.kind ?? null,
      visibility: content?.visibility ?? null,
      reviewStatus: content?.reviewStatus ?? null,
      assetVersion: use?.assetVersion ?? ledger?.version ?? null,
      rightsStatus,
      attached,
      invalidReason,
    });
  }
  return options;
}

const contentVersionPathPattern = /^\/dashboard\/content\/versions\/([^/]+)$/;

export async function resolveContentVersionBrand(
  db: QueryConnection,
  actorId: string,
  requestPath: string | null,
): Promise<
  | { status: "matched"; pathname: string; brandId: string }
  | { status: "unavailable" }
  | { status: "ignored" }
> {
  if (!requestPath) return { status: "ignored" };
  const url = new URL(requestPath, "http://localhost");
  const normPath = normalizeWorkspacePath(url.pathname);
  const match = contentVersionPathPattern.exec(normPath);
  if (!match) return { status: "ignored" };
  let versionId: string;
  try {
    versionId = decodeURIComponent(match[1]);
  } catch {
    return { status: "unavailable" };
  }
  if (!versionId || versionId.length > 128) return { status: "unavailable" };
  try {
    const identity = await new ContentDao(db).contentVersionIdentity(versionId);
    if (!identity) return { status: "unavailable" };
    const scope = await authorizeBrandViewer(db, actorId, identity.brandId);
    const ownerId = scope?.ownerId ?? await delegatedOwnerId(db, actorId, identity.brandId, "content");
    if (ownerId !== identity.ownerId) return { status: "unavailable" };
    const brand = await new BrandDao(db).owned(ownerId, identity.brandId);
    if (!brand) return { status: "unavailable" };
    return { status: "matched", pathname: normPath, brandId: identity.brandId };
  } catch {
    return { status: "ignored" };
  }
}

export async function readContentVersion(
  db: DatabaseConnection,
  actorId: string,
  versionId: string,
  clock: Clock = () => new Date().toISOString(),
) {
  const dao = new ContentDao(db);
  const identity = await dao.contentVersionIdentity(versionId);
  if (!identity) return denied("NOT_FOUND");
  const scope = await authorizeBrandViewer(db, actorId, identity.brandId);
  const ownerId = scope?.ownerId ?? await delegatedOwnerId(db, actorId, identity.brandId, "content");
  if (ownerId !== identity.ownerId) return denied("NOT_FOUND");
  const version = await dao.getContentVersion(ownerId, versionId);
  if (!version || version.brandId !== identity.brandId) return denied("NOT_FOUND");
  // Frozen or foreign brands never expose approvals or package metadata.
  const brand = await new BrandDao(db).owned(ownerId, version.brandId);
  if (!brand) return denied("NOT_FOUND");
  const isReadOnlyGrant = scope?.role === "read_only";
  const isPlatformAdmin = Boolean(scope?.isPlatformAdmin);
  const restricted = isReadOnlyGrant || isPlatformAdmin;
  const readOnlyReason: "grant" | "archived" | null = restricted
    ? "grant"
    : brand.status === "archived"
      ? "archived"
      : null;
  const attachedContentIds = parseIds(version.imageAssetIdsJson);
  const loadEditableImages = !restricted && brand.status === "active";
  const now = clock();
  const today = now.slice(0, 10);
  const [
    sourceBrief,
    approvals,
    packageRows,
    assets,
    publications,
    publicationPredecessors,
    currentImageUses,
    brandAssets,
    brandImageAssets,
    brandTimeZone,
    siblingRows,
  ] = await Promise.all([
    scope ? dao.getPinnedBriefVersion(ownerId, version.brandId, version.briefId, version.id) : null,
    dao.listApprovals(ownerId, version.id),
    restricted ? [] : dao.listPackagesForVersion(ownerId, version.id),
    restricted ? [] : dao.getAssetsByIds(ownerId, version.brandId, attachedContentIds),
    dao.listPublicationsForVersion(ownerId, version.id),
    loadEditableImages && version.status === "approved"
      ? dao.listPublicationPredecessors(ownerId, version.brandId, 30)
      : [],
    activeImageUses(db, ownerId, version.brandId, [version.id]),
    loadEditableImages ? dao.listAssets(ownerId, version.brandId, 50) : [],
    loadEditableImages ? listOwnedImageAssets(db, ownerId, version.brandId) : [],
    resolveBrandTimeZone(db, ownerId, version.brandId),
    dao.listBriefVersionsForDiff(ownerId, version.brandId, version.briefId, version.id, 10),
  ]);
  const versionFactIds = parseIds(version.factVersionIdsJson);
  const packageFactIds = packageRows.flatMap((row) => parseIds(row.factVersionIdsJson));
  const allFactIds = [...new Set([...versionFactIds, ...packageFactIds])];
  const factRows = allFactIds.length
    ? await new FactDao(db, { ownerId, brandId: version.brandId }).versionsById(allFactIds)
    : [];
  const usableFactRows = factRows.length
    ? await usableFactVersions(db, { ownerId, brandId: version.brandId }, factRows, today)
    : [];
  const usableFactIds = new Set(usableFactRows.map((fact) => fact.id));
  const boundFacts = buildBoundFactDetails(versionFactIds, factRows, usableFactIds, today);
  const boundUsableFacts = usableFactRows.filter((fact) => versionFactIds.includes(fact.id));
  const unboundClaims = detectUnboundNumericClaims({
    title: version.title,
    bodyMarkdown: version.bodyMarkdown,
    usableFacts: boundUsableFacts,
    store: sourceBrief?.store ?? null,
  });
  const siblingImageUses = siblingRows.length
    ? await activeImageUses(db, ownerId, version.brandId, siblingRows.map((row) => row.id))
    : [];
  const siblingImagesByVersion = Map.groupBy(siblingImageUses, (use) => use.contentVersionId);
  const currentFingerprint = versionFingerprint(version);
  const currentAllImageIds = [...new Set([...attachedContentIds, ...currentImageUses.map((image) => image.id)])];
  const versionDiff = buildVersionDiffComparisons({
    version,
    currentFingerprint,
    currentImageIds: currentAllImageIds,
    approvals,
    siblingVersions: siblingRows.map((sibling) => ({
      id: sibling.id,
      title: sibling.title,
      bodyMarkdown: sibling.bodyMarkdown,
      targetChannel: sibling.targetChannel,
      labelingProfileVersion: sibling.labelingProfileVersion,
      labelingProfileStatus: sibling.labelingProfileStatus,
      factVersionIdsJson: sibling.factVersionIdsJson,
      fingerprint: versionFingerprint(sibling),
      status: sibling.status,
      createdAt: sibling.createdAt,
      imageAssetIds: [...new Set([
        ...parseIds(sibling.imageAssetIdsJson),
        ...(siblingImagesByVersion.get(sibling.id) ?? []).map((use) => use.id),
      ])],
    })),
    redactImageIds: restricted,
  });
  const imageUses = restricted ? [] : currentImageUses;
  const ledgerIds = new Set(brandImageAssets.map((item) => item.id));
  const missingFileObjectIds = loadEditableImages
    ? [...new Set(
      [...assets, ...brandAssets]
        .filter((item) => !ledgerIds.has(item.id) && item.storedObjectId !== null)
        .map((item) => item.storedObjectId as string),
    )]
    : [];
  const storedObjects = missingFileObjectIds.length > 0
    ? await loadBrandObjectsByIds(db, ownerId, version.brandId, missingFileObjectIds)
    : [];
  const storedFileNames = new Map(
    storedObjects.flatMap((item) => (item.fileName ? [[item.id, item.fileName] as const] : [])),
  );
  const imageOptions = loadEditableImages
    ? buildVersionImageOptions({
      attachedContentIds: new Set(attachedContentIds),
      contentAssets: [...assets, ...brandAssets],
      ledgerAssets: brandImageAssets,
      activeUses: imageUses,
      storedFileNames,
    })
    : [];
  const actors = await resolveActorLabels(db, [
    ...approvals.map((item) => item.actorId),
    version.authorId,
    version.submittedBy,
    versionDiff.primary.baselineActorId,
    ...versionDiff.alternatives.map((item) => item.baselineActorId),
  ]);
  const sanitizedApprovals = approvals.map(({ snapshotJson: _snapshot, ...rest }) => {
    void _snapshot;
    return rest;
  });
  const { previousSnapshotJson: _previousSnapshot, ...versionBase } = version;
  void _previousSnapshot;
  const packages = packageRows.map((row) => {
    const summary = summarizePackage(row);
    const pkgFacts = parseIds(row.factVersionIdsJson);
    const hasInvalidFact = pkgFacts.some((id) => !usableFactIds.has(id));
    return hasInvalidFact ? { ...summary, doNotReuse: true } : summary;
  });
  return {
    version: restricted ? { ...versionBase, imageAssetIdsJson: "[]", mediaReviewLinksJson: "[]" } : versionBase,
    briefRevision: sourceBrief?.revision ?? null,
    approvals: sanitizedApprovals,
    actors,
    packages,
    assets,
    imageUses,
    imageOptions,
    publications,
    publicationPredecessors,
    brandTimeZone,
    currentFingerprint,
    approvalCurrent: version.status === "approved"
      && approvals.some((item) => item.decision === "approved" && item.contentFingerprint === currentFingerprint),
    canPreviewExternalAction: readOnlyReason === null && (scope?.role === "owner" || scope?.role === "member"),
    readOnly: readOnlyReason !== null,
    readOnlyReason,
    boundFacts,
    unboundClaims,
    versionDiff,
  };
}

export type ContentVersionFilter = VersionStatusFilter;

export async function listContentVersions(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  limit = 20,
  filter?: ContentVersionFilter | Pick<Partial<ContentListFilter>, "q" | "versionStatus" | "channel">,
) {
  const adopted = await authorizeBrandViewer(db, ownerId, brandId);
  if (!adopted) return denied("NOT_FOUND");
  ownerId = adopted.ownerId;
  const brand = await new BrandDao(db).owned(ownerId, brandId);
  if (!brand) return denied("NOT_FOUND");
  const normalized = typeof filter === "string"
    ? { versionStatus: filter }
    : {
        q: filter?.q ?? "",
        versionStatus: filter?.versionStatus ?? "all",
        channel: filter?.channel ?? "",
      };
  return new ContentDao(db).listFilteredContentVersions(ownerId, brandId, normalized, limit);
}

async function authorizedPackage(db: DatabaseConnection, actorId: string, packageId: string) {
  const dao = new ContentDao(db);
  const identity = await dao.packageIdentity(packageId);
  if (!identity) return null;
  const ownerId = await adoptOwner(db, actorId, identity.brandId, "download");
  if (!ownerId || ownerId !== identity.ownerId) return null;
  const row = await dao.getPackage(ownerId, packageId);
  return row && await new BrandDao(db).owned(ownerId, row.brandId) ? row : null;
}

export async function readDeliveryPackage(
  db: DatabaseConnection,
  actorId: string,
  packageId: string,
  options: ObjectCommandOptions = {},
) {
  const row = await authorizedPackage(db, actorId, packageId);
  if (!row) return denied("NOT_FOUND");
  const parsed: unknown = JSON.parse(row.filesJson);
  const today = (options.now ?? new Date()).toISOString().slice(0, 10);
  const factIds = parseIds(row.factVersionIdsJson);
  const hasInvalidFact = await (async () => {
    if (factIds.length === 0) return true;
    const scope = { ownerId: row.ownerId, brandId: row.brandId };
    const facts = await new FactDao(db, scope).versionsById(factIds);
    const usable = new Set((await usableFactVersions(db, scope, facts, today)).map((fact) => fact.id));
    return factIds.some((id) => !usable.has(id));
  })();
  const summary = summarizePackage(row);
  const pkgSummary = hasInvalidFact ? { ...summary, doNotReuse: true } : summary;
  const inline = inlinePackageFiles(parsed);
  if (inline) return { package: pkgSummary, files: inline };
  const index = storedPackageIndex(parsed);
  if (!index) return denied("NOT_FOUND");
  const loaded = await readStoredPackageFiles(db, row.ownerId, row.brandId, index, options);
  if (!loaded.ok) return denied(loaded.error);
  return { package: pkgSummary, files: loaded.files };
}

/** Returns null for historical inline, review or server-streamed downloads. */
export async function signDeliveryPackageFile(db: DatabaseConnection, actorId: string, packageId: string, name: string, options: ObjectCommandOptions = {}) {
  const row = await authorizedPackage(db, actorId, packageId);
  if (!row) return denied("NOT_FOUND");
  const index = storedPackageIndex(JSON.parse(row.filesJson));
  const config = parseStorageEnvironment(options.env);
  if (row.kind !== "formal" || !index || !config.success || !config.data.browserEndpoint || config.data.browserEndpointInvalid) return null;
  const file = index.files.find((item) => item.name === name);
  if (!file) return denied("NOT_FOUND");
  const [object] = await loadBrandObjectsByIds(db, row.ownerId, row.brandId, [file.objectId]);
  if (!matchesStoredPackageFile(object, file)) return denied("NOT_FOUND");
  const signed = await presignStoredObject(db, { actorId, objectId: file.objectId, expiresInSeconds: 60 }, storageCommandOptions(options));
  if (!signed.ok) return denied(signed.code === "not-found" ? "NOT_FOUND" : "SERVICE_UNAVAILABLE");
  return { url: signed.url };
}

export async function readBriefDetail(
  db: DatabaseConnection,
  ownerId: string,
  briefId: string,
  fromVersion?: string | string[],
) {
  const source = brandIdSchema.optional().safeParse(fromVersion);
  if (!source.success) return denied("NOT_FOUND");
  const dao = new ContentDao(db);
  const identity = await dao.briefIdentity(briefId);
  if (!identity) return denied("NOT_FOUND");
  const scope = await authorizeBrandViewer(db, ownerId, identity.brandId);
  if (!scope || scope.ownerId !== identity.ownerId) return denied("NOT_FOUND");
  ownerId = scope.ownerId;
  const brand = await new BrandDao(db).owned(ownerId, identity.brandId);
  if (!brand) return denied("NOT_FOUND");
  const brief = await dao.getBrief(ownerId, identity.brandId, briefId);
  if (!brief) return denied("NOT_FOUND");
  const version = source.data
    ? await dao.getPinnedBriefVersion(ownerId, brief.brandId, brief.id, source.data)
    : await dao.latestBriefVersion(brief.id);
  if ((source.data && !version) || (version && version.brandId !== brief.brandId)) return denied("NOT_FOUND");
  const sourceTask = brief.optimizationTaskId
    ? await new OptimizationDao(db).getTask(ownerId, brief.brandId, brief.optimizationTaskId)
    : null;
  const fields = version ? parseFields(version) : null;
  const readOnlyReason = source.data ? "source" as const : resolveReadOnlyReason(scope.role, brand.status);
  return {
    brief,
    fromVersion: source.data,
    sourceTask: sourceTask ? { id: sourceTask.id, title: sourceTask.title } : null,
    version,
    gaps: fields ? contentBriefGaps(fields) : [],
    fields,
    readOnly: readOnlyReason !== null,
    readOnlyReason,
  };
}

/** Read links for a Brief already authorized by readBriefDetail. */
export async function listBriefContentVersions(
  db: QueryConnection,
  brief: { ownerId: string; brandId: string; id: string },
  page: number,
) {
  const pageSize = 20;
  const rows = await new ContentDao(db).listContentVersionsForBrief(
    brief.ownerId, brief.brandId, brief.id, pageSize + 1, (page - 1) * pageSize,
  );
  return { versions: rows.slice(0, pageSize), hasNext: rows.length > pageSize };
}

// ---------------------------------------------------------------------------
// S-M0-10: review, approval, assets, and single-channel delivery packages
// ---------------------------------------------------------------------------

function parseIds(json: string): string[] {
  const value: unknown = JSON.parse(json);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function claimsRecord(claimsJson: string): Record<string, string> {
  const parsed: unknown = JSON.parse(claimsJson);
  if (Array.isArray(parsed)) {
    const record: Record<string, string> = {};
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const text = "text" in item && typeof item.text === "string" ? item.text : "";
      const factVersionId = "factVersionId" in item && typeof item.factVersionId === "string"
        ? item.factVersionId
        : "";
      if (text.trim() && factVersionId) record[text] = factVersionId;
    }
    return record;
  }
  if (parsed && typeof parsed === "object") {
    const record: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") record[key] = value;
    }
    return record;
  }
  return {};
}

function versionFingerprint(version: ContentVersionRow) {
  return computeApprovalFingerprint({
    title: version.title,
    bodyMarkdown: version.bodyMarkdown,
    claims: claimsRecord(version.claimsJson),
    imageAssetIds: parseIds(version.imageAssetIdsJson),
    targetChannel: version.targetChannel,
    labelingProfileVersion: version.labelingProfileVersion,
    labelingProfileStatus: version.labelingProfileStatus,
    factVersionIds: parseIds(version.factVersionIdsJson),
  });
}

function summarizePackage(row: PackageRow) {
  const { filesJson, manifestJson, doNotReuse, nonPublishable, ...rest } = row;
  void filesJson; // List/summary views never expose file bytes.
  return {
    ...rest,
    doNotReuse: doNotReuse === 1,
    nonPublishable: nonPublishable === 1,
    manifest: JSON.parse(manifestJson) as Record<string, unknown>,
  };
}

function factFailure(result: { error?: string }): Failure {
  if (result.error === "factInvalid") return denied("FACT_INVALID");
  if (result.error === "conflict") return denied("OPERATION_CONFLICT");
  return denied("NOT_FOUND");
}

async function activeBrand(db: QueryConnection, ownerId: string, brandId: string) {
  const brand = await new BrandDao(db).owned(ownerId, brandId);
  return brand && brand.status === "active" ? brand : null;
}

async function ownedVersion(dao: ContentDao, ownerId: string, brandId: string, versionId: string) {
  const version = await dao.getContentVersion(ownerId, versionId);
  return version && version.brandId === brandId ? version : null;
}

async function locked<T>(
  db: DatabaseConnection,
  ownerId: string,
  work: (transaction: TransactionConnection) => Promise<T>,
): Promise<T | Failure> {
  return db.transaction(async (transaction) => {
    if (!await new BrandDao(transaction).lockOwner(ownerId)) return denied("NOT_FOUND");
    return work(transaction);
  });
}

function catchMaintenance<T>(work: Promise<T>): Promise<T | Failure> {
  return work.catch((error: unknown) => {
    if (error instanceof ContentMaintenanceAbort) return denied(error.code);
    throw error;
  });
}

export async function linkMediaReview(db: DatabaseConnection, actorId: string, input: LinkMediaReviewInput) {
  const { brandId, versionId, reviewId } = input;
  const access = await resolveContentAccess(db, actorId, brandId, "write");
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return locked(db, ownerId, async (transaction) => {
    const current = await resolveContentAccess(transaction, actorId, brandId, "write");
    if (!current.ok) return denied(current.error);
    if (current.ownerId !== ownerId || !await activeBrand(transaction, ownerId, brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const version = await ownedVersion(dao, ownerId, brandId, versionId);
    if (!version) return denied("NOT_FOUND");

    const [review] = await new MediaReviewDao(transaction).reviewsByIds(ownerId, brandId, [reviewId]);
    if (!review) return denied("NOT_FOUND");
    const scope = { ownerId, brandId };
    const [[fact], images] = await Promise.all([
      new FactDao(transaction, scope).versionsById([review.factVersionId]),
      activeImageUses(transaction, ownerId, brandId, [versionId]),
    ]);
    if (!fact) return denied("NOT_FOUND");
    const material = mediaMaterial(version, images);
    const expected = review.kind === "image" ? input.imageFingerprint : input.scriptFingerprint;
    const fingerprint = material[review.kind];
    if (fingerprint !== expected) return denied("MEDIA_REVIEW_STALE");

    const links = mediaLinks(version);
    const index = links.findIndex((link) => link.kind === review.kind && link.factId === fact.factId);
    const previous = links[index];
    if (previous?.reviewId === reviewId && previous.fingerprint === fingerprint) return { versionId, reviewId };
    if (previous && review.recordedAt <= previous.recordedAt) return denied("MEDIA_REVIEW_STALE");
    if (!previous && links.length >= maxMediaReviewLinks) return denied("INVALID_INPUT");

    const link = {
      kind: review.kind, factId: fact.factId, factVersionId: fact.id, reviewId,
      recordedAt: review.recordedAt, fingerprint,
    };
    if (previous) links[index] = link;
    else links.push(link);
    await dao.updateMediaReviewLinks(ownerId, brandId, versionId, JSON.stringify(links));
    await dao.markPackagesDoNotReuse(ownerId, versionId, null);
    return { versionId, reviewId };
  });
}

export async function submitReview(
  db: DatabaseConnection,
  actorId: string,
  input: SubmitReviewInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const now = clock();
  const adopted = await adoptOwner(db, actorId, input.brandId, "write", now);
  if (!adopted) return denied("NOT_FOUND");
  const ownerId = adopted;
  return locked(db, ownerId, async (transaction) => {
    if (await adoptOwner(transaction, actorId, input.brandId, "write", now) !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
    if (!version) return denied("NOT_FOUND");
    if (version.status === "in_review") {
      return { versionId: version.id, status: "in_review" as const, replayed: true };
    }
    if (version.status === "approved") return denied("INVALID_INPUT");
    const factVersionIds = parseIds(version.factVersionIdsJson);
    if (factVersionIds.length === 0) return denied("FACT_INVALID");
    const scope = { ownerId, brandId: input.brandId };
    const factRows = await new FactDao(transaction, scope).versionsById(factVersionIds);
    const usable = new Set((await usableFactVersions(transaction, scope, factRows, now.slice(0, 10))).map((fact) => fact.id));
    if (factVersionIds.some((id) => !usable.has(id))) return denied("FACT_INVALID");
    await dao.markContentVersionInReview(version.id, actorId, clock());
    return { versionId: version.id, status: "in_review" as const, replayed: false };
  });
}

export async function approveContent(
  db: DatabaseConnection,
  actorId: string,
  input: ApproveContentInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const now = clock();
  const access = await resolveContentApprovalAccess(db, actorId, input.brandId, now);
  if (!access.ok) return denied(access.error);
  const { scope, ownerId } = access;
  const dao = new ContentDao(db);
  const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
  if (!version) return denied("NOT_FOUND");
  if (scope.dual && !scope.matchingDuty) {
    const rejected = await rejectIfSeparated(db, {
      scope, brandId: input.brandId, versionId: version.id, kind: "content",
      authorId: effectiveContentAuthorId(version, actorId), actorId, now,
    });
    return denied(rejected.ok ? "DUTY" : rejected.error);
  }

  if (version.status === "approved") {
    const fingerprint = versionFingerprint(version);
    const approval = (await dao.listApprovals(version.ownerId, version.id))
      .find((item) => item.decision === "approved" && item.contentFingerprint === fingerprint);
    if (!approval) return denied("INVALID_INPUT");
    return { versionId: version.id, approvalId: approval.id, status: "approved" as const, replayed: true };
  }
  if (version.status !== "in_review") return denied("INVALID_INPUT");
  const separated = await rejectIfSeparated(db, {
    scope, brandId: input.brandId, versionId: version.id, kind: "content",
    authorId: effectiveContentAuthorId(version, actorId), actorId, now,
  });
  if (!separated.ok) return denied(separated.error);
  const factVersionIds = parseIds(version.factVersionIdsJson);
  if (factVersionIds.length === 0) return denied("FACT_INVALID");

  // Facts are rechecked under the owner lock so a concurrent revoke cannot slip through.
  const gate = await withEligibleFacts(
    db,
    { ownerId, brandId: input.brandId },
    { factVersionIds, contentVersionId: version.id, stage: "review" },
    async (transaction) => {
      const currentAccess = await resolveContentApprovalAccess(transaction, actorId, input.brandId, now);
      if (!currentAccess.ok) return { outcome: "denied" as const, error: currentAccess.error };
      if (currentAccess.ownerId !== ownerId) return { outcome: "denied" as const, error: "NOT_FOUND" as const };
      const txDao = new ContentDao(transaction);
      const current = await txDao.getContentVersion(ownerId, input.versionId);
      if (!current || current.brandId !== input.brandId || current.status !== "in_review") return null;
      const separatedNow = await rejectIfSeparated(transaction, {
        scope: currentAccess.scope, brandId: input.brandId, versionId: version.id, kind: "content",
        authorId: effectiveContentAuthorId(current, actorId), actorId, now,
      });
      if (!separatedNow.ok) return { outcome: "denied" as const, error: separatedNow.error };
      const fingerprint = versionFingerprint(current);
      const approvalId = randomUUID();
      const currentImageUses = await activeImageUses(transaction, ownerId, input.brandId, [current.id]);
      const snapshotJson = JSON.stringify(buildVersionSnapshot(
        {
          title: current.title,
          bodyMarkdown: current.bodyMarkdown,
          targetChannel: current.targetChannel,
          labelingProfileVersion: current.labelingProfileVersion,
          labelingProfileStatus: current.labelingProfileStatus,
          factVersionIdsJson: current.factVersionIdsJson,
          status: "approved",
        },
        [...parseIds(current.imageAssetIdsJson), ...currentImageUses.map((use) => use.id)],
        fingerprint,
        now,
        approvalId,
      ));
      await txDao.insertApproval({
        id: approvalId,
        brandId: input.brandId,
        ownerId: current.ownerId,
        contentVersionId: current.id,
        contentFingerprint: fingerprint,
        factVersionIdsJson: current.factVersionIdsJson,
        decision: "approved",
        actorId,
        createdAt: now,
        snapshotJson,
      });
      await txDao.updateContentVersionStatus(current.id, "approved", now);
      await txDao.markPackagesDoNotReuse(current.ownerId, current.id, fingerprint);
      return { outcome: "approved" as const, approvalId, fingerprint };
    },
    () => new Date(now),
  );
  if ("error" in gate) return factFailure(gate);
  if (!gate.data) return denied("INVALID_INPUT");
  if (gate.data.outcome === "denied") return denied(gate.data.error);
  return {
    versionId: version.id,
    approvalId: gate.data.approvalId,
    contentFingerprint: gate.data.fingerprint,
    status: "approved" as const,
    replayed: false,
  };
}

export async function rejectContent(
  db: DatabaseConnection,
  actorId: string,
  input: RejectContentInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const now = clock();
  const access = await resolveContentApprovalAccess(db, actorId, input.brandId, now);
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return locked(db, ownerId, async (transaction) => {
    const currentAccess = await resolveContentApprovalAccess(transaction, actorId, input.brandId, now);
    if (!currentAccess.ok) return denied(currentAccess.error);
    if (currentAccess.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
    if (!version) return denied("NOT_FOUND");
    if (version.status !== "in_review") return denied("INVALID_INPUT");
    const separated = await rejectIfSeparated(transaction, {
      scope: currentAccess.scope,
      brandId: input.brandId,
      versionId: version.id,
      kind: "content",
      authorId: effectiveContentAuthorId(version, actorId),
      actorId,
      now,
    });
    if (!separated.ok) return denied(separated.error);
    const approvalId = randomUUID();
    await dao.insertApproval({
      id: approvalId,
      brandId: input.brandId,
      ownerId,
      contentVersionId: version.id,
      contentFingerprint: versionFingerprint(version),
      factVersionIdsJson: version.factVersionIdsJson,
      decision: "rejected",
      actorId,
      createdAt: now,
    });
    await dao.updateContentVersionStatus(version.id, "rejected", now);
    return { versionId: version.id, approvalId, status: "rejected" as const };
  });
}

export async function updateVariant(
  db: DatabaseConnection,
  actorId: string,
  input: UpdateVariantInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const now = clock();
  const adopted = await adoptOwner(db, actorId, input.brandId, "write", now);
  if (!adopted) return denied("NOT_FOUND");
  const ownerId = adopted;
  return locked(db, ownerId, async (transaction) => {
    if (await adoptOwner(transaction, actorId, input.brandId, "write", now) !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
    if (!version) return denied("NOT_FOUND");

    const previousContentImageIds = parseIds(version.imageAssetIdsJson);
    const previousImageUses = await activeImageUses(transaction, ownerId, input.brandId, [version.id]);
    const previousAllImageIds = [...new Set([...previousContentImageIds, ...previousImageUses.map((use) => use.id)])];
    const previousFingerprint = versionFingerprint(version);

    let imageAssetIds = previousContentImageIds;
    let removedImageUses: string[] = [];
    let addedImageUses = 0;
    const updatedAt = clock();
    if (input.imageAssetIds) {
      const selected = [...new Set(input.imageAssetIds)];
      const [assets, ledger] = await Promise.all([
        dao.getAssetsByIds(ownerId, input.brandId, selected),
        loadImageAssetsByIds(transaction, ownerId, input.brandId, selected),
      ]);
      const current = previousImageUses;
      const contentIds = new Set(assets.map((asset) => asset.id));
      const ledgerIds = new Set(ledger.map((asset) => asset.id));
      const currentIds = new Set(current.map((asset) => asset.id));
      if (selected.some((id) => !contentIds.has(id) && !ledgerIds.has(id) && !currentIds.has(id))) {
        return denied("NOT_FOUND");
      }
      const newUses = ledger.filter((asset) => !currentIds.has(asset.id));
      if (newUses.some((asset) => asset.rightsStatus !== "active")) return denied("IMAGE_RIGHTS_INVALID");
      for (const asset of newUses) {
        await insertImageAssetUse(transaction, {
          id: randomUUID(), assetId: asset.id, brandId: input.brandId,
          contentVersionId: version.id, assetVersion: asset.version, createdAt: updatedAt,
        });
      }
      addedImageUses = newUses.length;
      removedImageUses = current.filter((asset) => !selected.includes(asset.id)).map((asset) => asset.id);
      await supersedeImageUses(transaction, input.brandId, version.id, removedImageUses, updatedAt);
      imageAssetIds = selected.filter((id) => contentIds.has(id));
    }
    const imageUsesChanged = addedImageUses > 0 || removedImageUses.length > 0;
    const next: ContentVersionRow = {
      ...version,
      title: input.title ?? version.title,
      bodyMarkdown: input.bodyMarkdown ?? version.bodyMarkdown,
      targetChannel: input.targetChannel ?? version.targetChannel,
      labelingProfileVersion: input.labelingProfileVersion ?? version.labelingProfileVersion,
      labelingProfileStatus: input.labelingProfileStatus ?? version.labelingProfileStatus,
      imageAssetIdsJson: JSON.stringify(imageAssetIds),
    };
    if (versionFingerprint(next) === previousFingerprint && !imageUsesChanged) {
      return { versionId: version.id, status: version.status, changed: false, invalidated: false };
    }

    // Preserve pre-edit state for version diff, and backfill legacy approved snapshots if missing.
    let matchedApprovalId: string | null = null;
    if (version.status === "approved") {
      const priorApprovals = await dao.listApprovals(ownerId, version.id);
      const matchedApproval = priorApprovals.find(
        (item) => item.decision === "approved" && item.contentFingerprint === previousFingerprint,
      );
      if (matchedApproval) {
        matchedApprovalId = matchedApproval.id;
        if (!matchedApproval.snapshotJson) {
          const backfilled = buildVersionSnapshot(
            version,
            previousAllImageIds,
            previousFingerprint,
            matchedApproval.createdAt,
            matchedApproval.id,
          );
          await dao.backfillApprovalSnapshot(ownerId, matchedApproval.id, JSON.stringify(backfilled));
        }
      }
    }
    const previousSnapshotJson = JSON.stringify(buildVersionSnapshot(
      version,
      previousAllImageIds,
      previousFingerprint,
      version.updatedAt,
      matchedApprovalId,
    ));

    // Any variant change voids an approval; old approvals and packages stay readable.
    const invalidated = version.status === "approved";
    const status = invalidated ? "invalidated" as const : version.status;
    await dao.updateContentVersionVariant({
      ...next,
      status,
      updatedAt,
      authorId: actorId,
      submittedBy: null,
      previousSnapshotJson,
    });
    if (next.imageAssetIdsJson !== version.imageAssetIdsJson || imageUsesChanged) {
      await dao.invalidateChannelApprovalsForVersion(ownerId, version.id, updatedAt);
    }
    await dao.markPackagesDoNotReuse(ownerId, version.id, null);
    return { versionId: version.id, status, changed: true, invalidated };
  });
}

const deliverableImageTypes = new Set(CONTENT_TYPES["authorized-media"]);

export type AssetObjectFile = {
  fileName: string;
  contentType: string;
  body: Uint8Array;
};

export type ObjectCommandOptions = {
  env?: Record<string, string | undefined>;
  storage?: ObjectStorageClient;
  now?: Date;
  connection?: QueryConnection;
};

export type RegisterAssetOptions = ObjectCommandOptions & {
  file?: AssetObjectFile;
};

function assetFingerprint(input: RegisterAssetInput, storedObjectId: string | null) {
  const material = storedObjectId
    ? [input.kind, input.source, input.rightsStatement, input.visibility, input.contentRef, storedObjectId]
    : [input.kind, input.source, input.rightsStatement, input.visibility, input.contentRef];
  return createHash("sha256").update(JSON.stringify(material), "utf8").digest("hex");
}

export async function registerAsset(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterAssetInput,
  clock: Clock = () => new Date().toISOString(),
  options: RegisterAssetOptions = {},
) {
  const now = clock();
  const adopted = await adoptOwner(db, actorId, input.brandId, "write", now);
  if (!adopted) return denied("NOT_FOUND");
  const ownerId = adopted;
  if (!await activeBrand(db, ownerId, input.brandId)) return denied("NOT_FOUND");
  const file = options.file;
  const internal = input.visibility === "internal";
  let storedObjectId: string | null = null;
  const fileName = file ? sanitizeObjectFileName(file.fileName) : undefined;
  if (file) {
    if (!input.source.trim() || !input.rightsStatement.trim() || !input.kind.trim()) return denied("INVALID_INPUT");
    if (!fileName) return denied("INVALID_INPUT");
    if (!(file.body instanceof Uint8Array) || file.body.byteLength < 1) return denied("INVALID_INPUT");
    if (file.body.byteLength > MAX_STORED_OBJECT_BYTES) return denied("ASSET_TOO_LARGE");
    if (!deliverableImageTypes.has(file.contentType)) return denied("ASSET_TYPE_REJECTED");
    const saved = await saveStoredObject(db, {
      actorId: ownerId,
      brandId: input.brandId,
      class: internal ? "internal-material" : "authorized-media",
      visibility: internal ? "internal" : "public",
      fileName,
      contentType: file.contentType,
      body: file.body,
    }, {
      ...(options.env ? { env: options.env } : {}),
      ...(options.storage ? { storage: options.storage } : {}),
      now: options.now ?? new Date(clock()),
    });
    if (!saved.ok) return denied(saved.code === "failed" ? "SERVICE_UNAVAILABLE" : "INVALID_INPUT");
    storedObjectId = saved.id;
  }
  const asset: AssetRow = {
    id: randomUUID(),
    brandId: input.brandId,
    ownerId,
    kind: input.kind,
    source: input.source,
    rightsStatement: input.rightsStatement,
    visibility: internal ? "internal" : input.visibility,
    reviewStatus: input.reviewStatus,
    contentRef: input.contentRef,
    storedObjectId,
    fingerprint: assetFingerprint(input, storedObjectId),
    createdAt: clock(),
  };
  return locked(db, ownerId, async (transaction) => {
    if (await adoptOwner(transaction, actorId, input.brandId, "write", clock()) !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    await new ContentDao(transaction).insertAsset(asset);
    if (file && fileName && !internal) {
      await insertImageAsset(transaction, {
        id: asset.id, brandId: input.brandId, ownerId, version: 1,
        fileName, byteSize: file.body.byteLength, createdAt: asset.createdAt,
      });
    }
    return { asset };
  });
}

export async function readRegisteredAsset(db: DatabaseConnection, ownerId: string, brandId: string, assetId: string) {
  const adopted = await adoptOwner(db, ownerId, brandId, "write");
  if (!adopted || !await activeBrand(db, adopted, brandId)) return null;
  const [asset] = await new ContentDao(db).getAssetsByIds(adopted, brandId, [assetId]);
  return asset ?? null;
}

function packageStoredMedia(row: StoredObjectRow | undefined): PackageStoredMedia | null {
  if (!row || !row.fileName) return null;
  return {
    id: row.id,
    class: row.class,
    visibility: row.visibility,
    status: row.status,
    contentType: row.contentType,
    byteSize: row.byteSize,
    sha256: row.sha256,
    fileName: row.fileName,
  };
}

type PreflightItem = {
  versionId: string;
  title: string;
  status: ContentVersionRow["status"];
  targetChannel: string;
  labelingProfileStatus: ContentVersionRow["labelingProfileStatus"];
  kind: PackageKind;
  blockers: PreflightBlockerCode[];
  sourceBriefId?: string;
  invalidFactVersionIds: string[];
  invalidImageAssets?: InvalidImageAsset[];
  invalidMediaReviews?: MediaDeliveryBlocker[];
  unboundClaims?: UnboundClaimFinding[];
  deliveryFingerprint?: string;
  eligible: boolean;
};

type ExportSelection = { versionIds: string[]; mode: ExportMode };

async function withPrimaryPageBlockers(dao: ContentDao, ownerId: string, brandId: string, items: PreflightItem[]) {
  const formalIds = items.filter((item) => item.kind === "formal").map((item) => item.versionId);
  const pages = await dao.getPinnedBriefPages(ownerId, brandId, formalIds);
  const pagesByVersion = new Map(pages.map((page) => [page.versionId, page]));
  return items.map((item): PreflightItem => {
    if (item.kind !== "formal") return item;
    const page = pagesByVersion.get(item.versionId);
    if (page && normalizeBriefPrimaryPage(page.primaryPage)) return item;
    return {
      ...item,
      sourceBriefId: page?.briefId,
      blockers: ["PRIMARY_PAGE_MISSING", ...item.blockers.filter((code) => code !== "PRIMARY_PAGE_MISSING")],
      eligible: false,
    };
  });
}

async function invalidImagesByVersion(db: QueryConnection, ownerId: string, brandId: string, versionIds: string[]) {
  return groupInvalidImages(await activeImageUses(db, ownerId, brandId, versionIds));
}

function groupInvalidImages(uses: Awaited<ReturnType<typeof activeImageUses>>) {
  const byVersion = new Map<string, InvalidImageAsset[]>();
  for (const asset of uses) {
    if (asset.rightsStatus === "active" && asset.assetVersion === asset.version) continue;
    const item: InvalidImageAsset = {
      id: asset.id, fileName: asset.fileName, version: asset.assetVersion,
      reason: asset.rightsStatus === "active" ? "version_changed" : asset.rightsStatus,
    };
    const existing = byVersion.get(asset.contentVersionId);
    if (existing) existing.push(item);
    else byVersion.set(asset.contentVersionId, [item]);
  }
  return byVersion;
}

function withCurrentImageBlockers(items: PreflightItem[], images: ReadonlyMap<string, InvalidImageAsset[]>) {
  return items.map((item) => {
    const invalidImageAssets = images.get(item.versionId);
    if (!invalidImageAssets) return item;
    const blockers = item.blockers.includes("IMAGE_RIGHTS_INVALID")
      ? item.blockers
      : [...item.blockers, "IMAGE_RIGHTS_INVALID" as const];
    return { ...item, blockers, invalidImageAssets, eligible: false };
  });
}

async function withCurrentMediaBlockers(
  db: QueryConnection, ownerId: string, brandId: string, items: PreflightItem[], now: string,
) {
  const formalIds = items.filter((item) => item.kind === "formal").map((item) => item.versionId);
  if (!formalIds.length) return items;
  const versions = await new ContentDao(db).getContentVersionsByIds(ownerId, brandId, formalIds);
  const blocked = await loadMediaDeliveryBlockers(db, { ownerId, brandId }, versions, now);
  return items.map((item): PreflightItem => {
    const invalidMediaReviews = blocked.get(item.versionId);
    if (!invalidMediaReviews) return item;
    return {
      ...item,
      blockers: item.blockers.includes("MEDIA_REVIEW_BLOCKED")
        ? item.blockers
        : [...item.blockers, "MEDIA_REVIEW_BLOCKED"],
      invalidMediaReviews,
      eligible: false,
    };
  });
}

function exportBlocker(item: PreflightItem): ExportBlocker {
  return {
    versionId: item.versionId,
    codes: item.blockers,
    ...(item.sourceBriefId ? { sourceBriefId: item.sourceBriefId } : {}),
    ...(item.invalidImageAssets ? { invalidImageAssets: item.invalidImageAssets } : {}),
    ...(item.invalidMediaReviews ? { invalidMediaReviews: item.invalidMediaReviews } : {}),
    ...(item.unboundClaims?.length ? { unboundClaims: item.unboundClaims } : {}),
  };
}

async function imageDeliveryFailure(db: QueryConnection, ownerId: string, brandId: string, versionId: string) {
  const invalid = (await invalidImagesByVersion(db, ownerId, brandId, [versionId])).get(versionId);
  return invalid
    ? denied("IMAGE_RIGHTS_INVALID", undefined, [{ versionId, codes: ["IMAGE_RIGHTS_INVALID"], invalidImageAssets: invalid }])
    : null;
}

async function computePreflight(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  versions: ContentVersionRow[],
  mode: ExportMode,
  now: string,
): Promise<PreflightItem[]> {
  const dao = new ContentDao(db);
  const versionIds = versions.map((version) => version.id);
  const formal = versions.filter((version) => resolveExportKind(mode, version.labelingProfileStatus) === "formal");
  const linksByVersion = new Map(formal.map((version) => [version.id, mediaLinks(version)]));
  const links = [...linksByVersion.values()].flat();
  const factIds = [...new Set([
    ...versions.flatMap((version) => parseIds(version.factVersionIdsJson)),
    ...links.map((link) => link.factVersionId),
  ])];
  const [approvals, facts, imageUses, reviews, pinnedBriefs] = await Promise.all([
    dao.listApprovalsForVersions(ownerId, versionIds),
    factIds.length ? new FactDao(db, { ownerId, brandId }).versionsById(factIds) : [],
    activeImageUses(db, ownerId, brandId, versionIds),
    loadLinkedMediaReviews(db, { ownerId, brandId }, links),
    Promise.all(versions.map(async (version) => [
      version.id,
      await dao.getPinnedBriefVersion(ownerId, brandId, version.briefId, version.id),
    ] as const)),
  ]);
  const pinnedByVersion = new Map(pinnedBriefs);
  const imagesByVersion = Map.groupBy(imageUses, (use) => use.contentVersionId);
  const today = now.slice(0, 10);
  const usableRows = await usableFactVersions(db, { ownerId, brandId }, facts, today);
  const usable = new Set(usableRows.map((fact) => fact.id));

  const items = versions.map((version) => {
    const ids = parseIds(version.factVersionIdsJson);
    const invalid = ids.length ? ids.filter((id) => !usable.has(id)) : ["unbound"];
    const boundUsableFacts = usableRows.filter((fact) => ids.includes(fact.id));
    const unboundClaims = detectUnboundNumericClaims({
      title: version.title,
      bodyMarkdown: version.bodyMarkdown,
      usableFacts: boundUsableFacts,
      store: pinnedByVersion.get(version.id)?.store ?? null,
    });
    const kind = resolveExportKind(mode, version.labelingProfileStatus);
    const currentFingerprint = versionFingerprint(version);
    const versionLinks = linksByVersion.get(version.id) ?? [];
    const images = imagesByVersion.get(version.id) ?? [];
    const invalidMediaReviews = kind === "formal" && versionLinks.length
      ? mediaDeliveryBlockers(versionLinks, reviews, usable, mediaMaterial(version, images))
      : [];
    const blockers = preflightBlockers({
      kind,
      status: version.status,
      labelingStatus: version.labelingProfileStatus,
      currentFingerprint,
      approvedFingerprints: approvals
        .filter((approval) => approval.contentVersionId === version.id)
        .map((approval) => approval.contentFingerprint),
      invalidFactVersionIds: invalid,
      unboundClaimCount: unboundClaims.length,
    });
    if (invalidMediaReviews.length) blockers.push("MEDIA_REVIEW_BLOCKED");
    const baseFingerprint = [currentFingerprint, images.map((image) => [image.id, image.assetVersion])];
    const fingerprintMaterial = kind === "formal" && versionLinks.length
      ? [...baseFingerprint, versionLinks.map((link) => link.reviewId)]
      : baseFingerprint;
    return {
      versionId: version.id,
      title: version.title,
      status: version.status,
      targetChannel: version.targetChannel,
      labelingProfileStatus: version.labelingProfileStatus,
      kind,
      blockers,
      invalidFactVersionIds: invalid,
      ...(invalidMediaReviews.length ? { invalidMediaReviews } : {}),
      ...(unboundClaims.length ? { unboundClaims } : {}),
      deliveryFingerprint: createHash("sha256")
        .update(JSON.stringify(fingerprintMaterial))
        .digest("hex"),
      eligible: blockers.length === 0,
    };
  });
  const checked = await withPrimaryPageBlockers(dao, ownerId, brandId, items);
  return withCurrentImageBlockers(checked, groupInvalidImages(imageUses));
}

function sameSelection(a: ExportSelection, b: ExportSelection) {
  return a.mode === b.mode && [...a.versionIds].sort().join() === [...b.versionIds].sort().join();
}

export async function exportPreflight(
  db: DatabaseConnection,
  actorId: string,
  input: ExportPreflightInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const checkedAt = clock();
  const adopted = await adoptOwner(db, actorId, input.brandId, "download", checkedAt);
  if (!adopted) return denied("NOT_FOUND");
  const ownerId = adopted;
  return locked(db, ownerId, async (transaction) => {
    if (await adoptOwner(transaction, actorId, input.brandId, "download", checkedAt) !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const found = await dao.getContentVersionsByIds(ownerId, input.brandId, input.versionIds);
    if (found.length !== input.versionIds.length) return denied("NOT_FOUND");
    const byId = new Map(found.map((version) => [version.id, version]));
    const versions = input.versionIds.map((id) => byId.get(id)!);

    const selection: ExportSelection = { versionIds: input.versionIds, mode: input.mode };
    const existing = await dao.getExportJobByOperation(ownerId, input.brandId, input.operationId);
    if (existing) {
      if (!sameSelection(JSON.parse(existing.selectionJson) as ExportSelection, selection)) {
        return denied("OPERATION_CONFLICT");
      }
      if (existing.status === "ready") {
        const stored = JSON.parse(existing.preflightJson) as { items: PreflightItem[]; eligibleVersionIds: string[] };
        const [images, checked] = await Promise.all([
          invalidImagesByVersion(transaction, ownerId, input.brandId, input.versionIds),
          withCurrentMediaBlockers(transaction, ownerId, input.brandId, stored.items, checkedAt),
        ]);
        const items = withCurrentImageBlockers(checked, images);
        const eligible = new Set(items.filter((item) => item.eligible).map((item) => item.versionId));
        return {
          jobId: existing.id,
          operationId: existing.operationId,
          status: existing.status,
          items,
          eligibleVersionIds: stored.eligibleVersionIds.filter((id) => eligible.has(id)),
          replayed: true,
        };
      }
    }

    const now = clock();
    const items = await computePreflight(transaction, ownerId, input.brandId, versions, input.mode, now);
    const eligibleVersionIds = items.filter((item) => item.eligible).map((item) => item.versionId);
    const preflightJson = JSON.stringify({ items, eligibleVersionIds, checkedAt: now });
    let jobId: string;
    if (existing) {
      jobId = existing.id;
      await dao.updateExportJob({
        id: existing.id,
        status: "queued",
        selectionJson: JSON.stringify(selection),
        preflightJson,
        chosenSubsetJson: "[]",
        resultPackageIdsJson: "[]",
        error: null,
        updatedAt: now,
      });
    } else {
      jobId = randomUUID();
      await dao.insertExportJob({
        id: jobId,
        brandId: input.brandId,
        ownerId,
        operationId: input.operationId,
        status: "queued",
        selectionJson: JSON.stringify(selection),
        preflightJson,
        chosenSubsetJson: "[]",
        resultPackageIdsJson: "[]",
        error: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    return {
      jobId,
      operationId: input.operationId,
      status: "queued" as const,
      items,
      eligibleVersionIds,
      replayed: false,
    };
  });
}

type AssembleResult = { ok: true; row: PackageRow } | ({ ok: false } & Failure);

function storageCommandOptions(options: ObjectCommandOptions) {
  return {
    ...(options.env ? { env: options.env } : {}),
    ...(options.storage ? { storage: options.storage } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.connection ? { connection: options.connection } : {}),
  };
}

async function storeDeliveryFile(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  name: string,
  content: string,
  options: ObjectCommandOptions,
): Promise<{ ok: true; descriptor: PackageFileDescriptor } | { ok: false; error: ContentError }> {
  const contentType = packageContentType(name);
  const body = packageUtf8(content);
  if (!contentType || body.byteLength < 1 || body.byteLength > MAX_STORED_OBJECT_BYTES) {
    return { ok: false, error: "INVALID_INPUT" };
  }
  const fileName = name as PackageFileName;
  const saved = await saveStoredObject(db, {
    actorId: ownerId,
    brandId,
    class: "delivery-package",
    visibility: "internal",
    fileName,
    contentType,
    body,
  }, storageCommandOptions(options));
  if (!saved.ok) return { ok: false, error: saved.code === "failed" ? "SERVICE_UNAVAILABLE" : "INVALID_INPUT" };
  if (saved.class !== "delivery-package"
    || saved.visibility !== "internal"
    || saved.fileName !== fileName
    || saved.contentType !== contentType
    || saved.byteSize !== body.byteLength
    || saved.sha256 !== packageSha256(body)) {
    return { ok: false, error: "SERVICE_UNAVAILABLE" };
  }
  return {
    ok: true,
    descriptor: {
      objectId: saved.id,
      name: fileName,
      contentType,
      byteSize: saved.byteSize,
      sha256: saved.sha256,
    },
  };
}

function matchesStoredPackageFile(row: StoredObjectRow | undefined, file: PackageFileDescriptor): row is StoredObjectRow & { objectKey: string } {
  return !!row && row.status === "ready" && row.class === "delivery-package" && row.visibility === "internal"
    && row.fileName === file.name && row.contentType === file.contentType
    && row.byteSize === file.byteSize && row.sha256 === file.sha256 && Boolean(row.objectKey);
}

async function readStoredPackageFiles(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  index: StoredPackageIndex,
  options: ObjectCommandOptions,
): Promise<{ ok: true; files: Record<string, string> } | { ok: false; error: ContentError }> {
  const rows = await loadBrandObjectsByIds(db, ownerId, brandId, index.files.map((file) => file.objectId));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const storage = options.storage ?? createObjectStorage(options.env ? { env: options.env } : {});
  const files: Record<string, string> = {};
  for (const file of index.files) {
    const row = byId.get(file.objectId);
    if (!matchesStoredPackageFile(row, file)) {
      return { ok: false, error: "NOT_FOUND" };
    }
    let loaded: Awaited<ReturnType<ObjectStorageClient["getObject"]>>;
    try {
      loaded = await storage.getObject({ key: row.objectKey });
    } catch {
      return { ok: false, error: "SERVICE_UNAVAILABLE" };
    }
    if (!loaded.ok) return { ok: false, error: "SERVICE_UNAVAILABLE" };
    if (loaded.sha256 !== file.sha256 || loaded.byteSize !== file.byteSize) {
      await storage.deleteObject({ key: row.objectKey });
      await db.transaction((tx) => markObjectFailed(tx, row.id, ownerId, "ready"));
      return { ok: false, error: "SERVICE_UNAVAILABLE" };
    }
    files[file.name] = new TextDecoder().decode(loaded.body);
  }
  return { ok: true, files };
}

type VariantPackageSource = {
  variantId: string;
  bodyMarkdown: string;
  targetChannel: string;
  approvalId: string;
};

async function assemblePackage(
  db: QueryConnection,
  objectDb: DatabaseConnection,
  ownerId: string,
  brandId: string,
  versionId: string,
  kind: PackageKind,
  now: string,
  options: ObjectCommandOptions,
  source?: VariantPackageSource,
): Promise<AssembleResult> {
  const dao = new ContentDao(db);
  const version = await ownedVersion(dao, ownerId, brandId, versionId);
  if (!version) return { ok: false, error: "NOT_FOUND" };
  const projected = source
    ? { ...version, bodyMarkdown: source.bodyMarkdown, targetChannel: source.targetChannel }
    : version;
  const projectedFingerprint = versionFingerprint(projected);
  const approvals = await dao.listApprovalsForVersions(ownerId, [version.id]);
  const approval = source
    ? approvals.find((item) => item.id === source.approvalId
      && matchesChannelVariantApproval(item.contentFingerprint, source.variantId, projectedFingerprint)) ?? null
    : approvals.find((item) => item.contentFingerprint === projectedFingerprint) ?? null;
  const fingerprint = approval?.contentFingerprint ?? projectedFingerprint;
  if (kind === "formal") {
    // Channel variants assemble directly and do not go through export preflight.
    if (source) {
      const [page] = await dao.getPinnedBriefPages(ownerId, brandId, [version.id]);
      if (!page || !normalizeBriefPrimaryPage(page.primaryPage)) return { ok: false, error: "PRIMARY_PAGE_MISSING" };
    }
    if ((!source && version.status !== "approved") || !approval) return { ok: false, error: "APPROVAL_REQUIRED" };
    if (version.labelingProfileStatus !== "verified") return { ok: false, error: "LABELING_UNVERIFIED" };
  }

  const factIds = parseIds(version.factVersionIdsJson);
  const factRows = factIds.length ? await new FactDao(db, { ownerId, brandId }).versionsById(factIds) : [];
  const factById = new Map(factRows.map((fact) => [fact.id, fact]));
  const facts: PackageFact[] = factIds.flatMap((id) => {
    const fact = factById.get(id);
    if (!fact) return [];
    return [{
      id: fact.id,
      factId: fact.factId,
      version: fact.version,
      claim: fact.fields.claim,
      title: fact.fields.title,
      sourceType: fact.fields.sourceType,
      sourceReference: fact.fields.sourceReference,
      sourceLocator: fact.fields.sourceLocator,
      sourceExcerpt: fact.fields.sourceExcerpt,
      sourceDate: fact.fields.sourceDate,
    }];
  });
  const assetIds = parseIds(version.imageAssetIdsJson);
  const assetRows = await dao.getAssetsByIds(ownerId, brandId, assetIds);
  const assetById = new Map(assetRows.map((asset) => [asset.id, asset]));
  const ordered = assetIds.flatMap((id) => (assetById.has(id) ? [assetById.get(id)!] : []));
  const objectIds = [...new Set(ordered.flatMap((asset) => asset.storedObjectId ? [asset.storedObjectId] : []))];
  const storedRows = await loadBrandObjectsByIds(db, ownerId, brandId, objectIds);
  const storedById = new Map(storedRows.map((row) => [row.id, row]));
  const assets = ordered.map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    source: asset.source,
    rightsStatement: asset.rightsStatement,
    visibility: asset.visibility,
    reviewStatus: asset.reviewStatus,
    contentRef: asset.contentRef,
    fingerprint: asset.fingerprint,
    linkedObject: asset.storedObjectId !== null,
    stored: packageStoredMedia(asset.storedObjectId ? storedById.get(asset.storedObjectId) : undefined),
  }));

  const built = buildPackageFiles({
    kind,
    approvalId: approval?.id ?? null,
    contentFingerprint: fingerprint,
    version: {
      id: version.id,
      title: version.title,
      bodyMarkdown: projected.bodyMarkdown,
      targetChannel: projected.targetChannel,
      labelingProfileVersion: version.labelingProfileVersion,
      labelingProfileStatus: version.labelingProfileStatus,
      factVersionIds: factIds,
    },
    facts,
    assets,
    mediaReviewIds: kind === "formal" ? mediaLinks(version).map((link) => link.reviewId) : [],
  });
  const storedOptions = { ...options, now: options.now ?? new Date(now) };
  const descriptors: PackageFileDescriptor[] = [];
  for (const file of built.manifest.files) {
    const stored = await storeDeliveryFile(objectDb, ownerId, brandId, file.name, built.files[file.name], storedOptions);
    if (!stored.ok) return stored;
    descriptors.push(stored.descriptor);
  }
  const sealed = resealPackageManifest(built, descriptors);
  if (!sealed) return { ok: false, error: "SERVICE_UNAVAILABLE" };
  const manifestFile = await storeDeliveryFile(
    objectDb, ownerId, brandId, "manifest.json", sealed.files["manifest.json"], storedOptions,
  );
  if (!manifestFile.ok) return manifestFile;
  const row: PackageRow = {
    id: randomUUID(),
    brandId,
    ownerId,
    contentVersionId: version.id,
    approvalId: approval?.id ?? null,
    targetChannel: projected.targetChannel,
    kind,
    contentFingerprint: fingerprint,
    factVersionIdsJson: JSON.stringify([...factIds].sort()),
    labelingProfileVersion: version.labelingProfileVersion,
    doNotReuse: 0,
    nonPublishable: kind === "review" ? 1 : 0,
    manifestJson: JSON.stringify(sealed.manifest),
    filesJson: JSON.stringify({ version: 1, files: [...descriptors, manifestFile.descriptor] }),
    packageFingerprint: sealed.packageFingerprint,
    createdAt: now,
  };
  await dao.insertPackage(row);
  return { ok: true, row };
}

export async function exportConfirm(
  db: DatabaseConnection,
  actorId: string,
  input: ExportConfirmInput,
  clock: Clock = () => new Date().toISOString(),
  options: ObjectCommandOptions = {},
) {
  const checkedAt = clock();
  const adopted = await adoptOwner(db, actorId, input.brandId, "download", checkedAt);
  if (!adopted) return denied("NOT_FOUND");
  const ownerId = adopted;
  return locked(db, ownerId, async (transaction) => {
    if (await adoptOwner(transaction, actorId, input.brandId, "download", checkedAt) !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const job = await dao.getExportJobByOperation(ownerId, input.brandId, input.operationId);
    if (!job) return denied("PREFLIGHT_REQUIRED");

    const chosen = input.chosenVersionIds;
    if (job.status === "ready") {
      const previous = parseIds(job.chosenSubsetJson);
      if ([...previous].sort().join() !== [...chosen].sort().join()) return denied("OPERATION_CONFLICT");
      const rows = await dao.getPackagesByIds(ownerId, input.brandId, parseIds(job.resultPackageIdsJson));
      const formalIds = new Set(rows.filter((row) => row.kind === "formal").map((row) => row.contentVersionId));
      const stored = JSON.parse(job.preflightJson) as { items: PreflightItem[] };
      const checked = await withCurrentMediaBlockers(
        transaction, ownerId, input.brandId, stored.items.filter((item) => formalIds.has(item.versionId)), checkedAt,
      );
      const blocked = checked.filter((item) => item.invalidMediaReviews);
      if (blocked.length) return denied("MEDIA_REVIEW_BLOCKED", undefined, blocked.map(exportBlocker));
      return {
        jobId: job.id,
        operationId: job.operationId,
        status: "ready" as const,
        packages: rows.map(summarizePackage),
        replayed: true,
      };
    }

    const selection = JSON.parse(job.selectionJson) as ExportSelection;
    const stored = JSON.parse(job.preflightJson) as { items: PreflightItem[]; eligibleVersionIds: string[] };
    const subset = validateExportSubset(selection.versionIds, stored.eligibleVersionIds, chosen);
    if (!subset.ok) {
      return denied("SUBSET_INVALID", undefined, subset.invalid.map((versionId) => {
        const item = stored.items.find((item) => item.versionId === versionId);
        return item && (item.invalidImageAssets || item.invalidMediaReviews || item.blockers.includes("PRIMARY_PAGE_MISSING") || item.blockers.includes("UNGROUNDED_CLAIM"))
          ? exportBlocker(item)
          : { versionId, codes: [] };
      }));
    }

    // Re-run the gates on the chosen subset: facts or approvals may have changed since preflight.
    const found = await dao.getContentVersionsByIds(ownerId, input.brandId, chosen);
    if (found.length !== chosen.length) return denied("NOT_FOUND");
    const byId = new Map(found.map((version) => [version.id, version]));
    const now = clock();
    const items = await computePreflight(
      transaction, ownerId, input.brandId, chosen.map((id) => byId.get(id)!), selection.mode, now,
    );
    const blocked = items.filter((item) => !item.eligible);
    if (blocked.length) {
      return denied(
        blocked.some((item) => item.invalidMediaReviews) ? "MEDIA_REVIEW_BLOCKED"
          : blocked.some((item) => item.invalidImageAssets) ? "IMAGE_RIGHTS_INVALID" : blocked[0].blockers[0],
        undefined,
        blocked.map(exportBlocker),
      );
    }
    const checked = new Map(stored.items.map((item) => [item.versionId, item.deliveryFingerprint]));
    if (items.some((item) => item.deliveryFingerprint !== checked.get(item.versionId))) {
      return denied("PREFLIGHT_REQUIRED");
    }

    const previous = job.status === "failed"
      ? await dao.getPackagesByIds(ownerId, input.brandId, parseIds(job.resultPackageIdsJson))
      : [];
    const created: PackageRow[] = [];
    let failure: Failure | null = null;
    for (const item of items) {
      const version = byId.get(item.versionId)!;
      const reusable = previous.find((row) => row.contentVersionId === item.versionId
        && row.kind === item.kind && row.doNotReuse === 0 && row.contentFingerprint === versionFingerprint(version));
      if (reusable) {
        created.push(reusable);
        continue;
      }
      let result: AssembleResult;
      if (item.kind === "formal") {
        const gate = await withEligibleFacts(
          db,
          { ownerId, brandId: input.brandId },
          { factVersionIds: parseIds(version.factVersionIdsJson), contentVersionId: version.id, stage: "delivery" },
          (transaction) => assemblePackage(
            transaction, db, ownerId, input.brandId, version.id, "formal", now, { ...options, connection: transaction },
          ),
          () => new Date(now),
          transaction,
        );
        result = "error" in gate
          ? { ok: false, error: factFailure(gate).error }
          : gate.data;
      } else {
        result = await assemblePackage(
          transaction, db, ownerId, input.brandId, item.versionId, "review", now, { ...options, connection: transaction },
        );
      }
      if (!result.ok) {
        failure = denied(result.error, result.gaps, result.blockers);
        break;
      }
      created.push(result.row);
    }

    await dao.updateExportJob({
      id: job.id,
      status: failure ? "failed" : "ready",
      selectionJson: job.selectionJson,
      preflightJson: job.preflightJson,
      chosenSubsetJson: JSON.stringify(chosen),
      resultPackageIdsJson: JSON.stringify(created.map((row) => row.id)),
      error: failure?.error ?? null,
      updatedAt: clock(),
    });
    if (failure) return failure;
    return {
      jobId: job.id,
      operationId: job.operationId,
      status: "ready" as const,
      packages: created.map(summarizePackage),
      replayed: false,
    };
  });
}

export async function readContentAssetBytes(
  db: DatabaseConnection,
  ownerId: string,
  input: { brandId: string; objectId: string },
  options: RegisterAssetOptions = {},
) {
  const adopted = await adoptOwner(db, ownerId, input.brandId, "download");
  if (!adopted) return denied("NOT_FOUND");
  ownerId = adopted;
  if (!await activeBrand(db, ownerId, input.brandId)) return denied("NOT_FOUND");
  const [object] = await loadBrandObjectsByIds(db, ownerId, input.brandId, [input.objectId]);
  if (!object || object.status !== "ready" || !object.objectKey || !object.fileName) return denied("NOT_FOUND");
  const asset = await new ContentDao(db).findAssetByObject(ownerId, input.brandId, object.id);
  if (!asset || asset.storedObjectId !== object.id) return denied("NOT_FOUND");
  if (object.class === "authorized-media" && asset.reviewStatus !== "approved") return denied("ASSET_UNREVIEWED");
  const [rights] = await loadImageAssetsByIds(db, ownerId, input.brandId, [asset.id]);
  if (rights && rights.rightsStatus !== "active") return denied("IMAGE_RIGHTS_INVALID");
  if (object.class === "authorized-media" && (object.visibility !== "public" || asset.visibility !== "public")) {
    return denied("NOT_FOUND");
  }
  if (object.class !== "authorized-media" && object.class !== "internal-material") return denied("NOT_FOUND");
  const storage = options.storage ?? createObjectStorage(options.env ? { env: options.env } : {});
  let loaded: Awaited<ReturnType<ObjectStorageClient["getObject"]>>;
  try {
    loaded = await storage.getObject({ key: object.objectKey });
  } catch {
    return denied("SERVICE_UNAVAILABLE");
  }
  if (!loaded.ok || loaded.sha256 !== object.sha256 || loaded.byteSize !== object.byteSize) return denied("SERVICE_UNAVAILABLE");
  return {
    id: object.id,
    contentType: object.contentType,
    byteSize: loaded.byteSize,
    sha256: loaded.sha256,
    fileName: object.fileName,
    body: loaded.body,
  };
}

export async function readExportJob(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  operationId: string,
) {
  const adopted = await adoptOwner(db, ownerId, brandId, "download");
  if (!adopted) return denied("NOT_FOUND");
  ownerId = adopted;
  if (!await new BrandDao(db).owned(ownerId, brandId)) return denied("NOT_FOUND");
  const dao = new ContentDao(db);
  const job = await dao.getExportJobByOperation(ownerId, brandId, operationId);
  if (!job) return denied("NOT_FOUND");
  const stored = JSON.parse(job.preflightJson) as { items: PreflightItem[]; eligibleVersionIds: string[] };
  const [packages, images, checked] = await Promise.all([
    dao.getPackagesByIds(ownerId, brandId, parseIds(job.resultPackageIdsJson)),
    invalidImagesByVersion(db, ownerId, brandId, stored.items.map((item) => item.versionId)),
    job.status === "ready" ? stored.items : withPrimaryPageBlockers(dao, ownerId, brandId, stored.items),
  ]);
  const items = await withCurrentMediaBlockers(
    db, ownerId, brandId, withCurrentImageBlockers(checked, images), new Date().toISOString(),
  );
  const eligible = new Set(items.filter((item) => item.eligible).map((item) => item.versionId));
  return {
    job: { id: job.id, operationId: job.operationId, status: job.status, error: job.error },
    items,
    eligibleVersionIds: stored.eligibleVersionIds.filter((id) => eligible.has(id)),
    packages: packages.map(summarizePackage),
  };
}

function parseClaims(version: ContentVersionRow): string[] {
  const parsed: unknown = JSON.parse(version.claimsJson);
  if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
    return parsed.map((item) => item.trim()).filter((claim) => claim.length > 0);
  }
  return Object.keys(claimsRecord(version.claimsJson))
    .map((claim) => claim.trim())
    .filter((claim) => claim.length > 0);
}

const preservedOnFetchFailure = new Set([
  "draft_only",
  "access_limited",
  "verified_public",
  "verified_manual",
  "mismatch",
  "removed",
]);

async function observePublicationPage(
  fixture: FixturePage | undefined,
  pageUrl: string,
  fetchPage: PublicPageFetcher,
) {
  if (fixture) return { ok: true as const, source: "fixture" as const, fixture, robots: null };
  if (!isPublicPageFetchEnabled()) return { ok: false as const, code: "public_fetch_disabled" };
  try {
    const outcome = await fetchPage(pageUrl);
    if (!outcome.ok) return { ok: false as const, code: outcome.code };
    return {
      ok: true as const,
      source: "public_fetch" as const,
      robots: outcome.robots,
      fixture: {
        accessClass: outcome.accessClass,
        httpStatus: outcome.httpStatus,
        title: outcome.title,
        bodyText: outcome.bodyText,
      },
    };
  } catch {
    return { ok: false as const, code: "fetch_error" };
  }
}

async function eligiblePublicationPredecessor(
  dao: ContentDao,
  ownerId: string,
  predecessorId: string | null,
  target: Pick<PublicationRow, "brandId" | "targetAccount" | "pageUrl">,
) {
  if (!predecessorId) return null;
  const previous = await dao.getPublication(ownerId, predecessorId);
  return previous?.effectiveAt && previous.supersededBy === null
    && previous.brandId === target.brandId && previous.targetAccount === target.targetAccount
    && normalizeUrl(previous.pageUrl) === normalizeUrl(target.pageUrl)
      ? previous
      : null;
}

async function publicationApprovalCurrent(dao: ContentDao, publication: PublicationRow, version: ContentVersionRow) {
  if (publication.channelVariantId) {
    const variant = await dao.getChannelVariant(publication.ownerId, publication.channelVariantId);
    if (!variant
      || variant.brandId !== publication.brandId
      || variant.contentVersionId !== version.id
      || variant.blocked === 1
      || variant.approvalStatus !== "approved"
      || variant.approvalId !== publication.approvalId) {
      return false;
    }
    const reviewFingerprint = channelVariantReviewFingerprint(variant, version);
    return matchesChannelVariantApproval(publication.contentFingerprint, variant.id, reviewFingerprint)
      && Boolean(await dao.getPinnedPublicationApproval(publication));
  }
  return versionFingerprint(version) === publication.contentFingerprint
    && Boolean(await dao.getPinnedPublicationApproval(publication));
}

async function applyPublicCheck(
  dao: ContentDao,
  db: TransactionConnection,
  publication: PublicationRow,
  version: ContentVersionRow,
  fixture: FixturePage | undefined,
  checkedAt: string,
  fetchPage: PublicPageFetcher,
  actorId: string,
  predecessor: PublicationRow | null,
) {
  const { id: publicationId, brandId, ownerId } = publication;
  const observed = await observePublicationPage(fixture, publication.pageUrl, fetchPage);
  const checkId = randomUUID();
  if (!observed.ok) {
    const keep = preservedOnFetchFailure.has(publication.status);
    const status = keep ? publication.status : "pending_check" as const;
    await dao.insertPublicationCheck({
      id: checkId,
      publicationId,
      brandId,
      ownerId,
      method: "public_fetch",
      resultStatus: "pending_check",
      evidenceJson: JSON.stringify({
        source: "public_fetch",
        reason: observed.code,
        matches: [],
        claimedPublishedAt: publication.claimedPublishedAt,
      }),
      actorId,
      checkedAt,
      notes: observed.code,
    });
    if (!keep) {
      await dao.updatePublicationOutcome({
        id: publicationId,
        status,
        effectiveAt: publication.effectiveAt,
        evidenceGrade: publication.evidenceGrade,
        updatedAt: checkedAt,
      });
    }
    return {
      publicationId,
      checkId,
      status,
      effectiveAt: publication.effectiveAt,
      evidenceGrade: publication.evidenceGrade,
      claimedPublishedAt: publication.claimedPublishedAt,
      matches: [],
    };
  }

  const result = evaluatePublicCheck({
    fixture: observed.fixture,
    claims: parseClaims(version),
    alreadyHasEffectiveAt: Boolean(publication.effectiveAt),
  });
  const instructionMarked = containsExecutableInstruction(observed.fixture.bodyText);
  await dao.insertPublicationCheck({
    id: checkId,
    publicationId,
    brandId,
    ownerId,
    method: "public_fetch",
    resultStatus: result.status,
    evidenceJson: JSON.stringify({
      source: observed.source,
      fixture: observed.source === "fixture" ? observed.fixture : {
        accessClass: observed.fixture.accessClass,
        httpStatus: observed.fixture.httpStatus,
        title: observed.fixture.title,
        bodyExcerpt: observed.fixture.bodyText.slice(0, 500),
      },
      robots: observed.robots,
      matches: result.matches,
      reason: result.reason,
      containsExecutableInstructions: instructionMarked,
      claimedPublishedAt: publication.claimedPublishedAt,
    }),
    actorId,
    checkedAt,
    notes: instructionMarked ? `${result.reason}; instruction_marked` : result.reason,
  });
  const effectiveAt = nextEffectiveAt(publication.effectiveAt, result.setsEffectiveAt, checkedAt);
  const evidenceGrade = result.evidenceGrade ?? publication.evidenceGrade;
  await dao.updatePublicationOutcome({
    id: publicationId,
    status: result.status,
    effectiveAt,
    evidenceGrade,
    updatedAt: checkedAt,
  });
  if (result.setsEffectiveAt && predecessor) {
    await dao.markPublicationSuperseded(publication, predecessor, checkedAt);
  }
  if (result.status === "mismatch") {
    await dao.insertPublicationAction({
      id: randomUUID(),
      publicationId,
      brandId,
      ownerId,
      kind: "repair_mismatch",
      status: "open",
      reason: "Public page facts diverge from the approved version.",
      createdAt: checkedAt,
      updatedAt: checkedAt,
    });
  }
  if (result.status === "mismatch" || result.status === "removed") {
    await openLinkedPublicationMaintenance(db, ownerId, brandId, version.id, result.status, checkedAt);
  }
  return {
    publicationId,
    checkId,
    status: result.status,
    effectiveAt,
    evidenceGrade,
    claimedPublishedAt: publication.claimedPublishedAt,
    matches: result.matches,
  };
}

export async function submitPublication(
  db: DatabaseConnection,
  actorId: string,
  input: SubmitPublicationInput & { fixturePage?: FixturePage },
  clock: Clock = () => new Date().toISOString(),
) {
  const now = clock();
  const access = await resolveContentAccess(db, actorId, input.brandId, "write", now);
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return catchMaintenance(locked(db, ownerId, async (transaction) => {
    const currentAccess = await resolveContentAccess(transaction, actorId, input.brandId, "write", now);
    if (!currentAccess.ok) return denied(currentAccess.error);
    if (currentAccess.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const existing = await dao.getPublicationByOperation(ownerId, input.brandId, input.operationId);
    const predecessorId = input.predecessorId ?? null;
    const channelVariantId = input.channelVariantId ?? null;
    if (existing) {
      if (existing.predecessorId !== predecessorId || existing.channelVariantId !== channelVariantId) {
        return denied("OPERATION_CONFLICT");
      }
      return {
        publicationId: existing.id,
        channelVariantId: existing.channelVariantId,
        approvalId: existing.approvalId,
        status: existing.status,
        effectiveAt: existing.effectiveAt,
        evidenceGrade: existing.evidenceGrade,
        claimedPublishedAt: existing.claimedPublishedAt,
        replayed: true,
      };
    }

    const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
    if (!version) return denied("NOT_FOUND");

    let approvalId: string;
    let fingerprint: string;
    if (channelVariantId) {
      const variant = await dao.getChannelVariant(ownerId, channelVariantId);
      if (!variant || variant.brandId !== input.brandId || variant.contentVersionId !== version.id) {
        return denied("NOT_FOUND");
      }
      if (input.channel && input.channel !== variant.channel) return denied("INVALID_INPUT");
      if (targetChannelSchema.safeParse(input.channelDeclaration).success && input.channelDeclaration !== variant.channel) {
        return denied("INVALID_INPUT");
      }
      if (variant.blocked === 1) return denied("VARIANT_CHANNEL_BLOCKED");
      if (version.status !== "approved") return denied("APPROVAL_REQUIRED");
      const limited = profileLimitExceeded(variant);
      if (limited) return limited;
      if (variant.approvalStatus !== "approved" || !variant.approvalId) {
        return denied("VARIANT_REAPPROVAL_REQUIRED");
      }
      const reviewFingerprint = channelVariantReviewFingerprint(variant, version);
      const variantApproval = (await dao.listApprovals(ownerId, version.id)).find((item) =>
        item.id === variant.approvalId
        && item.decision === "approved"
        && matchesChannelVariantApproval(item.contentFingerprint, variant.id, reviewFingerprint));
      if (!variantApproval) return denied("VARIANT_REAPPROVAL_REQUIRED");
      approvalId = variantApproval.id;
      fingerprint = variantApproval.contentFingerprint;
    } else {
      if (version.status !== "approved") return denied("APPROVAL_REQUIRED");
      fingerprint = versionFingerprint(version);
      const approval = (await dao.listApprovals(ownerId, version.id))
        .find((item) => item.decision === "approved" && item.contentFingerprint === fingerprint);
      if (!approval) return denied("APPROVAL_INVALID");
      approvalId = approval.id;
    }
    const predecessor = await eligiblePublicationPredecessor(dao, ownerId, predecessorId, input);
    if (predecessorId && !predecessor) {
      return denied("PUBLICATION_PREDECESSOR_CONFLICT");
    }

    const brandTimeZone = await resolveBrandTimeZone(transaction, ownerId, input.brandId);
    const claimedPublishedAt = normalizePublicationTimestamp(input.claimedPublishedAt, brandTimeZone);
    if (!claimedPublishedAt) return denied("INVALID_INPUT");

    const recordedAt = clock();
    const publicationId = randomUUID();
    const publication: PublicationRow = {
      id: publicationId,
      brandId: input.brandId,
      ownerId,
      contentVersionId: version.id,
      approvalId,
      contentFingerprint: fingerprint,
      targetAccount: input.targetAccount,
      pageUrl: input.pageUrl,
      publisherId: actorId,
      claimedPublishedAt,
      channelDeclaration: input.channelDeclaration,
      status: input.fixturePage ? "pending_check" : "submitted",
      effectiveAt: null,
      evidenceGrade: null,
      supersededBy: null,
      predecessorId,
      channelVariantId,
      operationId: input.operationId,
      createdAt: recordedAt,
      updatedAt: recordedAt,
    };
    await dao.insertPublication(publication);

    if (!input.fixturePage) {
      return {
        publicationId,
        channelVariantId,
        approvalId,
        status: "submitted" as const,
        effectiveAt: null,
        evidenceGrade: null,
        claimedPublishedAt,
        replayed: false,
      };
    }

    const checked = await applyPublicCheck(
      dao, transaction, publication, version, input.fixturePage, recordedAt, fetchPublicPage, actorId, predecessor,
    );
    return { ...checked, channelVariantId, approvalId, replayed: false };
  }));
}

export async function verifyPublication(
  db: DatabaseConnection,
  actorId: string,
  input: VerifyPublicationInput & { fixturePage?: FixturePage },
  clock: Clock = () => new Date().toISOString(),
  fetchPage: PublicPageFetcher = fetchPublicPage,
) {
  const now = clock();
  const access = await resolveContentAccess(db, actorId, input.brandId, "write", now);
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return catchMaintenance(locked(db, ownerId, async (transaction) => {
    const currentAccess = await resolveContentAccess(transaction, actorId, input.brandId, "write", now);
    if (!currentAccess.ok) return denied(currentAccess.error);
    if (currentAccess.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const publication = await dao.getPublication(ownerId, input.publicationId);
    if (!publication || publication.brandId !== input.brandId) return denied("NOT_FOUND");

    const version = await ownedVersion(dao, ownerId, input.brandId, publication.contentVersionId);
    if (!version) return denied("NOT_FOUND");
    if (version.status !== "approved") return denied("APPROVAL_REQUIRED");
    if (!await publicationApprovalCurrent(dao, publication, version)) return denied("APPROVAL_INVALID");
    const predecessorId = publication.effectiveAt ? null : publication.predecessorId;
    const predecessor = await eligiblePublicationPredecessor(dao, ownerId, predecessorId, publication);
    if (predecessorId && !predecessor) {
      return denied("PUBLICATION_PREDECESSOR_CONFLICT");
    }

    const checked = await applyPublicCheck(
      dao, transaction, publication, version, input.fixturePage, clock(), fetchPage, actorId, predecessor,
    );
    return { ...checked, replayed: false };
  }));
}

const evidenceImageTypes = new Set(CONTENT_TYPES["publication-evidence"]);

export type ManualEvidenceOptions = ObjectCommandOptions & {
  file?: AssetObjectFile;
};

export async function submitManualEvidence(
  db: DatabaseConnection,
  actorId: string,
  input: SubmitManualEvidenceInput,
  clock: Clock = () => new Date().toISOString(),
  options: ManualEvidenceOptions = {},
) {
  const now = clock();
  const access = await resolveContentApprovalAccess(db, actorId, input.brandId, now);
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return catchMaintenance(db.transaction(async (transaction) => {
    if (!await new BrandDao(transaction).lockOwner(ownerId)) return denied("NOT_FOUND");
    const currentAccess = await resolveContentApprovalAccess(transaction, actorId, input.brandId, now);
    if (!currentAccess.ok) return denied(currentAccess.error);
    if (currentAccess.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const publication = await dao.getPublication(ownerId, input.publicationId);
    if (!publication || publication.brandId !== input.brandId) return denied("NOT_FOUND");

    // Manual evidence is for restricted pages; refuse if already publicly verified.
    if (publication.status === "verified_public") return denied("PUBLICATION_CONFLICT");

    const version = await ownedVersion(dao, ownerId, input.brandId, publication.contentVersionId);
    if (!version) return denied("NOT_FOUND");
    if (version.status !== "approved") return denied("APPROVAL_REQUIRED");
    if (!await publicationApprovalCurrent(dao, publication, version)) return denied("APPROVAL_INVALID");
    const predecessorId = publication.effectiveAt ? null : publication.predecessorId;
    const predecessor = await eligiblePublicationPredecessor(dao, ownerId, predecessorId, publication);
    if (predecessorId && !predecessor) {
      return denied("PUBLICATION_PREDECESSOR_CONFLICT");
    }

    const separated = await rejectIfSeparated(transaction, {
      scope: currentAccess.scope,
      brandId: input.brandId,
      versionId: publication.id,
      kind: "content",
      authorId: publication.publisherId,
      actorId,
      now,
    });
    if (!separated.ok) return denied(separated.error);

    const file = options.file;
    const fileName = file ? sanitizeObjectFileName(file.fileName) : undefined;
    if (file) {
      if (!fileName) return denied("INVALID_INPUT");
      if (!(file.body instanceof Uint8Array) || file.body.byteLength < 1) return denied("INVALID_INPUT");
      if (file.body.byteLength > MAX_STORED_OBJECT_BYTES) return denied("EVIDENCE_TOO_LARGE");
      if (!evidenceImageTypes.has(file.contentType)) return denied("EVIDENCE_TYPE_REJECTED");
    }

    const brandTimeZone = await resolveBrandTimeZone(transaction, ownerId, input.brandId);
    const observedAt = normalizePublicationTimestamp(input.observedAt, brandTimeZone);
    if (!observedAt) return denied("INVALID_INPUT");

    const claims = parseClaims(version);
    const sanitizedClaimChecks: SavedManualClaimCheck[] = [];
    if (input.claimChecks && input.claimChecks.length > 0) {
      const canonicalClaims = new Map<string, string>();
      for (const claim of claims) canonicalClaims.set(normalizeText(claim), claim);
      const seen = new Set<string>();
      for (const item of input.claimChecks) {
        const key = normalizeText(item.claim);
        const canonical = canonicalClaims.get(key);
        if (!canonical || seen.has(key)) return denied("INVALID_INPUT");
        seen.add(key);
        sanitizedClaimChecks.push({
          claim: canonical,
          matched: item.matched,
          note: item.note?.trim() ? item.note.trim() : null,
        });
      }
    }

    const result = evaluateManualEvidence({
      evidence: {
        screenshotRef: fileName ?? input.screenshotRef,
        pageMarker: input.pageMarker,
        observedAt,
        bodyExcerpt: input.bodyExcerpt,
        reviewerNote: input.reviewerNote,
        claimChecks: sanitizedClaimChecks.map((item) => ({
          claim: item.claim,
          matched: item.matched,
          ...(item.note ? { note: item.note } : {}),
        })),
      },
      claims,
      alreadyHasEffectiveAt: Boolean(publication.effectiveAt),
    });
    if (result.reason === "incomplete_evidence") return denied("EVIDENCE_REQUIRED");

    let screenshot: {
      objectId: string;
      fileName: string;
      contentType: string;
      byteSize: number;
      sha256: string;
    } | null = null;
    if (file && fileName) {
      const saved = await saveStoredObject(db, {
        actorId: ownerId,
        brandId: input.brandId,
        class: "publication-evidence",
        visibility: "internal",
        fileName,
        contentType: file.contentType,
        body: file.body,
      }, {
        ...storageCommandOptions(options),
        connection: transaction,
      });
      const digest = createHash("sha256").update(file.body).digest("hex");
      if (!saved.ok) return denied(saved.code === "failed" ? "SERVICE_UNAVAILABLE" : "INVALID_INPUT");
      if (saved.class !== "publication-evidence"
        || saved.visibility !== "internal"
        || saved.fileName !== fileName
        || saved.contentType !== file.contentType
        || saved.byteSize !== file.body.byteLength
        || saved.sha256 !== digest) {
        await markObjectFailed(transaction, saved.id, ownerId, "ready");
        return denied("SERVICE_UNAVAILABLE");
      }
      screenshot = {
        objectId: saved.id,
        fileName: saved.fileName,
        contentType: saved.contentType,
        byteSize: saved.byteSize,
        sha256: saved.sha256,
      };
    }

    const screenshotRef = screenshot?.objectId ?? input.screenshotRef;
    const checkId = randomUUID();
    await dao.insertPublicationCheck({
      id: checkId,
      publicationId: publication.id,
      brandId: input.brandId,
      ownerId,
      method: "manual_evidence",
      resultStatus: result.status,
      evidenceJson: JSON.stringify({
        screenshotRef,
        ...(screenshot ? {
          screenshotObjectId: screenshot.objectId,
          fileName: screenshot.fileName,
          contentType: screenshot.contentType,
          byteSize: screenshot.byteSize,
          sha256: screenshot.sha256,
        } : {}),
        pageMarker: input.pageMarker,
        observedAt,
        bodyExcerpt: input.bodyExcerpt,
        reviewerNote: input.reviewerNote ?? null,
        ...(sanitizedClaimChecks.length > 0 ? { claimChecks: sanitizedClaimChecks } : {}),
        matches: result.matches,
        reason: result.reason,
        claimedPublishedAt: publication.claimedPublishedAt,
        evidenceGrade: result.evidenceGrade,
      }),
      actorId,
      checkedAt: now,
      notes: result.reason,
    });

    const effectiveAt = nextEffectiveAt(publication.effectiveAt, result.setsEffectiveAt, now);
    await dao.updatePublicationOutcome({
      id: publication.id,
      status: result.status,
      effectiveAt,
      evidenceGrade: result.evidenceGrade,
      updatedAt: now,
    });
    if (result.setsEffectiveAt && predecessor) {
      await dao.markPublicationSuperseded(publication, predecessor, now);
    }
    if (result.status === "mismatch") {
      await dao.insertPublicationAction({
        id: randomUUID(),
        publicationId: publication.id,
        brandId: input.brandId,
        ownerId,
        kind: "repair_mismatch",
        status: "open",
        reason: "Manual evidence does not match approved claims.",
        createdAt: now,
        updatedAt: now,
      });
      await openLinkedPublicationMaintenance(
        transaction, ownerId, input.brandId, publication.contentVersionId, "mismatch", now,
      );
    }
    return {
      publicationId: publication.id,
      checkId,
      status: result.status,
      effectiveAt,
      evidenceGrade: result.evidenceGrade,
      claimedPublishedAt: publication.claimedPublishedAt,
      observedAt,
      matches: result.matches,
      replayed: false,
      ...(screenshot ? { screenshot } : {}),
    };
  }));
}

export async function readPublicationEvidence(
  db: DatabaseConnection,
  actorId: string,
  publicationId: string,
  objectId: string,
  options: ObjectCommandOptions = {},
) {
  const dao = new ContentDao(db);
  const publication = await dao.getPublicationById(publicationId);
  if (!publication) return denied("NOT_FOUND");
  const access = await resolveContentAccess(db, actorId, publication.brandId, "download");
  if (!access.ok) return denied(access.error);
  const ownerId = access.ownerId;
  if (ownerId !== publication.ownerId) return denied("NOT_FOUND");
  if (!await activeBrand(db, ownerId, publication.brandId)) return denied("NOT_FOUND");
  const checks = await dao.listPublicationChecks(ownerId, publication.id);
  const linked = checks
    .map((check) => manualScreenshotSummary(check.evidenceJson))
    .find((item) => item?.objectId === objectId);
  if (!linked) return denied("NOT_FOUND");
  const [object] = await loadBrandObjectsByIds(db, ownerId, publication.brandId, [objectId]);
  if (!object || object.status !== "ready" || !object.objectKey || !object.fileName) return denied("NOT_FOUND");
  if (object.class !== "publication-evidence" || object.visibility !== "internal" || object.immutable !== 1) {
    return denied("NOT_FOUND");
  }
  if (object.fileName !== linked.fileName || object.contentType !== linked.contentType
    || object.byteSize !== linked.byteSize || object.sha256 !== linked.sha256) {
    return denied("NOT_FOUND");
  }
  const storage = options.storage ?? createObjectStorage(options.env ? { env: options.env } : {});
  let loaded: Awaited<ReturnType<ObjectStorageClient["getObject"]>>;
  try {
    loaded = await storage.getObject({ key: object.objectKey });
  } catch {
    return denied("SERVICE_UNAVAILABLE");
  }
  if (!loaded.ok) return denied("SERVICE_UNAVAILABLE");
  if (loaded.sha256 !== object.sha256 || loaded.byteSize !== object.byteSize) {
    await storage.deleteObject({ key: object.objectKey });
    await db.transaction((tx) => markObjectFailed(tx, object.id, ownerId, "ready"));
    return denied("SERVICE_UNAVAILABLE");
  }
  return {
    objectId: object.id,
    fileName: object.fileName,
    contentType: object.contentType,
    byteSize: loaded.byteSize,
    sha256: loaded.sha256,
    body: loaded.body,
    evidenceGrade: "manual",
  };
}

export async function markPublicationRemoved(
  db: DatabaseConnection,
  actorId: string,
  input: MarkPublicationRemovedInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const now = clock();
  const access = await resolveContentAccess(db, actorId, input.brandId, "write", now);
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return catchMaintenance(locked(db, ownerId, async (transaction) => {
    const currentAccess = await resolveContentAccess(transaction, actorId, input.brandId, "write", now);
    if (!currentAccess.ok) return denied(currentAccess.error);
    if (currentAccess.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const publication = await dao.getPublication(ownerId, input.publicationId);
    if (!publication || publication.brandId !== input.brandId) return denied("NOT_FOUND");
    const checkedAt = clock();
    await dao.insertPublicationCheck({
      id: randomUUID(),
      publicationId: publication.id,
      brandId: input.brandId,
      ownerId,
      method: "public_fetch",
      resultStatus: "removed",
      evidenceJson: JSON.stringify({ reason: input.reason, claimedPublishedAt: publication.claimedPublishedAt }),
      actorId,
      checkedAt,
      notes: input.reason,
    });
    await dao.updatePublicationOutcome({
      id: publication.id,
      status: "removed",
      effectiveAt: publication.effectiveAt,
      evidenceGrade: publication.evidenceGrade,
      updatedAt: checkedAt,
    });
    await dao.insertPublicationAction({
      id: randomUUID(),
      publicationId: publication.id,
      brandId: input.brandId,
      ownerId,
      kind: "confirm_removal",
      status: "open",
      reason: input.reason,
      createdAt: checkedAt,
      updatedAt: checkedAt,
    });
    await openLinkedPublicationMaintenance(
      transaction, ownerId, input.brandId, publication.contentVersionId, "removed", checkedAt,
    );
    return {
      publicationId: publication.id,
      status: "removed" as const,
      effectiveAt: publication.effectiveAt,
      replayed: false,
    };
  }));
}

export async function readPublication(
  db: DatabaseConnection,
  actorId: string,
  publicationId: string,
) {
  const dao = new ContentDao(db);
  const publication = await dao.getPublicationById(publicationId);
  if (!publication) return denied("NOT_FOUND");
  const viewerScope = await authorizeBrandViewer(db, actorId, publication.brandId);
  const resolvedOwner = viewerScope?.ownerId ?? await delegatedOwnerId(db, actorId, publication.brandId, "content");
  if (!resolvedOwner || resolvedOwner !== publication.ownerId) return denied("NOT_FOUND");
  const ownerId = publication.ownerId;
  const brand = await new BrandDao(db).owned(ownerId, publication.brandId);
  if (!brand) return denied("NOT_FOUND");
  const [checks, actions, version, approval, brandTimeZone, channelVariant] = await Promise.all([
    dao.listPublicationChecks(ownerId, publication.id),
    dao.listPublicationActions(ownerId, publication.id),
    dao.getContentVersion(ownerId, publication.contentVersionId),
    dao.getPinnedPublicationApproval(publication),
    resolveBrandTimeZone(db, ownerId, publication.brandId),
    publication.channelVariantId ? dao.getChannelVariant(ownerId, publication.channelVariantId) : null,
  ]);
  if (!version || version.brandId !== publication.brandId) return denied("NOT_FOUND");
  const readOnly = brand.status !== "active"
    || Boolean(viewerScope?.isPlatformAdmin)
    || viewerScope?.role === "read_only";
  const canDownloadScreenshot = !readOnly && viewerScope
    && (!viewerScope.delegated || viewerScope.allowedActions?.includes("download"));
  // Claim bindings are set when a version is created. The pinned approval proves
  // which fact versions were eligible then, even if the body or fact state has since changed.
  const approvedFacts = new Set(approval ? parseIds(approval.factVersionIdsJson) : []);
  const approvedClaimEntries: Array<{ claim: string; factVersionId: string | null }> = [];
  const seenClaims = new Set<string>();
  for (const [claim, factVersionId] of Object.entries(claimsRecord(version.claimsJson))) {
    const trimmed = claim.trim();
    if (!trimmed || (approval && !approvedFacts.has(factVersionId)) || seenClaims.has(trimmed)) continue;
    seenClaims.add(trimmed);
    approvedClaimEntries.push({ claim: trimmed, factVersionId });
  }
  if (approvedClaimEntries.length === 0) {
    for (const claim of parseClaims(version)) {
      if (seenClaims.has(claim)) continue;
      seenClaims.add(claim);
      approvedClaimEntries.push({ claim, factVersionId: null });
    }
  }
  const approvedClaims = approval ? new Set(Object.entries(claimsRecord(version.claimsJson))
    .filter(([, factVersionId]) => approvedFacts.has(factVersionId))
    .map(([claim]) => claim.trim())
    .filter(Boolean)) : null;
  const actors = await resolveActorLabels(db, [
    publication.publisherId,
    ...checks.map((item) => item.actorId),
  ]);
  return {
    publication,
    brandTimeZone,
    approvedClaims: approvedClaimEntries,
    checks: checks.map(({ evidenceJson, notes, ...check }) => {
      const parsedEvidence = publicationCheckEvidence(evidenceJson, check.resultStatus, approvedClaims);
      return {
        ...check,
        ...parsedEvidence,
        claimChecks: readOnly ? [] : parsedEvidence.claimChecks,
        reviewerNote: readOnly ? null : parsedEvidence.reviewerNote,
        screenshotObjectId: canDownloadScreenshot && check.method === "manual_evidence"
          ? manualScreenshotSummary(evidenceJson)?.objectId ?? null
          : null,
        notes: readOnly ? null : notes,
      };
    }),
    actions: actions.map((item) => readOnly && item.kind === "confirm_removal" ? { ...item, reason: null } : item),
    actors,
    version: { id: version.id, title: version.title, status: version.status },
    channelVariant: channelVariant && channelVariant.brandId === publication.brandId
      ? {
        id: channelVariant.id,
        channel: channelVariant.channel,
        approvalStatus: channelVariant.approvalStatus,
        approvalId: channelVariant.approvalId,
        blocked: channelVariant.blocked === 1,
      }
      : null,
    canViewCitationSummary: Boolean(viewerScope),
    readOnly,
    readOnlyReason: viewerScope?.role === "read_only" || viewerScope?.isPlatformAdmin
      ? ("grant" as const)
      : brand.status !== "active"
        ? ("archived" as const)
        : null,
  };
}

function asChannelVariant(row: ChannelVariantRow) {
  return {
    id: row.id,
    channel: row.channel,
    approved: row.approvalStatus === "approved",
    body: row.bodyMarkdown,
  };
}

function buildChannelVariantMasterDiff(masterBody: string, variantBody: string) {
  const diff = computeLineDiff(
    normalizeChannelVariantMarkdown(masterBody),
    normalizeChannelVariantMarkdown(variantBody),
  );
  return {
    changed: diff.addedCount > 0 || diff.removedCount > 0,
    addedCount: diff.addedCount,
    removedCount: diff.removedCount,
    lines: diff.lines,
  };
}

function presentChannelVariant(row: ChannelVariantRow, version: ContentVersionRow) {
  const variant = asChannelVariant(row);
  const masterApproved = version.status === "approved";
  const rejection: VariantRejectionCode | null = variantRejection({
    masterApproved,
    variant,
    masterBody: version.bodyMarkdown,
    blocked: row.blocked === 1,
  });
  return {
    id: row.id,
    brandId: row.brandId,
    contentVersionId: row.contentVersionId,
    channel: row.channel,
    bodyMarkdown: row.bodyMarkdown,
    approvalStatus: row.approvalStatus,
    approvalId: row.approvalId,
    needsOwnApproval: row.needsOwnApproval === 1,
    blocked: row.blocked === 1,
    rejection,
    fingerprint: row.fingerprint,
    reviewFingerprint: channelVariantReviewFingerprint(row, version),
    masterDiff: buildChannelVariantMasterDiff(version.bodyMarkdown, row.bodyMarkdown),
    channelProfileVersionId: row.channelProfileVersionId,
    profileVersionNumber: row.profileVersionNumber,
    profileMaxCharacters: row.profileMaxCharacters,
    profileChannelKey: row.profileChannelKey,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function channelVariantReviewFingerprint(row: ChannelVariantRow, version: ContentVersionRow) {
  return versionFingerprint({ ...version, bodyMarkdown: row.bodyMarkdown, targetChannel: row.channel });
}

function channelVariantApprovalFingerprint(variantId: string, projectedFingerprint: string) {
  return createHash("sha256").update(JSON.stringify([variantId, projectedFingerprint])).digest("hex");
}

function matchesChannelVariantApproval(fingerprint: string, variantId: string, projectedFingerprint: string) {
  // Existing variant approvals stored the projected fingerprint directly.
  return fingerprint === projectedFingerprint
    || fingerprint === channelVariantApprovalFingerprint(variantId, projectedFingerprint);
}

async function resolveChannelVariantViewer(
  db: QueryConnection,
  actorId: string,
  identity: { brandId: string; ownerId: string } | null,
) {
  if (!identity) return null;
  const viewer = await authorizeBrandViewer(db, actorId, identity.brandId);
  const ownerId = viewer?.ownerId ?? await delegatedOwnerId(db, actorId, identity.brandId, "content");
  if (ownerId !== identity.ownerId) return null;
  const brand = await new BrandDao(db).owned(ownerId, identity.brandId);
  const restricted = viewer?.isPlatformAdmin === true
    || (viewer?.role === "read_only" && !viewer.allowedActions?.includes("download"));
  return brand ? { brand, ownerId, restricted } : null;
}

function profileLimitExceeded(row: ChannelVariantRow) {
  if (row.channelProfileVersionId && row.profileVersionNumber == null) return denied("NOT_FOUND");
  if (exceedsPinnedCharacterLimit(row.bodyMarkdown, row.profileMaxCharacters)) return denied("PROFILE_LIMIT_EXCEEDED");
  return null;
}

function summarizeVariantPublication(item: PublicationRow) {
  return {
    id: item.id,
    pageUrl: item.pageUrl,
    targetAccount: item.targetAccount,
    status: item.status,
    claimedPublishedAt: item.claimedPublishedAt,
    effectiveAt: item.effectiveAt,
    evidenceGrade: item.evidenceGrade,
    approvalId: item.approvalId,
    channelDeclaration: item.channelDeclaration,
  };
}

export async function readChannelVariants(
  db: DatabaseConnection,
  actorId: string,
  versionId: string,
) {
  const dao = new ContentDao(db);
  const view = await resolveChannelVariantViewer(db, actorId, await dao.contentVersionIdentity(versionId));
  if (!view) return denied("NOT_FOUND");
  const { brand, ownerId } = view;
  const version = await ownedVersion(dao, ownerId, brand.id, versionId);
  if (!version) return denied("NOT_FOUND");
  const [rows, editOwner, exportOwner, approvalAccess, publications, brandTimeZone] = await Promise.all([
    dao.listChannelVariants(ownerId, version.id),
    adoptOwner(db, actorId, brand.id, "write"),
    adoptOwner(db, actorId, brand.id, "download"),
    resolveContentApprovalAccess(db, actorId, brand.id),
    dao.listPublicationsForVersion(ownerId, version.id),
    resolveBrandTimeZone(db, ownerId, brand.id),
  ]);
  const canEdit = editOwner === ownerId;
  const canExport = exportOwner === ownerId;
  const publicationPredecessors = canEdit && version.status === "approved"
    ? await dao.listPublicationPredecessors(ownerId, brand.id, 30)
    : [];
  const publicationsByVariant = new Map<string, ReturnType<typeof summarizeVariantPublication>[]>();
  for (const item of publications) {
    if (!item.channelVariantId) continue;
    const summary = summarizeVariantPublication(item);
    const list = publicationsByVariant.get(item.channelVariantId);
    if (list) list.push(summary);
    else publicationsByVariant.set(item.channelVariantId, [summary]);
  }
  const approvalScope = approvalAccess.ok && approvalAccess.ownerId === ownerId ? approvalAccess.scope : null;
  const variants = rows.map((row) => ({
    ...presentChannelVariant(row, version),
    canApprove: version.status === "approved" && row.blocked === 0 && approvalScope !== null && (!approvalScope.dual
      || (approvalScope.matchingDuty && (row.authorId ?? row.ownerId) !== actorId)),
    publications: publicationsByVariant.get(row.id) ?? [],
  }));
  const images = view.restricted ? null : await invalidImagesByVersion(db, ownerId, brand.id, [version.id]);
  return {
    version: {
      id: version.id,
      brandId: version.brandId,
      title: version.title,
      bodyMarkdown: version.bodyMarkdown,
      status: version.status,
      targetChannel: version.targetChannel,
    },
    brandTimeZone,
    publicationPredecessors,
    variants,
    invalidImageAssets: images?.get(version.id) ?? [],
    canEdit,
    canExport,
    readOnly: !canEdit && !canExport && !variants.some((variant) => variant.canApprove),
  };
}

export async function readChannelVariant(
  db: DatabaseConnection,
  actorId: string,
  variantId: string,
) {
  const dao = new ContentDao(db);
  const view = await resolveChannelVariantViewer(db, actorId, await dao.channelVariantIdentity(variantId));
  if (!view) return denied("NOT_FOUND");
  const { brand, ownerId } = view;
  const row = await dao.getChannelVariant(ownerId, variantId);
  if (!row || row.brandId !== brand.id) return denied("NOT_FOUND");
  const version = await ownedVersion(dao, ownerId, brand.id, row.contentVersionId);
  if (!version) return denied("NOT_FOUND");
  const [images, editOwner, publications, brandTimeZone] = await Promise.all([
    view.restricted ? null : invalidImagesByVersion(db, ownerId, brand.id, [version.id]),
    adoptOwner(db, actorId, brand.id, "write"),
    dao.listPublicationsForVersion(ownerId, version.id),
    resolveBrandTimeZone(db, ownerId, brand.id),
  ]);
  return {
    variant: {
      ...presentChannelVariant(row, version),
      publications: publications
        .filter((item) => item.channelVariantId === row.id)
        .map(summarizeVariantPublication),
    },
    brandTimeZone,
    invalidImageAssets: images?.get(version.id) ?? [],
    readOnly: editOwner !== ownerId,
  };
}

export async function saveChannelVariant(
  db: DatabaseConnection,
  actorId: string,
  input: SaveChannelVariantInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const access = await resolveContentAccess(db, actorId, input.brandId, "write", clock());
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return locked(db, ownerId, async (transaction) => {
    const now = clock();
    const current = await resolveContentAccess(transaction, actorId, input.brandId, "write", now);
    if (!current.ok) return denied(current.error);
    if (current.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
    if (!version) return denied("NOT_FOUND");
    const existing = await dao.getChannelVariantForVersion(ownerId, version.id, input.channel);
    const profiles = new ChannelProfileDao(transaction);
    let pinnedId: string | null = existing?.channelProfileVersionId ?? null;
    let pinnedNumber = existing?.profileVersionNumber ?? null;
    let pinnedMax = existing?.profileMaxCharacters ?? null;
    let pinnedKey = existing?.profileChannelKey ?? null;
    if (!existing) {
      if (!input.profileVersionId) return denied("PROFILE_VERSION_REQUIRED");
      const pin = await profiles.getVersion(ownerId, input.profileVersionId);
      if (!pin || pin.brandId !== input.brandId) return denied("NOT_FOUND");
      if (pin.channelKey !== input.channel) return denied("PROFILE_VERSION_REQUIRED");
      pinnedId = pin.id;
      pinnedNumber = pin.versionNumber;
      pinnedMax = pin.maxCharacters;
      pinnedKey = pin.channelKey;
    } else if (input.profileVersionId && input.profileVersionId !== existing.channelProfileVersionId) {
      return denied("PROFILE_PIN_LOCKED");
    }
    const normalizedBody = normalizeChannelVariantMarkdown(input.bodyMarkdown);
    const bodyChanged = !existing || normalizeChannelVariantMarkdown(existing.bodyMarkdown) !== normalizedBody;
    const bodyMarkdown = existing && !bodyChanged ? existing.bodyMarkdown : normalizedBody;
    const approvalStatus = bodyChanged || !existing ? "draft" as const : existing.approvalStatus;
    const approvalId = bodyChanged || !existing ? null : existing.approvalId;
    const needs = variantNeedsOwnApproval(version.status === "approved", {
      id: existing?.id ?? version.id,
      channel: input.channel,
      approved: approvalStatus === "approved",
      body: bodyMarkdown,
    }, version.bodyMarkdown);
    const fingerprint = channelVariantFingerprint(input.channel, bodyMarkdown);
    const needsFlag = needs ? 1 : 0;
    if (!existing) {
      const row: ChannelVariantRow = {
        id: randomUUID(),
        brandId: input.brandId,
        ownerId,
        authorId: actorId,
        contentVersionId: version.id,
        channel: input.channel,
        bodyMarkdown,
        approvalStatus,
        approvalId,
        needsOwnApproval: needsFlag,
        blocked: 0,
        fingerprint,
        channelProfileVersionId: pinnedId,
        profileVersionNumber: pinnedNumber,
        profileMaxCharacters: pinnedMax,
        profileChannelKey: pinnedKey,
        createdAt: now,
        updatedAt: now,
      };
      await dao.insertChannelVariant(row);
      return { variant: presentChannelVariant(row, version), replayed: false };
    }
    if (!bodyChanged && existing.needsOwnApproval === needsFlag && existing.fingerprint === fingerprint) {
      return { variant: presentChannelVariant(existing, version), replayed: true };
    }
    const next: ChannelVariantRow = {
      ...existing,
      bodyMarkdown,
      authorId: bodyChanged ? actorId : existing.authorId,
      approvalStatus,
      approvalId,
      needsOwnApproval: needsFlag,
      fingerprint,
      updatedAt: now,
    };
    await dao.updateChannelVariantBody(next);
    return { variant: presentChannelVariant(next, version), replayed: false };
  });
}

export async function approveChannelVariant(
  db: DatabaseConnection,
  actorId: string,
  input: ApproveChannelVariantInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const access = await resolveContentApprovalAccess(db, actorId, input.brandId, clock());
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return locked(db, ownerId, async (transaction) => {
    const now = clock();
    const current = await resolveContentApprovalAccess(transaction, actorId, input.brandId, now);
    if (!current.ok) return denied(current.error);
    if (current.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
    if (!version) return denied("NOT_FOUND");
    const variant = await dao.getChannelVariantForVersion(ownerId, version.id, input.channel);
    if (!variant) return denied("NOT_FOUND");
    const separated = await rejectIfSeparated(transaction, {
      scope: current.scope,
      brandId: input.brandId,
      versionId: variant.id,
      kind: "content",
      authorId: variant.authorId ?? variant.ownerId,
      actorId,
      now,
    });
    if (!separated.ok) return denied(separated.error);
    if (variant.blocked === 1) return denied("VARIANT_CHANNEL_BLOCKED");
    if (version.status !== "approved") return denied("APPROVAL_REQUIRED");
    const reviewFingerprint = channelVariantReviewFingerprint(variant, version);
    if (input.expectedFingerprint && input.expectedFingerprint !== reviewFingerprint) return denied("OPERATION_CONFLICT");
    const factVersionIds = parseIds(version.factVersionIdsJson);
    if (factVersionIds.length === 0) return denied("FACT_INVALID");

    const gate = await withEligibleFacts(
      db,
      { ownerId, brandId: input.brandId },
      { factVersionIds, contentVersionId: version.id, stage: "review" },
      async () => {
        if (variant.approvalStatus === "approved" && variant.approvalId) {
          const own = (await dao.listApprovals(ownerId, version.id)).find((item) =>
            item.id === variant.approvalId
            && item.decision === "approved"
            && matchesChannelVariantApproval(item.contentFingerprint, variant.id, reviewFingerprint));
          if (own) return { variant: presentChannelVariant(variant, version), approvalId: own.id, replayed: true };
        }
        const approvalId = randomUUID();
        await dao.insertApproval({
          id: approvalId,
          brandId: input.brandId,
          ownerId,
          contentVersionId: version.id,
          contentFingerprint: channelVariantApprovalFingerprint(variant.id, reviewFingerprint),
          factVersionIdsJson: version.factVersionIdsJson,
          decision: "approved",
          actorId,
          createdAt: now,
        });
        const needs = variantNeedsOwnApproval(true, { ...asChannelVariant(variant), approved: true }, version.bodyMarkdown);
        const next: ChannelVariantRow = {
          ...variant,
          approvalStatus: "approved",
          approvalId,
          needsOwnApproval: needs ? 1 : 0,
          updatedAt: now,
        };
        await dao.updateChannelVariantApproval(next);
        return { variant: presentChannelVariant(next, version), approvalId, replayed: false };
      },
      () => new Date(now),
      transaction,
    );
    return "error" in gate ? factFailure(gate) : gate.data;
  });
}

export async function blockChannelVariant(
  db: DatabaseConnection,
  actorId: string,
  input: BlockChannelVariantInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const access = await resolveContentAccess(db, actorId, input.brandId, "write", clock());
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return locked(db, ownerId, async (transaction) => {
    const now = clock();
    const current = await resolveContentAccess(transaction, actorId, input.brandId, "write", now);
    if (!current.ok) return denied(current.error);
    if (current.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
    if (!version) return denied("NOT_FOUND");
    const variant = await dao.getChannelVariantForVersion(ownerId, version.id, input.channel);
    if (!variant) return denied("NOT_FOUND");
    if (variant.blocked === 1) return { variant: presentChannelVariant(variant, version), replayed: true };
    await dao.blockChannelVariant(ownerId, variant.id, now);
    const next: ChannelVariantRow = { ...variant, blocked: 1, updatedAt: now };
    return { variant: presentChannelVariant(next, version), replayed: false };
  });
}

export async function exportChannelVariant(
  db: DatabaseConnection,
  actorId: string,
  input: ExportChannelVariantInput,
  clock: Clock = () => new Date().toISOString(),
  options: ObjectCommandOptions = {},
) {
  const access = await resolveContentAccess(db, actorId, input.brandId, "download", clock());
  if (!access.ok) return denied(access.error);
  const { ownerId } = access;
  return locked(db, ownerId, async (transaction) => {
    const now = clock();
    const current = await resolveContentAccess(transaction, actorId, input.brandId, "download", now);
    if (!current.ok) return denied(current.error);
    if (current.ownerId !== ownerId) return denied("NOT_FOUND");
    if (!await activeBrand(transaction, ownerId, input.brandId)) return denied("NOT_FOUND");
    const dao = new ContentDao(transaction);
    const version = await ownedVersion(dao, ownerId, input.brandId, input.versionId);
    if (!version) return denied("NOT_FOUND");
    const variant = await dao.getChannelVariantForVersion(ownerId, version.id, input.channel);
    if (!variant) return denied("NOT_FOUND");
    const imageFailure = await imageDeliveryFailure(transaction, ownerId, input.brandId, version.id);
    if (imageFailure) return imageFailure;
    const mediaBlockers = await loadMediaDeliveryBlockers(
      transaction, { ownerId, brandId: input.brandId }, [{ ...version, bodyMarkdown: variant.bodyMarkdown }], now,
    );
    const invalidMediaReviews = mediaBlockers.get(version.id);
    if (invalidMediaReviews) {
      return denied("MEDIA_REVIEW_BLOCKED", undefined, [{
        versionId: version.id, codes: ["MEDIA_REVIEW_BLOCKED"], invalidMediaReviews,
      }]);
    }
    const limited = profileLimitExceeded(variant);
    if (limited) return limited;
    if (variant.blocked === 1) return denied("VARIANT_CHANNEL_BLOCKED");
    const { approvalId } = variant;
    if (!approvalId || variant.approvalStatus !== "approved" || version.status !== "approved") {
      return denied("VARIANT_REAPPROVAL_REQUIRED");
    }
    const factVersionIds = parseIds(version.factVersionIdsJson);
    if (factVersionIds.length === 0) return denied("FACT_INVALID");

    const gate = await withEligibleFacts(
      db,
      { ownerId, brandId: input.brandId },
      { factVersionIds, contentVersionId: version.id, stage: "delivery" },
      () => assemblePackage(
        transaction,
        db,
        ownerId,
        input.brandId,
        version.id,
        "formal",
        now,
        { ...options, connection: transaction },
        { variantId: variant.id, bodyMarkdown: variant.bodyMarkdown, targetChannel: variant.channel, approvalId },
      ),
      () => new Date(now),
      transaction,
    );
    if ("error" in gate) return factFailure(gate);
    if (!gate.data.ok) return denied(gate.data.error, gate.data.gaps, gate.data.blockers);
    return {
      package: summarizePackage(gate.data.row),
      approvalId: gate.data.row.approvalId,
      replayed: false,
    };
  });
}
