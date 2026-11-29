import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { BrandDao } from "../brands/dao.ts";
import { authorizeConnectionWrite, readConnectionBrandAccess, resolveConnectionScopes } from "./brand-access.ts";
import type { ConnectorEventList, ConnectorEventView, ImportConnectorEventsInput } from "./event-contracts.ts";
import { ConnectorEventDao, type ConnectorEventInsert, type ConnectorEventRecord, type ConnectorEventSourceInsert } from "./event-dao.ts";
import { planConnectorEvents } from "./event-plan.ts";

type Clock = () => string;
const systemClock: Clock = () => new Date().toISOString();

function toView(row: ConnectorEventRecord): ConnectorEventView {
  if (row.count !== 1) throw new Error("connector-event-count");
  return {
    id: row.id,
    brandId: row.brandId,
    eventKey: row.eventKey,
    count: row.count,
    conflict: row.conflict === 1,
    sources: row.sources.map((source) => ({ source: source.source, payloadDigest: source.payloadDigest })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function viewsFor(dao: ConnectorEventDao, ownerId: string, eventIds: readonly string[]) {
  const events = await dao.eventsByIds(ownerId, eventIds);
  return (await dao.withSources(ownerId, events)).map(toView);
}

export async function listConnectorEventsWorkspace(
  db: DatabaseConnection,
  actorId: string,
  requestedBrandId?: string,
): Promise<
  | { brands: { id: string }[]; readableBrandIds: string[]; events: ConnectorEventView[] }
  | { error: "NOT_FOUND" }
> {
  return db.transaction(async (tx) => {
    const scopes = await resolveConnectionScopes(tx, actorId, requestedBrandId);
    if (!scopes) return { error: "NOT_FOUND" as const };
    const brands = scopes.filter((scope) => scope.canWrite).map((scope) => ({ id: scope.brandId }));
    const readableBrandIds = scopes.map((scope) => scope.brandId);
    if (scopes.length === 0) return { brands, readableBrandIds, events: [] };
    const dao = new ConnectorEventDao(tx);
    const events = await dao.eventsForScopes(scopes);
    const stored = await dao.withScopedSources(events);
    return { brands, readableBrandIds, events: stored.map(toView) };
  });
}

export async function listConnectorEvents(db: DatabaseConnection, actorId: string): Promise<ConnectorEventList> {
  const result = await listConnectorEventsWorkspace(db, actorId);
  if ("error" in result) return { brands: [], events: [] };
  return { brands: result.brands, events: result.events };
}

export async function readConnectorEvent(db: DatabaseConnection, actorId: string, eventId: string) {
  return db.transaction(async (tx) => {
    const dao = new ConnectorEventDao(tx);
    const identity = await dao.eventIdentity(eventId);
    if (!identity) return { error: "NOT_FOUND" as const };
    const access = await readConnectionBrandAccess(tx, actorId, identity.brandId);
    if (!access || access.ownerId !== identity.ownerId) return { error: "NOT_FOUND" as const };
    const [event] = await dao.eventsByIds(access.ownerId, [eventId]);
    if (!event) return { error: "NOT_FOUND" as const };
    const [stored] = await dao.withSources(access.ownerId, [event]);
    if (!stored) return { error: "NOT_FOUND" as const };
    return { event: toView(stored) };
  });
}

export async function writeConnectorEvents(
  tx: QueryConnection,
  ownerId: string,
  input: ImportConnectorEventsInput,
  clock: Clock = systemClock,
): Promise<{ events: ConnectorEventView[] }> {
  const planned = planConnectorEvents(input.rows);
    const dao = new ConnectorEventDao(tx);
    const existing = await dao.eventsByKeys(ownerId, input.brandId, planned.map((event) => event.eventKey), true);
    const existingByKey = new Map(existing.map((event) => [event.eventKey, event]));
    const now = clock();
    const eventInserts: ConnectorEventInsert[] = [];
    const sourceInserts: ConnectorEventSourceInsert[] = [];
    const conflicts: string[] = [];
    const touched: string[] = [];

    for (const event of planned) {
      const found = existingByKey.get(event.eventKey);
      if (!found) {
        const id = randomUUID();
        touched.push(id);
        eventInserts.push({
          id,
          brandId: input.brandId,
          ownerId,
          eventKey: event.eventKey,
          count: event.count,
          conflict: event.conflict ? 1 : 0,
          createdAt: now,
          updatedAt: now,
        });
        for (const source of event.sources) {
          sourceInserts.push({
            id: randomUUID(),
            eventId: id,
            brandId: input.brandId,
            ownerId,
            source: source.source,
            payloadDigest: source.payloadDigest,
            createdAt: now,
          });
        }
        continue;
      }
      touched.push(found.id);
      const stored = new Map(found.sources.map((source) => [source.source, source.payloadDigest]));
      let conflict = found.conflict === 1 || event.conflict;
      for (const source of event.sources) {
        const previous = stored.get(source.source);
        if (previous === undefined) {
          stored.set(source.source, source.payloadDigest);
          sourceInserts.push({
            id: randomUUID(),
            eventId: found.id,
            brandId: input.brandId,
            ownerId,
            source: source.source,
            payloadDigest: source.payloadDigest,
            createdAt: now,
          });
        } else if (previous !== source.payloadDigest) conflict = true;
      }
      if (new Set(stored.values()).size > 1) conflict = true;
      if (conflict && found.conflict === 0) conflicts.push(found.id);
    }

    await dao.insertEvents(eventInserts);
    await dao.insertSources(sourceInserts);
    await dao.markConflicts(ownerId, conflicts, now);
    return { events: await viewsFor(dao, ownerId, touched) };
}

export async function importConnectorEvents(
  db: DatabaseConnection,
  actorId: string,
  input: ImportConnectorEventsInput,
  clock: Clock = systemClock,
): Promise<{ events: ConnectorEventView[] } | { error: "NOT_FOUND" | "FORBIDDEN" }> {
  return db.transaction(async (tx) => {
    const access = await authorizeConnectionWrite(tx, actorId, input.brandId);
    if ("error" in access) return access;
    if (!await new BrandDao(tx).lockOwner(access.ownerId)) return { error: "NOT_FOUND" as const };
    const rechecked = await authorizeConnectionWrite(tx, actorId, input.brandId);
    if ("error" in rechecked) return rechecked;
    return writeConnectorEvents(tx, rechecked.ownerId, input, clock);
  });
}
