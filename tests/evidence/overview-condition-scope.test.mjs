import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { reviseAnalysis } from "../../src/features/evidence/commands.ts";
import { EvidenceDao, overviewPlanLinkQuery, scopedObservationQuery } from "../../src/features/evidence/dao.ts";
import { invalidateEvidenceOverview, overviewCacheIdentity, readOverviewCache } from "../../src/features/evidence/overview-cache.ts";
import { readEvidenceAnswerList, readEvidenceOverview } from "../../src/features/evidence/overview-commands.ts";
import { overviewScopeForReturn, overviewScopeFromSearch, overviewScopeQuery } from "../../src/features/evidence/overview-contracts.ts";
import { readWorkspaceHome } from "../../src/features/evidence/workspace-home.ts";
import { buildSnapshotDocument, fingerprintBytes, renderSnapshotHtml } from "../../src/features/reports/snapshot.ts";
import { loadSnapshotComparisons } from "../../src/features/reports/snapshot-comparisons.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { interpretOfficialPayload, serializeOfficialReceipt } from "../../src/lib/ai/official-sampling.ts";
import { memoryCache, openCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-11-25T12:00:00.000Z";
const day = "2026-11-20T08:00:00.000Z";
const clock = () => now;
const brandFields = {
  name: "策略分离测试品牌",
  description: "Synthetic brand for Issue #380 condition scope",
  website: "https://cond-scope.example.com",
  aliases: ["策略分离"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};
const priceTable = {
  currency: "CNY",
  models: { "fixture-model": { inputMinorPerMillion: 1_000_000, outputMinorPerMillion: 2_000_000 } },
};
const nativeProfile = { tool: "web_search", version: "1", forced: true, includeSources: true };
const completedCall = { type: "web_search_call", id: "ws_ok", status: "completed", action: { type: "search", queries: ["测试"] } };

function sha(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function makeReceipt({ searchGuarantee, output = [] } = {}) {
  const sample = interpretOfficialPayload({
    httpStatus: 200,
    requestedModel: "fixture-model",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable,
    currency: "CNY",
    upperMinor: 100,
    ...(searchGuarantee ? { searchGuarantee } : {}),
    payload: {
      id: `resp-${randomUUID().slice(0, 8)}`,
      status: "completed",
      model: "fixture-model",
      output_text: "合成回答正文。",
      output: [
        ...output,
        { type: "message", role: "assistant", content: [{ type: "output_text", text: "合成回答正文。", annotations: [] }] },
      ],
      usage: { input_tokens: 2, output_tokens: 2, total_tokens: 4 },
      geo_sampling: {},
    },
  });
  return { trigger: sample.networkTrigger, receipt: serializeOfficialReceipt(sample) };
}

function counting(db) {
  let count = 0;
  function wrap(conn) {
    const wrapped = {
      kind: conn.kind,
      async query(sql, values) {
        count += 1;
        return conn.query(sql, values);
      },
    };
    if (conn.transaction) wrapped.transaction = (work) => conn.transaction((tx) => work(wrap(tx)));
    if (conn.savepoint) wrapped.savepoint = (work) => conn.savepoint((inner) => work(wrap(inner)));
    if (conn.close) wrapped.close = () => conn.close();
    return wrapped;
  }
  return { connection: wrap(db), count: () => count, reset: () => { count = 0; } };
}

async function insertUser(db, name) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, name, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

test("condition contract validation rejects invalid, duplicate, and consumer_ui conditions", () => {
  const brandId = randomUUID();
  const validCond = `cond_${"a".repeat(32)}`;

  assert.equal(overviewScopeFromSearch({ brandId, sourceMode: "model_api", condition: validCond }).success, true);
  assert.equal(overviewScopeFromSearch({ brandId, sourceMode: "model_api", condition: "bad" }).success, false);
  assert.equal(overviewScopeFromSearch({ brandId, sourceMode: "model_api", condition: "cond_123" }).success, false);
  assert.equal(overviewScopeFromSearch({ brandId, sourceMode: "model_api", condition: [validCond, `cond_${"b".repeat(32)}`] }).success, false);

  // Track switch via search drops condition for consumer_ui isolation
  const switched = overviewScopeFromSearch({ brandId, sourceMode: "consumer_ui", condition: validCond });
  assert.equal(switched.success, true);
  assert.equal(switched.data.condition, undefined);

  // Strict schema rejects condition directly on consumer_ui
  assert.equal(overviewScopeFromSearch({ brandId, sourceMode: "model_api", condition: validCond }).data.condition, validCond);
  assert.equal(overviewScopeQuery({ brandId, sourceMode: "model_api", condition: validCond }).includes(`condition=${validCond}`), true);
  assert.equal(overviewScopeQuery({ brandId, sourceMode: "consumer_ui", condition: validCond }).includes("condition="), false);

  // Return-to-list/overview preserves condition even when timestamps are stripped
  const returned = overviewScopeForReturn({
    brandId,
    sourceMode: "model_api",
    condition: validCond,
    from: "not-a-timestamp",
  }, { brandId, sourceMode: "model_api" });
  assert.equal(returned.condition, validCond);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: same official channel separates on+auto optional, on+auto required, on+forced required, and legacy missing policy`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await insertUser(db, "Owner");
    const otherOwner = await insertUser(db, "OtherOwner");
    const readOnly = await insertUser(db, "ReadOnly");
    const outsider = await insertUser(db, "Outsider");
    const operator = await insertUser(db, "Operator");

    const ownerGroupId = await ensurePersonalGroup(db, owner, day);
    const otherGroupId = await ensurePersonalGroup(db, otherOwner, day);
    await ensurePersonalGroup(db, readOnly, day);
    await ensurePersonalGroup(db, outsider, day);

    const brands = new BrandDao(db);
    const brandId = randomUUID();
    const brandBId = randomUUID();
    await brands.insertBrand(owner, brandId, day, ownerGroupId);
    await brands.insertVersion(brandId, 1, brandFields, day);
    await brands.insertBrand(otherOwner, brandBId, day, otherGroupId);
    await brands.insertVersion(brandBId, 1, { ...brandFields, name: "他牌" }, day);

    const roGrant = await grantBrandMember(db, owner, { userId: readOnly, brandId, role: "read_only", expiresAt: null }, day);
    assert.equal(roGrant.error, undefined);

    const channelId = randomUUID();
    await queryWithParameters(db, `INSERT INTO capability_channel (id, vendor_id, kind, created_at) VALUES (?, 'fixture', 'model_api', ?)`, [channelId, day]);
    await queryWithParameters(db, `INSERT INTO capability_version (
      channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name, product_entry, mode,
      model_version, availability, native_search, search_required, citation_capability, region_target, region_actual,
      limits_summary, sop_summary, verified_at, expires_at, public_visible, changed_at
    ) VALUES (?, 1, ?, ?, ?, 'verification', 'verified', 'Unified API', 'official-responses', 'official-api',
      'fixture-model', 'up', ?, 0, 'complete', 'CN', 'unknown', 'limits', 'sop', ?, ?, 0, ?)`,
    [channelId, randomUUID(), sha("cap-v1"), operator, JSON.stringify(nativeProfile), day, "2027-12-01T00:00:00.000Z", day]);

    const planId = randomUUID();
    await queryWithParameters(db, `INSERT INTO sampling_plan (
      id, version, brand_id, owner_id, phase, currency, budget_minor, spent_minor, pending_minor, created_at
    ) VALUES (?, 1, ?, ?, 'active', 'CNY', 1000, 0, 0, ?)`, [planId, brandId, owner, day]);

    const rTriggered = makeReceipt({ output: [completedCall] });
    const rNotTriggered = makeReceipt({ searchGuarantee: "exhaustive" });
    const rUnknown = makeReceipt({});

    const promptSetId = randomUUID();
    const clusterId = randomUUID();
    const qIds = [randomUUID(), randomUUID(), randomUUID()];
    await queryWithParameters(db, `INSERT INTO prompt_set (
      brand_id, id, set_id, version, entity_version, region, language, content, created_at
    ) VALUES (?, ?, ?, 1, 1, 'CN', 'zh-CN', ?, ?)`, [
      brandId, promptSetId, promptSetId,
      JSON.stringify({
        clusters: [{ id: clusterId, audience: "买家", intent: "选型", primaryPage: "", conversionAction: "" }],
        questions: qIds.map((id, idx) => ({
          id, clusterId, text: `固定测试题 ${idx + 1}`, source: "manual", sourceNote: "",
          type: "discovery", stage: "awareness", region: "CN", language: "zh-CN",
          status: "confirmed", acceptSimilar: false, primary: true,
        })),
      }),
      day,
    ]);

    async function createProtocol(targetBrand, targetOwner, { searchPolicy, searchRequired }) {
      const protocolId = randomUUID();
      await queryWithParameters(db, `INSERT INTO sampling_protocol (
        id, protocol_id, brand_id, owner_id, version, new_session_required, search_policy, search_required,
        target_region, timezone, status, fingerprint, operation_id, created_at
      ) VALUES (?, ?, ?, ?, 1, 0, ?, ?, 'CN', 'UTC', 'frozen', ?, ?, ?)`,
      [randomUUID(), protocolId, targetBrand, targetOwner, searchPolicy, searchRequired ? 1 : 0, sha(protocolId), randomUUID(), day]);
      return protocolId;
    }

    async function seedGroup(targetBrand, targetOwner, { protocolId, runSearchPolicy, items, failedSlot = false }) {
      const obsIds = [];
      for (let idx = 0; idx < items.length; idx += 1) {
        const item = items[idx];
        const runId = randomUUID();
        const monitorSlotId = randomUUID();
        const attemptId = randomUUID();
        const obsId = randomUUID();
        const planSlotId = targetBrand === brandId ? randomUUID() : null;
        await queryWithParameters(db, `INSERT INTO monitoring_run (
          id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
          repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
          search_policy, requested_network_mode, currency, upper_minor, estimate_high_minor,
          customer_payable_minor, status, sampling_complete, created_at
        ) VALUES (?, ?, ?, ?, ?, 'model_api', ?, 1, 1, 1, 1, 1, 1, 'CN', 'zh-CN', ?, 'on', 'CNY', 10, 10, 0, 'succeeded', 1, ?)`,
        [runId, targetBrand, targetOwner, randomUUID(), sha(runId), promptSetId, runSearchPolicy, day]);
        if (protocolId) {
          await queryWithParameters(db, `INSERT INTO run_protocol_pin (
            run_id, brand_id, owner_id, protocol_id, version, created_at
          ) VALUES (?, ?, ?, ?, 1, ?)`, [runId, targetBrand, targetOwner, protocolId, day]);
        }
        await queryWithParameters(db, `INSERT INTO monitoring_slot (
          id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
          repeat_index, reservation_id, status, created_at, adopted_attempt_id, late
        ) VALUES (?, ?, ?, ?, 1, ?, 1, 1, NULL, 'succeeded', ?, ?, 0)`,
        [monitorSlotId, runId, targetBrand, qIds[idx % qIds.length], channelId, day, attemptId]);
        await queryWithParameters(db, `INSERT INTO monitoring_attempt (
          id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition,
          raw_text, currency, upper_minor, actual_minor, cost_state, quota_attempt_id, late, created_at, receipt
        ) VALUES (?, ?, ?, ?, 'sampling', 1, 'official_api', 0, 'adopted', '合成回答正文。', 'CNY', 10, 1, 'known', NULL, 0, ?, ?)`,
        [attemptId, monitorSlotId, runId, targetBrand, day, item.receipt]);
        await queryWithParameters(db, `INSERT INTO answer_observation (
          id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
          fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
          evidence_state, locator_ref, collector_id, missing_reason, created_at, target_region, observed_region,
          new_session, product_mode, network_trigger
        ) VALUES (?, ?, ?, ?, ?, 'model_api', 'official_api', ?, '合成回答正文。', ?, ?, 'CN', 'zh-CN', 'on', 1,
          'complete', 'complete', NULL, NULL, NULL, ?, 'CN', 'unknown', 'true', 'unknown', ?)`,
        [obsId, targetBrand, targetOwner, monitorSlotId, attemptId, `固定测试题 ${(idx % qIds.length) + 1}`, sha(obsId), day, day, item.trigger]);
        await queryWithParameters(db, `INSERT INTO answer_analysis_version (
          id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
          official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
        ) VALUES (?, ?, ?, 1, 1, 's-m0-06-v2', 'true', ?, 'false', NULL, 'classified', NULL, NULL, NULL, ?)`,
        [randomUUID(), obsId, targetBrand, item.recommended, day]);

        if (planSlotId) {
          await queryWithParameters(db, `INSERT INTO sampling_slot (
            id, plan_id, brand_id, owner_id, channel_id, at, status, manual, cost_minor
          ) VALUES (?, ?, ?, ?, ?, ?, 'completed', 0, 1)`, [planSlotId, planId, targetBrand, targetOwner, channelId, day]);
          await queryWithParameters(db, `INSERT INTO sampling_due_run (
            id, plan_id, plan_version, brand_id, owner_id, channel_id, window_id, slot_id, timezone,
            kind, status, monitoring_run_id, charged_minor, prompt_ids_json, created_at
          ) VALUES (?, ?, 1, ?, ?, ?, '2026-11-20', ?, 'UTC', 'official', 'accepted', ?, 0, NULL, ?)`,
          [randomUUID(), planId, targetBrand, targetOwner, channelId, planSlotId, runId, day]);
        }
        obsIds.push(obsId);
      }

      if (failedSlot && targetBrand === brandId) {
        const failedRunId = randomUUID();
        const failedPlanSlotId = randomUUID();
        const failedMonitorSlotId = randomUUID();
        await queryWithParameters(db, `INSERT INTO monitoring_run (
          id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
          repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
          search_policy, requested_network_mode, currency, upper_minor, estimate_high_minor,
          customer_payable_minor, status, sampling_complete, created_at
        ) VALUES (?, ?, ?, ?, ?, 'model_api', ?, 1, 1, 1, 1, 1, 1, 'CN', 'zh-CN', ?, 'on', 'CNY', 10, 10, 0, 'failed', 1, ?)`,
        [failedRunId, targetBrand, targetOwner, randomUUID(), sha(failedRunId), promptSetId, runSearchPolicy, day]);
        if (protocolId) {
          await queryWithParameters(db, `INSERT INTO run_protocol_pin (
            run_id, brand_id, owner_id, protocol_id, version, created_at
          ) VALUES (?, ?, ?, ?, 1, ?)`, [failedRunId, targetBrand, targetOwner, protocolId, day]);
        }
        await queryWithParameters(db, `INSERT INTO monitoring_slot (
          id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
          repeat_index, reservation_id, status, created_at, adopted_attempt_id, late
        ) VALUES (?, ?, ?, ?, 1, ?, 1, 1, NULL, 'failed', ?, NULL, 0)`,
        [failedMonitorSlotId, failedRunId, targetBrand, qIds[0], channelId, day]);
        await queryWithParameters(db, `INSERT INTO sampling_slot (
          id, plan_id, brand_id, owner_id, channel_id, at, status, manual, cost_minor
        ) VALUES (?, ?, ?, ?, ?, ?, 'failed', 0, 1)`, [failedPlanSlotId, planId, targetBrand, targetOwner, channelId, day]);
        await queryWithParameters(db, `INSERT INTO sampling_due_run (
          id, plan_id, plan_version, brand_id, owner_id, channel_id, window_id, slot_id, timezone,
          kind, status, monitoring_run_id, charged_minor, prompt_ids_json, created_at
        ) VALUES (?, ?, 1, ?, ?, ?, '2026-11-20', ?, 'UTC', 'official', 'accepted', ?, 0, NULL, ?)`,
        [randomUUID(), planId, targetBrand, targetOwner, channelId, failedPlanSlotId, failedRunId, day]);
      }
      return obsIds;
    }

    const pAutoOpt = await createProtocol(brandId, owner, { searchPolicy: "auto", searchRequired: false });
    const pAutoReq = await createProtocol(brandId, owner, { searchPolicy: "auto", searchRequired: true });
    const pForcedReq = await createProtocol(brandId, owner, { searchPolicy: "forced", searchRequired: true });

    const autoOptObs = await seedGroup(brandId, owner, {
      protocolId: pAutoOpt,
      runSearchPolicy: "auto",
      failedSlot: true,
      items: [
        { ...rTriggered, recommended: "true" },
        { ...rNotTriggered, recommended: "false" },
        { ...rUnknown, recommended: "true" },
      ],
    });
    const autoReqObs = await seedGroup(brandId, owner, {
      protocolId: pAutoReq,
      runSearchPolicy: "auto",
      items: [
        { ...rTriggered, recommended: "false" },
        { ...rNotTriggered, recommended: "true" },
        { ...rUnknown, recommended: "true" },
      ],
    });
    const forcedReqObs = await seedGroup(brandId, owner, {
      protocolId: pForcedReq,
      runSearchPolicy: "forced",
      items: [
        { ...rTriggered, recommended: "true" },
        { ...rNotTriggered, recommended: "false" },
      ],
    });
    const legacyObs = await seedGroup(brandId, owner, {
      protocolId: null,
      runSearchPolicy: null,
      items: [
        { ...rTriggered, recommended: "true" },
        { ...rNotTriggered, recommended: "true" },
      ],
    });

    // Consumer observation remains isolated
    const consumerObsId = randomUUID();
    await queryWithParameters(db, `INSERT INTO answer_observation (
      id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
      fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
      evidence_state, locator_ref, collector_id, missing_reason, created_at, target_region, observed_region,
      new_session, product_mode, network_trigger
    ) VALUES (?, ?, ?, NULL, NULL, 'consumer_ui', 'manual', '消费者题', '消费者回答', ?, ?, 'CN', 'zh-CN', 'on', 1,
      'complete', 'complete', NULL, NULL, NULL, ?, 'CN', 'unknown', 'true', 'unknown', 'unknown')`,
    [consumerObsId, brandId, owner, sha(consumerObsId), day, day]);

    // Brand B has its own distinct condition
    const pBrandB = await createProtocol(brandBId, otherOwner, { searchPolicy: "auto", searchRequired: false });
    await seedGroup(brandBId, otherOwner, {
      protocolId: pBrandB,
      runSearchPolicy: "auto",
      items: [{ ...rTriggered, recommended: "true" }],
    });

    const channel = `${channelId}@1`;
    const baseScope = { brandId, sourceMode: "model_api", channel, region: "CN", requestedNetworkMode: "on" };
    const cache = memoryCache();

    // 1) Unscoped overview hides merged headline metrics and lists 4 distinct conditions
    const unscoped = await readEvidenceOverview(db, owner, baseScope, cache, clock);
    assert.equal(unscoped.channelSelectionRequired, false);
    assert.equal(unscoped.conditionSelectionRequired, true);
    assert.equal(unscoped.conditionNotFound, false);
    assert.equal(unscoped.conditionOptions.length, 4);
    assert.equal(unscoped.activeCondition, null);
    assert.equal(unscoped.metrics.recommended.equalWeight, null);
    assert.equal(unscoped.coverage.reason, "condition-selection-required");
    assert.deepEqual(unscoped.answers, []);

    const optAutoOpt = unscoped.conditionOptions.find((o) => o.protocolId === pAutoOpt);
    const optAutoReq = unscoped.conditionOptions.find((o) => o.protocolId === pAutoReq);
    const optForcedReq = unscoped.conditionOptions.find((o) => o.protocolId === pForcedReq);
    const optLegacy = unscoped.conditionOptions.find((o) => o.protocolId === null);
    assert.ok(optAutoOpt && optAutoReq && optForcedReq && optLegacy);
    assert.equal(optAutoOpt.incomplete, false);
    assert.equal(optAutoReq.incomplete, false);
    assert.equal(optForcedReq.incomplete, false);
    assert.equal(optLegacy.incomplete, true);
    assert.equal(optLegacy.searchPolicy, null);

    // 2) Workspace home also blocks merged metrics for multi-condition brand A, allows single-condition brand B
    const homeA = await readWorkspaceHome(db, owner, cache, brandId);
    assert.equal(homeA.state, "ready");
    assert.equal(homeA.overview.conditionSelectionRequired, true);
    assert.equal(homeA.overview.conditionOptions.length, 4);
    assert.equal(homeA.overview.metrics.recommended.equalWeight, null);

    const homeB = await readWorkspaceHome(db, otherOwner, cache, brandBId);
    assert.equal(homeB.state, "ready");
    assert.equal(homeB.overview.conditionSelectionRequired, false);
    assert.equal(homeB.overview.activeCondition?.protocolId, pBrandB);
    assert.equal(homeB.overview.metrics.recommended.equalWeight, 1);

    // 3) Switching conditions isolates P/V/E, metrics, per-question, sampleIds, and answer IDs
    const ids = (view) => new Set(view.answers.map((a) => a.observationId));

    const vAutoOpt = await readEvidenceOverview(db, owner, { ...baseScope, condition: optAutoOpt.value }, cache, clock);
    assert.equal(vAutoOpt.conditionSelectionRequired, false);
    assert.equal(vAutoOpt.coverage.planned, 4);
    assert.equal(vAutoOpt.coverage.valid, 3);
    assert.equal(vAutoOpt.coverage.eligible, 3);
    assert.equal(vAutoOpt.coverage.failed, 1);
    assert.equal(vAutoOpt.metrics.recommended.pooled.numerator, 2);
    assert.equal(vAutoOpt.metrics.recommended.pooled.denominator, 3);
    assert.deepEqual(ids(vAutoOpt), new Set(autoOptObs));
    assert.deepEqual(new Set(vAutoOpt.sampleIds), new Set(autoOptObs));

    const vAutoReq = await readEvidenceOverview(db, owner, { ...baseScope, condition: optAutoReq.value }, cache, clock);
    assert.equal(vAutoReq.coverage.planned, 3);
    assert.equal(vAutoReq.coverage.valid, 3);
    assert.equal(vAutoReq.coverage.eligible, 1);
    assert.equal(vAutoReq.coverage.ineligibleReasons.search_not_triggered, 1);
    assert.equal(vAutoReq.coverage.ineligibleReasons.search_trigger_unknown, 1);
    assert.equal(vAutoReq.metrics.recommended.pooled.numerator, 0);
    assert.equal(vAutoReq.metrics.recommended.pooled.denominator, 1);
    assert.deepEqual(ids(vAutoReq), new Set(autoReqObs));
    assert.deepEqual(new Set(vAutoReq.sampleIds), new Set([autoReqObs[0]]));

    const vForcedReq = await readEvidenceOverview(db, owner, { ...baseScope, condition: optForcedReq.value }, cache, clock);
    assert.equal(vForcedReq.coverage.planned, 2);
    assert.equal(vForcedReq.coverage.valid, 2);
    assert.equal(vForcedReq.coverage.eligible, 1);
    assert.equal(vForcedReq.metrics.recommended.pooled.numerator, 1);
    assert.equal(vForcedReq.metrics.recommended.pooled.denominator, 1);
    assert.deepEqual(ids(vForcedReq), new Set(forcedReqObs));
    assert.deepEqual(new Set(vForcedReq.sampleIds), new Set([forcedReqObs[0]]));

    const vLegacy = await readEvidenceOverview(db, owner, { ...baseScope, condition: optLegacy.value }, cache, clock);
    assert.equal(vLegacy.activeCondition?.incomplete, true);
    assert.equal(vLegacy.activeCondition?.searchPolicy, null);
    assert.equal(vLegacy.coverage.planned, 2);
    assert.equal(vLegacy.coverage.valid, 2);
    assert.equal(vLegacy.coverage.eligible, 1);
    assert.equal(vLegacy.coverage.ineligibleReasons.search_not_triggered, 1);
    assert.deepEqual(ids(vLegacy), new Set(legacyObs));

    // Answer list endpoint agrees on condition scoping
    const listAutoReq = await readEvidenceAnswerList(db, owner, { ...baseScope, condition: optAutoReq.value }, undefined, cache, clock);
    assert.deepEqual(ids(listAutoReq), new Set(autoReqObs));

    // 4) Cross-brand condition does NOT fall back to full brand or leak Brand B
    const brandBOpt = homeB.overview.activeCondition;
    assert.ok(brandBOpt);
    const cross = await readEvidenceOverview(db, owner, { ...baseScope, condition: brandBOpt.value }, cache, clock);
    assert.equal(cross.conditionNotFound, true);
    assert.equal(cross.conditionSelectionRequired, false);
    assert.equal(cross.sampleCount, 0);
    assert.equal(cross.coverage.planned, 0);
    assert.deepEqual(cross.answers, []);

    // 5) Permissions: read_only can read aggregates, outsider gets NOT_FOUND
    const roView = await readEvidenceOverview(db, readOnly, { ...baseScope, condition: optAutoOpt.value }, cache, clock);
    assert.equal(roView.metrics.recommended.pooled.numerator, 2);
    const outsiderView = await readEvidenceOverview(db, outsider, baseScope, cache, clock);
    assert.deepEqual(outsiderView, { error: "NOT_FOUND" });

    // 6) Consumer track stays completely isolated
    const consumerView = await readEvidenceOverview(db, owner, { brandId, sourceMode: "consumer_ui" }, cache, clock);
    assert.equal(consumerView.conditionSelectionRequired, false);
    assert.deepEqual(consumerView.conditionOptions, []);
    assert.deepEqual(ids(consumerView), new Set([consumerObsId]));

    // 7) Frozen snapshot bytes remain immutable
    const comp = await loadSnapshotComparisons(db, owner, brandId, {
      before: {
        start: "2026-11-15",
        endExclusive: "2026-11-21",
        samples: autoOptObs.map((observationId) => ({
          observationId, queryId: observationId, queryVersion: "s", track: "model_api",
          channelVersion: "1", protocolVersion: "1", analysisRuleVersion: "s",
          region: "CN", entityVersion: 1, judgable: false, numerator: 0, denominator: 0,
        })),
      },
      after: {
        start: "2026-11-21",
        endExclusive: "2026-11-27",
        samples: [],
      },
    }, { track: "model_api", entityVersion: 1, timezone: "UTC" });
    const snapDoc = buildSnapshotDocument({
      reportId: randomUUID(), brandId, brandName: "策略分离测试品牌", entityVersion: 1, timezone: "UTC",
      locale: "zh-CN", intent: "diagnostic", loopCompleted: false, metrics: comp,
      windows: { before: { start: "2026-11-15", endExclusive: "2026-11-21" }, after: { start: "2026-11-21", endExclusive: "2026-11-27" } },
      publication: null, createdAt: day,
      cost: { known: [], pending_count: 0, reason: null }, labor: { minutes: null, reason: "unrecorded" },
    });
    const frozenJson = JSON.stringify(snapDoc);
    const frozenHtml = renderSnapshotHtml(snapDoc);
    const jsonSha = fingerprintBytes(frozenJson);
    const htmlSha = fingerprintBytes(frozenHtml);
    await readEvidenceOverview(db, owner, { ...baseScope, condition: optForcedReq.value }, cache, clock);
    assert.equal(fingerprintBytes(frozenJson), jsonSha);
    assert.equal(fingerprintBytes(frozenHtml), htmlSha);

    // 8) Cache isolation across memory and Redis
    const dao = new EvidenceDao(db);
    for (const driver of process.env.REDIS_URL ? ["memory", "redis"] : ["memory"]) {
      const store = driver === "memory" ? memoryCache() : openCache({ ...process.env, GEO_CACHE_DRIVER: "redis" });
      t.after(() => invalidateEvidenceOverview(owner, brandId, store));
      const meter = counting(db);
      await readEvidenceOverview(meter.connection, owner, { ...baseScope, condition: optAutoOpt.value }, store, clock);
      await readEvidenceOverview(meter.connection, owner, { ...baseScope, condition: optAutoReq.value }, store, clock);
      meter.reset();
      const hitA = await readEvidenceOverview(meter.connection, owner, { ...baseScope, condition: optAutoOpt.value }, store, clock);
      assert.equal(meter.count(), 2);
      assert.deepEqual(ids(hitA), new Set(autoOptObs));
      meter.reset();
      const hitB = await readEvidenceOverview(meter.connection, owner, { ...baseScope, condition: optAutoReq.value }, store, clock);
      assert.equal(meter.count(), 2);
      assert.deepEqual(ids(hitB), new Set(autoReqObs));

      const ctx = await dao.overviewReadContext(owner, brandId);
      const keyA = overviewCacheIdentity({ ownerId: owner, brandId, scope: { ...baseScope, condition: optAutoOpt.value }, hasOfficialWebsite: true, token: ctx.token });
      const keyB = overviewCacheIdentity({ ownerId: owner, brandId, scope: { ...baseScope, condition: optAutoReq.value }, hasOfficialWebsite: true, token: ctx.token });
      assert.notEqual(keyA, keyB);
      // Reading keyA with expected condition B must be rejected
      assert.equal(await readOverviewCache(store, keyA, { brandId, sourceMode: "model_api", channel, condition: optAutoReq.value, hasOfficialWebsite: true }), null);

      const revised = await reviseAnalysis(db, owner, {
        action: "revise-analysis", operationId: randomUUID(), brandId,
        observationId: autoOptObs[0], expectedVersion: driver === "memory" ? 1 : 2,
        mentioned: "true", recommended: driver === "memory" ? "false" : "true",
        officialSiteCited: "false", reason: "缓存失效隔离验证",
      }, clock, store);
      assert.equal(revised.error, undefined);
      assert.equal(await readOverviewCache(store, keyA, { brandId, sourceMode: "model_api", channel, condition: optAutoOpt.value, hasOfficialWebsite: true }), null);
      assert.equal(await readOverviewCache(store, keyB, { brandId, sourceMode: "model_api", channel, condition: optAutoReq.value, hasOfficialWebsite: true }), null);
    }

    // 9) Dual-dialect EXPLAIN sanity check
    const explain = kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN (COSTS OFF) ";
    const linkQ = overviewPlanLinkQuery(owner, brandId);
    const linkPlan = JSON.stringify(await queryWithParameters(db, explain + linkQ.sql, linkQ.values));
    assert.match(linkPlan, /sampling_due_run/);
    const obsQ = scopedObservationQuery({ ...baseScope, ownerId: owner });
    const obsPlan = JSON.stringify(await queryWithParameters(db, explain + obsQ.sql, obsQ.values));
    assert.match(obsPlan, /answer_observation/);
  });
}
