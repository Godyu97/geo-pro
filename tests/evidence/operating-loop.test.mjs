import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  evaluateOperatingLoop,
  rollingLoopWindow,
} from "../../src/features/evidence/operating-loop.ts";
import { readBrandOperatingLoop } from "../../src/features/evidence/operating-loop-service.ts";
import { functionalMockMarker } from "../../src/features/functional-mock/mode.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const NOW = "2026-12-26T02:00:00.000Z"; // 2026-12-26 10:00 Asia/Shanghai
const IN_WINDOW = "2026-12-20T04:00:00.000Z";
const LATER_IN_WINDOW = "2026-12-22T04:00:00.000Z";
const BEFORE_WINDOW = "2026-11-20T04:00:00.000Z";
const RAW_ANSWER_SECRET = "UNIQUE_RAW_ANSWER_DO_NOT_LEAK_336";
const RAW_CONTENT_SECRET = "UNIQUE_CONTENT_MARKDOWN_DO_NOT_LEAK_336";

const brandFields = {
  name: "闭环验收品牌",
  description: "Brand for rolling 28-day operating loop verification.",
  website: "https://loop-brand.example.com",
  aliases: ["闭环"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

function fp(seed = randomUUID()) {
  return createHash("sha256").update(seed).digest("hex");
}

function emptyRaw() {
  return {
    promptSet: null,
    runsIn28d: [],
    observationsIn28d: [],
    contentVersions: [],
    evidenceLinkedTasks: [],
    publications: [],
    snapshotsIn28d: [],
    counts: {
      reconciliationSlotCount: 0,
      dueD7TodoCount: 0,
      expiredFactCount: 0,
      openMaintenanceTaskCount: 0,
      openQualityAlertCount: 0,
    },
  };
}

function promptContent(naturalCount = 3) {
  const clusterId = randomUUID();
  return JSON.stringify({
    clusters: [{
      id: clusterId,
      audience: "企业采购负责人",
      intent: "品牌选型",
      primaryPage: "https://loop-brand.example.com/guide",
      conversionAction: "预约演示",
    }],
    questions: Array.from({ length: naturalCount }, (_, i) => ({
      id: randomUUID(),
      clusterId,
      text: `购买问题 ${i + 1} 应该怎么选择？`,
      source: "manual",
      sourceNote: "",
      type: "discovery",
      stage: "consider",
      region: "CN",
      language: "zh-CN",
      status: "confirmed",
      acceptSimilar: false,
      primary: true,
    })),
  });
}

async function createUser(db, platformRole = "user") {
  const id = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)`,
    [id, `User ${id.slice(0, 6)}`, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  if (platformRole === "admin") {
    await queryWithParameters(
      db,
      `INSERT INTO platform_account_role (user_id, role, updated_at) VALUES (?, 'admin', ?)`,
      [id, IN_WINDOW],
    );
  }
  return id;
}

async function createBrand(db, ownerId, name = "闭环验收品牌") {
  const id = randomUUID();
  const dao = new BrandDao(db);
  await dao.insertBrand(ownerId, id, BEFORE_WINDOW);
  await dao.insertVersion(id, 1, { ...brandFields, name }, BEFORE_WINDOW);
  return id;
}

async function seedPromptSet(db, brandId, naturalCount = 3, createdAt = IN_WINDOW) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
     VALUES (?, ?, ?, 1, 1, 'CN', 'zh-CN', ?, ?)`,
    [brandId, id, randomUUID(), promptContent(naturalCount), createdAt],
  );
  return id;
}

async function seedProtocol(db, ownerId, brandId, timezone = "Asia/Shanghai") {
  const id = randomUUID();
  const protocolId = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO sampling_protocol (
       id, protocol_id, brand_id, owner_id, version, new_session_required, search_policy,
       search_required, target_region, timezone, status, fingerprint, operation_id, created_at
     ) VALUES (?, ?, ?, ?, 1, 0, 'off', 0, 'CN', ?, 'frozen', ?, ?, ?)`,
    [id, protocolId, brandId, ownerId, timezone, fp(id), randomUUID(), IN_WINDOW],
  );
  return { id, protocolId };
}

async function seedRunAndSlot(db, ownerId, brandId, promptSetId, options = {}) {
  const runId = randomUUID();
  const slotId = randomUUID();
  const createdAt = options.createdAt ?? IN_WINDOW;
  const slotStatus = options.slotStatus ?? "succeeded";
  const costState = options.costState ?? "known";
  const attemptId = slotStatus === "succeeded" ? randomUUID() : null;
  await queryWithParameters(
    db,
    `INSERT INTO monitoring_run (
       id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
       repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
       search_policy, requested_network_mode, currency, upper_minor, estimate_high_minor,
       customer_payable_minor, status, sampling_complete, created_at
     ) VALUES (?, ?, ?, ?, ?, 'model_api', ?, 1, 1, 1, 1, 1, 1, 'CN', 'zh-CN',
       'off', 'off', 'CNY', 10, 10, 0, ?, 1, ?)`,
    [runId, brandId, ownerId, randomUUID(), fp(runId), promptSetId, options.runStatus ?? "succeeded", createdAt],
  );
  await queryWithParameters(
    db,
    `INSERT INTO monitoring_slot (
       id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
       repeat_index, reservation_id, status, created_at, adopted_attempt_id, late
     ) VALUES (?, ?, ?, ?, 1, 'chan-loop', 1, 1, NULL, ?, ?, ?, 0)`,
    [slotId, runId, brandId, randomUUID(), slotStatus, createdAt, attemptId],
  );
  if (options.withAttempt ?? (attemptId !== null || costState !== "known")) {
    const rowAttemptId = attemptId ?? randomUUID();
    await queryWithParameters(
      db,
      `INSERT INTO monitoring_attempt (
         id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition,
         raw_text, currency, upper_minor, actual_minor, cost_state, late, created_at
       ) VALUES (?, ?, ?, ?, 'sampling', 1, 'official_api', 0, ?, ?, 'CNY', 10, ?, ?, 0, ?)`,
      [
        rowAttemptId,
        slotId,
        runId,
        brandId,
        attemptId ? "adopted" : "unknown",
        RAW_ANSWER_SECRET,
        costState === "known" ? 1 : null,
        costState,
        createdAt,
      ],
    );
  }
  return { runId, slotId, attemptId };
}

async function seedObservation(db, ownerId, brandId, options = {}) {
  const id = randomUUID();
  const capturedAt = options.capturedAt ?? IN_WINDOW;
  const answerText = options.answerText ?? RAW_ANSWER_SECRET;
  await queryWithParameters(
    db,
    `INSERT INTO answer_observation (
       id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
       fingerprint, captured_at, region, language, requested_network_mode, entity_version,
       citation_set_state, evidence_state, created_at, target_region, observed_region, new_session,
       product_mode, network_trigger
     ) VALUES (?, ?, ?, ?, ?, ?, ?, '购买问题测试', ?, ?, ?, 'CN', 'zh-CN', 'off', 1,
       'complete', 'complete', ?, 'CN', 'unknown', 'true', 'true', 'not_triggered')`,
    [
      id,
      brandId,
      ownerId,
      options.slotId ?? null,
      options.attemptId ?? null,
      options.sourceMode ?? "consumer_ui",
      options.captureMethod ?? "manual",
      answerText,
      fp(id),
      capturedAt,
      capturedAt,
    ],
  );
  return id;
}

async function seedTaskAndContent(db, ownerId, brandId, options = {}) {
  const findingId = randomUUID();
  const taskId = randomUUID();
  const briefId = randomUUID();
  const briefVersionId = randomUUID();
  const batchId = randomUUID();
  const unitId = randomUUID();
  const versionId = randomUUID();
  const at = options.at ?? IN_WINDOW;
  const cluster = options.cluster ?? "buying";

  await queryWithParameters(
    db,
    `INSERT INTO optimization_finding (
       id, brand_id, owner_id, gap_type, question_cluster, target_page, observation_id,
       evidence_summary, problem_statement, hypothesis, assumption_level, steps_json,
       completion_criteria, retest_method, business_importance, estimated_effort,
       verified_evidence, privacy_risk, created_at
     ) VALUES (?, ?, ?, 'key_content_missing', ?, 'https://loop-brand.example.com/guide', ?,
       'summary', 'problem', 'hypothesis', 'verified', '[]', 'criteria', 'retest', 2, 2, 1, 0, ?)`,
    [findingId, brandId, ownerId, cluster, options.observationId ?? null, at],
  );
  await queryWithParameters(
    db,
    `INSERT INTO optimization_task (
       id, brand_id, owner_id, primary_finding_id, gap_type, question_cluster, target_page,
       title, status, priority_bucket, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'key_content_missing', ?, 'https://loop-brand.example.com/guide',
       '补全产品选型说明', ?, 'urgent', ?, ?)`,
    [taskId, brandId, ownerId, findingId, cluster, options.taskStatus ?? "doing", at, at],
  );
  if (options.taskOnly) return { findingId, taskId, versionId: null, approvalId: null };

  await queryWithParameters(
    db,
    `INSERT INTO content_brief (id, brand_id, owner_id, optimization_task_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`,
    [briefId, brandId, ownerId, options.linkTask === false ? null : taskId, at, at],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_brief_version (
       id, brief_id, brand_id, revision, audience, target_gap, applicable_boundary, primary_page,
       conversion_action, template_kind, title_candidates_json, fact_version_ids_json, confirmed_at, created_at
     ) VALUES (?, ?, ?, 1, 'buyer', 'gap', 'boundary', 'https://loop-brand.example.com/guide',
       'contact', 'fact_faq', '["Title"]', '[]', ?, ?)`,
    [briefVersionId, briefId, brandId, at, at],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at)
     VALUES (?, ?, ?, 'completed', ?, '{}', ?, ?)`,
    [batchId, brandId, ownerId, randomUUID(), at, at],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, content_version_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'succeeded', 1, ?, ?, ?)`,
    [unitId, batchId, briefId, brandId, versionId, at, at],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_version (
       id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id, template_kind, title,
       body_markdown, claims_json, status, fingerprint, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'fact_faq', '选型指南', ?, '[]', 'approved', ?, ?, ?)`,
    [versionId, brandId, ownerId, briefId, briefVersionId, unitId, RAW_CONTENT_SECRET, fp(versionId), at, at],
  );
  const approvalId = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO content_approval (
       id, brand_id, owner_id, content_version_id, content_fingerprint, fact_version_ids_json,
       decision, actor_id, created_at
     ) VALUES (?, ?, ?, ?, ?, '[]', 'approved', ?, ?)`,
    [approvalId, brandId, ownerId, versionId, fp(versionId), ownerId, at],
  );
  return { findingId, taskId, briefId, versionId, approvalId };
}

async function seedPublication(db, ownerId, brandId, versionId, approvalId, options = {}) {
  const id = randomUUID();
  const status = options.status ?? "submitted";
  const grade = status === "verified_public" ? "public" : status === "verified_manual" ? "manual" : null;
  const effectiveAt = grade ? (options.effectiveAt ?? IN_WINDOW) : null;
  const at = options.updatedAt ?? effectiveAt ?? IN_WINDOW;
  await queryWithParameters(
    db,
    `INSERT INTO content_publication (
       id, brand_id, owner_id, content_version_id, approval_id, content_fingerprint, target_account,
       page_url, publisher_id, claimed_published_at, channel_declaration, status, effective_at,
       evidence_grade, operation_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'official', 'https://loop-brand.example.com/guide', ?, ?, 'self', ?, ?, ?, ?, ?, ?)`,
    [id, brandId, ownerId, versionId, approvalId, fp(versionId), ownerId, at, status, effectiveAt, grade, randomUUID(), at, at],
  );
  return id;
}

async function seedSnapshot(db, ownerId, brandId, options = {}) {
  const retestId = randomUUID();
  const snapshotId = randomUUID();
  const at = options.createdAt ?? LATER_IN_WINDOW;
  const intent = options.intent ?? "diagnostic";
  const grade = options.grade ?? "incomparable";
  const loopCompleted = options.loopCompleted ?? 0;
  await queryWithParameters(
    db,
    `INSERT INTO report_retest (
       id, brand_id, owner_id, kind, status, intent, track, timezone, entity_version,
       publication_id, effective_at, operation_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'completed', ?, 'model_api', 'Asia/Shanghai', 1, ?, ?, ?, ?, ?)`,
    [
      retestId,
      brandId,
      ownerId,
      intent === "diagnostic" ? "diagnostic" : "exploratory",
      intent,
      options.publicationId ?? null,
      options.effectiveAt ?? null,
      randomUUID(),
      at,
      at,
    ],
  );
  await queryWithParameters(
    db,
    `INSERT INTO report_snapshot (
       id, brand_id, owner_id, retest_id, status, grade, intent, loop_completed, entity_version,
       timezone, locale, source_missing, json_bytes, html_bytes, json_sha256, html_sha256,
       operation_id, created_at
     ) VALUES (?, ?, ?, ?, 'created', ?, ?, ?, 1, 'Asia/Shanghai', 'zh-CN', 0, '{}', '<html></html>', ?, ?, ?, ?)`,
    [snapshotId, brandId, ownerId, retestId, grade, intent, loopCompleted, fp("json"), fp("html"), randomUUID(), at],
  );
  return { retestId, snapshotId };
}

test("rollingLoopWindow respects brand timezone boundaries", () => {
  const shanghai = rollingLoopWindow("2026-12-26T02:00:00.000Z", "Asia/Shanghai");
  assert.equal(shanghai.timezone, "Asia/Shanghai");
  assert.equal(shanghai.endDay, "2026-12-26");
  assert.equal(shanghai.startDay, "2026-11-29");
  // 2026-11-29 00:00:00+08:00 === 2026-11-28T16:00:00.000Z
  assert.equal(shanghai.startAt, "2026-11-28T16:00:00.000Z");

  const la = rollingLoopWindow("2026-12-26T02:00:00.000Z", "America/Los_Angeles");
  assert.equal(la.timezone, "America/Los_Angeles");
  assert.equal(la.endDay, "2026-12-25");

  const fallback = rollingLoopWindow("2026-12-26T02:00:00.000Z", "Invalid/Zone");
  assert.equal(fallback.timezone, "Asia/Shanghai");

  const included = evaluateOperatingLoop({
    ...emptyRaw(),
    promptSet: { id: randomUUID(), version: 1, naturalCount: 3, confirmedCount: 3 },
    observationsIn28d: [{
      id: randomUUID(),
      sourceMode: "consumer_ui",
      capturedAt: "2026-11-28T16:00:00.000Z",
      evidenceState: "complete",
      citationSetState: "complete",
      requestedNetworkMode: "off",
      newSession: "true",
      networkTrigger: "not_triggered",
      consumerSearchEvidence: null,
      naturalQuestion: 1,
      channelVersion: null,
      runSearchPolicy: null,
      protocolSearchPolicy: null,
      protocolSearchRequired: null,
      protocolNewSessionRequired: null,
      officialReceipt: null,
      channelNativeSearch: null,
      channelModelVersion: null,
    }],
  }, { brandId: randomUUID(), timezone: "Asia/Shanghai", nowIso: "2026-12-26T02:00:00.000Z", canWrite: true });
  assert.equal(included.stages[1].status, "completed");

  const excluded = evaluateOperatingLoop({
    ...emptyRaw(),
    promptSet: { id: randomUUID(), version: 1, naturalCount: 3, confirmedCount: 3 },
    observationsIn28d: [{
      id: randomUUID(),
      sourceMode: "consumer_ui",
      capturedAt: "2026-11-28T15:59:59.000Z",
      evidenceState: "complete",
      citationSetState: "complete",
      requestedNetworkMode: "off",
      newSession: "true",
      networkTrigger: "not_triggered",
      consumerSearchEvidence: null,
      naturalQuestion: 1,
      channelVersion: null,
      runSearchPolicy: null,
      protocolSearchPolicy: null,
      protocolSearchRequired: null,
      protocolNewSessionRequired: null,
      officialReceipt: null,
      channelNativeSearch: null,
      channelModelVersion: null,
    }],
  }, { brandId: randomUUID(), timezone: "Asia/Shanghai", nowIso: "2026-12-26T02:00:00.000Z", canWrite: true });
  assert.equal(excluded.stages[1].status, "missing");
});

test("evaluateOperatingLoop rejects manual task closure, diagnostic reruns, and incomparable snapshots", () => {
  const brandId = randomUUID();
  const base = emptyRaw();
  base.promptSet = { id: randomUUID(), version: 1, naturalCount: 3, confirmedCount: 3 };
  base.runsIn28d = [{ id: randomUUID(), status: "succeeded", track: "model_api", createdAt: IN_WINDOW }];
  base.observationsIn28d = [{
    id: randomUUID(),
    sourceMode: "consumer_ui",
    capturedAt: IN_WINDOW,
    evidenceState: "complete",
    citationSetState: "complete",
    requestedNetworkMode: "off",
    newSession: "true",
    networkTrigger: "not_triggered",
    consumerSearchEvidence: null,
    naturalQuestion: 1,
    channelVersion: null,
    runSearchPolicy: null,
    protocolSearchPolicy: null,
    protocolSearchRequired: null,
    protocolNewSessionRequired: null,
    officialReceipt: null,
    channelNativeSearch: null,
    channelModelVersion: null,
  }];
  // Task manually marked closed with no approved content version.
  base.evidenceLinkedTasks = [{ id: randomUUID(), status: "closed", updatedAt: IN_WINDOW }];

  const taskOnly = evaluateOperatingLoop(base, { brandId, timezone: "Asia/Shanghai", nowIso: NOW, canWrite: true });
  assert.equal(taskOnly.completed, false);
  assert.equal(taskOnly.stages[2].status, "in_progress");
  assert.equal(taskOnly.stages[2].detailCode, "task_only_in_progress");
  assert.equal("geoScore" in taskOnly, false);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: activity cannot combine different improvements or borrow another verification grade`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await createUser(db);
    const brand = await createBrand(db, owner);
    await seedPromptSet(db, brand);
    const start = rollingLoopWindow(NOW, "Asia/Shanghai").startAt;
    const outside = new Date(Date.parse(start) - 1).toISOString();
    const read = async () => {
      const result = await readBrandOperatingLoop(db, owner, brand, () => NOW);
      assert.equal(result.status, "ok");
      return result.progress;
    };
    const publish = async (at, cluster, observationId, linkTask = true) => {
      const content = await seedTaskAndContent(db, owner, brand, { at, cluster, observationId, linkTask });
      const publicationId = await seedPublication(db, owner, brand, content.versionId, content.approvalId, {
        effectiveAt: at, status: cluster === "current" ? "verified_manual" : "verified_public",
      });
      return { ...content, publicationId, effectiveAt: at };
    };
    const report = (pub, options = {}) => seedSnapshot(db, owner, brand, {
      intent: "business_loop", grade: "exploratory", loopCompleted: 1,
      publicationId: pub.publicationId, effectiveAt: pub.effectiveAt, ...options,
    });

    const oldAnswer = await seedObservation(db, owner, brand, { capturedAt: outside });
    const old = await publish(outside, "old", oldAnswer);
    await report(old);
    const answer = await seedObservation(db, owner, brand, { capturedAt: start });
    const current = await publish(start, "current", answer);
    const mixed = await read();
    assert.equal(mixed.completedStages, 5);
    assert.equal(mixed.completed, false);
    assert.equal(mixed.trace, "missingSnapshot");
    assert.ok(mixed.stages[4].href.endsWith(`publicationId=${current.publicationId}`));
    await report(current, { grade: "incomparable", loopCompleted: 0 });
    await report(current, { effectiveAt: outside });
    const stale = await report(current);
    await queryWithParameters(db, "UPDATE report_snapshot SET status = 'superseded' WHERE id = ?", [stale.snapshotId]);
    assert.equal((await read()).completed, false);

    const otherAnswer = await seedObservation(db, owner, brand);
    const other = await publish(IN_WINDOW, "other", otherAnswer);
    const snapshot = await report(current);
    const matched = await read();
    assert.equal(matched.completed, true);
    assert.equal(matched.verificationGrade, "manual");
    assert.equal(matched.stages[3].verificationGrade, "manual");
    assert.equal(matched.stages[4].verificationGrade, "manual");
    for (const [index, id] of [answer, current.versionId, current.publicationId, snapshot.snapshotId].entries()) {
      assert.ok(matched.stages[index + 1].href.endsWith(id));
    }
    await queryWithParameters(db, "UPDATE answer_observation SET captured_at = ? WHERE id = ?", [outside, answer]);
    assert.equal((await read()).completed, false);

    // Even another publication of the same approved version must not suffice.
    const direct = await publish(IN_WINDOW, "direct", otherAnswer, false);
    await report(direct);
    const link = id => queryWithParameters(db, "UPDATE optimization_task SET publication_id = ? WHERE id = ?", [id, direct.taskId]);
    const sibling = await seedPublication(db, owner, brand, direct.versionId, direct.approvalId, {
      status: "verified_public", effectiveAt: IN_WINDOW,
    });
    await link(sibling);
    assert.equal((await read()).completed, false);
    await link(other.publicationId);
    assert.equal((await read()).completed, false);
    await link(direct.publicationId);
    const linked = await read();
    assert.equal(linked.completed, true);
    assert.ok(linked.stages[1].href.endsWith(otherAnswer));
    assert.ok(linked.stages[2].href.endsWith(direct.versionId));
    await queryWithParameters(db, "UPDATE optimization_finding SET observation_id = ? WHERE id = ?", [oldAnswer, direct.findingId]);
    assert.equal((await read()).completed, false);
    await queryWithParameters(db, `INSERT INTO optimization_task_evidence (task_id, finding_id, brand_id, created_at)
      VALUES (?, ?, ?, ?)`, [direct.taskId, other.findingId, brand, IN_WINDOW]);
    assert.equal((await read()).completed, true);
    await queryWithParameters(db, "UPDATE content_approval SET created_at = ? WHERE id = ?", [outside, direct.approvalId]);
    assert.equal((await read()).completed, false);
  });

  test(`${kind}: approved draft without verified publication surfaces missing step and blockers`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const ownerId = await createUser(db);
    const brandId = await createBrand(db, ownerId);

    const promptSetId = await seedPromptSet(db, brandId, 3);
    await seedProtocol(db, ownerId, brandId, "Asia/Shanghai");
    const run = await seedRunAndSlot(db, ownerId, brandId, promptSetId, { slotStatus: "succeeded", costState: "known" });
    const obsId = await seedObservation(db, ownerId, brandId, { slotId: run.slotId, attemptId: run.attemptId, sourceMode: "model_api", captureMethod: "official_api" });

    // Reconciliation cost slots: 1 reconciliation_required + 1 pending cost attempt.
    await seedRunAndSlot(db, ownerId, brandId, promptSetId, { slotStatus: "reconciliation_required", costState: "known", withAttempt: false });
    await seedRunAndSlot(db, ownerId, brandId, promptSetId, { slotStatus: "failed", costState: "pending", withAttempt: true });

    // Evidence-linked approved content with ONLY a submitted publication.
    const content = await seedTaskAndContent(db, ownerId, brandId, { observationId: obsId });
    await seedPublication(db, ownerId, brandId, content.versionId, content.approvalId, { status: "submitted" });

    // Due D+7 reminder todo.
    const snap = await seedSnapshot(db, ownerId, brandId, { intent: "diagnostic", loopCompleted: 0 });
    await queryWithParameters(
      db,
      `INSERT INTO report_todo (id, brand_id, owner_id, retest_id, kind, status, due_at, progress_json, auto_charge, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'd7_reminder', 'due', ?, '{}', 0, ?, ?)`,
      [randomUUID(), brandId, ownerId, snap.retestId, IN_WINDOW, IN_WINDOW, IN_WINDOW],
    );

    // Expired approved fact.
    await queryWithParameters(
      db,
      `INSERT INTO brand_fact_version (brand_id, id, fact_id, version, entity_version, revision, state, content, created_at, confirmed_by, confirmed_at)
       VALUES (?, ?, ?, 1, 1, 1, 'approved', ?, ?, ?, ?)`,
      [
        brandId,
        randomUUID(),
        randomUUID(),
        JSON.stringify({
          category: "price",
          title: "过期价格事实",
          claim: "测试过期事实",
          sourceType: "material",
          sourceReference: "doc",
          sourceLocator: "p1",
          sourceExcerpt: "excerpt",
          sourceDate: "2026-10-01",
          permission: "public",
          validity: "dated",
          validThrough: "2026-12-01",
          pasteId: null,
          pasteSpan: null,
        }),
        IN_WINDOW,
        ownerId,
        IN_WINDOW,
      ],
    );

    // Open quality alert.
    await queryWithParameters(
      db,
      `INSERT INTO quality_alert (id, brand_id, owner_id, kind, window_id, status, claim_brand_decline, reason, created_at, updated_at)
       VALUES (?, ?, ?, 'data_quality', '2026-12-20', 'open', 0, 'coverage_insufficient', ?, ?)`,
      [randomUUID(), brandId, ownerId, IN_WINDOW, IN_WINDOW],
    );

    // Open content maintenance task.
    const factIdForMaint = randomUUID();
    await queryWithParameters(
      db,
      `INSERT INTO brand_fact_version (brand_id, id, fact_id, version, entity_version, revision, state, content, created_at, confirmed_by, confirmed_at)
       VALUES (?, ?, ?, 1, 1, 1, 'approved', ?, ?, ?, ?)`,
      [
        brandId,
        factIdForMaint,
        randomUUID(),
        JSON.stringify({
          category: "specification",
          title: "维护事实",
          claim: "需维护",
          sourceType: "material",
          sourceReference: "doc",
          sourceLocator: "p2",
          sourceExcerpt: "excerpt",
          sourceDate: "2026-12-01",
          permission: "public",
          validity: "longTerm",
          validThrough: "",
          pasteId: null,
          pasteSpan: null,
        }),
        IN_WINDOW,
        ownerId,
        IN_WINDOW,
      ],
    );
    await queryWithParameters(
      db,
      `INSERT INTO content_maintenance_task (id, brand_id, owner_id, fact_version_id, status, reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'open', 'expired', ?, ?)`,
      [randomUUID(), brandId, ownerId, factIdForMaint, IN_WINDOW, IN_WINDOW],
    );

    const res = await readBrandOperatingLoop(db, ownerId, brandId, () => NOW);
    assert.equal(res.status, "ok");
    const { progress } = res;
    assert.equal(progress.completed, false);
    assert.equal(progress.missingVerifiedPublication, true);
    assert.equal(progress.stages[0].status, "completed");
    assert.equal(progress.stages[1].status, "completed");
    assert.equal(progress.stages[2].status, "completed");
    assert.equal(progress.stages[3].status, "in_progress");
    assert.equal(progress.stages[3].detailCode, "missing_verified_publication");
    assert.equal(progress.stages[4].status, "in_progress");
    assert.equal(progress.stages[4].detailCode, "diagnostic_only");

    const blockerMap = new Map(progress.blockers.map((b) => [b.key, b]));
    assert.equal(blockerMap.get("reconciliation_required_cost")?.count, 2);
    assert.equal(blockerMap.get("reconciliation_required_cost")?.href, `/dashboard/settings/usage?brandId=${brandId}`);
    assert.equal(blockerMap.get("unverified_publications")?.count, 1);
    assert.equal(blockerMap.get("approved_without_verified_publication")?.count, 1);
    assert.equal(blockerMap.get("due_d7_todos")?.count, 1);
    assert.equal(blockerMap.get("due_d7_todos")?.href, `/dashboard/reports?brandId=${brandId}`);
    assert.equal(blockerMap.get("expired_facts")?.count, 1);
    assert.equal(blockerMap.get("expired_facts")?.href, `/dashboard/brands/${brandId}/facts?status=expired`);
    assert.equal(blockerMap.get("open_maintenance_tasks")?.count, 1);
    assert.equal(blockerMap.get("open_quality_alerts")?.count, 1);
  });

  test(`${kind}: full loop completion, public vs manual grades, demo exclusion, O(1) queries, and role isolation`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const ownerId = await createUser(db);
    const demoOwnerId = await createUser(db);
    const memberId = await createUser(db);
    const readOnlyId = await createUser(db);
    const adminId = await createUser(db, "admin");
    const outsiderId = await createUser(db);
    const brandId = await createBrand(db, ownerId, "完整闭环品牌");
    const demoBrandId = await createBrand(db, demoOwnerId, "仅演示品牌");

    await grantBrandMember(db, ownerId, { userId: memberId, brandId, role: "member", expiresAt: null }, IN_WINDOW);
    await grantBrandMember(db, ownerId, { userId: readOnlyId, brandId, role: "read_only", expiresAt: null }, IN_WINDOW);

    // Demo-only brand must never count demo_observation or functionalMockMarker observations.
    await queryWithParameters(
      db,
      `INSERT INTO demo_observation (id, brand_id, owner_id, question_text, answer_text, is_demo, operation_id, created_at)
       VALUES (?, ?, ?, '演示问题', '演示回答', 1, ?, ?)`,
      [randomUUID(), demoBrandId, demoOwnerId, randomUUID(), IN_WINDOW],
    );
    await seedObservation(db, demoOwnerId, demoBrandId, { answerText: `${functionalMockMarker} 合成回答` });
    const demoRes = await readBrandOperatingLoop(db, demoOwnerId, demoBrandId, () => NOW);
    assert.equal(demoRes.status, "ok");
    assert.equal(demoRes.progress.completed, false);
    assert.equal(demoRes.progress.stages[1].status, "missing");

    // Full chain with verified_manual first.
    const promptSetId = await seedPromptSet(db, brandId, 3);
    await seedProtocol(db, ownerId, brandId, "Asia/Shanghai");
    const run = await seedRunAndSlot(db, ownerId, brandId, promptSetId);
    const obsId = await seedObservation(db, ownerId, brandId, {
      slotId: run.slotId,
      attemptId: run.attemptId,
      sourceMode: "model_api",
      captureMethod: "official_api",
    });
    const content = await seedTaskAndContent(db, ownerId, brandId, { observationId: obsId });
    const manualPubId = await seedPublication(db, ownerId, brandId, content.versionId, content.approvalId, {
      status: "verified_manual",
      effectiveAt: IN_WINDOW,
    });
    // Diagnostic snapshot alone does not complete loop.
    await seedSnapshot(db, ownerId, brandId, { intent: "diagnostic", loopCompleted: 0, grade: "exploratory" });
    const diagRes = await readBrandOperatingLoop(db, ownerId, brandId, () => NOW);
    assert.equal(diagRes.status, "ok");
    assert.equal(diagRes.progress.completed, false);
    assert.equal(diagRes.progress.stages[4].detailCode, "diagnostic_only");

    // Add comparable business-loop snapshot for manual verification.
    await seedSnapshot(db, ownerId, brandId, {
      intent: "business_loop",
      loopCompleted: 1,
      grade: "exploratory",
      publicationId: manualPubId,
      effectiveAt: IN_WINDOW,
    });
    const manualRes = await readBrandOperatingLoop(db, ownerId, brandId, () => NOW);
    assert.equal(manualRes.status, "ok");
    assert.equal(manualRes.progress.completed, true);
    assert.equal(manualRes.progress.verificationGrade, "manual");
    assert.equal(manualRes.progress.stages.every((s) => s.status === "completed"), true);

    assert.ok(manualRes.progress.stages[0].href.includes(run.runId));
    await queryWithParameters(db, "UPDATE monitoring_attempt SET transport = 'isolated', synthetic = 1 WHERE id = ?", [run.attemptId]);
    const synthetic = await readBrandOperatingLoop(db, ownerId, brandId, () => NOW);
    assert.equal(synthetic.progress.completed, false);
    assert.equal(synthetic.progress.trace, "missingEvidence");
    await queryWithParameters(db, "UPDATE monitoring_attempt SET transport = 'official_api', synthetic = 0 WHERE id = ?", [run.attemptId]);

    // Add verified_public publication + comparable business-loop snapshot.
    const publicPubId = await seedPublication(db, ownerId, brandId, content.versionId, content.approvalId, {
      status: "verified_public",
      effectiveAt: LATER_IN_WINDOW,
    });
    await seedSnapshot(db, ownerId, brandId, {
      intent: "business_loop",
      loopCompleted: 1,
      grade: "exploratory",
      publicationId: publicPubId,
      effectiveAt: LATER_IN_WINDOW,
      createdAt: LATER_IN_WINDOW,
    });

    // Measure query count with 1x dataset.
    let queryCount = 0;
    const countedDb = {
      kind: db.kind,
      query(sql, values) {
        queryCount += 1;
        return db.query(sql, values);
      },
    };
    const ownerRes = await readBrandOperatingLoop(countedDb, ownerId, brandId, () => NOW);
    const countBefore = queryCount;
    assert.equal(ownerRes.status, "ok");
    assert.equal(ownerRes.progress.completed, true);
    assert.equal(ownerRes.progress.verificationGrade, "public");
    assert.equal(ownerRes.progress.readOnly, false);

    // Grow dataset significantly and verify O(1) constant query count (zero N+1).
    for (let i = 0; i < 10; i += 1) {
      const extraObs = await seedObservation(db, ownerId, brandId, { sourceMode: "consumer_ui", captureMethod: "manual" });
      const extraContent = await seedTaskAndContent(db, ownerId, brandId, {
        observationId: extraObs,
        cluster: `buying-${i}`,
      });
      const extraPub = await seedPublication(db, ownerId, brandId, extraContent.versionId, extraContent.approvalId, {
        status: "verified_public",
        effectiveAt: LATER_IN_WINDOW,
      });
      await seedSnapshot(db, ownerId, brandId, {
        intent: "business_loop",
        loopCompleted: 1,
        grade: "exploratory",
        publicationId: extraPub,
        effectiveAt: LATER_IN_WINDOW,
      });
    }
    queryCount = 0;
    const grownRes = await readBrandOperatingLoop(countedDb, ownerId, brandId, () => NOW);
    const countAfter = queryCount;
    assert.equal(grownRes.status, "ok");
    assert.equal(countAfter, countBefore, `Expected constant query count, got ${countBefore} vs ${countAfter}`);

    // Role isolation checks.
    const memberRes = await readBrandOperatingLoop(db, memberId, brandId, () => NOW);
    assert.equal(memberRes.status, "ok");
    assert.equal(memberRes.progress.readOnly, false);

    for (const viewerId of [readOnlyId, adminId]) {
      const viewerRes = await readBrandOperatingLoop(db, viewerId, brandId, () => NOW);
      assert.equal(viewerRes.status, "ok");
      assert.equal(viewerRes.progress.readOnly, true);
      assert.equal(viewerRes.progress.completed, true);
      assert.ok(viewerRes.progress.stages.every(stage => stage.recordRef === null));
      const serialized = JSON.stringify(viewerRes.progress);
      assert.equal(serialized.includes("snapshotId="), false);
      assert.equal(serialized.includes("/dashboard/monitoring/evidence/"), false);
      assert.equal(serialized.includes("/dashboard/monitoring/new"), false);
      assert.equal(serialized.includes("/api/"), false);
      assert.equal(serialized.includes(RAW_ANSWER_SECRET), false);
      assert.equal(serialized.includes(RAW_CONTENT_SECRET), false);
    }

    const outsiderRes = await readBrandOperatingLoop(db, outsiderId, brandId, () => NOW);
    assert.equal(outsiderRes.status, "not_found");
  });
}
