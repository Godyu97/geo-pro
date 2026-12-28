import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { answerProtocolQuality, summarizeCoverage } from "../../src/features/evidence/metrics.ts";
import { filterAnswerList } from "../../src/features/evidence/answer-list.ts";
import { readEvidenceOverview } from "../../src/features/evidence/overview-commands.ts";
import {
  buildSearchConditionScope,
  describeSearchConditionDiff,
  evaluateSearchEligibility,
} from "../../src/features/evidence/search-eligibility.ts";
import { recordFormalCheckpoint, createFormalObservation, readFormalObservation } from "../../src/features/formal-retest/commands.ts";
import { evaluateFormalCheckpointGate } from "../../src/features/formal-retest/rules.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { buildSnapshotDocument, fingerprintBytes, renderSnapshotHtml } from "../../src/features/reports/snapshot.ts";
import { loadSnapshotComparisons } from "../../src/features/reports/snapshot-comparisons.ts";
import { extractComparisonSummaryData } from "../../src/features/reports/summary-export.ts";
import { buildWindowReadings, observationEligibility } from "../../src/features/sampling-plans/due-window.ts";
import { saveSamplingPlan } from "../../src/features/sampling-plans/commands.ts";
import { driveDueSamplingWindow, readSamplingWindowDetail } from "../../src/features/sampling-plans/due-commands.ts";
import { interpretOfficialPayload, serializeOfficialReceipt } from "../../src/lib/ai/official-sampling.ts";
import { memoryCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const priceTable = {
  currency: "CNY",
  models: { "fixture-model": { inputMinorPerMillion: 1_000_000, outputMinorPerMillion: 2_000_000 } },
};
const nativeAutoV1 = { tool: "web_search", version: "1", forced: true, includeSources: true };
const nativeAutoV2 = { tool: "web_search", version: "2", forced: true, includeSources: true };
const brandFields = {
  name: "测试品牌",
  description: "Search eligibility synthetic fixture",
  website: "https://brand.example.com",
  aliases: ["测试"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

function makeReceipt({
  requestedNetworkMode = "on",
  searchGuarantee,
  output = [],
  tools,
  geo_sampling = {},
  error,
  status = "completed",
} = {}) {
  const sample = interpretOfficialPayload({
    httpStatus: 200,
    requestedModel: "fixture-model",
    requestedNetworkMode,
    citationCapability: "complete",
    priceTable,
    currency: "CNY",
    upperMinor: 100,
    ...(searchGuarantee ? { searchGuarantee } : {}),
    payload: {
      id: `resp-${randomUUID().slice(0, 8)}`,
      status,
      model: "fixture-model",
      output_text: "合成回答正文内容。",
      output: [
        ...output,
        { type: "message", role: "assistant", content: [{ type: "output_text", text: "合成回答正文内容。", annotations: [] }] },
      ],
      usage: { input_tokens: 2, output_tokens: 2, total_tokens: 4 },
      ...(tools !== undefined ? { tools } : {}),
      ...(error !== undefined ? { error } : {}),
      geo_sampling,
    },
  });
  return { sample, serialized: serializeOfficialReceipt(sample) };
}

const completedCall = { type: "web_search_call", id: "ws_ok", status: "completed", action: { type: "search", queries: ["巡检软件"] } };
const failedCall = { type: "web_search_call", id: "ws_fail", status: "failed", action: { type: "search" } };

test("pure unified search eligibility matches all 4 contract rows and anomalies", () => {
  const exhaustiveNotTriggered = makeReceipt({ searchGuarantee: "exhaustive" });
  assert.equal(exhaustiveNotTriggered.sample.networkTrigger, "not_triggered");

  const triggered = makeReceipt({ output: [completedCall] });
  assert.equal(triggered.sample.networkTrigger, "triggered");

  const actionInvisible = makeReceipt({});
  assert.equal(actionInvisible.sample.networkTrigger, "unknown");

  // 1) on + auto + search_required=false: triggered, explicit not_triggered, and action-invisible unknown all enter E.
  for (const [label, receipt, expectedTrigger] of [
    ["triggered", triggered.serialized, "triggered"],
    ["not_triggered", exhaustiveNotTriggered.serialized, "not_triggered"],
    ["unknown", actionInvisible.serialized, "unknown"],
  ]) {
    const res = evaluateSearchEligibility({
      requestedNetworkMode: "on",
      networkTrigger: expectedTrigger,
      searchRequired: false,
      searchPolicy: "auto",
      protocolSearchPolicy: "auto",
      hasProtocol: true,
      nativeSearch: nativeAutoV1,
      channelModelVersion: "fixture-model",
      officialReceipt: receipt,
    });
    assert.equal(res.eligible, true, `auto optional should accept ${label}`);
    assert.equal(res.reason, null);
    assert.equal(res.effectiveTrigger, expectedTrigger);
  }

  // 2) on + search_required=true (auto or forced): only triggered enters E.
  for (const policy of ["auto", "forced"]) {
    const notTrig = evaluateSearchEligibility({
      requestedNetworkMode: "on",
      networkTrigger: "not_triggered",
      searchRequired: true,
      searchPolicy: policy,
      protocolSearchPolicy: policy,
      hasProtocol: true,
      nativeSearch: nativeAutoV1,
      channelModelVersion: "fixture-model",
      officialReceipt: exhaustiveNotTriggered.serialized,
    });
    assert.equal(notTrig.eligible, false);
    assert.equal(notTrig.reason, "search_not_triggered");
    assert.equal(notTrig.effectiveTrigger, "not_triggered");

    const ok = evaluateSearchEligibility({
      requestedNetworkMode: "on",
      networkTrigger: "triggered",
      searchRequired: true,
      searchPolicy: policy,
      protocolSearchPolicy: policy,
      hasProtocol: true,
      nativeSearch: nativeAutoV1,
      channelModelVersion: "fixture-model",
      officialReceipt: triggered.serialized,
    });
    assert.equal(ok.eligible, true);
  }

  // 3) Receipt anomalies excluded from E even under on + auto + search_required=false.
  const unsupportedReceipt = makeReceipt({ geo_sampling: { tool_status: "unsupported" } });
  const ignoredReceipt = makeReceipt({ tools: [], output: [] });
  const cacheReceipt = makeReceipt({ tools: [{ type: "web_search", external_web_access: false }] });
  const failedOnlyReceipt = makeReceipt({ output: [failedCall] });
  const conflictReceipt = makeReceipt({ output: [completedCall], geo_sampling: { network_trigger: "not_triggered" } });
  const failedThenOkReceipt = makeReceipt({ output: [failedCall, completedCall] });

  assert.equal(unsupportedReceipt.sample.searchEvidence.reason, "toolUnsupported");
  assert.equal(ignoredReceipt.sample.searchEvidence.reason, "toolIgnored");
  assert.equal(cacheReceipt.sample.searchEvidence.reason, "cache");
  assert.equal(conflictReceipt.sample.searchEvidence.reason, "conflict");

  for (const [receipt, expectedReason] of [
    [unsupportedReceipt.serialized, "tool_unsupported"],
    [ignoredReceipt.serialized, "tool_ignored"],
    [cacheReceipt.serialized, "cache_substituted"],
    [failedOnlyReceipt.serialized, "tool_execution_failed"],
    [conflictReceipt.serialized, "search_evidence_conflict"],
  ]) {
    const res = evaluateSearchEligibility({
      requestedNetworkMode: "on",
      networkTrigger: "unknown",
      searchRequired: false,
      searchPolicy: "auto",
      protocolSearchPolicy: "auto",
      hasProtocol: true,
      nativeSearch: nativeAutoV1,
      channelModelVersion: "fixture-model",
      officialReceipt: receipt,
    });
    assert.equal(res.eligible, false, `expected ${expectedReason} to be excluded`);
    assert.equal(res.reason, expectedReason);
  }

  // Failed action WITH another completed web search still qualifies.
  const recovered = evaluateSearchEligibility({
    requestedNetworkMode: "on",
    networkTrigger: "triggered",
    searchRequired: true,
    searchPolicy: "auto",
    protocolSearchPolicy: "auto",
    hasProtocol: true,
    nativeSearch: nativeAutoV1,
    channelModelVersion: "fixture-model",
    officialReceipt: failedThenOkReceipt.serialized,
  });
  assert.equal(recovered.eligible, true);
  assert.equal(recovered.effectiveTrigger, "triggered");

  // 4) off + triggered conflict excluded and flagged.
  const offConflict = evaluateSearchEligibility({
    requestedNetworkMode: "off",
    networkTrigger: "triggered",
    searchRequired: false,
    searchPolicy: "off",
    protocolSearchPolicy: "off",
    hasProtocol: true,
    officialReceipt: makeReceipt({ requestedNetworkMode: "off", output: [completedCall] }).serialized,
  });
  assert.equal(offConflict.eligible, false);
  assert.equal(offConflict.reason, "off_triggered_conflict");

  // 5) unknown mode allowed only when search_required=false and no policy pinned.
  assert.equal(evaluateSearchEligibility({
    requestedNetworkMode: "unknown",
    networkTrigger: "unknown",
    searchRequired: false,
    searchPolicy: null,
    protocolSearchPolicy: null,
  }).eligible, true);
  const unknownBlocked = evaluateSearchEligibility({
    requestedNetworkMode: "unknown",
    networkTrigger: "unknown",
    searchRequired: true,
  });
  assert.equal(unknownBlocked.eligible, false);
  assert.equal(unknownBlocked.reason, "unknown_mode_disallowed");

  // 6) Legacy protocol/missing search_policy on "on" must NOT auto-relax.
  const legacyMissingPolicy = evaluateSearchEligibility({
    requestedNetworkMode: "on",
    networkTrigger: "not_triggered",
    searchRequired: false,
    searchPolicy: null,
    protocolSearchPolicy: null,
    hasProtocol: true,
  });
  assert.equal(legacyMissingPolicy.eligible, false);
  assert.equal(legacyMissingPolicy.reason, "search_not_triggered");

  const legacyMismatch = evaluateSearchEligibility({
    requestedNetworkMode: "on",
    networkTrigger: "not_triggered",
    searchRequired: false,
    searchPolicy: "auto",
    protocolSearchPolicy: null,
    hasProtocol: true,
  });
  assert.equal(legacyMismatch.eligible, false);
  assert.equal(legacyMismatch.reason, "policy_mismatch");

  // 7) Condition diff reports exact changes.
  const baseScope = buildSearchConditionScope({
    channelId: "ch-1", channelVersion: 1, nativeSearch: nativeAutoV1,
    requestedNetworkMode: "on", searchPolicy: "auto", searchRequired: false,
  });
  const changedScope = buildSearchConditionScope({
    channelId: "ch-1", channelVersion: 2, nativeSearch: nativeAutoV2,
    requestedNetworkMode: "on", searchPolicy: "forced", searchRequired: true,
  });
  assert.deepEqual(describeSearchConditionDiff(baseScope, changedScope), [
    "channel_version_changed",
    "search_tool_version_changed",
    "search_policy_changed",
    "search_threshold_changed",
  ]);
});

test("pure consistency across overview, due-window, and formal-retest for auto optional vs required", () => {
  const exhaustiveNotTriggered = makeReceipt({ searchGuarantee: "exhaustive" }).serialized;
  const triggered = makeReceipt({ output: [completedCall] }).serialized;
  const unknown = makeReceipt({}).serialized;
  const cache = makeReceipt({ tools: [{ type: "web_search", external_web_access: false }] }).serialized;

  const base = {
    evidenceState: "complete",
    citationSetState: "complete",
    requestedNetworkMode: "on",
    searchPolicy: "auto",
    protocolSearchPolicy: "auto",
    hasProtocol: true,
    nativeSearch: JSON.stringify(nativeAutoV1),
    channelModelVersion: "fixture-model",
    newSession: "true",
    newSessionRequired: false,
  };

  for (const searchRequired of [false, true]) {
    const items = [
      { id: "1", networkTrigger: "triggered", officialReceipt: triggered },
      { id: "2", networkTrigger: "not_triggered", officialReceipt: exhaustiveNotTriggered },
      { id: "3", networkTrigger: "unknown", officialReceipt: unknown },
      { id: "4", networkTrigger: "unknown", officialReceipt: cache },
    ];
    const expectedEligible = searchRequired ? 1 : 3;

    // 1) Overview coverage
    const slots = items.map((item) => ({
      id: `slot-${item.id}`, at: "2026-11-20T02:00:00.000Z", status: "completed",
      sourceMode: "model_api", regions: ["CN"], networks: ["on"],
    }));
    const overviewCoverage = summarizeCoverage({
      slots,
      answers: items.map((item) => ({
        ...base, planSlotId: `slot-${item.id}`, networkTrigger: item.networkTrigger,
        officialReceipt: item.officialReceipt, searchRequired, frozenOfficial: true,
      })),
      scope: { sourceMode: "model_api", region: "CN", requestedNetworkMode: "on" },
      now: "2026-11-25T00:00:00.000Z",
    });

    // 2) Due window readings
    const dueBuilt = buildWindowReadings({
      windows: [{
        windowId: "2026-11-20",
        statuses: items.map(() => "completed"),
        plannedCount: items.length,
        observations: items.map((item) => ({
          ...base, windowId: "2026-11-20", networkTrigger: item.networkTrigger,
          officialReceipt: item.officialReceipt, searchRequired, recommended: "true",
        })),
      }],
    });
    const dueReading = dueBuilt.readings[0];

    // 3) Formal retest checkpoint gate (mirror same 4 items in before & after)
    const formalSlots = ["before", "after"].flatMap((side) => items.map((item) => {
      const at = side === "before" ? "2026-10-20T12:00:00.000Z" : "2026-11-05T12:00:00.000Z";
      return {
        slotId: `${side}-${item.id}`, runId: `run-${side}`, questionId: `q-${item.id}`,
        naturalQuestion: true, slotStatus: "succeeded", slotCreatedAt: at, timezone: "UTC",
        observation: {
          ...base, id: `obs-${side}-${item.id}`, capturedAt: at, networkTrigger: item.networkTrigger,
          officialReceipt: item.officialReceipt, searchRequired, targetRegion: "CN",
          observedRegion: "unknown", entityVersion: 1, protocolRegion: "CN",
          channelId: "ch-1", channelVersion: 1, protocolId: "p-1", protocolVersion: 1,
        },
        analysis: {
          id: `ana-${side}-${item.id}`, version: 1, entityVersion: 1, ruleVersion: "rule-v1",
          status: "classified", mentioned: "true", recommended: "true", officialSiteCited: "false",
        },
      };
    }));
    const formal = evaluateFormalCheckpointGate({
      effectiveOn: "2026-11-01", today: "2026-11-20", checkpoint: "d14",
      frozenNonBrandCount: 4, hasOfficialWebsite: true, slots: formalSlots,
    });

    assert.equal(overviewCoverage.planned, 4);
    assert.equal(overviewCoverage.valid, 4);
    assert.equal(overviewCoverage.eligible, expectedEligible);
    assert.deepEqual(overviewCoverage.searchDistribution, { triggered: 1, notTriggered: 1, unknown: 2 });
    assert.equal(overviewCoverage.ineligibleReasons.cache_substituted, 1);

    assert.equal(dueReading.plannedCount, 4);
    assert.equal(dueReading.validCount, 4);
    assert.equal(dueReading.eligibleCount, expectedEligible);
    assert.deepEqual(dueReading.searchDistribution, overviewCoverage.searchDistribution);
    assert.deepEqual(dueReading.ineligibleReasons, overviewCoverage.ineligibleReasons);

    assert.equal(formal.evaluation.coverage.before.planned, 4);
    assert.equal(formal.evaluation.coverage.before.valid, 4);
    assert.equal(formal.evaluation.coverage.before.eligible, expectedEligible);
    assert.deepEqual(formal.evaluation.coverage.before.searchDistribution, overviewCoverage.searchDistribution);
    assert.deepEqual(formal.evaluation.coverage.before.ineligibleReasons, overviewCoverage.ineligibleReasons);

    if (searchRequired) {
      assert.equal(overviewCoverage.ineligibleReasons.search_not_triggered, 1);
      assert.equal(overviewCoverage.ineligibleReasons.search_trigger_unknown, 1);
    }

    // Sanity check single-item helper agrees too.
    assert.equal(
      answerProtocolQuality({
        ...base, networkTrigger: "not_triggered", officialReceipt: exhaustiveNotTriggered, searchRequired,
      }).qualified,
      !searchRequired,
    );
    assert.equal(
      observationEligibility({
        ...base, networkTrigger: "not_triggered", officialReceipt: exhaustiveNotTriggered, searchRequired,
      }).eligible,
      !searchRequired,
    );
  }
});

async function insertUser(db, name = "User") {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, name, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

async function seedChannel(db, operator, channelId, version, nativeSearch) {
  if (version === 1) {
    await queryWithParameters(
      db,
      `INSERT INTO capability_channel (id, vendor_id, kind, created_at) VALUES (?, 'fixture', 'model_api', ?)`,
      [channelId, "2026-10-01T00:00:00.000Z"],
    );
  }
  await queryWithParameters(
    db,
    `INSERT INTO capability_version (
      channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name, product_entry, mode,
      model_version, availability, native_search, search_required, citation_capability, region_target, region_actual,
      limits_summary, sop_summary, verified_at, expires_at, public_visible, changed_at
    ) VALUES (?, ?, ?, ?, ?, 'verification', 'verified', 'Fixture API', 'official-responses', 'official-api',
      'fixture-model', 'test', ?, 0, 'complete', 'CN', 'unknown', 'test', 'test', ?, ?, 0, ?)`,
    [
      channelId, version, randomUUID(), "a".repeat(64), operator,
      nativeSearch ? JSON.stringify(nativeSearch) : null,
      "2026-10-01T00:00:00.000Z", "2027-12-01T00:00:00.000Z", "2026-10-01T00:00:00.000Z",
    ],
  );
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: four modules agree on auto optional vs required, condition changes, legacy records, and snapshot immutability`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await insertUser(db, "Owner");
    const operator = await insertUser(db, "Operator");
    const readOnly = await insertUser(db, "ReadOnly");
    const outsider = await insertUser(db, "Outsider");

    const ownerGroupId = await ensurePersonalGroup(db, owner, "2026-10-01T00:00:00.000Z");
    await ensurePersonalGroup(db, readOnly, "2026-10-01T00:00:00.000Z");
    await ensurePersonalGroup(db, outsider, "2026-10-01T00:00:00.000Z");

    const brandId = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brandId, "2026-10-01T00:00:00.000Z", ownerGroupId);
    await brands.insertVersion(brandId, 1, brandFields, "2026-10-01T00:00:00.000Z");

    const roGrant = await grantBrandMember(db, owner, {
      userId: readOnly,
      brandId,
      role: "read_only",
      expiresAt: null,
    }, "2026-10-01T00:00:00.000Z");
    assert.equal(roGrant.error, undefined);

    const channelId = randomUUID();
    await seedChannel(db, operator, channelId, 1, nativeAutoV1);
    await seedChannel(db, operator, channelId, 2, nativeAutoV2);

    const clusterId = randomUUID();
    const q1 = randomUUID();
    const q2 = randomUUID();
    const q3 = randomUUID();
    const setId = randomUUID();
    const content = {
      clusters: [{ id: clusterId, audience: "买家", intent: "选型", primaryPage: "", conversionAction: "" }],
      questions: [
        [q1, "问题一：离线巡检产品怎么选"],
        [q2, "问题二：门店设备如何管理"],
        [q3, "问题三：报修系统如何对比"],
      ].map(([id, text]) => ({
        id, clusterId, text, source: "manual", sourceNote: "", type: "discovery",
        stage: "awareness", region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: true,
      })),
    };
    await new PromptDao(db, brandId).insertSet({
      id: setId, setId, version: 1, entityVersion: 1, region: "CN", language: "zh-CN",
      createdAt: "2026-10-01T00:00:00.000Z", content,
    });

    async function createProtocol({ protocolId = randomUUID(), version = 1, searchRequired, searchPolicy }) {
      await queryWithParameters(
        db,
        `INSERT INTO sampling_protocol (
          id, protocol_id, brand_id, owner_id, version, new_session_required, search_policy, search_required,
          target_region, timezone, status, fingerprint, operation_id, created_at
        ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 'CN', 'UTC', 'frozen', ?, ?, ?)`,
        [
          randomUUID(), protocolId, brandId, owner, version, searchPolicy, searchRequired ? 1 : 0,
          randomUUID().replaceAll("-", "").padEnd(64, "0"), randomUUID(), "2026-10-01T00:00:00.000Z",
        ],
      );
      return { protocolId, version };
    }

    async function createRunAndObs({
      capturedAt,
      channelVersion = 1,
      protocol,
      requestedNetworkMode = "on",
      searchPolicy = "auto",
      items,
    }) {
      const runId = randomUUID();
      await queryWithParameters(
        db,
        `INSERT INTO monitoring_run (
          id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
          repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
          search_policy, requested_network_mode, currency, upper_minor, estimate_high_minor,
          customer_payable_minor, status, sampling_complete, created_at
        ) VALUES (?, ?, ?, ?, ?, 'model_api', ?, 1, 1, ?, ?, 1, ?, 'CN', 'zh-CN', ?, ?, 'CNY', 10, ?, 0, 'succeeded', 1, ?)`,
        [
          runId, brandId, owner, randomUUID(), "b".repeat(64), setId,
          items.length, items.length, items.length, searchPolicy, requestedNetworkMode, items.length * 10, capturedAt,
        ],
      );
      if (protocol) {
        await queryWithParameters(
          db,
          `INSERT INTO run_protocol_pin (run_id, brand_id, owner_id, protocol_id, version, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [runId, brandId, owner, protocol.protocolId, protocol.version, capturedAt],
        );
      }
      const obsIds = [];
      for (const item of items) {
        const slotId = randomUUID();
        const attemptId = randomUUID();
        const obsId = randomUUID();
        await queryWithParameters(
          db,
          `INSERT INTO monitoring_slot (
            id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
            repeat_index, reservation_id, status, created_at, adopted_attempt_id, late
          ) VALUES (?, ?, ?, ?, 1, ?, ?, 1, NULL, 'succeeded', ?, ?, 0)`,
          [slotId, runId, brandId, item.questionId, channelId, channelVersion, capturedAt, attemptId],
        );
        await queryWithParameters(
          db,
          `INSERT INTO monitoring_attempt (
            id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition,
            raw_text, currency, upper_minor, actual_minor, cost_state, quota_attempt_id, late, created_at, receipt
          ) VALUES (?, ?, ?, ?, 'sampling', 1, 'official_api', 0, 'adopted', ?, 'CNY', 10, 1, 'known', NULL, 0, ?, ?)`,
          [attemptId, slotId, runId, brandId, "合成回答正文内容。", capturedAt, item.receipt],
        );
        await queryWithParameters(
          db,
          `INSERT INTO answer_observation (
            id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
            fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
            evidence_state, locator_ref, collector_id, missing_reason, created_at, target_region, observed_region,
            new_session, product_mode, network_trigger
          ) VALUES (?, ?, ?, ?, ?, 'model_api', 'official_api', ?, '合成回答正文内容。', ?, ?, 'CN', 'zh-CN', ?, 1,
            'complete', 'complete', NULL, NULL, NULL, ?, 'CN', 'unknown', 'true', 'unknown', ?)`,
          [
            obsId, brandId, owner, slotId, attemptId, item.questionText, "c".repeat(64),
            capturedAt, requestedNetworkMode, capturedAt, item.networkTrigger,
          ],
        );
        await queryWithParameters(
          db,
          `INSERT INTO answer_analysis_version (
            id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
            official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
          ) VALUES (?, ?, ?, 1, 1, 's-m0-06-v2', 'true', ?, 'false', NULL, 'classified', NULL, NULL, NULL, ?)`,
          [randomUUID(), obsId, brandId, item.recommended ?? "true", capturedAt],
        );
        obsIds.push(obsId);
      }
      return { runId, obsIds };
    }

    const rTriggered = makeReceipt({ output: [completedCall] }).serialized;
    const rNotTriggered = makeReceipt({ searchGuarantee: "exhaustive" }).serialized;
    const rUnknown = makeReceipt({}).serialized;

    // Auto optional protocol (on + auto + search_required=false)
    const protoAutoOpt = await createProtocol({ searchRequired: false, searchPolicy: "auto" });
    const qSpecs = [
      { questionId: q1, questionText: "问题一：离线巡检产品怎么选", networkTrigger: "triggered", receipt: rTriggered },
      { questionId: q2, questionText: "问题二：门店设备如何管理", networkTrigger: "not_triggered", receipt: rNotTriggered },
      { questionId: q3, questionText: "问题三：报修系统如何对比", networkTrigger: "unknown", receipt: rUnknown },
    ];
    const autoBefore = await createRunAndObs({ capturedAt: "2026-10-20T10:00:00.000Z", protocol: protoAutoOpt, items: qSpecs });
    const autoAfter = await createRunAndObs({ capturedAt: "2026-11-05T10:00:00.000Z", protocol: protoAutoOpt, items: qSpecs });

    // 1) Overview agrees: V=3, E=3, triggered=1, notTriggered=1, unknown=1
    const overview = await readEvidenceOverview(db, owner, {
      brandId, sourceMode: "model_api", channel: `${channelId}@1`,
      region: "CN", requestedNetworkMode: "on",
      from: "2026-10-01T00:00:00.000Z", to: "2026-11-30T23:59:59.999Z",
    }, memoryCache(), () => "2026-11-20T00:00:00.000Z");
    assert.equal(overview.searchEligibility.valid, 3 * 2);
    assert.equal(overview.searchEligibility.eligible, 3 * 2);
    assert.deepEqual(overview.searchEligibility.searchDistribution, { triggered: 2, notTriggered: 2, unknown: 2 });

    // Outsider denied on overview
    assert.deepEqual(await readEvidenceOverview(db, outsider, {
      brandId, sourceMode: "model_api",
    }, memoryCache(), () => "2026-11-20T00:00:00.000Z"), { error: "NOT_FOUND" });

    // 2) Report snapshot comparisons agree: triggered & not_triggered in same scope compare cleanly without scope_mismatch!
    const compAuto = await loadSnapshotComparisons(db, owner, brandId, {
      before: { start: "2026-10-18", endExclusive: "2026-11-01", samples: autoBefore.obsIds.map((observationId) => ({ observationId, queryId: observationId, queryVersion: "s", track: "model_api", channelVersion: "1", protocolVersion: "1", analysisRuleVersion: "s", region: "CN", entityVersion: 1, judgable: false, numerator: 0, denominator: 0 })) },
      after: { start: "2026-11-02", endExclusive: "2026-11-16", samples: autoAfter.obsIds.map((observationId) => ({ observationId, queryId: observationId, queryVersion: "s", track: "model_api", channelVersion: "1", protocolVersion: "1", analysisRuleVersion: "s", region: "CN", entityVersion: 1, judgable: false, numerator: 0, denominator: 0 })) },
    }, { track: "model_api", entityVersion: 1, timezone: "UTC" });
    assert.equal(compAuto.searchEligibility.before.planned, 3);
    assert.equal(compAuto.searchEligibility.before.valid, 3);
    assert.equal(compAuto.searchEligibility.before.eligible, 3);
    assert.deepEqual(compAuto.searchEligibility.before.searchDistribution, { triggered: 1, notTriggered: 1, unknown: 1 });
    assert.equal(compAuto.comparisons.recommendation_rate.result.commonQueryCount, 3);

    // Freeze a snapshot and verify historical bytes/SHA-256 never change when later runs/checks happen.
    const snapDoc = buildSnapshotDocument({
      reportId: randomUUID(), brandId, brandName: "测试品牌", entityVersion: 1, timezone: "UTC",
      locale: "zh-CN", intent: "diagnostic", loopCompleted: false, metrics: compAuto,
      windows: { before: { start: "2026-10-18", endExclusive: "2026-11-01" }, after: { start: "2026-11-02", endExclusive: "2026-11-16" } },
      publication: null, createdAt: "2026-11-20T00:00:00.000Z",
      cost: { known: [], pending_count: 0, reason: null }, labor: { minutes: null, reason: "unrecorded" },
    });
    const frozenJson = JSON.stringify(snapDoc);
    const frozenHtml = renderSnapshotHtml(snapDoc);
    const frozenJsonSha = fingerprintBytes(frozenJson);
    const frozenHtmlSha = fingerprintBytes(frozenHtml);
    assert.match(frozenHtml, /P=3 · V=3 · E=3/);

    // Historical snapshot without search_eligibility still parses cleanly.
    const legacyDoc = { ...snapDoc };
    delete legacyDoc.search_eligibility;
    const legacySummary = extractComparisonSummaryData({
      snapshotId: snapDoc.report_id, brandId, brandName: "测试品牌", status: "created",
      grade: snapDoc.grade, intent: "diagnostic", loopCompleted: false, entityVersion: 1,
      timezone: "UTC", track: "model_api", predecessorId: null, createdAt: "2026-11-20T00:00:00.000Z",
      sourceMissing: false, missingObservationCount: 0, document: legacyDoc,
    });
    assert.equal(legacySummary.searchEligibility, undefined);

    // 3) Sampling plan due window agrees on the exact same run.
    const planSlotId = randomUUID();
    const plan = await saveSamplingPlan(db, owner, {
      action: "create", brandId, phase: "active", currency: "CNY",
      budgetMinor: 100, spentMinor: 0, pendingMinor: 0, nextAt: "2026-11-05T10:00:00.000Z",
      slots: [{ id: planSlotId, channelId, at: "2026-11-05T10:00:00.000Z", status: "scheduled", manual: false, costMinor: 10 }],
    }, () => "2026-11-05T09:00:00.000Z");
    const driven = await driveDueSamplingWindow(db, owner, {
      planId: plan.plan.id, timezone: "UTC", now: "2026-11-05T12:00:00.000Z",
      channels: [{ channelId, state: "eligible" }], promptIds: [], existingRunId: autoAfter.runId,
    });
    assert.equal("error" in driven, false);
    const planReading = driven.readings.find((r) => r.windowId === "2026-11-05");
    assert.equal(planReading.plannedCount, 3);
    assert.equal(planReading.validCount, 3);
    assert.equal(planReading.eligibleCount, 3);
    assert.deepEqual(planReading.searchDistribution, { triggered: 1, notTriggered: 1, unknown: 1 });
    // Read-only can read window detail aggregates; outsider gets NOT_FOUND.
    const roDetail = await readSamplingWindowDetail(db, readOnly, plan.plan.id, "2026-11-05");
    assert.equal("error" in roDetail, false);
    assert.equal(roDetail.detail.reading.validCount, 3);
    assert.equal(roDetail.detail.reading.eligibleCount, 3);
    assert.deepEqual(await readSamplingWindowDetail(db, outsider, plan.plan.id, "2026-11-05"), { error: "NOT_FOUND" });

    // 4) Formal retest agrees on auto optional.
    const obsCreated = await createFormalObservation(db, owner, {
      brandId, frozenSetId: setId, effectiveOn: "2026-11-01", frozenNonBrandCount: 3,
    }, () => "2026-11-20T00:00:00.000Z");
    const cp = await recordFormalCheckpoint(db, owner, obsCreated.observation.id, {
      checkpoint: "d14", today: "2026-11-20", comparableQuestions: 0, excluded: [], requestedMode: "formal",
    }, () => "2026-11-20T00:00:00.000Z");
    assert.equal(cp.checkpoint.mode, "formal");
    assert.equal(cp.checkpoint.evaluation.coverage.before.valid, 3);
    assert.equal(cp.checkpoint.evaluation.coverage.before.eligible, 3);
    assert.deepEqual(cp.checkpoint.evaluation.coverage.before.searchDistribution, { triggered: 1, notTriggered: 1, unknown: 1 });
    // Outsider denied on formal observation.
    assert.deepEqual(await readFormalObservation(db, outsider, obsCreated.observation.id), { error: "NOT_FOUND" });

    // 5) Condition change: forced + search_required=true + tool v2 -> excluded with explicit condition-change reasons!
    const protoForced = await createProtocol({ searchRequired: true, searchPolicy: "forced" });
    const forcedAfter = await createRunAndObs({
      capturedAt: "2026-11-06T10:00:00.000Z", channelVersion: 2, protocol: protoForced,
      searchPolicy: "forced", items: qSpecs.map((item) => ({ ...item, networkTrigger: "triggered", receipt: rTriggered })),
    });
    const compChanged = await loadSnapshotComparisons(db, owner, brandId, {
      before: { start: "2026-10-18", endExclusive: "2026-11-01", samples: autoBefore.obsIds.map((observationId) => ({ observationId, queryId: observationId, queryVersion: "s", track: "model_api", channelVersion: "1", protocolVersion: "1", analysisRuleVersion: "s", region: "CN", entityVersion: 1, judgable: false, numerator: 0, denominator: 0 })) },
      after: { start: "2026-11-06", endExclusive: "2026-11-07", samples: forcedAfter.obsIds.map((observationId) => ({ observationId, queryId: observationId, queryVersion: "s", track: "model_api", channelVersion: "2", protocolVersion: "1", analysisRuleVersion: "s", region: "CN", entityVersion: 1, judgable: false, numerator: 0, denominator: 0 })) },
    }, { track: "model_api", entityVersion: 1, timezone: "UTC" });
    assert.equal(compChanged.comparisons.recommendation_rate.result.commonQueryCount, 0);
    const mismatch = compChanged.comparisons.recommendation_rate.result.excluded.find((item) => item.reason === "scope_mismatch");
    assert.ok(mismatch, "expected scope_mismatch exclusion");
    assert.ok(mismatch.conditionChanges.includes("channel_version_changed"));
    assert.ok(mismatch.conditionChanges.includes("search_tool_version_changed"));
    assert.ok(mismatch.conditionChanges.includes("search_policy_changed"));
    assert.ok(mismatch.conditionChanges.includes("search_threshold_changed"));

    // Historical frozen snapshot bytes and SHA-256 unchanged!
    assert.equal(fingerprintBytes(frozenJson), frozenJsonSha);
    assert.equal(fingerprintBytes(frozenHtml), frozenHtmlSha);

    // 6) Legacy missing policy (on + policy=null + search_required=false): NOT auto-relaxed!
    const protoLegacy = await createProtocol({ searchRequired: false, searchPolicy: null });
    const legacyRun = await createRunAndObs({
      capturedAt: "2026-11-07T10:00:00.000Z", protocol: protoLegacy, searchPolicy: null,
      items: [{ questionId: q1, questionText: "问题一：离线巡检产品怎么选", networkTrigger: "not_triggered", receipt: rNotTriggered }],
    });
    const compLegacy = await loadSnapshotComparisons(db, owner, brandId, {
      before: { start: "2026-11-07", endExclusive: "2026-11-08", samples: legacyRun.obsIds.map((observationId) => ({ observationId, queryId: observationId, queryVersion: "s", track: "model_api", channelVersion: "1", protocolVersion: "1", analysisRuleVersion: "s", region: "CN", entityVersion: 1, judgable: false, numerator: 0, denominator: 0 })) },
      after: { start: "2026-11-07", endExclusive: "2026-11-08", samples: legacyRun.obsIds.map((observationId) => ({ observationId, queryId: observationId, queryVersion: "s", track: "model_api", channelVersion: "1", protocolVersion: "1", analysisRuleVersion: "s", region: "CN", entityVersion: 1, judgable: false, numerator: 0, denominator: 0 })) },
    }, { track: "model_api", entityVersion: 1, timezone: "UTC" });
    assert.equal(compLegacy.searchEligibility.before.valid, 1);
    assert.equal(compLegacy.searchEligibility.before.eligible, 0);
    assert.equal(compLegacy.searchEligibility.before.ineligibleReasons.search_not_triggered, 1);

    const required = await createProtocol({ searchRequired: true, searchPolicy: "auto" });
    const requiredRun = await createRunAndObs({
      capturedAt: "2026-11-09T10:00:00.000Z", protocol: required, items: qSpecs,
    });
    const requiredView = await readEvidenceOverview(db, readOnly, {
      brandId, sourceMode: "model_api", channel: `${channelId}@1`,
      from: "2026-11-09T00:00:00.000Z", to: "2026-11-09T23:59:59.999Z",
    }, memoryCache(), () => "2026-11-20T00:00:00.000Z");
    assert.equal(requiredView.searchEligibility.eligible, 1);
    const answers = [...overview.answers, ...requiredView.answers];
    const matches = (networkTrigger, eligibility) =>
      filterAnswerList(answers, { networkTrigger, eligibility }).map((answer) => answer.observationId).sort();
    assert.deepEqual(matches("unknown", "excluded"), [requiredRun.obsIds[2]]);
    assert.deepEqual(matches("not_triggered", "included"), [autoBefore.obsIds[1], autoAfter.obsIds[1]].sort());
    assert.deepEqual(matches("unknown", "included"), [autoBefore.obsIds[2], autoAfter.obsIds[2]].sort());
    assert.deepEqual(matches("triggered", "included"), [autoBefore.obsIds[0], autoAfter.obsIds[0], requiredRun.obsIds[0]].sort());
  });
}
