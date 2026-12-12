import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../../lib/db/connection.ts";
import { ContentDao } from "../content/dao.ts";
import { normalizeUrl } from "../evidence/normalize-url.ts";
import { authorizeBrandActor, authorizeBrandViewer } from "../team-access/brand-scope.ts";
import { authorizeRetestWrite, type RetestResourceRef } from "./brand-access.ts";
import {
  pageKeySchema,
  type CreateInterventionBatchInput,
  type PublicationEvidenceGrade,
  type RegisterInterventionPageInput,
} from "./intervention-contracts.ts";
import {
  InterventionBatchDao,
  type InterventionBatchRecord,
  type InterventionPageRecord,
} from "./intervention-dao.ts";
import { batchEffectiveAt } from "./rules.ts";

type Clock = () => string;

const systemClock: Clock = () => new Date().toISOString();

export type InterventionPageView = {
  id: string;
  pageKey: string;
  verifiedAt: string | null;
  publicationId: string | null;
  evidenceGrade: PublicationEvidenceGrade | null;
  createdAt: string;
  updatedAt: string;
};

export type InterventionBatchView = {
  id: string;
  brandId: string;
  status: InterventionBatchRecord["status"];
  effectiveAt: string | null;
  createdAt: string;
  updatedAt: string;
  pages: InterventionPageView[];
};

export type InterventionPublicationOption = {
  id: string;
  pageUrl: string;
  effectiveAt: string;
  evidenceGrade: PublicationEvidenceGrade;
};

function toPage(row: InterventionPageRecord): InterventionPageView {
  return {
    id: row.id,
    pageKey: row.pageKey,
    verifiedAt: row.verifiedAt,
    publicationId: row.publicationId,
    evidenceGrade: row.evidenceGrade,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toBatch(row: InterventionBatchRecord, pages: readonly InterventionPageRecord[]): InterventionBatchView {
  return {
    id: row.id,
    brandId: row.brandId,
    status: row.status,
    effectiveAt: row.effectiveAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    pages: pages.filter((page) => page.batchId === row.id).map(toPage),
  };
}

function pointFrom(verifiedAt: readonly (string | null)[]) {
  const effectiveAt = batchEffectiveAt(verifiedAt);
  if (effectiveAt === null) return { status: "pending" as const, effectiveAt: null };
  return { status: "effective" as const, effectiveAt };
}

function publicationEvidenceGrade(publication: {
  status: string;
  effectiveAt: string | null;
  evidenceGrade: string | null;
}): PublicationEvidenceGrade | null {
  if (!publication.effectiveAt) return null;
  if (publication.status === "verified_public" && publication.evidenceGrade === "public") return "public";
  if (publication.status === "verified_manual" && publication.evidenceGrade === "manual") return "manual";
  return null;
}

type BatchResult = { batch: InterventionBatchView } | { error: "NOT_FOUND" | "FORBIDDEN" | "INVALID_INPUT" };
type ListResult = { batches: InterventionBatchView[] } | { error: "NOT_FOUND" };
type PublicationListResult = { publications: InterventionPublicationOption[] } | { error: "NOT_FOUND" };
type EffectiveSync =
  | { error: "NOT_FOUND" }
  | { status: "pending"; effectiveAt: null; pages: InterventionPageRecord[] }
  | { status: "effective"; effectiveAt: string; pages: InterventionPageRecord[] };

// One page read, then one batch write. A null verification or an empty list stays pending.
async function syncEffectivePoint(
  dao: InterventionBatchDao,
  ownerId: string,
  batchId: string,
  updatedAt: string,
): Promise<EffectiveSync> {
  const pages = await dao.pagesForBatch(ownerId, batchId);
  const point = pointFrom(pages.map((page) => page.verifiedAt));
  const wrote = await dao.writeEffectivePoint(ownerId, batchId, point, updatedAt);
  if (!wrote) return { error: "NOT_FOUND" };
  if (point.status === "pending") return { status: "pending", effectiveAt: null, pages };
  return { status: "effective", effectiveAt: point.effectiveAt, pages };
}

export async function listInterventionBatches(db: DatabaseConnection, actorId: string, brandId: string): Promise<ListResult> {
  return db.transaction(async (tx) => {
    const access = await authorizeBrandViewer(tx, actorId, brandId);
    if (!access) return { error: "NOT_FOUND" as const };
    const { ownerId } = access;
    const dao = new InterventionBatchDao(tx);
    const batches = await dao.batchesForBrand(ownerId, brandId);
    const pages = await dao.pagesForBatches(ownerId, batches.map((batch) => batch.id));
    return { batches: batches.map((batch) => toBatch(batch, pages)) };
  });
}

export async function listVerifiedInterventionPublications(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
): Promise<PublicationListResult> {
  return db.transaction(async (tx) => {
    const access = await authorizeBrandActor(tx, actorId, brandId, "read");
    if (!access) return { error: "NOT_FOUND" as const };
    const rows = await new ContentDao(tx).listVerifiedPublicationsForBrand(access.ownerId, brandId, 50);
    const publications: InterventionPublicationOption[] = [];
    for (const row of rows) {
      const evidenceGrade = publicationEvidenceGrade(row);
      if (!evidenceGrade || !row.effectiveAt) continue;
      publications.push({
        id: row.id,
        pageUrl: row.pageUrl,
        effectiveAt: row.effectiveAt,
        evidenceGrade,
      });
    }
    return { publications };
  });
}

export async function getInterventionBatch(db: DatabaseConnection, actorId: string, batchId: string): Promise<BatchResult> {
  return db.transaction(async (tx) => {
    const dao = new InterventionBatchDao(tx);
    const brandId = await dao.batchBrandId(batchId);
    const access = brandId && await authorizeBrandViewer(tx, actorId, brandId);
    if (!access) return { error: "NOT_FOUND" as const };
    const { ownerId } = access;
    const batch = await dao.batchForOwner(ownerId, batchId, false);
    if (!batch || batch.brandId !== brandId) return { error: "NOT_FOUND" as const };
    const pages = await dao.pagesForBatch(ownerId, batch.id);
    return { batch: toBatch(batch, pages) };
  });
}

export async function createInterventionBatch(
  db: DatabaseConnection,
  actorId: string,
  input: CreateInterventionBatchInput,
  clock: Clock = systemClock,
): Promise<BatchResult> {
  return db.transaction(async (tx) => {
    const access = await authorizeRetestWrite(tx, actorId, input.brandId);
    if ("error" in access) return access;
    const { ownerId } = access;
    const now = clock();
    const point = pointFrom([]);
    const batch: InterventionBatchRecord = {
      id: randomUUID(),
      brandId: input.brandId,
      ownerId,
      status: point.status,
      effectiveAt: point.effectiveAt,
      createdAt: now,
      updatedAt: now,
    };
    await new InterventionBatchDao(tx).insertBatch(batch);
    return { batch: toBatch(batch, []) };
  });
}

export async function registerInterventionPage(
  db: DatabaseConnection,
  actorId: string,
  batchRef: RetestResourceRef,
  input: RegisterInterventionPageInput,
  clock: Clock = systemClock,
): Promise<BatchResult> {
  return db.transaction(async (tx) => {
    const dao = new InterventionBatchDao(tx);
    const batchId = typeof batchRef === "string" ? batchRef : batchRef.id;
    const brandId = await dao.batchBrandId(batchId);
    if (!brandId || (typeof batchRef !== "string" && batchRef.brandId !== brandId)) {
      return { error: "NOT_FOUND" as const };
    }
    const access = await authorizeRetestWrite(tx, actorId, brandId);
    if ("error" in access) return access;
    const { ownerId } = access;
    const batch = await dao.batchForOwner(ownerId, batchId, true);
    if (!batch || batch.brandId !== brandId) return { error: "NOT_FOUND" as const };
    const now = clock();
    let pageKey = input.pageKey;
    let verifiedAt = input.verifiedAt ?? null;
    let publicationId: string | null = null;
    let evidenceGrade: PublicationEvidenceGrade | null = null;

    if (input.publicationId) {
      const publication = await new ContentDao(tx).getPublication(ownerId, input.publicationId);
      if (!publication || publication.brandId !== batch.brandId) {
        return { error: "NOT_FOUND" as const };
      }
      const grade = publicationEvidenceGrade(publication);
      if (!grade || !publication.effectiveAt) {
        return { error: "INVALID_INPUT" as const };
      }
      const normalizedPublicationUrl = normalizeUrl(publication.pageUrl);
      if (pageKey !== undefined && normalizeUrl(pageKey) !== normalizedPublicationUrl) {
        return { error: "INVALID_INPUT" as const };
      }
      const existingPages = await dao.pagesForBatch(ownerId, batch.id);
      const exactMatch = pageKey !== undefined
        ? existingPages.find((page) => page.pageKey === pageKey)
        : undefined;
      const normalizedMatches = existingPages.filter(
        (page) => normalizeUrl(page.pageKey) === normalizedPublicationUrl,
      );
      if (exactMatch) {
        pageKey = exactMatch.pageKey;
      } else if (normalizedMatches.length === 1) {
        pageKey = normalizedMatches[0].pageKey;
      } else if (pageKey === undefined) {
        const parsedKey = pageKeySchema.safeParse(publication.pageUrl);
        if (!parsedKey.success) return { error: "INVALID_INPUT" as const };
        pageKey = parsedKey.data;
      }
      // Server-verified effective time overrides any caller-supplied timestamp.
      verifiedAt = publication.effectiveAt;
      publicationId = publication.id;
      evidenceGrade = grade;
    } else if (pageKey === undefined) {
      return { error: "INVALID_INPUT" as const };
    }

    await dao.upsertPage({
      id: randomUUID(),
      batchId: batch.id,
      brandId: batch.brandId,
      ownerId,
      pageKey,
      verifiedAt,
      publicationId,
      evidenceGrade,
      createdAt: now,
      updatedAt: now,
    });
    const synced = await syncEffectivePoint(dao, ownerId, batch.id, now);
    if ("error" in synced) return { error: "NOT_FOUND" };
    return {
      batch: toBatch({
        ...batch,
        status: synced.status,
        effectiveAt: synced.effectiveAt,
        updatedAt: now,
      }, synced.pages),
    };
  });
}
