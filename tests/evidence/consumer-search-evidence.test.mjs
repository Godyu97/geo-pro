import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  confirmCaptureAttempt,
  createCaptureSheet,
  listCaptureSheets,
  readCaptureWorkspace,
  recordCaptureAttempt,
} from "../../src/features/assisted-capture/commands.ts";
import { confirmCaptureAttemptSchema, recordCaptureAttemptSchema } from "../../src/features/assisted-capture/contracts.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  completeManualEvidence,
  readObservation,
  submitManualEvidence,
} from "../../src/features/evidence/commands.ts";
import { completeManualSchema, submitManualSchema } from "../../src/features/evidence/contracts.ts";
import { EvidenceDao } from "../../src/features/evidence/dao.ts";
import { answerQuality, summarizeOverviewSearchEligibility } from "../../src/features/evidence/metrics.ts";
import { readEvidenceOverview } from "../../src/features/evidence/overview-commands.ts";
import {
  consumerSearchFacts,
  evaluateConsumerSearchEvidence,
  fingerprintAnswer,
  networkTriggerToTriState,
  parseStoredConsumerSearchEvidence,
  serializeConsumerSearchEvidence,
} from "../../src/features/evidence/rules.ts";
import { evaluateSearchEligibility } from "../../src/features/evidence/search-eligibility.ts";
import { observationEligibility } from "../../src/features/sampling-plans/due-window.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { memoryCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { migrateThrough, structure, testDatabase } from "../maintenance/helpers.mjs";

test("manual and assisted inputs accept only visible facts, never a derived trigger or an API receipt", () => {
  for (const schema of [submitManualSchema, completeManualSchema, recordCaptureAttemptSchema, confirmCaptureAttemptSchema]) {
    const field = schema.shape.consumerSearchEvidence;
    const valid = { state: "visible_search_completed" };
    assert.ok(field.safeParse(undefined).success);
    assert.ok(field.safeParse(null).success);
    assert.ok(field.safeParse(valid).success);
    for (const invalid of [
      { state: "triggered" }, { ...valid, networkTrigger: "triggered" }, { ...valid, officialReceipt: {} },
      { ...valid, conflict: false }, { ...valid, visibleQueries: [" "] }, { ...valid, note: "x".repeat(501) },
      { ...valid, visibleQueries: ["x".repeat(201)] }, { ...valid, visibleQueries: Array(21).fill("x") },
    ]) assert.equal(field.safeParse(invalid).success, false);
  }
});

test("search-required eligibility uses the visible state, with cache and off conflicts excluded", () => {
  for (const [state, mode, trigger, value, reason] of [
    ["visible_search_completed", "on", "triggered", "true", null],
    ["visible_no_search", "on", "not_triggered", "false", "search_not_triggered"],
    ["visible_no_search", "off", "not_triggered", "false", null],
    ["toggle_only", "on", "unknown", "unknown", "search_trigger_unknown"],
    ["cache_only", "on", "unknown", "unknown", "cache_substituted"],
    ["unavailable", "on", "unknown", "unknown", "search_trigger_unknown"],
    ["visible_search_completed", "off", "unknown", "unknown", "search_evidence_conflict"],
  ]) {
    const { stored, networkTrigger } = evaluateConsumerSearchEvidence({ requestedNetworkMode: mode, evidence: { state } });
    assert.equal(networkTrigger, trigger);
    assert.equal(networkTriggerToTriState(networkTrigger), value);
    const raw = serializeConsumerSearchEvidence(stored);
    assert.deepEqual(parseStoredConsumerSearchEvidence(raw), stored);
    const input = {
      ...consumerSearchFacts(mode, raw),
      consumerSearch: true,
      requestedNetworkMode: mode,
      searchPolicy: mode === "off" ? "off" : "auto",
      searchRequired: mode === "on",
      evidenceState: "complete",
      citationSetState: "complete",
    };
    assert.equal(evaluateSearchEligibility(input).reason, reason);
    assert.equal(observationEligibility(input).eligible, !reason);
    assert.equal(answerQuality(input).valid, true);
    assert.equal(answerQuality(input).qualified, !reason);
    const overview = summarizeOverviewSearchEligibility([input]);
    assert.equal(overview.valid, 1);
    assert.equal(overview.eligible, Number(!reason));
    if (reason) assert.equal(overview.ineligibleReasons[reason], 1);
    if (state === "cache_only") {
      assert.equal(evaluateSearchEligibility({ ...input, searchRequired: false }).reason, "cache_substituted");
    }
  }
});

test("draft and confirmation re-evaluate the saved state when the requested mode changes", () => {
  const { stored } = evaluateConsumerSearchEvidence({
    requestedNetworkMode: "on",
    evidence: { state: "visible_search_completed", visibleQueries: [" a ", "a", "b"], note: "  UI  " },
  });
  assert.deepEqual(stored.visibleQueries, ["a", "b"]);
  assert.equal(stored.note, "UI");
  const raw = serializeConsumerSearchEvidence(stored);
  const conflict = evaluateConsumerSearchEvidence({ requestedNetworkMode: "off", evidence: parseStoredConsumerSearchEvidence(raw) });
  assert.equal(conflict.stored.reason, "off_visible_search_conflict");
  assert.equal(conflict.stored.conflict, true);
  assert.deepEqual(consumerSearchFacts("off", raw), { networkTrigger: "unknown", receiptAnomaly: "search_evidence_conflict" });
  assert.equal(consumerSearchFacts("on", serializeConsumerSearchEvidence(conflict.stored)).networkTrigger, "triggered");
  for (const missing of [null, "", "{", '{"networkTrigger":"triggered"}']) {
    assert.deepEqual(consumerSearchFacts("on", missing), { networkTrigger: "unknown", receiptAnomaly: null });
  }
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: upgrade and direct DDL agree for consumer search storage`, async (t) => {
    const dir = kind === "sqlite" ? "drizzle/sqlite" : "drizzle";
    const { entries } = JSON.parse(await readFile(`${dir}/meta/_journal.json`, "utf8"));
    const migration = kind === "sqlite" ? "0118_military_white_queen" : "0119_lying_mastermind";
    const index = entries.findIndex(({ tag }) => tag === migration);
    assert.ok(index > 0);
    const upgraded = await testDatabase(kind, { migrateNow: false });
    t.after(() => upgraded.cleanup());
    const db = upgraded.connection;
    const tables = ["answer_observation", "capture_attempt"];
    const selected = async (connection) => {
      const schema = await structure(connection);
      const rows = kind === "sqlite" ? schema.filter((r) => tables.includes(r.tbl_name))
        : Object.values(schema).flat().filter((r) => tables.includes(r.table_name ?? r.tablename));
      return JSON.stringify(rows).replace(/\\[nt]|\s+/g, "").replaceAll("`", '"');
    };
    await migrateThrough(db, entries[index - 1].tag);
    assert.doesNotMatch(await selected(db), /consumer_search_evidence/);
    await migrateThrough(db, entries.at(-1).tag);
    const head = await selected(db);
    for (const table of tables) {
      const result = await db.query(`SELECT consumer_search_evidence FROM ${table} LIMIT 0`);
      assert.equal(result.length, 0);
    }
    await migrateThrough(db, entries.at(-1).tag);
    assert.equal(await selected(db), head);
    for (const ddl of [false, true]) {
      const fresh = await testDatabase(kind, { ddl });
      t.after(() => fresh.cleanup());
      assert.equal(await selected(fresh.connection), head);
    }
  });
}

const time = "2026-12-20T08:00:00.000Z";
const later = "2026-12-20T08:10:00.000Z";
const brandFields = {
  name: "智搜巡检",
  description: "Synthetic brand for consumer search evidence integration tests",
  website: "https://zhisou.example.com",
  aliases: ["智搜"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

async function createUser(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  const groupId = await ensurePersonalGroup(db, id, time);
  return { id, groupId };
}

function manualInput(brandId, overrides = {}) {
  return {
    action: "submit-manual",
    brandId,
    operationId: randomUUID(),
    questionText: "支持离线巡检的设备管理产品怎么选？",
    answerText: "推荐关注支持离线缓存与同步的智搜巡检方案。",
    region: "CN",
    language: "zh-CN",
    requestedNetworkMode: "on",
    targetRegion: "CN",
    observedRegion: "CN",
    newSession: "true",
    productMode: "true",
    entityVersion: 1,
    citationSetState: "complete",
    citations: [],
    locatorRef: "fixture://consumer-ui/capture-1",
    collectorId: "ops-collector-1",
    contested: false,
    brandName: brandFields.name,
    aliases: brandFields.aliases,
    officialWebsite: brandFields.website,
    ...overrides,
  };
}

async function seedConsumerRunWithProtocol(db, { ownerId, brandId, promptSetId, questionIds, searchRequired, searchPolicy, requestedNetworkMode }) {
  const channelId = randomUUID();
  const expiresAt = "2027-06-01T00:00:00.000Z";
  await queryWithParameters(
    db,
    "INSERT INTO capability_channel (id, vendor_id, kind, created_at) VALUES (?, 'doubao-ui', 'consumer_ui', ?)",
    [channelId, time],
  );
  await queryWithParameters(
    db,
    `INSERT INTO capability_version
      (channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name, product_entry, mode,
       model_version, availability, search_required, citation_capability, region_target, region_actual,
       limits_summary, sop_summary, verified_at, expires_at, public_visible, changed_at)
     VALUES (?, 1, ?, ?, ?, 'verification', 'verified', 'Doubao Consumer UI', 'web-ui', 'consumer-ui',
       'ui-unknown', 'manual', ?, 'complete', 'CN', 'unknown', 'manual capture', 'ui sop', ?, ?, 0, ?)`,
    [channelId, randomUUID(), createHash("sha256").update(channelId).digest("hex"), ownerId, searchRequired ? 1 : 0, time, expiresAt, time],
  );

  const protocolId = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO sampling_protocol
      (id, protocol_id, brand_id, owner_id, version, new_session_required, search_policy, search_required,
       target_region, timezone, status, fingerprint, operation_id, created_at)
     VALUES (?, ?, ?, ?, 1, 0, ?, ?, 'CN', 'Asia/Shanghai', 'frozen', ?, ?, ?)`,
    [
      randomUUID(), protocolId, brandId, ownerId, searchPolicy, searchRequired ? 1 : 0,
      createHash("sha256").update(protocolId).digest("hex"), randomUUID(), time,
    ],
  );

  const runId = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO monitoring_run
      (id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version, repeat_count,
       question_count, natural_count, channel_count, slot_count, region, language, search_policy,
       requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor, status,
       sampling_complete, created_at)
     VALUES (?, ?, ?, ?, ?, 'consumer_ui', ?, 1, 1, ?, ?, 1, ?, 'CN', 'zh-CN', ?, ?, NULL, NULL, NULL, 0, 'succeeded', 1, ?)`,
    [
      runId, brandId, ownerId, randomUUID(), createHash("sha256").update(runId).digest("hex"),
      promptSetId, questionIds.length, questionIds.length, questionIds.length,
      searchPolicy, requestedNetworkMode, time,
    ],
  );
  await queryWithParameters(
    db,
    `INSERT INTO run_protocol_pin (run_id, brand_id, owner_id, protocol_id, version, created_at)
     VALUES (?, ?, ?, ?, 1, ?)`,
    [runId, brandId, ownerId, protocolId, time],
  );

  const slotIds = [];
  for (const questionId of questionIds) {
    const slotId = randomUUID();
    slotIds.push(slotId);
    await queryWithParameters(
      db,
      `INSERT INTO monitoring_slot
        (id, run_id, brand_id, question_id, natural_question, channel_id, channel_version, repeat_index,
         reservation_id, status, created_at, adopted_attempt_id, late)
       VALUES (?, ?, ?, ?, 1, ?, 1, 1, NULL, 'queued', ?, NULL, 0)`,
      [slotId, runId, brandId, questionId, channelId, time],
    );
  }
  return { runId, slotIds, channelId };
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: manual entry, draft completion, assisted capture, legacy compatibility, overview denominator, and role isolation`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const cache = memoryCache();
    const owner = await createUser(db, "Owner");
    const member = await createUser(db, "Member");
    const readOnly = await createUser(db, "ReadOnly");
    const outsider = await createUser(db, "Outsider");
    const brandId = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner.id, brandId, time);
    await brands.insertVersion(brandId, 1, brandFields, time);
    await grantBrandMember(db, owner.id, { userId: member.id, brandId, role: "member", expiresAt: null }, time);
    await grantBrandMember(db, owner.id, { userId: readOnly.id, brandId, role: "read_only", expiresAt: null }, time);

    const clusterId = randomUUID();
    const promptSetId = randomUUID();
    const questions = Array.from({ length: 6 }, (_, i) => ({
      id: randomUUID(),
      clusterId,
      text: `消费者搜索证据测试题 ${i + 1}？`,
      source: "manual",
      sourceNote: "",
      type: "discovery",
      stage: "awareness",
      region: "CN",
      language: "zh-CN",
      status: "confirmed",
      acceptSimilar: false,
      primary: true,
    }));
    await queryWithParameters(
      db,
      `INSERT INTO prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
       VALUES (?, ?, ?, 1, 1, 'CN', 'zh-CN', ?, ?)`,
      [brandId, promptSetId, promptSetId, JSON.stringify({
        clusters: [{ id: clusterId, audience: "运维", intent: "选型", primaryPage: "", conversionAction: "" }],
        questions,
      }), time],
    );

    // 1) Official model_api slot must be rejected by manual submission (no cross-track backfill).
    const officialChannelId = randomUUID();
    await queryWithParameters(
      db,
      "INSERT INTO capability_channel (id, vendor_id, kind, created_at) VALUES (?, 'acme-api', 'model_api', ?)",
      [officialChannelId, time],
    );
    await queryWithParameters(
      db,
      `INSERT INTO capability_version
        (channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name, product_entry, mode,
         model_version, availability, search_required, citation_capability, region_target, region_actual,
         limits_summary, sop_summary, verified_at, expires_at, public_visible, changed_at)
       VALUES (?, 1, ?, ?, ?, 'verification', 'verified', 'Acme Official', 'responses', 'official-api',
         'm1', 'test', 0, 'complete', 'CN', 'unknown', 'limits', 'sop', ?, '2027-06-01T00:00:00.000Z', 0, ?)`,
      [officialChannelId, randomUUID(), createHash("sha256").update(officialChannelId).digest("hex"), owner.id, time, time],
    );
    const officialRunId = randomUUID();
    const officialSlotId = randomUUID();
    await queryWithParameters(
      db,
      `INSERT INTO monitoring_run
        (id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version, repeat_count,
         question_count, natural_count, channel_count, slot_count, region, language, requested_network_mode,
         currency, upper_minor, estimate_high_minor, customer_payable_minor, status, sampling_complete, created_at)
       VALUES (?, ?, ?, ?, ?, 'model_api', ?, 1, 1, 1, 1, 1, 1, 'CN', 'zh-CN', 'on', 'CNY', 10, 10, 0, 'succeeded', 1, ?)`,
      [officialRunId, brandId, owner.id, randomUUID(), createHash("sha256").update(officialRunId).digest("hex"), promptSetId, time],
    );
    await queryWithParameters(
      db,
      `INSERT INTO monitoring_slot
        (id, run_id, brand_id, question_id, natural_question, channel_id, channel_version, repeat_index,
         reservation_id, status, created_at, adopted_attempt_id, late)
       VALUES (?, ?, ?, ?, 1, ?, 1, 1, NULL, 'queued', ?, NULL, 0)`,
      [officialSlotId, officialRunId, brandId, questions[0].id, officialChannelId, time],
    );
    const officialSlotReject = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      slotId: officialSlotId,
      consumerSearchEvidence: { state: "visible_search_completed" },
    }), () => time, cache);
    assert.equal(officialSlotReject.error, "NOT_FOUND");

    // 2) Manual evidence submission: all states + dedupe + credential rejection.
    const credentialReject = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      consumerSearchEvidence: { state: "visible_search_completed", note: "cookie=abc123" },
    }), () => time, cache);
    assert.equal(credentialReject.error, "INVALID_INPUT");

    const completed = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      consumerSearchEvidence: {
        state: "visible_search_completed",
        visibleQueries: ["巡检软件推荐", "巡检软件推荐", "离线巡检"],
        note: "豆包界面显示已联网搜索 2 次",
      },
    }), () => time, cache);
    assert.equal(completed.observation.networkTrigger, "triggered");
    assert.equal(completed.searchTriggered, "true");
    assert.deepEqual(completed.consumerSearchEvidence.visibleQueries, ["巡检软件推荐", "离线巡检"]);
    assert.equal(completed.consumerSearchEvidence.note, "豆包界面显示已联网搜索 2 次");
    assert.equal(completed.consumerSearchEvidence.conflict, false);
    assert.equal(completed.consumerSearchEvidence.reason, "visible_search_completed");
    const completedRead = await readObservation(db, member.id, completed.observation.id);
    assert.equal(completedRead.observation.networkTrigger, "triggered");
    assert.equal(completedRead.searchTriggered, "true");
    assert.equal(completedRead.searchEvidence, null);

    const toggleOnly = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      consumerSearchEvidence: { state: "toggle_only" },
    }), () => time, cache);
    assert.equal(toggleOnly.observation.networkTrigger, "unknown");
    assert.equal(toggleOnly.searchTriggered, "unknown");
    assert.equal(toggleOnly.consumerSearchEvidence.reason, "toggle_only");

    const cacheOnly = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      consumerSearchEvidence: { state: "cache_only" },
    }), () => time, cache);
    assert.equal(cacheOnly.observation.networkTrigger, "unknown");
    assert.equal(cacheOnly.searchTriggered, "unknown");
    assert.equal(cacheOnly.consumerSearchEvidence.reason, "cache_only");

    const offConflict = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      requestedNetworkMode: "off",
      consumerSearchEvidence: { state: "visible_search_completed", note: "关闭开关后仍显示搜索" },
    }), () => time, cache);
    assert.equal(offConflict.observation.networkTrigger, "unknown");
    assert.equal(offConflict.searchTriggered, "unknown");
    assert.equal(offConflict.consumerSearchEvidence.conflict, true);
    assert.equal(offConflict.consumerSearchEvidence.reason, "off_visible_search_conflict");

    const noSearch = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      consumerSearchEvidence: { state: "visible_no_search" },
    }), () => time, cache);
    assert.equal(noSearch.observation.networkTrigger, "not_triggered");
    assert.equal(noSearch.searchTriggered, "false");

    // 3) Draft completion re-evaluates conflict & locks record.
    const draftA = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      locatorRef: null,
      consumerSearchEvidence: { state: "visible_search_completed", visibleQueries: ["离线设备"] },
    }), () => time, cache);
    assert.equal(draftA.error, "EVIDENCE_INCOMPLETE");
    assert.equal(draftA.observation.evidenceState, "draft_evidence");

    // Switching requestedNetworkMode to "off" without re-sending consumerSearchEvidence re-evaluates conflict.
    const completedDraftA = await completeManualEvidence(db, owner.id, {
      ...manualInput(brandId, {
        action: "complete-manual",
        observationId: draftA.observation.id,
        requestedNetworkMode: "off",
      }),
    }, () => later, cache);
    assert.equal(completedDraftA.observation.evidenceState, "complete");
    assert.equal(completedDraftA.observation.networkTrigger, "unknown");
    assert.equal(completedDraftA.searchTriggered, "unknown");
    assert.equal(completedDraftA.consumerSearchEvidence.conflict, true);
    assert.equal(completedDraftA.consumerSearchEvidence.reason, "off_visible_search_conflict");
    assert.deepEqual(completedDraftA.consumerSearchEvidence.visibleQueries, ["离线设备"]);

    const lockedAgain = await completeManualEvidence(db, owner.id, manualInput(brandId, {
      action: "complete-manual",
      observationId: draftA.observation.id,
    }), () => later, cache);
    assert.equal(lockedAgain.error, "EVIDENCE_LOCKED");

    const draftB = await submitManualEvidence(db, owner.id, manualInput(brandId, {
      locatorRef: null,
      consumerSearchEvidence: { state: "toggle_only" },
    }), () => time, cache);
    assert.equal(draftB.error, "EVIDENCE_INCOMPLETE");
    const completedDraftB = await completeManualEvidence(db, owner.id, manualInput(brandId, {
      action: "complete-manual",
      observationId: draftB.observation.id,
      requestedNetworkMode: "on",
      consumerSearchEvidence: { state: "visible_search_completed", note: "补全时确认搜索已完成" },
    }), () => later, cache);
    assert.equal(completedDraftB.observation.networkTrigger, "triggered");
    assert.equal(completedDraftB.searchTriggered, "true");

    // 4) Assisted capture: record & confirm all key consumer search states.
    const sheetResult = await createCaptureSheet(db, owner.id, {
      brandId,
      promptIds: [questions[0].id, questions[1].id, questions[2].id, questions[3].id],
      assistedMinutes: 2,
      manualMinutes: 5,
      citationsComplete: true,
    }, () => time);
    assert.ok("sheet" in sheetResult);
    const sheetId = sheetResult.sheet.id;

    const captureCases = [
      ["on", "visible_search_completed", "triggered", "true", false, "visible_search_completed"],
      ["on", "toggle_only", "unknown", "unknown", false, "toggle_only"],
      ["on", "cache_only", "unknown", "unknown", false, "cache_only"],
      ["off", "visible_search_completed", "unknown", "unknown", true, "off_visible_search_conflict"],
    ];
    let lastAttemptId = null;
    const seenAttemptIds = new Set();
    for (const [index, [mode, state, expectedTrigger, expectedTri, expectedConflict, expectedReason]] of captureCases.entries()) {
      const attemptTime = new Date(Date.parse(time) + (index + 1) * 1000).toISOString();
      const rec = await recordCaptureAttempt(db, owner.id, {
        sheetId,
        blockedBy: null,
        citationCount: 1,
        promptId: questions[index].id,
        questionText: questions[index].text,
        answerText: `采集助手回答 ${index + 1}`,
        citations: ["https://zhisou.example.com/guide"],
        citationSetState: "complete",
        locatorRef: `fixture://capture/${index}`,
        collectorId: "ops-capture",
        requestedNetworkMode: mode,
        targetRegion: "CN",
        observedRegion: "CN",
        newSession: "true",
        productMode: "true",
        consumerSearchEvidence: { state, visibleQueries: [`词${index}`], note: `说明${index}` },
      }, () => attemptTime);
      assert.ok("sheet" in rec);
      const attempt = rec.sheet.attempts.find((item) => !seenAttemptIds.has(item.id));
      assert.ok(attempt);
      seenAttemptIds.add(attempt.id);
      lastAttemptId = attempt.id;
      const confirmed = await confirmCaptureAttempt(db, owner.id, attempt.id, {
        confirmed: true,
        requestedNetworkMode: mode,
        consumerSearchEvidence: { state, visibleQueries: [`词${index}`], note: `说明${index}` },
      }, () => later, cache);
      assert.ok("sheet" in confirmed);
      const saved = confirmed.sheet.attempts.find((item) => item.id === attempt.id);
      assert.ok(saved?.observationId);
      const detail = await readObservation(db, owner.id, saved.observationId);
      assert.equal(detail.observation.sourceMode, "consumer_ui");
      assert.equal(detail.observation.captureMethod, "assisted");
      assert.equal(detail.observation.networkTrigger, expectedTrigger);
      assert.equal(detail.searchTriggered, expectedTri);
      assert.equal(detail.consumerSearchEvidence.conflict, expectedConflict);
      assert.equal(detail.consumerSearchEvidence.reason, expectedReason);
      assert.equal(detail.searchEvidence, null);
    }

    // 5) Legacy consumer observation without consumer_search_evidence stays unknown & untouched.
    const legacyId = randomUUID();
    const legacyAnswer = "历史消费者回答原文，不得改写。";
    const legacyQuestion = "历史消费者问题？";
    const legacyFingerprint = fingerprintAnswer(legacyQuestion, legacyAnswer);
    await new EvidenceDao(db).insertObservation({
      id: legacyId,
      brandId,
      ownerId: owner.id,
      slotId: null,
      attemptId: null,
      sourceMode: "consumer_ui",
      captureMethod: "manual",
      questionText: legacyQuestion,
      answerText: legacyAnswer,
      fingerprint: legacyFingerprint,
      capturedAt: time,
      region: "CN",
      targetRegion: "CN",
      observedRegion: "unknown",
      newSession: "unknown",
      productMode: "unknown",
      networkTrigger: "triggered",
      consumerSearchEvidence: null,
      language: "zh-CN",
      requestedNetworkMode: "on",
      entityVersion: 1,
      citationSetState: "complete",
      evidenceState: "complete",
      locatorRef: "legacy://old",
      collectorId: "legacy-ops",
      missingReason: null,
      createdAt: time,
    });
    const legacyRead = await readObservation(db, owner.id, legacyId);
    assert.equal(legacyRead.consumerSearchEvidence, null);
    assert.equal(legacyRead.observation.networkTrigger, "unknown");
    assert.equal(legacyRead.searchTriggered, "unknown");
    const [legacyRow] = await queryWithParameters(
      db,
      "SELECT answer_text AS \"answerText\", fingerprint FROM answer_observation WHERE id = ?",
      [legacyId],
    );
    assert.equal(legacyRow.answerText, legacyAnswer);
    assert.equal(legacyRow.fingerprint, legacyFingerprint);

    // 6) Role permissions: read_only gets 403/null/redacted; outsider gets 404/null.
    assert.equal((await submitManualEvidence(db, readOnly.id, manualInput(brandId), () => time, cache)).error, "FORBIDDEN");
    assert.equal((await completeManualEvidence(db, readOnly.id, manualInput(brandId, {
      action: "complete-manual", observationId: completed.observation.id,
    }), () => time, cache)).error, "FORBIDDEN");
    assert.equal((await createCaptureSheet(db, readOnly.id, {
      brandId, promptIds: [questions[0].id], assistedMinutes: 1, manualMinutes: 2, citationsComplete: true,
    }, () => time)).error, "FORBIDDEN");
    assert.equal((await recordCaptureAttempt(db, readOnly.id, {
      sheetId, blockedBy: null, citationCount: 0,
    }, () => time)).error, "FORBIDDEN");
    assert.equal((await confirmCaptureAttempt(db, readOnly.id, lastAttemptId, { confirmed: true }, () => time, cache)).error, "FORBIDDEN");
    assert.equal(await readObservation(db, readOnly.id, completed.observation.id), null);
    const roWorkspace = await readCaptureWorkspace(db, readOnly.id, brandId);
    assert.equal(roWorkspace.canWrite, false);
    assert.ok(roWorkspace.sheets.length >= 1);
    for (const attempt of roWorkspace.sheets[0].attempts) {
      assert.equal(attempt.answerText, null);
      assert.equal(attempt.consumerSearchEvidence, null);
      assert.equal(attempt.observationId, null);
    }
    const roSheets = await listCaptureSheets(db, readOnly.id, brandId);
    assert.equal(roSheets.sheets[0].attempts[0].consumerSearchEvidence, null);

    assert.equal((await submitManualEvidence(db, outsider.id, manualInput(brandId), () => time, cache)).error, "NOT_FOUND");
    assert.equal((await completeManualEvidence(db, outsider.id, manualInput(brandId, {
      action: "complete-manual", observationId: completed.observation.id,
    }), () => time, cache)).error, "NOT_FOUND");
    assert.equal((await createCaptureSheet(db, outsider.id, {
      brandId, promptIds: [questions[0].id], assistedMinutes: 1, manualMinutes: 2, citationsComplete: true,
    }, () => time)).error, "NOT_FOUND");
    assert.equal((await recordCaptureAttempt(db, outsider.id, {
      sheetId, blockedBy: null, citationCount: 0,
    }, () => time)).error, "NOT_FOUND");
    assert.equal((await confirmCaptureAttempt(db, outsider.id, lastAttemptId, { confirmed: true }, () => time, cache)).error, "NOT_FOUND");
    assert.equal(await readObservation(db, outsider.id, completed.observation.id), null);
    assert.equal((await listCaptureSheets(db, outsider.id, brandId)).error, "NOT_FOUND");

    // 7) Downstream overview denominator E under search_required=true (isolated owner & brand).
    const denomOwner = await createUser(db, "DenomOwner");
    const denomBrandId = randomUUID();
    await brands.insertBrand(denomOwner.id, denomBrandId, time);
    await brands.insertVersion(denomBrandId, 1, brandFields, time);
    const denomPromptSetId = randomUUID();
    const denomClusterId = randomUUID();
    const denomQuestions = Array.from({ length: 5 }, (_, i) => ({
      id: randomUUID(), clusterId: denomClusterId, text: `分母核对题 ${i + 1}？`,
      source: "manual", sourceNote: "", type: "discovery", stage: "awareness",
      region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: true,
    }));
    await queryWithParameters(
      db,
      `INSERT INTO prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
       VALUES (?, ?, ?, 1, 1, 'CN', 'zh-CN', ?, ?)`,
      [denomBrandId, denomPromptSetId, denomPromptSetId, JSON.stringify({
        clusters: [{ id: denomClusterId, audience: "采购", intent: "选型", primaryPage: "", conversionAction: "" }],
        questions: denomQuestions,
      }), time],
    );
    const { slotIds } = await seedConsumerRunWithProtocol(db, {
      ownerId: denomOwner.id,
      brandId: denomBrandId,
      promptSetId: denomPromptSetId,
      questionIds: denomQuestions.map((q) => q.id),
      searchRequired: true,
      searchPolicy: "auto",
      requestedNetworkMode: "on",
    });
    const denomEntries = [
      { mode: "on", evidence: { state: "visible_search_completed" } },
      { mode: "on", evidence: { state: "toggle_only" } },
      { mode: "on", evidence: { state: "cache_only" } },
      { mode: "off", evidence: { state: "visible_search_completed" } },
    ];
    for (const [idx, entry] of denomEntries.entries()) {
      const saved = await submitManualEvidence(db, denomOwner.id, manualInput(denomBrandId, {
        slotId: slotIds[idx],
        questionText: denomQuestions[idx].text,
        requestedNetworkMode: entry.mode,
        consumerSearchEvidence: entry.evidence,
      }), () => time, cache);
      assert.ok(saved.observation?.id);
    }
    // Slot 4: legacy observation with NULL consumer_search_evidence.
    await new EvidenceDao(db).insertObservation({
      id: randomUUID(),
      brandId: denomBrandId,
      ownerId: denomOwner.id,
      slotId: slotIds[4],
      attemptId: null,
      sourceMode: "consumer_ui",
      captureMethod: "manual",
      questionText: denomQuestions[4].text,
      answerText: "旧记录无搜索依据。",
      fingerprint: fingerprintAnswer(denomQuestions[4].text, "旧记录无搜索依据。"),
      capturedAt: time,
      region: "CN",
      targetRegion: "CN",
      observedRegion: "unknown",
      newSession: "unknown",
      productMode: "unknown",
      networkTrigger: "triggered",
      consumerSearchEvidence: null,
      language: "zh-CN",
      requestedNetworkMode: "on",
      entityVersion: 1,
      citationSetState: "complete",
      evidenceState: "complete",
      locatorRef: "legacy://slot-4",
      collectorId: "legacy-ops",
      missingReason: null,
      createdAt: time,
    });

    const overview = await readEvidenceOverview(db, denomOwner.id, { brandId: denomBrandId, sourceMode: "consumer_ui" }, cache);
    assert.equal(overview.searchEligibility.valid, 5);
    assert.equal(overview.searchEligibility.eligible, 1);
    assert.equal(overview.searchEligibility.searchDistribution.triggered, 1);
    assert.equal(overview.searchEligibility.searchDistribution.notTriggered, 0);
    assert.equal(overview.searchEligibility.searchDistribution.unknown, 4);
    assert.equal(overview.searchEligibility.ineligibleReasons.search_trigger_unknown, 2);
    assert.equal(overview.searchEligibility.ineligibleReasons.cache_substituted, 1);
    assert.equal(overview.searchEligibility.ineligibleReasons.policy_mismatch, 1);
    assert.equal(overview.eligibleCount, 1);
    assert.equal(overview.metrics.mentioned.consideredCount, 1);

    // 8) Under off protocol (search_required=false, search_policy='off'), off+visible_search_completed yields search_evidence_conflict.
    const conflictOwner = await createUser(db, "ConflictOwner");
    const conflictBrandId = randomUUID();
    await brands.insertBrand(conflictOwner.id, conflictBrandId, time);
    await brands.insertVersion(conflictBrandId, 1, brandFields, time);
    const conflictPromptSetId = randomUUID();
    const conflictClusterId = randomUUID();
    const conflictQ = {
      id: randomUUID(), clusterId: conflictClusterId, text: "关闭联网冲突核对题？",
      source: "manual", sourceNote: "", type: "discovery", stage: "awareness",
      region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: true,
    };
    await queryWithParameters(
      db,
      `INSERT INTO prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
       VALUES (?, ?, ?, 1, 1, 'CN', 'zh-CN', ?, ?)`,
      [conflictBrandId, conflictPromptSetId, conflictPromptSetId, JSON.stringify({
        clusters: [{ id: conflictClusterId, audience: "采购", intent: "选型", primaryPage: "", conversionAction: "" }],
        questions: [conflictQ],
      }), time],
    );
    const { slotIds: conflictSlots } = await seedConsumerRunWithProtocol(db, {
      ownerId: conflictOwner.id,
      brandId: conflictBrandId,
      promptSetId: conflictPromptSetId,
      questionIds: [conflictQ.id],
      searchRequired: false,
      searchPolicy: "off",
      requestedNetworkMode: "off",
    });
    const conflictSaved = await submitManualEvidence(db, conflictOwner.id, manualInput(conflictBrandId, {
      slotId: conflictSlots[0],
      questionText: conflictQ.text,
      requestedNetworkMode: "off",
      consumerSearchEvidence: { state: "visible_search_completed" },
    }), () => time, cache);
    assert.equal(conflictSaved.consumerSearchEvidence.reason, "off_visible_search_conflict");
    const conflictOverview = await readEvidenceOverview(db, conflictOwner.id, { brandId: conflictBrandId, sourceMode: "consumer_ui" }, cache);
    assert.equal(conflictOverview.searchEligibility.valid, 1);
    assert.equal(conflictOverview.searchEligibility.eligible, 0);
    assert.equal(conflictOverview.searchEligibility.searchDistribution.unknown, 1);
    assert.equal(conflictOverview.searchEligibility.ineligibleReasons.search_evidence_conflict, 1);
    assert.equal(conflictOverview.eligibleCount, 0);
  });
}
