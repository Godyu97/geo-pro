import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { queryWithParameters, type DatabaseConnection, type QueryConnection } from "../../lib/db/connection.ts";
import { BrandDao } from "../brands/dao.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import type { ReportError, WindowSample } from "./contracts.ts";
import { reportIntentSchema, reportTrackSchema } from "./contracts.ts";
import { ReportDao } from "./dao.ts";
import {
  authorizeReportWrite,
  generateReport,
  publicationEffect,
  readSnapshot,
  replayGeneratedSnapshot,
  replayRevision,
  requestRetest,
  reviseReport,
  type SnapshotStorageOptions,
} from "./commands.ts";
import { computeD7DueAt, isD7WindowNotDue, resolveLoopGate } from "./rules.ts";
import { loadSnapshotComparisons, snapshotGrade } from "./snapshot-comparisons.ts";
import { readFrozenSnapshotWindows } from "./snapshot-membership.ts";
import { inspectWindowBounds, orderedWindowBounds, readSavedComparison, readSavedWindows, windowObservationsQuery, windowSampleLimit, type SavedWindows, type WindowRangeError } from "./window-observations.ts";

const day = z.iso.date();
const localeSchema = z.enum(["zh-CN", "en"]).default("zh-CN");

export const savedComparisonPreviewSchema = z.strictObject({
  brandId: brandIdSchema,
  intent: reportIntentSchema,
  track: reportTrackSchema,
  timezone: z.string().min(1).max(80),
  beforeStart: day,
  beforeEnd: day,
  afterStart: day,
  afterEnd: day,
  publicationId: brandIdSchema.optional(),
});
type SavedComparisonPreviewInput = z.infer<typeof savedComparisonPreviewSchema>;

export const savedComparisonSchema = savedComparisonPreviewSchema.extend({
  operationId: z.string().uuid(),
  locale: localeSchema,
});
export type SavedComparisonInput = z.infer<typeof savedComparisonSchema>;

export const savedReminderSchema = z.strictObject({
  brandId: brandIdSchema,
  operationId: z.string().uuid(),
  track: reportTrackSchema,
  timezone: z.string().min(1).max(80),
  publicationId: brandIdSchema.optional(),
  locale: localeSchema,
});
export type SavedReminderInput = z.infer<typeof savedReminderSchema>;

export const savedGenerateSchema = z.strictObject({
  brandId: brandIdSchema,
  operationId: z.string().uuid(),
  retestId: z.string().uuid(),
  locale: localeSchema,
});
export type SavedGenerateInput = z.infer<typeof savedGenerateSchema>;

export const savedReviseSchema = z.strictObject({
  brandId: brandIdSchema,
  operationId: z.string().uuid(),
  snapshotId: z.string().uuid(),
  locale: localeSchema,
});
export type SavedReviseInput = z.infer<typeof savedReviseSchema>;

type Clock = () => string;

function carrier(track: WindowSample["track"], entityVersion: number, observationId: string): WindowSample {
  return {
    observationId,
    queryId: observationId,
    queryVersion: "saved",
    track,
    channelVersion: "saved",
    protocolVersion: "saved",
    analysisRuleVersion: "saved",
    region: "CN",
    entityVersion,
    judgable: false,
    numerator: 0,
    denominator: 0,
  };
}

async function ownedBrand(db: QueryConnection, ownerId: string, brandId: string) {
  return new BrandDao(db).owned(ownerId, brandId);
}

async function idsInWindow(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  track: string,
  window: { start: number; endExclusive: number },
) {
  const query = windowObservationsQuery(ownerId, brandId, track,
    new Date(window.start).toISOString(), new Date(window.endExclusive).toISOString());
  const loaded = await queryWithParameters(db, query.sql, query.values);
  return z.array(z.object({ id: z.string() })).parse(loaded).map((row) => row.id);
}

async function windowIds(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  track: string,
  timezone: string,
  windows: SavedWindows,
  effectiveAt?: string | null,
) {
  const bounds = orderedWindowBounds(windows, timezone, effectiveAt);
  if (bounds.error) return { error: bounds.error };
  const [beforeIds, afterIds] = await Promise.all([
    idsInWindow(db, ownerId, brandId, track, bounds.before),
    idsInWindow(db, ownerId, brandId, track, bounds.after),
  ]);
  if (beforeIds.length === 0 || afterIds.length === 0) {
    return { error: "WINDOWS_MISSING_ANSWERS" as const };
  }
  if (beforeIds.length > windowSampleLimit || afterIds.length > windowSampleLimit) {
    return { error: "INVALID_INPUT" as const };
  }
  return { beforeIds, afterIds };
}

async function comparisonRange(db: QueryConnection, ownerId: string, input: SavedComparisonPreviewInput) {
  const publication = await publicationEffect(db, ownerId, input.brandId, input.publicationId);
  if (publication.error) return { error: publication.error };
  const windows: SavedWindows = {
    before: { start: input.beforeStart, endExclusive: input.beforeEnd },
    after: { start: input.afterStart, endExclusive: input.afterEnd },
  };
  const gate = resolveLoopGate({ requestedIntent: input.intent, effectiveAt: publication.effectiveAt });
  const effectiveAt = gate.allowedIntent === "business_loop" ? publication.effectiveAt : undefined;
  return { publication, windows, gate, effectiveAt };
}

type WindowBounds = Exclude<ReturnType<typeof inspectWindowBounds>, { error: string }>;
export type SavedWindowPreview = { error: WindowRangeError } | { overLimit: true } | { count: number };
export type SavedComparisonPreview =
  | { error: "FORBIDDEN" | "NOT_FOUND" | "INVALID_INPUT" | "WINDOWS_NOT_ORDERED" | "SERVICE_UNAVAILABLE" }
  | { before: SavedWindowPreview; after: SavedWindowPreview };

export async function previewSavedComparison(
  db: QueryConnection,
  actorId: string,
  input: SavedComparisonPreviewInput,
): Promise<SavedComparisonPreview> {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error };
  const range = await comparisonRange(db, access.ownerId, input);
  if (range.error) return { error: range.error };
  const bounds = inspectWindowBounds(range.windows, input.timezone, range.effectiveAt);
  if ("error" in bounds) return bounds;
  const summarize = async (window: WindowBounds["before"]): Promise<SavedWindowPreview> => {
    if ("error" in window) return window;
    const ids = await idsInWindow(db, access.ownerId, input.brandId, input.track, window);
    return ids.length > windowSampleLimit ? { overLimit: true as const } : { count: ids.length };
  };
  const [before, after] = await Promise.all([summarize(bounds.before), summarize(bounds.after)]);
  return { before, after };
}

export async function requestSavedComparison(
  db: DatabaseConnection,
  actorId: string,
  input: SavedComparisonInput,
  clock: Clock = () => new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
) {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error as ReportError };
  const ownerId = access.ownerId;
  const brand = await ownedBrand(db, ownerId, input.brandId);
  if (!brand) return { error: "NOT_FOUND" as ReportError };
  const dao = new ReportDao(db);
  const existing = await dao.findRetestByOperation(input.brandId, input.operationId);
  if (existing) {
    const saved = readSavedComparison(existing.comparisonJson);
    if (existing.kind === "d7_reminder") return { error: "CONFLICT" as ReportError };
    const grade = saved?.grade ?? (await dao.findCreatedSnapshotForRetest(ownerId, existing.id))?.grade;
    return {
      retest: existing,
      comparison: null,
      grade,
      loopCompleted: resolveLoopGate({
        requestedIntent: existing.intent, effectiveAt: existing.effectiveAt, grade,
      }).loopCompleted,
      downgraded: input.intent === "business_loop" && existing.intent === "diagnostic",
      reused: true,
    };
  }

  const range = await comparisonRange(db, ownerId, input);
  if (range.error) return { error: range.error };
  const { publication, windows, gate, effectiveAt } = range;
  const bounds = orderedWindowBounds(windows, input.timezone, effectiveAt);
  if (bounds.error) return { error: bounds.error };
  const now = clock();
  if (gate.allowedIntent === "business_loop" && isD7WindowNotDue({
    effectiveAt,
    timezone: input.timezone,
    afterEndExclusiveMs: bounds.after.endExclusive,
    nowIso: now,
  })) {
    return { error: "WINDOW_NOT_DUE" as ReportError };
  }
  const ids = await windowIds(
    db, ownerId, input.brandId, input.track, input.timezone, windows, effectiveAt,
  );
  if ("error" in ids) return { error: ids.error };

  const scope = { track: input.track, entityVersion: brand.entityVersion, timezone: input.timezone };
  let metrics: Awaited<ReturnType<typeof loadSnapshotComparisons>>;
  try {
    metrics = await loadSnapshotComparisons(db, ownerId, input.brandId, {
      before: { ...windows.before, samples: ids.beforeIds.map((id) => carrier(input.track, brand.entityVersion, id)) },
      after: { ...windows.after, samples: ids.afterIds.map((id) => carrier(input.track, brand.entityVersion, id)) },
    }, scope);
  } catch {
    console.error("report-comparison-read-failed", { brandId: input.brandId });
    return { error: "SERVICE_UNAVAILABLE" as ReportError };
  }

  const grade = snapshotGrade(metrics);
  const result = resolveLoopGate({ requestedIntent: input.intent, effectiveAt: publication.effectiveAt, grade });
  const comparison = metrics.comparisons.recommendation_rate.result;
  const retestId = randomUUID();
  await dao.insertRetest({
    id: retestId,
    brandId: input.brandId,
    ownerId,
    kind: gate.allowedIntent === "diagnostic" ? "diagnostic" : "exploratory",
    status: grade === "incomparable" ? "inconclusive" : "completed",
    intent: gate.allowedIntent,
    track: input.track,
    timezone: input.timezone,
    entityVersion: brand.entityVersion,
    beforeRunId: null,
    afterRunId: null,
    publicationId: publication.effectiveAt ? publication.publicationId : null,
    effectiveAt: publication.effectiveAt,
    operationId: input.operationId,
    comparisonJson: JSON.stringify({ source: "saved-observations", windows, grade, comparison }),
    blockReason: result.reason,
    createdAt: now,
    updatedAt: now,
  });
  const retest = await dao.findRetest(ownerId, retestId);
  if (!retest) return { error: "SERVICE_UNAVAILABLE" as ReportError };
  return {
    retest,
    comparison,
    grade,
    loopCompleted: result.loopCompleted,
    downgraded: input.intent === "business_loop" && gate.allowedIntent === "diagnostic",
    reused: false,
  };
}

export async function requestSavedReminder(
  db: QueryConnection,
  actorId: string,
  input: SavedReminderInput,
  clock?: Clock,
) {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error as ReportError };
  const ownerId = access.ownerId;
  const brand = await ownedBrand(db, ownerId, input.brandId);
  if (!brand) return { error: "NOT_FOUND" as ReportError };
  return requestRetest(db, actorId, {
    action: "request-retest",
    brandId: input.brandId,
    operationId: input.operationId,
    kind: "d7_reminder",
    intent: "business_loop",
    track: input.track,
    timezone: input.timezone,
    entityVersion: brand.entityVersion,
    before: {
      start: "1970-01-01",
      endExclusive: "1970-01-02",
      samples: [carrier(input.track, brand.entityVersion, "00000000-0000-4000-8000-000000000000")],
    },
    publicationId: input.publicationId,
    locale: input.locale,
    metric: "recommendation_rate",
  }, clock);
}

async function brandName(db: QueryConnection, ownerId: string, brandId: string, fallback: string) {
  const version = await new BrandDao(db).version(ownerId, brandId);
  return version?.fields.name || fallback;
}

export async function generateSavedSnapshot(
  db: DatabaseConnection,
  actorId: string,
  input: SavedGenerateInput,
  clock?: Clock,
  options: SnapshotStorageOptions = {},
) {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error as ReportError };
  const ownerId = access.ownerId;
  const brand = await ownedBrand(db, ownerId, input.brandId);
  if (!brand) return { error: "NOT_FOUND" as ReportError };
  const dao = new ReportDao(db);
  const retest = await dao.findRetest(ownerId, input.retestId);
  if (!retest || retest.brandId !== input.brandId) return { error: "NOT_FOUND" as ReportError };
  const existing = await dao.findSnapshotByOperation(input.brandId, input.operationId);
  if (existing) return replayGeneratedSnapshot(existing, retest.id);
  if (retest.kind === "d7_reminder") {
    const now = (clock ?? (() => new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z")))();
    if (retest.effectiveAt && !computeD7DueAt(retest.effectiveAt, retest.timezone, now).due) {
      return { error: "WINDOW_NOT_DUE" as ReportError };
    }
    return { error: "CONFLICT" as ReportError };
  }
  if (retest.status !== "completed" && retest.status !== "inconclusive") {
    return { error: "CONFLICT" as ReportError };
  }
  if (await dao.findCreatedSnapshotForRetest(ownerId, retest.id)) return { error: "CONFLICT" as ReportError };
  const windows = readSavedWindows(retest.comparisonJson);
  if (!windows) return { error: "INVALID_INPUT" as ReportError };
  const ids = await windowIds(db, ownerId, input.brandId, retest.track, retest.timezone, windows);
  if ("error" in ids) return { error: ids.error };
  const effectiveAt = z.iso.datetime({ precision: 3 }).safeParse(retest.effectiveAt).success ? retest.effectiveAt ?? undefined : undefined;
  return generateReport(db, actorId, {
    action: "generate-report",
    brandId: input.brandId,
    operationId: input.operationId,
    retestId: retest.id,
    before: {
      ...windows.before,
      samples: ids.beforeIds.map((id) => carrier(retest.track, retest.entityVersion, id)),
    },
    after: {
      ...windows.after,
      samples: ids.afterIds.map((id) => carrier(retest.track, retest.entityVersion, id)),
    },
    ...(retest.intent === "business_loop" && retest.publicationId && effectiveAt
      ? { publicationId: retest.publicationId, effectiveAt }
      : {}),
    locale: input.locale,
    metric: "recommendation_rate",
    brandName: await brandName(db, ownerId, input.brandId, brand.id),
  }, clock, options, { before: ids.beforeIds, after: ids.afterIds });
}

export async function reviseSavedSnapshot(
  db: DatabaseConnection,
  actorId: string,
  input: SavedReviseInput,
  clock?: Clock,
  options: SnapshotStorageOptions = {},
) {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error as ReportError };
  const ownerId = access.ownerId;
  const brand = await ownedBrand(db, ownerId, input.brandId);
  if (!brand) return { error: "NOT_FOUND" as ReportError };
  const dao = new ReportDao(db);
  const current = await dao.findSnapshot(ownerId, input.snapshotId);
  if (!current || current.brandId !== input.brandId) return { error: "NOT_FOUND" as ReportError };
  const existing = await dao.findSnapshotByOperation(input.brandId, input.operationId);
  if (existing) return existing.predecessorId === current.id
    ? replayRevision(existing)
    : { error: "CONFLICT" as ReportError };
  if (current.status !== "created") return { error: "CONFLICT" as ReportError };
  const retest = await dao.findRetest(ownerId, current.retestId);
  if (!retest || retest.brandId !== input.brandId) return { error: "NOT_FOUND" as ReportError };
  const opened = await readSnapshot(db, actorId, current.id, options);
  if ("error" in opened) return opened;
  let frozen: Awaited<ReturnType<typeof readFrozenSnapshotWindows>>;
  try {
    frozen = await readFrozenSnapshotWindows(db, ownerId, input.brandId, opened.json, current.timezone);
  } catch {
    console.error("report-membership-read-failed", { brandId: input.brandId });
    return { error: "SERVICE_UNAVAILABLE" as ReportError };
  }
  if (!frozen) return { error: "SNAPSHOT_MEMBERSHIP_UNAVAILABLE" as ReportError };
  const { windows, ids } = frozen;
  return reviseReport(db, actorId, {
    action: "revise-report",
    brandId: input.brandId,
    operationId: input.operationId,
    snapshotId: current.id,
    before: {
      ...windows.before,
      samples: ids.before.map((id) => carrier(retest.track, current.entityVersion, id)),
    },
    after: {
      ...windows.after,
      samples: ids.after.map((id) => carrier(retest.track, current.entityVersion, id)),
    },
    locale: input.locale,
    metric: "recommendation_rate",
    brandName: await brandName(db, ownerId, input.brandId, brand.id),
    note: "analysis-label-correction",
  }, clock, options, { ids, json: opened.json });
}
