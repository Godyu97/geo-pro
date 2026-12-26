import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { EvidenceDao, scopedMonitoringSlotsQuery } from "../../src/features/evidence/dao.ts";
import { questionMetricRows } from "../../src/features/evidence/metrics.ts";
import { invalidateEvidenceOverview } from "../../src/features/evidence/overview-cache.ts";
import { readEvidenceOverview } from "../../src/features/evidence/overview-commands.ts";
import { analysisRuleVersion, fingerprintAnswer } from "../../src/features/evidence/rules.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { memoryCache, openCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-11-25T12:00:00.000Z";
const day = "2026-11-20T08:00:00.000Z";
const clock = () => now;
const brandFields = {
  name: "固定题覆盖测试品牌",
  description: "Synthetic brand for Issue #381 fixed-question coverage",
  website: "https://fixed-cov.example.com",
  aliases: ["固定覆盖"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

function sha(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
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

async function seedBrandWithChannel(db, owner, { website = brandFields.website } = {}) {
  const groupId = await ensurePersonalGroup(db, owner, day);
  const brandId = randomUUID();
  const brands = new BrandDao(db);
  await brands.insertBrand(owner, brandId, day, groupId);
  await brands.insertVersion(brandId, 1, { ...brandFields, website }, day);
  const channelId = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO capability_channel (id, vendor_id, kind, created_at) VALUES (?, 'fixture', 'model_api', ?)`,
    [channelId, day],
  );
  await queryWithParameters(
    db,
    `INSERT INTO capability_version (
      channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name, product_entry, mode,
      model_version, availability, search_required, citation_capability, region_target, region_actual,
      limits_summary, sop_summary, verified_at, expires_at, public_visible, changed_at
    ) VALUES (?, 1, ?, ?, ?, 'verification', 'verified', 'Fixed Coverage API', 'official-responses', 'official-api',
      'fixture-model', 'up', 0, 'complete', 'CN', 'unknown', 'limits', 'sop', ?, ?, 0, ?)`,
    [channelId, randomUUID(), sha(`cap-${channelId}`), owner, day, "2027-12-01T00:00:00.000Z", day],
  );
  return { brandId, channelId, channelKey: `${channelId}@1`, groupId };
}

async function insertPromptSet(db, brandId, { setId = randomUUID(), version = 1, questions }) {
  const clusterId = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
     VALUES (?, ?, ?, ?, 1, 'CN', 'zh-CN', ?, ?)`,
    [
      brandId,
      setId,
      setId,
      version,
      JSON.stringify({
        clusters: [{ id: clusterId, audience: "买家", intent: "选型", primaryPage: "", conversionAction: "" }],
        questions: questions.map((q) => ({
          id: q.id,
          clusterId,
          text: q.text,
          source: "manual",
          sourceNote: "",
          type: q.type ?? "discovery",
          stage: "awareness",
          region: "CN",
          language: "zh-CN",
          status: "confirmed",
          acceptSimilar: false,
          primary: q.primary ?? ((q.type ?? "discovery") === "discovery"),
        })),
      }),
      day,
    ],
  );
  return { promptSetId: setId, clusterId };
}

async function insertRun(db, {
  owner, brandId, promptSetId, promptSetVersion = 1, channelId, questionSlots,
  requestedNetworkMode = "off", status = "partial", createdAt = day,
}) {
  const runId = randomUUID();
  const uniqueQuestions = new Set(questionSlots.map((s) => s.questionId));
  const naturalCount = new Set(questionSlots.filter((s) => s.natural).map((s) => s.questionId)).size;
  const maxRepeat = Math.max(...questionSlots.map((s) => s.repeatIndex ?? 1));
  await queryWithParameters(
    db,
    `INSERT INTO monitoring_run (
      id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
      repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
      requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
      status, sampling_complete, created_at
    ) VALUES (?, ?, ?, ?, ?, 'model_api', ?, ?, ?, ?, ?, 1, ?, 'CN', 'zh-CN', ?, 'CNY', 10, ?, 0, ?, 1, ?)`,
    [
      runId, brandId, owner, randomUUID(), sha(runId), promptSetId, promptSetVersion,
      maxRepeat, uniqueQuestions.size, naturalCount, questionSlots.length, requestedNetworkMode,
      questionSlots.length * 10, status, createdAt,
    ],
  );
  const created = [];
  for (const s of questionSlots) {
    const slotId = randomUUID();
    const attemptId = s.slotStatus === "succeeded" ? randomUUID() : null;
    await queryWithParameters(
      db,
      `INSERT INTO monitoring_slot (
        id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
        repeat_index, status, created_at, adopted_attempt_id, late
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0)`,
      [slotId, runId, brandId, s.questionId, s.natural ? 1 : 0, channelId, s.repeatIndex ?? 1, s.slotStatus, createdAt, attemptId],
    );
    const retries = s.retries ?? 0;
    for (let ordinal = 1; ordinal <= retries; ordinal += 1) {
      await queryWithParameters(
        db,
        `INSERT INTO monitoring_attempt (
          id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, cost_state, created_at
        ) VALUES (?, ?, ?, ?, 'sampling', ?, 'official_api', 0, 'safe_failure', 'none', ?)`,
        [randomUUID(), slotId, runId, brandId, ordinal, createdAt],
      );
    }
    if (attemptId) {
      await queryWithParameters(
        db,
        `INSERT INTO monitoring_attempt (
          id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition,
          raw_text, cost_state, receipt, created_at
        ) VALUES (?, ?, ?, ?, 'sampling', ?, 'official_api', 0, 'adopted', '固定覆盖测试回答。', 'none', ?, ?)`,
        [
          attemptId, slotId, runId, brandId, retries + 1,
          JSON.stringify({
            responseId: `resp-${slotId.slice(0, 8)}`,
            reportedModel: { state: "not_provided" },
            networkTrigger: s.networkTrigger ?? "not_triggered",
            citationSetState: s.citationSetState ?? "complete",
            citations: [],
          }),
          createdAt,
        ],
      );
    }
    created.push({ ...s, slotId, attemptId, runId });
  }
  return { runId, slots: created };
}

async function ingestSlot(db, { owner, brandId, slot, mentioned = "true", recommended = "true", officialSiteCited = "false", citationSetState = "complete", evidenceState = "complete", requestedNetworkMode = "off" }) {
  const observationId = randomUUID();
  const evidence = new EvidenceDao(db);
  await evidence.insertObservation({
    id: observationId,
    brandId,
    ownerId: owner,
    slotId: slot.slotId,
    attemptId: slot.attemptId,
    sourceMode: "model_api",
    captureMethod: "official_api",
    questionText: slot.text,
    answerText: "固定覆盖测试回答。",
    fingerprint: fingerprintAnswer(slot.text, "固定覆盖测试回答。"),
    capturedAt: day,
    region: "CN",
    language: "zh-CN",
    requestedNetworkMode,
    targetRegion: "CN",
    observedRegion: "unknown",
    newSession: "true",
    productMode: "unknown",
    networkTrigger: requestedNetworkMode === "off" ? "not_triggered" : "unknown",
    consumerSearchEvidence: null,
    entityVersion: 1,
    citationSetState,
    evidenceState,
    locatorRef: null,
    collectorId: null,
    missingReason: null,
    createdAt: day,
  });
  await evidence.insertAnalysis({
    id: randomUUID(),
    observationId,
    brandId,
    version: 1,
    entityVersion: 1,
    ruleVersion: analysisRuleVersion,
    mentioned,
    recommended,
    officialSiteCited,
    evidenceSpan: null,
    status: "classified",
    revisedFrom: null,
    reason: null,
    reviewerId: null,
    createdAt: day,
  });
  return observationId;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: AC-M0-07-1/2/3 fixed-question coverage keeps failed and pending-ingest rows, excludes non-primary types, and matches after ingest`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await insertUser(db, "Owner");
    const member = await insertUser(db, "Member");
    const readOnly = await insertUser(db, "ReadOnly");
    const outsider = await insertUser(db, "Outsider");
    await ensurePersonalGroup(db, member, day);
    await ensurePersonalGroup(db, readOnly, day);
    await ensurePersonalGroup(db, outsider, day);

    const { brandId, channelId, channelKey } = await seedBrandWithChannel(db, owner);
    assert.equal((await grantBrandMember(db, owner, { userId: member, brandId, role: "member", expiresAt: null }, day)).error, undefined);
    assert.equal((await grantBrandMember(db, owner, { userId: readOnly, brandId, role: "read_only", expiresAt: null }, day)).error, undefined);

    const q1 = { id: randomUUID(), text: "固定非品牌题 1", type: "discovery", primary: true };
    const q2 = { id: randomUUID(), text: "固定非品牌题 2", type: "discovery", primary: true };
    const q3 = { id: randomUUID(), text: "固定非品牌题 3", type: "discovery", primary: true };
    const cmp = { id: randomUUID(), text: "比较题（不应进入主面板）", type: "comparison", primary: false };
    const fact = { id: randomUUID(), text: "品牌事实题（不应进入主面板）", type: "brand_fact", primary: false };
    const { promptSetId } = await insertPromptSet(db, brandId, { questions: [q1, q2, q3, cmp, fact] });

    const { runId, slots } = await insertRun(db, {
      owner, brandId, promptSetId, channelId,
      questionSlots: [
        { questionId: q1.id, text: q1.text, natural: true, repeatIndex: 1, slotStatus: "succeeded" },
        { questionId: q1.id, text: q1.text, natural: true, repeatIndex: 2, slotStatus: "succeeded" },
        { questionId: q2.id, text: q2.text, natural: true, repeatIndex: 1, slotStatus: "succeeded" },
        { questionId: q2.id, text: q2.text, natural: true, repeatIndex: 2, slotStatus: "succeeded" },
        // Q3 failed after 2 retries (3 total attempts) — must not inflate question count or P
        { questionId: q3.id, text: q3.text, natural: true, repeatIndex: 1, slotStatus: "failed", retries: 2 },
        { questionId: q3.id, text: q3.text, natural: true, repeatIndex: 2, slotStatus: "failed" },
        // Non-primary questions must stay excluded from main panel
        { questionId: cmp.id, text: cmp.text, natural: false, repeatIndex: 1, slotStatus: "succeeded" },
        { questionId: cmp.id, text: cmp.text, natural: false, repeatIndex: 2, slotStatus: "succeeded" },
        { questionId: fact.id, text: fact.text, natural: false, repeatIndex: 1, slotStatus: "succeeded" },
        { questionId: fact.id, text: fact.text, natural: false, repeatIndex: 2, slotStatus: "succeeded" },
      ],
    });
    const [q1s1, q1s2, q2s1, q2s2, q3s1, q3s2, cmpSlot, , factSlot] = slots;
    // Third repeat for Q2 in a separate single-question run so Q2 has 3/3 (AC-M0-07-2)
    const { slots: q2ExtraSlots } = await insertRun(db, {
      owner, brandId, promptSetId, channelId, status: "succeeded",
      questionSlots: [
        { questionId: q2.id, text: q2.text, natural: true, repeatIndex: 1, slotStatus: "succeeded" },
      ],
    });
    const q2s3 = q2ExtraSlots[0];
    await ingestSlot(db, { owner, brandId, slot: q1s1, recommended: "true" });
    await ingestSlot(db, { owner, brandId, slot: q1s2, recommended: "false" });
    await ingestSlot(db, { owner, brandId, slot: q2s1, recommended: "true" });
    await ingestSlot(db, { owner, brandId, slot: q2s2, recommended: "true" });
    await ingestSlot(db, { owner, brandId, slot: q2s3, recommended: "true" });
    await ingestSlot(db, { owner, brandId, slot: cmpSlot, recommended: "true" });
    await ingestSlot(db, { owner, brandId, slot: factSlot, recommended: "true" });

    const scope = { brandId, sourceMode: "model_api", channel: channelKey, region: "CN", requestedNetworkMode: "off" };
    const cache = memoryCache();
    const meter = counting(db);
    const view = await readEvidenceOverview(meter.connection, owner, scope, cache, clock);
    assert.equal("error" in view, false);
    const missQueries = meter.count();
    assert.ok(missQueries < 20, `miss query count ${missQueries}`);

    // Cache hit stays at exactly 2 SQL queries
    meter.reset();
    const cached = await readEvidenceOverview(meter.connection, owner, scope, cache, clock);
    assert.equal(meter.count(), 2);
    assert.deepEqual(cached.fixedQuestionCoverage, view.fixedQuestionCoverage);

    // AC-M0-07-2 math: Q1 1/2, Q2 3/3 -> equal-weight 75.0%, pooled 4/5 (80.0%), coverage 2/3
    assert.equal(view.fixedQuestionCoverage.status, "known");
    assert.equal(view.fixedQuestionCoverage.promptSetId, promptSetId);
    assert.equal(view.fixedQuestionCoverage.fixedCount, 3);
    assert.ok(Math.abs((view.metrics.recommended.equalWeight ?? 0) - 0.75) < 1e-9);
    assert.deepEqual(view.metrics.recommended.pooled, { numerator: 4, denominator: 5, rate: 0.8 });
    assert.equal(view.metrics.recommended.coveredQuestions, 2);
    assert.equal(view.metrics.recommended.fixedQuestions, 3);

    const rows = questionMetricRows(view.metrics);
    assert.equal(rows.length, 3);
    assert.equal(rows.some((r) => r.questionKey === cmp.id || r.questionKey === fact.id), false);
    const q3Entry = view.fixedQuestionCoverage.questions.find((q) => q.questionKey === q3.id);
    assert.equal(q3Entry.plannedSlots, 2);
    assert.equal(q3Entry.eligibleSamples, 0);
    assert.equal(q3Entry.missingReason, "slot_failed");
    assert.equal(q3Entry.metricReasons.recommended, "slot_failed");
    assert.equal(q3Entry.sourceRunId, runId);
    assert.equal([q3s1.slotId, q3s2.slotId].includes(q3Entry.sourceSlotId), true);
    assert.equal(q3Entry.hasScopedObservations, false);

    // Permissions: member & read_only see the same fixed coverage; outsider gets 404 with 0 cache reads
    const memberView = await readEvidenceOverview(db, member, scope, cache, clock);
    const roView = await readEvidenceOverview(db, readOnly, scope, cache, clock);
    assert.equal(memberView.fixedQuestionCoverage.fixedCount, 3);
    assert.equal(roView.fixedQuestionCoverage.fixedCount, 3);
    let cacheGets = 0;
    const watchedCache = {
      driver: "memory",
      async get(key) { cacheGets += 1; return cache.get(key); },
      set: (key, value, ttl) => cache.set(key, value, ttl),
      delete: (key) => cache.delete(key),
    };
    assert.deepEqual(await readEvidenceOverview(db, outsider, scope, watchedCache, clock), { error: "NOT_FOUND" });
    assert.equal(cacheGets, 0);

    // EXPLAIN query plan for scopedMonitoringSlotsQuery
    const explainPrefix = kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN (COSTS OFF) ";
    const slotQuery = scopedMonitoringSlotsQuery({ ownerId: owner, ...scope });
    const plan = await queryWithParameters(db, `${explainPrefix}${slotQuery.sql}`, slotQuery.values);
    assert.ok(JSON.stringify(plan).length > 10);

    // Pending ingest transition: update Q3 slot to succeeded without observation -> pending_ingest
    const q3Attempt = randomUUID();
    await queryWithParameters(
      db,
      `INSERT INTO monitoring_attempt (
        id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition,
        raw_text, cost_state, receipt, created_at
      ) VALUES (?, ?, ?, ?, 'sampling', 3, 'official_api', 0, 'adopted', '补采成功回答。', 'none', ?, ?)`,
      [
        q3Attempt, q3s1.slotId, runId, brandId,
        JSON.stringify({ responseId: "resp-q3", reportedModel: { state: "not_provided" }, networkTrigger: "not_triggered", citationSetState: "complete", citations: [] }),
        day,
      ],
    );
    await queryWithParameters(db, `UPDATE monitoring_slot SET status = 'succeeded', adopted_attempt_id = ? WHERE id = ?`, [q3Attempt, q3s1.slotId]);
    const pendingIngestView = await readEvidenceOverview(db, owner, scope, cache, clock);
    assert.equal(pendingIngestView.metrics.recommended.coveredQuestions, 2);
    assert.equal(pendingIngestView.metrics.recommended.fixedQuestions, 3);
    assert.equal(pendingIngestView.fixedQuestionCoverage.questions.find((q) => q.questionKey === q3.id).missingReason, "pending_ingest");

    // Ingest Q3 -> cache invalidates automatically via overviewReadContext token and coverage becomes 3/3
    await ingestSlot(db, { owner, brandId, slot: { ...q3s1, attemptId: q3Attempt, text: q3.text }, recommended: "true" });
    const afterIngest = await readEvidenceOverview(db, owner, scope, cache, clock);
    assert.equal(afterIngest.metrics.recommended.coveredQuestions, 3);
    assert.equal(afterIngest.metrics.recommended.fixedQuestions, 3);
    assert.equal(afterIngest.fixedQuestionCoverage.questions.find((q) => q.questionKey === q3.id).missingReason, null);
    assert.ok(Math.abs((afterIngest.metrics.recommended.equalWeight ?? 0) - ((0.5 + 1 + 1) / 3)) < 1e-9);

    if (process.env.REDIS_URL) {
      const redisWriter = openCache({ ...process.env, GEO_CACHE_DRIVER: "redis" });
      const redisReader = openCache({ ...process.env, GEO_CACHE_DRIVER: "redis" });
      t.after(() => invalidateEvidenceOverview(owner, brandId, redisWriter));
      const warmed = await readEvidenceOverview(db, owner, scope, redisWriter, clock);
      assert.equal(warmed.metrics.recommended.coveredQuestions, 3);
      meter.reset();
      const redisHit = await readEvidenceOverview(meter.connection, owner, scope, redisReader, clock);
      assert.equal(meter.count(), 2);
      assert.equal(redisHit.metrics.recommended.fixedQuestions, 3);
    }
  });

  test(`${kind}: partial citation keeps mention 3/3 and officialSiteCited <= 2/3, no-website is N/A, zero-eligible retains roster`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await insertUser(db, "Owner");
    const { brandId, channelId, channelKey } = await seedBrandWithChannel(db, owner);
    const q1 = { id: randomUUID(), text: "引用覆盖题 1" };
    const q2 = { id: randomUUID(), text: "引用覆盖题 2" };
    const q3 = { id: randomUUID(), text: "引用覆盖题 3（部分引用）" };
    const { promptSetId } = await insertPromptSet(db, brandId, { questions: [q1, q2, q3] });
    const { slots } = await insertRun(db, {
      owner, brandId, promptSetId, channelId, status: "succeeded",
      questionSlots: [
        { questionId: q1.id, text: q1.text, natural: true, slotStatus: "succeeded" },
        { questionId: q2.id, text: q2.text, natural: true, slotStatus: "succeeded" },
        { questionId: q3.id, text: q3.text, natural: true, slotStatus: "succeeded", citationSetState: "partial" },
      ],
    });
    await ingestSlot(db, { owner, brandId, slot: slots[0], mentioned: "true", officialSiteCited: "true", citationSetState: "complete" });
    await ingestSlot(db, { owner, brandId, slot: slots[1], mentioned: "false", officialSiteCited: "false", citationSetState: "complete" });
    await ingestSlot(db, { owner, brandId, slot: slots[2], mentioned: "true", officialSiteCited: "false", citationSetState: "partial" });

    const scope = { brandId, sourceMode: "model_api", channel: channelKey, region: "CN", requestedNetworkMode: "off" };
    const view = await readEvidenceOverview(db, owner, scope, memoryCache(), clock);
    assert.equal(view.metrics.mentioned.coveredQuestions, 3);
    assert.equal(view.metrics.mentioned.fixedQuestions, 3);
    assert.equal(view.metrics.officialSiteCited.coveredQuestions, 2);
    assert.equal(view.metrics.officialSiteCited.fixedQuestions, 3);
    assert.equal(view.metrics.officialSiteCited.equalWeight, 0.5);
    const q3Entry = view.fixedQuestionCoverage.questions.find((q) => q.questionKey === q3.id);
    assert.equal(q3Entry.missingReason, null);
    assert.equal(q3Entry.metricReasons.mentioned, null);
    assert.equal(q3Entry.metricReasons.officialSiteCited, "citation_incomplete");

    // Brand without official website -> officialSiteCited N/A (not applicable)
    const noSiteOwner = await insertUser(db, "NoSiteOwner");
    const noSite = await seedBrandWithChannel(db, noSiteOwner, { website: "" });
    const nq1 = { id: randomUUID(), text: "无官网固定题 1" };
    const nq2 = { id: randomUUID(), text: "无官网固定题 2" };
    const noSiteSet = await insertPromptSet(db, noSite.brandId, { questions: [nq1, nq2] });
    const noSiteRun = await insertRun(db, {
      owner: noSiteOwner, brandId: noSite.brandId, promptSetId: noSiteSet.promptSetId, channelId: noSite.channelId, status: "succeeded",
      questionSlots: [
        { questionId: nq1.id, text: nq1.text, natural: true, slotStatus: "succeeded" },
        { questionId: nq2.id, text: nq2.text, natural: true, slotStatus: "succeeded" },
      ],
    });
    await ingestSlot(db, { owner: noSiteOwner, brandId: noSite.brandId, slot: noSiteRun.slots[0], officialSiteCited: "false" });
    await ingestSlot(db, { owner: noSiteOwner, brandId: noSite.brandId, slot: noSiteRun.slots[1], officialSiteCited: "false" });
    const noSiteView = await readEvidenceOverview(db, noSiteOwner, {
      brandId: noSite.brandId, sourceMode: "model_api", channel: noSite.channelKey, region: "CN", requestedNetworkMode: "off",
    }, memoryCache(), clock);
    assert.equal(noSiteView.metrics.officialSiteCited.status, "na");
    assert.equal(noSiteView.metrics.officialSiteCited.reason, "official-website-not-applicable");
    assert.equal(noSiteView.fixedQuestionCoverage.questions[0].metricReasons.officialSiteCited, "official_website_not_applicable");

    // Zero eligible answers with known frozen set (all 3 failed)
    const zeroOwner = await insertUser(db, "ZeroOwner");
    const zero = await seedBrandWithChannel(db, zeroOwner);
    const zqs = [1, 2, 3].map((i) => ({ id: randomUUID(), text: `零合格固定题 ${i}` }));
    const zeroSet = await insertPromptSet(db, zero.brandId, { questions: zqs });
    const zeroRun = await insertRun(db, {
      owner: zeroOwner, brandId: zero.brandId, promptSetId: zeroSet.promptSetId, channelId: zero.channelId, status: "failed",
      questionSlots: zqs.map((q) => ({ questionId: q.id, text: q.text, natural: true, slotStatus: "failed" })),
    });
    const zeroView = await readEvidenceOverview(db, zeroOwner, {
      brandId: zero.brandId, sourceMode: "model_api", channel: zero.channelKey, region: "CN", requestedNetworkMode: "off",
    }, memoryCache(), clock);
    assert.equal(zeroView.sampleCount, 0);
    assert.equal(zeroView.fixedQuestionCoverage.status, "known");
    assert.equal(zeroView.fixedQuestionCoverage.fixedCount, 3);
    assert.equal(zeroView.metrics.recommended.coveredQuestions, 0);
    assert.equal(zeroView.metrics.recommended.fixedQuestions, 3);
    assert.equal(questionMetricRows(zeroView.metrics).length, 3);
    assert.ok(zeroView.fixedQuestionCoverage.questions.every((q) => q.missingReason === "slot_failed" && q.sourceRunId === zeroRun.runId));
  });

  test(`${kind}: legacy unlinked records and multiple prompt sets report unknown coverage without backfilling`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await insertUser(db, "Owner");
    const { brandId, channelKey } = await seedBrandWithChannel(db, owner);

    // Seed a newer 4-question prompt set — must NEVER be used to backfill legacy unlinked records
    await insertPromptSet(db, brandId, {
      questions: [1, 2, 3, 4].map((i) => ({ id: randomUUID(), text: `新版题 ${i}` })),
    });
    const evidence = new EvidenceDao(db);
    for (let i = 1; i <= 2; i += 1) {
      const id = randomUUID();
      await evidence.insertObservation({
        id, brandId, ownerId: owner, slotId: null, attemptId: null,
        sourceMode: "model_api", captureMethod: "official_api",
        questionText: `历史未关联题 ${i}`, answerText: "历史回答。",
        fingerprint: fingerprintAnswer(`历史未关联题 ${i}`, "历史回答。"),
        capturedAt: day, region: "CN", language: "zh-CN", requestedNetworkMode: "off",
        targetRegion: "CN", observedRegion: "unknown", newSession: "unknown", productMode: "unknown",
        networkTrigger: "not_triggered", consumerSearchEvidence: null,
        entityVersion: 1, citationSetState: "complete", evidenceState: "complete",
        locatorRef: null, collectorId: null, missingReason: null, createdAt: day,
      });
      await evidence.insertAnalysis({
        id: randomUUID(), observationId: id, brandId, version: 1, entityVersion: 1,
        ruleVersion: analysisRuleVersion, mentioned: "true", recommended: "true", officialSiteCited: "false",
        evidenceSpan: null, status: "classified", revisedFrom: null, reason: null, reviewerId: null, createdAt: day,
      });
    }
    const legacyView = await readEvidenceOverview(db, owner, {
      brandId, sourceMode: "model_api", channel: "unknown", region: "CN", requestedNetworkMode: "off",
    }, memoryCache(), clock);
    assert.equal(legacyView.sampleCount, 2);
    assert.equal(legacyView.fixedQuestionCoverage.status, "unknown");
    assert.equal(legacyView.fixedQuestionCoverage.reason, "unlinked-legacy-records");
    assert.equal(legacyView.metrics.recommended.fixedQuestions, null);
    assert.equal(legacyView.metrics.recommended.coveredQuestions, 2);

    // Two frozen prompt sets in one scope -> multiple-prompt-sets unknown
    const multiOwner = await insertUser(db, "MultiOwner");
    const multi = await seedBrandWithChannel(db, multiOwner);
    const mq1 = { id: randomUUID(), text: "版本一题" };
    const mq2 = { id: randomUUID(), text: "版本二题" };
    const set1 = await insertPromptSet(db, multi.brandId, { version: 1, questions: [mq1] });
    const set2 = await insertPromptSet(db, multi.brandId, { version: 2, questions: [mq2] });
    const r1 = await insertRun(db, {
      owner: multiOwner, brandId: multi.brandId, promptSetId: set1.promptSetId, promptSetVersion: 1, channelId: multi.channelId, status: "succeeded",
      questionSlots: [{ questionId: mq1.id, text: mq1.text, natural: true, slotStatus: "succeeded" }],
    });
    const r2 = await insertRun(db, {
      owner: multiOwner, brandId: multi.brandId, promptSetId: set2.promptSetId, promptSetVersion: 2, channelId: multi.channelId, status: "succeeded",
      questionSlots: [{ questionId: mq2.id, text: mq2.text, natural: true, slotStatus: "succeeded" }],
    });
    await ingestSlot(db, { owner: multiOwner, brandId: multi.brandId, slot: r1.slots[0] });
    await ingestSlot(db, { owner: multiOwner, brandId: multi.brandId, slot: r2.slots[0] });
    const multiView = await readEvidenceOverview(db, multiOwner, {
      brandId: multi.brandId, sourceMode: "model_api", channel: multi.channelKey, region: "CN", requestedNetworkMode: "off",
    }, memoryCache(), clock);
    assert.equal(multiView.fixedQuestionCoverage.status, "unknown");
    assert.equal(multiView.fixedQuestionCoverage.reason, "multiple-prompt-sets");
    assert.equal(multiView.metrics.recommended.fixedQuestions, null);
    assert.equal(channelKey.includes("@1"), true);
  });
}
