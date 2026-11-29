import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { listBusinessLeads } from "../../src/features/business-feedback/commands.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  dataConnectionsBrandUnavailable,
  readConnectionBrandAccess,
} from "../../src/features/data-connections/brand-access.ts";
import {
  approveDataConnection,
  listDataConnectionsWorkspace,
  pullDataConnection,
  readBrandSyncSurface,
  registerDataConnection,
  syncDataConnection,
} from "../../src/features/data-connections/commands.ts";
import {
  listCrawlerVisitsWorkspace,
  readCrawlerVisit,
  registerCrawlerVisit,
} from "../../src/features/data-connections/crawler-commands.ts";
import { CrawlerObservationDao } from "../../src/features/data-connections/crawler-dao.ts";
import { crawlerObservationListLimit } from "../../src/features/data-connections/crawler-contracts.ts";
import {
  importConnectorEvents,
  listConnectorEventsWorkspace,
  readConnectorEvent,
} from "../../src/features/data-connections/event-commands.ts";
import {
  listSyncAuthorizationsWorkspace,
  pullSyncAuthorization,
  registerSyncAuthorization,
  revokeSyncAuthorization,
} from "../../src/features/data-connections/revocation-commands.ts";
import { TeamAccessDao } from "../../src/features/team-access/dao.ts";
import { changePlatformRole, ensureGroupMembership, ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-27T10:00:00.000Z";
const sourceName = "group-sync-source";
const fields = ["event_id", "page_path"];
const digest = createHash("sha256").update("connector:evt-group-1").digest("hex");

function clockFrom(start) {
  let step = 0;
  return () => new Date(Date.parse(start) + step++ * 60_000).toISOString();
}

async function account(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: data-connections, sync-authorizations, connector-events and crawler-visits enforce group brand authorization`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const db = fixture.connection;
      const [owner, member, readOnly, admin, outsider] = await Promise.all([
        account(db, "Owner"),
        account(db, "Member"),
        account(db, "ReadOnly"),
        account(db, "Admin"),
        account(db, "Outsider"),
      ]);
      const brandId = randomUUID();
      const memberBrandId = randomUUID();
      const brands = new BrandDao(db);
      await brands.insertBrand(owner, brandId, time);
      await brands.insertBrand(member, memberBrandId, time);
      const groupId = await ensurePersonalGroup(db, owner, "Owner Group", time);
      await queryWithParameters(
        db,
        `INSERT INTO brand_group (brand_id, group_id, created_at) VALUES (?, ?, ?)`,
        [brandId, groupId, time],
      );
      await ensureGroupMembership(db, groupId, member, time);
      await ensureGroupMembership(db, groupId, readOnly, time);
      const team = new TeamAccessDao(db);
      await team.insertGrant({ id: randomUUID(), userId: owner, brandId, role: "owner", expiresAt: null, createdAt: time });
      await team.insertGrant({ id: randomUUID(), userId: member, brandId, role: "member", expiresAt: null, createdAt: time });
      await team.insertGrant({ id: randomUUID(), userId: readOnly, brandId, role: "read_only", expiresAt: null, createdAt: time });
      const promoted = await changePlatformRole(db, {
        action: "grant",
        operatorId: admin,
        userId: admin,
        reason: "initial-setup",
      });
      assert.equal(promoted.status, "allowed");

      const clock = clockFrom(time);

      // Member creates, approves, authorizes, and syncs a connection on owner's brand.
      const created = await registerDataConnection(db, member, {
        brandId,
        displayName: sourceName,
        fieldNames: fields,
      }, clock);
      assert.equal(created.connection.brandId, brandId);
      assert.equal(created.connection.status, "preview");

      const approved = await approveDataConnection(db, member, created.connection.id, clock);
      assert.equal(approved.connection.status, "approved");

      const pulled = await pullDataConnection(db, member, created.connection.id, clock);
      assert.ok(pulled.connection.pullAttemptedAt);

      const auth = await registerSyncAuthorization(db, member, {
        brandId,
        sourceName,
        retainedRows: 12,
      }, clock);
      assert.equal(auth.authorization.brandId, brandId);
      assert.equal(auth.authorization.revoked, false);

      const authPull = await pullSyncAuthorization(db, member, auth.authorization.id, clock);
      assert.equal(authPull.authorization.attempts.length, 1);

      const synced = await syncDataConnection(db, member, created.connection.id, {
        expectedCursor: null,
        cursor: "cur-member-1",
        coverageComplete: true,
        events: [{ eventKey: "evt-group-1", payloadDigest: digest, evidence: "referral" }],
      }, clock);
      assert.equal(synced.replayed, false);
      assert.equal(synced.connection.syncCursor, "cur-member-1");

      // Owner and member see the synced event, lead, and sync surface under the brand.
      const memberEvents = await listConnectorEventsWorkspace(db, member, brandId);
      assert.equal(memberEvents.events.length, 1);
      assert.equal(memberEvents.events[0].eventKey, "evt-group-1");
      assert.deepEqual(memberEvents.brands, [{ id: brandId }]);

      const ownerEvents = await listConnectorEventsWorkspace(db, owner, brandId);
      assert.equal(ownerEvents.events.length, 1);
      assert.equal(ownerEvents.events[0].id, memberEvents.events[0].id);

      const leads = await listBusinessLeads(db, member, brandId);
      assert.equal(leads.leads.length, 1);
      assert.equal(leads.leads[0].eventId, "evt-group-1");

      const surface = await readBrandSyncSurface(db, owner, brandId, ["evt-group-1"]);
      assert.equal(surface.connections[0].syncCursor, "cur-member-1");
      assert.deepEqual(surface.sources, [{ eventId: "evt-group-1", source: "connector" }]);

      // Member can import CSV event on the same key and register unverified crawler visit.
      const csvImport = await importConnectorEvents(db, member, {
        brandId,
        rows: [{ eventKey: "evt-group-1", source: "csv", payloadDigest: digest }],
      }, clock);
      assert.equal(csvImport.events[0].count, 1);
      assert.deepEqual(csvImport.events[0].sources.map((row) => row.source).sort(), ["connector", "csv"]);

      const visit = await registerCrawlerVisit(db, member, {
        brandId,
        userAgentClaimsAi: true,
        identityVerified: false,
        answerCitations: 2,
      }, clock);
      assert.equal(visit.observation.identity, "unverified");
      assert.equal(visit.observation.calledIncluded, false);

      const rollup = await new CrawlerObservationDao(db).brandRollup(owner, brandId);
      assert.equal(rollup.visits, 1);
      assert.equal(rollup.citations, 2);

      // Exercise the batched fields, receipts, authorizations and sources across both owners.
      const memberSource = "member-own-source";
      const ownConnection = await registerDataConnection(db, member, { brandId: memberBrandId, displayName: memberSource, fieldNames: fields }, clock);
      await approveDataConnection(db, member, ownConnection.connection.id, clock);
      await registerSyncAuthorization(db, member, { brandId: memberBrandId, sourceName: memberSource, retainedRows: 0 }, clock);
      const ownSync = await syncDataConnection(db, member, ownConnection.connection.id, {
        expectedCursor: null, cursor: "cur-member-own", coverageComplete: true,
        events: [{ eventKey: "evt-member-own", payloadDigest: digest, evidence: "referral" }],
      }, clock);
      assert.equal(ownSync.replayed, false);
      const allMemberConns = await listDataConnectionsWorkspace(db, member);
      assert.deepEqual(allMemberConns.readableBrandIds.sort(), [brandId, memberBrandId].sort());
      assert.deepEqual(allMemberConns.connections.map((row) => row.syncCursor).sort(), ["cur-member-1", "cur-member-own"]);
      assert.ok(allMemberConns.connections.every((row) => !row.missingHistoricalReceipts && row.fieldNames.length === fields.length));
      const allMemberEvents = await listConnectorEventsWorkspace(db, member);
      assert.deepEqual(allMemberEvents.events.map((row) => row.eventKey).sort(), ["evt-group-1", "evt-member-own"]);
      assert.ok(allMemberEvents.events.every((row) => row.sources.some((source) => source.source === "connector")));
      const allMemberAuths = await listSyncAuthorizationsWorkspace(db, member);
      assert.deepEqual(allMemberAuths.authorizations.map((row) => row.attempts.length).sort(), [1, 2]);

      // Old records with mismatched owners must be excluded before the shared page limit.
      await new CrawlerObservationDao(db).insertObservations(Array.from({ length: crawlerObservationListLimit }, () => ({
        id: randomUUID(), brandId, ownerId: member, identity: "unverified", citations: 0,
        calledIncluded: 0, observedAt: "2026-11-27T20:00:00.000Z",
      })));
      const allMemberVisits = await listCrawlerVisitsWorkspace(db, member);
      assert.deepEqual(allMemberVisits.observations.map((row) => row.id), [visit.observation.id]);

      // read_only can read all 4 surfaces but is rejected with FORBIDDEN on every write.
      const roConns = await listDataConnectionsWorkspace(db, readOnly, brandId);
      assert.deepEqual(roConns.brands, []);
      assert.deepEqual(roConns.readableBrandIds, [brandId]);
      assert.equal(roConns.connections.length, 1);

      const roAuths = await listSyncAuthorizationsWorkspace(db, readOnly, brandId);
      assert.deepEqual(roAuths.brands, []);
      assert.equal(roAuths.authorizations.length, 1);

      const roEvents = await listConnectorEventsWorkspace(db, readOnly, brandId);
      assert.deepEqual(roEvents.brands, []);
      assert.equal(roEvents.events.length, 1);
      const roEventDetail = await readConnectorEvent(db, readOnly, memberEvents.events[0].id);
      assert.equal(roEventDetail.event.id, memberEvents.events[0].id);

      const roVisits = await listCrawlerVisitsWorkspace(db, readOnly, brandId);
      assert.deepEqual(roVisits.brands, []);
      assert.equal(roVisits.observations.length, 1);
      const roVisitDetail = await readCrawlerVisit(db, readOnly, visit.observation.id);
      assert.equal(roVisitDetail.observation.id, visit.observation.id);

      assert.deepEqual(
        await registerDataConnection(db, readOnly, { brandId, displayName: "ro", fieldNames: fields }, clock),
        { error: "FORBIDDEN" },
      );
      assert.deepEqual(await approveDataConnection(db, readOnly, created.connection.id, clock), { error: "FORBIDDEN" });
      assert.deepEqual(await pullDataConnection(db, readOnly, created.connection.id, clock), { error: "FORBIDDEN" });
      assert.deepEqual(
        await syncDataConnection(db, readOnly, created.connection.id, { cursor: "cur-ro", coverageComplete: true, events: [] }, clock),
        { error: "FORBIDDEN" },
      );
      assert.deepEqual(
        await registerSyncAuthorization(db, readOnly, { brandId, sourceName: "ro", retainedRows: 0 }, clock),
        { error: "FORBIDDEN" },
      );
      assert.deepEqual(await pullSyncAuthorization(db, readOnly, auth.authorization.id, clock), { error: "FORBIDDEN" });
      assert.deepEqual(await revokeSyncAuthorization(db, readOnly, auth.authorization.id, clock), { error: "FORBIDDEN" });
      assert.deepEqual(
        await importConnectorEvents(db, readOnly, { brandId, rows: [{ eventKey: "evt-ro", source: "csv", payloadDigest: digest }] }, clock),
        { error: "FORBIDDEN" },
      );
      assert.deepEqual(
        await registerCrawlerVisit(db, readOnly, { brandId, userAgentClaimsAi: true, identityVerified: false, answerCitations: 0 }, clock),
        { error: "FORBIDDEN" },
      );

      // Platform admin can read brand-scoped data but cannot mutate without brand write grant.
      const adminAccess = await readConnectionBrandAccess(db, admin, brandId);
      assert.deepEqual(adminAccess, { brandId, ownerId: owner, canWrite: false });
      assert.equal((await listDataConnectionsWorkspace(db, admin, brandId)).connections.length, 1);
      assert.equal((await listSyncAuthorizationsWorkspace(db, admin, brandId)).authorizations.length, 1);
      assert.equal((await listConnectorEventsWorkspace(db, admin, brandId)).events.length, 1);
      assert.equal((await listCrawlerVisitsWorkspace(db, admin, brandId)).observations.length, 1);
      assert.deepEqual(
        await registerDataConnection(db, admin, { brandId, displayName: "admin", fieldNames: fields }, clock),
        { error: "FORBIDDEN" },
      );

      // Outsider receives NOT_FOUND / 404 everywhere.
      assert.equal(await readConnectionBrandAccess(db, outsider, brandId), null);
      for (const route of [
        `/dashboard/settings/data-connections?brandId=${brandId}`,
        `/dashboard/settings/sync-authorizations?brandId=${brandId}`,
        `/dashboard/reports/connector-events?brandId=${brandId}`,
        `/dashboard/reports/crawler-visits?brandId=${brandId}`,
      ]) {
        assert.equal(await dataConnectionsBrandUnavailable(db, outsider, route), true);
        assert.equal(await dataConnectionsBrandUnavailable(db, member, route), false);
        assert.equal(await dataConnectionsBrandUnavailable(db, readOnly, route), false);
        assert.equal(await dataConnectionsBrandUnavailable(db, admin, route), false);
      }
      assert.deepEqual(await listDataConnectionsWorkspace(db, outsider, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(await listSyncAuthorizationsWorkspace(db, outsider, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(await listConnectorEventsWorkspace(db, outsider, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(await listCrawlerVisitsWorkspace(db, outsider, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(await readConnectorEvent(db, outsider, memberEvents.events[0].id), { error: "NOT_FOUND" });
      assert.deepEqual(await readCrawlerVisit(db, outsider, visit.observation.id), { error: "NOT_FOUND" });
      assert.deepEqual(
        await registerDataConnection(db, outsider, { brandId, displayName: "out", fieldNames: fields }, clock),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(await approveDataConnection(db, outsider, created.connection.id, clock), { error: "NOT_FOUND" });
      assert.deepEqual(await pullDataConnection(db, outsider, created.connection.id, clock), { error: "NOT_FOUND" });
      assert.deepEqual(
        await syncDataConnection(db, outsider, created.connection.id, { cursor: "cur-out", coverageComplete: true, events: [] }, clock),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(
        await registerSyncAuthorization(db, outsider, { brandId, sourceName: "out", retainedRows: 0 }, clock),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(await pullSyncAuthorization(db, outsider, auth.authorization.id, clock), { error: "NOT_FOUND" });
      assert.deepEqual(await revokeSyncAuthorization(db, outsider, auth.authorization.id, clock), { error: "NOT_FOUND" });
      assert.deepEqual(
        await importConnectorEvents(db, outsider, { brandId, rows: [{ eventKey: "evt-out", source: "csv", payloadDigest: digest }] }, clock),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(
        await registerCrawlerVisit(db, outsider, { brandId, userAgentClaimsAi: true, identityVerified: false, answerCitations: 0 }, clock),
        { error: "NOT_FOUND" },
      );

      // Member revokes sync authorization -> next sync is stopped.
      const revoked = await revokeSyncAuthorization(db, member, auth.authorization.id, clock);
      assert.equal(revoked.authorization.revoked, true);
      const stopped = await syncDataConnection(db, member, created.connection.id, {
        expectedCursor: "cur-member-1",
        cursor: "cur-member-2",
        coverageComplete: true,
        events: [],
      }, clock);
      assert.deepEqual(stopped, { error: "SYNC_STOPPED" });
    } finally {
      await fixture.cleanup();
    }
  });
}
