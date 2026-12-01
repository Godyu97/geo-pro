import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  expireImageAsset,
  listImageAssetContentVersions,
  listImageAssets,
  readImageAsset,
  registerImageAsset,
  registerImageAssetUse,
  revokeImageAsset,
} from "../../src/features/asset-reuse/image-asset-commands.ts";
import {
  cloneContentTemplate,
  exportContentTemplate,
  listContentTemplates,
  updateContentTemplate,
} from "../../src/features/asset-reuse/template-commands.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-11-30T10:00:00.000Z";
const brandFields = {
  name: "授权资产测试品牌",
  description: "Synthetic brand for asset reuse authorization",
  website: "https://asset-auth.example.invalid",
  aliases: ["资产测试"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

async function addUser(db, id, label) {
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
}

async function addBrandWithGroup(db, ownerId, brandId, groupId) {
  const brands = new BrandDao(db);
  await brands.insertBrand(ownerId, brandId, now);
  await brands.insertVersion(brandId, 1, brandFields, now);
  await queryWithParameters(
    db,
    `INSERT INTO team_group (id, owner_user_id, kind, name, created_at) VALUES (?, ?, 'team', '合成协作组', ?)`,
    [groupId, ownerId, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO team_group_member (id, group_id, user_id, active, created_at) VALUES (?, ?, ?, 1, ?)`,
    [randomUUID(), groupId, ownerId, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO brand_group (brand_id, group_id, created_at) VALUES (?, ?, ?)`,
    [brandId, groupId, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, created_at) VALUES (?, ?, ?, 'owner', 1, ?)`,
    [randomUUID(), ownerId, brandId, now],
  );
}

async function addMember(db, groupId, brandId, userId, role) {
  await queryWithParameters(
    db,
    `INSERT INTO team_group_member (id, group_id, user_id, active, created_at) VALUES (?, ?, ?, 1, ?)`,
    [randomUUID(), groupId, userId, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, created_at) VALUES (?, ?, ?, ?, 1, ?)`,
    [randomUUID(), userId, brandId, role, now],
  );
}

async function seedContentVersionAndPackage(db, brandId, ownerId) {
  const briefId = randomUUID();
  const briefVersionId = randomUUID();
  const batchId = randomUUID();
  const unitId = randomUUID();
  const versionId = randomUUID();
  const approvalId = randomUUID();
  const packageId = randomUUID();
  await queryWithParameters(
    db,
    "INSERT INTO content_brief (id, brand_id, owner_id, status, created_at, updated_at) VALUES (?, ?, ?, 'confirmed', ?, ?)",
    [briefId, brandId, ownerId, now, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_brief_version (
      id, brief_id, brand_id, revision, audience, target_gap, applicable_boundary,
      primary_page, conversion_action, template_kind, title_candidates_json, fact_version_ids_json, created_at
    ) VALUES (?, ?, ?, 1, 'a', 'g', 'b', 'p', 'c', 'fact_faq', '["t"]', '[]', ?)`,
    [briefVersionId, briefId, brandId, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at)
     VALUES (?, ?, ?, 'completed', ?, '{}', ?, ?)`,
    [batchId, brandId, ownerId, randomUUID(), now, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'succeeded', 1, ?, ?)`,
    [unitId, batchId, briefId, brandId, now, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_version (
      id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id, template_kind, title, body_markdown,
      claims_json, status, fingerprint, created_at, updated_at, target_channel, labeling_profile_version,
      labeling_profile_status, image_asset_ids_json, fact_version_ids_json
    ) VALUES (?, ?, ?, ?, ?, ?, 'fact_faq', '合成标题', '合成正文', '{}', 'approved', 'fp', ?, ?, 'primary_page', 'v1', 'verified', '[]', '[]')`,
    [versionId, brandId, ownerId, briefId, briefVersionId, unitId, now, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_approval (
      id, brand_id, owner_id, content_version_id, content_fingerprint, fact_version_ids_json, decision, actor_id, created_at
    ) VALUES (?, ?, ?, ?, 'fp', '[]', 'approved', ?, ?)`,
    [approvalId, brandId, ownerId, versionId, ownerId, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_delivery_package (
      id, brand_id, owner_id, content_version_id, approval_id, target_channel, kind,
      content_fingerprint, fact_version_ids_json, labeling_profile_version,
      do_not_reuse, non_publishable, manifest_json, files_json, package_fingerprint, created_at
    ) VALUES (?, ?, ?, ?, ?, 'primary_page', 'formal', 'fp', '[]', 'v1', 0, 0, '{}', '{}', 'pkg-fp', ?)`,
    [packageId, brandId, ownerId, versionId, approvalId, now],
  );
  return { versionId, packageId };
}

async function seedSystemTemplate(db, name, invent = 0) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO content_template (
      id, brand_id, owner_id, is_system, source_template_id,
      fact_gate, public_license_gate, review_gate, status,
      asks_to_invent_case_study, name, created_at, updated_at
    ) VALUES (?, NULL, NULL, 1, NULL, 1, 1, 1, 'published', ?, ?, ?, ?)`,
    [id, invent, name, now, now],
  );
  return id;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: image assets and content templates honor group brand authorization`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const db = fixture.connection;
      const owner = randomUUID();
      const member = randomUUID();
      const readOnly = randomUUID();
      const outsider = randomUUID();
      const brandId = randomUUID();
      const otherBrandId = randomUUID();
      const groupId = randomUUID();
      const otherGroupId = randomUUID();

      await addUser(db, owner, "Owner");
      await addUser(db, member, "Member");
      await addUser(db, readOnly, "ReadOnly");
      await addUser(db, outsider, "Outsider");
      await addBrandWithGroup(db, owner, brandId, groupId);
      await addBrandWithGroup(db, outsider, otherBrandId, otherGroupId);
      await addMember(db, groupId, brandId, member, "member");
      await addMember(db, groupId, brandId, readOnly, "read_only");

      const { versionId, packageId } = await seedContentVersionAndPackage(db, brandId, owner);
      const { versionId: otherVersionId } = await seedContentVersionAndPackage(db, otherBrandId, outsider);
      const systemId = await seedSystemTemplate(db, "系统事实问答模板", 0);
      const inventId = await seedSystemTemplate(db, "系统案例门禁模板", 1);

      const ownerAsset = await registerImageAsset(db, owner, {
        brandId,
        fileName: "owner-baseline.png",
        version: 1,
      }, now);
      assert.equal("asset" in ownerAsset, true);

      // Member reads owner's asset, registers a new asset under brand owner, links citation, revokes & expires
      const memberList = await listImageAssets(db, member, brandId);
      assert.equal("assets" in memberList, true);
      assert.equal(memberList.canManage, true);
      assert.equal(memberList.assets.some((item) => item.asset.id === ownerAsset.asset.id), true);
      const memberContentVersions = await listImageAssetContentVersions(db, member, brandId, now);
      assert.equal("versions" in memberContentVersions, true);
      assert.deepEqual(memberContentVersions.versions.map((v) => v.id), [versionId]);
      assert.equal(JSON.stringify(memberContentVersions).includes(otherVersionId), false);

      const memberAsset = await registerImageAsset(db, member, {
        brandId,
        fileName: "member-replacement.webp",
        version: 2,
      }, now);
      assert.equal("asset" in memberAsset, true);
      const [assetRow] = await queryWithParameters(
        db,
        `SELECT owner_id AS "ownerId" FROM image_asset WHERE id = ?`,
        [memberAsset.asset.id],
      );
      assert.equal(assetRow.ownerId, owner);

      const memberUse = await registerImageAssetUse(db, member, {
        brandId,
        id: memberAsset.asset.id,
        contentVersionId: versionId,
      }, now);
      assert.equal("use" in memberUse, true);
      assert.deepEqual(
        await registerImageAssetUse(db, member, {
          brandId,
          id: memberAsset.asset.id,
          contentVersionId: otherVersionId,
        }, now),
        { error: "NOT_FOUND" },
      );

      const revoked = await revokeImageAsset(db, member, { brandId, id: memberAsset.asset.id }, now);
      assert.equal("asset" in revoked, true);
      assert.equal(revoked.asset.rightsStatus, "revoked");
      assert.equal(revoked.uses.length, 1);
      assert.equal(revoked.todos.length, 1);

      const [pkgRow] = await queryWithParameters(
        db,
        `SELECT do_not_reuse AS "doNotReuse" FROM content_delivery_package WHERE id = ?`,
        [packageId],
      );
      assert.equal(Number(pkgRow.doNotReuse), 1);

      const expired = await expireImageAsset(db, member, { brandId, id: ownerAsset.asset.id }, now);
      assert.equal("asset" in expired, true);
      assert.equal(expired.asset.rightsStatus, "expired");

      // Read-only can list and read assets, but all writes return FORBIDDEN
      const roAssetList = await listImageAssets(db, readOnly, brandId);
      assert.equal("assets" in roAssetList, true);
      assert.equal(roAssetList.canManage, false);
      assert.equal(roAssetList.assets.length, 2);
      const roRead = await readImageAsset(db, readOnly, { brandId, id: memberAsset.asset.id }, now);
      assert.equal("asset" in roRead, true);
      assert.equal(roRead.todos.length, 1);
      assert.deepEqual(await registerImageAsset(db, readOnly, { brandId, fileName: "ro.png" }, now), { error: "FORBIDDEN" });
      assert.deepEqual(await listImageAssetContentVersions(db, readOnly, brandId, now), { error: "FORBIDDEN" });
      assert.deepEqual(await registerImageAssetUse(db, readOnly, { brandId, id: ownerAsset.asset.id, contentVersionId: versionId }, now), { error: "FORBIDDEN" });
      assert.deepEqual(await revokeImageAsset(db, readOnly, { brandId, id: ownerAsset.asset.id }, now), { error: "FORBIDDEN" });
      assert.deepEqual(await expireImageAsset(db, readOnly, { brandId, id: ownerAsset.asset.id }, now), { error: "FORBIDDEN" });

      // Outsider receives NOT_FOUND with zero leakage
      const outAssetList = await listImageAssets(db, outsider, brandId);
      assert.deepEqual(outAssetList, { error: "NOT_FOUND" });
      assert.deepEqual(await listImageAssetContentVersions(db, outsider, brandId, now), { error: "NOT_FOUND" });
      assert.deepEqual(await readImageAsset(db, outsider, { brandId, id: memberAsset.asset.id }, now), { error: "NOT_FOUND" });
      assert.deepEqual(await registerImageAsset(db, outsider, { brandId, fileName: "out.png" }, now), { error: "NOT_FOUND" });
      assert.deepEqual(await registerImageAssetUse(db, outsider, { brandId, id: memberAsset.asset.id, contentVersionId: versionId }, now), { error: "NOT_FOUND" });
      assert.deepEqual(await revokeImageAsset(db, outsider, { brandId, id: memberAsset.asset.id }, now), { error: "NOT_FOUND" });
      assert.deepEqual(await expireImageAsset(db, outsider, { brandId, id: memberAsset.asset.id }, now), { error: "NOT_FOUND" });

      // Content templates: member clones, checks export gates, updates team template
      const memberTemplates = await listContentTemplates(db, member, brandId);
      assert.equal("templates" in memberTemplates, true);
      assert.equal(memberTemplates.canManage, true);
      assert.equal(memberTemplates.templates.length, 2);

      const gateBlocked = await cloneContentTemplate(db, member, {
        brandId,
        id: systemId,
        gates: { fact: false, publicLicense: true, review: true },
        name: "不应创建",
      }, now);
      assert.deepEqual(gateBlocked, { error: "GATE_REQUIRED", reason: "gate_required" });

      const cloned = await cloneContentTemplate(db, member, {
        brandId,
        id: systemId,
        gates: { fact: true, publicLicense: true, review: true },
        name: "组内成员克隆模板",
      }, now);
      assert.equal("template" in cloned, true);
      assert.equal(cloned.readOnlySource, true);
      const [cloneRow] = await queryWithParameters(
        db,
        `SELECT owner_id AS "ownerId", brand_id AS "brandId" FROM content_template WHERE id = ?`,
        [cloned.template.id],
      );
      assert.equal(cloneRow.ownerId, owner);
      assert.equal(cloneRow.brandId, brandId);

      assert.deepEqual(await exportContentTemplate(db, member, { brandId, id: inventId }, now), {
        allowed: false,
        reason: "fact_gate",
      });
      assert.deepEqual(await exportContentTemplate(db, member, { brandId, id: cloned.template.id }, now), {
        allowed: false,
        reason: "approval_gate",
      });
      assert.deepEqual(
        await updateContentTemplate(db, member, {
          brandId,
          id: systemId,
          name: "不可修改系统模板",
          status: "retired",
          gates: { fact: true, publicLicense: true, review: true },
        }, now),
        { error: "SYSTEM_READONLY" },
      );
      const updated = await updateContentTemplate(db, member, {
        brandId,
        id: cloned.template.id,
        name: "组内成员发布态模板",
        status: "published",
        gates: { fact: true, publicLicense: true, review: true },
      }, now);
      assert.equal("template" in updated, true);
      assert.equal(updated.template.name, "组内成员发布态模板");

      const ownerTemplates = await listContentTemplates(db, owner, brandId);
      assert.equal(ownerTemplates.templates.some((t) => t.id === cloned.template.id), true);

      // Read-only can list templates, but clone / export-check / update return FORBIDDEN
      const roTemplates = await listContentTemplates(db, readOnly, brandId);
      assert.equal("templates" in roTemplates, true);
      assert.equal(roTemplates.canManage, false);
      assert.equal(roTemplates.templates.some((t) => t.id === cloned.template.id), true);
      assert.deepEqual(
        await cloneContentTemplate(db, readOnly, {
          brandId,
          id: systemId,
          gates: { fact: true, publicLicense: true, review: true },
        }, now),
        { error: "FORBIDDEN" },
      );
      assert.deepEqual(await exportContentTemplate(db, readOnly, { brandId, id: systemId }, now), { error: "FORBIDDEN" });
      assert.deepEqual(
        await updateContentTemplate(db, readOnly, {
          brandId,
          id: cloned.template.id,
          name: "只读改名",
          status: "retired",
          gates: { fact: true, publicLicense: true, review: true },
        }, now),
        { error: "FORBIDDEN" },
      );

      // Outsider receives NOT_FOUND on templates
      assert.deepEqual(await listContentTemplates(db, outsider, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(
        await cloneContentTemplate(db, outsider, {
          brandId,
          id: systemId,
          gates: { fact: true, publicLicense: true, review: true },
        }, now),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(await exportContentTemplate(db, outsider, { brandId, id: cloned.template.id }, now), { error: "NOT_FOUND" });

      // Revoking member grant immediately revokes both read and write access
      await queryWithParameters(
        db,
        `UPDATE brand_member_grant SET active = 0, revoked_at = ? WHERE user_id = ? AND brand_id = ?`,
        [now, member, brandId],
      );
      assert.deepEqual(await listImageAssets(db, member, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(await listImageAssetContentVersions(db, member, brandId, now), { error: "NOT_FOUND" });
      assert.deepEqual(await registerImageAsset(db, member, { brandId, fileName: "revoked-member.png" }, now), { error: "NOT_FOUND" });
      assert.deepEqual(await listContentTemplates(db, member, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(
        await cloneContentTemplate(db, member, {
          brandId,
          id: systemId,
          gates: { fact: true, publicLicense: true, review: true },
        }, now),
        { error: "NOT_FOUND" },
      );
    } finally {
      await fixture.cleanup();
    }
  });
}
