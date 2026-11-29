import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../../lib/db/connection.ts";
import { authorizeConnectionWrite, readConnectionBrandAccess, resolveConnectionScopes } from "./brand-access.ts";
import { classifyCrawler } from "./crawler-identity.ts";
import type { CrawlerObservationList, CrawlerObservationView, RegisterCrawlerVisitInput } from "./crawler-contracts.ts";
import { CrawlerObservationDao, type CrawlerObservationRecord } from "./crawler-dao.ts";

type Clock = () => string;
const systemClock: Clock = () => new Date().toISOString();

function toView(row: CrawlerObservationRecord): CrawlerObservationView {
  const classified = classifyCrawler({
    userAgentClaimsAi: false,
    identityVerified: row.identity === "verified",
    answerCitations: row.citations,
  });
  if (classified.calledIncluded || classified.identity !== row.identity || classified.citations !== row.citations) {
    throw new Error("crawler-visit-marked-included");
  }
  return {
    id: row.id,
    brandId: row.brandId,
    identity: classified.identity,
    citations: classified.citations,
    calledIncluded: classified.calledIncluded,
    observedAt: row.observedAt,
  };
}

export async function listCrawlerVisitsWorkspace(
  db: DatabaseConnection,
  actorId: string,
  requestedBrandId?: string,
): Promise<
  | { brands: { id: string }[]; readableBrandIds: string[]; observations: CrawlerObservationView[] }
  | { error: "NOT_FOUND" }
> {
  return db.transaction(async (tx) => {
    const scopes = await resolveConnectionScopes(tx, actorId, requestedBrandId);
    if (!scopes) return { error: "NOT_FOUND" as const };
    const brands = scopes.filter((scope) => scope.canWrite).map((scope) => ({ id: scope.brandId }));
    const readableBrandIds = scopes.map((scope) => scope.brandId);
    if (scopes.length === 0) return { brands, readableBrandIds, observations: [] };
    const dao = new CrawlerObservationDao(tx);
    const observations = await dao.observationsForScopes(scopes);
    return { brands, readableBrandIds, observations: observations.map(toView) };
  });
}

export async function listCrawlerVisits(db: DatabaseConnection, actorId: string): Promise<CrawlerObservationList> {
  const result = await listCrawlerVisitsWorkspace(db, actorId);
  if ("error" in result) return { brands: [], observations: [] };
  return { brands: result.brands, observations: result.observations };
}

export async function readCrawlerVisit(db: DatabaseConnection, actorId: string, observationId: string) {
  return db.transaction(async (tx) => {
    const dao = new CrawlerObservationDao(tx);
    const identity = await dao.observationIdentity(observationId);
    if (!identity) return { error: "NOT_FOUND" as const };
    const access = await readConnectionBrandAccess(tx, actorId, identity.brandId);
    if (!access || access.ownerId !== identity.ownerId) return { error: "NOT_FOUND" as const };
    const [row] = await dao.observationsByIds(access.ownerId, [observationId]);
    if (!row) return { error: "NOT_FOUND" as const };
    return { observation: toView(row) };
  });
}

export async function registerCrawlerVisit(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterCrawlerVisitInput,
  clock: Clock = systemClock,
): Promise<{ observation: CrawlerObservationView } | { error: "NOT_FOUND" | "FORBIDDEN" }> {
  return db.transaction(async (tx) => {
    const access = await authorizeConnectionWrite(tx, actorId, input.brandId);
    if ("error" in access) return access;
    const { ownerId } = access;
    const classified = classifyCrawler({
      userAgentClaimsAi: input.userAgentClaimsAi,
      identityVerified: input.identityVerified,
      answerCitations: input.answerCitations,
    });
    if (classified.calledIncluded) throw new Error("crawler-visit-marked-included");
    const id = randomUUID();
    const observedAt = clock();
    const dao = new CrawlerObservationDao(tx);
    await dao.insertObservations([{
      id,
      brandId: input.brandId,
      ownerId,
      identity: classified.identity,
      citations: classified.citations,
      calledIncluded: 0,
      observedAt,
    }]);
    const [stored] = await dao.observationsByIds(ownerId, [id]);
    if (!stored) throw new Error("crawler-visit-missing");
    return { observation: toView(stored) };
  });
}
