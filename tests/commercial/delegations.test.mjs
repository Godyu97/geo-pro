import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { delegationErrors, registerDelegationSchema, registerMembershipSchema } from "../../src/features/commercial/contracts.ts";
import {
  executeDelegationAction,
  expireBrandDelegation,
  listDelegationWorkspace,
  listDelegationWorkspaceForBrand,
  portfolioForUser,
  readDelegatedBrand,
  registerAgencyMember,
  registerBrandDelegation,
} from "../../src/features/commercial/commands.ts";
import {
  delegationAccessQuery,
  delegationPortfolioQuery,
  manageableBrandsQuery,
  managedDelegationForBrandQuery,
  managedDelegationQuery,
} from "../../src/features/commercial/dao.ts";
import {
  authorizeBrandActor,
  authorizeBrandOwner,
  authorizeBrandViewer,
  scopedWorkspaceBrandUnavailable,
  workspaceBrand,
} from "../../src/features/team-access/brand-scope.ts";
import { delegatedBrandQuery, TeamAccessDao } from "../../src/features/team-access/dao.ts";
import { grantBrandMember, promoteBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { changePlatformRole, ensureGroupMembership, ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { safeReturnTo } from "../../src/lib/auth/return-to.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { structure, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-23T04:00:00.000Z";
const later = "2026-12-31T00:00:00.000Z";
const past = "2026-11-01T00:00:00.000Z";
const evidenceA = "evidence-alpha01";
const evidenceB = "evidence-beta0002";
const evidencePast = "evidence-past0001";
const nameA = "品牌甲委托名称合成";
const updatedNameA = "品牌甲委托最新名称合成";
const nameB = "品牌乙委托名称合成";
const factA = "品牌甲事实合成不可泄露";

test("delegation input rejects private names and keeps the return path", () => {
  assert.equal(delegationErrors.NOT_FOUND, 404);
  assert.equal(delegationErrors.FORBIDDEN, 403);
  assert.equal(safeReturnTo("/dashboard/settings/delegations"), "/dashboard/settings/delegations");
  const brandId = randomUUID();
  const organizationId = randomUUID();
  const userId = randomUUID();
  assert.equal(registerMembershipSchema.safeParse({ organizationId, userId, name: nameA }).success, false);
  assert.equal(registerMembershipSchema.safeParse({ organizationId, userId }).success, true);
  assert.equal(registerDelegationSchema.safeParse({
    brandId, organizationId, expiresAt: later, scope: evidenceA, name: nameA,
  }).success, false);
  assert.equal(registerDelegationSchema.safeParse({
    brandId, organizationId, expiresAt: later, scope: "Evidence-Alpha01",
  }).success, false);
  assert.equal(registerDelegationSchema.safeParse({
    brandId, organizationId, expiresAt: later, scope: evidenceA,
  }).success, true);
  const query = delegationAccessQuery(userId, time);
  assert.deepEqual(query.values, [time, userId, 200]);
  assert.equal(query.sql.includes("brand_member_grant"), false);
  assert.equal(query.sql.includes("brand_id = ?"), false);
  assert.equal(query.sql.includes("agency_membership"), true);
  assert.equal(query.sql.includes("brand_delegation"), true);
});

function hidden(value, forbidden) {
  const text = JSON.stringify(value);
  for (const secret of forbidden) assert.equal(text.includes(secret), false);
  return text;
}

async function addUser(db, id) {
  await queryWithParameters(db, 'INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)', [id, "委托夹具", `${id}@example.invalid`]);
}

async function addBrand(db, ownerId, id, name) {
  await queryWithParameters(db, `INSERT INTO brand (id, owner_id, status, revision, entity_version, created_at)
    VALUES (?, ?, 'active', 1, 1, ?)`, [id, ownerId, time]);
  await queryWithParameters(db, `INSERT INTO brand_version (brand_id, version, name, content, created_at)
    VALUES (?, 1, ?, ?, ?)`, [id, name, JSON.stringify({ fact: factA, name }), time]);
}

async function addPortfolioActivity(db, brandId, owner, date, status) {
  const id = randomUUID();
  await queryWithParameters(db, `INSERT INTO monitoring_run
    (id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version, repeat_count,
     question_count, natural_count, channel_count, slot_count, region, language, requested_network_mode,
     customer_payable_minor, status, sampling_complete, created_at)
    VALUES (?, ?, ?, ?, ?, 'consumer_ui', ?, 1, 1, 1, 1, 1, 1, 'CN', 'zh-CN', 'off', 0, ?, 0, ?)`,
  [id, brandId, owner, id, "a".repeat(64), randomUUID(), status, date]);
  await queryWithParameters(db, `INSERT INTO report_retest
    (id, brand_id, owner_id, kind, status, intent, track, timezone, entity_version, operation_id, created_at, updated_at)
    VALUES (?, ?, ?, 'diagnostic', 'completed', 'diagnostic', 'consumer_ui', 'UTC', 1, ?, ?, ?)`,
  [id, brandId, owner, id, date, date]);
  await queryWithParameters(db, `INSERT INTO report_snapshot
    (id, brand_id, owner_id, retest_id, status, grade, intent, loop_completed, entity_version, timezone, locale,
     source_missing, json_bytes, html_bytes, json_sha256, html_sha256, operation_id, created_at)
    VALUES (?, ?, ?, ?, 'created', 'exploratory', 'diagnostic', 0, 1, 'UTC', 'zh-CN', 0, '{}', '<p>Fixture</p>', ?, ?, ?, ?)`,
  [id, brandId, owner, id, "a".repeat(64), "b".repeat(64), id, date]);
}

async function countOf(db, table) {
  const [row] = await queryWithParameters(db, `SELECT count(*) AS n FROM ${table}`, []);
  return Number(row.n);
}

function watch(db) {
  const sqls = [];
  return {
    sqls,
    connection: {
      kind: db.kind,
      query(sql, values) {
        sqls.push(sql);
        return db.query(sql, values);
      },
    },
  };
}

async function queryPlan(db, { sql, values }) {
  if (db.kind === "postgresql") {
    return JSON.stringify(await db.transaction(async (tx) => {
      await tx.query("SET LOCAL enable_seqscan = off");
      return queryWithParameters(tx, `EXPLAIN (COSTS OFF) ${sql}`, values);
    }));
  }
  return JSON.stringify(await queryWithParameters(db, `EXPLAIN QUERY PLAN ${sql}`, values));
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: an expired delegation blocks a live agency member and hides evidence`, async () => {
    const fixture = await testDatabase(kind);
    const ddl = await testDatabase(kind, { ddl: true });
    try {
      const db = fixture.connection;
      assert.deepEqual(await structure(db), await structure(ddl.connection));
      const ownerA = randomUUID();
      const ownerB = randomUUID();
      const ownerC = randomUUID();
      const member = randomUUID();
      const otherUser = randomUUID();
      const brandA = randomUUID();
      const brandB = randomUUID();
      const brandC = randomUUID();
      const orgA = randomUUID();
      const orgB = randomUUID();
      await addUser(db, ownerA);
      await addUser(db, ownerB);
      await addUser(db, ownerC);
      await addUser(db, member);
      await addUser(db, otherUser);
      await addBrand(db, ownerA, brandA, nameA);
      await addBrand(db, ownerB, brandB, nameB);
      await addBrand(db, ownerC, brandC, "品牌丙委托名称合成");

      const foundedByOther = await registerAgencyMember(db, ownerA, { organizationId: orgA, userId: member }, time);
      assert.equal(foundedByOther.error, "FORBIDDEN");
      assert.equal(await countOf(db, "agency_membership"), 0);
      const membership = await registerAgencyMember(db, member, { organizationId: orgA, userId: member }, time);
      assert.equal(membership.membership.active, 1);
      assert.equal(await countOf(db, "brand_delegation"), 0);
      const otherMembership = await registerAgencyMember(db, otherUser, { organizationId: orgB, userId: otherUser }, time);
      assert.equal(otherMembership.membership.organizationId, orgB);

      const tooEarly = await registerBrandDelegation(db, ownerA, {
        brandId: brandA, organizationId: orgA, expiresAt: past, scope: evidenceA,
      }, time);
      assert.equal(tooEarly.error, "INVALID_INPUT");
      assert.equal(await countOf(db, "brand_delegation"), 0);
      const created = await registerBrandDelegation(db, ownerA, {
        brandId: brandA, organizationId: orgA, expiresAt: later, scope: evidenceA,
      }, time);
      assert.equal(created.delegation.active, 1);
      assert.equal(created.action.status, "queued");
      const otherDelegation = await registerBrandDelegation(db, ownerB, {
        brandId: brandB, organizationId: orgB, expiresAt: later, scope: evidenceB,
      }, time);
      assert.equal(otherDelegation.action.status, "queued");
      assert.equal(await countOf(db, "agency_membership"), 2);
      assert.equal(await countOf(db, "brand_delegation"), 2);
      assert.equal(await countOf(db, "brand_member_grant"), 0);
      const [brandOwner] = await queryWithParameters(db, 'SELECT owner_id AS "ownerId" FROM brand WHERE id = ?', [brandA]);
      assert.equal(brandOwner.ownerId, ownerA);
      assert.notEqual(brandOwner.ownerId, orgA);

      const ownerRead = await readDelegatedBrand(db, ownerA, brandA, time);
      assert.equal(ownerRead.error, "NOT_FOUND");
      hidden(ownerRead, [evidenceA, evidenceB, nameA, factA]);
      const visible = await readDelegatedBrand(db, member, brandA, time);
      assert.deepEqual(visible, { brandId: brandA, summary: "visible", evidenceIds: [evidenceA], reason: "ok" });
      hidden(visible, [evidenceB, nameA, nameB, factA]);
      const portfolio = await portfolioForUser(db, member, time);
      assert.deepEqual(portfolio.rows, [{
        delegationId: created.delegation.id, brandId: brandA, summary: "visible", evidenceIds: [evidenceA],
      }]);
      hidden(portfolio, [evidenceB, nameA, nameB, factA]);
      const crossed = await readDelegatedBrand(db, otherUser, brandA, time);
      assert.equal(crossed.error, "NOT_FOUND");
      hidden(crossed, [evidenceA, evidenceB, nameA, nameB]);
      const otherPortfolio = await portfolioForUser(db, otherUser, time);
      assert.equal(otherPortfolio.rows.some((row) => row.brandId === brandA), false);
      hidden(otherPortfolio, [evidenceA, nameA, nameB, factA]);

      const latestSnapshotAt = "2026-11-22T12:00:00.000Z";
      await addPortfolioActivity(db, brandA, ownerA, latestSnapshotAt, "running");
      await addPortfolioActivity(db, brandA, ownerA, past, "failed");
      await addPortfolioActivity(db, brandB, ownerB, time, "paused");
      await addPortfolioActivity(db, brandC, ownerC, time, "succeeded");
      const watched = watch(db);
      const workspace = await listDelegationWorkspace(watched.connection, member, time);
      assert.equal(watched.sqls.length, 3);
      assert.deepEqual(workspace.portfolio[0], {
        delegationId: created.delegation.id, brandId: brandA, summary: "visible", evidenceIds: [evidenceA],
        status: "active", brandName: nameA, expiresAt: later, latestRunStatus: "running", latestSnapshotAt,
      });
      assert.equal((await listDelegationWorkspace(db, member, "2026-12-24T00:00:00.000Z")).portfolio[0].status, "expiring");
      assert.equal((await listDelegationWorkspace(db, member, "2026-12-23T23:59:59.999Z")).portfolio[0].status, "active");
      assert.equal((await listDelegationWorkspace(db, member, later)).portfolio[0].status, "expired");
      hidden(workspace, [evidenceB, nameB, factA, "paused"]);
      const ownerWorkspace = await listDelegationWorkspace(db, ownerA, time);
      assert.equal(ownerWorkspace.managed.length, 1);
      assert.equal(ownerWorkspace.portfolio.length, 0);
      assert.equal(ownerWorkspace.brands[0].name, nameA);
      hidden(ownerWorkspace, [evidenceA, evidenceB]);

      await queryWithParameters(db, `INSERT INTO brand_version (brand_id, version, name, content, created_at)
        VALUES (?, 2, ?, '{}', ?)`, [brandA, updatedNameA, time]);
      await queryWithParameters(db, "UPDATE brand SET entity_version = 2, revision = 2 WHERE id = ?", [brandA]);
      assert.equal((await listDelegationWorkspace(db, member, time)).portfolio[0].brandName, updatedNameA);

      const ran = await executeDelegationAction(db, member, created.action.id, time);
      assert.equal(ran.action.status, "queued");
      assert.equal(ran.reason, "ok");
      assert.deepEqual(ran.evidenceIds, [evidenceA]);
      hidden(ran, [evidenceB, nameA, nameB, factA]);
      const [queued] = await queryWithParameters(db, "SELECT status FROM delegation_action WHERE id = ?", [created.action.id]);
      assert.equal(queued.status, "queued");
      const memberExpire = await expireBrandDelegation(db, member, created.delegation.id, time);
      assert.equal(memberExpire.error, "NOT_FOUND");
      assert.equal((await queryWithParameters(db, "SELECT status FROM delegation_action WHERE id = ?", [created.action.id]))[0].status, "queued");
      const duplicate = await registerBrandDelegation(db, ownerA, {
        brandId: brandA, organizationId: orgA, expiresAt: later, scope: evidenceA,
      }, time);
      assert.equal(duplicate.error, "CONFLICT");
      assert.equal(await countOf(db, "brand_delegation"), 2);

      const expired = await expireBrandDelegation(db, ownerA, created.delegation.id, time);
      assert.equal(expired.delegation.active, 0);
      hidden(expired, [evidenceA, evidenceB, nameA, nameB]);
      assert.equal(await countOf(db, "brand_delegation"), 2);
      const [kept] = await queryWithParameters(db, `SELECT active, expired_at AS "expiredAt" FROM brand_delegation WHERE id = ?`, [created.delegation.id]);
      assert.equal(Number(kept.active), 0);
      assert.equal(kept.expiredAt, time);
      const [stoppedRow] = await queryWithParameters(db, "SELECT status FROM delegation_action WHERE id = ?", [created.action.id]);
      assert.equal(stoppedRow.status, "stopped");

      const denied = await readDelegatedBrand(db, member, brandA, time);
      assert.deepEqual(denied, { error: "FORBIDDEN", reason: "grant" });
      hidden(denied, [evidenceA, evidenceB, nameA, nameB, factA]);
      const blocked = await portfolioForUser(db, member, time);
      assert.deepEqual(blocked.rows, [{
        delegationId: created.delegation.id, brandId: brandA, summary: "blocked", evidenceIds: [],
      }]);
      hidden(blocked, [evidenceA, evidenceB, nameA, nameB, factA]);
      const revokedWorkspace = await listDelegationWorkspace(db, member, time);
      assert.deepEqual(revokedWorkspace.portfolio[0], {
        delegationId: created.delegation.id, brandId: brandA, status: "revoked", summary: "blocked", evidenceIds: [],
      });
      hidden(revokedWorkspace, [nameA, updatedNameA, evidenceA, latestSnapshotAt]);
      const stopped = await executeDelegationAction(db, member, created.action.id, time);
      assert.equal(stopped.action.status, "stopped");
      assert.equal(stopped.reason, "grant");
      assert.equal("evidenceIds" in stopped, false);
      hidden(stopped, [evidenceA, evidenceB, nameA, nameB, factA]);
      const outsider = await executeDelegationAction(db, otherUser, created.action.id, time);
      assert.equal(outsider.error, "NOT_FOUND");
      hidden(outsider, [evidenceA, evidenceB, nameA, nameB]);

      const pastDelegation = randomUUID();
      const pastAction = randomUUID();
      await queryWithParameters(db, `INSERT INTO brand_delegation
        (id, brand_id, organization_id, active, expires_at, scope, created_at, expired_at)
        VALUES (?, ?, ?, 1, ?, ?, ?, NULL)`, [pastDelegation, brandC, orgA, past, evidencePast, time]);
      await queryWithParameters(db, `INSERT INTO delegation_action (id, delegation_id, status, created_at)
        VALUES (?, ?, 'queued', ?)`, [pastAction, pastDelegation, time]);
      const pastRead = await readDelegatedBrand(db, member, brandC, time);
      assert.deepEqual(pastRead, { error: "FORBIDDEN", reason: "grant" });
      hidden(pastRead, [evidencePast, evidenceA, evidenceB]);
      const pastRun = await executeDelegationAction(db, member, pastAction, time);
      assert.equal(pastRun.action.status, "stopped");
      assert.equal(pastRun.reason, "grant");
      hidden(pastRun, [evidencePast, evidenceA, evidenceB]);
      assert.equal((await queryWithParameters(db, "SELECT status FROM delegation_action WHERE id = ?", [pastAction]))[0].status, "stopped");
      const pastPortfolio = await portfolioForUser(db, member, time);
      const pastRow = pastPortfolio.rows.find((row) => row.brandId === brandC);
      assert.equal(pastRow.summary, "blocked");
      assert.deepEqual(pastRow.evidenceIds, []);
      hidden(pastPortfolio, [evidencePast, evidenceA, evidenceB, nameA, nameB]);
      const expiredWorkspace = await listDelegationWorkspace(db, member, time);
      assert.deepEqual(expiredWorkspace.portfolio.find((row) => row.brandId === brandC), {
        delegationId: pastDelegation, brandId: brandC, status: "expired", summary: "blocked", evidenceIds: [],
      });
      hidden(expiredWorkspace, ["品牌丙委托名称合成", evidencePast, "succeeded"]);

      await assert.rejects(
        () => queryWithParameters(db, `INSERT INTO delegation_action (id, delegation_id, status, created_at)
          VALUES (?, ?, 'done', ?)`, [randomUUID(), created.delegation.id, time]),
        /CHECK|check|constraint/i,
      );

      await registerAgencyMember(db, member, { organizationId: orgB, userId: member }, time);
      const renewedOrg = randomUUID();
      await registerAgencyMember(db, member, { organizationId: renewedOrg, userId: member }, time);
      const secondGrant = await registerBrandDelegation(db, ownerA, {
        brandId: brandA, organizationId: renewedOrg, expiresAt: later, scope: evidenceA,
      }, time);
      for (let index = 0; index < 24; index += 1) {
        await queryWithParameters(db, `INSERT INTO agency_membership (id, organization_id, user_id, active, created_at)
          VALUES (?, ?, ?, 1, ?)`, [randomUUID(), randomUUID(), member, time]);
      }
      const expanded = watch(db);
      const expandedWorkspace = await listDelegationWorkspace(expanded.connection, member, time);
      assert.equal(expandedWorkspace.portfolio.filter((row) => row.summary === "visible").length, 2);
      assert.equal(expandedWorkspace.portfolio.find((row) => row.brandId === brandB).latestRunStatus, "paused");
      assert.equal(expandedWorkspace.portfolio.find((row) => row.delegationId === secondGrant.delegation.id).latestRunStatus, "running");
      assert.deepEqual(expandedWorkspace.portfolio.find((row) => row.delegationId === created.delegation.id), revokedWorkspace.portfolio[0]);
      assert.equal(expanded.sqls.length, watched.sqls.length);
      assert.ok(expanded.sqls.every((sql) => sql.includes("LIMIT")));
      if (db.kind === "postgresql") {
        await db.query("ANALYZE agency_membership");
        await db.query("ANALYZE brand_delegation");
        await db.query("ANALYZE delegation_action");
      }
      const accessPlan = await queryPlan(db, delegationAccessQuery(member, time));
      assert.match(accessPlan, /agency_membership_user_idx/);
      assert.match(accessPlan, /brand_delegation_org_idx/);
      const activityPlan = await queryPlan(db, delegationPortfolioQuery(member, time));
      assert.match(activityPlan, /monitoring_run_brand_recent_idx/);
      assert.match(activityPlan, /report_snapshot_(brand|owner)_idx/);
      const defined = JSON.stringify(await structure(db));
      assert.match(defined, /agency_membership_user_idx/);
      assert.match(defined, /brand_delegation_org_idx/);
      assert.match(defined, /brand_delegation_brand_idx/);
      assert.match(defined, /delegation_action_delegation_idx/);
    } finally {
      await fixture.cleanup();
      await ddl.cleanup();
    }
  });

  test(`${kind}: group delegation opens scoped brand actions and revocation stops access and downloads`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const db = fixture.connection;
      const clientOwner = randomUUID();
      const clientOwnerB = randomUUID();
      const agencyUser = randomUUID();
      const otherUser = randomUUID();
      const brandA = randomUUID();
      const brandB = randomUUID();
      await addUser(db, clientOwner);
      await addUser(db, clientOwnerB);
      await addUser(db, agencyUser);
      await addUser(db, otherUser);
      const clientGroup = await ensurePersonalGroup(db, clientOwner, "Client Group", time);
      await ensureGroupMembership(db, clientGroup, clientOwnerB, time);
      const agencyGroup = await ensurePersonalGroup(db, agencyUser, "Agency Group", time);
      await ensurePersonalGroup(db, otherUser, "Other Group", time);
      await addBrand(db, clientOwner, brandA, nameA);
      await addBrand(db, clientOwnerB, brandB, nameB);
      await queryWithParameters(
        db,
        `INSERT INTO brand_group (brand_id, group_id, created_at) VALUES (?, ?, ?)`,
        [brandA, clientGroup, time],
      );
      await queryWithParameters(
        db,
        `INSERT INTO brand_group (brand_id, group_id, created_at) VALUES (?, ?, ?)`,
        [brandB, clientGroup, time],
      );
      await new TeamAccessDao(db).insertGrant({
        id: randomUUID(), brandId: brandB, userId: clientOwnerB, role: "owner", expiresAt: null, createdAt: time,
      });

      // Cannot externally delegate a brand to its own group.
      const ownGroupAttempt = await registerBrandDelegation(db, clientOwner, {
        brandId: brandA,
        organizationId: clientGroup,
        expiresAt: later,
        scope: evidenceA,
        actions: ["read"],
      }, time);
      assert.equal(ownGroupAttempt.error, "INVALID_INPUT");

      const input = {
        brandId: brandA,
        organizationId: agencyGroup,
        expiresAt: later,
        scope: evidenceA,
        actions: ["read", "download"],
      };
      const { grant } = await grantBrandMember(db, clientOwner, {
        brandId: brandA, userId: clientOwnerB, role: "member",
      }, time);
      assert.equal((await registerBrandDelegation(db, clientOwnerB, input, time)).error, "NOT_FOUND");
      assert.equal((await promoteBrandMember(db, clientOwner, grant.id, time)).grant.role, "owner");
      const promotedWorkspace = await listDelegationWorkspace(db, clientOwnerB, time, brandA);
      assert.deepEqual(promotedWorkspace.brands, [{ id: brandA, name: nameA }, { id: brandB, name: nameB }]);

      // A promoted owner delegates brandA with read + download only (no write).
      const created = await registerBrandDelegation(db, clientOwnerB, input, time);
      assert.equal(created.delegation.active, 1);
      assert.equal(created.delegation.allowedActions, "read,download");
      for (const owner of [clientOwner, clientOwnerB]) {
        const ownerWorkspace = await listDelegationWorkspace(db, owner, time);
        assert.equal(ownerWorkspace.managed[0].id, created.delegation.id);
      }

      // Delegated group member can read and download brandA, cannot write or own, and cannot see brandB.
      const viewerA = await authorizeBrandViewer(db, agencyUser, brandA, time);
      assert.deepEqual(viewerA, {
        ownerId: clientOwner,
        brandId: brandA,
        role: "read_only",
        isPlatformAdmin: false,
        delegated: true,
        allowedActions: ["read", "download"],
      });
      assert.equal((await authorizeBrandActor(db, agencyUser, brandA, "read", time))?.delegated, true);
      assert.equal((await authorizeBrandActor(db, agencyUser, brandA, "download", time))?.delegated, true);
      assert.equal(await authorizeBrandActor(db, agencyUser, brandA, "write", time), null);
      assert.equal(await authorizeBrandOwner(db, agencyUser, brandA, undefined, time), null);
      assert.equal(await authorizeBrandViewer(db, agencyUser, brandB, time), null);
      assert.equal(await authorizeBrandActor(db, agencyUser, brandB, "read", time), null);

      const listed = await new TeamAccessDao(db).accessibleBrands(agencyUser, time);
      assert.deepEqual(listed, [{
        brandId: brandA,
        ownerId: clientOwner,
        role: "read_only",
        canDownload: true,
        delegated: true,
      }]);
      assert.equal((await workspaceBrand(db, agencyUser, undefined, "download", time))?.brandId, brandA);
      assert.equal(await workspaceBrand(db, agencyUser, undefined, "write", time), null);

      // Other group member remains completely isolated.
      assert.equal(await authorizeBrandViewer(db, otherUser, brandA, time), null);
      assert.equal(await authorizeBrandViewer(db, otherUser, brandB, time), null);

      const agencyWorkspace = await listDelegationWorkspace(db, agencyUser, time);
      assert.deepEqual(agencyWorkspace.portfolioActions[created.delegation.id], ["read", "download"]);
      assert.equal(agencyWorkspace.portfolio[0].brandName, nameA);
      assert.deepEqual(agencyWorkspace.brands, []);
      assert.deepEqual(agencyWorkspace.managed, []);
      hidden(agencyWorkspace, [nameB, factA]);
      assert.equal((await registerBrandDelegation(db, agencyUser, input, time)).error, "NOT_FOUND");
      assert.equal((await expireBrandDelegation(db, agencyUser, created.delegation.id, time)).error, "NOT_FOUND");

      await queryWithParameters(db, "UPDATE brand SET status = 'archived' WHERE id = ?", [brandA]);
      const archived = await listDelegationWorkspace(db, agencyUser, time);
      assert.equal(archived.portfolio[0].summary, "blocked");
      assert.equal(archived.portfolio[0].status, "active");
      hidden(archived, [nameA, evidenceA]);
      await queryWithParameters(db, "UPDATE brand SET status = 'active' WHERE id = ?", [brandA]);

      // Use the existing grant, brand, and delegation indexes for the batched owner lists.
      for (const query of [manageableBrandsQuery(clientOwnerB, time, brandA), managedDelegationQuery(clientOwnerB, time)]) {
        const plan = await queryPlan(db, query);
        assert.match(plan, /brand_member_grant_(user_idx|pair_uidx)/);
      }

      // Check delegatedBrandQuery index usage on both SQLite and PostgreSQL.
      if (db.kind === "postgresql") {
        await db.query("ANALYZE brand_delegation");
      }
      const lookupQuery = delegatedBrandQuery(agencyUser, brandA, time);
      const lookupPlan = await queryPlan(db, lookupQuery);
      assert.match(lookupPlan, /brand_delegation_brand_idx|brand_delegation_pair_uidx/);

      if (kind === "postgresql") {
        const grantWrite = Promise.withResolvers();
        const releaseGrant = Promise.withResolvers();
        const grantLock = Promise.withResolvers();
        const demotion = db.transaction(async (tx) => {
          await queryWithParameters(tx, "UPDATE brand_member_grant SET role = 'member' WHERE id = ?", [grant.id]);
          grantWrite.resolve();
          await releaseGrant.promise;
        });
        const observedDb = {
          transaction: (run) => db.transaction((tx) => run({
            kind: tx.kind,
            query(sql, values) {
              if (sql.includes("FROM brand_member_grant") && sql.endsWith("FOR SHARE")) grantLock.resolve();
              return tx.query(sql, values);
            },
          })),
        };
        await Promise.race([grantWrite.promise, demotion]);
        const concurrentExpiry = expireBrandDelegation(observedDb, clientOwnerB, created.delegation.id, time);
        try {
          const reachedLock = await Promise.race([grantLock.promise.then(() => true), concurrentExpiry.then(() => false)]);
          assert.equal(reachedLock, true);
        } finally {
          releaseGrant.resolve();
          await demotion;
        }
        assert.deepEqual(await concurrentExpiry, { error: "NOT_FOUND" });
        assert.equal((await listDelegationWorkspace(db, agencyUser, time)).portfolio[0].summary, "visible");
        assert.equal((await promoteBrandMember(db, clientOwner, grant.id, time)).grant.role, "owner");
      }

      // Revoking delegation immediately blocks brand access, downloads, and queued actions.
      const revoked = await expireBrandDelegation(db, clientOwnerB, created.delegation.id, time);
      assert.equal(revoked.delegation.active, 0);
      assert.equal(await authorizeBrandViewer(db, agencyUser, brandA, time), null);
      assert.equal(await authorizeBrandActor(db, agencyUser, brandA, "read", time), null);
      assert.equal(await authorizeBrandActor(db, agencyUser, brandA, "download", time), null);
      assert.deepEqual(await new TeamAccessDao(db).accessibleBrands(agencyUser, time), []);
      const stopped = await executeDelegationAction(db, agencyUser, created.action.id, time);
      assert.equal(stopped.action.status, "stopped");
      assert.equal(stopped.reason, "grant");
      assert.equal((await revokeBrandGrant(db, clientOwner, grant.id, time)).grant.active, 0);
      assert.equal((await registerBrandDelegation(db, clientOwnerB, input, time)).error, "NOT_FOUND");
      assert.equal((await expireBrandDelegation(db, clientOwnerB, created.delegation.id, time)).error, "NOT_FOUND");
      const formerOwner = await listDelegationWorkspace(db, clientOwnerB, time, brandA);
      assert.deepEqual(formerOwner.brands, [{ id: brandB, name: nameB }]);
      assert.deepEqual(formerOwner.managed, []);

      // Re-granting write-enabled delegation to a shared team group allows write, and deactivating membership blocks it.
      const sharedAgencyGroup = randomUUID();
      await queryWithParameters(
        db,
        `INSERT INTO team_group (id, owner_user_id, kind, name, created_at) VALUES (?, ?, 'team', 'Shared Agency', ?)`,
        [sharedAgencyGroup, agencyUser, time],
      );
      await ensureGroupMembership(db, sharedAgencyGroup, agencyUser, time);
      const writeDelegation = await registerBrandDelegation(db, clientOwnerB, {
        brandId: brandB,
        organizationId: sharedAgencyGroup,
        expiresAt: later,
        scope: evidenceB,
        actions: ["read", "write"],
      }, time);
      assert.equal(writeDelegation.delegation.allowedActions, "read,write");
      assert.equal((await authorizeBrandActor(db, agencyUser, brandB, "write", time))?.role, "member");
      assert.equal(await authorizeBrandActor(db, agencyUser, brandB, "download", time), null);

      await queryWithParameters(
        db,
        `UPDATE team_group_member SET active = 0, revoked_at = ? WHERE group_id = ? AND user_id = ?`,
        [time, sharedAgencyGroup, agencyUser],
      );
      assert.equal(await authorizeBrandViewer(db, agencyUser, brandB, time), null);
    } finally {
      await fixture.cleanup();
    }
  });

  test(`${kind}: platform admin inspects cross-group brand delegation history read-only without write access`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const db = fixture.connection;
      const admin = randomUUID();
      const owner = randomUUID();
      const member = randomUUID();
      const readOnly = randomUUID();
      const agencyUser = randomUUID();
      const outsider = randomUUID();
      const brandA = randomUUID();
      const orgActive = randomUUID();
      const orgEnded = randomUUID();
      await addUser(db, admin);
      await addUser(db, owner);
      await addUser(db, member);
      await addUser(db, readOnly);
      await addUser(db, agencyUser);
      await addUser(db, outsider);
      const adminBoot = await changePlatformRole(db, {
        action: "grant",
        operatorId: admin,
        userId: admin,
        reason: "initial-setup",
      });
      assert.equal(adminBoot.status, "allowed");
      const group = await ensurePersonalGroup(db, owner, "Owner Group", time);
      await ensureGroupMembership(db, group, member, time);
      await ensureGroupMembership(db, group, readOnly, time);
      await addBrand(db, owner, brandA, nameA);
      await queryWithParameters(
        db,
        `INSERT INTO brand_group (brand_id, group_id, created_at) VALUES (?, ?, ?)`,
        [brandA, group, time],
      );
      await new TeamAccessDao(db).insertGrant({
        id: randomUUID(), brandId: brandA, userId: owner, role: "owner", expiresAt: null, createdAt: time,
      });
      await new TeamAccessDao(db).insertGrant({
        id: randomUUID(), brandId: brandA, userId: member, role: "member", expiresAt: null, createdAt: time,
      });
      await new TeamAccessDao(db).insertGrant({
        id: randomUUID(), brandId: brandA, userId: readOnly, role: "read_only", expiresAt: null, createdAt: time,
      });
      await registerAgencyMember(db, agencyUser, { organizationId: orgActive, userId: agencyUser }, time);
      await registerAgencyMember(db, agencyUser, { organizationId: orgEnded, userId: agencyUser }, time);
      const activeGrant = await registerBrandDelegation(db, owner, {
        brandId: brandA, organizationId: orgActive, expiresAt: later, scope: evidenceA, actions: ["read", "download"],
      }, time);
      assert.ok("delegation" in activeGrant);
      const endedGrant = await registerBrandDelegation(db, owner, {
        brandId: brandA, organizationId: orgEnded, expiresAt: later, scope: evidenceB, actions: ["read", "write"],
      }, time);
      assert.ok("delegation" in endedGrant);
      await expireBrandDelegation(db, owner, endedGrant.delegation.id, time);

      // Unscoped admin workspace must not leak cross-group brand or delegations.
      const unscopedAdmin = await listDelegationWorkspace(db, admin, time);
      assert.deepEqual(unscopedAdmin.brands, []);
      assert.deepEqual(unscopedAdmin.managed, []);
      assert.deepEqual(unscopedAdmin.portfolio, []);
      hidden(unscopedAdmin, [brandA, nameA, orgActive, orgEnded, evidenceA, evidenceB, factA]);

      // Scoped admin workspace matches owner managed records in strict read-only mode.
      const ownerWorkspace = await listDelegationWorkspace(db, owner, time, brandA);
      const adminWorkspace = await listDelegationWorkspaceForBrand(db, admin, brandA, time);
      assert.ok(adminWorkspace);
      assert.equal(adminWorkspace.readOnly, true);
      assert.deepEqual(adminWorkspace.brands, []);
      assert.deepEqual(adminWorkspace.portfolio, []);
      assert.deepEqual(adminWorkspace.portfolioActions, {});
      assert.deepEqual(adminWorkspace.actions, []);
      assert.deepEqual(adminWorkspace.memberships, []);
      assert.deepEqual(adminWorkspace.brandNames, { [brandA]: nameA });
      assert.deepEqual(adminWorkspace.managed, ownerWorkspace.managed);
      assert.equal(adminWorkspace.managed.length, 2);
      hidden(adminWorkspace, [evidenceA, evidenceB, factA]);

      // brand_delegation_brand_idx is partial (WHERE active = 1), while brand history includes ended records.
      // Verify the action join uses delegation_action_delegation_idx and keeps LIMIT bounding.
      if (db.kind === "postgresql") {
        await db.query("ANALYZE brand_delegation");
      }
      const brandQuery = managedDelegationForBrandQuery(brandA);
      assert.ok(brandQuery.sql.includes("LIMIT ?"));
      const brandPlan = await queryPlan(db, brandQuery);
      assert.match(brandPlan, /delegation_action_delegation_idx/);

      // Admin writes are strictly refused with NOT_FOUND and leave records unchanged.
      assert.equal((await registerBrandDelegation(db, admin, {
        brandId: brandA, organizationId: orgActive, expiresAt: later, scope: evidenceA,
      }, time)).error, "NOT_FOUND");
      assert.equal((await expireBrandDelegation(db, admin, activeGrant.delegation.id, time)).error, "NOT_FOUND");
      assert.equal((await executeDelegationAction(db, admin, activeGrant.action.id, time)).error, "NOT_FOUND");
      const afterDenied = await listDelegationWorkspace(db, owner, time, brandA);
      assert.deepEqual(afterDenied.managed, ownerWorkspace.managed);

      // Regular group member and read_only keep their existing boundaries.
      for (const userId of [member, readOnly]) {
        const ws = await listDelegationWorkspaceForBrand(db, userId, brandA, time);
        assert.ok(ws);
        assert.equal(Boolean(ws.readOnly), false);
        assert.deepEqual(ws.managed, []);
        assert.deepEqual(ws.brands, []);
      }

      // Outsider is rejected across service and route scope guard; unscoped path stays open.
      assert.equal(await listDelegationWorkspaceForBrand(db, outsider, brandA, time), null);
      assert.equal((await readDelegatedBrand(db, outsider, brandA, time)).error, "NOT_FOUND");
      assert.equal((await registerBrandDelegation(db, outsider, {
        brandId: brandA, organizationId: orgActive, expiresAt: later, scope: evidenceA,
      }, time)).error, "NOT_FOUND");
      assert.equal((await expireBrandDelegation(db, outsider, activeGrant.delegation.id, time)).error, "NOT_FOUND");

      for (const allowedUser of [admin, owner, member, readOnly]) {
        assert.equal(
          await scopedWorkspaceBrandUnavailable(db, allowedUser, `/dashboard/settings/delegations?brandId=${brandA}`, time),
          false,
        );
      }
      assert.equal(
        await scopedWorkspaceBrandUnavailable(db, outsider, `/dashboard/settings/delegations?brandId=${brandA}`, time),
        true,
      );
      assert.equal(
        await scopedWorkspaceBrandUnavailable(db, admin, "/dashboard/settings/delegations?brandId=invalid", time),
        true,
      );
      assert.equal(
        await scopedWorkspaceBrandUnavailable(db, admin, `/dashboard/settings/delegations?brandId=${brandA}&brandId=${brandA}`, time),
        true,
      );
      assert.equal(
        await scopedWorkspaceBrandUnavailable(db, outsider, "/dashboard/settings/delegations", time),
        false,
      );
    } finally {
      await fixture.cleanup();
    }
  });
}
