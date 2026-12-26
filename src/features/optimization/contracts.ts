import { z } from "zod";
import { brandIdSchema } from "../brands/contracts.ts";

export const gapTypes = [
  "fact_error",
  "name_confusion",
  "key_content_missing",
  "page_unreadable",
  "citation_gap",
  "needs_evidence",
] as const;
export const gapTypeSchema = z.enum(gapTypes);
export type GapType = z.infer<typeof gapTypeSchema>;

export const assumptionLevels = ["observed_absence", "verified", "pending"] as const;
export const assumptionLevelSchema = z.enum(assumptionLevels);

export const taskStatuses = [
  "todo",
  "doing",
  "blocked",
  "implemented",
  "retest_pending",
  "closed",
  "dismissed",
] as const;
export const taskStatusSchema = z.enum(taskStatuses);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const priorityBuckets = ["urgent", "normal"] as const;
export const priorityBucketSchema = z.enum(priorityBuckets);

export const pagePublicStatuses = [
  "reachable",
  "restricted",
  "pending_verification",
  "not_applicable",
] as const;
export const pagePublicStatusSchema = z.enum(pagePublicStatuses);

export const optimizationErrors = {
  SESSION_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  OPERATION_CONFLICT: 409,
  SERVICE_UNAVAILABLE: 503,
  AI_UNAVAILABLE: 503,
  INVALID_MODEL_OUTPUT: 422,
  AI_FAILED: 502,
  DRAFT_CONFLICT: 409,
} as const;
export type OptimizationError = keyof typeof optimizationErrors;

export const generateFromEvidenceSchema = z.strictObject({
  action: z.literal("generate-from-evidence"),
  brandId: brandIdSchema,
  operationId: brandIdSchema,
  observationId: brandIdSchema,
  businessImportance: z.int().min(1).max(3).default(2),
});
export type GenerateFromEvidenceInput = z.infer<typeof generateFromEvidenceSchema>;

const pageFixtureSchema = z.strictObject({
  url: z.string().url().max(2000),
  status: z.enum(["ok", "restricted", "error"]),
  title: z.string().max(500).optional(),
  body: z.string().max(20_000).optional(),
  accessCondition: z.string().max(500).optional(),
});

export const checkPagesSchema = z.strictObject({
  action: z.literal("check-pages"),
  brandId: brandIdSchema,
  operationId: brandIdSchema,
  taskId: brandIdSchema.nullable().optional(),
  urls: z.array(z.string().url().max(2000)).min(1).max(5),
  /** Isolated acceptance only; never used for production claims. */
  fixtures: z.array(pageFixtureSchema).max(5).optional(),
});
export type CheckPagesInput = z.infer<typeof checkPagesSchema>;

export const updateTaskSchema = z.strictObject({
  action: z.literal("update-task"),
  brandId: brandIdSchema,
  taskId: brandIdSchema,
  operationId: brandIdSchema,
  status: taskStatusSchema.optional(),
  completionNote: z.string().min(1).max(2000).optional(),
  dismissReason: z.string().min(1).max(1000).optional(),
  retestConclusion: z.string().min(1).max(2000).optional(),
  manualRank: z.int().positive().optional(),
  reorderReason: z.string().min(1).max(1000).optional(),
  publicationId: brandIdSchema.nullable().optional(),
  pageCheckId: brandIdSchema.nullable().optional(),
});
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const actionDraftStatuses = ["draft", "confirmed", "dismissed"] as const;
export const actionDraftStatusSchema = z.enum(actionDraftStatuses);

export const draftFromEvidenceSchema = z.strictObject({
  action: z.literal("draft-from-evidence"),
  brandId: brandIdSchema,
  operationId: brandIdSchema,
  evidenceIds: z.array(brandIdSchema).min(1).max(5),
});
export type DraftFromEvidenceInput = z.infer<typeof draftFromEvidenceSchema>;

export const confirmActionDraftSchema = z.strictObject({
  action: z.literal("confirm-action-draft"),
  brandId: brandIdSchema,
  draftId: brandIdSchema,
  operationId: brandIdSchema,
  observedGap: z.string().trim().min(1).max(500).optional(),
  hypothesis: z.string().trim().min(1).max(500).optional(),
});
export type ConfirmActionDraftInput = z.infer<typeof confirmActionDraftSchema>;

export const dismissActionDraftSchema = z.strictObject({
  action: z.literal("dismiss-action-draft"),
  brandId: brandIdSchema,
  draftId: brandIdSchema,
  operationId: brandIdSchema,
});
export type DismissActionDraftInput = z.infer<typeof dismissActionDraftSchema>;

export const batchUpdateTaskItemSchema = z.strictObject({
  taskId: brandIdSchema,
  operationId: brandIdSchema,
});
export type BatchUpdateTaskItemInput = z.infer<typeof batchUpdateTaskItemSchema>;

export const batchUpdateTasksSchema = z.strictObject({
  action: z.literal("batch-update-tasks"),
  brandId: brandIdSchema,
  items: z.array(batchUpdateTaskItemSchema).min(1).max(50),
  status: taskStatusSchema,
  completionNote: z.string().trim().min(1).max(2000).optional(),
  dismissReason: z.string().trim().min(1).max(1000).optional(),
  retestConclusion: z.string().trim().min(1).max(2000).optional(),
}).superRefine((value, ctx) => {
  const seenTasks = new Set<string>();
  const seenOps = new Set<string>();
  for (const item of value.items) {
    if (seenTasks.has(item.taskId)) {
      ctx.addIssue({ code: "custom", message: "Duplicate taskId in batch", path: ["items"] });
      return;
    }
    if (seenOps.has(item.operationId)) {
      ctx.addIssue({ code: "custom", message: "Duplicate operationId in batch", path: ["items"] });
      return;
    }
    seenTasks.add(item.taskId);
    seenOps.add(item.operationId);
  }
});
export type BatchUpdateTasksInput = z.infer<typeof batchUpdateTasksSchema>;

export const optimizationWriteSchema = z.discriminatedUnion("action", [
  generateFromEvidenceSchema,
  checkPagesSchema,
  updateTaskSchema,
  batchUpdateTasksSchema,
  draftFromEvidenceSchema,
  confirmActionDraftSchema,
  dismissActionDraftSchema,
]);
export type OptimizationWriteInput = z.infer<typeof optimizationWriteSchema>;

export const listTasksQuerySchema = z.strictObject({
  brandId: brandIdSchema,
  q: z.string().trim().max(200).optional(),
  status: z.enum(["open", "all", ...taskStatuses]).optional(),
  priority: priorityBucketSchema.optional(),
  cluster: z.string().trim().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
