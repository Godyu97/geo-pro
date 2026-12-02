import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../../lib/db/connection.ts";
import { lockLocalPresenceWrite, readLocalPresenceBrandAccess, resolveLocalPresenceScopes } from "./brand-access.ts";
import { reviewMedia } from "./media.ts";
import {
  approvedFactValue,
  type ApprovedFactOption,
  type MediaReviewList,
  type MediaReviewView,
  type RecordMediaReviewInput,
} from "./media-contracts.ts";
import { MediaReviewDao, type ApprovedFactRecord, type MediaReviewRecord } from "./media-dao.ts";

type Clock = () => string;
const systemClock: Clock = () => new Date().toISOString();

function toReviewView(row: MediaReviewRecord): MediaReviewView {
  return {
    id: row.id,
    brandId: row.brandId,
    kind: row.kind,
    shownValue: row.shownValue,
    approvedValue: row.approvedValue,
    factVersionId: row.factVersionId,
    reason: row.reason,
    deliver: row.deliver === 1,
    recordedAt: row.recordedAt,
  };
}

function toFactOption(row: ApprovedFactRecord): ApprovedFactOption | null {
  const approvedValue = approvedFactValue(row.content);
  if (!approvedValue) return null;
  return { id: row.id, brandId: row.brandId, version: row.version, approvedValue };
}

function visibleFacts(rows: readonly ApprovedFactRecord[]) {
  return rows.flatMap((row) => {
    const option = toFactOption(row);
    return option ? [option] : [];
  });
}

export async function listMediaReviews(db: DatabaseConnection, actorId: string): Promise<MediaReviewList> {
  return db.transaction(async (tx) => {
    const scopes = (await resolveLocalPresenceScopes(tx, actorId)) ?? [];
    const brands = scopes.filter((scope) => scope.canWrite).map((scope) => ({ id: scope.brandId }));
    const readableBrandIds = scopes.map((scope) => scope.brandId);
    const dao = new MediaReviewDao(tx);
    const facts = visibleFacts(await dao.approvedFactsForScopes(scopes));
    const reviews = (await dao.reviewsForScopes(scopes)).map(toReviewView);
    return { brands, readableBrandIds, facts, reviews };
  });
}

export async function readMediaReviewsForBrand(db: DatabaseConnection, actorId: string, brandId: string) {
  return db.transaction(async (tx) => {
    const scopes = await resolveLocalPresenceScopes(tx, actorId, brandId);
    if (!scopes) return { error: "NOT_FOUND" as const };
    const brands = scopes.filter((scope) => scope.canWrite).map((scope) => ({ id: scope.brandId }));
    const readableBrandIds = scopes.map((scope) => scope.brandId);
    const dao = new MediaReviewDao(tx);
    const facts = visibleFacts(await dao.approvedFactsForScopes(scopes));
    const reviews = (await dao.reviewsForScopes(scopes)).map(toReviewView);
    return { brandId, brands, readableBrandIds, facts, reviews };
  });
}

export async function readMediaReview(db: DatabaseConnection, actorId: string, reviewId: string) {
  return db.transaction(async (tx) => {
    const [review] = await new MediaReviewDao(tx).reviewsByAnyIds([reviewId]);
    if (!review) return { error: "NOT_FOUND" as const };
    const access = await readLocalPresenceBrandAccess(tx, actorId, review.brandId);
    if (!access || review.ownerId !== access.ownerId) return { error: "NOT_FOUND" as const };
    return { review: toReviewView(review), canWrite: access.canWrite };
  });
}

export async function recordMediaReview(
  db: DatabaseConnection,
  actorId: string,
  input: RecordMediaReviewInput,
  clock: Clock = systemClock,
): Promise<{ review: MediaReviewView } | { error: "NOT_FOUND" | "FORBIDDEN" }> {
  return db.transaction(async (tx) => {
    const access = await lockLocalPresenceWrite(tx, actorId, input.brandId);
    if ("error" in access) return access;
    const dao = new MediaReviewDao(tx);
    const fact = await dao.approvedFactForBrand(access.ownerId, access.brandId, input.factVersionId);
    if (!fact) return { error: "NOT_FOUND" as const };
    const approvedValue = approvedFactValue(fact.content);
    if (!approvedValue) return { error: "NOT_FOUND" as const };
    const decision = reviewMedia({
      shownValue: input.shownValue,
      approvedValue,
      factVersion: fact.version,
      presentedAsCustomerProof: input.presentedAsCustomerProof,
    });
    if (
      decision.factVersion !== fact.version
      || decision.deliver !== (decision.reason === "ok")
      || (decision.reason === "ok" && input.shownValue !== approvedValue)
      || (decision.reason === "fact_mismatch" && (input.shownValue === approvedValue || input.presentedAsCustomerProof))
      || (decision.reason === "not_proof" && !input.presentedAsCustomerProof)
    ) {
      throw new Error("media-review-decision");
    }
    const id = randomUUID();
    const recordedAt = clock();
    await dao.insertReview({
      id,
      brandId: access.brandId,
      ownerId: access.ownerId,
      kind: input.kind,
      shownValue: input.shownValue,
      approvedValue,
      factVersionId: fact.id,
      reason: decision.reason,
      deliver: decision.deliver ? 1 : 0,
      recordedAt,
    });
    const [stored] = await dao.reviewsByIds(access.ownerId, access.brandId, [id]);
    if (
      !stored
      || stored.factVersionId !== fact.id
      || stored.shownValue !== input.shownValue
      || stored.approvedValue !== approvedValue
      || stored.reason !== decision.reason
      || stored.deliver !== (decision.deliver ? 1 : 0)
    ) {
      throw new Error("media-review-missing");
    }
    return { review: toReviewView(stored) };
  });
}
