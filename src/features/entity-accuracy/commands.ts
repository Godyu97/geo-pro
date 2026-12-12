import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { BrandDao, type BrandRecord } from "../brands/dao.ts";
import { functionalMockMarker } from "../functional-mock/mode.ts";
import { brandDutyAllows } from "../team-access/rules.ts";
import { authorizeEntityWrite, readEntityBrandScope } from "./access.ts";
import { confirmedReviewFact, listBrandFactClaims, loadClaims } from "./claim-read.ts";
import { excerptText, type BrandFactClaimView } from "./claims.ts";
import { entityReviewWriteSchema, entityTaskSourceKey } from "./contracts.ts";
import { EntityReviewDao, type EntityReviewRecord, type EntityReviewSampleOption } from "./dao.ts";
import { reviewedErrorDisplay } from "./rules.ts";
import { EntityTaskLinks, type EntityTaskLink } from "./task-links.ts";

type Clock = () => string;

const systemClock: Clock = () => new Date().toISOString();

function uniqueConflict(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  return /UNIQUE|duplicate key|entity_review_sample_uidx/i.test(message);
}

export type EntityReviewBoard = {
  errorLabel: string | null;
  coverage: string | null;
  populationRate: null;
  label: "sample" | "insufficient";
  method: string | null;
  reviews: Array<{
    id: string;
    observationId: string;
    analysisVersionId: string;
    confirmed: boolean;
  }>;
};

function newest(rows: readonly EntityReviewRecord[]) {
  return rows.reduce<EntityReviewRecord | undefined>((best, row) => {
    if (!best || row.createdAt > best.createdAt || (row.createdAt === best.createdAt && row.id > best.id)) return row;
    return best;
  }, undefined);
}

export function presentEntityReviewBoard(rows: readonly EntityReviewRecord[]): EntityReviewBoard {
  const latest = new Map<string, EntityReviewRecord>();
  for (const row of rows) {
    const key = `${row.observationId}:${row.analysisVersionId}`;
    const current = latest.get(key);
    if (!current || row.createdAt > current.createdAt || (row.createdAt === current.createdAt && row.id > current.id)) {
      latest.set(key, row);
    }
  }
  const frame = newest(rows);
  const reviewedRows = [...latest.values()].filter((row) => row.reviewed === 1);
  const display = reviewedErrorDisplay({
    reviewed: reviewedRows.length,
    population: frame?.populationCount ?? 0,
    confirmedErrors: reviewedRows.filter((row) => row.confirmedError === 1).length,
    method: frame?.method ?? "",
  });
  return {
    errorLabel: display.errorLabel,
    coverage: display.coverageLabel,
    populationRate: null,
    label: display.label,
    method: frame?.method ?? null,
    reviews: reviewedRows
      .map((row) => ({
        id: row.id,
        observationId: row.observationId,
        analysisVersionId: row.analysisVersionId,
        confirmed: row.confirmedError === 1,
      }))
      .sort((left, right) => left.observationId.localeCompare(right.observationId) || left.id.localeCompare(right.id)),
  };
}

export type EntityReviewWorkspace = {
  brandName: string;
  brandStatus: BrandRecord["status"];
  canWrite: boolean;
  board: EntityReviewBoard;
  claims: BrandFactClaimView[];
  samples: EntityReviewSampleOption[];
  taskLinks: Record<string, EntityTaskLink>;
  convertibleReviews: string[];
};

export function entityReviewUnavailable(error: unknown) {
  const traceId = randomUUID();
  console.error("entity-reviews-page-unavailable", {
    traceId,
    message: error instanceof Error ? error.message : "unknown",
  });
  return { error: "SERVICE_UNAVAILABLE" as const, traceId };
}

export async function listEntityReviews(db: DatabaseConnection, actorId: string, brandId: string) {
  const scope = await readEntityBrandScope(db, actorId, brandId);
  if (!scope) return { error: "NOT_FOUND" as const };
  const rows = await new EntityReviewDao(db).reviewsForBrand(scope.ownerId, brandId);
  return { board: presentEntityReviewBoard(rows) };
}

export async function readEntityReviewWorkspace(
  db: QueryConnection,
  actorId: string,
  brandId: string,
): Promise<EntityReviewWorkspace | { error: "NOT_FOUND" }> {
  const scope = await readEntityBrandScope(db, actorId, brandId);
  if (!scope) return { error: "NOT_FOUND" as const };
  const { ownerId } = scope;
  const owned = await new BrandDao(db).ownedSummary(ownerId, brandId);
  if (!owned) return { error: "NOT_FOUND" as const };
  const reviews = new EntityReviewDao(db);
  const [rows, loaded, samples] = await Promise.all([
    reviews.reviewsForBrand(ownerId, brandId),
    loadClaims(db, ownerId, brandId, systemClock),
    reviews.savedSamplesForBrand(ownerId, brandId),
  ]);
  const board = presentEntityReviewBoard(rows);
  const confirmedIds = new Set(board.reviews.filter((row) => row.confirmed).map((row) => row.id));
  const confirmed = rows.filter((row) => confirmedIds.has(row.id));
  const canWrite = owned.status === "active" && scope.role !== null && brandDutyAllows(scope.role, "write");
  const loadedByObservation = new Map(loaded.map((item) => [item.view.observationId, item]));
  const missing = [...new Set(confirmed.map((row) => row.observationId))]
    .filter((id) => !loadedByObservation.has(id));
  const [taskLinks, additionalClaims] = await Promise.all([
    new EntityTaskLinks(db, ownerId, brandId).links(confirmed.map((row) => entityTaskSourceKey("review", row.id))),
    canWrite && missing.length ? loadClaims(db, ownerId, brandId, systemClock, missing) : [],
  ]);
  for (const item of additionalClaims) loadedByObservation.set(item.view.observationId, item);
  return {
    brandName: owned.name,
    brandStatus: owned.status,
    canWrite,
    board,
    claims: loaded.map((item) => item.view),
    taskLinks,
    convertibleReviews: canWrite ? confirmed
      .filter((row) => {
        const item = loadedByObservation.get(row.observationId);
        return item && !item.answerText.includes(functionalMockMarker) && confirmedReviewFact(row, item);
      })
      .map((row) => row.id) : [],
    samples: samples.map((sample) => ({
      ...sample,
      questionText: excerptText(sample.questionText, 240),
    })),
  };
}

export async function recordEntityReviews(
  db: DatabaseConnection,
  actorId: string,
  input: unknown,
  clock: Clock = systemClock,
) {
  const parsed = entityReviewWriteSchema.safeParse(input);
  if (!parsed.success) return { error: "INVALID_INPUT" as const };
  try {
    return await db.transaction(async (tx) => {
      const { brandId, marks } = parsed.data;
      const now = clock();
      const scope = await authorizeEntityWrite(tx, actorId, brandId, now);
      if ("error" in scope) return scope;
      const { ownerId } = scope;
      const dao = new EntityReviewDao(tx);
      const samples = await dao.reviewSamples(ownerId, brandId, [...new Set(marks.map((mark) => mark.analysisVersionId))]);
      const sampleByVersion = new Map(samples.map((sample) => [sample.analysisVersionId, sample.observationId]));
      if (marks.some((mark) => sampleByVersion.get(mark.analysisVersionId) !== mark.observationId)) {
        return { error: "NOT_FOUND" as const };
      }
      const confirmed = marks.filter((mark) => mark.confirmed);
      if (confirmed.length) {
        const claims = await listBrandFactClaims(tx, ownerId, brandId, () => now, confirmed.map((mark) => mark.observationId));
        const confirmableVersions = new Set(claims.filter((claim) => claim.confirmable).map((claim) => claim.analysisVersionId));
        if (confirmed.some((mark) => !confirmableVersions.has(mark.analysisVersionId))) {
          return { error: "INVALID_INPUT" as const };
        }
      }
      await dao.insertReviews(marks.map((mark) => ({
        id: randomUUID(),
        brandId,
        ownerId,
        observationId: mark.observationId,
        analysisVersionId: mark.analysisVersionId,
        confirmedError: mark.confirmed ? 1 : 0,
        reviewed: mark.reviewed ? 1 : 0,
        populationCount: parsed.data.population,
        method: parsed.data.method,
        fact: mark.fact,
        createdAt: now,
      })));
      const rows = await dao.reviewsForBrand(ownerId, brandId);
      return { recorded: true as const, board: presentEntityReviewBoard(rows) };
    });
  } catch (error) {
    if (uniqueConflict(error)) return { error: "INVALID_INPUT" as const };
    throw error;
  }
}
