import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { normalizeWorkspacePath } from "../../components/layout/workspace-section.ts";
import { officialCitationRange, parseOfficialReceipt, type OfficialCitation } from "../../lib/ai/official-sampling.ts";
import type { CacheStore } from "../../lib/cache/store.ts";
import { openCache } from "../../lib/cache/store.ts";
import type { DatabaseConnection, QueryConnection, TransactionConnection } from "../../lib/db/connection.ts";
import { BrandDao } from "../brands/dao.ts";
import { matchCitationAgainstOwnedAssets, suggestCitationOwnerships, type MatchingAsset } from "../brands/owned-assets-contracts.ts";
import { BrandOwnedAssetDao } from "../brands/owned-assets-dao.ts";
import { MonitoringDao, type MonitoringSlotRow } from "../monitoring/dao.ts";
import { authorizeBrandActor, authorizeBrandViewer, type BrandScope } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { PromptDao } from "../prompts/dao.ts";
import {
  type AppendReferenceInput,
  type BatchIngestResult,
  type BatchIngestSlotReason,
  type BatchIngestSlotResult,
  type CompleteManualInput,
  type EvidenceError,
  type IngestAdoptedInput,
  type IngestRunInput,
  type ReviseAnalysisInput,
  type SubmitManualInput,
  type UpdateCitationInput,
  canAppendReferenceLink,
  isNativeCitationOrigin,
  isReferenceLinkOrigin,
  qualifiesForC,
  resolveSamplingConditions,
} from "./contracts.ts";
import { EvidenceDao, type AnalysisRow, type CitationRow, type ObservationRow } from "./dao.ts";
import { invalidateEvidenceOverview } from "./overview-cache.ts";
import {
  analysisRuleVersion,
  citationPoolEligibility,
  classifyLabels,
  evaluateConsumerSearchEvidence,
  evaluateOfficialSiteCitation,
  fingerprintAnswer,
  networkTriggerToTriState,
  normalizeUrl,
  officialAttemptCapture,
  officialSearchEvidence,
  parseStoredConsumerSearchEvidence,
  serializeConsumerSearchEvidence,
  type OfficialSiteCitationNotice,
} from "./rules.ts";

type Failure = { error: EvidenceError; next?: string | null };
type Clock = () => string;

function denied(error: EvidenceError, next?: string | null): Failure {
  return { error, next: next ?? null };
}

function wroteObservation(result: unknown): result is { observation: unknown } {
  return result !== null && typeof result === "object" && "observation" in result;
}

export async function releaseOverview<T>(ownerId: string, brandId: string, result: T, cache?: CacheStore) {
  if (wroteObservation(result)) await invalidateEvidenceOverview(ownerId, brandId, cache ?? openCache());
  return result;
}

function operationFingerprint(input: unknown) {
  return createHash("sha256").update(JSON.stringify(input), "utf8").digest("hex");
}

function isUniqueViolation(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return /unique|duplicate key/i.test(message);
}

async function replayAdoptedSlot(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  slotId: string,
) {
  const dao = new EvidenceDao(db);
  const prior = await dao.observationBySlot(ownerId, brandId, slotId);
  if (!prior || prior.evidenceState === "draft_evidence") return null;
  const [citations, analyses] = await Promise.all([
    dao.citationsFor(prior.id),
    dao.analysesFor(prior.id),
  ]);
  return { ...detailPayload(prior, citations, analyses), replayed: true as const };
}

async function owned(dao: EvidenceDao, ownerId: string, brandId: string) {
  const brand = await dao.lockBrand(brandId, ownerId);
  if (!brand) return denied("NOT_FOUND");
  if (brand.status !== "active" || brand.frozen === 1) return denied("NOT_ENTITLED");
  return brand;
}

export async function authorizeEvidenceWrite(
  connection: QueryConnection,
  actorId: string,
  brandId: string,
  now: string,
): Promise<BrandScope | Failure> {
  const write = await authorizeBrandActor(connection, actorId, brandId, "write", now);
  if (write) return write;
  const read = await authorizeBrandActor(connection, actorId, brandId, "read", now);
  if (read) return denied(read.role === "read_only" ? "FORBIDDEN" : "NOT_ENTITLED");
  const actor = await new TeamAccessDao(connection).brandActor(actorId, brandId);
  if (actor && (actor.frozenAt || actor.status !== "active")) {
    const groupOpen = actor.groupId === null || actor.groupActive !== 0;
    const grantOpen = actor.role !== null && actor.active === 1 && (actor.expiresAt === null || actor.expiresAt > now);
    const isImplicitOwner = actor.ownerId === actorId && actor.hasGrant !== 1;
    if (groupOpen && (isImplicitOwner || (grantOpen && (actor.role === "owner" || actor.role === "member")))) {
      return denied("NOT_ENTITLED");
    }
    if (groupOpen && grantOpen && actor.role === "read_only") {
      return denied("FORBIDDEN");
    }
  }
  return denied("NOT_FOUND");
}

const credentialPattern = /password|passwd|session[_-]?token|cookie|authorization/i;

function buildCitations(
  observationId: string,
  brandId: string,
  createdAt: string,
  citations: Array<{
    rawUrl: string;
    citationOrigin: CitationRow["citationOrigin"];
    positionLabel?: string | null;
    ownership?: CitationRow["ownership"];
    pageStatus?: CitationRow["pageStatus"];
  }>,
): CitationRow[] {
  const seen = new Set<string>();
  const rows: CitationRow[] = [];
  for (const item of citations) {
    const normalizedUrl = normalizeUrl(item.rawUrl);
    const key = `${item.citationOrigin}\n${normalizedUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      id: randomUUID(),
      observationId,
      brandId,
      rawUrl: item.rawUrl,
      normalizedUrl,
      citationOrigin: item.citationOrigin,
      positionLabel: item.positionLabel ?? null,
      ownership: item.ownership ?? "unknown",
      pageStatus: item.pageStatus ?? "unknown",
      createdAt,
    });
  }
  return rows;
}

function resolveManualWrite(
  input: SubmitManualInput | CompleteManualInput,
  existingConsumerSearchRaw?: string | null,
) {
  const searchNote = input.consumerSearchEvidence?.note ?? "";
  const searchQueries = (input.consumerSearchEvidence?.visibleQueries ?? []).join("\n");
  if (credentialPattern.test(`${input.answerText}\n${input.locatorRef ?? ""}\n${searchNote}\n${searchQueries}`)) {
    return denied("INVALID_INPUT");
  }
  const missingAnswer = input.answerText.trim().length === 0;
  const missingCitation = input.citationSetState === "missing";
  const missingLocator = !input.locatorRef;
  const missingCollector = !input.collectorId;
  const incomplete = missingAnswer || missingCitation || missingLocator || missingCollector;
  const evidenceState = incomplete ? "draft_evidence" as const : input.contested ? "contested" as const : "complete" as const;
  const conditions = resolveSamplingConditions({
    region: input.region,
    targetRegion: input.targetRegion,
    observedRegion: input.observedRegion,
    newSession: input.newSession,
    productMode: input.productMode,
  });
  if (!conditions) return denied("INVALID_INPUT");
  const consumerSearch = evaluateConsumerSearchEvidence({
    requestedNetworkMode: input.requestedNetworkMode,
    evidence: input.consumerSearchEvidence === undefined
      ? parseStoredConsumerSearchEvidence(existingConsumerSearchRaw)
      : input.consumerSearchEvidence,
  });
  const missingReason = incomplete
    ? [
      missingAnswer ? "answer-missing" : null,
      missingCitation ? "citation-fields-missing" : null,
      missingLocator ? "locator-missing" : null,
      missingCollector ? "collector-missing" : null,
    ].filter(Boolean).join(",")
    : null;
  return { evidenceState, conditions, missingReason, consumerSearch };
}

function manualAnalysis(
  observationId: string,
  input: SubmitManualInput | CompleteManualInput,
  evidenceState: "complete" | "contested",
  labels: ReturnType<typeof classifyLabels>,
  now: string,
): AnalysisRow {
  return {
    id: randomUUID(),
    observationId,
    brandId: input.brandId,
    version: 1,
    entityVersion: input.entityVersion,
    ruleVersion: analysisRuleVersion,
    mentioned: labels.mentioned,
    recommended: labels.recommended,
    officialSiteCited: labels.officialSiteCited,
    evidenceSpan: input.evidenceSpan ?? labels.evidenceSpan,
    status: evidenceState === "contested" ? "needs_review" : labels.status,
    revisedFrom: null,
    reason: null,
    reviewerId: null,
    createdAt: now,
  };
}

function detailPayload(
  observation: ObservationRow,
  citations: CitationRow[],
  analyses: AnalysisRow[],
  activeOwnedAssets: readonly MatchingAsset[] = [],
) {
  const latest = analyses.at(-1) ?? null;
  const pool = citationPoolEligibility(observation.citationSetState);
  const { consumerSearchEvidence: rawEvidence, ...original } = observation;
  const consumer = observation.sourceMode === "consumer_ui"
    ? evaluateConsumerSearchEvidence({
      requestedNetworkMode: observation.requestedNetworkMode,
      evidence: parseStoredConsumerSearchEvidence(rawEvidence),
    })
    : null;
  const networkTrigger = consumer?.networkTrigger ?? observation.networkTrigger;
  return {
    observation: { ...original, networkTrigger },
    citations,
    citationSuggestions: suggestCitationOwnerships(citations, activeOwnedAssets),
    analyses,
    latestAnalysis: latest,
    consumerSearchEvidence: consumer?.stored ?? null,
    searchTriggered: networkTriggerToTriState(networkTrigger),
    citationPool: {
      inC: pool.inC,
      cited: qualifiesForC(observation.citationSetState) && citations.some(
        (item) => isNativeCitationOrigin(item.citationOrigin),
      ),
      reason: pool.reason,
    },
  };
}

type AdoptedSlotInput = {
  brandId: string;
  slotId: string;
  brandName?: string;
  aliases?: string[];
  officialWebsite?: string | null;
  mentioned?: IngestAdoptedInput["mentioned"];
  recommended?: IngestAdoptedInput["recommended"];
  officialSiteCited?: IngestAdoptedInput["officialSiteCited"];
  evidenceSpan?: string | null;
  citations?: IngestAdoptedInput["citations"];
  citationSetState?: IngestAdoptedInput["citationSetState"];
  targetRegion?: string;
  observedRegion?: string;
  newSession?: IngestAdoptedInput["newSession"];
  productMode?: IngestAdoptedInput["productMode"];
};

async function activeAssetsForCitations(
  db: QueryConnection,
  brandId: string,
  citations: readonly CitationRow[],
): Promise<MatchingAsset[]> {
  if (!citations.some((item) => isNativeCitationOrigin(item.citationOrigin))) return [];
  return new BrandOwnedAssetDao(db).listActiveByBrand(brandId);
}

// Never persist a transient suggestion or its proof in evidence operation receipts.
async function withCurrentSuggestions<T extends ReturnType<typeof detailPayload>>(
  db: QueryConnection, result: T, cache?: CacheStore,
) {
  const { brandId, ownerId } = result.observation;
  await releaseOverview(ownerId, brandId, result, cache);
  const assets = await activeAssetsForCitations(db, brandId, result.citations);
  return { ...result, citationSuggestions: suggestCitationOwnerships(result.citations, assets) };
}

async function persistAdoptedSlot(
  tx: TransactionConnection,
  dao: EvidenceDao,
  ownerId: string,
  input: AdoptedSlotInput,
  now: string,
): Promise<Failure | (ReturnType<typeof detailPayload> & { replayed: boolean })> {
  const prior = await dao.observationBySlot(ownerId, input.brandId, input.slotId);
  if (prior && prior.evidenceState !== "draft_evidence") {
    const [priorCitations, priorAnalyses] = await Promise.all([
      dao.citationsFor(prior.id),
      dao.analysesFor(prior.id),
    ]);
    return { ...detailPayload(prior, priorCitations, priorAnalyses), replayed: true as const };
  }

  const adopted = await dao.adoptedAttempt(ownerId, input.brandId, input.slotId);
  if (!adopted?.rawText || adopted.rawText.trim().length === 0) return denied("NOT_FOUND");

  const prompt = await new PromptDao(tx, input.brandId).version(adopted.promptSetId);
  const questionText = prompt?.content.questions.find((item) => item.id === adopted.questionId)?.text
    ?? adopted.questionId;
  const targetEntityVersion = prompt?.entityVersion ?? adopted.entityVersion;

  const historicalBrand = await new BrandDao(tx).version(ownerId, input.brandId, targetEntityVersion);
  if (!historicalBrand) return denied("ENTITY_VERSION_MISSING");

  const official = adopted.transport === "official_api";
  const captured = official ? officialAttemptCapture(adopted.receipt) : null;
  const conditions = resolveSamplingConditions(official ? {
    region: adopted.region,
    targetRegion: adopted.region,
    observedRegion: "unknown",
    newSession: "unknown",
    productMode: "unknown",
  } : {
    region: adopted.region,
    targetRegion: input.targetRegion,
    observedRegion: input.observedRegion,
    newSession: input.newSession,
    productMode: input.productMode,
  });
  if (!conditions) return denied("INVALID_INPUT");

  const brandName = input.brandName ?? historicalBrand.fields.name;
  const aliases = input.aliases ?? historicalBrand.fields.aliases;
  const officialWebsite = input.officialWebsite !== undefined
    ? input.officialWebsite
    : (historicalBrand.fields.website || null);

  const observationId = randomUUID();
  const citationSetState = captured?.citationSetState
    ?? input.citationSetState
    ?? (input.citations ? "complete" : "missing");
  const citations = buildCitations(observationId, input.brandId, now, captured?.citations ?? input.citations ?? []);
  const labels = classifyLabels({
    answerText: adopted.rawText,
    brandName,
    aliases,
    officialWebsite,
    citationSetState,
    citations,
    mentioned: input.mentioned,
    recommended: input.recommended,
    officialSiteCited: input.officialSiteCited,
  });

  const observation: ObservationRow = {
    id: observationId,
    brandId: input.brandId,
    ownerId,
    slotId: input.slotId,
    attemptId: adopted.attemptId,
    sourceMode: adopted.track,
    captureMethod: adopted.transport === "isolated" ? "isolated" : "official_api",
    questionText,
    answerText: adopted.rawText,
    fingerprint: fingerprintAnswer(questionText, adopted.rawText),
    capturedAt: now,
    region: conditions.region,
    targetRegion: conditions.targetRegion,
    observedRegion: conditions.observedRegion,
    newSession: conditions.newSession,
    productMode: conditions.productMode,
    networkTrigger: captured?.networkTrigger ?? "unknown",
    consumerSearchEvidence: null,
    language: adopted.language,
    requestedNetworkMode: adopted.requestedNetworkMode,
    entityVersion: targetEntityVersion,
    citationSetState,
    evidenceState: "complete",
    locatorRef: null,
    collectorId: null,
    missingReason: citationSetState === "missing" ? "citation-fields-missing" : null,
    createdAt: now,
  };

  const analysis: AnalysisRow = {
    id: randomUUID(),
    observationId,
    brandId: input.brandId,
    version: 1,
    entityVersion: targetEntityVersion,
    ruleVersion: analysisRuleVersion,
    mentioned: labels.mentioned,
    recommended: labels.recommended,
    officialSiteCited: labels.officialSiteCited,
    evidenceSpan: input.evidenceSpan ?? labels.evidenceSpan,
    status: labels.status,
    revisedFrom: null,
    reason: null,
    reviewerId: null,
    createdAt: now,
  };

  await dao.insertObservation(observation);
  await dao.insertCitations(citations);
  await dao.insertAnalysis(analysis);
  return { ...detailPayload(observation, citations, [analysis]), replayed: false as const };
}

function slotStatusSkipReason(status: MonitoringSlotRow["status"]): BatchIngestSlotReason {
  switch (status) {
    case "queued": return "slot_queued";
    case "running": return "slot_running";
    case "paused": return "slot_paused";
    case "failed": return "slot_failed";
    case "cancelled": return "slot_cancelled";
    case "reconciliation_required": return "slot_reconciliation_required";
    default: return "ingest_failed";
  }
}

function mapSlotPersistError(error: EvidenceError): BatchIngestSlotReason {
  switch (error) {
    case "ENTITY_VERSION_MISSING": return "entity_version_missing";
    case "NOT_FOUND": return "adopted_answer_missing";
    case "INVALID_INPUT": return "invalid_sampling_conditions";
    case "NOT_ENTITLED":
    case "FORBIDDEN":
      return "brand_not_entitled";
    default:
      return "ingest_failed";
  }
}

export async function ingestAdoptedObservation(
  db: DatabaseConnection,
  actorId: string,
  input: IngestAdoptedInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  let result: Awaited<ReturnType<typeof replayAdoptedSlot>> | Failure | (ReturnType<typeof detailPayload> & { replayed: boolean });
  try {
    result = await db.transaction(async (tx) => {
      const now = clock();
      const access = await authorizeEvidenceWrite(tx, actorId, input.brandId, now);
      if ("error" in access) return access;

      const dao = new EvidenceDao(tx);
      const existing = await dao.operationRecord(actorId, input.operationId);
      if (existing) {
        if (existing.fingerprint !== operationFingerprint(input)) return denied("OPERATION_CONFLICT");
        return { ...JSON.parse(existing.result) as ReturnType<typeof detailPayload>, replayed: true as const };
      }

      const brand = await owned(dao, access.ownerId, input.brandId);
      if ("error" in brand) return brand;

      const persisted = await persistAdoptedSlot(tx, dao, access.ownerId, input, now);
      if ("error" in persisted) return persisted;
      if (persisted.replayed) return persisted;

      await dao.recordOperation(actorId, input.operationId, operationFingerprint(input), persisted, now, input.brandId);
      return persisted;
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const access = await authorizeEvidenceWrite(db, actorId, input.brandId, clock());
    if ("error" in access) return access;
    result = await replayAdoptedSlot(db, access.ownerId, input.brandId, input.slotId);
    if (!result) throw error;
  }
  if (!wroteObservation(result)) return result;
  return withCurrentSuggestions(db, result, cache);
}

export async function ingestAdoptedRunObservations(
  db: DatabaseConnection,
  actorId: string,
  input: IngestRunInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
): Promise<Failure | BatchIngestResult> {
  const startedAt = clock();
  const access = await authorizeEvidenceWrite(db, actorId, input.brandId, startedAt);
  if ("error" in access) return access;

  const operationKey = `ingest-run:${input.operationId}`;
  const fingerprint = operationFingerprint({
    action: input.action,
    brandId: input.brandId,
    runId: input.runId,
  });

  const dao = new EvidenceDao(db);
  const existing = await dao.operationRecord(actorId, operationKey);
  if (existing) {
    if (existing.fingerprint !== fingerprint) return denied("OPERATION_CONFLICT");
    const stored = JSON.parse(existing.result) as BatchIngestResult;
    return { ...stored, replayed: true };
  }

  const brand = await owned(dao, access.ownerId, input.brandId);
  if ("error" in brand) return brand;

  const monitoringDao = new MonitoringDao(db);
  const run = await monitoringDao.runForOwner(access.ownerId, input.runId);
  if (!run || run.brandId !== input.brandId) return denied("NOT_FOUND");

  const slots = await monitoringDao.slots([run.id]);
  const runPrompt = await new PromptDao(db, input.brandId).version(run.promptSetId);
  const questionTextById = new Map((runPrompt?.content.questions ?? []).map((item) => [item.id, item.text]));

  const results: BatchIngestSlotResult[] = [];
  let adoptedSlots = 0;
  let ingestedCount = 0;
  let reusedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const slot of slots) {
    const base = {
      slotId: slot.id,
      questionId: slot.questionId,
      questionText: questionTextById.get(slot.questionId) ?? slot.questionId,
      channelId: slot.channelId,
      channelVersion: slot.channelVersion,
      repeatIndex: slot.repeatIndex,
      slotStatus: slot.status,
    };

    if (slot.status !== "succeeded") {
      skippedCount += 1;
      results.push({
        ...base,
        outcome: "skipped",
        reason: slotStatusSkipReason(slot.status),
        observationId: null,
        analysisVersion: null,
      });
      continue;
    }

    adoptedSlots += 1;
    let slotResult: Pick<BatchIngestSlotResult, "outcome" | "reason" | "observationId" | "analysisVersion">;
    try {
      slotResult = await db.transaction(async (tx) => {
        const now = clock();
        const txAccess = await authorizeEvidenceWrite(tx, actorId, input.brandId, now);
        if ("error" in txAccess) {
          return {
            outcome: "failed" as const,
            reason: "brand_not_entitled" as const,
            observationId: null,
            analysisVersion: null,
          };
        }
        const txDao = new EvidenceDao(tx);
        const txBrand = await owned(txDao, txAccess.ownerId, input.brandId);
        if ("error" in txBrand) {
          return {
            outcome: "failed" as const,
            reason: "brand_not_entitled" as const,
            observationId: null,
            analysisVersion: null,
          };
        }
        const persisted = await persistAdoptedSlot(tx, txDao, txAccess.ownerId, {
          brandId: input.brandId,
          slotId: slot.id,
          brandName: input.brandName,
          aliases: input.aliases,
          officialWebsite: input.officialWebsite,
        }, now);
        if ("error" in persisted) {
          return {
            outcome: "failed" as const,
            reason: mapSlotPersistError(persisted.error),
            observationId: null,
            analysisVersion: null,
          };
        }
        if (persisted.replayed) {
          return {
            outcome: "reused" as const,
            reason: "already_ingested" as const,
            observationId: persisted.observation.id,
            analysisVersion: persisted.latestAnalysis?.version ?? null,
          };
        }
        return {
          outcome: "ingested" as const,
          reason: null,
          observationId: persisted.observation.id,
          analysisVersion: persisted.latestAnalysis?.version ?? 1,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const replayed = await replayAdoptedSlot(db, access.ownerId, input.brandId, slot.id);
        if (replayed) {
          slotResult = {
            outcome: "reused",
            reason: "already_ingested",
            observationId: replayed.observation.id,
            analysisVersion: replayed.latestAnalysis?.version ?? null,
          };
        } else {
          console.error("batch-ingest-slot-failed", {
            brandId: input.brandId,
            runId: input.runId,
            slotId: slot.id,
            errorName: error instanceof Error ? error.name : "unknown",
          });
          slotResult = {
            outcome: "failed",
            reason: "ingest_failed",
            observationId: null,
            analysisVersion: null,
          };
        }
      } else {
        console.error("batch-ingest-slot-failed", {
          brandId: input.brandId,
          runId: input.runId,
          slotId: slot.id,
          errorName: error instanceof Error ? error.name : "unknown",
        });
        slotResult = {
          outcome: "failed",
          reason: "ingest_failed",
          observationId: null,
          analysisVersion: null,
        };
      }
    }

    if (slotResult.outcome === "ingested") ingestedCount += 1;
    else if (slotResult.outcome === "reused") reusedCount += 1;
    else failedCount += 1;
    results.push({ ...base, ...slotResult });
  }

  if (ingestedCount > 0) {
    await invalidateEvidenceOverview(access.ownerId, input.brandId, cache ?? openCache());
  }

  const payload: BatchIngestResult = {
    runId: run.id,
    brandId: input.brandId,
    replayed: false,
    summary: {
      totalSlots: slots.length,
      adoptedSlots,
      ingestedCount,
      reusedCount,
      skippedCount,
      failedCount,
    },
    slots: results,
  };

  try {
    await dao.recordOperation(actorId, operationKey, fingerprint, payload, clock(), input.brandId);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const race = await dao.operationRecord(actorId, operationKey);
    if (!race) throw error;
    if (race.fingerprint !== fingerprint) return denied("OPERATION_CONFLICT");
    const stored = JSON.parse(race.result) as BatchIngestResult;
    return { ...stored, replayed: true };
  }

  return payload;
}

async function replayManualOperation(dao: EvidenceDao, actorId: string, input: SubmitManualInput | CompleteManualInput) {
  const existing = await dao.operationRecord(actorId, input.operationId);
  if (!existing) return null;
  if (existing.fingerprint !== operationFingerprint(input)) return denied("OPERATION_CONFLICT");
  const stored = JSON.parse(existing.result) as ReturnType<typeof detailPayload> & { incomplete: boolean };
  return { ...stored, replayed: true as const, ...(stored.incomplete && { error: "EVIDENCE_INCOMPLETE" as const }) };
}

export async function submitManualEvidence(
  db: DatabaseConnection,
  actorId: string,
  input: SubmitManualInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  const result = await db.transaction(async (tx) => {
    const now = clock();
    const access = await authorizeEvidenceWrite(tx, actorId, input.brandId, now);
    if ("error" in access) return access;

    const dao = new EvidenceDao(tx);
    const replay = await replayManualOperation(dao, actorId, input);
    if (replay) return replay;

    const brand = await owned(dao, access.ownerId, input.brandId);
    if ("error" in brand) return brand;

    if (input.slotId && !await dao.hasConsumerSlot(access.ownerId, input.brandId, input.slotId)) {
      return denied("NOT_FOUND");
    }
    const resolved = resolveManualWrite(input);
    if ("error" in resolved) return resolved;
    const { evidenceState, conditions, missingReason, consumerSearch } = resolved;

    const observationId = randomUUID();
    const citations = evidenceState === "draft_evidence" && input.citationSetState === "missing"
      ? []
      : buildCitations(observationId, input.brandId, now, input.citations);
    const labels = classifyLabels({
      answerText: input.answerText,
      brandName: input.brandName,
      aliases: input.aliases,
      officialWebsite: input.officialWebsite,
      citationSetState: input.citationSetState,
      citations,
      mentioned: input.mentioned,
      recommended: input.recommended,
      officialSiteCited: input.officialSiteCited,
    });

    const observation: ObservationRow = {
      id: observationId,
      brandId: input.brandId,
      ownerId: access.ownerId,
      slotId: input.slotId ?? null,
      attemptId: null,
      sourceMode: "consumer_ui",
      captureMethod: "manual",
      questionText: input.questionText,
      answerText: input.answerText,
      fingerprint: fingerprintAnswer(input.questionText, input.answerText),
      capturedAt: now,
      region: conditions.region,
      targetRegion: conditions.targetRegion,
      observedRegion: conditions.observedRegion,
      newSession: conditions.newSession,
      productMode: conditions.productMode,
      networkTrigger: consumerSearch.networkTrigger,
      consumerSearchEvidence: serializeConsumerSearchEvidence(consumerSearch.stored),
      language: input.language,
      requestedNetworkMode: input.requestedNetworkMode,
      entityVersion: input.entityVersion,
      citationSetState: input.citationSetState,
      evidenceState,
      locatorRef: input.locatorRef ?? null,
      collectorId: input.collectorId ?? null,
      missingReason,
      createdAt: now,
    };

    const analyses: AnalysisRow[] = [];
    if (evidenceState === "complete" || evidenceState === "contested") {
      analyses.push(manualAnalysis(observationId, input, evidenceState, labels, now));
    }

    await dao.insertObservation(observation);
    await dao.insertCitations(citations);
    for (const analysis of analyses) await dao.insertAnalysis(analysis);
    const payload = {
      ...detailPayload(observation, citations, analyses),
      replayed: false as const,
      incomplete: evidenceState === "draft_evidence",
    };
    await dao.recordOperation(actorId, input.operationId, operationFingerprint(input), payload, now, input.brandId);
    if (evidenceState === "draft_evidence") {
      return { ...payload, error: "EVIDENCE_INCOMPLETE" as const };
    }
    return payload;
  });
  if (!wroteObservation(result)) return result;
  return withCurrentSuggestions(db, result, cache);
}

export async function completeManualEvidence(
  db: DatabaseConnection,
  actorId: string,
  input: CompleteManualInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  const result = await db.transaction(async (tx) => {
    const now = clock();
    const access = await authorizeEvidenceWrite(tx, actorId, input.brandId, now);
    if ("error" in access) return access;

    const dao = new EvidenceDao(tx);
    const current = await dao.lockObservation(access.ownerId, input.observationId);
    if (!current || current.brandId !== input.brandId) return denied("NOT_FOUND");

    const replay = await replayManualOperation(dao, actorId, input);
    if (replay) return replay;

    const brand = await owned(dao, access.ownerId, input.brandId);
    if ("error" in brand) return brand;

    if (
      current.evidenceState !== "draft_evidence"
      || current.sourceMode !== "consumer_ui"
      || (current.captureMethod !== "manual" && current.captureMethod !== "assisted")
    ) {
      return denied("EVIDENCE_LOCKED");
    }
    if (current.slotId && !await dao.hasConsumerSlot(access.ownerId, input.brandId, current.slotId)) {
      return denied("NOT_FOUND");
    }
    const resolved = resolveManualWrite(input, current.consumerSearchEvidence);
    if ("error" in resolved) return resolved;

    const { evidenceState, conditions, missingReason, consumerSearch } = resolved;
    const built = evidenceState === "draft_evidence" && input.citationSetState === "missing"
      ? []
      : buildCitations(current.id, input.brandId, now, input.citations);
    const references = (await dao.citationsFor(current.id))
      .filter((item) => isReferenceLinkOrigin(item.citationOrigin));
    const newCitations = built.filter((item) => !references.some(
      (reference) => reference.citationOrigin === item.citationOrigin && reference.normalizedUrl === item.normalizedUrl,
    ));
    const citations = [...newCitations, ...references];
    const labels = classifyLabels({
      answerText: input.answerText,
      brandName: input.brandName,
      aliases: input.aliases,
      officialWebsite: input.officialWebsite,
      citationSetState: input.citationSetState,
      citations,
      mentioned: input.mentioned,
      recommended: input.recommended,
      officialSiteCited: input.officialSiteCited,
    });
    const observation: ObservationRow = {
      ...current,
      questionText: input.questionText,
      answerText: input.answerText,
      fingerprint: fingerprintAnswer(input.questionText, input.answerText),
      region: conditions.region,
      language: input.language,
      requestedNetworkMode: input.requestedNetworkMode,
      entityVersion: input.entityVersion,
      citationSetState: input.citationSetState,
      evidenceState,
      locatorRef: input.locatorRef ?? null,
      collectorId: input.collectorId ?? null,
      missingReason,
      targetRegion: conditions.targetRegion,
      observedRegion: conditions.observedRegion,
      newSession: conditions.newSession,
      productMode: conditions.productMode,
      networkTrigger: consumerSearch.networkTrigger,
      consumerSearchEvidence: serializeConsumerSearchEvidence(consumerSearch.stored),
    };
    const updated = await dao.updateDraftObservation(observation);
    if (!updated) return denied("EVIDENCE_LOCKED");
    await dao.replaceDraftCitations(current.id, input.brandId, newCitations);

    const analyses: AnalysisRow[] = [];
    if (evidenceState === "complete" || evidenceState === "contested") {
      analyses.push(manualAnalysis(current.id, input, evidenceState, labels, now));
    }
    for (const analysis of analyses) await dao.insertAnalysis(analysis);
    const payload = {
      ...detailPayload(observation, citations, analyses),
      replayed: false as const,
      incomplete: evidenceState === "draft_evidence",
    };
    await dao.recordOperation(actorId, input.operationId, operationFingerprint(input), payload, now, input.brandId);
    if (evidenceState === "draft_evidence") return { ...payload, error: "EVIDENCE_INCOMPLETE" as const };
    return payload;
  });
  if (!wroteObservation(result)) return result;
  return withCurrentSuggestions(db, result, cache);
}

export async function appendReferenceLink(
  db: DatabaseConnection,
  actorId: string,
  input: AppendReferenceInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  let result: Failure | (ReturnType<typeof detailPayload> & { replayed: boolean; deduped: boolean });
  try {
    result = await db.transaction(async (tx) => {
      const now = clock();
      const access = await authorizeEvidenceWrite(tx, actorId, input.brandId, now);
      if ("error" in access) return access;

      const dao = new EvidenceDao(tx);
      const existing = await dao.operation(actorId, input.operationId);
      if (existing) {
        const stored = JSON.parse(existing) as ReturnType<typeof detailPayload> & { deduped: boolean };
        return { ...stored, replayed: true as const };
      }

      const brand = await owned(dao, access.ownerId, input.brandId);
      if ("error" in brand) return brand;

      const observation = await dao.lockObservation(access.ownerId, input.observationId);
      if (!observation || observation.brandId !== input.brandId) return denied("NOT_FOUND");
      if (!canAppendReferenceLink(observation.evidenceState)) return denied("INVALID_INPUT");

      let url: URL;
      try {
        url = new URL(input.rawUrl);
      } catch {
        return denied("INVALID_INPUT");
      }
      if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
        return denied("INVALID_INPUT");
      }

      const current = await dao.citationsFor(observation.id);
      const normalizedUrl = normalizeUrl(url.toString());
      const duplicate = current.some((item) => item.citationOrigin === input.citationOrigin && item.normalizedUrl === normalizedUrl);
      const row: CitationRow = {
        id: randomUUID(),
        observationId: observation.id,
        brandId: input.brandId,
        rawUrl: url.toString(),
        normalizedUrl,
        citationOrigin: input.citationOrigin,
        positionLabel: null,
        ownership: "unknown",
        pageStatus: "unknown",
        createdAt: now,
      };
      if (!duplicate) await dao.insertCitations([row]);
      const citations = duplicate ? current : [...current, row];
      const analyses = await dao.analysesFor(observation.id);
      const payload = {
        ...detailPayload(observation, citations, analyses),
        replayed: false as const,
        deduped: duplicate,
      };
      await dao.recordOperation(actorId, input.operationId, operationFingerprint(input), payload, now, input.brandId);
      return payload;
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const access = await authorizeEvidenceWrite(db, actorId, input.brandId, clock());
    if ("error" in access) return access;
    const existing = await new EvidenceDao(db).operation(actorId, input.operationId);
    if (!existing) throw error;
    const stored = JSON.parse(existing) as ReturnType<typeof detailPayload> & { deduped: boolean };
    result = { ...stored, replayed: true };
  }
  return releaseOverview(wroteObservation(result) ? result.observation.ownerId : actorId, input.brandId, result, cache);
}

function citationUpdateFingerprint(input: UpdateCitationInput) {
  return operationFingerprint({
    action: input.action,
    brandId: input.brandId,
    observationId: input.observationId,
    citationId: input.citationId,
    suggestedAssetId: input.suggestedAssetId,
    ownership: input.ownership,
    pageStatus: input.pageStatus,
  });
}

export async function updateCitationOwnership(
  db: DatabaseConnection,
  actorId: string,
  input: UpdateCitationInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  const operationKey = `update-citation:${input.operationId}`;
  const fingerprint = citationUpdateFingerprint(input);
  function replay(storedFingerprint: string) {
    if (storedFingerprint !== fingerprint) return denied("OPERATION_CONFLICT");
    return {
      citation: { id: input.citationId, ownership: input.ownership, pageStatus: input.pageStatus },
      replayed: true as const,
    };
  }

  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      const access = await authorizeBrandActor(tx, actorId, input.brandId, "write", clock());
      if (!access) return denied("NOT_FOUND");

      const dao = new EvidenceDao(tx);
      const existing = await dao.operationRecord(actorId, operationKey);
      if (existing) return replay(existing.fingerprint);

      const observation = await dao.lockObservation(access.ownerId, input.observationId);
      if (!observation || observation.brandId !== input.brandId) return denied("NOT_FOUND");

      if (input.suggestedAssetId) {
        // Serialize confirmation with revocation and check the actual stored native URL.
        const asset = await new BrandOwnedAssetDao(tx).findById(input.brandId, input.suggestedAssetId, true);
        const target = (await dao.citationsFor(observation.id)).find((row) => row.id === input.citationId);
        if (!asset || !target || matchCitationAgainstOwnedAssets(target, [asset])?.suggestedOwnership !== input.ownership) {
          return denied("SUGGESTION_EXPIRED");
        }
      }
      const citation = await dao.updateNativeCitationStatus({
        id: input.citationId,
        observationId: observation.id,
        brandId: input.brandId,
        ownership: input.ownership,
        pageStatus: input.pageStatus,
      });
      if (!citation) {
        const exists = await dao.citationExists(observation.id, input.brandId, input.citationId);
        return denied(exists ? "INVALID_INPUT" : "NOT_FOUND");
      }

      const now = clock();
      await dao.recordOperation(actorId, operationKey, fingerprint, null, now, input.brandId);
      await dao.recordCitationRevision(access.ownerId, input.brandId, randomUUID(), now);
      return { citation, replayed: false as const, ownerId: access.ownerId };
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    if (!await authorizeBrandActor(db, actorId, input.brandId, "write", clock())) return denied("NOT_FOUND");
    const existing = await new EvidenceDao(db).operationRecord(actorId, operationKey);
    if (!existing) throw error;
    return replay(existing.fingerprint);
  }
  if (!("ownerId" in outcome)) return outcome;
  await invalidateEvidenceOverview(outcome.ownerId, input.brandId, cache ?? openCache());
  return { citation: outcome.citation, replayed: outcome.replayed };
}

export async function readManualEvidenceContext(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
) {
  const adopted = await authorizeBrandActor(db, actorId, brandId, "write");
  if (!adopted) return null;
  const ownerId = adopted.ownerId;
  const brand = await new BrandDao(db).version(ownerId, brandId);
  if (!brand || brand.status !== "active") return null;
  const source = await new PromptDao(db, brandId).latestClusterSource();
  return {
    brandId: brand.id,
    brandName: brand.fields.name,
    aliases: brand.fields.aliases,
    officialWebsite: brand.fields.website || null,
    entityVersion: brand.entityVersion,
    region: brand.fields.region,
    language: brand.fields.language,
    questions: (source?.questions ?? [])
      .filter((item) => item.text.trim().length > 0)
      .slice(0, 30)
      .map((item) => ({ id: item.id, text: item.text })),
  };
}

function parseOfficialWebsite(brandContent: string | null): string | null {
  if (!brandContent) return null;
  try {
    const parsed = JSON.parse(brandContent);
    if (parsed && typeof parsed === "object" && "website" in parsed && typeof parsed.website === "string") {
      const trimmed = parsed.website.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
  } catch {
    return null;
  }
  return null;
}

export async function appendAnalysisRevision(
  tx: TransactionConnection,
  actorId: string,
  input: ReviseAnalysisInput,
  clock: Clock = () => new Date().toISOString(),
) {
  const now = clock();
  const access = await authorizeEvidenceWrite(tx, actorId, input.brandId, now);
  if ("error" in access) return access;

  const dao = new EvidenceDao(tx);
  const existing = await dao.operation(actorId, input.operationId);
  if (existing) return JSON.parse(existing) as ReturnType<typeof detailPayload> & {
    replayed: true;
    officialSiteCitation: OfficialSiteCitationNotice;
  };

  const brand = await owned(dao, access.ownerId, input.brandId);
  if ("error" in brand) return brand;

  const observation = await dao.observationForOwner(access.ownerId, input.observationId);
  if (!observation || observation.brandId !== input.brandId) return denied("NOT_FOUND");

  const latest = await dao.latestAnalysis(observation.id);
  if (!latest) return denied("NOT_FOUND");
  if (latest.version !== input.expectedVersion) return denied("VERSION_CONFLICT");

  const historicalBrand = await new BrandDao(tx).version(access.ownerId, observation.brandId, observation.entityVersion);
  if (!historicalBrand) return denied("ENTITY_VERSION_MISSING");
  const citations = await dao.citationsFor(observation.id);
  const officialEvaluation = evaluateOfficialSiteCitation({
    citationSetState: observation.citationSetState,
    officialWebsite: historicalBrand.fields.website || null,
    citations,
  });
  const conflict = input.officialSiteCited !== officialEvaluation.value;
  const officialSiteCitation: OfficialSiteCitationNotice = {
    ...officialEvaluation,
    conflict,
    requestedValue: conflict ? input.officialSiteCited : null,
  };

  await dao.markAnalysisRevised(latest.id, input.brandId);
  const analysis: AnalysisRow = {
    id: randomUUID(),
    observationId: observation.id,
    brandId: input.brandId,
    version: latest.version + 1,
    entityVersion: observation.entityVersion,
    ruleVersion: analysisRuleVersion,
    mentioned: input.mentioned,
    recommended: input.recommended,
    officialSiteCited: officialEvaluation.value,
    evidenceSpan: input.evidenceSpan ?? latest.evidenceSpan,
    status: input.recommended === "true" && input.mentioned === "false" ? "needs_review" : "classified",
    revisedFrom: latest.id,
    reason: input.reason,
    reviewerId: actorId,
    createdAt: now,
  };
  await dao.insertAnalysis(analysis);
  const analyses = await dao.analysesFor(observation.id);
  const payload = {
    ...detailPayload(observation, citations, analyses),
    replayed: false as const,
    previousAnalysisId: latest.id,
    officialSiteCitation,
  };
  await dao.recordOperation(actorId, input.operationId, operationFingerprint(input), payload, now, input.brandId);
  return payload;
}

export async function reviseAnalysis(
  db: DatabaseConnection,
  actorId: string,
  input: ReviseAnalysisInput,
  clock: Clock = () => new Date().toISOString(),
  cache?: CacheStore,
) {
  const result = await db.transaction((tx) => appendAnalysisRevision(tx, actorId, input, clock));
  return releaseOverview(wroteObservation(result) ? result.observation.ownerId : actorId, input.brandId, result, cache);
}

export function canReadOriginalAnswer(role: BrandScope["role"] | null, isPlatformAdmin = false) {
  return isPlatformAdmin || (role !== null && role !== "read_only");
}

const evidenceDetailPathPattern = /^\/dashboard\/monitoring\/evidence\/([^/]+)$/;

export type DetailBrandResolution =
  | { status: "matched"; pathname: string; brandId: string }
  | { status: "unavailable" }
  | { status: "ignored" };

export async function resolveEvidenceDetailBrand(
  db: QueryConnection,
  actorId: string,
  requestPath: string | null,
): Promise<DetailBrandResolution> {
  if (!requestPath) return { status: "ignored" };
  const url = new URL(requestPath, "http://localhost");
  const normPath = normalizeWorkspacePath(url.pathname);
  const match = evidenceDetailPathPattern.exec(normPath);
  if (!match) return { status: "ignored" };
  let observationId: string;
  try {
    observationId = decodeURIComponent(match[1]);
  } catch {
    return { status: "unavailable" };
  }
  if (!observationId || observationId.length > 128) return { status: "unavailable" };
  try {
    const identity = await new EvidenceDao(db).observationIdentity(observationId);
    if (!identity) return { status: "unavailable" };
    const adopted = await authorizeBrandViewer(db, actorId, identity.brandId);
    if (!adopted || !canReadOriginalAnswer(adopted.role, adopted.isPlatformAdmin) || adopted.ownerId !== identity.ownerId) {
      return { status: "unavailable" };
    }
    return { status: "matched", pathname: normPath, brandId: identity.brandId };
  } catch {
    return { status: "ignored" };
  }
}

function citationPassages(answer: string, saved: CitationRow[], captured: OfficialCitation[]) {
  const idsByUrl = new Map(saved.filter((item) => item.citationOrigin === "provider_native")
    .map((item) => [item.normalizedUrl, item.id]));
  const passages: Record<string, Array<{ start: number; end: number }>> = {};
  for (const item of captured) {
    const id = idsByUrl.get(normalizeUrl(item.url));
    if (!id) continue;
    for (const anchor of item.anchors ?? []) {
      const range = officialCitationRange(anchor, answer);
      if (!range) continue;
      const locations = passages[id] ??= [];
      if (!locations.some(({ start, end }) => start === range.start && end === range.end)) locations.push(range);
    }
  }
  return passages;
}

export async function readObservation(
  db: DatabaseConnection,
  ownerId: string,
  observationId: string,
) {
  const dao = new EvidenceDao(db);
  const identity = await dao.observationIdentity(observationId);
  if (!identity) return null;
  const adopted = await authorizeBrandViewer(db, ownerId, identity.brandId);
  if (!adopted || !canReadOriginalAnswer(adopted.role, adopted.isPlatformAdmin) || adopted.ownerId !== identity.ownerId) return null;
  ownerId = adopted.ownerId;
  const found = await dao.observationWithBrandForOwner(ownerId, observationId);
  if (!found) return null;
  const { observation, brandContent, activeOwnedAssets } = found;
  const [citations, analyses, drafts, cost, origin] = await Promise.all([
    dao.citationsFor(observation.id),
    dao.analysesFor(observation.id),
    dao.openAnalysisDrafts(ownerId, observation.id),
    observation.attemptId ? dao.attemptCost(ownerId, observation.attemptId) : Promise.resolve(null),
    observation.slotId && observation.attemptId
      ? dao.observationSource(
          ownerId,
          observation.brandId,
          observation.slotId,
          observation.attemptId,
          observation.sourceMode,
        )
      : Promise.resolve(null),
  ]);
  const known = cost?.costState === "known" && cost.actualMinor !== null && cost.currency;
  const official = observation.sourceMode === "model_api" && observation.captureMethod === "official_api";
  const receipt = official ? parseOfficialReceipt(origin?.officialReceipt ?? null) : null;
  const reportedModel = receipt && "reportedModel" in receipt
    ? receipt.reportedModel
    : { state: receipt ? "legacy" : "unavailable" } as const;
  const boundReceipt = official && origin?.officialRawText === observation.answerText ? receipt : null;
  const effectiveObservation: ObservationRow = official
    ? { ...observation, networkTrigger: boundReceipt?.networkTrigger ?? "unknown" }
    : observation;
  const officialSiteCitation = evaluateOfficialSiteCitation({
    citationSetState: observation.citationSetState,
    officialWebsite: parseOfficialWebsite(brandContent),
    citations,
  });
  return {
    ...detailPayload(effectiveObservation, citations, analyses, activeOwnedAssets),
    officialSiteCitation,
    searchEvidence: official ? officialSearchEvidence(boundReceipt) : null,
    drafts,
    capture: {
      costState: cost?.costState ?? "none",
      actualMinor: known ? cost.actualMinor : null,
      currency: known ? cost.currency : null,
    },
    source: origin?.source ?? null,
    officialModels: official ? { requestedModel: origin?.requestedModel ?? null, reportedModel } : null,
    citationPassages: boundReceipt
      ? citationPassages(observation.answerText, citations, boundReceipt.citations)
      : {},
  };
}

export async function readObservationBySlot(
  db: DatabaseConnection,
  ownerId: string,
  brandId: string,
  slotId: string,
) {
  const adopted = await authorizeBrandViewer(db, ownerId, brandId);
  if (!adopted || !canReadOriginalAnswer(adopted.role, adopted.isPlatformAdmin)) return null;
  ownerId = adopted.ownerId;
  const dao = new EvidenceDao(db);
  const observation = await dao.observationBySlot(ownerId, brandId, slotId);
  if (!observation) return null;
  const [citations, analyses] = await Promise.all([
    dao.citationsFor(observation.id),
    dao.analysesFor(observation.id),
  ]);
  const activeOwnedAssets = await activeAssetsForCitations(db, brandId, citations);
  return detailPayload(observation, citations, analyses, activeOwnedAssets);
}
