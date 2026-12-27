import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { createObjectStorage } from "../../lib/storage/index.ts";
import { LeadFeedbackDao } from "../business-feedback/feedback-dao.ts";
import { LeadQualityDao } from "../business-feedback/quality-dao.ts";
import { isTimeZone } from "../sampling-plans/due-window.ts";
import { BrandDao } from "../brands/dao.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import type { PublicationStatus } from "../content/contracts.ts";
import { ContentDao, type PublicationRow } from "../content/dao.ts";
import { CrawlerObservationDao } from "../data-connections/crawler-dao.ts";
import { canReadOriginalAnswer } from "../evidence/commands.ts";
import { authorizeBrandActor, authorizeBrandViewer, workspaceBrandViewer, type BrandReadScope, type BrandScope } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { saveStoredObject, type ObjectStorageClient } from "../stored-objects/commands.ts";
import { MAX_STORED_OBJECT_BYTES } from "../stored-objects/contracts.ts";
import { loadBrandObjectsByIds, markObjectFailed } from "../stored-objects/dao.ts";
import type {
  GenerateReportInput,
  ReportDecisionAction,
  ReportError,
  RequestRetestInput,
  ReviseReportInput,
  SaveReportDecisionInput,
} from "./contracts.ts";
import { ReportDao, type ReportDecisionRow, type ReportRetestRow, type ReportSnapshotRow, type ReportTodoRow } from "./dao.ts";
import {
  snapshotCostSchema,
  snapshotLaborSchema,
  summarizeCostGroups,
  unrecordedLabor,
  type CostWindows,
  type SnapshotCost,
  type SnapshotLabor,
} from "./cost.ts";
import { compareWindows, computeD7DueAt, isD7WindowNotDue, matchesD7TodoSettlement, resolveLoopGate, type D7SnapshotSettlementCandidate } from "./rules.ts";
import { readSnapshotBusiness, summarizeBusinessFeedback, type SnapshotBusinessView } from "./business-feedback.ts";
import { readExecution, readMetricConclusions, readVisits, type ExecutionReading, type FrozenPublication, type MetricConclusion, type VisitReading } from "./reading.ts";
import { buildSnapshotDocument, fingerprintBytes, renderSnapshotHtml } from "./snapshot.ts";
import { loadSnapshotComparisons, snapshotGrade, snapshotMetrics, type SnapshotMetric } from "./snapshot-comparisons.ts";
import { readFrozenSnapshotWindows, snapshotMembershipSchema, type SnapshotMembership } from "./snapshot-membership.ts";
import { resolveSnapshotSamples, snapshotQuestionCounts, type SnapshotSampleSelection } from "./snapshot-samples.ts";
import { extractComparisonSummaryData, type ComparisonSummaryData, type SnapshotSummaryInput } from "./summary-export.ts";
import { orderedWindowBounds, readSavedWindows, readTodoProgress, suggestPublicationWindows, type SavedWindows } from "./window-observations.ts";

type Clock = () => string;
const defaultClock: Clock = () => new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z");
const decisionClock: Clock = () => new Date().toISOString();

export async function publicationEffect(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  publicationId: string | undefined,
) {
  if (!publicationId) return { publicationId: null, effectiveAt: null, status: null };
  const row = await new ContentDao(db).getPublication(ownerId, publicationId);
  if (!row || row.brandId !== brandId) return { error: "NOT_FOUND" as const };
  const verified = (row.status === "verified_public" && row.evidenceGrade === "public")
    || (row.status === "verified_manual" && row.evidenceGrade === "manual");
  return { publicationId: row.id, effectiveAt: verified ? row.effectiveAt : null, status: row.status };
}

async function requireOwnedBrand(db: QueryConnection, ownerId: string, brandId: string) {
  const brand = await new BrandDao(db).owned(ownerId, brandId);
  if (!brand) return null;
  return brand;
}

export async function authorizeReportWrite(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
): Promise<BrandScope | { error: "FORBIDDEN" | "NOT_FOUND" }> {
  const write = await authorizeBrandActor(db, actorId, brandId, "write", now);
  if (write) return write;
  const read = await authorizeBrandActor(db, actorId, brandId, "read", now);
  if (read?.role === "read_only") return { error: "FORBIDDEN" };
  return { error: "NOT_FOUND" };
}

const reportHtmlName = "report.html";
const reportJsonName = "report.json";

export type SnapshotStorageOptions = {
  env?: Record<string, string | undefined>;
  storage?: ObjectStorageClient;
  now?: Date;
  connection?: QueryConnection;
};

function storageOptions(options: SnapshotStorageOptions) {
  return {
    ...(options.env ? { env: options.env } : {}),
    ...(options.storage ? { storage: options.storage } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.connection ? { connection: options.connection } : {}),
  };
}

type StoredReportFile = { ok: true; id: string; sha256: string } | { ok: false; error: ReportError };

async function storeReportFile(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  fileName: typeof reportHtmlName | typeof reportJsonName,
  contentType: "text/html" | "application/json",
  text: string,
  options: SnapshotStorageOptions,
): Promise<StoredReportFile> {
  const body = new TextEncoder().encode(text);
  if (body.byteLength < 1 || body.byteLength > MAX_STORED_OBJECT_BYTES) return { ok: false, error: "INVALID_INPUT" };
  const saved = await saveStoredObject(db, {
    actorId: ownerId,
    brandId,
    class: "report-snapshot",
    visibility: "internal",
    fileName,
    contentType,
    body,
  }, storageOptions(options));
  const sha256 = fingerprintBytes(text);
  if (!saved.ok) return { ok: false, error: saved.code === "failed" ? "SERVICE_UNAVAILABLE" : "INVALID_INPUT" };
  if (saved.class !== "report-snapshot" || saved.visibility !== "internal" || saved.fileName !== fileName
    || saved.contentType !== contentType || saved.byteSize !== body.byteLength || saved.sha256 !== sha256) {
    return { ok: false, error: "SERVICE_UNAVAILABLE" };
  }
  return { ok: true, id: saved.id, sha256 };
}

async function storeSnapshotPair(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  jsonText: string,
  htmlText: string,
  now: string,
  options: SnapshotStorageOptions,
) {
  const storedOptions = { ...options, now: options.now ?? new Date(now) };
  const html = await storeReportFile(db, ownerId, brandId, reportHtmlName, "text/html", htmlText, storedOptions);
  if (!html.ok) return html;
  const json = await storeReportFile(db, ownerId, brandId, reportJsonName, "application/json", jsonText, storedOptions);
  if (!json.ok) {
    await discardSnapshotFiles(db, ownerId, brandId, [html.id], options);
    return json;
  }
  if (html.id === json.id) return { ok: false as const, error: "SERVICE_UNAVAILABLE" as ReportError };
  return { ok: true as const, html, json };
}

async function discardSnapshotFiles(
  db: QueryConnection, ownerId: string, brandId: string, ids: string[], options: SnapshotStorageOptions,
) {
  try {
    const rows = await loadBrandObjectsByIds(db, ownerId, brandId, ids);
    const storage = options.storage ?? createObjectStorage(options.env ? { env: options.env } : {});
    for (const row of rows) {
      if (row.objectKey && await markObjectFailed(db, row.id, ownerId, "ready")) {
        await storage.deleteObject({ key: row.objectKey });
      }
    }
  } catch {
    console.error("report-snapshot-discard-failed", { brandId });
  }
}

function inlineSnapshot(row: ReportSnapshotRow) {
  return row.htmlObjectId === null && row.jsonObjectId === null;
}

async function loadWindowCost(db: QueryConnection, brandId: string, windows: CostWindows) {
  const groups = await new ReportDao(db).samplingCostGroups(brandId, windows);
  return { cost: summarizeCostGroups(groups), labor: unrecordedLabor };
}

async function loadBusinessFeedback(db: QueryConnection, ownerId: string, brandId: string) {
  const leads = await new LeadFeedbackDao(db).currentForBrand(ownerId, brandId);
  const primaryCounts = { referral: 0, self_report: 0, landing_page: 0, unknown: 0 };
  const leadFeedback = {
    disqualified_inquiries: 0,
    unknown_qualification: 0,
    won_inquiries: 0,
    followed_up_inquiries: 0,
    unknown_follow_up: 0,
    records: leads.flatMap(({ leadId, feedbackId }) => feedbackId ? [{ leadId, feedbackId }] : []),
  };
  let qualified = 0;
  for (const lead of leads) {
    primaryCounts[lead.primary] += 1;
    if (lead.status === "qualified") qualified += 1;
    else if (lead.status === "disqualified") leadFeedback.disqualified_inquiries += 1;
    else leadFeedback.unknown_qualification += 1;
    if (lead.outcome === "won") leadFeedback.won_inquiries += 1;
    if (lead.outcome === "contacted" || lead.outcome === "won" || lead.outcome === "lost") {
      leadFeedback.followed_up_inquiries += 1;
    }
    if (!lead.outcome || lead.outcome === "unknown") leadFeedback.unknown_follow_up += 1;
  }
  const rollup = await new LeadQualityDao(db).observationRollup(ownerId, brandId);
  const crawler = await new CrawlerObservationDao(db).brandRollup(ownerId, brandId);
  return summarizeBusinessFeedback({
    primaryCounts,
    qualified,
    leadFeedback,
    identifiedReferrals: rollup.identified,
    sessionDenominator: rollup.denominator > 0 ? rollup.denominator : null,
    observationCrawlerVisits: rollup.crawlerVisits,
    observationAnswerCitations: rollup.answerCitations,
    crawlerVisitCount: crawler.visits,
    crawlerAnswerCitations: crawler.citations,
  });
}

async function readComparisonEvidence(
  db: QueryConnection,
  ownerId: string,
  input: Pick<GenerateReportInput, "brandId" | "before" | "after">,
  scope: Parameters<typeof loadSnapshotComparisons>[4],
) {
  try {
    return await loadSnapshotComparisons(db, ownerId, input.brandId, input, scope);
  } catch {
    console.error("report-comparison-read-failed", { brandId: input.brandId });
    return null;
  }
}

type StoredSnapshotBody = { ok: true; html: string; json: string } | { ok: false; error: ReportError };

async function readStoredSnapshot(
  db: DatabaseConnection,
  ownerId: string,
  snapshot: ReportSnapshotRow,
  options: SnapshotStorageOptions,
): Promise<StoredSnapshotBody> {
  if (!snapshot.htmlObjectId || !snapshot.jsonObjectId || snapshot.htmlObjectId === snapshot.jsonObjectId) {
    return { ok: false, error: "NOT_FOUND" };
  }
  const rows = await loadBrandObjectsByIds(db, ownerId, snapshot.brandId, [snapshot.htmlObjectId, snapshot.jsonObjectId]);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const expected = [
    { id: snapshot.htmlObjectId, name: reportHtmlName, contentType: "text/html", sha256: snapshot.htmlSha256 },
    { id: snapshot.jsonObjectId, name: reportJsonName, contentType: "application/json", sha256: snapshot.jsonSha256 },
  ] as const;
  const storage = options.storage ?? createObjectStorage(options.env ? { env: options.env } : {});
  const files: Partial<Record<"report.html" | "report.json", string>> = {};
  for (const file of expected) {
    const row = byId.get(file.id);
    if (!row || row.status !== "ready" || row.class !== "report-snapshot" || row.visibility !== "internal"
      || row.immutable !== 1 || row.fileName !== file.name || row.contentType !== file.contentType
      || row.sha256 !== file.sha256 || !row.objectKey) {
      return { ok: false, error: "NOT_FOUND" };
    }
    let loaded: Awaited<ReturnType<ObjectStorageClient["getObject"]>>;
    try {
      loaded = await storage.getObject({ key: row.objectKey });
    } catch {
      return { ok: false, error: "SERVICE_UNAVAILABLE" };
    }
    if (!loaded.ok) return { ok: false, error: "SERVICE_UNAVAILABLE" };
    const text = new TextDecoder().decode(loaded.body);
    if (loaded.sha256 !== file.sha256 || loaded.byteSize !== row.byteSize || fingerprintBytes(text) !== file.sha256) {
      await storage.deleteObject({ key: row.objectKey });
      await db.transaction((tx) => markObjectFailed(tx, row.id, ownerId, "ready"));
      return { ok: false, error: "SERVICE_UNAVAILABLE" };
    }
    files[file.name] = text;
  }
  const html = files[reportHtmlName];
  const json = files[reportJsonName];
  if (html === undefined || json === undefined) return { ok: false, error: "NOT_FOUND" };
  return { ok: true, html, json };
}

export async function requestRetest(
  db: QueryConnection,
  actorId: string,
  input: RequestRetestInput,
  clock: Clock = defaultClock,
) {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error as ReportError };
  const ownerId = access.ownerId;
  const brand = await requireOwnedBrand(db, ownerId, input.brandId);
  if (!brand) return { error: "NOT_FOUND" as ReportError };

  const dao = new ReportDao(db);
  const existing = await dao.findRetestByOperation(input.brandId, input.operationId);
  if (existing) {
    const reminder = existing.kind === "d7_reminder";
    if (reminder !== (input.kind === "d7_reminder")) return { error: "CONFLICT" as ReportError };
    return {
      retest: existing,
      todo: reminder ? await dao.findTodoForRetest(ownerId, existing.id) : null,
      loopCompleted: !reminder && existing.status === "completed"
        && existing.intent === "business_loop" && Boolean(existing.effectiveAt),
      reused: true,
    };
  }

  const publication = await publicationEffect(db, ownerId, input.brandId, input.publicationId);
  if ("error" in publication) return { error: publication.error };

  const now = clock();
  const gate = resolveLoopGate({
    requestedIntent: input.kind === "diagnostic" ? "diagnostic" : input.intent,
    effectiveAt: publication.effectiveAt,
  });

  if (input.kind === "d7_reminder") {
    if (!isTimeZone(input.timezone)) return { error: "INVALID_INPUT" as ReportError };
    if (!publication.effectiveAt || !publication.publicationId || gate.allowedIntent !== "business_loop") {
      return { error: "LOOP_NOT_READY" as ReportError };
    }
    const progress = computeD7DueAt(publication.effectiveAt, input.timezone, now);
    const retestId = randomUUID();
    const todoId = randomUUID();
    await dao.insertRetest({
      id: retestId,
      brandId: input.brandId,
      ownerId,
      kind: "d7_reminder",
      status: progress.due ? "due" : "scheduled",
      intent: gate.allowedIntent,
      track: input.track,
      timezone: input.timezone,
      entityVersion: brand.entityVersion,
      beforeRunId: null,
      afterRunId: null,
      publicationId: publication.publicationId,
      effectiveAt: publication.effectiveAt,
      operationId: input.operationId,
      comparisonJson: null,
      blockReason: progress.progressOnly ? "window-not-due" : gate.reason,
      createdAt: now,
      updatedAt: now,
    });
    await dao.insertTodo({
      id: todoId,
      brandId: input.brandId,
      ownerId,
      retestId,
      kind: "d7_reminder",
      status: progress.due ? "due" : "scheduled",
      dueAt: progress.dueAt,
      progressJson: JSON.stringify({
        elapsedFullDays: progress.elapsedFullDays,
        remainingFullDays: progress.remainingFullDays,
        autoCharge: false,
      }),
      autoCharge: 0,
      createdAt: now,
      updatedAt: now,
    });
    const retest = await dao.findRetest(ownerId, retestId);
    const todo = await dao.findTodoForRetest(ownerId, retestId);
    return {
      retest,
      todo,
      progressOnly: progress.progressOnly,
      reused: false,
    };
  }

  if (!input.after) return { error: "INVALID_INPUT" as ReportError };
  const bounds = orderedWindowBounds(
    { before: input.before, after: input.after },
    input.timezone,
    gate.allowedIntent === "business_loop" ? publication.effectiveAt : undefined,
  );
  if (bounds.error) return { error: bounds.error };
  if (gate.allowedIntent === "business_loop" && isD7WindowNotDue({
    effectiveAt: publication.effectiveAt,
    timezone: input.timezone,
    afterEndExclusiveMs: bounds.after.endExclusive,
    nowIso: now,
  })) {
    return { error: "WINDOW_NOT_DUE" as ReportError };
  }

  const metrics = gate.allowedIntent === "business_loop"
    ? await readComparisonEvidence(db, ownerId, { ...input, after: input.after }, input)
    : null;
  if (gate.allowedIntent === "business_loop" && !metrics) return { error: "SERVICE_UNAVAILABLE" as ReportError };
  const comparison = metrics?.comparisons.recommendation_rate.result ?? compareWindows(input.before.samples, input.after.samples);
  const grade = metrics ? snapshotGrade(metrics) : comparison.grade;
  const result = resolveLoopGate({ requestedIntent: gate.allowedIntent, effectiveAt: publication.effectiveAt, grade });
  const retestId = randomUUID();
  const status = grade === "incomparable" ? "inconclusive" : "completed";
  await dao.insertRetest({
    id: retestId,
    brandId: input.brandId,
    ownerId,
    kind: input.kind === "diagnostic" || gate.allowedIntent === "diagnostic" ? "diagnostic" : "exploratory",
    status,
    intent: gate.allowedIntent,
    track: input.track,
    timezone: input.timezone,
    entityVersion: input.entityVersion,
    beforeRunId: null,
    afterRunId: null,
    publicationId: publication.publicationId,
    effectiveAt: publication.effectiveAt,
    operationId: input.operationId,
    comparisonJson: JSON.stringify(comparison),
    blockReason: gate.reason ?? result.reason,
    createdAt: now,
    updatedAt: now,
  });

  return {
    retest: await dao.findRetest(ownerId, retestId),
    todo: null,
    comparison,
    grade,
    loopCompleted: result.loopCompleted,
    reused: false,
  };
}

async function settleD7Todos(
  dao: ReportDao,
  row: ReportSnapshotRow,
  retest: ReportRetestRow,
  bounds: D7SnapshotSettlementCandidate["bounds"],
) {
  if (!row.loopCompleted || !retest.publicationId) return;
  const { ownerId, brandId, timezone, entityVersion } = row;
  const { publicationId, track, effectiveAt } = retest;
  const snapshot = {
    brandId, publicationId, track, effectiveAt, timezone, entityVersion, bounds,
    intent: row.intent, grade: row.grade, loopCompleted: row.loopCompleted === 1,
  };
  const todos = await dao.listOpenTodosForPublication(ownerId, brandId, publicationId, track, timezone, entityVersion);
  for (const todo of todos) {
    if (!matchesD7TodoSettlement({ todo, snapshot, nowIso: row.createdAt })) continue;
    await dao.completeTodo({
      id: todo.id, ownerId, brandId, retestId: todo.retestId,
      progressJson: JSON.stringify({
        elapsedFullDays: 7, remainingFullDays: 0, autoCharge: false,
        completedSnapshotId: row.id, completedAt: row.createdAt,
      }),
      updatedAt: row.createdAt,
    });
  }
}

/** Correct the status projection only. Historical files and reminder references stay immutable. */
function snapshotStatusView(row: ReportSnapshotRow) {
  return row.grade === "incomparable" && row.loopCompleted
    ? { ...row, loopCompleted: 0, legacyLoopClaimed: true } : row;
}

export function replayGeneratedSnapshot(existing: ReportSnapshotRow, retestId: string) {
  return existing.retestId === retestId && !existing.predecessorId
    ? {
      snapshot: snapshotStatusView(existing), grade: existing.grade,
      loopCompleted: existing.grade === "exploratory" && existing.loopCompleted === 1, reused: true,
    }
    : { error: "CONFLICT" as ReportError };
}

export async function generateReport(
  db: DatabaseConnection,
  actorId: string,
  input: GenerateReportInput,
  clock: Clock = defaultClock,
  options: SnapshotStorageOptions = {},
  frozenMembership?: SnapshotMembership,
) {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error as ReportError };
  const ownerId = access.ownerId;
  const brand = await requireOwnedBrand(db, ownerId, input.brandId);
  if (!brand) return { error: "NOT_FOUND" as ReportError };

  const dao = new ReportDao(db);
  const existing = await dao.findSnapshotByOperation(input.brandId, input.operationId);
  if (existing) return replayGeneratedSnapshot(existing, input.retestId);

  const retest = await dao.findRetest(ownerId, input.retestId);
  if (!retest || retest.brandId !== input.brandId) return { error: "NOT_FOUND" as ReportError };
  const now = clock();
  const { effectiveAt, publicationId } = retest;
  if (retest.kind === "d7_reminder") {
    if (!effectiveAt) return { error: "LOOP_NOT_READY" as ReportError };
    if (!computeD7DueAt(effectiveAt, retest.timezone, now).due) return { error: "WINDOW_NOT_DUE" as ReportError };
    return { error: "CONFLICT" as ReportError };
  }
  if ((input.publicationId && input.publicationId !== publicationId)
    || (input.effectiveAt && Date.parse(input.effectiveAt) !== Date.parse(effectiveAt ?? ""))) {
    return { error: "CONFLICT" as ReportError };
  }
  const business = retest.kind !== "diagnostic" && retest.intent === "business_loop";
  let publication: FrozenPublication | null = null;
  if (business) {
    const verified = await publicationEffect(db, ownerId, input.brandId, publicationId ?? undefined);
    if (verified.error) return { error: verified.error };
    if (!verified.publicationId || !verified.effectiveAt || !effectiveAt
      || Date.parse(verified.effectiveAt) !== Date.parse(effectiveAt)
      || (verified.status !== "verified_public" && verified.status !== "verified_manual")) {
      return { error: "LOOP_NOT_READY" as ReportError };
    }
    publication = { id: verified.publicationId, effectiveAt: verified.effectiveAt, verification: verified.status };
  }
  const windows = readSavedWindows(retest.comparisonJson);
  if (windows && (input.before.start !== windows.before.start || input.before.endExclusive !== windows.before.endExclusive
    || input.after.start !== windows.after.start || input.after.endExclusive !== windows.after.endExclusive)) {
    return { error: "CONFLICT" as ReportError };
  }
  const bounds = orderedWindowBounds(input, retest.timezone, business ? effectiveAt : undefined);
  if (bounds.error) return { error: bounds.error };
  if (business && isD7WindowNotDue({
    effectiveAt,
    timezone: retest.timezone,
    afterEndExclusiveMs: bounds.after.endExclusive,
    nowIso: now,
  })) {
    return { error: "WINDOW_NOT_DUE" as ReportError };
  }
  const metrics = await readComparisonEvidence(db, ownerId, input, retest);
  if (!metrics) return { error: "SERVICE_UNAVAILABLE" as ReportError };
  const gate = resolveLoopGate({
    requestedIntent: business ? "business_loop" : "diagnostic", effectiveAt, grade: snapshotGrade(metrics),
  });
  const comparison = metrics.comparisons.recommendation_rate.result;
  const snapshotId = randomUUID();
  const document = buildSnapshotDocument({
    reportId: snapshotId,
    brandId: input.brandId,
    brandName: input.brandName ?? brand.id,
    entityVersion: retest.entityVersion,
    timezone: retest.timezone,
    locale: input.locale,
    intent: gate.allowedIntent,
    loopCompleted: gate.loopCompleted,
    metrics,
    windowObservationIds: frozenMembership,
    windows: {
      before: { start: input.before.start, endExclusive: input.before.endExclusive },
      after: { start: input.after.start, endExclusive: input.after.endExclusive },
    },
    publication,
    createdAt: now,
    ...(await loadWindowCost(db, input.brandId, {
      before: { start: input.before.start, endExclusive: input.before.endExclusive },
      after: { start: input.after.start, endExclusive: input.after.endExclusive },
    })),
    businessFeedback: await loadBusinessFeedback(db, ownerId, input.brandId),
  });
  const jsonText = JSON.stringify(document);
  const htmlText = renderSnapshotHtml(document);
  const stored = await storeSnapshotPair(db, ownerId, input.brandId, jsonText, htmlText, now, options);
  if (!stored.ok) return { error: stored.error };
  const row: ReportSnapshotRow = {
    id: snapshotId,
    brandId: input.brandId,
    ownerId,
    retestId: retest.id,
    status: "created",
    grade: document.grade,
    intent: gate.allowedIntent,
    loopCompleted: document.loop_completed ? 1 : 0,
    predecessorId: null,
    entityVersion: retest.entityVersion,
    timezone: retest.timezone,
    locale: input.locale,
    sourceMissing: document.source_missing ? 1 : 0,
    jsonBytes: "",
    htmlBytes: "",
    jsonSha256: stored.json.sha256,
    htmlSha256: stored.html.sha256,
    operationId: input.operationId,
    createdAt: now,
    htmlObjectId: stored.html.id,
    jsonObjectId: stored.json.id,
  };
  try {
    await db.transaction(async (tx) => {
      const writer = new ReportDao(tx);
      await writer.insertSnapshot(row);
      await writer.updateRetest({
        id: retest.id, ownerId,
        status: document.grade === "incomparable" ? "inconclusive" : "completed",
        intent: gate.allowedIntent,
        comparisonJson: JSON.stringify(windows
          ? { source: "saved-observations", windows, grade: document.grade, comparison }
          : comparison),
        blockReason: gate.reason,
        effectiveAt, publicationId, updatedAt: now,
      });
      await settleD7Todos(writer, row, retest, bounds);
    });
  } catch {
    const winner = await dao.findSnapshotByOperation(input.brandId, input.operationId);
    if (winner?.id !== row.id) {
      await discardSnapshotFiles(db, ownerId, input.brandId, [stored.html.id, stored.json.id], options);
    }
    if (winner) return replayGeneratedSnapshot(winner, retest.id);
    console.error("report-snapshot-write-failed", { brandId: input.brandId });
    return { error: "SERVICE_UNAVAILABLE" as ReportError };
  }
  return { snapshot: row, comparison, grade: row.grade, loopCompleted: document.loop_completed, reused: false };
}

export function replayRevision(snapshot: ReportSnapshotRow) {
  return {
    snapshot: snapshotStatusView(snapshot), previous: null, reused: true,
    loopCompleted: snapshot.grade === "exploratory" && snapshot.loopCompleted === 1,
  };
}

type FrozenRevision = { ids: SnapshotMembership; json: string };

async function revisionBasis(
  db: DatabaseConnection,
  actorId: string,
  previous: ReportSnapshotRow,
  retest: ReportRetestRow,
  input: ReviseReportInput,
  options: SnapshotStorageOptions,
  frozen?: FrozenRevision,
): Promise<{ publication: FrozenPublication | null; frozenMembership?: SnapshotMembership } | { error: ReportError }> {
  if (previous.intent !== "business_loop") return { publication: null, frozenMembership: frozen?.ids };
  const { ownerId, brandId } = previous;
  let publication: FrozenPublication | null = null;
  let frozenMembership = frozen?.ids;
  // The saved action already opened these bytes to recover membership. Direct API calls must do the same.
  const parent = frozen ?? await readSnapshot(db, actorId, previous.id, options);
  if ("error" in parent) return { error: parent.error };
  if (fingerprintBytes(parent.json) !== previous.jsonSha256) return { error: "CONFLICT" };
  const document = parseSnapshotDocument(parent.json);
  const identity = z.object({ report_id: z.string(), brand: z.object({ id: z.string() }) }).safeParse(document);
  if (identity.data?.report_id !== previous.id || identity.data.brand.id !== brandId) {
    return { error: "NOT_FOUND" };
  }
  const execution = readExecution(document);
  if (execution.state === "verified") {
    publication = execution.publication;
    if (publication.id !== retest.publicationId || !retest.effectiveAt
      || Date.parse(publication.effectiveAt) !== Date.parse(retest.effectiveAt)) {
      return { error: "CONFLICT" };
    }
    // Check ownership only. Later checks must never change the parent's grade or effective time.
    const source = await new ContentDao(db).getPublication(ownerId, publication.id);
    if (source?.brandId !== brandId) return { error: "NOT_FOUND" };
  }
  if (!frozen) {
    const saved = await readFrozenSnapshotWindows(db, ownerId, brandId, parent.json, previous.timezone);
    if (!saved) return { error: "SNAPSHOT_MEMBERSHIP_UNAVAILABLE" };
    for (const side of ["before", "after"] as const) {
      const { start, endExclusive, samples } = input[side];
      if (start !== saved.windows[side].start || endExclusive !== saved.windows[side].endExclusive
        || samples.length !== saved.ids[side].length
        || samples.some((sample, index) => sample.observationId !== saved.ids[side][index])) {
        return { error: "CONFLICT" };
      }
    }
    frozenMembership = saved.ids;
  }
  return { publication, frozenMembership };
}

export async function reviseReport(
  db: DatabaseConnection,
  actorId: string,
  input: ReviseReportInput,
  clock: Clock = defaultClock,
  options: SnapshotStorageOptions = {},
  frozen?: FrozenRevision,
) {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error as ReportError };
  const ownerId = access.ownerId;
  const brand = await requireOwnedBrand(db, ownerId, input.brandId);
  if (!brand) return { error: "NOT_FOUND" as ReportError };

  const dao = new ReportDao(db);
  const existingOp = await dao.findSnapshotByOperation(input.brandId, input.operationId);
  if (existingOp) return existingOp.predecessorId === input.snapshotId
    ? replayRevision(existingOp)
    : { error: "CONFLICT" as ReportError };

  const previous = await dao.findSnapshot(ownerId, input.snapshotId);
  if (!previous || previous.brandId !== input.brandId) return { error: "NOT_FOUND" as ReportError };
  if (previous.status !== "created") return { error: "CONFLICT" as ReportError };
  const retest = await dao.findRetest(ownerId, previous.retestId);
  if (!retest || retest.brandId !== input.brandId) return { error: "NOT_FOUND" as ReportError };
  const basis = await revisionBasis(db, actorId, previous, retest, input, options, frozen);
  if ("error" in basis) return basis;
  const { publication, frozenMembership } = basis;
  const bounds = orderedWindowBounds(input, previous.timezone, publication?.effectiveAt);
  if (bounds.error) return { error: bounds.error };

  const now = clock();
  if (publication && isD7WindowNotDue({
    effectiveAt: publication.effectiveAt, timezone: previous.timezone, afterEndExclusiveMs: bounds.after.endExclusive, nowIso: now,
  })) return { error: "WINDOW_NOT_DUE" as ReportError };
  const metrics = await readComparisonEvidence(db, ownerId, input, {
    track: retest.track, entityVersion: previous.entityVersion, timezone: previous.timezone,
  });
  if (!metrics) return { error: "SERVICE_UNAVAILABLE" as ReportError };
  const snapshotId = randomUUID();
  const document = buildSnapshotDocument({
    reportId: snapshotId,
    brandId: input.brandId,
    brandName: input.brandName ?? brand.id,
    entityVersion: previous.entityVersion,
    timezone: previous.timezone,
    locale: input.locale,
    intent: previous.intent,
    loopCompleted: publication !== null,
    metrics,
    windowObservationIds: frozenMembership,
    windows: {
      before: { start: input.before.start, endExclusive: input.before.endExclusive },
      after: { start: input.after.start, endExclusive: input.after.endExclusive },
    },
    publication,
    createdAt: now,
    predecessorId: previous.id,
    limitations: input.note ? [input.note] : undefined,
    ...(await loadWindowCost(db, input.brandId, {
      before: { start: input.before.start, endExclusive: input.before.endExclusive },
      after: { start: input.after.start, endExclusive: input.after.endExclusive },
    })),
    businessFeedback: await loadBusinessFeedback(db, ownerId, input.brandId),
  });
  const jsonText = JSON.stringify(document);
  const htmlText = renderSnapshotHtml(document);
  const stored = await storeSnapshotPair(db, ownerId, input.brandId, jsonText, htmlText, now, options);
  if (!stored.ok) return { error: stored.error };
  const row: ReportSnapshotRow = {
    id: snapshotId,
    brandId: input.brandId,
    ownerId,
    retestId: previous.retestId,
    status: "created",
    grade: document.grade,
    intent: previous.intent,
    loopCompleted: document.loop_completed ? 1 : 0,
    predecessorId: previous.id,
    entityVersion: previous.entityVersion,
    timezone: previous.timezone,
    locale: input.locale,
    sourceMissing: document.source_missing ? 1 : 0,
    jsonBytes: "",
    htmlBytes: "",
    jsonSha256: stored.json.sha256,
    htmlSha256: stored.html.sha256,
    operationId: input.operationId,
    createdAt: now,
    htmlObjectId: stored.html.id,
    jsonObjectId: stored.json.id,
  };

  let inserted = false;
  let writeFailed = false;
  try {
    inserted = await db.transaction(async (tx) => {
      const revision = new ReportDao(tx);
      const superseded = await revision.supersedeSnapshot(ownerId, previous.id);
      if (!superseded) return false;
      await revision.insertSnapshot(row);
      await settleD7Todos(revision, row, retest, bounds);
      return true;
    });
  } catch {
    writeFailed = true;
    console.error("report-snapshot-revision-write-failed", { brandId: input.brandId });
  }
  if (!inserted) {
    const winner = await dao.findSnapshotByOperation(input.brandId, input.operationId);
    if (winner?.id !== row.id) {
      await discardSnapshotFiles(db, ownerId, input.brandId, [stored.html.id, stored.json.id], options);
    }
    if (winner?.predecessorId === previous.id) return replayRevision(winner);
    return { error: (winner || !writeFailed ? "CONFLICT" : "SERVICE_UNAVAILABLE") as ReportError };
  }

  return {
    snapshot: await dao.findSnapshot(ownerId, snapshotId),
    previous: await dao.findSnapshot(ownerId, previous.id),
    loopCompleted: document.loop_completed,
    reused: false,
  };
}

export async function readSnapshot(
  db: DatabaseConnection,
  ownerId: string,
  snapshotId: string,
  options: SnapshotStorageOptions = {},
): Promise<{ error: ReportError } | { snapshot: ReportSnapshotRow; html: string; json: string; source: SnapshotSourceView }> {
  const identity = await new ReportDao(db).snapshotIdentity(snapshotId);
  if (!identity) return { error: "NOT_FOUND" };
  const adopted = await authorizeBrandViewer(db, ownerId, identity.brandId);
  if (!adopted || adopted.ownerId !== identity.ownerId) return { error: "NOT_FOUND" };
  ownerId = adopted.ownerId;
  const snapshot = await new ReportDao(db).findSnapshot(ownerId, snapshotId);
  if (!snapshot) return { error: "NOT_FOUND" };
  // Download re-checks the current owner and rejects a frozen brand before any object read.
  const brand = await requireOwnedBrand(db, ownerId, snapshot.brandId);
  if (!brand) return { error: "NOT_FOUND" };
  let html = snapshot.htmlBytes;
  let json = snapshot.jsonBytes;
  if (!inlineSnapshot(snapshot)) {
    const stored = await readStoredSnapshot(db, ownerId, snapshot, options);
    if (!stored.ok) return { error: stored.error };
    html = stored.html;
    json = stored.json;
  }
  const source = await sourceForSnapshot(db, ownerId, snapshot, parseSnapshotDocument(json));
  return { snapshot, html, json, source };
}

export async function readSnapshotSummaryInput(
  db: DatabaseConnection,
  actorId: string,
  snapshotId: string,
  options: SnapshotStorageOptions = {},
): Promise<{ error: ReportError } | { snapshot: ReportSnapshotRow; summaryInput: SnapshotSummaryInput }> {
  const opened = await readSnapshot(db, actorId, snapshotId, options);
  if ("error" in opened) return { error: opened.error };
  const [retest, labels] = await Promise.all([
    new ReportDao(db).findRetest(opened.snapshot.ownerId, opened.snapshot.retestId),
    new TeamAccessDao(db).brandLabels([opened.snapshot.brandId]),
  ]);
  const document = parseSnapshotDocument(opened.json);
  return {
    snapshot: opened.snapshot,
    summaryInput: {
      snapshotId: opened.snapshot.id,
      brandId: opened.snapshot.brandId,
      brandName: labels[0]?.name ?? opened.snapshot.brandId,
      status: opened.snapshot.status,
      grade: opened.snapshot.grade,
      intent: opened.snapshot.intent,
      loopCompleted: opened.snapshot.loopCompleted === 1,
      entityVersion: opened.snapshot.entityVersion,
      timezone: opened.snapshot.timezone,
      track: retest?.track ?? null,
      predecessorId: opened.snapshot.predecessorId,
      createdAt: opened.snapshot.createdAt,
      sourceMissing: opened.source.sourceMissing,
      missingObservationCount: opened.source.missingObservationCount,
      document,
    },
  };
}

export async function readSnapshotSamples(
  db: QueryConnection,
  actorId: string,
  selection: SnapshotSampleSelection,
  options: SnapshotStorageOptions = {},
) {
  const scope = await authorizeBrandViewer(db, actorId, selection.brandId);
  if (!scope || !canReadOriginalAnswer(scope.role, scope.isPlatformAdmin)) return { error: "NOT_FOUND" as const };
  const snapshot = await new ReportDao(db).findSnapshot(scope.ownerId, selection.snapshotId, selection.brandId);
  if (!snapshot) return { error: "NOT_FOUND" as const };
  const loaded = (await loadSnapshotDocuments(db, scope.ownerId, [snapshot], options)).get(snapshot.id);
  if (loaded?.status !== "ready" || (inlineSnapshot(snapshot) && fingerprintBytes(loaded.text) !== snapshot.jsonSha256)) {
    return { error: "SERVICE_UNAVAILABLE" as const };
  }
  const document = parseSnapshotDocument(loaded.text);
  if (!document) return { error: "SERVICE_UNAVAILABLE" as const };
  const samples = await resolveSnapshotSamples(db, scope.ownerId, selection, document);
  return samples ?? { error: "NOT_FOUND" as const };
}

export type ReportTodoPublicationView = {
  id: string;
  pageUrl: string;
  status: PublicationStatus;
  effectiveAt: string | null;
  evidenceGrade: PublicationRow["evidenceGrade"];
};

type RevisionLink = Pick<ReportSnapshotRow, "id" | "grade">;

export type ReportTodoSnapshotView = {
  revision?: RevisionLink;
  id: string;
  status: ReportSnapshotRow["status"];
  grade: ReportSnapshotRow["grade"];
  intent: ReportSnapshotRow["intent"];
  loopCompleted: boolean;
  createdAt: string;
};

export type ReportTodoView = ReportTodoRow & {
  entityVersion: number | null;
  track: ReportRetestRow["track"];
  timezone: string;
  publicationId: string | null;
  effectiveAt: string | null;
  publication: ReportTodoPublicationView | null;
  progress: {
    elapsedFullDays: number;
    remainingFullDays: number;
    autoCharge: false;
    due: boolean;
    progressOnly: boolean;
  };
  windows: SavedWindows | null;
  completedSnapshot: ReportTodoSnapshotView | null;
};

async function enrichReportTodos(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  rawTodos: readonly ReportTodoRow[],
  retests: readonly ReportRetestRow[],
  snapshots: readonly ReportSnapshotRow[],
  nowIso: string,
): Promise<ReportTodoView[]> {
  if (rawTodos.length === 0) return [];
  const dao = new ReportDao(db);
  const retestMap = new Map(retests.map((row) => [row.id, row]));
  const missingRetestIds = rawTodos.map((todo) => todo.retestId).filter((id) => !retestMap.has(id));
  if (missingRetestIds.length > 0) {
    for (const row of await dao.listRetestsByIds(ownerId, brandId, missingRetestIds)) {
      retestMap.set(row.id, row);
    }
  }

  const parsedProgress = new Map(rawTodos.map((todo) => [todo.id, readTodoProgress(todo.progressJson)]));
  const snapshotMap = new Map(snapshots.map((row) => [row.id, row]));
  const missingSnapshotIds = rawTodos.flatMap((todo) => {
    const id = parsedProgress.get(todo.id)?.completedSnapshotId;
    return id && !snapshotMap.has(id) ? [id] : [];
  });
  if (missingSnapshotIds.length > 0) {
    for (const row of await dao.listSnapshotsByIds(ownerId, brandId, missingSnapshotIds)) {
      snapshotMap.set(row.id, row);
    }
  }

  const originals = [...parsedProgress.values()].flatMap((progress) => {
    const id = progress?.completedSnapshotId;
    return id && snapshotMap.get(id)?.status === "superseded" ? [id] : [];
  });
  const revisions = await dao.listSnapshotRevisionLinks(ownerId, brandId, originals);
  const revisionMap = new Map(revisions.map((link) => [link.original, link]));
  const publicationIds = [...new Set(rawTodos.flatMap((todo) => {
    const pubId = retestMap.get(todo.retestId)?.publicationId;
    return pubId ? [pubId] : [];
  }))];
  const publications = publicationIds.length > 0
    ? await new ContentDao(db).listPublicationsByIds(ownerId, brandId, publicationIds)
    : [];
  const publicationMap = new Map(publications.map((row) => [row.id, row]));

  return rawTodos.map((todo) => {
    const retest = retestMap.get(todo.retestId);
    const saved = parsedProgress.get(todo.id) ?? null;
    const track: ReportRetestRow["track"] = retest?.track ?? "model_api";
    const timezone = retest?.timezone ?? "Asia/Shanghai";
    const publicationId = retest?.publicationId ?? null;
    const pub = publicationId ? publicationMap.get(publicationId) ?? null : null;
    const effectiveAt = retest?.effectiveAt ?? null;

    let status = todo.status;
    let dueAt = todo.dueAt;
    let progress: ReportTodoView["progress"];
    if (todo.status === "done") {
      progress = {
        elapsedFullDays: saved?.elapsedFullDays ?? 7,
        remainingFullDays: 0,
        autoCharge: false,
        due: true,
        progressOnly: false,
      };
    } else if (todo.status === "cancelled") {
      progress = {
        elapsedFullDays: saved?.elapsedFullDays ?? 0,
        remainingFullDays: saved?.remainingFullDays ?? 0,
        autoCharge: false,
        due: false,
        progressOnly: false,
      };
    } else if (effectiveAt) {
      const live = computeD7DueAt(effectiveAt, timezone, nowIso);
      dueAt = live.dueAt;
      status = live.due ? "due" : "scheduled";
      progress = {
        elapsedFullDays: live.elapsedFullDays,
        remainingFullDays: live.remainingFullDays,
        autoCharge: false,
        due: live.due,
        progressOnly: live.progressOnly,
      };
    } else {
      const nowMs = Date.parse(nowIso);
      const dueMs = Date.parse(todo.dueAt);
      const due = Number.isFinite(nowMs) && Number.isFinite(dueMs) && nowMs >= dueMs;
      status = due ? "due" : "scheduled";
      progress = {
        elapsedFullDays: saved?.elapsedFullDays ?? (due ? 7 : 0),
        remainingFullDays: due ? 0 : (saved?.remainingFullDays ?? 7),
        autoCharge: false,
        due,
        progressOnly: !due,
      };
    }

    const windows = pub && effectiveAt && Date.parse(pub.effectiveAt ?? "") === Date.parse(effectiveAt)
      ? suggestPublicationWindows({ status: pub.status, effectiveAt }, timezone) : null;
    const completedRow = saved?.completedSnapshotId ? snapshotMap.get(saved.completedSnapshotId) ?? null : null;
    const completedSnapshot: ReportTodoSnapshotView | null = completedRow ? {
      id: completedRow.id,
      status: completedRow.status,
      grade: completedRow.grade,
      intent: completedRow.intent,
      loopCompleted: completedRow.grade === "exploratory" && completedRow.loopCompleted === 1,
      revision: revisionMap.get(completedRow.id),
      createdAt: completedRow.createdAt,
    } : null;

    return {
      ...todo,
      status,
      dueAt,
      entityVersion: retest?.entityVersion ?? null,
      track,
      timezone,
      publicationId,
      effectiveAt,
      publication: pub ? {
        id: pub.id,
        pageUrl: pub.pageUrl,
        status: pub.status,
        effectiveAt: pub.effectiveAt,
        evidenceGrade: pub.evidenceGrade,
      } : null,
      progress,
      windows,
      completedSnapshot,
    };
  });
}

export async function listReports(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  limit = 20,
  options: SnapshotStorageOptions = {},
) {
  const adopted = await authorizeBrandViewer(db, ownerId, brandId);
  if (!adopted) return { error: "NOT_FOUND" as ReportError };
  ownerId = adopted.ownerId;
  const brand = await requireOwnedBrand(db, ownerId, brandId);
  if (!brand) return { error: "NOT_FOUND" as ReportError };
  const dao = new ReportDao(db);
  const [retests, snapshots, rawTodos] = await Promise.all([
    dao.listRetests(ownerId, brandId, limit),
    dao.listSnapshots(ownerId, brandId, limit),
    dao.listTodos(ownerId, brandId, limit),
  ]);
  const nowIso = (options.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, ".000Z");
  const [loaded, todos] = await Promise.all([
    loadSnapshotDocuments(db, ownerId, snapshots, options),
    enrichReportTodos(db, ownerId, brandId, rawTodos, retests, snapshots, nowIso),
  ]);
  const sources = Object.fromEntries(await snapshotSourceViews(db, ownerId, snapshots, documentsFromLoaded(loaded)));
  return {
    retests, todos, sources,
    snapshots: snapshots.map(snapshotStatusView),
  };
}

export type SnapshotCostView =
  | { state: "ready"; cost: SnapshotCost; labor: SnapshotLabor }
  | { state: "absent" }
  | { state: "unavailable" };

const comparisonOverview = z.object({
  common_query_count: z.number().int().nonnegative(),
  delta_pp: z.number().nullable(),
});
const savedOverview = z.object({
  metric: z.string().min(1).max(80).optional(),
  comparisons: z.object({
    mention_rate: comparisonOverview,
    recommendation_rate: comparisonOverview,
    official_site_citation_rate: comparisonOverview,
  }).optional(),
  cost: z.unknown(),
  labor: z.unknown(),
});

const excludedQuerySchema = z.object({
  queryId: z.string(),
  reason: z.enum(["modified", "missing_side", "not_judgable", "brand_question", "scope_mismatch"]),
  conditionChanges: z.array(z.string()).optional(),
});

export type SnapshotExclusion = z.infer<typeof excludedQuerySchema>;

type SnapshotBodyView = {
  cost: SnapshotCostView;
  metric?: string;
  comparisons?: z.infer<typeof savedOverview>["comparisons"];
  excluded: SnapshotExclusion[];
  business: SnapshotBusinessView;
  conclusions: Partial<Record<SnapshotMetric, MetricConclusion>>;
  execution: ExecutionReading;
  visits: VisitReading;
};

const unreadSnapshotBody = {
  cost: { state: "unavailable" as const },
  excluded: [],
  business: { state: "unavailable" as const },
  conclusions: {},
  execution: { state: "unavailable" as const },
  visits: { state: "unavailable" as const },
};

export type SnapshotSourceView = {
  sourceMissing: boolean;
  missingObservationCount: number;
};

export type SnapshotView = SnapshotBodyView & {
  settledTodo: boolean;
  revision?: RevisionLink;
  source: SnapshotSourceView;
  summary?: ComparisonSummaryData;
  questions?: ReturnType<typeof snapshotQuestionCounts>;
};

const observationIdValue = z.string().min(1).max(200);

function observationIdsOf(value: unknown, ids: Set<string>) {
  if (!value || typeof value !== "object" || !("observation_ids" in value)) return;
  const parsed = z.array(observationIdValue).safeParse(value.observation_ids);
  if (!parsed.success) return;
  for (const id of parsed.data) ids.add(id);
}

function collectQueryIds(queries: unknown, ids: Set<string>) {
  if (!Array.isArray(queries)) return;
  for (const query of queries) {
    if (!query || typeof query !== "object") continue;
    if ("before" in query) observationIdsOf(query.before, ids);
    if ("after" in query) observationIdsOf(query.after, ids);
  }
}

/** report-v4 nests queries under each metric. Older files keep one query list. */
export function referencedObservationIds(document: unknown): string[] {
  const ids = new Set<string>();
  if (!document || typeof document !== "object") return [];
  if ("window_observation_ids" in document) {
    const manifest = snapshotMembershipSchema.safeParse(document.window_observation_ids);
    if (manifest.success) return [...new Set([...manifest.data.before, ...manifest.data.after])];
  }
  if ("queries" in document) collectQueryIds(document.queries, ids);
  if ("comparisons" in document && document.comparisons && typeof document.comparisons === "object") {
    for (const block of Object.values(document.comparisons)) {
      if (!block || typeof block !== "object" || !("queries" in block)) continue;
      collectQueryIds(block.queries, ids);
    }
  }
  return [...ids];
}

export function snapshotSourceView(
  storedSourceMissing: number,
  document: unknown | undefined,
  presentIds: ReadonlySet<string>,
): SnapshotSourceView {
  if (document === undefined) {
    return { sourceMissing: storedSourceMissing === 1, missingObservationCount: 0 };
  }
  let missingObservationCount = 0;
  for (const id of referencedObservationIds(document)) {
    if (!presentIds.has(id)) missingObservationCount += 1;
  }
  return {
    sourceMissing: storedSourceMissing === 1 || missingObservationCount > 0,
    missingObservationCount,
  };
}

function parseSnapshotDocument(text: string): unknown | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function snapshotSourceViews(
  db: QueryConnection,
  ownerId: string,
  snapshots: readonly ReportSnapshotRow[],
  documents: ReadonlyMap<string, unknown | undefined>,
) {
  const idsByBrand = new Map<string, Set<string>>();
  for (const snapshot of snapshots) {
    const document = documents.get(snapshot.id);
    if (document === undefined) continue;
    const bucket = idsByBrand.get(snapshot.brandId) ?? new Set<string>();
    for (const id of referencedObservationIds(document)) bucket.add(id);
    if (bucket.size > 0) idsByBrand.set(snapshot.brandId, bucket);
  }
  const presentByBrand = new Map<string, ReadonlySet<string>>();
  const dao = new ReportDao(db);
  for (const [brandId, ids] of idsByBrand) {
    presentByBrand.set(brandId, await dao.existingObservationIds(ownerId, brandId, [...ids]));
  }
  const views = new Map<string, SnapshotSourceView>();
  for (const snapshot of snapshots) {
    views.set(snapshot.id, snapshotSourceView(
      snapshot.sourceMissing,
      documents.get(snapshot.id),
      presentByBrand.get(snapshot.brandId) ?? new Set(),
    ));
  }
  return views;
}

async function sourceForSnapshot(
  db: QueryConnection,
  ownerId: string,
  snapshot: ReportSnapshotRow,
  document: unknown | undefined,
) {
  const views = await snapshotSourceViews(db, ownerId, [snapshot], new Map([[snapshot.id, document]]));
  return views.get(snapshot.id) ?? snapshotSourceView(snapshot.sourceMissing, undefined, new Set());
}

type LoadedSnapshotJson = { status: "ready"; text: string } | { status: "unavailable" };

async function loadSnapshotDocuments(
  db: QueryConnection,
  ownerId: string,
  snapshots: readonly ReportSnapshotRow[],
  options: SnapshotStorageOptions,
) {
  const loaded = new Map<string, LoadedSnapshotJson>();
  const stored: ReportSnapshotRow[] = [];
  for (const snapshot of snapshots) {
    if (inlineSnapshot(snapshot)) loaded.set(snapshot.id, { status: "ready", text: snapshot.jsonBytes });
    else stored.push(snapshot);
  }
  if (!stored.length) return loaded;

  const storage = options.storage ?? createObjectStorage(options.env ? { env: options.env } : {});
  const byBrand = new Map<string, ReportSnapshotRow[]>();
  for (const snapshot of stored) {
    const rows = byBrand.get(snapshot.brandId) ?? [];
    rows.push(snapshot);
    byBrand.set(snapshot.brandId, rows);
  }

  for (const [brandId, rows] of byBrand) {
    const ids = rows.flatMap((row) => row.jsonObjectId ? [row.jsonObjectId] : []);
    let objects: Awaited<ReturnType<typeof loadBrandObjectsByIds>>;
    try {
      objects = await loadBrandObjectsByIds(db, ownerId, brandId, ids);
    } catch {
      for (const row of rows) loaded.set(row.id, { status: "unavailable" });
      continue;
    }
    const byId = new Map(objects.map((row) => [row.id, row]));
    await Promise.all(rows.map(async (snapshot) => {
      const row = snapshot.jsonObjectId ? byId.get(snapshot.jsonObjectId) : undefined;
      if (!row || row.status !== "ready" || row.class !== "report-snapshot" || row.visibility !== "internal"
        || row.fileName !== reportJsonName || row.contentType !== "application/json"
        || row.sha256 !== snapshot.jsonSha256 || !row.objectKey) {
        loaded.set(snapshot.id, { status: "unavailable" });
        return;
      }
      try {
        const loadedObject = await storage.getObject({ key: row.objectKey });
        if (!loadedObject.ok || loadedObject.sha256 !== snapshot.jsonSha256) {
          loaded.set(snapshot.id, { status: "unavailable" });
          return;
        }
        const text = new TextDecoder().decode(loadedObject.body);
        if (fingerprintBytes(text) !== snapshot.jsonSha256) {
          loaded.set(snapshot.id, { status: "unavailable" });
          return;
        }
        loaded.set(snapshot.id, { status: "ready", text });
      } catch {
        loaded.set(snapshot.id, { status: "unavailable" });
      }
    }));
  }
  return loaded;
}

function documentsFromLoaded(loaded: ReadonlyMap<string, LoadedSnapshotJson>) {
  const documents = new Map<string, unknown | undefined>();
  for (const [id, item] of loaded) {
    documents.set(id, item.status === "ready" ? parseSnapshotDocument(item.text) : undefined);
  }
  return documents;
}

function excludedQueries(saved: unknown): SnapshotExclusion[] {
  if (!saved || typeof saved !== "object" || !("comparisons" in saved)) return [];
  const comparisons = saved.comparisons;
  if (!comparisons || typeof comparisons !== "object") return [];
  const seen = new Set<string>();
  const items: SnapshotExclusion[] = [];
  for (const block of Object.values(comparisons)) {
    if (!block || typeof block !== "object" || !("excluded_queries" in block)) continue;
    const parsed = z.array(excludedQuerySchema).safeParse(block.excluded_queries);
    if (!parsed.success) continue;
    for (const item of parsed.data) {
      const key = `${item.queryId}:${item.reason}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }
  return items;
}

function parseSnapshotView(json: string): SnapshotBodyView {
  try {
    const saved = JSON.parse(json);
    const cost = snapshotCostSchema.safeParse(saved?.cost);
    const labor = snapshotLaborSchema.safeParse(saved?.labor);
    const summary = savedOverview.safeParse(saved);
    return {
      cost: cost.success && labor.success ? { state: "ready", cost: cost.data, labor: labor.data } : { state: "absent" },
      metric: summary.data?.metric,
      comparisons: summary.data?.comparisons,
      excluded: excludedQueries(saved),
      business: readSnapshotBusiness(saved),
      conclusions: readMetricConclusions(saved),
      execution: readExecution(saved),
      visits: readVisits(saved),
    };
  } catch {
    return unreadSnapshotBody;
  }
}

/** Read the list summary and cost from the same verified snapshot bytes. */
export async function snapshotViews(
  db: QueryConnection,
  ownerId: string,
  snapshots: readonly ReportSnapshotRow[],
  options: SnapshotStorageOptions = {},
): Promise<Map<string, SnapshotView>> {
  const loaded = await loadSnapshotDocuments(db, ownerId, snapshots, options);
  const documents = documentsFromLoaded(loaded);
  const sources = await snapshotSourceViews(db, ownerId, snapshots, documents);
  const brandIds = [...new Set(snapshots.map((snapshot) => snapshot.brandId))];
  const retestIds = [...new Set(snapshots.map((snapshot) => snapshot.retestId))];
  const dao = new ReportDao(db);
  const [labels, retests, links] = await Promise.all([
    brandIds.length ? new TeamAccessDao(db).brandLabels(brandIds) : Promise.resolve([]),
    dao.listRetestTracks(ownerId, retestIds),
    Promise.all(brandIds.map(async (brandId) => {
      const originals = snapshots.filter((s) => s.brandId === brandId && s.status === "superseded").map((s) => s.id);
      const [todos, revisions] = await Promise.all([
        dao.listCompletedTodoProgress(ownerId, brandId),
        dao.listSnapshotRevisionLinks(ownerId, brandId, originals),
      ]);
      return {
        brandId,
        settled: new Set(todos.map((todo) => readTodoProgress(todo.progressJson)?.completedSnapshotId)),
        revisions: new Map(revisions.map((link) => [link.original, link])),
      };
    })),
  ]);
  const brandNameMap = new Map(labels.map((row) => [row.brandId, row.name]));
  const trackMap = new Map(retests.map((row) => [row.id, row.track]));
  const views = new Map<string, SnapshotView>();
  for (const snapshot of snapshots) {
    const source = sources.get(snapshot.id) ?? snapshotSourceView(snapshot.sourceMissing, undefined, new Set());
    const item = loaded.get(snapshot.id);
    const body = item?.status === "ready" ? parseSnapshotView(item.text) : unreadSnapshotBody;
    const doc = documents.get(snapshot.id);
    const summary = item?.status === "ready"
      ? extractComparisonSummaryData({
        snapshotId: snapshot.id,
        brandId: snapshot.brandId,
        brandName: brandNameMap.get(snapshot.brandId) ?? snapshot.brandId,
        status: snapshot.status,
        grade: snapshot.grade,
        intent: snapshot.intent,
        loopCompleted: snapshot.loopCompleted === 1,
        entityVersion: snapshot.entityVersion,
        timezone: snapshot.timezone,
        track: trackMap.get(snapshot.retestId) ?? null,
        predecessorId: snapshot.predecessorId,
        createdAt: snapshot.createdAt,
        sourceMissing: source.sourceMissing,
        missingObservationCount: source.missingObservationCount,
        document: doc,
      })
      : undefined;
    const link = links.find((entry) => entry.brandId === snapshot.brandId);
    views.set(snapshot.id, {
      settledTodo: link?.settled.has(snapshot.id) ?? false,
      revision: link?.revisions.get(snapshot.id),
      ...body, source, ...(summary ? { summary } : {}),
      ...(doc ? { questions: snapshotQuestionCounts(doc) } : {}),
    });
  }
  return views;
}

export type ReportDecisionView = {
  id: string;
  snapshotId: string;
  action: ReportDecisionAction;
  decidedBy: string;
  decidedAt: string;
};

function presentDecision(row: ReportDecisionRow): ReportDecisionView {
  return {
    id: row.id,
    snapshotId: row.snapshotId,
    action: row.action,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
  };
}

const snapshotViewSelection = z.object({
  brandId: z.string().trim().pipe(brandIdSchema).optional(),
  snapshotId: z.string().trim().pipe(z.uuid()),
});

export async function readFocusedSnapshot(
  db: QueryConnection,
  actorId: string,
  input: { brandId?: unknown; snapshotId: unknown },
  options: SnapshotStorageOptions = {},
): Promise<{ error: "INVALID_INPUT" | "NOT_FOUND" } | {
  scope: BrandReadScope;
  snapshot: ReportSnapshotRow;
  view: SnapshotView | undefined;
  decisions: ReportDecisionView[];
}> {
  const selection = snapshotViewSelection.safeParse(input);
  if (!selection.success) return { error: "INVALID_INPUT" };
  const scope = await workspaceBrandViewer(db, actorId, selection.data.brandId);
  if (!scope || !await requireOwnedBrand(db, scope.ownerId, scope.brandId)) return { error: "NOT_FOUND" };

  const dao = new ReportDao(db);
  const snapshot = await dao.findSnapshot(scope.ownerId, selection.data.snapshotId, scope.brandId);
  if (!snapshot) return { error: "NOT_FOUND" };
  const [views, decisions] = await Promise.all([
    snapshotViews(db, scope.ownerId, [snapshot], options),
    dao.listDecisions(scope.ownerId, scope.brandId, [snapshot.id]),
  ]);
  return { scope, snapshot: snapshotStatusView(snapshot), view: views.get(snapshot.id), decisions: decisions.map(presentDecision) };
}

function hasSavedComparison(json: string): boolean {
  try {
    const conclusions = readMetricConclusions(JSON.parse(json));
    return snapshotMetrics.some((metric) => {
      const value = conclusions[metric];
      return value !== undefined && value !== "missing";
    });
  } catch {
    return false;
  }
}

export async function listBrandDecisions(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  snapshotIds: readonly string[],
) {
  const adopted = await authorizeBrandViewer(db, actorId, brandId);
  if (!adopted) return { error: "NOT_FOUND" as const };
  const brand = await requireOwnedBrand(db, adopted.ownerId, brandId);
  if (!brand) return { error: "NOT_FOUND" as const };
  if (snapshotIds.length === 0) return { decisions: [] as ReportDecisionView[] };
  const rows = await new ReportDao(db).listDecisions(adopted.ownerId, brandId, snapshotIds);
  return { decisions: rows.map(presentDecision) };
}

export async function readSnapshotDecisions(
  db: QueryConnection,
  actorId: string,
  snapshotId: string,
) {
  const identity = await new ReportDao(db).snapshotIdentity(snapshotId);
  if (!identity) return { error: "NOT_FOUND" as const };
  const adopted = await authorizeBrandViewer(db, actorId, identity.brandId);
  if (!adopted || adopted.ownerId !== identity.ownerId) return { error: "NOT_FOUND" as const };
  const brand = await requireOwnedBrand(db, adopted.ownerId, identity.brandId);
  if (!brand) return { error: "NOT_FOUND" as const };
  const rows = await new ReportDao(db).listDecisions(adopted.ownerId, identity.brandId, [snapshotId]);
  return { decisions: rows.map(presentDecision) };
}

export async function saveReportDecision(
  db: DatabaseConnection,
  actorId: string,
  input: SaveReportDecisionInput,
  clock: Clock = decisionClock,
  options: SnapshotStorageOptions = {},
) {
  const access = await authorizeReportWrite(db, actorId, input.brandId);
  if ("error" in access) return { error: access.error };
  const ownerId = access.ownerId;
  const dao = new ReportDao(db);
  const identity = await dao.snapshotIdentity(input.snapshotId);
  if (!identity || identity.brandId !== input.brandId || identity.ownerId !== ownerId) {
    return { error: "NOT_FOUND" as const };
  }
  const brand = await requireOwnedBrand(db, ownerId, input.brandId);
  if (!brand) return { error: "NOT_FOUND" as const };
  const snapshot = await dao.findSnapshot(ownerId, input.snapshotId);
  if (!snapshot || snapshot.brandId !== input.brandId) return { error: "NOT_FOUND" as const };

  let json = snapshot.jsonBytes;
  if (!inlineSnapshot(snapshot)) {
    const stored = await readStoredSnapshot(db, ownerId, snapshot, options);
    if (!stored.ok) return { error: stored.error };
    json = stored.json;
  }
  if (!hasSavedComparison(json)) return { error: "NO_COMPARISON" as const };

  const now = clock();
  try {
    return await db.transaction(async (tx) => {
      const txAccess = await authorizeReportWrite(tx, actorId, input.brandId, now);
      if ("error" in txAccess) return { error: txAccess.error };
      if (txAccess.ownerId !== ownerId) return { error: "NOT_FOUND" as const };
      const writer = new ReportDao(tx);
      const current = await writer.findSnapshot(ownerId, input.snapshotId);
      if (!current || current.brandId !== input.brandId
        || current.jsonSha256 !== snapshot.jsonSha256
        || current.htmlSha256 !== snapshot.htmlSha256
        || current.jsonBytes !== snapshot.jsonBytes
        || current.htmlBytes !== snapshot.htmlBytes) {
        return { error: "NOT_FOUND" as const };
      }
      await writer.insertDecision({
        id: randomUUID(),
        brandId: input.brandId,
        ownerId,
        snapshotId: input.snapshotId,
        action: input.action,
        decidedBy: actorId,
        decidedAt: now,
        createdAt: now,
      });
      const decisions = (await writer.listDecisions(ownerId, input.brandId, [input.snapshotId])).map(presentDecision);
      if (!decisions.some((row) => row.action === input.action)) return { error: "NOT_FOUND" as const };
      return { decisions };
    });
  } catch {
    console.error("report-decision-write-failed", { brandId: input.brandId });
    return { error: "SERVICE_UNAVAILABLE" as const };
  }
}

export async function saveSnapshotDecision(
  db: DatabaseConnection,
  actorId: string,
  snapshotId: string,
  action: ReportDecisionAction,
  clock: Clock = decisionClock,
  options: SnapshotStorageOptions = {},
) {
  const identity = await new ReportDao(db).snapshotIdentity(snapshotId);
  if (!identity) return { error: "NOT_FOUND" as const };
  return saveReportDecision(db, actorId, { brandId: identity.brandId, snapshotId, action }, clock, options);
}
