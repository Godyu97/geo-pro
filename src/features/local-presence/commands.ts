import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../../lib/db/connection.ts";
import { lockLocalPresenceWrite, readLocalPresenceBrandAccess, resolveLocalPresenceScopes } from "./brand-access.ts";
import { localObservation } from "./rules.ts";
import type { LocalObservationList, LocalObservationView, RegisterLocalObservationInput } from "./contracts.ts";
import { unknownSampledPlace } from "./contracts.ts";
import { LocalObservationDao, type LocalObservationRecord } from "./dao.ts";

type Clock = () => string;
const systemClock: Clock = () => new Date().toISOString();

function toView(row: LocalObservationRecord): LocalObservationView {
  const facts = localObservation({ targetCity: row.targetCity, sampledCity: row.sampledCity });
  if (facts.ranked || facts.claimedLocalUsers || facts.targetCity !== row.targetCity || facts.sampledCity !== row.sampledCity) {
    throw new Error("local-observation-ranked");
  }
  return {
    id: row.id,
    brandId: row.brandId,
    targetCity: facts.targetCity,
    sampledCity: facts.sampledCity,
    actualStatus: facts.sampledCity === null ? unknownSampledPlace : "sampled",
    ranked: facts.ranked,
    claimedLocalUsers: facts.claimedLocalUsers,
    recordedAt: row.recordedAt,
  };
}

export function localObservationsUnavailable(error: unknown) {
  const traceId = randomUUID();
  console.error("local-observations-page-unavailable", {
    traceId,
    message: error instanceof Error ? error.message : "unknown",
  });
  return { error: "SERVICE_UNAVAILABLE" as const, traceId };
}

export async function listLocalObservations(db: DatabaseConnection, actorId: string): Promise<LocalObservationList> {
  return db.transaction(async (tx) => {
    const scopes = (await resolveLocalPresenceScopes(tx, actorId)) ?? [];
    const brands = scopes.filter((scope) => scope.canWrite).map((scope) => ({ id: scope.brandId }));
    const readableBrandIds = scopes.map((scope) => scope.brandId);
    const observations = await new LocalObservationDao(tx).observationsForScopes(scopes);
    return { brands, readableBrandIds, observations: observations.map(toView) };
  });
}

export async function readLocalObservationsForBrand(db: DatabaseConnection, actorId: string, brandId: string) {
  return db.transaction(async (tx) => {
    const scopes = await resolveLocalPresenceScopes(tx, actorId, brandId);
    if (!scopes) return { error: "NOT_FOUND" as const };
    const brands = scopes.filter((scope) => scope.canWrite).map((scope) => ({ id: scope.brandId }));
    const readableBrandIds = scopes.map((scope) => scope.brandId);
    const observations = await new LocalObservationDao(tx).observationsForScopes(scopes);
    return { brandId, brands, readableBrandIds, observations: observations.map(toView) };
  });
}

export async function readLocalObservation(db: DatabaseConnection, actorId: string, observationId: string) {
  return db.transaction(async (tx) => {
    const dao = new LocalObservationDao(tx);
    const [row] = await dao.observationsByAnyIds([observationId]);
    if (!row) return { error: "NOT_FOUND" as const };
    const access = await readLocalPresenceBrandAccess(tx, actorId, row.brandId);
    if (!access || row.ownerId !== access.ownerId) return { error: "NOT_FOUND" as const };
    return { observation: toView(row), canWrite: access.canWrite };
  });
}

export async function registerLocalObservation(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterLocalObservationInput,
  clock: Clock = systemClock,
): Promise<{ observation: LocalObservationView } | { error: "NOT_FOUND" | "FORBIDDEN" }> {
  return db.transaction(async (tx) => {
    const access = await lockLocalPresenceWrite(tx, actorId, input.brandId);
    if ("error" in access) return access;
    const facts = localObservation({
      targetCity: input.targetCity,
      sampledCity: input.sampledCity ?? null,
    });
    if (facts.ranked || facts.claimedLocalUsers) throw new Error("local-observation-ranked");
    const id = randomUUID();
    const recordedAt = clock();
    const dao = new LocalObservationDao(tx);
    await dao.insertObservations([{
      id,
      brandId: access.brandId,
      ownerId: access.ownerId,
      targetCity: facts.targetCity,
      sampledCity: facts.sampledCity,
      ranked: 0,
      claimedLocalUsers: 0,
      recordedAt,
    }]);
    const [stored] = await dao.observationsByIds(access.ownerId, [id]);
    if (!stored) throw new Error("local-observation-missing");
    return { observation: toView(stored) };
  });
}
