import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { executeBrandCommand } from "../../src/features/brands/commands.ts";
import { initialBrandFields } from "../../src/features/brands/contracts.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { memoryCache } from "../../src/lib/cache/store.ts";
import { overviewCacheIdentity, readOverviewCache, storeOverviewCache } from "../../src/features/evidence/overview-cache.ts";
import { authorizeBrandActor, authorizeBrandOwner } from "../../src/features/team-access/brand-scope.ts";
import { grantBrandMember, leaveTeam, promoteBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";
import { ensureRetentionPolicy } from "./retention-setup.mjs";

const baseTime = "2026-11-28T08:00:00.000Z";
const fields = { ...initialBrandFields, name: "合成组内共管品牌", description: "用于验证组内提升负责人的品牌管理权限" };
const command = (actorId, properties) => ({ actorId, operationId: randomUUID(), ...properties });

async function addUser(db, id) {
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, "合成用户", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
}

function emptyOverviewPayload(brandId, brandName) {
  const emptyRate = {
    status: "na", reason: null, equalWeight: null,
    pooled: { numerator: 0, denominator: 0, rate: null },
    coveredQuestions: 0, fixedQuestions: null, unknownRatio: null,
    judgedCount: 0, consideredCount: 0, citationComplete: null, citationJudged: null, perQuestion: [],
  };
  return {
    scope: {
      brandId, brandName, sourceMode: "model_api", channel: null, condition: null,
      region: null, requestedNetworkMode: null, from: null, to: null, hasOfficialWebsite: false,
    },
    channelSelectionRequired: false,
    channelOptions: [],
    conditionSelectionRequired: false,
    conditionNotFound: false,
    conditionOptions: [],
    activeCondition: null,
    viewStatus: "empty",
    eligibleCount: 0,
    sampleCount: 0,
    smallSample: false,
    metrics: { mentioned: emptyRate, recommended: emptyRate, officialSiteCited: emptyRate, ownedPageCited: emptyRate },
    questionClusters: [],
    recommendationRepeats: [],
    coverage: {
      status: "na", reason: "no-frozen-plan-slots", planned: 0, valid: 0, eligible: 0,
      failed: 0, paused: 0, pending: 0, networkUnknown: 0, validRate: null, eligibleRate: null,
      searchDistribution: { triggered: 0, notTriggered: 0, unknown: 0 }, ineligibleReasons: {},
    },
    searchEligibility: {
      valid: 0, eligible: 0,
      searchDistribution: { triggered: 0, notTriggered: 0, unknown: 0 }, ineligibleReasons: {},
    },
    fixedQuestionCoverage: {
      status: "empty",
      reason: "no-scope-records",
      promptSetId: null,
      promptSetVersion: null,
      fixedCount: null,
      questions: [],
    },
    collection: { lastCapturedAt: null, capabilityExpired: false },
    sampleIds: [],
    answers: [],
    suggestions: [],
    activeTasks: [],
    nextActions: [{ id: "1", kind: "start_monitoring", href: "/dashboard/monitoring/new" }],
    demo: false,
  };
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: promoted group owner can edit, archive/restore, preview, freeze and recover brand while preserving owner_id`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(fixture.cleanup);
    const db = fixture.connection;
    const dao = new BrandDao(db);

    const creator = randomUUID();
    const promotedOwner = randomUUID();
    const member = randomUUID();
    const readOnly = randomUUID();
    const outsider = randomUUID();
    const inactiveGroupMember = randomUUID();
    for (const id of [creator, promotedOwner, member, readOnly, outsider, inactiveGroupMember]) {
      await addUser(db, id);
    }
    const policyVersion = await ensureRetentionPolicy(db);
    await ensurePersonalGroup(db, creator, "Creator Group", baseTime);

    const created = await executeBrandCommand(
      db, creator,
      command(creator, { action: "submit", target: null, expectedDraft: null, fields, acceptedPolicyVersion: policyVersion }),
      undefined, () => new Date(baseTime),
    );
    assert.equal("mutation" in created, true);
    const brandId = created.mutation.id;

    // Promoted owner creates their own separate active brand to verify LIMIT_REACHED is scoped to brand.owner_id, not actorId.
    const ownBrand = await executeBrandCommand(
      db, promotedOwner,
      command(promotedOwner, {
        action: "submit", target: null, expectedDraft: null,
        fields: { ...fields, name: "提升者本人自有品牌" },
        acceptedPolicyVersion: policyVersion,
      }),
      undefined, () => new Date(baseTime),
    );
    assert.equal("mutation" in ownBrand, true);

    const promotedGrant = await grantBrandMember(db, creator, { userId: promotedOwner, brandId, role: "member" }, baseTime);
    assert.equal("grant" in promotedGrant, true);
    const promoted = await promoteBrandMember(db, creator, promotedGrant.grant.id, baseTime);
    assert.equal(promoted.grant.role, "owner");
    assert.equal("grant" in await grantBrandMember(db, creator, { userId: member, brandId, role: "member" }, baseTime), true);
    assert.equal("grant" in await grantBrandMember(db, creator, { userId: readOnly, brandId, role: "read_only" }, baseTime), true);
    const deactivatedGrant = await grantBrandMember(db, creator, { userId: inactiveGroupMember, brandId, role: "member" }, baseTime);
    assert.equal("grant" in deactivatedGrant, true);
    const promotedInactive = await promoteBrandMember(db, creator, deactivatedGrant.grant.id, baseTime);
    assert.equal(promotedInactive.grant.role, "owner");
    const [{ groupId }] = await queryWithParameters(db, 'SELECT group_id AS "groupId" FROM brand_group WHERE brand_id = ?', [brandId]);
    await queryWithParameters(
      db,
      "UPDATE team_group_member SET active = 0, revoked_at = ? WHERE group_id = ? AND user_id = ?",
      [baseTime, groupId, inactiveGroupMember],
    );

    // member / read_only / outsider / inactive group owner receive NOT_FOUND on brand management commands.
    for (const nonOwner of [member, readOnly, outsider, inactiveGroupMember]) {
      assert.equal(await authorizeBrandOwner(db, nonOwner, brandId, undefined, baseTime), null);
      for (const cmd of [
        command(nonOwner, { action: "saveDraft", target: { brandId, expectedBrandRevision: 1 }, expectedDraft: null, fields, step: 1 }),
        command(nonOwner, { action: "submit", target: { brandId, expectedBrandRevision: 1 }, expectedDraft: null, fields }),
        command(nonOwner, { action: "archive", brandId, expectedBrandRevision: 1 }),
        command(nonOwner, { action: "freeze", brandId, expectedBrandRevision: 1, confirmed: true }),
      ]) {
        assert.deepEqual(await executeBrandCommand(db, nonOwner, cmd, undefined, () => new Date(baseTime)), { error: "NOT_FOUND" });
      }
    }

    // Promoted owner saves draft, edits brand, and invalidates creator's evidence overview cache while keeping brand.owner_id = creator.
    const cache = memoryCache();
    const overviewScope = { sourceMode: "model_api", channel: null, region: null, requestedNetworkMode: null, from: null, to: null };
    const cacheId = overviewCacheIdentity({ ownerId: creator, brandId, scope: overviewScope, hasOfficialWebsite: false, token: "v1" });
    await storeOverviewCache(cache, cacheId, creator, brandId, emptyOverviewPayload(brandId, fields.name));
    assert.ok(await readOverviewCache(cache, cacheId, { brandId, sourceMode: "model_api", channel: null, hasOfficialWebsite: false }));

    const draftCmd = command(promotedOwner, {
      action: "saveDraft", target: { brandId, expectedBrandRevision: 1 }, expectedDraft: null,
      fields: { ...fields, aliases: ["共管草稿别名"] }, step: 1,
    });
    const draftRes = await executeBrandCommand(db, promotedOwner, draftCmd, undefined, () => new Date(baseTime), cache);
    assert.equal(draftRes.mutation.kind, "draft");
    assert.deepEqual((await dao.draft(creator, brandId)).fields.aliases, ["共管草稿别名"]);

    const editCmd = command(promotedOwner, {
      action: "submit", target: { brandId, expectedBrandRevision: 1 }, expectedDraft: draftRes.mutation.version,
      fields: { ...fields, aliases: ["组内提升负责人已编辑"] },
    });
    const edited = await executeBrandCommand(db, promotedOwner, editCmd, undefined, () => new Date(baseTime), cache);
    assert.deepEqual(edited, { mutation: { kind: "brand", id: brandId, status: "active", revision: 2, entityVersion: 2 } });
    assert.equal(await dao.draft(creator, brandId), null);
    assert.deepEqual((await dao.version(creator, brandId)).fields.aliases, ["组内提升负责人已编辑"]);
    assert.equal(await readOverviewCache(cache, cacheId, { brandId, sourceMode: "model_api", channel: null, hasOfficialWebsite: false }), null);
    const [ownerRow] = await queryWithParameters(db, 'SELECT owner_id AS "ownerId" FROM brand WHERE id = ?', [brandId]);
    assert.equal(ownerRow.ownerId, creator);

    // Archive: visible in archivedForActor for promotedOwner and creator, NOT for member/read_only/outsider/inactiveGroupMember.
    const archived = await executeBrandCommand(
      db, promotedOwner, command(promotedOwner, { action: "archive", brandId, expectedBrandRevision: 2 }),
      undefined, () => new Date(baseTime), cache,
    );
    assert.deepEqual(archived, { mutation: { kind: "brand", id: brandId, status: "archived", revision: 3, entityVersion: 2 } });
    assert.equal((await dao.archivedForActor(promotedOwner, baseTime)).items[0]?.id, brandId);
    assert.equal((await dao.archivedForActor(creator, baseTime)).items[0]?.id, brandId);
    for (const other of [member, readOnly, outsider, inactiveGroupMember]) {
      assert.deepEqual((await dao.archivedForActor(other, baseTime)).items, []);
      assert.equal(await authorizeBrandOwner(db, other, brandId, undefined, baseTime), null);
      assert.deepEqual(
        await executeBrandCommand(db, other, command(other, { action: "restore", brandId, expectedBrandRevision: 3 }), undefined, () => new Date(baseTime)),
        { error: "NOT_FOUND" },
      );
    }

    // Restore succeeds even though promotedOwner has their own active brand.
    const restored = await executeBrandCommand(
      db, promotedOwner, command(promotedOwner, { action: "restore", brandId, expectedBrandRevision: 3 }),
      undefined, () => new Date(baseTime), cache,
    );
    assert.deepEqual(restored, { mutation: { kind: "brand", id: brandId, status: "active", revision: 4, entityVersion: 2 } });
    assert.deepEqual((await dao.archivedForActor(promotedOwner, baseTime)).items, []);

    // Preview deletion impact and freeze.
    const previewScope = await authorizeBrandOwner(db, promotedOwner, brandId, undefined, baseTime);
    assert.ok(previewScope);
    assert.equal((await dao.deletionImpact(previewScope.ownerId, brandId)).revision, 4);

    const freezeAt = "2026-11-28T09:00:00.000Z";
    const freezeCmd = command(promotedOwner, { action: "freeze", brandId, expectedBrandRevision: 4, confirmed: true });
    const frozen = await executeBrandCommand(db, promotedOwner, freezeCmd, undefined, () => new Date(freezeAt), cache);
    assert.equal(frozen.mutation.kind, "deletion");
    assert.equal(frozen.mutation.revision, 5);
    // Idempotent retry works even after brand is frozen; stale revision returns VERSION_CONFLICT.
    assert.deepEqual(await executeBrandCommand(db, promotedOwner, freezeCmd, undefined, () => new Date(freezeAt), cache), frozen);
    assert.deepEqual(
      await executeBrandCommand(db, promotedOwner, command(promotedOwner, { action: "freeze", brandId, expectedBrandRevision: 4, confirmed: true }), undefined, () => new Date(freezeAt)),
      { error: "VERSION_CONFLICT" },
    );

    // Frozen brand is visible in frozenForActor and authorizeBrandOwner({ allowFrozen: true }) ONLY for active owners.
    assert.equal((await dao.frozenForActor(promotedOwner, freezeAt)).items[0]?.id, brandId);
    assert.equal((await dao.frozenForActor(creator, freezeAt)).items[0]?.id, brandId);
    assert.equal(await authorizeBrandActor(db, promotedOwner, brandId, "read", freezeAt), null);
    assert.ok(await authorizeBrandOwner(db, promotedOwner, brandId, { allowFrozen: true }, freezeAt));
    for (const other of [member, readOnly, outsider, inactiveGroupMember]) {
      assert.deepEqual((await dao.frozenForActor(other, freezeAt)).items, []);
      assert.equal(await authorizeBrandOwner(db, other, brandId, { allowFrozen: true }, freezeAt), null);
      assert.deepEqual(
        await executeBrandCommand(db, other, command(other, { action: "recover", brandId, expectedBrandRevision: 5 }), { emailVerified: true, createdAt: new Date("2026-11-28T09:01:00.000Z") }, () => new Date("2026-11-28T09:01:00.000Z")),
        { error: "NOT_FOUND" },
      );
    }

    // Recover requires fresh session after freezeAt, then restores brand to active keeping original owner_id.
    assert.deepEqual(
      await executeBrandCommand(
        db, promotedOwner, command(promotedOwner, { action: "recover", brandId, expectedBrandRevision: 5 }),
        { emailVerified: true, createdAt: new Date(freezeAt) }, () => new Date("2026-11-28T09:01:00.000Z"),
      ),
      { error: "REAUTH_REQUIRED" },
    );
    const recoverTime = "2026-11-28T09:01:00.000Z";
    const recoverCmd = command(promotedOwner, { action: "recover", brandId, expectedBrandRevision: 5 });
    const recovered = await executeBrandCommand(
      db, promotedOwner, recoverCmd,
      { emailVerified: true, createdAt: new Date(recoverTime) }, () => new Date(recoverTime), cache,
    );
    assert.deepEqual(recovered, { mutation: { kind: "deletion", id: brandId, revision: 6, restoreUntil: null } });
    assert.deepEqual(await executeBrandCommand(
      db, promotedOwner, recoverCmd,
      { emailVerified: true, createdAt: new Date(recoverTime) }, () => new Date(recoverTime), cache,
    ), recovered);
    assert.deepEqual((await dao.frozenForActor(promotedOwner, recoverTime)).items, []);
    assert.equal((await authorizeBrandActor(db, promotedOwner, brandId, "read", recoverTime))?.ownerId, creator);

    // If creator leaves the team, creator loses owner management/lists while promotedOwner keeps them;
    // if promotedOwner's grant is later revoked, promotedOwner also loses access.
    assert.equal((await leaveTeam(db, creator, recoverTime)).allowed, true);
    assert.equal(await authorizeBrandOwner(db, creator, brandId, { allowFrozen: true }, recoverTime), null);
    assert.deepEqual(
      await executeBrandCommand(db, creator, command(creator, { action: "archive", brandId, expectedBrandRevision: 6 }), undefined, () => new Date(recoverTime)),
      { error: "NOT_FOUND" },
    );
    assert.ok(await authorizeBrandOwner(db, promotedOwner, brandId, undefined, recoverTime));

    // Check query plans for archivedForActor and frozenForActor use indexes (no full table seqscan on brand_member_grant/brand).
    if (kind === "postgresql") await db.query("ANALYZE brand, brand_member_grant, brand_group, team_group_member, brand_version");
    const captured = [];
    const observed = new BrandDao({
      kind: db.kind,
      query(sql, values) {
        captured.push({ sql, values });
        return db.query(sql, values);
      },
    });
    await observed.archivedForActor(promotedOwner, recoverTime);
    await observed.frozenForActor(promotedOwner, recoverTime);
    assert.equal(captured.length, 2);
    const explain = kind === "postgresql" ? "EXPLAIN (COSTS OFF) " : "EXPLAIN QUERY PLAN ";
    for (const item of captured) {
      const plan = kind === "postgresql"
        ? await db.transaction(async (tx) => {
          await tx.query("SET LOCAL enable_seqscan = off");
          return JSON.stringify(await queryWithParameters(tx, explain + item.sql, item.values));
        })
        : JSON.stringify(await db.query(explain + item.sql, item.values));
      assert.match(plan, /brand_member_grant_user_idx/);
    }

    // Revoking promotedOwner after creating a third owner revokes promotedOwner immediately.
    const nextOwner = await grantBrandMember(db, promotedOwner, { userId: member, brandId, role: "member" }, recoverTime);
    await promoteBrandMember(db, promotedOwner, nextOwner.grant.id, recoverTime);
    assert.equal("grant" in await revokeBrandGrant(db, member, promotedGrant.grant.id, recoverTime), true);
    assert.equal(await authorizeBrandOwner(db, promotedOwner, brandId, { allowFrozen: true }, recoverTime), null);
  });
}
