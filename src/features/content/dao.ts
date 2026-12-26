import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import {
  approvalDecisionSchema,
  assetKindSchema,
  assetReviewStatusSchema,
  assetVisibilitySchema,
  batchStatusSchema,
  briefStatusSchema,
  briefStoreSchema,
  exportJobStatusSchema,
  labelingStatusSchema,
  packageKindSchema,
  publicationActionKindSchema,
  publicationActionStatusSchema,
  publicationCheckMethodSchema,
  publicationEvidenceGradeSchema,
  publicationStatusSchema,
  maintenancePageStatusSchema,
  maintenanceReasonSchema,
  maintenanceTaskStatusSchema,
  templateKindSchema,
  unitStatusSchema,
  versionStatusSchema,
} from "./contracts.ts";
import type { BriefStatusFilter, VersionStatusFilter } from "./filters.ts";

function likePattern(value: string): string {
  const escaped = value.trim().toLowerCase().replace(/[!%_]/g, (char) => `!${char}`);
  return `%${escaped}%`;
}

function parseSqlCount(value: unknown): number {
  const parsed = z.union([z.number(), z.string()]).parse(value ?? 0);
  const count = Number(parsed);
  return Number.isFinite(count) ? count : 0;
}

const planRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  questionCluster: z.string().min(1),
  coverageJson: z.string().min(2),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const briefRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  planId: brandIdSchema.nullable(),
  optimizationTaskId: brandIdSchema.nullable(),
  status: briefStatusSchema,
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const briefVersionRow = z.object({
  id: brandIdSchema,
  briefId: brandIdSchema,
  brandId: brandIdSchema,
  revision: z.int().positive(),
  audience: z.string(),
  targetGap: z.string(),
  applicableBoundary: z.string(),
  primaryPage: z.string(),
  conversionAction: z.string(),
  templateKind: templateKindSchema,
  titleCandidatesJson: z.string(),
  factVersionIdsJson: z.string(),
  competitorSource: z.string().nullable(),
  store: z.string().transform((value) => JSON.parse(value) as unknown).pipe(briefStoreSchema).nullable(),
  confirmedAt: z.iso.datetime({ precision: 3 }).nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
});

const briefTitleRow = briefVersionRow.pick({ titleCandidatesJson: true, targetGap: true }).extend({
  id: brandIdSchema,
});

const batchRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  status: batchStatusSchema,
  reservationId: z.string().nullable(),
  operationId: brandIdSchema,
  costLedgerJson: z.string().min(2),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const batchSummaryRow = batchRow.pick({ id: true, status: true, updatedAt: true }).extend({
  unitCount: z.coerce.number().int().nonnegative(),
  succeededCount: z.coerce.number().int().nonnegative(),
});

const unitRow = z.object({
  id: brandIdSchema,
  batchId: brandIdSchema,
  briefId: brandIdSchema,
  brandId: brandIdSchema,
  status: unitStatusSchema,
  attemptCount: z.int().min(0),
  contentVersionId: brandIdSchema.nullable(),
  lastError: z.string().nullable(),
  blockedReason: z.string().nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const versionRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  briefId: brandIdSchema,
  briefVersionId: brandIdSchema,
  batchUnitId: brandIdSchema,
  templateKind: templateKindSchema,
  title: z.string(),
  bodyMarkdown: z.string(),
  claimsJson: z.string(),
  status: versionStatusSchema,
  fingerprint: z.string(),
  targetChannel: z.string().min(1),
  labelingProfileVersion: z.string().min(1),
  labelingProfileStatus: labelingStatusSchema,
  imageAssetIdsJson: z.string().min(2),
  mediaReviewLinksJson: z.string().min(2),
  factVersionIdsJson: z.string().min(2),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
  authorId: z.string().min(1).nullable().optional(),
  submittedBy: z.string().min(1).nullable().optional(),
  previousSnapshotJson: z.string().nullable().optional(),
});

const briefContentVersionRow = versionRow.pick({ id: true, title: true, briefVersionId: true, createdAt: true }).extend({
  briefRevision: briefVersionRow.shape.revision,
});

const flag = z.union([z.literal(0), z.literal(1)]);

const approvalRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  contentVersionId: brandIdSchema,
  contentFingerprint: z.string().min(1),
  factVersionIdsJson: z.string().min(2),
  decision: approvalDecisionSchema,
  actorId: z.string().min(1),
  createdAt: z.iso.datetime({ precision: 3 }),
  snapshotJson: z.string().nullable().optional(),
});

const assetRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  kind: assetKindSchema,
  source: z.string(),
  rightsStatement: z.string(),
  visibility: assetVisibilitySchema,
  reviewStatus: assetReviewStatusSchema,
  contentRef: z.string().min(1),
  storedObjectId: z.string().min(1).nullable(),
  fingerprint: z.string().min(1),
  createdAt: z.iso.datetime({ precision: 3 }),
});

const packageRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  contentVersionId: brandIdSchema,
  approvalId: brandIdSchema.nullable(),
  targetChannel: z.string().min(1),
  kind: packageKindSchema,
  contentFingerprint: z.string().min(1),
  factVersionIdsJson: z.string().min(2),
  labelingProfileVersion: z.string().min(1),
  doNotReuse: flag,
  nonPublishable: flag,
  manifestJson: z.string().min(2),
  filesJson: z.string().min(2),
  packageFingerprint: z.string().min(1),
  createdAt: z.iso.datetime({ precision: 3 }),
});

const exportJobRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  operationId: brandIdSchema,
  status: exportJobStatusSchema,
  selectionJson: z.string().min(2),
  preflightJson: z.string().min(2),
  chosenSubsetJson: z.string().min(2),
  resultPackageIdsJson: z.string().min(2),
  error: z.string().nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const publicationRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  contentVersionId: brandIdSchema,
  approvalId: brandIdSchema,
  contentFingerprint: z.string().min(1),
  targetAccount: z.string().min(1),
  pageUrl: z.string().min(1),
  publisherId: z.string().min(1),
  claimedPublishedAt: z.iso.datetime({ precision: 3 }),
  channelDeclaration: z.string().min(1),
  status: publicationStatusSchema,
  effectiveAt: z.iso.datetime({ precision: 3 }).nullable(),
  evidenceGrade: publicationEvidenceGradeSchema.nullable(),
  supersededBy: brandIdSchema.nullable(),
  predecessorId: brandIdSchema.nullable(),
  channelVariantId: brandIdSchema.nullable(),
  operationId: brandIdSchema,
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const publicationWithTitleRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  contentVersionId: brandIdSchema,
  contentTitle: z.string(),
  targetAccount: z.string().min(1),
  pageUrl: z.string().min(1),
  status: publicationStatusSchema,
  effectiveAt: z.iso.datetime({ precision: 3 }).nullable(),
  evidenceGrade: publicationEvidenceGradeSchema.nullable(),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const publicationCheckRow = z.object({
  id: brandIdSchema,
  publicationId: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  method: publicationCheckMethodSchema,
  resultStatus: publicationStatusSchema,
  evidenceJson: z.string().min(2),
  actorId: z.string().min(1),
  checkedAt: z.iso.datetime({ precision: 3 }),
  notes: z.string().nullable(),
});

const publicationActionRow = z.object({
  id: brandIdSchema,
  publicationId: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  kind: publicationActionKindSchema,
  status: publicationActionStatusSchema,
  reason: z.string().min(1),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const channelVariantRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  authorId: z.string().min(1).nullable(),
  contentVersionId: brandIdSchema,
  channel: z.string().min(1),
  bodyMarkdown: z.string().min(1),
  approvalStatus: z.enum(["draft", "approved"]),
  approvalId: brandIdSchema.nullable(),
  needsOwnApproval: flag,
  blocked: flag,
  fingerprint: z.string().min(1),
  channelProfileVersionId: brandIdSchema.nullable(),
  profileVersionNumber: z.number().int().min(1).max(1_000_000).nullable(),
  profileMaxCharacters: z.number().int().min(1).max(1_000_000).nullable(),
  profileChannelKey: z.string().min(1).max(64).nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

export type PlanRow = z.infer<typeof planRow>;
export type BriefRow = z.infer<typeof briefRow>;
export type BriefVersionRow = z.infer<typeof briefVersionRow>;
export type BriefTitleRow = z.infer<typeof briefTitleRow>;
export type BatchRow = z.infer<typeof batchRow>;
export type UnitRow = z.infer<typeof unitRow>;
export type ContentVersionRow = z.infer<typeof versionRow>;
export type ApprovalRow = z.infer<typeof approvalRow>;
export type AssetRow = z.infer<typeof assetRow>;
export type PackageRow = z.infer<typeof packageRow>;
export type ExportJobRow = z.infer<typeof exportJobRow>;
export type PublicationRow = z.infer<typeof publicationRow>;
export type PublicationWithTitleRow = z.infer<typeof publicationWithTitleRow>;
export type PublicationCheckRow = z.infer<typeof publicationCheckRow>;
export type PublicationActionRow = z.infer<typeof publicationActionRow>;
export type ChannelVariantRow = z.infer<typeof channelVariantRow>;

const maintenanceTaskRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  factVersionId: brandIdSchema,
  status: maintenanceTaskStatusSchema,
  reason: maintenanceReasonSchema,
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const maintenancePageRow = z.object({
  id: brandIdSchema,
  taskId: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  pageId: brandIdSchema,
  draftId: brandIdSchema,
  pageUrl: z.string().min(1),
  channel: z.string().min(1).max(64),
  plannedOn: calendarDate.nullable(),
  verifiedOn: calendarDate.nullable(),
  status: maintenancePageStatusSchema,
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const affectedPublicationRow = z.object({
  pageId: brandIdSchema,
  draftId: brandIdSchema,
  pageUrl: z.string().min(1),
  channelDeclaration: z.string().min(1),
  targetChannel: z.string().min(1),
  variantChannel: z.string().min(1).nullable(),
});

const dependencyDraftRow = z.object({
  id: brandIdSchema,
  title: z.string().min(1),
  status: z.enum(["draft", "in_review", "approved", "rejected", "invalidated"]),
});

const dependencyVariantRow = z.object({
  id: brandIdSchema,
  contentVersionId: brandIdSchema,
  channel: z.string().min(1),
});

const dependencyPublicationRow = z.object({
  id: brandIdSchema,
  contentVersionId: brandIdSchema,
  pageUrl: z.string().min(1),
});

export type FactDependencyList = {
  drafts: z.infer<typeof dependencyDraftRow>[];
  variants: z.infer<typeof dependencyVariantRow>[];
  publications: z.infer<typeof dependencyPublicationRow>[];
  more: boolean;
};

export type MaintenanceTaskRow = z.infer<typeof maintenanceTaskRow>;
export type MaintenancePageRow = z.infer<typeof maintenancePageRow>;
export type AffectedPublicationRow = z.infer<typeof affectedPublicationRow>;

const calendarConfirmedBriefRow = z.object({
  id: brandIdSchema,
  primaryPage: z.string(),
  titleCandidatesJson: z.string(),
  targetGap: z.string(),
  confirmedAt: z.iso.datetime({ precision: 3 }).nullable(),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const calendarPlannedVersionRow = z.object({
  id: brandIdSchema,
  briefId: brandIdSchema,
  title: z.string(),
  status: z.enum(["in_review", "approved"]),
  targetChannel: z.string().min(1),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const calendarPublicationRow = z.object({
  id: brandIdSchema,
  contentVersionId: brandIdSchema,
  contentTitle: z.string(),
  pageUrl: z.string().min(1),
  targetAccount: z.string().min(1),
  channelDeclaration: z.string().min(1),
  targetChannel: z.string().min(1),
  variantChannel: z.string().min(1).nullable(),
  status: publicationStatusSchema,
  claimedPublishedAt: z.iso.datetime({ precision: 3 }),
  effectiveAt: z.iso.datetime({ precision: 3 }).nullable(),
  evidenceGrade: publicationEvidenceGradeSchema.nullable(),
  supersededBy: brandIdSchema.nullable(),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const calendarBlockedVariantRow = z.object({
  id: brandIdSchema,
  contentVersionId: brandIdSchema,
  contentTitle: z.string(),
  channel: z.string().min(1),
  approvalStatus: z.enum(["draft", "approved"]),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

const calendarRetestTodoRow = z.object({
  id: brandIdSchema,
  retestId: brandIdSchema,
  status: z.enum(["scheduled", "due", "done", "cancelled"]),
  dueAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
  publicationId: brandIdSchema.nullable(),
  effectiveAt: z.iso.datetime({ precision: 3 }).nullable(),
  timezone: z.string().min(1),
  track: z.enum(["model_api", "consumer_ui"]),
  pageUrl: z.string().min(1).nullable(),
  channelDeclaration: z.string().min(1).nullable(),
  contentVersionId: brandIdSchema.nullable(),
  contentTitle: z.string().nullable(),
  targetChannel: z.string().min(1).nullable(),
  variantChannel: z.string().min(1).nullable(),
});

export type CalendarConfirmedBriefRow = z.infer<typeof calendarConfirmedBriefRow>;
export type CalendarPlannedVersionRow = z.infer<typeof calendarPlannedVersionRow>;
export type CalendarPublicationRow = z.infer<typeof calendarPublicationRow>;
export type CalendarBlockedVariantRow = z.infer<typeof calendarBlockedVariantRow>;
export type CalendarRetestTodoRow = z.infer<typeof calendarRetestTodoRow>;

const planColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", question_cluster AS "questionCluster",
  coverage_json AS "coverageJson", created_at AS "createdAt", updated_at AS "updatedAt"`;

const briefColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", plan_id AS "planId",
  optimization_task_id AS "optimizationTaskId", status, created_at AS "createdAt", updated_at AS "updatedAt"`;

const briefVersionColumns = `id, brief_id AS "briefId", brand_id AS "brandId", revision,
  audience, target_gap AS "targetGap", applicable_boundary AS "applicableBoundary",
  primary_page AS "primaryPage", conversion_action AS "conversionAction",
  template_kind AS "templateKind", title_candidates_json AS "titleCandidatesJson",
  fact_version_ids_json AS "factVersionIdsJson", competitor_source AS "competitorSource",
  store_context_json AS "store", confirmed_at AS "confirmedAt", created_at AS "createdAt"`;

const batchColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", status,
  reservation_id AS "reservationId", operation_id AS "operationId",
  cost_ledger_json AS "costLedgerJson", created_at AS "createdAt", updated_at AS "updatedAt"`;

const unitColumns = `id, batch_id AS "batchId", brief_id AS "briefId", brand_id AS "brandId", status,
  attempt_count AS "attemptCount", content_version_id AS "contentVersionId",
  last_error AS "lastError", blocked_reason AS "blockedReason",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const versionColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", brief_id AS "briefId",
  brief_version_id AS "briefVersionId", batch_unit_id AS "batchUnitId",
  template_kind AS "templateKind", title, body_markdown AS "bodyMarkdown",
  claims_json AS "claimsJson", status, fingerprint, target_channel AS "targetChannel",
  labeling_profile_version AS "labelingProfileVersion", labeling_profile_status AS "labelingProfileStatus",
  image_asset_ids_json AS "imageAssetIdsJson", fact_version_ids_json AS "factVersionIdsJson",
  media_review_links_json AS "mediaReviewLinksJson",
  created_at AS "createdAt", updated_at AS "updatedAt",
  author_id AS "authorId", submitted_by AS "submittedBy",
  previous_snapshot_json AS "previousSnapshotJson"`;

function prefixColumns(columns: string, alias: string) {
  return columns
    .split(",")
    .map((part) => {
      const trimmed = part.trim();
      const asMatch = trimmed.match(/^([a-z_]+)(\s+AS\s+.+)$/i);
      if (asMatch) return `${alias}.${asMatch[1]}${asMatch[2]}`;
      return `${alias}.${trimmed}`;
    })
    .join(", ");
}

const prefixedBriefColumns = prefixColumns(briefColumns, "b");
const prefixedVersionColumns = prefixColumns(versionColumns, "v");

const publishedVersionPredicate = `EXISTS (
  SELECT 1 FROM content_publication p
  WHERE p.owner_id = v.owner_id
    AND p.brand_id = v.brand_id
    AND p.content_version_id = v.id
    AND p.status IN ('verified_public', 'verified_manual')
    AND p.effective_at IS NOT NULL
)`;

export function filteredBriefsQuery(
  ownerId: string,
  brandId: string,
  filter: { q?: string; briefStatus?: BriefStatusFilter },
  limit: number,
) {
  const q = filter.q?.trim() ?? "";
  const clauses = ["b.owner_id = ?", "b.brand_id = ?"];
  const values: QueryValue[] = [ownerId, brandId];

  if (filter.briefStatus) {
    clauses.push("b.status = ?");
    values.push(filter.briefStatus);
  }

  const joins = q
    ? `LEFT JOIN content_brief_version v ON v.id = (
         SELECT id FROM content_brief_version
         WHERE brief_id = b.id AND brand_id = b.brand_id
         ORDER BY revision DESC LIMIT 1
       )
       LEFT JOIN content_plan p
         ON p.id = b.plan_id AND p.brand_id = b.brand_id AND p.owner_id = b.owner_id`
    : "";

  if (q) {
    const pattern = likePattern(q);
    clauses.push(`(
      lower(b.id) LIKE ? ESCAPE '!'
      OR lower(COALESCE(v.title_candidates_json, '')) LIKE ? ESCAPE '!'
      OR lower(COALESCE(v.target_gap, '')) LIKE ? ESCAPE '!'
      OR lower(COALESCE(v.audience, '')) LIKE ? ESCAPE '!'
      OR lower(COALESCE(v.primary_page, '')) LIKE ? ESCAPE '!'
      OR lower(COALESCE(v.applicable_boundary, '')) LIKE ? ESCAPE '!'
      OR lower(COALESCE(v.conversion_action, '')) LIKE ? ESCAPE '!'
      OR lower(COALESCE(p.question_cluster, '')) LIKE ? ESCAPE '!'
    )`);
    values.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
  }

  const fromWhere = `FROM content_brief b ${joins} WHERE ${clauses.join(" AND ")}`;
  return {
    sql: `SELECT ${prefixedBriefColumns} ${fromWhere} ORDER BY b.updated_at DESC, b.id DESC LIMIT ?`,
    values: [...values, limit] as QueryValue[],
    countSql: `SELECT COUNT(*) AS "totalCount" ${fromWhere}`,
    countValues: values as QueryValue[],
  };
}

export function filteredContentVersionsQuery(
  ownerId: string,
  brandId: string,
  filter: { q?: string; versionStatus?: VersionStatusFilter; channel?: string },
  limit: number,
) {
  const q = filter.q?.trim() ?? "";
  const clauses = ["v.owner_id = ?", "v.brand_id = ?"];
  const values: QueryValue[] = [ownerId, brandId];

  if (filter.versionStatus === "pending_review") {
    clauses.push("v.status = ?");
    values.push("in_review");
  } else if (filter.versionStatus === "deliverable") {
    clauses.push("v.status = ?");
    values.push("approved");
  } else if (filter.versionStatus === "published") {
    clauses.push(publishedVersionPredicate);
  }

  if (filter.channel?.trim()) {
    clauses.push("v.target_channel = ?");
    values.push(filter.channel.trim());
  }

  const joins = q
    ? `LEFT JOIN content_brief_version bv
         ON bv.id = v.brief_version_id AND bv.brand_id = v.brand_id`
    : "";

  if (q) {
    const pattern = likePattern(q);
    clauses.push(`(
      lower(v.id) LIKE ? ESCAPE '!'
      OR lower(v.title) LIKE ? ESCAPE '!'
      OR lower(v.body_markdown) LIKE ? ESCAPE '!'
      OR lower(v.target_channel) LIKE ? ESCAPE '!'
      OR lower(v.template_kind) LIKE ? ESCAPE '!'
      OR lower(COALESCE(bv.primary_page, '')) LIKE ? ESCAPE '!'
      OR lower(COALESCE(bv.target_gap, '')) LIKE ? ESCAPE '!'
    )`);
    values.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
  }

  const fromWhere = `FROM content_version v ${joins} WHERE ${clauses.join(" AND ")}`;
  return {
    sql: `SELECT ${prefixedVersionColumns}, CASE WHEN ${publishedVersionPredicate} THEN 1 ELSE 0 END AS "isPublished" ${fromWhere} ORDER BY v.created_at DESC, v.id DESC LIMIT ?`,
    values: [...values, limit] as QueryValue[],
    countSql: `SELECT COUNT(*) AS "totalCount" ${fromWhere}`,
    countValues: values as QueryValue[],
  };
}

const approvalColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", content_version_id AS "contentVersionId",
  content_fingerprint AS "contentFingerprint", fact_version_ids_json AS "factVersionIdsJson",
  decision, actor_id AS "actorId", created_at AS "createdAt",
  snapshot_json AS "snapshotJson"`;

const assetColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", kind, source,
  rights_statement AS "rightsStatement", visibility, review_status AS "reviewStatus",
  content_ref AS "contentRef", stored_object_id AS "storedObjectId", fingerprint, created_at AS "createdAt"`;

const packageColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", content_version_id AS "contentVersionId",
  approval_id AS "approvalId", target_channel AS "targetChannel", kind,
  content_fingerprint AS "contentFingerprint", fact_version_ids_json AS "factVersionIdsJson",
  labeling_profile_version AS "labelingProfileVersion", do_not_reuse AS "doNotReuse",
  non_publishable AS "nonPublishable", manifest_json AS "manifestJson", files_json AS "filesJson",
  package_fingerprint AS "packageFingerprint", created_at AS "createdAt"`;

// List views omit the (potentially large) file bytes.
const packageSummaryColumns = packageColumns.replace('files_json AS "filesJson"', `'{}' AS "filesJson"`);

const exportJobColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", operation_id AS "operationId", status,
  selection_json AS "selectionJson", preflight_json AS "preflightJson",
  chosen_subset_json AS "chosenSubsetJson", result_package_ids_json AS "resultPackageIdsJson",
  error, created_at AS "createdAt", updated_at AS "updatedAt"`;

const publicationColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", content_version_id AS "contentVersionId",
  approval_id AS "approvalId", content_fingerprint AS "contentFingerprint",
  target_account AS "targetAccount", page_url AS "pageUrl", publisher_id AS "publisherId",
  claimed_published_at AS "claimedPublishedAt", channel_declaration AS "channelDeclaration",
  status, effective_at AS "effectiveAt", evidence_grade AS "evidenceGrade",
  superseded_by AS "supersededBy", predecessor_id AS "predecessorId",
  channel_variant_id AS "channelVariantId", operation_id AS "operationId",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const publicationCheckColumns = `id, publication_id AS "publicationId", brand_id AS "brandId", owner_id AS "ownerId",
  method, result_status AS "resultStatus", evidence_json AS "evidenceJson",
  actor_id AS "actorId", checked_at AS "checkedAt", notes`;

const publicationActionColumns = `id, publication_id AS "publicationId", brand_id AS "brandId", owner_id AS "ownerId",
  kind, status, reason, created_at AS "createdAt", updated_at AS "updatedAt"`;

const channelVariantColumns = `v.id, v.brand_id AS "brandId", v.owner_id AS "ownerId",
  v.author_id AS "authorId",
  v.content_version_id AS "contentVersionId", v.channel, v.body_markdown AS "bodyMarkdown",
  v.approval_status AS "approvalStatus", v.approval_id AS "approvalId",
  v.needs_own_approval AS "needsOwnApproval", v.blocked, v.fingerprint,
  v.channel_profile_version_id AS "channelProfileVersionId",
  p.version_number AS "profileVersionNumber", p.max_characters AS "profileMaxCharacters",
  p.channel_key AS "profileChannelKey",
  v.created_at AS "createdAt", v.updated_at AS "updatedAt"`;

const channelVariantFrom = `content_channel_variant v
  LEFT JOIN channel_profile_version p
    ON p.id = v.channel_profile_version_id AND p.owner_id = v.owner_id AND p.brand_id = v.brand_id`;

const ownedPageCitationRow = z.object({
  id: brandIdSchema,
  observationId: brandIdSchema,
  rawUrl: z.string().min(1),
  normalizedUrl: z.string().min(1),
  ownership: z.enum(["owned_domain", "owned_account"]),
  citationOrigin: z.string().min(1),
});

const clusterPublicationRow = z.object({
  id: brandIdSchema,
  contentVersionId: brandIdSchema,
  briefId: brandIdSchema.nullable(),
  planId: brandIdSchema.nullable(),
  pageUrl: z.string().min(1),
  targetAccount: z.string().min(1),
  status: publicationStatusSchema,
  effectiveAt: z.iso.datetime({ precision: 3 }).nullable(),
  evidenceGrade: publicationEvidenceGradeSchema.nullable(),
  supersededBy: brandIdSchema.nullable(),
  updatedAt: z.iso.datetime({ precision: 3 }),
});

export type OwnedPageCitationRow = z.infer<typeof ownedPageCitationRow>;
export type ClusterPublicationRow = z.infer<typeof clusterPublicationRow>;

export function ownedPageCitationsQuery(ownerId: string, brandId: string, limit: number) {
  return {
    sql: `SELECT c.id, c.observation_id AS "observationId", c.raw_url AS "rawUrl",
            c.normalized_url AS "normalizedUrl", c.ownership, c.citation_origin AS "citationOrigin"
          FROM answer_citation c
          JOIN answer_observation o ON o.id = c.observation_id AND o.brand_id = c.brand_id
          WHERE o.owner_id = ? AND o.brand_id = ?
            AND o.evidence_state <> 'draft_evidence'
            AND c.ownership IN ('owned_domain', 'owned_account')
          ORDER BY c.created_at DESC, c.id DESC
          LIMIT ?`,
    values: [ownerId, brandId, limit] as QueryValue[],
  };
}

export function clusterPublicationsQuery(ownerId: string, brandId: string, limit: number) {
  return {
    sql: `SELECT p.id, p.content_version_id AS "contentVersionId", v.brief_id AS "briefId", b.plan_id AS "planId",
            p.page_url AS "pageUrl", p.target_account AS "targetAccount", p.status,
            p.effective_at AS "effectiveAt", p.evidence_grade AS "evidenceGrade",
            p.superseded_by AS "supersededBy", p.updated_at AS "updatedAt"
          FROM content_publication p
          JOIN content_version v ON v.id = p.content_version_id AND v.owner_id = p.owner_id AND v.brand_id = p.brand_id
          JOIN content_brief b ON b.id = v.brief_id AND b.owner_id = p.owner_id AND b.brand_id = p.brand_id
          WHERE p.owner_id = ? AND p.brand_id = ?
          ORDER BY p.updated_at DESC, p.id DESC
          LIMIT ?`,
    values: [ownerId, brandId, limit] as QueryValue[],
  };
}

export function latestBriefVersionsBatchQuery(brandId: string, briefIds: readonly string[]) {
  return {
    sql: `SELECT ${briefVersionColumns.split("\n").map((line) => line.replace(/\b(id|brief_id|brand_id|revision|audience|target_gap|applicable_boundary|primary_page|conversion_action|template_kind|title_candidates_json|fact_version_ids_json|competitor_source|store_context_json|confirmed_at|created_at)\b/g, "v.$1")).join("\n")}
          FROM content_brief_version v
          JOIN (
            SELECT brief_id, MAX(revision) AS max_rev
            FROM content_brief_version
            WHERE brand_id = ? AND brief_id IN (${briefIds.map(() => "?").join(", ")})
            GROUP BY brief_id
          ) latest ON latest.brief_id = v.brief_id AND latest.max_rev = v.revision
          WHERE v.brand_id = ?`,
    values: [brandId, ...briefIds, brandId] as QueryValue[],
  };
}

export function briefTitlesBatchQuery(ownerId: string, brandId: string, briefIds: readonly string[]) {
  return {
    sql: `SELECT b.id, COALESCE(v.title_candidates_json, '[]') AS "titleCandidatesJson",
                 COALESCE(v.target_gap, '') AS "targetGap"
          FROM content_brief b
          LEFT JOIN content_brief_version v ON v.id = (
            SELECT id FROM content_brief_version
            WHERE brief_id = b.id AND brand_id = b.brand_id
            ORDER BY revision DESC LIMIT 1
          )
          WHERE b.owner_id = ? AND b.brand_id = ? AND b.id IN (${briefIds.map(() => "?").join(", ")})`,
    values: [ownerId, brandId, ...briefIds] as QueryValue[],
  };
}

const maintenanceTaskColumns = `id, brand_id AS "brandId", owner_id AS "ownerId",
  fact_version_id AS "factVersionId", status, reason, created_at AS "createdAt", updated_at AS "updatedAt"`;

const maintenancePageColumns = `id, task_id AS "taskId", brand_id AS "brandId", owner_id AS "ownerId",
  page_id AS "pageId", draft_id AS "draftId", page_url AS "pageUrl", channel,
  planned_on AS "plannedOn", verified_on AS "verifiedOn", status,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

export class ContentDao {
  private readonly db: QueryConnection;

  constructor(db: QueryConnection) {
    this.db = db;
  }

  private query(sql: string, values: QueryValue[]) {
    return queryWithParameters(this.db, sql, values);
  }

  async insertPlan(row: PlanRow) {
    await this.query(
      `INSERT INTO content_plan (id, brand_id, owner_id, question_cluster, coverage_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.brandId, row.ownerId, row.questionCluster, row.coverageJson, row.createdAt, row.updatedAt],
    );
  }

  async updatePlanCoverage(id: string, coverageJson: string, updatedAt: string) {
    await this.query(
      `UPDATE content_plan SET coverage_json = ?, updated_at = ? WHERE id = ?`,
      [coverageJson, updatedAt, id],
    );
  }

  async getPlan(ownerId: string, brandId: string, planId: string) {
    const [row] = await this.query(
      `SELECT ${planColumns} FROM content_plan WHERE owner_id = ? AND brand_id = ? AND id = ?`,
      [ownerId, brandId, planId],
    );
    return row ? planRow.parse(row) : null;
  }

  async getPlanByCluster(ownerId: string, brandId: string, questionCluster: string) {
    const [row] = await this.query(
      `SELECT ${planColumns} FROM content_plan WHERE owner_id = ? AND brand_id = ? AND question_cluster = ?`,
      [ownerId, brandId, questionCluster],
    );
    return row ? planRow.parse(row) : null;
  }

  async listPlans(ownerId: string, brandId: string, limit: number) {
    const rows = await this.query(
      `SELECT ${planColumns} FROM content_plan
       WHERE owner_id = ? AND brand_id = ?
       ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return rows.map((row) => planRow.parse(row));
  }

  async deleteDraftBrief(ownerId: string, brandId: string, briefId: string) {
    await this.query(
      `DELETE FROM content_brief WHERE id = ? AND owner_id = ? AND brand_id = ? AND status = 'draft'`,
      [briefId, ownerId, brandId],
    );
  }

  async insertBrief(row: BriefRow) {
    await this.query(
      `INSERT INTO content_brief
        (id, brand_id, owner_id, plan_id, optimization_task_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.brandId, row.ownerId, row.planId, row.optimizationTaskId, row.status, row.createdAt, row.updatedAt],
    );
  }

  async updateBriefStatus(id: string, status: string, updatedAt: string) {
    await this.query(
      `UPDATE content_brief SET status = ?, updated_at = ? WHERE id = ?`,
      [status, updatedAt, id],
    );
  }

  async updateBriefPlanAndStatus(id: string, planId: string | null, status: string, updatedAt: string) {
    await this.query(
      `UPDATE content_brief SET plan_id = ?, status = ?, updated_at = ? WHERE id = ?`,
      [planId, status, updatedAt, id],
    );
  }

  async getBrief(ownerId: string, brandId: string, briefId: string) {
    const [row] = await this.query(
      `SELECT ${briefColumns} FROM content_brief WHERE owner_id = ? AND brand_id = ? AND id = ?`,
      [ownerId, brandId, briefId],
    );
    return row ? briefRow.parse(row) : null;
  }

  async briefIdentity(briefId: string) {
    const [row] = await this.query(
      `SELECT brand_id AS "brandId", owner_id AS "ownerId" FROM content_brief WHERE id = ?`,
      [briefId],
    );
    return row ? z.object({ brandId: brandIdSchema, ownerId: z.string().min(1) }).parse(row) : null;
  }

  async getBriefByIdForOwner(ownerId: string, briefId: string) {
    const [row] = await this.query(
      `SELECT ${briefColumns} FROM content_brief WHERE owner_id = ? AND id = ?`,
      [ownerId, briefId],
    );
    return row ? briefRow.parse(row) : null;
  }

  async listBriefs(ownerId: string, brandId: string, limit: number) {
    const rows = await this.query(
      `SELECT ${briefColumns} FROM content_brief
       WHERE owner_id = ? AND brand_id = ?
       ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return rows.map((row) => briefRow.parse(row));
  }

  async listFilteredBriefs(
    ownerId: string,
    brandId: string,
    filter: { q?: string; briefStatus?: BriefStatusFilter },
    limit: number,
  ) {
    const spec = filteredBriefsQuery(ownerId, brandId, filter, limit);
    const [rows, countRows] = await Promise.all([
      this.query(spec.sql, spec.values),
      this.query(spec.countSql, spec.countValues),
    ]);
    return {
      briefs: rows.map((row) => briefRow.parse(row)),
      totalCount: parseSqlCount(countRows[0]?.totalCount),
    };
  }

  async listBriefsByPlan(ownerId: string, brandId: string, planId: string, limit = 100) {
    const rows = await this.query(
      `SELECT ${briefColumns} FROM content_brief
       WHERE owner_id = ? AND brand_id = ? AND plan_id = ?
       ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, planId, limit],
    );
    return rows.map((row) => briefRow.parse(row));
  }

  async listBriefTitlesForTask(ownerId: string, brandId: string, taskId: string) {
    const rows = await this.query(
      `SELECT b.id, COALESCE(v.title_candidates_json, '[]') AS "titleCandidatesJson",
              COALESCE(v.target_gap, '') AS "targetGap"
       FROM content_brief b
       LEFT JOIN content_brief_version v ON v.id = (
         SELECT id FROM content_brief_version
         WHERE brief_id = b.id AND brand_id = b.brand_id
         ORDER BY revision DESC LIMIT 1
       )
       WHERE b.owner_id = ? AND b.brand_id = ? AND b.optimization_task_id = ?
       ORDER BY b.updated_at DESC, b.id DESC`,
      [ownerId, brandId, taskId],
    );
    return rows.map((row) => briefTitleRow.parse(row));
  }

  async latestBriefVersionsByBriefIds(brandId: string, briefIds: readonly string[]) {
    const map = new Map<string, BriefVersionRow>();
    const unique = [...new Set(briefIds)];
    for (let offset = 0; offset < unique.length; offset += 100) {
      const chunk = unique.slice(offset, offset + 100);
      const spec = latestBriefVersionsBatchQuery(brandId, chunk);
      const rows = await this.query(spec.sql, spec.values);
      for (const row of rows) {
        const parsed = briefVersionRow.parse(row);
        map.set(parsed.briefId, parsed);
      }
    }
    return map;
  }

  async listBriefTitlesByIds(ownerId: string, brandId: string, briefIds: readonly string[]) {
    const map = new Map<string, BriefTitleRow>();
    const unique = [...new Set(briefIds)];
    for (let offset = 0; offset < unique.length; offset += 100) {
      const chunk = unique.slice(offset, offset + 100);
      const spec = briefTitlesBatchQuery(ownerId, brandId, chunk);
      const rows = await this.query(spec.sql, spec.values);
      for (const row of rows) {
        const parsed = briefTitleRow.parse(row);
        map.set(parsed.id, parsed);
      }
    }
    return map;
  }

  async listOwnedPageCitations(ownerId: string, brandId: string, limit = 200) {
    const spec = ownedPageCitationsQuery(ownerId, brandId, limit);
    const rows = await this.query(spec.sql, spec.values);
    return z.array(ownedPageCitationRow).parse(rows);
  }

  async listClusterPublications(ownerId: string, brandId: string, limit = 200) {
    const spec = clusterPublicationsQuery(ownerId, brandId, limit);
    const rows = await this.query(spec.sql, spec.values);
    return z.array(clusterPublicationRow).parse(rows);
  }

  async insertBriefVersion(row: BriefVersionRow) {
    await this.query(
      `INSERT INTO content_brief_version (
        id, brief_id, brand_id, revision, audience, target_gap, applicable_boundary,
        primary_page, conversion_action, template_kind, title_candidates_json,
        fact_version_ids_json, competitor_source, store_context_json, confirmed_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.briefId, row.brandId, row.revision, row.audience, row.targetGap,
        row.applicableBoundary, row.primaryPage, row.conversionAction, row.templateKind,
        row.titleCandidatesJson, row.factVersionIdsJson, row.competitorSource,
        row.store ? JSON.stringify(row.store) : null, row.confirmedAt, row.createdAt,
      ],
    );
  }

  async latestBriefVersion(briefId: string) {
    const [row] = await this.query(
      `SELECT ${briefVersionColumns} FROM content_brief_version
       WHERE brief_id = ? ORDER BY revision DESC LIMIT 1`,
      [briefId],
    );
    return row ? briefVersionRow.parse(row) : null;
  }

  async getBriefVersion(id: string) {
    const [row] = await this.query(
      `SELECT ${briefVersionColumns} FROM content_brief_version WHERE id = ?`,
      [id],
    );
    return row ? briefVersionRow.parse(row) : null;
  }

  async getPinnedBriefVersion(ownerId: string, brandId: string, briefId: string, versionId: string) {
    const [row] = await this.query(
      `SELECT ${prefixColumns(briefVersionColumns, "bv")}
       FROM content_version v
       JOIN content_brief b ON b.id = v.brief_id AND b.brand_id = v.brand_id AND b.owner_id = v.owner_id
       JOIN content_brief_version bv ON bv.id = v.brief_version_id AND bv.brief_id = b.id AND bv.brand_id = b.brand_id
       WHERE v.owner_id = ? AND v.brand_id = ? AND v.brief_id = ? AND v.id = ?`,
      [ownerId, brandId, briefId, versionId],
    );
    return row ? briefVersionRow.parse(row) : null;
  }

  async markBriefVersionConfirmed(id: string, confirmedAt: string) {
    await this.query(
      `UPDATE content_brief_version SET confirmed_at = ? WHERE id = ?`,
      [confirmedAt, id],
    );
  }

  async listBatchSummaries(ownerId: string, brandId: string, limit: number, offset: number) {
    const rows = await this.query(
      `SELECT b.id, b.status, b.updated_at AS "updatedAt",
              COUNT(u.id) AS "unitCount",
              COUNT(CASE WHEN u.status = 'succeeded' THEN 1 END) AS "succeededCount"
       FROM (
         SELECT id, brand_id, status, updated_at FROM content_batch
         WHERE owner_id = ? AND brand_id = ?
         ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?
       ) b
       LEFT JOIN content_batch_unit u ON u.batch_id = b.id AND u.brand_id = b.brand_id
       GROUP BY b.id, b.status, b.updated_at
       ORDER BY b.updated_at DESC, b.id DESC`,
      [ownerId, brandId, limit, offset],
    );
    return rows.map((row) => batchSummaryRow.parse(row));
  }

  async insertBatch(row: BatchRow) {
    await this.query(
      `INSERT INTO content_batch (
        id, brand_id, owner_id, status, reservation_id, operation_id, cost_ledger_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.status, row.reservationId, row.operationId,
        row.costLedgerJson, row.createdAt, row.updatedAt,
      ],
    );
  }

  async getBatchByOperation(brandId: string, operationId: string) {
    const [row] = await this.query(
      `SELECT ${batchColumns} FROM content_batch WHERE brand_id = ? AND operation_id = ?`,
      [brandId, operationId],
    );
    return row ? batchRow.parse(row) : null;
  }

  async getBatch(ownerId: string, brandId: string, batchId: string) {
    const [row] = await this.query(
      `SELECT ${batchColumns} FROM content_batch WHERE owner_id = ? AND brand_id = ? AND id = ?`,
      [ownerId, brandId, batchId],
    );
    return row ? batchRow.parse(row) : null;
  }

  async batchIdentity(batchId: string) {
    const [row] = await this.query(
      `SELECT brand_id AS "brandId", owner_id AS "ownerId" FROM content_batch WHERE id = ?`,
      [batchId],
    );
    return row ? z.object({ brandId: brandIdSchema, ownerId: z.string().min(1) }).parse(row) : null;
  }

  async getBatchByIdForOwner(ownerId: string, batchId: string) {
    const [row] = await this.query(
      `SELECT ${batchColumns} FROM content_batch WHERE owner_id = ? AND id = ?`,
      [ownerId, batchId],
    );
    return row ? batchRow.parse(row) : null;
  }

  async updateBatch(row: Pick<BatchRow, "id" | "status" | "reservationId" | "costLedgerJson" | "updatedAt">) {
    await this.query(
      `UPDATE content_batch SET status = ?, reservation_id = ?, cost_ledger_json = ?, updated_at = ? WHERE id = ?`,
      [row.status, row.reservationId, row.costLedgerJson, row.updatedAt, row.id],
    );
  }

  async insertUnit(row: UnitRow) {
    await this.query(
      `INSERT INTO content_batch_unit (
        id, batch_id, brief_id, brand_id, status, attempt_count, content_version_id,
        last_error, blocked_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.batchId, row.briefId, row.brandId, row.status, row.attemptCount,
        row.contentVersionId, row.lastError, row.blockedReason, row.createdAt, row.updatedAt,
      ],
    );
  }

  async listUnits(batchId: string) {
    const rows = await this.query(
      `SELECT ${unitColumns} FROM content_batch_unit WHERE batch_id = ? ORDER BY created_at ASC, id ASC`,
      [batchId],
    );
    return rows.map((row) => unitRow.parse(row));
  }

  async updateUnit(row: UnitRow) {
    await this.query(
      `UPDATE content_batch_unit SET
        status = ?, attempt_count = ?, content_version_id = ?, last_error = ?,
        blocked_reason = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.status, row.attemptCount, row.contentVersionId, row.lastError,
        row.blockedReason, row.updatedAt, row.id,
      ],
    );
  }

  async insertContentVersion(row: Omit<ContentVersionRow, "mediaReviewLinksJson">) {
    await this.query(
      `INSERT INTO content_version (
        id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id,
        template_kind, title, body_markdown, claims_json, status, fingerprint,
        target_channel, labeling_profile_version, labeling_profile_status,
        image_asset_ids_json, fact_version_ids_json, created_at, updated_at,
        author_id, submitted_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.briefId, row.briefVersionId, row.batchUnitId,
        row.templateKind, row.title, row.bodyMarkdown, row.claimsJson, row.status,
        row.fingerprint, row.targetChannel, row.labelingProfileVersion, row.labelingProfileStatus,
        row.imageAssetIdsJson, row.factVersionIdsJson, row.createdAt, row.updatedAt,
        row.authorId ?? null, row.submittedBy ?? null,
      ],
    );
  }

  async updateMediaReviewLinks(ownerId: string, brandId: string, versionId: string, linksJson: string) {
    await this.query(
      `UPDATE content_version SET media_review_links_json = ?
        WHERE owner_id = ? AND brand_id = ? AND id = ?`,
      [linksJson, ownerId, brandId, versionId],
    );
  }

  async getContentVersion(ownerId: string, versionId: string) {
    const [row] = await this.query(
      `SELECT ${versionColumns} FROM content_version WHERE owner_id = ? AND id = ?`,
      [ownerId, versionId],
    );
    return row ? versionRow.parse(row) : null;
  }

  async contentVersionIdentity(versionId: string) {
    const [row] = await this.query(
      `SELECT brand_id AS "brandId", owner_id AS "ownerId" FROM content_version WHERE id = ?`,
      [versionId],
    );
    return row ? z.object({ brandId: brandIdSchema, ownerId: z.string().min(1) }).parse(row) : null;
  }

  async getContentVersionById(versionId: string) {
    const [row] = await this.query(
      `SELECT ${versionColumns} FROM content_version WHERE id = ?`,
      [versionId],
    );
    return row ? versionRow.parse(row) : null;
  }

  async getContentVersionInBrand(brandId: string, versionId: string) {
    const [row] = await this.query(
      `SELECT ${versionColumns} FROM content_version WHERE brand_id = ? AND id = ?`,
      [brandId, versionId],
    );
    return row ? versionRow.parse(row) : null;
  }

  async listContentVersionsForBrand(ownerId: string, brandId: string, limit: number, statuses?: string[]) {
    const filter = statuses?.length ? ` AND status IN (${statuses.map(() => "?").join(", ")})` : "";
    const rows = await this.query(
      `SELECT ${versionColumns} FROM content_version
       WHERE owner_id = ? AND brand_id = ?${filter}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, ...(statuses?.length ? statuses : []), limit],
    );
    return rows.map((row) => versionRow.parse(row));
  }

  async listFilteredContentVersions(
    ownerId: string,
    brandId: string,
    filter: { q?: string; versionStatus?: VersionStatusFilter; channel?: string },
    limit: number,
  ) {
    const spec = filteredContentVersionsQuery(ownerId, brandId, filter, limit);
    const [rows, countRows, channelRows] = await Promise.all([
      this.query(spec.sql, spec.values),
      this.query(spec.countSql, spec.countValues),
      this.query(
        `SELECT DISTINCT target_channel AS "targetChannel"
         FROM content_version
         WHERE owner_id = ? AND brand_id = ?
         ORDER BY target_channel ASC
         LIMIT 100`,
        [ownerId, brandId],
      ),
    ]);
    const filteredRowSchema = versionRow.extend({ isPublished: flag });
    return {
      versions: rows.map((row) => {
        const parsed = filteredRowSchema.parse(row);
        const { isPublished, ...rest } = parsed;
        return { ...rest, isPublished: isPublished === 1 };
      }),
      totalCount: parseSqlCount(countRows[0]?.totalCount),
      channels: channelRows.map((row) => z.string().min(1).parse(row.targetChannel)),
    };
  }

  async listContentVersionsForBrief(ownerId: string, brandId: string, briefId: string, limit: number, offset: number) {
    const rows = await this.query(
      `SELECT v.id, v.title, v.created_at AS "createdAt",
              v.brief_version_id AS "briefVersionId", bv.revision AS "briefRevision"
       FROM content_version v
       JOIN content_brief_version bv
         ON bv.id = v.brief_version_id AND bv.brief_id = v.brief_id AND bv.brand_id = v.brand_id
       WHERE v.owner_id = ? AND v.brand_id = ? AND v.brief_id = ?
       ORDER BY v.created_at DESC, v.id DESC LIMIT ? OFFSET ?`,
      [ownerId, brandId, briefId, limit, offset],
    );
    return rows.map((row) => briefContentVersionRow.parse(row));
  }

  async getContentVersionsByIds(ownerId: string, brandId: string, ids: string[]) {
    if (ids.length === 0) return [];
    const rows = await this.query(
      `SELECT ${versionColumns} FROM content_version
       WHERE owner_id = ? AND brand_id = ? AND id IN (${ids.map(() => "?").join(", ")})`,
      [ownerId, brandId, ...ids],
    );
    return rows.map((row) => versionRow.parse(row));
  }

  async getPinnedBriefPages(ownerId: string, brandId: string, versionIds: string[]) {
    if (versionIds.length === 0) return [];
    const rows = await this.query(
      `SELECT v.id AS "versionId", b.id AS "briefId", bv.primary_page AS "primaryPage"
       FROM content_version v
       JOIN content_brief b ON b.id = v.brief_id AND b.brand_id = v.brand_id AND b.owner_id = v.owner_id
       JOIN content_brief_version bv ON bv.id = v.brief_version_id AND bv.brief_id = b.id AND bv.brand_id = b.brand_id
       WHERE v.owner_id = ? AND v.brand_id = ? AND v.id IN (${versionIds.map(() => "?").join(", ")})`,
      [ownerId, brandId, ...versionIds],
    );
    return z.array(z.object({ versionId: brandIdSchema, briefId: brandIdSchema, primaryPage: z.string() })).parse(rows);
  }

  async updateContentVersionStatus(id: string, status: string, updatedAt: string) {
    await this.query(
      `UPDATE content_version SET status = ?, updated_at = ? WHERE id = ?`,
      [status, updatedAt, id],
    );
  }

  async markContentVersionInReview(id: string, submittedBy: string, updatedAt: string) {
    await this.query(
      `UPDATE content_version SET status = 'in_review', submitted_by = ?, updated_at = ? WHERE id = ?`,
      [submittedBy, updatedAt, id],
    );
  }

  async listBriefVersionsForDiff(ownerId: string, brandId: string, briefId: string, excludeVersionId: string, limit = 10) {
    const rows = await this.query(
      `SELECT ${versionColumns} FROM content_version
       WHERE owner_id = ? AND brand_id = ? AND brief_id = ? AND id <> ?
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, briefId, excludeVersionId, limit],
    );
    return rows.map((row) => versionRow.parse(row));
  }

  async updateContentVersionVariant(
    row: Pick<ContentVersionRow,
      "id" | "title" | "bodyMarkdown" | "targetChannel" | "labelingProfileVersion"
      | "labelingProfileStatus" | "imageAssetIdsJson" | "status" | "updatedAt" | "authorId" | "submittedBy"
      | "previousSnapshotJson">,
  ) {
    if (row.previousSnapshotJson !== undefined) {
      await this.query(
        `UPDATE content_version SET
          title = ?, body_markdown = ?, target_channel = ?, labeling_profile_version = ?,
          labeling_profile_status = ?, image_asset_ids_json = ?, status = ?, updated_at = ?,
          author_id = ?, submitted_by = ?, previous_snapshot_json = ?
         WHERE id = ?`,
        [
          row.title, row.bodyMarkdown, row.targetChannel, row.labelingProfileVersion,
          row.labelingProfileStatus, row.imageAssetIdsJson, row.status, row.updatedAt,
          row.authorId ?? null, row.submittedBy ?? null, row.previousSnapshotJson, row.id,
        ],
      );
      return;
    }
    await this.query(
      `UPDATE content_version SET
        title = ?, body_markdown = ?, target_channel = ?, labeling_profile_version = ?,
        labeling_profile_status = ?, image_asset_ids_json = ?, status = ?, updated_at = ?,
        author_id = ?, submitted_by = ?
       WHERE id = ?`,
      [
        row.title, row.bodyMarkdown, row.targetChannel, row.labelingProfileVersion,
        row.labelingProfileStatus, row.imageAssetIdsJson, row.status, row.updatedAt,
        row.authorId ?? null, row.submittedBy ?? null, row.id,
      ],
    );
  }

  async insertApproval(row: ApprovalRow) {
    await this.query(
      `INSERT INTO content_approval (
        id, brand_id, owner_id, content_version_id, content_fingerprint,
        fact_version_ids_json, decision, actor_id, created_at, snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.contentVersionId, row.contentFingerprint,
        row.factVersionIdsJson, row.decision, row.actorId, row.createdAt, row.snapshotJson ?? null,
      ],
    );
  }

  async backfillApprovalSnapshot(ownerId: string, approvalId: string, snapshotJson: string) {
    await this.query(
      `UPDATE content_approval SET snapshot_json = ?
       WHERE owner_id = ? AND id = ? AND snapshot_json IS NULL`,
      [snapshotJson, ownerId, approvalId],
    );
  }

  async listApprovals(ownerId: string, versionId: string) {
    const rows = await this.query(
      `SELECT ${approvalColumns} FROM content_approval
       WHERE owner_id = ? AND content_version_id = ?
       ORDER BY created_at DESC, id DESC`,
      [ownerId, versionId],
    );
    return rows.map((row) => approvalRow.parse(row));
  }

  async getPinnedPublicationApproval(publication: PublicationRow) {
    const [row] = await this.query(
      `SELECT fact_version_ids_json AS "factVersionIdsJson" FROM content_approval
       WHERE id = ? AND owner_id = ? AND brand_id = ?
         AND content_version_id = ? AND content_fingerprint = ? AND decision = 'approved'`,
      [publication.approvalId, publication.ownerId, publication.brandId,
        publication.contentVersionId, publication.contentFingerprint],
    );
    return row ? approvalRow.pick({ factVersionIdsJson: true }).parse(row) : null;
  }

  async listApprovalsForVersions(ownerId: string, versionIds: string[]) {
    if (versionIds.length === 0) return [];
    const rows = await this.query(
      `SELECT ${approvalColumns} FROM content_approval
       WHERE owner_id = ? AND decision = 'approved'
         AND content_version_id IN (${versionIds.map(() => "?").join(", ")})
       ORDER BY created_at DESC, id DESC`,
      [ownerId, ...versionIds],
    );
    return rows.map((row) => approvalRow.parse(row));
  }

  async insertAsset(row: AssetRow) {
    await this.query(
      `INSERT INTO content_asset (
        id, brand_id, owner_id, kind, source, rights_statement, visibility,
        review_status, content_ref, stored_object_id, fingerprint, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.kind, row.source, row.rightsStatement,
        row.visibility, row.reviewStatus, row.contentRef, row.storedObjectId, row.fingerprint, row.createdAt,
      ],
    );
  }

  async getAssetsByIds(ownerId: string, brandId: string, ids: string[]) {
    if (ids.length === 0) return [];
    const rows = await this.query(
      `SELECT ${assetColumns} FROM content_asset
       WHERE owner_id = ? AND brand_id = ? AND id IN (${ids.map(() => "?").join(", ")})`,
      [ownerId, brandId, ...ids],
    );
    return rows.map((row) => assetRow.parse(row));
  }

  async listAssets(ownerId: string, brandId: string, limit: number) {
    const rows = await this.query(
      `SELECT ${assetColumns} FROM content_asset
       WHERE owner_id = ? AND brand_id = ?
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return rows.map((row) => assetRow.parse(row));
  }

  async findAssetByObject(ownerId: string, brandId: string, objectId: string) {
    const rows = await this.query(
      `SELECT ${assetColumns} FROM content_asset
       WHERE stored_object_id = ? AND owner_id = ? AND brand_id = ?
       LIMIT 1`,
      [objectId, ownerId, brandId],
    );
    return rows[0] ? assetRow.parse(rows[0]) : null;
  }

  async insertPackage(row: PackageRow) {
    await this.query(
      `INSERT INTO content_delivery_package (
        id, brand_id, owner_id, content_version_id, approval_id, target_channel, kind,
        content_fingerprint, fact_version_ids_json, labeling_profile_version,
        do_not_reuse, non_publishable, manifest_json, files_json, package_fingerprint, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.contentVersionId, row.approvalId, row.targetChannel,
        row.kind, row.contentFingerprint, row.factVersionIdsJson, row.labelingProfileVersion,
        row.doNotReuse, row.nonPublishable, row.manifestJson, row.filesJson,
        row.packageFingerprint, row.createdAt,
      ],
    );
  }

  async packageIdentity(packageId: string) {
    const [row] = await this.query(
      `SELECT brand_id AS "brandId", owner_id AS "ownerId" FROM content_delivery_package WHERE id = ?`,
      [packageId],
    );
    return row ? z.object({ brandId: brandIdSchema, ownerId: z.string().min(1) }).parse(row) : null;
  }

  async getPackage(ownerId: string, packageId: string) {
    const [row] = await this.query(
      `SELECT ${packageColumns} FROM content_delivery_package WHERE owner_id = ? AND id = ?`,
      [ownerId, packageId],
    );
    return row ? packageRow.parse(row) : null;
  }

  async getPackagesByIds(ownerId: string, brandId: string, ids: string[]) {
    if (ids.length === 0) return [];
    const rows = await this.query(
      `SELECT ${packageColumns} FROM content_delivery_package
       WHERE owner_id = ? AND brand_id = ? AND id IN (${ids.map(() => "?").join(", ")})
       ORDER BY created_at ASC, id ASC`,
      [ownerId, brandId, ...ids],
    );
    return rows.map((row) => packageRow.parse(row));
  }

  async listPackagesForVersion(ownerId: string, versionId: string) {
    const rows = await this.query(
      `SELECT ${packageSummaryColumns} FROM content_delivery_package
       WHERE owner_id = ? AND content_version_id = ?
       ORDER BY created_at DESC, id DESC`,
      [ownerId, versionId],
    );
    return rows.map((row) => packageRow.parse(row));
  }

  /** Mark packages of a version as superseded unless they match the given fingerprint. */
  async markPackagesDoNotReuse(ownerId: string, versionId: string, exceptFingerprint: string | null) {
    if (exceptFingerprint === null) {
      await this.query(
        `UPDATE content_delivery_package SET do_not_reuse = 1
         WHERE owner_id = ? AND content_version_id = ? AND do_not_reuse = 0`,
        [ownerId, versionId],
      );
      return;
    }
    await this.query(
      `UPDATE content_delivery_package SET do_not_reuse = 1
       WHERE owner_id = ? AND content_version_id = ? AND do_not_reuse = 0 AND content_fingerprint <> ?`,
      [ownerId, versionId, exceptFingerprint],
    );
  }

  /** Mark historical packages referencing a revoked/invalidated fact version as do-not-reuse. */
  async markFactPackagesDoNotReuse(ownerId: string, brandId: string, factVersionId: string) {
    await this.query(
      `UPDATE content_delivery_package SET do_not_reuse = 1
       WHERE owner_id = ? AND brand_id = ? AND do_not_reuse = 0
         AND content_version_id IN (
           SELECT content_version_id FROM brand_fact_use
           WHERE brand_id = ? AND fact_version_id = ?
         )`,
      [ownerId, brandId, brandId, factVersionId],
    );
  }

  async insertExportJob(row: ExportJobRow) {
    await this.query(
      `INSERT INTO content_export_job (
        id, brand_id, owner_id, operation_id, status, selection_json, preflight_json,
        chosen_subset_json, result_package_ids_json, error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.operationId, row.status, row.selectionJson,
        row.preflightJson, row.chosenSubsetJson, row.resultPackageIdsJson, row.error,
        row.createdAt, row.updatedAt,
      ],
    );
  }

  async getExportJobByOperation(ownerId: string, brandId: string, operationId: string) {
    const [row] = await this.query(
      `SELECT ${exportJobColumns} FROM content_export_job
       WHERE owner_id = ? AND brand_id = ? AND operation_id = ?`,
      [ownerId, brandId, operationId],
    );
    return row ? exportJobRow.parse(row) : null;
  }

  async updateExportJob(
    row: Pick<ExportJobRow,
      "id" | "status" | "selectionJson" | "preflightJson" | "chosenSubsetJson"
      | "resultPackageIdsJson" | "error" | "updatedAt">,
  ) {
    await this.query(
      `UPDATE content_export_job SET
        status = ?, selection_json = ?, preflight_json = ?, chosen_subset_json = ?,
        result_package_ids_json = ?, error = ?, updated_at = ?
       WHERE id = ?`,
      [
        row.status, row.selectionJson, row.preflightJson, row.chosenSubsetJson,
        row.resultPackageIdsJson, row.error, row.updatedAt, row.id,
      ],
    );
  }

  async insertPublication(row: Omit<PublicationRow, "predecessorId" | "channelVariantId"> & {
    predecessorId?: PublicationRow["predecessorId"];
    channelVariantId?: PublicationRow["channelVariantId"];
  }) {
    await this.query(
      `INSERT INTO content_publication (
        id, brand_id, owner_id, content_version_id, approval_id, content_fingerprint,
        target_account, page_url, publisher_id, claimed_published_at, channel_declaration,
        status, effective_at, evidence_grade, superseded_by, predecessor_id, channel_variant_id,
        operation_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.contentVersionId, row.approvalId, row.contentFingerprint,
        row.targetAccount, row.pageUrl, row.publisherId, row.claimedPublishedAt, row.channelDeclaration,
        row.status, row.effectiveAt, row.evidenceGrade, row.supersededBy, row.predecessorId ?? null,
        row.channelVariantId ?? null, row.operationId, row.createdAt, row.updatedAt,
      ],
    );
  }

  async getPublication(ownerId: string, publicationId: string) {
    const [row] = await this.query(
      `SELECT ${publicationColumns} FROM content_publication WHERE owner_id = ? AND id = ?`,
      [ownerId, publicationId],
    );
    return row ? publicationRow.parse(row) : null;
  }

  async getPublicationById(publicationId: string) {
    const [row] = await this.query(
      `SELECT ${publicationColumns} FROM content_publication WHERE id = ?`,
      [publicationId],
    );
    return row ? publicationRow.parse(row) : null;
  }

  async getPublicationByOperation(ownerId: string, brandId: string, operationId: string) {
    const [row] = await this.query(
      `SELECT ${publicationColumns} FROM content_publication
       WHERE owner_id = ? AND brand_id = ? AND operation_id = ?`,
      [ownerId, brandId, operationId],
    );
    return row ? publicationRow.parse(row) : null;
  }

  async listPublicationsForVersion(ownerId: string, versionId: string) {
    const rows = await this.query(
      `SELECT ${publicationColumns} FROM content_publication
       WHERE owner_id = ? AND content_version_id = ?
       ORDER BY created_at DESC, id DESC`,
      [ownerId, versionId],
    );
    return z.array(publicationRow).parse(rows);
  }

  async listPublicationsForBrand(ownerId: string, brandId: string, limit: number) {
    const rows = await this.query(
      `SELECT ${publicationColumns} FROM content_publication
       WHERE owner_id = ? AND brand_id = ?
       ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return z.array(publicationRow).parse(rows);
  }

  async listVerifiedPublicationsForBrand(ownerId: string, brandId: string, limit: number) {
    const rows = await this.query(
      `SELECT ${publicationColumns} FROM content_publication
       WHERE owner_id = ? AND brand_id = ?
         AND status IN ('verified_public', 'verified_manual')
         AND effective_at IS NOT NULL
         AND evidence_grade IN ('public', 'manual')
       ORDER BY effective_at DESC, updated_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return z.array(publicationRow).parse(rows);
  }

  async listVerifiedPublicationsWithTitleForBrand(ownerId: string, brandId: string, limit: number) {
    const rows = await this.query(
      `SELECT p.id, p.brand_id AS "brandId", p.content_version_id AS "contentVersionId",
              v.title AS "contentTitle", p.target_account AS "targetAccount",
              p.page_url AS "pageUrl", p.status, p.effective_at AS "effectiveAt",
              p.evidence_grade AS "evidenceGrade", p.updated_at AS "updatedAt"
       FROM content_publication p
       JOIN content_version v
         ON v.id = p.content_version_id AND v.brand_id = p.brand_id AND v.owner_id = p.owner_id
       WHERE p.owner_id = ? AND p.brand_id = ?
         AND p.status IN ('verified_public', 'verified_manual')
         AND p.effective_at IS NOT NULL
         AND p.evidence_grade IN ('public', 'manual')
       ORDER BY p.effective_at DESC, p.updated_at DESC, p.id DESC LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return z.array(publicationWithTitleRow).parse(rows);
  }

  async getPublicationWithTitle(ownerId: string, brandId: string, publicationId: string) {
    const [row] = await this.query(
      `SELECT p.id, p.brand_id AS "brandId", p.content_version_id AS "contentVersionId",
              v.title AS "contentTitle", p.target_account AS "targetAccount",
              p.page_url AS "pageUrl", p.status, p.effective_at AS "effectiveAt",
              p.evidence_grade AS "evidenceGrade", p.updated_at AS "updatedAt"
       FROM content_publication p
       JOIN content_version v
         ON v.id = p.content_version_id AND v.brand_id = p.brand_id AND v.owner_id = p.owner_id
       WHERE p.owner_id = ? AND p.brand_id = ? AND p.id = ?`,
      [ownerId, brandId, publicationId],
    );
    return row ? publicationWithTitleRow.parse(row) : null;
  }

  async listPublicationsByIds(ownerId: string, brandId: string, publicationIds: readonly string[]): Promise<PublicationRow[]> {
    const unique = [...new Set(publicationIds)];
    if (unique.length === 0) return [];
    const results: PublicationRow[] = [];
    for (let offset = 0; offset < unique.length; offset += 100) {
      const chunk = unique.slice(offset, offset + 100);
      const rows = await this.query(
        `SELECT ${publicationColumns} FROM content_publication
         WHERE owner_id = ? AND brand_id = ? AND id IN (${chunk.map(() => "?").join(", ")})`,
        [ownerId, brandId, ...chunk],
      );
      results.push(...z.array(publicationRow).parse(rows));
    }
    return results;
  }

  async listPublicationPredecessors(ownerId: string, brandId: string, limit: number) {
    const rows = await this.query(
      `SELECT id, target_account AS "targetAccount", page_url AS "pageUrl", effective_at AS "effectiveAt"
       FROM content_publication WHERE owner_id = ? AND brand_id = ?
         AND effective_at IS NOT NULL AND superseded_by IS NULL
       ORDER BY updated_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return z.array(publicationRow.pick({ id: true, targetAccount: true, pageUrl: true, effectiveAt: true })).parse(rows);
  }

  async updatePublicationOutcome(
    row: Pick<PublicationRow, "id" | "status" | "effectiveAt" | "evidenceGrade" | "updatedAt">,
  ) {
    await this.query(
      `UPDATE content_publication SET
        status = ?, effective_at = ?, evidence_grade = ?, updated_at = ?
       WHERE id = ?`,
      [row.status, row.effectiveAt, row.evidenceGrade, row.updatedAt, row.id],
    );
  }

  async markPublicationSuperseded(
    publication: PublicationRow,
    predecessor: Pick<PublicationRow, "id" | "pageUrl">,
    updatedAt: string,
  ) {
    // Guard the raw predecessor URL that passed the normalized comparison in this transaction.
    const [row] = await this.query(
      `UPDATE content_publication SET superseded_by = ?, updated_at = ?
       WHERE owner_id = ? AND brand_id = ? AND id = ? AND target_account = ? AND page_url = ?
         AND effective_at IS NOT NULL AND superseded_by IS NULL
       RETURNING id`,
      [publication.id, updatedAt, publication.ownerId, publication.brandId, predecessor.id,
        publication.targetAccount, predecessor.pageUrl],
    );
    if (!row) throw new Error("Publication predecessor changed within the owner transaction");
  }

  async insertPublicationCheck(row: PublicationCheckRow) {
    await this.query(
      `INSERT INTO content_publication_check (
        id, publication_id, brand_id, owner_id, method, result_status,
        evidence_json, actor_id, checked_at, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.publicationId, row.brandId, row.ownerId, row.method, row.resultStatus,
        row.evidenceJson, row.actorId, row.checkedAt, row.notes,
      ],
    );
  }

  async listPublicationChecks(ownerId: string, publicationId: string) {
    const rows = await this.query(
      `SELECT ${publicationCheckColumns} FROM content_publication_check
       WHERE owner_id = ? AND publication_id = ?
       ORDER BY checked_at ASC, id ASC`,
      [ownerId, publicationId],
    );
    return z.array(publicationCheckRow).parse(rows);
  }

  async insertPublicationAction(row: PublicationActionRow) {
    await this.query(
      `INSERT INTO content_publication_action (
        id, publication_id, brand_id, owner_id, kind, status, reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.publicationId, row.brandId, row.ownerId, row.kind, row.status,
        row.reason, row.createdAt, row.updatedAt,
      ],
    );
  }

  async listPublicationActions(ownerId: string, publicationId: string) {
    const rows = await this.query(
      `SELECT ${publicationActionColumns} FROM content_publication_action
       WHERE owner_id = ? AND publication_id = ?
       ORDER BY created_at DESC, id DESC`,
      [ownerId, publicationId],
    );
    return z.array(publicationActionRow).parse(rows);
  }

  async insertChannelVariant(row: ChannelVariantRow) {
    await this.query(
      `INSERT INTO content_channel_variant (
        id, brand_id, owner_id, content_version_id, channel, body_markdown,
        approval_status, approval_id, needs_own_approval, blocked, fingerprint,
        channel_profile_version_id, created_at, updated_at, author_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.contentVersionId, row.channel, row.bodyMarkdown,
        row.approvalStatus, row.approvalId, row.needsOwnApproval, row.blocked, row.fingerprint,
        row.channelProfileVersionId, row.createdAt, row.updatedAt, row.authorId,
      ],
    );
  }

  async updateChannelVariantBody(row: Pick<ChannelVariantRow,
    "id" | "ownerId" | "authorId" | "bodyMarkdown" | "approvalStatus" | "approvalId" | "needsOwnApproval" | "fingerprint" | "updatedAt">) {
    await this.query(
      `UPDATE content_channel_variant SET
        body_markdown = ?, approval_status = ?, approval_id = ?, needs_own_approval = ?,
        fingerprint = ?, updated_at = ?, author_id = ?
       WHERE owner_id = ? AND id = ?`,
      [
        row.bodyMarkdown, row.approvalStatus, row.approvalId, row.needsOwnApproval,
        row.fingerprint, row.updatedAt, row.authorId, row.ownerId, row.id,
      ],
    );
  }

  async updateChannelVariantApproval(row: Pick<ChannelVariantRow,
    "id" | "ownerId" | "approvalStatus" | "approvalId" | "needsOwnApproval" | "updatedAt">) {
    await this.query(
      `UPDATE content_channel_variant SET
        approval_status = ?, approval_id = ?, needs_own_approval = ?, updated_at = ?
       WHERE owner_id = ? AND id = ?`,
      [row.approvalStatus, row.approvalId, row.needsOwnApproval, row.updatedAt, row.ownerId, row.id],
    );
  }

  async invalidateChannelApprovalsForVersion(ownerId: string, versionId: string, updatedAt: string) {
    await this.query(
      `UPDATE content_channel_variant SET
        approval_status = 'draft', approval_id = NULL, needs_own_approval = 1, updated_at = ?
       WHERE owner_id = ? AND content_version_id = ? AND approval_status = 'approved'`,
      [updatedAt, ownerId, versionId],
    );
  }

  async blockChannelVariant(ownerId: string, id: string, updatedAt: string) {
    await this.query(
      `UPDATE content_channel_variant SET blocked = 1, updated_at = ?
       WHERE owner_id = ? AND id = ? AND blocked = 0`,
      [updatedAt, ownerId, id],
    );
  }

  async channelVariantIdentity(variantId: string) {
    const [row] = await this.query(
      `SELECT brand_id AS "brandId", owner_id AS "ownerId" FROM content_channel_variant WHERE id = ?`,
      [variantId],
    );
    return row ? z.object({ brandId: brandIdSchema, ownerId: z.string().min(1) }).parse(row) : null;
  }

  async getChannelVariant(ownerId: string, variantId: string) {
    const [row] = await this.query(
      `SELECT ${channelVariantColumns} FROM ${channelVariantFrom} WHERE v.owner_id = ? AND v.id = ?`,
      [ownerId, variantId],
    );
    return row ? channelVariantRow.parse(row) : null;
  }

  async getChannelVariantForVersion(ownerId: string, versionId: string, channel: string) {
    const [row] = await this.query(
      `SELECT ${channelVariantColumns} FROM ${channelVariantFrom}
       WHERE v.owner_id = ? AND v.content_version_id = ? AND v.channel = ?`,
      [ownerId, versionId, channel],
    );
    return row ? channelVariantRow.parse(row) : null;
  }

  async listChannelVariants(ownerId: string, versionId: string) {
    const rows = await this.query(
      `SELECT ${channelVariantColumns} FROM ${channelVariantFrom}
       WHERE v.owner_id = ? AND v.content_version_id = ?
       ORDER BY v.channel ASC, v.id ASC`,
      [ownerId, versionId],
    );
    return rows.map((row) => channelVariantRow.parse(row));
  }

  async listFactDependencies(ownerId: string, brandId: string, factVersionId: string): Promise<FactDependencyList> {
    const limit = 21;
    const [drafts, variants, publications] = await Promise.all([
      this.query(
        `SELECT v.id, v.title, v.status
         FROM brand_fact_use u
         JOIN content_version v
           ON v.id = u.content_version_id AND v.brand_id = u.brand_id AND v.owner_id = ?
         WHERE u.brand_id = ? AND u.fact_version_id = ?
         ORDER BY v.created_at ASC, v.id ASC
         LIMIT ?`,
        [ownerId, brandId, factVersionId, limit],
      ),
      this.query(
        `SELECT cv.id, cv.content_version_id AS "contentVersionId", cv.channel
         FROM brand_fact_use u
         JOIN content_channel_variant cv
           ON cv.content_version_id = u.content_version_id AND cv.brand_id = u.brand_id AND cv.owner_id = ?
         WHERE u.brand_id = ? AND u.fact_version_id = ?
         ORDER BY cv.channel ASC, cv.id ASC
         LIMIT ?`,
        [ownerId, brandId, factVersionId, limit],
      ),
      this.query(
        `SELECT p.id, p.content_version_id AS "contentVersionId", p.page_url AS "pageUrl"
         FROM brand_fact_use u
         JOIN content_publication p
           ON p.content_version_id = u.content_version_id AND p.brand_id = u.brand_id AND p.owner_id = ?
         WHERE u.brand_id = ? AND u.fact_version_id = ?
         ORDER BY p.created_at ASC, p.id ASC
         LIMIT ?`,
        [ownerId, brandId, factVersionId, limit],
      ),
    ]);
    const parsedDrafts = z.array(dependencyDraftRow).parse(drafts);
    const parsedVariants = z.array(dependencyVariantRow).parse(variants);
    const parsedPublications = z.array(dependencyPublicationRow).parse(publications);
    return {
      drafts: parsedDrafts.slice(0, 20),
      variants: parsedVariants.slice(0, 20),
      publications: parsedPublications.slice(0, 20),
      more: parsedDrafts.length > 20 || parsedVariants.length > 20 || parsedPublications.length > 20,
    };
  }

  async listFactPublications(ownerId: string, brandId: string, factVersionId: string) {
    const rows = await this.query(
      `SELECT p.id AS "pageId", p.content_version_id AS "draftId", p.page_url AS "pageUrl",
              p.channel_declaration AS "channelDeclaration", v.target_channel AS "targetChannel",
              cv.channel AS "variantChannel"
       FROM content_publication p
       JOIN content_version v
         ON v.id = p.content_version_id AND v.owner_id = p.owner_id AND v.brand_id = p.brand_id
       LEFT JOIN content_channel_variant cv
         ON cv.id = p.channel_variant_id AND cv.owner_id = p.owner_id AND cv.brand_id = p.brand_id
       JOIN brand_fact_use u
         ON u.brand_id = p.brand_id AND u.content_version_id = p.content_version_id AND u.fact_version_id = ?
       WHERE p.owner_id = ? AND p.brand_id = ?
       ORDER BY p.created_at ASC, p.id ASC
       LIMIT 101`,
      [factVersionId, ownerId, brandId],
    );
    return z.array(affectedPublicationRow).parse(rows);
  }

  async findOpenMaintenanceTask(ownerId: string, brandId: string, factVersionId: string) {
    const [row] = await this.query(
      `SELECT ${maintenanceTaskColumns} FROM content_maintenance_task
       WHERE owner_id = ? AND brand_id = ? AND fact_version_id = ? AND status = 'open'`,
      [ownerId, brandId, factVersionId],
    );
    return row ? maintenanceTaskRow.parse(row) : null;
  }

  async getMaintenanceTask(ownerId: string, taskId: string) {
    const [row] = await this.query(
      `SELECT ${maintenanceTaskColumns} FROM content_maintenance_task
       WHERE owner_id = ? AND id = ?`,
      [ownerId, taskId],
    );
    return row ? maintenanceTaskRow.parse(row) : null;
  }

  async insertMaintenanceTask(row: MaintenanceTaskRow) {
    await this.query(
      `INSERT INTO content_maintenance_task (
        id, brand_id, owner_id, fact_version_id, status, reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.brandId, row.ownerId, row.factVersionId, row.status, row.reason, row.createdAt, row.updatedAt],
    );
  }

  async touchMaintenanceTask(ownerId: string, taskId: string, updatedAt: string) {
    await this.query(
      `UPDATE content_maintenance_task SET updated_at = ?
       WHERE owner_id = ? AND id = ? AND status = 'open'`,
      [updatedAt, ownerId, taskId],
    );
  }

  async insertMaintenancePages(rows: MaintenancePageRow[]) {
    if (rows.length === 0) return;
    await this.query(
      `INSERT INTO content_maintenance_page (
        id, task_id, brand_id, owner_id, page_id, draft_id, page_url, channel,
        planned_on, verified_on, status, created_at, updated_at
      ) VALUES ${rows.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}
       ON CONFLICT (task_id, page_id) DO UPDATE SET
         planned_on = COALESCE(content_maintenance_page.planned_on, excluded.planned_on),
         updated_at = CASE
           WHEN content_maintenance_page.planned_on IS NULL AND excluded.planned_on IS NOT NULL
           THEN excluded.updated_at ELSE content_maintenance_page.updated_at END`,
      rows.flatMap((row) => [
        row.id, row.taskId, row.brandId, row.ownerId, row.pageId, row.draftId, row.pageUrl, row.channel,
        row.plannedOn, row.verifiedOn, row.status, row.createdAt, row.updatedAt,
      ]),
    );
  }

  async listMaintenanceTasks(ownerId: string, brandId: string, factVersionId: string | undefined, limit: number, taskId?: string) {
    const factFilter = factVersionId ? " AND fact_version_id = ?" : "";
    const taskFilter = taskId ? " AND id = ?" : "";
    const values: QueryValue[] = [ownerId, brandId];
    if (factVersionId) values.push(factVersionId);
    if (taskId) values.push(taskId);
    const rows = await this.query(
      `SELECT ${maintenanceTaskColumns} FROM content_maintenance_task
       WHERE owner_id = ? AND brand_id = ?${factFilter}${taskFilter}
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`,
      [...values, limit],
    );
    return rows.map((row) => maintenanceTaskRow.parse(row));
  }

  async listMaintenancePages(ownerId: string, taskIds: string[]) {
    if (taskIds.length === 0) return [];
    const rows = await this.query(
      `SELECT ${maintenancePageColumns} FROM content_maintenance_page
       WHERE owner_id = ? AND task_id IN (${taskIds.map(() => "?").join(", ")})
       ORDER BY channel ASC, id ASC`,
      [ownerId, ...taskIds],
    );
    return rows.map((row) => maintenancePageRow.parse(row));
  }

  async settleMaintenanceChannel(row: {
    ownerId: string;
    taskId: string;
    channel: string;
    status: "verified" | "blocked";
    verifiedOn: string | null;
    updatedAt: string;
  }) {
    await this.query(
      `UPDATE content_maintenance_page
       SET status = ?,
           verified_on = CASE WHEN ? = 'blocked' THEN verified_on ELSE COALESCE(?, verified_on) END,
           updated_at = ?
       WHERE owner_id = ? AND task_id = ? AND channel = ?`,
      [row.status, row.status, row.verifiedOn, row.updatedAt, row.ownerId, row.taskId, row.channel],
    );
  }

  async listPublicationFactVersionIds(ownerId: string, brandId: string, limit: number) {
    const rows = await this.query(
      `SELECT id FROM (
         SELECT DISTINCT u.fact_version_id AS id
         FROM brand_fact_use u
         JOIN content_publication p
           ON p.brand_id = u.brand_id
          AND p.content_version_id = u.content_version_id
          AND p.owner_id = ?
         JOIN brand b
           ON b.id = u.brand_id AND b.owner_id = ? AND b.frozen_at IS NULL
         WHERE u.brand_id = ?
       ) linked_facts
       ORDER BY id ASC
       LIMIT ?`,
      [ownerId, ownerId, brandId, limit],
    );
    return z.array(z.object({ id: brandIdSchema })).parse(rows).map((row) => row.id);
  }

  async listVariantLinks(ownerId: string, versionIds: string[]) {
    if (versionIds.length === 0) return [];
    const rows = await this.query(
      `SELECT id, content_version_id AS "contentVersionId", channel
       FROM content_channel_variant
       WHERE owner_id = ? AND content_version_id IN (${versionIds.map(() => "?").join(", ")})`,
      [ownerId, ...versionIds],
    );
    return z.array(z.object({
      id: brandIdSchema,
      contentVersionId: brandIdSchema,
      channel: z.string(),
    })).parse(rows);
  }

  async listCalendarConfirmedBriefs(ownerId: string, brandId: string, limit: number): Promise<CalendarConfirmedBriefRow[]> {
    const rows = await this.query(
      `SELECT b.id,
              COALESCE(bv.primary_page, '') AS "primaryPage",
              COALESCE(bv.title_candidates_json, '[]') AS "titleCandidatesJson",
              COALESCE(bv.target_gap, '') AS "targetGap",
              bv.confirmed_at AS "confirmedAt",
              b.updated_at AS "updatedAt"
       FROM content_brief b
       LEFT JOIN (
         SELECT brief_id, MAX(revision) AS max_rev
         FROM content_brief_version
         WHERE brand_id = ?
         GROUP BY brief_id
       ) latest ON latest.brief_id = b.id
       LEFT JOIN content_brief_version bv
         ON bv.brief_id = b.id AND bv.brand_id = b.brand_id AND bv.revision = latest.max_rev
       WHERE b.owner_id = ? AND b.brand_id = ? AND b.status = 'confirmed'
         AND NOT EXISTS (
           SELECT 1 FROM content_version v
           WHERE v.owner_id = b.owner_id
             AND v.brand_id = b.brand_id
             AND v.brief_id = b.id
             AND v.status IN ('in_review', 'approved')
         )
         AND NOT EXISTS (
           SELECT 1 FROM content_publication p
           JOIN content_version pv
             ON pv.id = p.content_version_id AND pv.owner_id = p.owner_id AND pv.brand_id = p.brand_id
           WHERE p.owner_id = b.owner_id
             AND p.brand_id = b.brand_id
             AND pv.brief_id = b.id
             AND p.status IN ('verified_public', 'verified_manual')
             AND p.effective_at IS NOT NULL
         )
       ORDER BY COALESCE(bv.confirmed_at, b.updated_at) DESC, b.id DESC
       LIMIT ?`,
      [brandId, ownerId, brandId, limit],
    );
    return z.array(calendarConfirmedBriefRow).parse(rows);
  }

  async listCalendarPlannedVersions(ownerId: string, brandId: string, limit: number): Promise<CalendarPlannedVersionRow[]> {
    const rows = await this.query(
      `SELECT v.id, v.brief_id AS "briefId", v.title, v.status,
              v.target_channel AS "targetChannel", v.updated_at AS "updatedAt"
       FROM content_version v
       WHERE v.owner_id = ? AND v.brand_id = ? AND v.status IN ('in_review', 'approved')
         AND NOT EXISTS (
           SELECT 1 FROM content_publication p
           WHERE p.owner_id = v.owner_id
             AND p.brand_id = v.brand_id
             AND p.content_version_id = v.id
             AND p.status IN ('verified_public', 'verified_manual')
             AND p.effective_at IS NOT NULL
         )
       ORDER BY v.updated_at DESC, v.id DESC
       LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return z.array(calendarPlannedVersionRow).parse(rows);
  }

  async listCalendarPublications(ownerId: string, brandId: string, limit: number): Promise<CalendarPublicationRow[]> {
    const rows = await this.query(
      `SELECT p.id, p.content_version_id AS "contentVersionId", v.title AS "contentTitle",
              p.page_url AS "pageUrl", p.target_account AS "targetAccount",
              p.channel_declaration AS "channelDeclaration", v.target_channel AS "targetChannel",
              cv.channel AS "variantChannel", p.status,
              p.claimed_published_at AS "claimedPublishedAt", p.effective_at AS "effectiveAt",
              p.evidence_grade AS "evidenceGrade", p.superseded_by AS "supersededBy",
              p.updated_at AS "updatedAt"
       FROM content_publication p
       JOIN content_version v
         ON v.id = p.content_version_id AND v.owner_id = p.owner_id AND v.brand_id = p.brand_id
       LEFT JOIN content_channel_variant cv
         ON cv.id = p.channel_variant_id AND cv.owner_id = p.owner_id AND cv.brand_id = p.brand_id
       WHERE p.owner_id = ? AND p.brand_id = ?
       ORDER BY COALESCE(p.effective_at, p.updated_at) DESC, p.id DESC
       LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return z.array(calendarPublicationRow).parse(rows);
  }

  async listCalendarBlockedVariants(ownerId: string, brandId: string, limit: number): Promise<CalendarBlockedVariantRow[]> {
    const rows = await this.query(
      `SELECT cv.id, cv.content_version_id AS "contentVersionId", v.title AS "contentTitle",
              cv.channel, cv.approval_status AS "approvalStatus", cv.updated_at AS "updatedAt"
       FROM content_channel_variant cv
       JOIN content_version v
         ON v.id = cv.content_version_id AND v.owner_id = cv.owner_id AND v.brand_id = cv.brand_id
       WHERE cv.owner_id = ? AND cv.brand_id = ? AND cv.blocked = 1
       ORDER BY cv.updated_at DESC, cv.id DESC
       LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return z.array(calendarBlockedVariantRow).parse(rows);
  }

  async listCalendarRetestTodos(ownerId: string, brandId: string, limit: number): Promise<CalendarRetestTodoRow[]> {
    const rows = await this.query(
      `SELECT t.id, t.retest_id AS "retestId", t.status, t.due_at AS "dueAt", t.updated_at AS "updatedAt",
              r.publication_id AS "publicationId", r.effective_at AS "effectiveAt",
              r.timezone, r.track,
              p.page_url AS "pageUrl", p.channel_declaration AS "channelDeclaration",
              p.content_version_id AS "contentVersionId", v.title AS "contentTitle",
              v.target_channel AS "targetChannel", cv.channel AS "variantChannel"
       FROM report_todo t
       JOIN report_retest r
         ON r.id = t.retest_id AND r.owner_id = t.owner_id AND r.brand_id = t.brand_id
       LEFT JOIN content_publication p
         ON p.id = r.publication_id AND p.owner_id = t.owner_id AND p.brand_id = t.brand_id
       LEFT JOIN content_version v
         ON v.id = p.content_version_id AND v.owner_id = t.owner_id AND v.brand_id = t.brand_id
       LEFT JOIN content_channel_variant cv
         ON cv.id = p.channel_variant_id AND cv.owner_id = t.owner_id AND cv.brand_id = t.brand_id
       WHERE t.owner_id = ? AND t.brand_id = ? AND t.kind = 'd7_reminder'
       ORDER BY t.due_at ASC, t.id ASC
       LIMIT ?`,
      [ownerId, brandId, limit],
    );
    return z.array(calendarRetestTodoRow).parse(rows);
  }
}

