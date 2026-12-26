import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { submitManualEvidence } from "../../src/features/evidence/commands.ts";
import {
  checkPages,
  generateFromEvidence,
  readTaskDetail,
  readTaskEvidenceOptions,
  updateTask,
} from "../../src/features/optimization/commands.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-12-26T08:00:00.000Z";
const effectiveAt = "2026-12-26T09:00:00.000Z";
const clock = () => time;
const brandFields = (name) => ({
  name,
  description: "Synthetic brand for completion evidence linking",
  website: "https://brand.example.com",
  aliases: [name],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
});

async function insertUser(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

async function seedBrandWithTask(db, ownerId, name) {
  const brandId = randomUUID();
  const brands = new BrandDao(db);
  await brands.insertBrand(ownerId, brandId, time);
  await brands.insertVersion(brandId, 1, brandFields(name), time);

  const evidence = await submitManualEvidence(db, ownerId, {
    action: "submit-manual",
    brandId,
    operationId: randomUUID(),
    questionText: `${name}怎么选？`,
    answerText: `公开回答未提到${name}。`,
    region: "CN",
    language: "zh-CN",
    requestedNetworkMode: "unknown",
    entityVersion: 1,
    citationSetState: "complete",
    citations: [],
    locatorRef: `fixture://opt-completion/${brandId}`,
    collectorId: ownerId,
    contested: false,
    brandName: name,
    aliases: [name],
    officialWebsite: "https://brand.example.com",
    mentioned: "false",
    recommended: "false",
    officialSiteCited: "false",
  }, clock);
  assert.equal(evidence.error, undefined);

  const generated = await generateFromEvidence(db, ownerId, {
    action: "generate-from-evidence",
    brandId,
    operationId: randomUUID(),
    observationId: evidence.observation.id,
    businessImportance: 2,
  }, clock);
  assert.equal(generated.error, undefined);
  assert.ok(generated.tasks.length >= 1);
  return { brandId, taskId: generated.tasks[0].taskId };
}

async function seedPublication(db, {
  ownerId,
  brandId,
  title,
  pageUrl,
  status,
  evidenceGrade,
  pubEffectiveAt,
}) {
  const [briefId, briefVersionId, batchId, unitId, versionId, approvalId, pubId] = Array.from(
    { length: 7 },
    () => randomUUID(),
  );
  const factsJson = "[]";
  await queryWithParameters(
    db,
    `INSERT INTO content_brief (id, brand_id, owner_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'confirmed', ?, ?)`,
    [briefId, brandId, ownerId, time, time],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_brief_version (id, brief_id, brand_id, revision, audience, target_gap,
       applicable_boundary, primary_page, conversion_action, template_kind, title_candidates_json,
       fact_version_ids_json, created_at)
     VALUES (?, ?, ?, 1, 'buyer', 'gap', 'boundary', ?, 'contact', 'fact_faq', '["t"]', ?, ?)`,
    [briefVersionId, briefId, brandId, pageUrl, factsJson, time],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at)
     VALUES (?, ?, ?, 'completed', ?, '{}', ?, ?)`,
    [batchId, brandId, ownerId, randomUUID(), time, time],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'succeeded', 1, ?, ?)`,
    [unitId, batchId, briefId, brandId, time, time],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_version (id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id,
       template_kind, title, body_markdown, claims_json, status, fingerprint, created_at, updated_at,
       target_channel, labeling_profile_version, labeling_profile_status, image_asset_ids_json, fact_version_ids_json)
     VALUES (?, ?, ?, ?, ?, ?, 'fact_faq', ?, 'body', '[]', 'approved', ?, ?, ?, 'primary_page', 'verified', 'verified', '[]', ?)`,
    [versionId, brandId, ownerId, briefId, briefVersionId, unitId, title, `fp-${versionId}`, time, time, factsJson],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_approval (id, brand_id, owner_id, content_version_id, content_fingerprint,
       fact_version_ids_json, decision, actor_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)`,
    [approvalId, brandId, ownerId, versionId, `fp-${versionId}`, factsJson, ownerId, time],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_publication (id, brand_id, owner_id, content_version_id, approval_id,
       content_fingerprint, target_account, page_url, publisher_id, claimed_published_at, channel_declaration,
       status, effective_at, evidence_grade, superseded_by, operation_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'site', ?, ?, ?, 'primary_page', ?, ?, ?, NULL, ?, ?, ?)`,
    [
      pubId, brandId, ownerId, versionId, approvalId, `fp-${versionId}`, pageUrl, ownerId,
      time, status, pubEffectiveAt, evidenceGrade, randomUUID(), time, time,
    ],
  );
  return pubId;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: optimization task links verified publication and page check with strict isolation`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;

    const [ownerA, ownerB, readOnlyUser, adminUser, outsiderUser] = await Promise.all([
      insertUser(db, "Owner A"),
      insertUser(db, "Owner B"),
      insertUser(db, "Read Only"),
      insertUser(db, "Cross-group Admin"),
      insertUser(db, "Outsider"),
    ]);

    const { brandId: brandA, taskId: taskA } = await seedBrandWithTask(db, ownerA, "品牌甲");
    const { brandId: brandB } = await seedBrandWithTask(db, ownerB, "品牌乙");

    // Grant owner + read_only member on brand A and platform admin role for adminUser.
    await queryWithParameters(
      db,
      `INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at)
       VALUES (?, ?, ?, 'owner', 1, NULL, ?)`,
      [randomUUID(), ownerA, brandA, time],
    );
    await queryWithParameters(
      db,
      `INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at)
       VALUES (?, ?, ?, 'read_only', 1, NULL, ?)`,
      [randomUUID(), readOnlyUser, brandA, time],
    );
    await queryWithParameters(
      db,
      `INSERT INTO platform_account_role (user_id, role, updated_at)
       VALUES (?, 'admin', ?)`,
      [adminUser, time],
    );

    const verifiedPublicPub = await seedPublication(db, {
      ownerId: ownerA,
      brandId: brandA,
      title: "品牌甲官方选型指南",
      pageUrl: "https://brand.example.com/guide-public",
      status: "verified_public",
      evidenceGrade: "public",
      pubEffectiveAt: effectiveAt,
    });
    const verifiedManualPub = await seedPublication(db, {
      ownerId: ownerA,
      brandId: brandA,
      title: "品牌甲受限页人工核验稿",
      pageUrl: "https://brand.example.com/guide-manual",
      status: "verified_manual",
      evidenceGrade: "manual",
      pubEffectiveAt: effectiveAt,
    });
    const unverifiedPub = await seedPublication(db, {
      ownerId: ownerA,
      brandId: brandA,
      title: "未核验草稿发布",
      pageUrl: "https://brand.example.com/guide-submitted",
      status: "submitted",
      evidenceGrade: null,
      pubEffectiveAt: null,
    });
    const crossBrandPub = await seedPublication(db, {
      ownerId: ownerB,
      brandId: brandB,
      title: "品牌乙发布",
      pageUrl: "https://other.example.com/guide",
      status: "verified_public",
      evidenceGrade: "public",
      pubEffectiveAt: effectiveAt,
    });

    const checkA = await checkPages(db, ownerA, {
      action: "check-pages",
      brandId: brandA,
      operationId: randomUUID(),
      taskId: taskA,
      urls: ["https://brand.example.com/product"],
      fixtures: [{
        url: "https://brand.example.com/product",
        status: "ok",
        title: "产品页",
        body: "公开产品说明",
        accessCondition: "isolated-fixture",
      }],
    }, clock);
    assert.equal(checkA.error, undefined);
    const pageCheckIdA = checkA.checks[0].id;

    const checkB = await checkPages(db, ownerB, {
      action: "check-pages",
      brandId: brandB,
      operationId: randomUUID(),
      urls: ["https://other.example.com/product"],
      fixtures: [{
        url: "https://other.example.com/product",
        status: "ok",
        title: "他牌页",
        body: "他牌说明",
        accessCondition: "isolated-fixture",
      }],
    }, clock);
    assert.equal(checkB.error, undefined);
    const pageCheckIdB = checkB.checks[0].id;

    // Dropdown options include only verified publications for brand A.
    const options = await readTaskEvidenceOptions(db, ownerA, brandA);
    assert.deepEqual(
      new Set(options.verifiedPublications.map((item) => item.id)),
      new Set([verifiedPublicPub, verifiedManualPub]),
    );
    assert.ok(options.verifiedPublications.every((item) => item.contentTitle.length > 0));
    assert.ok(options.brandPageChecks.some((item) => item.id === pageCheckIdA));

    // Advance to implemented with verified_public publication -> succeeds without completionNote.
    const linkedPublic = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      status: "implemented",
      publicationId: verifiedPublicPub,
    }, clock);
    assert.equal(linkedPublic.error, undefined);
    assert.equal(linkedPublic.task.publicationId, verifiedPublicPub);
    assert.equal(linkedPublic.task.status, "implemented");

    const detailPublic = await readTaskDetail(db, ownerA, taskA);
    assert.equal(detailPublic.error, undefined);
    assert.equal(detailPublic.linkedPublication?.id, verifiedPublicPub);
    assert.equal(detailPublic.linkedPublication?.contentTitle, "品牌甲官方选型指南");
    assert.equal(detailPublic.linkedPublication?.pageUrl, "https://brand.example.com/guide-public");
    assert.equal(detailPublic.linkedPublication?.evidenceGrade, "public");
    assert.equal(detailPublic.linkedPublication?.effectiveAt, effectiveAt);

    // Switch to verified_manual publication and link page check record.
    const linkedManual = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      status: "retest_pending",
      publicationId: verifiedManualPub,
      pageCheckId: pageCheckIdA,
    }, clock);
    assert.equal(linkedManual.error, undefined);
    const detailManual = await readTaskDetail(db, ownerA, taskA);
    assert.equal(detailManual.linkedPublication?.id, verifiedManualPub);
    assert.equal(detailManual.linkedPublication?.evidenceGrade, "manual");
    assert.equal(detailManual.linkedPageCheck?.id, pageCheckIdA);

    // Cross-brand publicationId -> NOT_FOUND and unchanged.
    const crossPubAttempt = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      publicationId: crossBrandPub,
    }, clock);
    assert.equal(crossPubAttempt.error, "NOT_FOUND");
    assert.equal((await readTaskDetail(db, ownerA, taskA)).task.publicationId, verifiedManualPub);

    // Non-existent publicationId -> NOT_FOUND and unchanged.
    const missingPubAttempt = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      publicationId: randomUUID(),
    }, clock);
    assert.equal(missingPubAttempt.error, "NOT_FOUND");
    assert.equal((await readTaskDetail(db, ownerA, taskA)).task.publicationId, verifiedManualPub);

    // Unverified same-brand publicationId -> INVALID_INPUT and unchanged.
    const unverifiedAttempt = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      publicationId: unverifiedPub,
    }, clock);
    assert.equal(unverifiedAttempt.error, "INVALID_INPUT");
    assert.equal((await readTaskDetail(db, ownerA, taskA)).task.publicationId, verifiedManualPub);

    // Cross-brand / missing pageCheckId -> NOT_FOUND and unchanged.
    const crossCheckAttempt = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      pageCheckId: pageCheckIdB,
    }, clock);
    assert.equal(crossCheckAttempt.error, "NOT_FOUND");
    assert.equal((await readTaskDetail(db, ownerA, taskA)).task.pageCheckId, pageCheckIdA);

    const missingCheckAttempt = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      pageCheckId: randomUUID(),
    }, clock);
    assert.equal(missingCheckAttempt.error, "NOT_FOUND");
    assert.equal((await readTaskDetail(db, ownerA, taskA)).task.pageCheckId, pageCheckIdA);

    // Clearing all evidence while remaining in retest_pending -> INVALID_INPUT.
    const clearAllAttempt = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      publicationId: null,
      pageCheckId: null,
    }, clock);
    assert.equal(clearAllAttempt.error, "INVALID_INPUT");

    // Clearing publicationId while adding completionNote -> diagnostic-only state succeeds.
    const diagnosticOnly = await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      status: "implemented",
      completionNote: "已人工改稿，暂未完成公开核验。",
      publicationId: null,
      pageCheckId: null,
    }, clock);
    assert.equal(diagnosticOnly.error, undefined);
    const diagDetail = await readTaskDetail(db, ownerA, taskA);
    assert.equal(diagDetail.linkedPublication, null);
    assert.equal(diagDetail.linkedPageCheck, null);
    assert.equal(diagDetail.task.completionNote, "已人工改稿，暂未完成公开核验。");

    // Re-link verified publication so role checks read linked evidence.
    await updateTask(db, ownerA, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      publicationId: verifiedPublicPub,
      pageCheckId: pageCheckIdA,
    }, clock);

    // read_only can read linked evidence, cannot update (FORBIDDEN).
    const roRead = await readTaskDetail(db, readOnlyUser, taskA);
    assert.equal(roRead.error, undefined);
    assert.equal(roRead.linkedPublication?.id, verifiedPublicPub);
    assert.equal(roRead.linkedPageCheck?.id, pageCheckIdA);
    const roWrite = await updateTask(db, readOnlyUser, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      publicationId: null,
    }, clock);
    assert.equal(roWrite.error, "FORBIDDEN");

    // Cross-group admin can read linked evidence, cannot update (NOT_FOUND).
    const adminRead = await readTaskDetail(db, adminUser, taskA);
    assert.equal(adminRead.error, undefined);
    assert.equal(adminRead.linkedPublication?.id, verifiedPublicPub);
    assert.equal(adminRead.linkedPageCheck?.id, pageCheckIdA);
    const adminWrite = await updateTask(db, adminUser, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      publicationId: null,
    }, clock);
    assert.equal(adminWrite.error, "NOT_FOUND");

    // Outsider gets NOT_FOUND on both read and write.
    assert.equal((await readTaskDetail(db, outsiderUser, taskA)).error, "NOT_FOUND");
    assert.equal((await updateTask(db, outsiderUser, {
      action: "update-task",
      brandId: brandA,
      taskId: taskA,
      operationId: randomUUID(),
      completionNote: "nope",
    }, clock)).error, "NOT_FOUND");
  });
}
