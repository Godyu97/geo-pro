import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { CacheStore } from "../../lib/cache/store.ts";
import { openCache } from "../../lib/cache/store.ts";
import type { DatabaseConnection, QueryConnection, TransactionConnection } from "../../lib/db/connection.ts";
import { queryWithParameters } from "../../lib/db/connection.ts";
import {
  fetchPublicPage,
  isPublicPageFetchEnabled,
  type PublicPageFetcher,
  type PublicPageFetchOutcome,
} from "../../lib/http/public-page-fetch.ts";
import { invalidateEvidenceOverview } from "../evidence/overview-cache.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { BrandDao } from "../brands/dao.ts";
import { ContentDao } from "../content/dao.ts";
import { canReadOriginalAnswer, readObservation } from "../evidence/commands.ts";
import type { ObservationRow } from "../evidence/dao.ts";
import { authorizeBrandActor, authorizeBrandViewer, type BrandScope } from "../team-access/brand-scope.ts";
import type {
  BatchUpdateTasksInput,
  CheckPagesInput,
  GenerateFromEvidenceInput,
  OptimizationError,
  UpdateTaskInput,
} from "./contracts.ts";
import { OptimizationDao, type TaskRow } from "./dao.ts";
import { isOpenTaskStatus, type OptimizationListFilter } from "./filters.ts";
import {
  assertsNoCausalClaim,
  diagnoseFromEvidence,
  inspectPage,
  normalizeQuestionCluster,
  normalizeTargetPage,
  priorityBucketOf,
  type FindingDraft,
  type PageFetchResult,
} from "./rules.ts";

type Clock = () => string;
type Failure = { error: OptimizationError };

function denied(error: OptimizationError): Failure {
  return { error };
}

export async function authorizeOptimizationWrite(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now: string,
): Promise<BrandScope | Failure> {
  const access = await authorizeBrandActor(db, actorId, brandId, "write", now);
  if (access) return access;
  const read = await authorizeBrandActor(db, actorId, brandId, "read", now);
  return denied(read ? "FORBIDDEN" : "NOT_FOUND");
}

async function brandNameOf(db: DatabaseConnection, ownerId: string, brandId: string) {
  const [row] = await queryWithParameters(
    db,
    `SELECT v.name
     FROM brand b
     JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
     WHERE b.owner_id = ? AND b.id = ? AND b.frozen_at IS NULL`,
    [ownerId, brandId],
  );
  if (!row) return null;
  return z.object({ name: z.string() }).parse(row).name;
}

export async function insertDraftTasks(
  tx: TransactionConnection,
  ownerId: string,
  brandId: string,
  drafts: FindingDraft[],
  now: string,
) {
  const created: Array<{ taskId: string; findingId: string; merged: boolean; title: string }> = [];
  const txDao = new OptimizationDao(tx);
  for (const draft of drafts) {
    const findingId = randomUUID();
    await txDao.insertFinding({
      id: findingId,
      brandId,
      ownerId,
      gapType: draft.gapType,
      questionCluster: draft.questionCluster,
      targetPage: draft.targetPage,
      observationId: draft.observationId,
      analysisVersionId: draft.analysisVersionId,
      evidenceSummary: draft.evidenceSummary,
      problemStatement: draft.problemStatement,
      hypothesis: draft.hypothesis,
      assumptionLevel: draft.assumptionLevel,
      stepsJson: JSON.stringify(draft.steps),
      completionCriteria: draft.completionCriteria,
      retestMethod: draft.retestMethod,
      businessImportance: draft.businessImportance,
      estimatedEffort: draft.estimatedEffort,
      verifiedEvidence: draft.verifiedEvidence,
      privacyRisk: draft.privacyRisk,
      createdAt: now,
    });

    const existing = await txDao.findOpenTask({
      ownerId,
      brandId,
      questionCluster: draft.questionCluster,
      targetPage: draft.targetPage,
      gapType: draft.gapType,
    });

    if (existing) {
      await txDao.linkEvidence(existing.id, findingId, brandId, now);
      created.push({ taskId: existing.id, findingId, merged: true, title: existing.title });
      continue;
    }

    const taskId = randomUUID();
    await txDao.insertTask({
      id: taskId,
      brandId,
      ownerId,
      primaryFindingId: findingId,
      gapType: draft.gapType,
      questionCluster: draft.questionCluster,
      targetPage: draft.targetPage,
      title: draft.title,
      status: "todo",
      priorityBucket: priorityBucketOf(draft),
      manualRank: null,
      reorderReason: null,
      completionNote: null,
      dismissReason: null,
      retestConclusion: null,
      publicationId: null,
      pageCheckId: null,
      createdAt: now,
      updatedAt: now,
    });
    await txDao.linkEvidence(taskId, findingId, brandId, now);
    created.push({ taskId, findingId, merged: false, title: draft.title });
  }
  return created;
}

export async function generateFromEvidence(
  db: DatabaseConnection,
  actorId: string,
  input: GenerateFromEvidenceInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  const now = clock();
  const access = await authorizeOptimizationWrite(db, actorId, input.brandId, now);
  if ("error" in access) return access;
  const effectiveOwnerId = access.ownerId;

  const brands = new BrandDao(db);
  const brand = await brands.owned(effectiveOwnerId, input.brandId);
  if (!brand || brand.status !== "active") return denied("NOT_FOUND");

  const detail = await readObservation(db, actorId, input.observationId);
  if (!detail || detail.observation.brandId !== input.brandId) return denied("NOT_FOUND");

  const latest = detail.analyses.at(-1);
  if (!latest || detail.observation.evidenceState === "draft_evidence") {
    return denied("INVALID_INPUT");
  }

  const brandName = (await brandNameOf(db, effectiveOwnerId, input.brandId)) ?? input.brandId;
  const drafts = diagnoseFromEvidence({
    observationId: detail.observation.id,
    analysisVersionId: latest.id,
    questionText: detail.observation.questionText,
    answerText: detail.observation.answerText,
    mentioned: latest.mentioned,
    recommended: latest.recommended,
    officialSiteCited: latest.officialSiteCited,
    citationSetState: detail.observation.citationSetState,
    citations: detail.citations.map((item) => ({
      normalizedUrl: item.normalizedUrl,
      pageStatus: item.pageStatus,
      ownership: item.ownership,
    })),
    brandName,
    businessImportance: input.businessImportance,
  });

  for (const draft of drafts) {
    if (!assertsNoCausalClaim(`${draft.problemStatement}${draft.hypothesis}${draft.title}`)) {
      return denied("INVALID_INPUT");
    }
  }

  const created = await db.transaction(async (tx) => {
    const txAccess = await authorizeOptimizationWrite(tx, actorId, input.brandId, now);
    if ("error" in txAccess) return txAccess;
    if (txAccess.ownerId !== effectiveOwnerId) return denied("NOT_FOUND");
    return insertDraftTasks(tx, effectiveOwnerId, input.brandId, drafts, now);
  });
  if ("error" in created) return created;
  if (drafts.length > 0) await invalidateEvidenceOverview(effectiveOwnerId, input.brandId, cache ?? openCache());
  return { tasks: created, draftCount: drafts.length };
}

function pageCheckDraft(url: string, publicStatus: string, cluster: string): FindingDraft {
  const targetPage = normalizeTargetPage(url);
  return {
    gapType: "page_unreadable",
    questionCluster: cluster,
    targetPage,
    observationId: null,
    analysisVersionId: null,
    evidenceSummary: `页面检查状态为 ${publicStatus}：${targetPage}`,
    problemStatement: "公开页面当前不可完整读取，需人工证据或待核验。",
    hypothesis: "访问受限不等于网站损坏，也不代表引擎无法收录。",
    assumptionLevel: "pending",
    steps: ["记录访问条件与时间", "必要时提交人工截图/正文证据", "恢复公开可读后再复测"],
    completionCriteria: "页面可达并保留检查记录，或明确人工核验级别。",
    retestMethod: "复查公开状态后，不把单次速度或 robots 线索当作收录结论。",
    businessImportance: 2,
    estimatedEffort: 2,
    verifiedEvidence: 1,
    privacyRisk: 0,
    title: "公开页面受限，待核验",
  };
}

function pageResultFromOutcome(url: string, outcome: PublicPageFetchOutcome): PageFetchResult {
  if (!outcome.ok) {
    return { url, status: "error", accessCondition: outcome.code.replace(/_/g, "-") };
  }
  if (outcome.accessClass === "public") {
    return {
      url,
      status: "ok",
      title: outcome.title,
      body: outcome.bodyText,
      accessCondition: "anonymous-get",
      discoverability: outcome.robots ? `robots:${outcome.robots}` : undefined,
    };
  }
  if (outcome.accessClass === "removed") {
    return { url, status: "error", title: outcome.title, accessCondition: "removed" };
  }
  return {
    url,
    status: "restricted",
    title: outcome.title,
    body: outcome.bodyText,
    accessCondition: outcome.accessClass === "draft_box" ? "draft-box" : "login-wall",
  };
}

async function resolvePageFetch(
  url: string,
  fixture: NonNullable<CheckPagesInput["fixtures"]>[number] | undefined,
  fetchPage: PublicPageFetcher,
): Promise<PageFetchResult> {
  if (fixture) {
    return {
      url,
      status: fixture.status,
      title: fixture.title,
      body: fixture.body,
      accessCondition: fixture.accessCondition,
    };
  }
  if (!isPublicPageFetchEnabled()) {
    return { url, status: "error", accessCondition: "public-fetch-disabled" };
  }
  try {
    return pageResultFromOutcome(url, await fetchPage(url));
  } catch {
    return { url, status: "error", accessCondition: "fetch-error" };
  }
}

export async function checkPages(
  db: DatabaseConnection,
  actorId: string,
  input: CheckPagesInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
  fetchPage: PublicPageFetcher = fetchPublicPage,
) {
  const now = clock();
  const access = await authorizeOptimizationWrite(db, actorId, input.brandId, now);
  if ("error" in access) return access;
  const effectiveOwnerId = access.ownerId;

  const brands = new BrandDao(db);
  const brand = await brands.owned(effectiveOwnerId, input.brandId);
  if (!brand || brand.status !== "active") return denied("NOT_FOUND");
  if (input.urls.length < 1 || input.urls.length > 5) return denied("INVALID_INPUT");

  const dao = new OptimizationDao(db);
  if (input.taskId) {
    const task = await dao.getTask(effectiveOwnerId, input.brandId, input.taskId);
    if (!task) return denied("NOT_FOUND");
  }

  const fixtureByUrl = new Map((input.fixtures ?? []).map((item) => [item.url, item]));
  const inspectedPages: Array<ReturnType<typeof inspectPage>> = [];
  const restrictedDrafts: FindingDraft[] = [];

  for (const url of input.urls) {
    const fetchResult = await resolvePageFetch(url, fixtureByUrl.get(url), fetchPage);
    const inspected = inspectPage(fetchResult, now);
    inspectedPages.push(inspected);
    if (inspected.publicStatus === "restricted" || inspected.publicStatus === "pending_verification") {
      restrictedDrafts.push(
        pageCheckDraft(url, inspected.publicStatus, normalizeQuestionCluster(`page:${inspected.normalizedUrl}`)),
      );
    }
  }

  const stored = await db.transaction(async (tx) => {
    const txAccess = await authorizeOptimizationWrite(tx, actorId, input.brandId, now);
    if ("error" in txAccess) return txAccess;
    if (txAccess.ownerId !== effectiveOwnerId) return denied("NOT_FOUND");
    const txDao = new OptimizationDao(tx);
    if (input.taskId) {
      const task = await txDao.getTask(effectiveOwnerId, input.brandId, input.taskId);
      if (!task) return denied("NOT_FOUND");
    }

    const records = [];
    for (const inspected of inspectedPages) {
      const id = randomUUID();
      await txDao.insertPageCheck({
        id,
        brandId: input.brandId,
        ownerId: effectiveOwnerId,
        taskId: input.taskId ?? null,
        url: inspected.url,
        normalizedUrl: inspected.normalizedUrl,
        checkedAt: inspected.checkedAt,
        accessCondition: inspected.accessCondition,
        publicStatus: inspected.publicStatus,
        title: inspected.title,
        bodyExcerpt: inspected.bodyExcerpt,
        keyFactsJson: JSON.stringify(inspected.keyFacts),
        discoverabilityNotes: inspected.discoverabilityNotes,
        containsExecutableInstructions: inspected.containsExecutableInstructions,
        manualEvidenceRef: null,
        createdAt: now,
      });
      records.push({
        id,
        url: inspected.url,
        normalizedUrl: inspected.normalizedUrl,
        publicStatus: inspected.publicStatus,
        accessCondition: inspected.accessCondition,
        containsExecutableInstructions: inspected.containsExecutableInstructions === 1,
        discoverabilityNotes: inspected.discoverabilityNotes,
        title: inspected.title,
        bodyExcerpt: inspected.bodyExcerpt,
      });
    }

    const tasks = restrictedDrafts.length > 0
      ? await insertDraftTasks(tx, effectiveOwnerId, input.brandId, restrictedDrafts, now)
      : [];
    return { checks: records, tasks };
  });
  if ("error" in stored) return stored;
  if (restrictedDrafts.length > 0) await invalidateEvidenceOverview(effectiveOwnerId, input.brandId, cache ?? openCache());
  return stored;
}

export function isVerifiedPublication(pub: {
  status: string;
  effectiveAt: string | null;
  evidenceGrade: string | null;
}): boolean {
  return (pub.status === "verified_public" || pub.status === "verified_manual")
    && pub.effectiveAt !== null
    && (pub.evidenceGrade === "public" || pub.evidenceGrade === "manual");
}

export async function updateTask(
  db: DatabaseConnection,
  actorId: string,
  input: UpdateTaskInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  const now = clock();
  const result = await db.transaction(async (tx) => {
    const access = await authorizeOptimizationWrite(tx, actorId, input.brandId, now);
    if ("error" in access) return access;
    const effectiveOwnerId = access.ownerId;

    const brands = new BrandDao(tx);
    const brand = await brands.owned(effectiveOwnerId, input.brandId);
    if (!brand || brand.status !== "active") return denied("NOT_FOUND");

    const dao = new OptimizationDao(tx);
    const task = await dao.getTask(effectiveOwnerId, input.brandId, input.taskId);
    if (!task) return denied("NOT_FOUND");

    const next = { ...task, updatedAt: now };

    if (input.publicationId !== undefined) {
      if (input.publicationId === null) {
        next.publicationId = null;
      } else {
        const pub = await new ContentDao(tx).getPublicationById(input.publicationId);
        if (!pub || pub.ownerId !== effectiveOwnerId || pub.brandId !== input.brandId) {
          return denied("NOT_FOUND");
        }
        if (!isVerifiedPublication(pub) && input.publicationId !== task.publicationId) {
          return denied("INVALID_INPUT");
        }
        next.publicationId = pub.id;
      }
    }

    if (input.pageCheckId !== undefined) {
      if (input.pageCheckId === null) {
        next.pageCheckId = null;
      } else {
        const check = await dao.getPageCheck(effectiveOwnerId, input.brandId, input.pageCheckId);
        if (!check) return denied("NOT_FOUND");
        next.pageCheckId = check.id;
      }
    }

    if (input.manualRank != null) {
      if (!input.reorderReason) return denied("INVALID_INPUT");
      next.manualRank = input.manualRank;
      next.reorderReason = input.reorderReason;
    }

    if (input.completionNote) next.completionNote = input.completionNote;
    if (input.retestConclusion) next.retestConclusion = input.retestConclusion;

    if (input.status) {
      if (input.status === "dismissed") {
        if (!input.dismissReason) return denied("INVALID_INPUT");
        next.status = "dismissed";
        next.dismissReason = input.dismissReason;
      } else {
        next.status = input.status;
      }
    }

    if (next.status === "implemented" || next.status === "retest_pending" || next.status === "closed") {
      if (!next.completionNote && !next.publicationId && !next.pageCheckId) {
        return denied("INVALID_INPUT");
      }
    }

    await dao.updateTask(next);
    return { task: next, ownerId: effectiveOwnerId };
  });
  if ("error" in result) return result;
  await invalidateEvidenceOverview(result.ownerId, input.brandId, cache ?? openCache());
  return { task: result.task };
}

const batchOpPrefix = "opt-batch:";

export type BatchTaskItemResult =
  | {
      taskId: string;
      operationId: string;
      ok: true;
      idempotent: boolean;
      task: TaskRow;
    }
  | {
      taskId: string;
      operationId: string;
      ok: false;
      error: "NOT_FOUND" | "INVALID_INPUT" | "OPERATION_CONFLICT";
    };

function batchItemFingerprint(input: {
  brandId: string;
  taskId: string;
  status: BatchUpdateTasksInput["status"];
  completionNote?: string;
  dismissReason?: string;
  retestConclusion?: string;
}) {
  return createHash("sha256")
    .update(JSON.stringify({
      brandId: input.brandId,
      taskId: input.taskId,
      status: input.status,
      completionNote: input.completionNote ?? null,
      dismissReason: input.dismissReason ?? null,
      retestConclusion: input.retestConclusion ?? null,
    }))
    .digest("hex");
}

function dedupeSlotKey(task: Pick<TaskRow, "questionCluster" | "targetPage" | "gapType">) {
  return `${task.questionCluster}\0${task.targetPage}\0${task.gapType}`;
}

export async function batchUpdateTasks(
  db: DatabaseConnection,
  actorId: string,
  input: BatchUpdateTasksInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  const now = clock();
  const preflight = await authorizeOptimizationWrite(db, actorId, input.brandId, now);
  if ("error" in preflight) return preflight;

  const result = await db.transaction(async (tx) => {
    const txDao = new OptimizationDao(tx);
    const lockedBrand = await txDao.lockBrandForTaskWrite(input.brandId);
    if (!lockedBrand) return denied("NOT_FOUND");

    // Re-verify brand write permission after acquiring the brand row lock and preserve original ownerId.
    const txAccess = await authorizeOptimizationWrite(tx, actorId, input.brandId, now);
    if ("error" in txAccess) return txAccess;
    if (
      lockedBrand.frozenAt !== null
      || lockedBrand.status !== "active"
      || txAccess.ownerId !== lockedBrand.ownerId
    ) {
      return denied("NOT_FOUND");
    }
    const effectiveOwnerId = lockedBrand.ownerId;

    const taskIds = input.items.map((item) => item.taskId);
    const opKeys = input.items.map((item) => `${batchOpPrefix}${item.operationId}`);
    const [lockedTasks, existingOps] = await Promise.all([
      txDao.lockTasksByIds(effectiveOwnerId, input.brandId, taskIds),
      txDao.readBatchOperations(effectiveOwnerId, opKeys),
    ]);

    const taskById = new Map(lockedTasks.map((task) => [task.id, task]));
    const opByKey = new Map(existingOps.map((op) => [op.operationId, op]));

    const targetIsOpen = isOpenTaskStatus(input.status);
    const reopenCandidates = targetIsOpen
      ? [...new Set(lockedTasks.filter((task) => !isOpenTaskStatus(task.status)).map((task) => task.questionCluster))]
      : [];
    const existingOpenSlots = reopenCandidates.length > 0
      ? await txDao.listOpenDedupeSlots(effectiveOwnerId, input.brandId, reopenCandidates)
      : [];
    const occupiedOpenSlotOwner = new Map<string, string>(
      existingOpenSlots.map((slot) => [dedupeSlotKey(slot), slot.id]),
    );

    const results: BatchTaskItemResult[] = [];
    const tasksToUpdate: TaskRow[] = [];
    const opRecords: Array<{
      ownerId: string;
      operationId: string;
      fingerprint: string;
      result: string;
      createdAt: string;
      scope: string;
    }> = [];

    for (const item of input.items) {
      const opKey = `${batchOpPrefix}${item.operationId}`;
      const fingerprint = batchItemFingerprint({
        brandId: input.brandId,
        taskId: item.taskId,
        status: input.status,
        completionNote: input.completionNote,
        dismissReason: input.dismissReason,
        retestConclusion: input.retestConclusion,
      });

      const stored = opByKey.get(opKey);
      if (stored) {
        if (stored.fingerprint !== fingerprint) {
          results.push({
            taskId: item.taskId,
            operationId: item.operationId,
            ok: false,
            error: "OPERATION_CONFLICT",
          });
          continue;
        }
        try {
          const parsed = JSON.parse(stored.result) as { task: TaskRow };
          results.push({
            taskId: item.taskId,
            operationId: item.operationId,
            ok: true,
            idempotent: true,
            task: parsed.task,
          });
          continue;
        } catch {
          results.push({
            taskId: item.taskId,
            operationId: item.operationId,
            ok: false,
            error: "OPERATION_CONFLICT",
          });
          continue;
        }
      }

      const task = taskById.get(item.taskId);
      if (!task) {
        results.push({
          taskId: item.taskId,
          operationId: item.operationId,
          ok: false,
          error: "NOT_FOUND",
        });
        continue;
      }

      if (input.status === "dismissed" && !input.dismissReason) {
        results.push({
          taskId: item.taskId,
          operationId: item.operationId,
          ok: false,
          error: "INVALID_INPUT",
        });
        continue;
      }

      if (
        (input.status === "implemented" || input.status === "retest_pending" || input.status === "closed")
        && !input.completionNote
        && !task.completionNote
        && !task.publicationId
        && !task.pageCheckId
      ) {
        results.push({
          taskId: item.taskId,
          operationId: item.operationId,
          ok: false,
          error: "INVALID_INPUT",
        });
        continue;
      }

      if (targetIsOpen && !isOpenTaskStatus(task.status)) {
        const slot = dedupeSlotKey(task);
        const ownerTaskId = occupiedOpenSlotOwner.get(slot);
        if (ownerTaskId && ownerTaskId !== task.id) {
          results.push({
            taskId: item.taskId,
            operationId: item.operationId,
            ok: false,
            error: "OPERATION_CONFLICT",
          });
          continue;
        }
        occupiedOpenSlotOwner.set(slot, task.id);
      }

      const nextTask: TaskRow = {
        ...task,
        status: input.status,
        completionNote: input.completionNote ?? task.completionNote,
        dismissReason: input.dismissReason ?? task.dismissReason,
        retestConclusion: input.retestConclusion ?? task.retestConclusion,
        updatedAt: now,
      };
      tasksToUpdate.push(nextTask);
      opRecords.push({
        ownerId: effectiveOwnerId,
        operationId: opKey,
        fingerprint,
        result: JSON.stringify({ task: nextTask }),
        createdAt: now,
        scope: input.brandId,
      });
      results.push({
        taskId: item.taskId,
        operationId: item.operationId,
        ok: true,
        idempotent: false,
        task: nextTask,
      });
    }

    if (tasksToUpdate.length > 0) {
      await txDao.batchUpdateTasks({
        ownerId: effectiveOwnerId,
        brandId: input.brandId,
        taskIds: tasksToUpdate.map((task) => task.id),
        status: input.status,
        completionNote: input.completionNote ?? null,
        dismissReason: input.dismissReason ?? null,
        retestConclusion: input.retestConclusion ?? null,
        updatedAt: now,
      });
      await txDao.recordBatchOperations(opRecords);
    }

    return {
      ownerId: effectiveOwnerId,
      updatedCount: tasksToUpdate.length,
      results,
    };
  });

  if ("error" in result) return result;
  if (result.updatedCount > 0) {
    await invalidateEvidenceOverview(result.ownerId, input.brandId, cache ?? openCache());
  }
  const succeeded = result.results.filter((item) => item.ok).length;
  return {
    total: input.items.length,
    succeeded,
    failed: input.items.length - succeeded,
    results: result.results,
  };
}

export async function listPrioritizedTasks(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
  limit = 20,
  filter: Partial<OptimizationListFilter> = {},
) {
  if (!brandIdSchema.safeParse(brandId).success) return denied("NOT_FOUND");
  const access = await authorizeBrandViewer(db, actorId, brandId);
  if (!access) return denied("NOT_FOUND");

  const normalizedFilter: OptimizationListFilter = {
    q: filter.q?.trim().slice(0, 200) ?? "",
    status: filter.status ?? "open",
    priority: filter.priority ?? "",
    cluster: filter.cluster?.trim().slice(0, 128) ?? "",
  };

  const dao = new OptimizationDao(db);
  const { items, totalCount, clusters } = await dao.listFilteredTasksWithFindings({
    ownerId: access.ownerId,
    brandId,
    filter: normalizedFilter,
    limit,
  });

  return {
    tasks: items.map((item) => ({
      ...item.task,
      businessImportance: item.businessImportance,
      verifiedEvidence: item.verifiedEvidence,
      estimatedEffort: item.estimatedEffort,
      problemStatement: item.problemStatement,
      questionText: item.questionText,
    })),
    totalCount,
    clusters,
  };
}

/** Use the original answer already authorized by readObservation, including its effective owner. */
export async function listTasksForObservation(
  db: QueryConnection,
  observation: Pick<ObservationRow, "ownerId" | "brandId" | "id">,
) {
  return new OptimizationDao(db).listTasksForObservation(observation.ownerId, observation.brandId, observation.id);
}

export async function readTaskDetail(
  db: DatabaseConnection,
  actorId: string,
  taskId: string,
) {
  const dao = new OptimizationDao(db);
  const identity = await dao.taskIdentity(taskId);
  if (!identity) return denied("NOT_FOUND");
  const access = await authorizeBrandViewer(db, actorId, identity.brandId);
  if (!access || access.ownerId !== identity.ownerId) return denied("NOT_FOUND");
  const task = await dao.getTask(access.ownerId, identity.brandId, taskId);
  if (!task) return denied("NOT_FOUND");
  const contentDao = new ContentDao(db);
  const [rows, checks, linkedPublication, linkedPageCheck] = await Promise.all([
    dao.listFindingsForTask(task),
    dao.listPageChecks(access.ownerId, task.brandId, task.id),
    task.publicationId ? contentDao.getPublicationWithTitle(access.ownerId, task.brandId, task.publicationId) : null,
    task.pageCheckId ? dao.getPageCheck(access.ownerId, task.brandId, task.pageCheckId) : null,
  ]);
  const originalAnswerIds = new Set<string>();
  const canOpenAnswer = canReadOriginalAnswer(access.role, access.isPlatformAdmin);
  const findings = rows.map(({ originalAnswerId, ...finding }) => {
    if (canOpenAnswer && originalAnswerId) originalAnswerIds.add(originalAnswerId);
    return finding;
  });
  return { task, findings, checks, originalAnswerIds, linkedPublication, linkedPageCheck };
}

export async function readTaskEvidenceOptions(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
) {
  const [verifiedPublications, brandPageChecks] = await Promise.all([
    new ContentDao(db).listVerifiedPublicationsWithTitleForBrand(ownerId, brandId, 50),
    new OptimizationDao(db).listPageChecks(ownerId, brandId),
  ]);
  return { verifiedPublications, brandPageChecks };
}
