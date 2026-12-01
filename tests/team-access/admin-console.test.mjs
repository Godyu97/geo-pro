import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  loadAdminBrandDetail,
  loadAdminWorkspace,
  manageAdminBrandMember,
  updateAdminBrandProfile,
} from "../../src/features/admin/commands.ts";
import { AdminDao } from "../../src/features/admin/dao.ts";
import { listBriefs, readContentVersion } from "../../src/features/content/commands.ts";
import { readObservation } from "../../src/features/evidence/commands.ts";
import { listReports, readSnapshot } from "../../src/features/reports/commands.ts";
import { authorizeBrandActor, authorizeBrandViewer } from "../../src/features/team-access/brand-scope.ts";
import { changePlatformRole, ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { memoryCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { migrateSqlite } from "../../src/lib/db/migrate-sqlite.ts";
import { migrateThrough, structure, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-12-01T10:00:00.000Z";

async function addUser(db, id, name, email) {
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, name, email, db.kind === "sqlite" ? 1 : true],
  );
}

async function addBrandWithGroup(db, ownerId, brandId, name, groupId) {
  await queryWithParameters(
    db,
    `INSERT INTO brand (id, owner_id, status, revision, entity_version, created_at)
     VALUES (?, ?, 'active', 1, 1, ?)`,
    [brandId, ownerId, time],
  );
  await queryWithParameters(
    db,
    `INSERT INTO brand_group (brand_id, group_id, created_at) VALUES (?, ?, ?)`,
    [brandId, groupId, time],
  );
  await queryWithParameters(
    db,
    `INSERT INTO brand_version (brand_id, version, name, content, created_at)
     VALUES (?, 1, ?, ?, ?)`,
    [brandId, name, JSON.stringify({
      description: "测试品牌初始简介说明文本",
      website: "https://admin-test.example.com",
      aliases: ["测试别名"],
      region: "CN",
      language: "zh-CN",
      competitors: ["竞品甲"],
      questions: ["如何选型测试品牌？"],
    }), time],
  );
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: admin cross-group search, business data view, profile/member edits, and audit trail`, async () => {
    const fixture = await testDatabase(kind);
    const ddl = await testDatabase(kind, { ddl: true });
    try {
      const db = fixture.connection;
      assert.deepEqual(await structure(db), await structure(ddl.connection));

      const adminId = randomUUID();
      const userA = randomUUID();
      const userB = randomUUID();
      const userC = randomUUID();
      const maintainer = randomUUID();
      await Promise.all([
        addUser(db, adminId, "Platform Admin", `admin-${adminId}@example.invalid`),
        addUser(db, userA, "Owner Alpha", `alpha-${userA}@example.invalid`),
        addUser(db, userB, "Owner Beta", `beta-${userB}@example.invalid`),
        addUser(db, userC, "Member Gamma", `gamma-${userC}@example.invalid`),
        addUser(db, maintainer, "Legacy Maintainer", `maint-${maintainer}@example.invalid`),
      ]);
      // Legacy maintenance grant does NOT make user an admin.
      await queryWithParameters(
        db,
        "INSERT INTO maintenance_grant (user_id, permission, granted_at, operator_id) VALUES (?, 'support.read', ?, ?)",
        [maintainer, time, maintainer],
      );
      const adminBoot = await changePlatformRole(db, {
        action: "grant",
        operatorId: adminId,
        userId: adminId,
        reason: "initial-setup",
      });
      assert.equal(adminBoot.status, "allowed");

      const groupA = await ensurePersonalGroup(db, userA, "Alpha Group", time);
      const groupB = await ensurePersonalGroup(db, userB, "Beta Group", time);
      await ensurePersonalGroup(db, adminId, "Admin Personal", time);

      const brandA = randomUUID();
      const brandB = randomUUID();
      await addBrandWithGroup(db, userA, brandA, "Alpha 智搜品牌", groupA);
      await addBrandWithGroup(db, userB, brandB, "Beta 云测品牌", groupB);

      // Seed observation, content, and report snapshot on brandA.
      const obsId = randomUUID();
      const fp64 = "a".repeat(64);
      const fp64b = "b".repeat(64);
      await queryWithParameters(
        db,
        `INSERT INTO answer_observation
          (id, brand_id, owner_id, source_mode, capture_method, question_text, answer_text, fingerprint,
           captured_at, region, language, requested_network_mode, entity_version, citation_set_state, evidence_state,
           created_at, target_region)
         VALUES (?, ?, ?, 'model_api', 'official_api', 'Alpha 智搜怎么样？', '这是来自真实模型的原文回答。', ?,
           ?, 'CN', 'zh-CN', 'off', 1, 'complete', 'complete', ?, 'CN')`,
        [obsId, brandA, userA, fp64, time, time],
      );
      await queryWithParameters(
        db,
        `INSERT INTO answer_analysis_version
          (id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended, official_site_cited, status, created_at)
         VALUES (?, ?, ?, 1, 1, 'v1', 'true', 'true', 'false', 'classified', ?)`,
        [randomUUID(), obsId, brandA, time],
      );

      const briefId = randomUUID();
      const briefVersionId = randomUUID();
      const batchId = randomUUID();
      const batchUnitId = randomUUID();
      const versionId = randomUUID();
      await queryWithParameters(
        db,
        `INSERT INTO content_brief (id, brand_id, owner_id, status, created_at, updated_at)
         VALUES (?, ?, ?, 'confirmed', ?, ?)`,
        [briefId, brandA, userA, time, time],
      );
      await queryWithParameters(
        db,
        `INSERT INTO content_brief_version
          (id, brief_id, brand_id, revision, audience, target_gap, applicable_boundary, primary_page,
           conversion_action, template_kind, title_candidates_json, fact_version_ids_json, confirmed_at, created_at)
         VALUES (?, ?, ?, 1, '企业运维负责人', '缺少对比说明', '中国大陆 B2B', 'https://admin-test.example.com/faq',
           '预约演示', 'fact_faq', '["Alpha FAQ 稿件"]', '[]', ?, ?)`,
        [briefVersionId, briefId, brandA, time, time],
      );
      await queryWithParameters(
        db,
        `INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at)
         VALUES (?, ?, ?, 'completed', ?, '{}', ?, ?)`,
        [batchId, brandA, userA, randomUUID(), time, time],
      );
      await queryWithParameters(
        db,
        `INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, content_version_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'succeeded', 1, ?, ?, ?)`,
        [batchUnitId, batchId, briefId, brandA, versionId, time, time],
      );
      await queryWithParameters(
        db,
        `INSERT INTO content_version
          (id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id, template_kind, title,
           body_markdown, claims_json, status, fingerprint, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'fact_faq', 'Alpha FAQ 稿件', '# FAQ', '["c1"]', 'draft', ?, ?, ?)`,
        [versionId, brandA, userA, briefId, briefVersionId, batchUnitId, fp64, time, time],
      );

      const retestId = randomUUID();
      const snapshotId = randomUUID();
      await queryWithParameters(
        db,
        `INSERT INTO report_retest
          (id, brand_id, owner_id, kind, intent, track, status, timezone, entity_version, operation_id, created_at, updated_at)
         VALUES (?, ?, ?, 'exploratory', 'diagnostic', 'model_api', 'completed', 'Asia/Shanghai', 1, ?, ?, ?)`,
        [retestId, brandA, userA, randomUUID(), time, time],
      );
      const snapshotDoc = JSON.stringify({
        brandId: brandA,
        grade: "exploratory",
        intent: "diagnostic",
        metrics: [],
      });
      await queryWithParameters(
        db,
        `INSERT INTO report_snapshot
          (id, brand_id, owner_id, retest_id, grade, intent, status, loop_completed, entity_version, timezone, locale, source_missing,
           html_bytes, json_bytes, html_sha256, json_sha256, operation_id, created_at)
         VALUES (?, ?, ?, ?, 'exploratory', 'diagnostic', 'created', 0, 1, 'Asia/Shanghai', 'zh-CN', 0, '<html/>', ?, ?, ?, ?, ?)`,
        [snapshotId, brandA, userA, retestId, snapshotDoc, fp64, fp64b, randomUUID(), time],
      );

      // 1. Ordinary users & legacy maintainers are denied admin console & commands.
      for (const nonAdmin of [userA, userC, maintainer]) {
        assert.deepEqual(await loadAdminWorkspace(db, nonAdmin), { status: "denied", error: "FORBIDDEN" });
        assert.deepEqual(await loadAdminBrandDetail(db, nonAdmin, brandA), { status: "denied", error: "FORBIDDEN" });
        assert.deepEqual(
          await updateAdminBrandProfile(db, nonAdmin, brandA, {
            action: "updateProfile",
            operationId: randomUUID(),
            expectedBrandRevision: 1,
            fields: {
              name: "非法越权改名",
              description: "普通用户不可通过管理接口越权更新",
              website: "https://admin-test.example.com",
              aliases: [],
              region: "CN",
              language: "zh-CN",
              competitors: [],
              questions: [],
            },
          }),
          { error: "FORBIDDEN" },
        );
        assert.deepEqual(
          await manageAdminBrandMember(db, nonAdmin, brandA, {
            action: "grantMember",
            userId: userC,
            role: "member",
          }),
          { error: "FORBIDDEN" },
        );
      }

      // 2. Admin searches across two different groups by user, group, and brand.
      const all = await loadAdminWorkspace(db, adminId);
      assert.equal(all.status, "allowed");
      assert.equal(all.brands.length, 2);
      assert.ok(all.brands.some((b) => b.brandId === brandA && b.groupId === groupA));
      assert.ok(all.brands.some((b) => b.brandId === brandB && b.groupId === groupB));

      const byUser = await loadAdminWorkspace(db, adminId, { userQuery: `beta-${userB}` });
      assert.equal(byUser.status, "allowed");
      assert.deepEqual(byUser.brands.map((b) => b.brandId), [brandB]);

      const byGroup = await loadAdminWorkspace(db, adminId, { groupId: groupA });
      assert.equal(byGroup.status, "allowed");
      assert.deepEqual(byGroup.brands.map((b) => b.brandId), [brandA]);

      // 3. Admin reads monitoring raw answers, content, and reports; operational write remains denied.
      assert.equal(await authorizeBrandActor(db, adminId, brandA, "write"), null);
      const viewer = await authorizeBrandViewer(db, adminId, brandA);
      assert.equal(viewer?.isPlatformAdmin, true);
      assert.equal(viewer?.ownerId, userA);

      const obs = await readObservation(db, adminId, obsId);
      assert.equal(obs?.observation.answerText, "这是来自真实模型的原文回答。");

      const briefs = await listBriefs(db, adminId, brandA);
      assert.ok("briefs" in briefs && briefs.briefs.length === 1);
      assert.equal(briefs.readOnly, true);

      const contentVer = await readContentVersion(db, adminId, versionId);
      assert.ok("version" in contentVer && contentVer.version.title === "Alpha FAQ 稿件");
      assert.equal(contentVer.readOnly, true);

      const reports = await listReports(db, adminId, brandA);
      assert.ok("snapshots" in reports && reports.snapshots.length === 1);
      const snapshot = await readSnapshot(db, adminId, snapshotId);
      assert.ok("snapshot" in snapshot && snapshot.snapshot.id === snapshotId);

      // 4. Admin updates brandA profile cross-group: owner_id preserved, cache invalidated, audit recorded.
      const cache = memoryCache();
      await cache.set(`overview:${userA}:${brandA}:k`, JSON.stringify({ stale: true }), 60);

      const opId = randomUUID();
      const updatedFields = {
        name: "Alpha 智搜品牌（管理员修订）",
        description: "由平台管理员跨组修订后的最新品牌简介。",
        website: "https://alpha-updated.example.com",
        aliases: ["AlphaUpdated"],
        region: "CN",
        language: "zh-CN",
        competitors: ["竞品甲", "竞品乙"],
        questions: ["如何选型测试品牌？", "Alpha 智搜支持哪些行业？"],
      };
      const updateRes = await updateAdminBrandProfile(
        db,
        adminId,
        brandA,
        { action: "updateProfile", operationId: opId, expectedBrandRevision: 1, fields: updatedFields },
        () => new Date("2026-12-01T10:05:00.000Z"),
        cache,
      );
      assert.ok("mutation" in updateRes);
      assert.equal(updateRes.mutation.revision, 2);
      assert.equal(updateRes.mutation.entityVersion, 2);
      assert.equal(updateRes.audit?.actorId, adminId);
      assert.equal(updateRes.audit?.targetBrandId, brandA);
      assert.equal(updateRes.audit?.targetGroupId, groupA);
      assert.equal(updateRes.audit?.action, "brand.profile.update");
      assert.equal(updateRes.audit?.crossGroup, true);

      // Idempotent replay with same operationId + payload returns same mutation and no duplicate audit.
      const replay = await updateAdminBrandProfile(
        db,
        adminId,
        brandA,
        { action: "updateProfile", operationId: opId, expectedBrandRevision: 1, fields: updatedFields },
      );
      assert.deepEqual(replay.mutation, updateRes.mutation);
      assert.equal(replay.audit, null);

      // Stale revision fails with VERSION_CONFLICT.
      const stale = await updateAdminBrandProfile(db, adminId, brandA, {
        action: "updateProfile",
        operationId: randomUUID(),
        expectedBrandRevision: 1,
        fields: updatedFields,
      });
      assert.deepEqual(stale, { error: "VERSION_CONFLICT" });

      // Brand owner_id remains userA.
      const [brandOwnerRow] = await queryWithParameters(db, "SELECT owner_id AS \"ownerId\" FROM brand WHERE id = ?", [brandA]);
      assert.equal(brandOwnerRow.ownerId, userA);

      // 5. Admin manages brand members across groups and writes audit trail.
      const grantRes = await manageAdminBrandMember(db, adminId, brandA, {
        action: "grantMember",
        userId: userC,
        role: "member",
      }, () => new Date("2026-12-01T10:06:00.000Z"));
      assert.ok("ok" in grantRes && grantRes.ok);
      assert.equal(grantRes.audit?.action, "brand.member.grant");
      assert.equal(grantRes.audit?.targetUserId, userC);
      assert.equal(grantRes.audit?.crossGroup, true);

      // Owner userA retained implicit->explicit owner grant!
      const ownerScope = await authorizeBrandActor(db, userA, brandA, "write");
      assert.equal(ownerScope?.role, "owner");

      const promoteRes = await manageAdminBrandMember(db, adminId, brandA, {
        action: "promoteMember",
        grantId: grantRes.grantId,
      }, () => new Date("2026-12-01T10:07:00.000Z"));
      assert.ok("ok" in promoteRes && promoteRes.ok);
      assert.equal(promoteRes.audit?.action, "brand.member.promote");

      const [transferRow] = await queryWithParameters(
        db,
        `SELECT actor_id AS "actorId", to_user_id AS "toUserId" FROM brand_owner_transfer WHERE brand_id = ?`,
        [brandA],
      );
      assert.equal(transferRow.actorId, adminId);
      assert.equal(transferRow.toUserId, userC);

      const revokeRes = await manageAdminBrandMember(db, adminId, brandA, {
        action: "revokeMember",
        grantId: grantRes.grantId,
      }, () => new Date("2026-12-01T10:08:00.000Z"));
      assert.ok("ok" in revokeRes && revokeRes.ok);
      assert.equal(revokeRes.audit?.action, "brand.member.revoke");

      // Readback full detail shows 4 audit entries with actual operator adminId.
      const detail = await loadAdminBrandDetail(db, adminId, brandA);
      assert.equal(detail.status, "allowed");
      assert.equal(detail.detail.brand.fields.name, "Alpha 智搜品牌（管理员修订）");
      assert.equal(detail.detail.audits.length, 4);
      assert.ok(detail.detail.audits.every((entry) => entry.actorId === adminId && entry.crossGroup === true));

      // Verify query plan uses audit index.
      const dao = new AdminDao(db);
      assert.equal((await dao.listAuditsForBrand(brandA, 10)).length, 4);
      if (kind === "sqlite") {
        const plan = await queryWithParameters(
          db,
          `EXPLAIN QUERY PLAN SELECT id FROM admin_brand_audit WHERE target_brand_id = ? ORDER BY occurred_at DESC, id DESC LIMIT 10`,
          [brandA],
        );
        assert.match(JSON.stringify(plan), /admin_brand_audit_brand_time_idx/);
      }
    } finally {
      await fixture.cleanup();
      await ddl.cleanup();
    }
  });
}

test("sqlite: upgrade from migration 0103 creates admin_brand_audit cleanly", async () => {
  const fixture = await testDatabase("sqlite", { migrateNow: false });
  try {
    await migrateThrough(fixture.connection, "0103_sleepy_purple_man");
    await migrateThrough(fixture.connection, "0104_mushy_ma_gnuci");
    await migrateSqlite(fixture.connection);
    const ddl = await testDatabase("sqlite", { ddl: true });
    try {
      assert.deepEqual(await structure(fixture.connection), await structure(ddl.connection));
    } finally {
      await ddl.cleanup();
    }
  } finally {
    await fixture.cleanup();
  }
});
