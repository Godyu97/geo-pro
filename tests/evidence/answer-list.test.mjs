import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  answerListFilterActive,
  answerListFiltersFromSearch,
  answerListPath,
  clusterForAnswer,
  clusterOptions,
  filterAnswerList,
} from "../../src/features/evidence/answer-list.ts";
import { answerListRows, readAnswerListContext } from "../../src/features/evidence/answer-list-context.ts";
import { answerListContextQuery, scopedObservationIdsQuery } from "../../src/features/evidence/dao.ts";
import { readEvidenceAnswerList, readEvidenceOverview } from "../../src/features/evidence/overview-commands.ts";
import { invalidateEvidenceOverview } from "../../src/features/evidence/overview-cache.ts";
import { analysisRuleVersion } from "../../src/features/evidence/rules.ts";
import { overviewScopeFromSearch } from "../../src/features/evidence/overview-contracts.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { memoryCache, openCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";
import { seedFrozenQuestions } from "./frozen-question-fixture.mjs";

const capturedAt = "2026-11-20T08:00:00.000Z";
const fields = {
  name: "乙品牌", description: "Synthetic brand for answer list filters", website: "https://yi.example.com",
  aliases: ["乙"], region: "CN", language: "zh-CN", competitors: [], questions: [],
};

function item(partial) {
  return {
    observationId: randomUUID(),
    questionText: "普通问题",
    answerText: "普通回答",
    clusterId: null,
    mentioned: "true",
    recommended: "true",
    officialSiteCited: "false",
    citationSetState: "complete",
    ...partial,
  };
}

function question(clusterId, text) {
  return {
    id: randomUUID(), clusterId, text, source: "manual", sourceNote: "", type: "discovery", stage: "consider",
    region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: false,
  };
}

function cluster(id, audience, intent) {
  return { id, audience, intent, primaryPage: "", conversionAction: "" };
}

test("keyword, cluster and unknown filters keep false separate from unknown", () => {
  const installCluster = randomUUID();
  const budgetCluster = randomUUID();
  const install = item({ questionText: "如何安装这个设备", clusterId: installCluster, recommended: "true" });
  const maintain = item({ questionText: "日常维护怎么做", clusterId: installCluster, recommended: "false" });
  const budget = item({ questionText: "预算大概多少", clusterId: budgetCluster, recommended: "unknown" });
  const parts = item({
    questionText: "配件是否通用",
    answerText: "需要核对密封圈型号",
    clusterId: budgetCluster,
    mentioned: "unknown",
    recommended: "true",
    officialSiteCited: "unknown",
  });
  const rows = [install, maintain, budget, parts];

  assert.deepEqual(filterAnswerList(rows, { q: "安装" }).map((row) => row.observationId), [install.observationId]);
  assert.deepEqual(
    filterAnswerList(rows, { cluster: installCluster }).map((row) => row.observationId),
    [install.observationId, maintain.observationId],
  );
  assert.deepEqual(filterAnswerList(rows, { recommended: "unknown" }).map((row) => row.observationId), [budget.observationId]);
  assert.deepEqual(filterAnswerList(rows, { recommended: "false" }).map((row) => row.observationId), [maintain.observationId]);
  assert.deepEqual(filterAnswerList(rows, { mentioned: "unknown" }).map((row) => row.observationId), [parts.observationId]);
  assert.deepEqual(filterAnswerList(rows, { mentioned: "false" }), []);
  assert.deepEqual(filterAnswerList(rows, { officialSiteCited: "unknown" }).map((row) => row.observationId), [parts.observationId]);
  assert.deepEqual(filterAnswerList(rows, { q: "密封圈" }).map((row) => row.observationId), [parts.observationId]);
  assert.deepEqual(filterAnswerList(rows, { q: "INSTALL" }).map((row) => row.observationId), []);
  const english = item({ questionText: "How to install the unit", answerText: "Follow the guide." });
  assert.equal(filterAnswerList([english], { q: "install" })[0].observationId, english.observationId);
  assert.equal(answerListFiltersFromSearch({ recommended: "no" }).success, false);
  assert.equal(answerListFilterActive({}), false);
});

test("return query keeps list filters and the original scope", () => {
  const brandId = randomUUID();
  const clusterId = randomUUID();
  const scope = {
    brandId,
    sourceMode: "model_api",
    channel: "official-test@2",
    region: "CN",
    requestedNetworkMode: "off",
    from: "2026-11-20T00:00:00.000Z",
    to: "2026-11-20T23:59:59.999Z",
  };
  const frozenQuestion = { promptSetId: randomUUID(), questionId: randomUUID() };
  for (const [key, invalid] of [["networkTrigger", "on"], ["eligibility", "true"], ["analysisRuleVersion", "<v1>"]]) {
    assert.equal(answerListFiltersFromSearch({ [key]: invalid }).success, false);
    assert.equal(answerListFiltersFromSearch({ [key]: [invalid, ""] }).success, false);
    assert.equal(answerListFilterActive(answerListFiltersFromSearch({ [key]: "" }).data), false);
  }
  const filter = { networkTrigger: "unknown", eligibility: "excluded", analysisRuleVersion: "s-m0-06-v1", q: "安装&维护", cluster: clusterId, frozenQuestion, mentioned: "true", recommended: "unknown", officialSiteCited: "false", citationSetState: "complete", observedRegion: "SG" };
  const href = answerListPath("/dashboard/monitoring/answers", scope, filter);
  const params = Object.fromEntries(new URL(href, "http://localhost").searchParams.entries());
  assert.equal(params.track, "model_api");
  assert.equal(params.channelId, "official-test");
  assert.equal(params.clusterId, clusterId);
  assert.equal(overviewScopeFromSearch({ ...params, channelId: "other-channel" }).success, false);
  assert.equal(overviewScopeFromSearch({ brandId, track: "consumer_ui", sourceMode: "model_api" }).data.sourceMode, "consumer_ui");
  assert.deepEqual(answerListFiltersFromSearch({ cluster: clusterId }).data, { cluster: clusterId });
  const parsedScope = overviewScopeFromSearch(params, { brandId, sourceMode: "consumer_ui" });
  const parsedFilter = answerListFiltersFromSearch(params);
  assert.equal(parsedScope.success, true);
  assert.equal(parsedFilter.success, true);
  assert.equal(parsedScope.data.sourceMode, "model_api");
  assert.equal(parsedScope.data.channel, "official-test@2");
  assert.equal(parsedScope.data.region, "CN");
  assert.equal(parsedScope.data.requestedNetworkMode, "off");
  assert.equal(parsedScope.data.from, scope.from);
  assert.equal(parsedScope.data.to, scope.to);
  assert.deepEqual(parsedFilter.data, filter);
  assert.deepEqual(answerListFiltersFromSearch({ citationSetState: "" }).data, {});
  assert.equal(answerListFiltersFromSearch({ citationSetState: "unknown" }).success, false);
  assert.equal(answerListFiltersFromSearch({ citationSetState: ["complete", "partial"] }).success, false);
  assert.equal(answerListFilterActive({ citationSetState: "partial" }), true);
  assert.equal(answerListFilterActive({ observedRegion: "unknown" }), true);
  for (const [raw, expected] of [[" sg ", "SG"], ["Unknown", "unknown"], ["", undefined]]) {
    assert.equal(answerListFiltersFromSearch({ observedRegion: raw }).data.observedRegion, expected);
  }
  for (const invalid of ["Singapore", "S1", "ß", ["SG", "CN"]]) {
    assert.equal(answerListFiltersFromSearch({ observedRegion: invalid }).success, false);
  }
  assert.equal(answerListFiltersFromSearch({ promptSetId: frozenQuestion.promptSetId }).success, false);
  assert.equal(answerListFiltersFromSearch({ questionId: frozenQuestion.questionId }).success, false);
  assert.equal(answerListFiltersFromSearch({ ...params, questionId: [frozenQuestion.questionId, randomUUID()] }).success, false);
  assert.equal(answerListFiltersFromSearch({ ...params, promptSetId: "" }).success, false);
  assert.equal("q" in parsedScope.data, false);

  const rows = [
    item({
      questionText: "如何安装&维护这个设备",
      networkTrigger: "unknown", eligibility: "excluded", analysisRuleVersion: "s-m0-06-v1",
      clusterId,
      frozenQuestion,
      mentioned: "true",
      recommended: "unknown",
      officialSiteCited: "false",
    }),
    item({ questionText: "别的问题", clusterId: randomUUID(), recommended: "false" }),
  ];
  const first = filterAnswerList(rows, filter).map((row) => row.observationId);
  const second = filterAnswerList(rows, parsedFilter.data).map((row) => row.observationId);
  assert.deepEqual(second, first);
  assert.equal(first.length, 1);

  const linkedId = randomUUID();
  const latestId = randomUUID();
  const questionId = randomUUID();
  const linked = new Map([[ "set-a", {
    questions: [{ id: questionId, text: "如何安装这个设备", clusterId: linkedId }],
    clusters: [{ id: linkedId, audience: "安装用户", intent: "完成安装" }],
  }]]);
  const latest = {
    questions: [{ id: randomUUID(), text: "如何安装这个设备", clusterId: latestId }],
    clusters: [{ id: latestId, audience: "旧簇", intent: "旧意图" }],
  };
  assert.equal(clusterForAnswer({
    questionText: "如何安装这个设备", questionId, promptSetId: "set-a",
  }, linked, latest)?.id, linkedId);
  assert.equal(clusterForAnswer({
    questionText: "如何安装这个设备", questionId: null, promptSetId: null,
  }, linked, latest)?.id, latestId);
  assert.equal(clusterForAnswer({
    questionText: "如何安装这个设备", questionId, promptSetId: "missing",
  }, linked, latest), null);

  const options = clusterOptions(
    [{ id: clusterId, audience: "", intent: "" }],
    randomUUID(),
    (index) => `未命名 ${index}`,
  );
  assert.equal(options.length, 2);
  assert.equal(options[0].label, "未命名 1");
});

function sha(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function account(db) {
  const id = randomUUID();
  await queryWithParameters(db, 'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, "List owner", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true]);
  return id;
}

async function insertObservation(db, row) {
  const sourceMode = row.sourceMode ?? "model_api";
  const captureMethod = sourceMode === "model_api" ? "official_api" : "manual";
  const targetRegion = row.targetRegion ?? "CN";
  const time = row.capturedAt ?? capturedAt;
  await queryWithParameters(db, `INSERT INTO answer_observation (
    id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
    fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
    evidence_state, locator_ref, collector_id, missing_reason, created_at,
    target_region, observed_region, new_session, product_mode, network_trigger
  ) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, 'zh-CN', 'off', 1, ?, 'complete', NULL, NULL, NULL, ?, ?, ?, 'unknown', 'unknown', 'unknown')`, [
    row.id, row.brandId, row.ownerId, sourceMode, captureMethod, row.questionText, row.answerText, row.fingerprint,
    time, targetRegion, row.citationSetState ?? "complete", time, targetRegion, row.observedRegion ?? "CN",
  ]);
  await queryWithParameters(db, `INSERT INTO answer_analysis_version (
    id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
    official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
  ) VALUES (?, ?, ?, 1, 1, ?, ?, ?, ?, NULL, 'classified', NULL, NULL, NULL, ?)`, [
    randomUUID(), row.id, row.brandId, row.ruleVersion ?? analysisRuleVersion, row.mentioned, row.recommended, row.officialSiteCited, time,
  ]);
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: observed region narrows only captured answers inside the authorized scope`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const ownerId = await account(db);
    const outsider = await account(db);
    const brandId = randomUUID();
    const otherBrand = randomUUID();
    const brands = new BrandDao(db);
    for (const [id, owner] of [[brandId, ownerId], [otherBrand, outsider]]) {
      await brands.insertBrand(owner, id, capturedAt);
      await brands.insertVersion(id, 1, fields, capturedAt);
    }
    async function save(observedRegion, overrides = {}) {
      const id = randomUUID();
      await insertObservation(db, {
        ...item({ questionText: `Question ${id}` }),
        id, ownerId, brandId, fingerprint: sha(id), observedRegion, ...overrides,
      });
      return id;
    }
    const cn = await save("CN");
    const sg = await save("SG");
    const unknown = await save("unknown");
    await save("SG", { sourceMode: "consumer_ui" });
    await save("SG", { ownerId: outsider, brandId: otherBrand });
    await save("SG", { targetRegion: "US" });
    await save("SG", { capturedAt: "2026-11-19T08:00:00.000Z" });
    await save("SG", { capturedAt: "2026-11-21T08:00:00.000Z" });

    const scope = { brandId, sourceMode: "model_api", region: "CN", from: capturedAt, to: capturedAt };
    const built = scopedObservationIdsQuery({ ...scope, ownerId, observedRegion: "SG" });
    const matches = await queryWithParameters(db, built.sql, built.values);
    assert.deepEqual(matches.map((row) => row.id), [sg]);
    const explain = kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN (ANALYZE, COSTS OFF) ";
    const plan = await queryWithParameters(db, explain + built.sql, built.values);
    assert.match(JSON.stringify(plan), /answer_observation.*_idx/);
    console.log(`${kind} observed region query plan: ${JSON.stringify(plan)}`);

    for (const driver of process.env.REDIS_URL ? ["memory", "redis"] : ["memory"]) {
      const cache = driver === "memory" ? memoryCache() : openCache({ ...process.env, GEO_CACHE_DRIVER: "redis" });
      try {
        const clock = () => capturedAt;
        const statements = [];
        const watched = {
          ...db,
          query(sql, values) {
            statements.push(sql);
            return db.query(sql, values);
          },
        };
        const ids = (view) => view.answers.map((answer) => answer.observationId).sort();
        const baseline = await readEvidenceOverview(db, ownerId, scope, cache, clock);
        const select = (value) => readEvidenceAnswerList(watched, ownerId, scope, value, cache, clock);
        for (const [region, expected] of [
          ["SG", [sg]], ["unknown", [unknown]], ["CN", [cn]], ["JP", []], [undefined, [cn, sg, unknown].sort()],
        ]) {
          statements.length = 0;
          const start = performance.now();
          const list = await select(region);
          assert.deepEqual(ids(list), expected);
          assert.equal(list.scope.observedRegion, region);
          assert.equal(list.hasScopedAnswers, true);
          assert.deepEqual(list.channelOptions, baseline.channelOptions);
          assert.equal(statements.filter((sql) => sql.includes("o.observed_region =")).length, region ? 1 : 0);
          assert.ok(statements.every((sql) => !sql.includes('AS "naturalQuestion"')));
          console.log(`${kind}/${driver} warm list ${region ?? "any"}: ${statements.length} SQL, ${(performance.now() - start).toFixed(1)} ms`);
        }
        assert.deepEqual(await readEvidenceOverview(db, ownerId, scope, cache, clock), baseline);
        assert.deepEqual(await readEvidenceAnswerList(db, outsider, scope, "SG", cache, clock), { error: "NOT_FOUND" });
      } finally {
        await invalidateEvidenceOverview(ownerId, brandId, cache);
      }
    }
  });

  test(`${kind}: saved citation states intersect the authorized brand, track and channel without changing C/Jc`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const ownerId = await account(db);
    const brandId = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(ownerId, brandId, capturedAt);
    await brands.insertVersion(brandId, 1, fields, capturedAt);
    const query = (sql, values) => queryWithParameters(db, sql, values);
    const ids = new Map();
    async function save(citationSetState, sourceMode) {
      const id = randomUUID();
      await insertObservation(db, {
        ...item({ questionText: `Saved state ${citationSetState}` }),
        id, ownerId, brandId, fingerprint: sha(id), citationSetState, sourceMode,
      });
      return id;
    }
    for (const state of ["complete", "partial", "missing", "unsupported"]) {
      ids.set(state, await save(state, "model_api"));
    }
    const consumerPartial = await save("partial", "consumer_ui");
    const frozen = await seedFrozenQuestions(query, { ownerId, brandId, entityVersion: 1 });
    await query("UPDATE answer_observation SET citation_set_state = 'partial' WHERE id = ?", [frozen.other]);

    const scope = { brandId, sourceMode: "model_api", channel: "unknown" };
    const clock = () => capturedAt;
    const snapshot = () => Promise.all([
      query("SELECT * FROM answer_observation WHERE brand_id = ? ORDER BY id", [brandId]),
      query("SELECT * FROM answer_analysis_version WHERE brand_id = ? ORDER BY id", [brandId]),
      query("SELECT * FROM answer_citation WHERE brand_id = ? ORDER BY id", [brandId]),
    ]);
    const before = await snapshot();
    const overview = await readEvidenceOverview(db, ownerId, scope, memoryCache(), clock);
    assert.equal(overview.answers.length, 4);
    const rowsFor = async (answers) => {
      const context = await readAnswerListContext(db, ownerId, brandId, answers.map((answer) => answer.observationId), false);
      const details = answerListRows(answers, context);
      return answers.map((answer) => {
        const { answerText, citationSetState, cluster } = details.get(answer.observationId);
        assert.equal(answerText, "");
        return { ...answer, answerText, citationSetState, clusterId: cluster?.id ?? null };
      });
    };
    const rows = await rowsFor(overview.answers);
    for (const [state, id] of ids) {
      assert.deepEqual(filterAnswerList(rows, { citationSetState: state }).map((row) => row.observationId), [id]);
    }
    assert.deepEqual(filterAnswerList(rows, { citationSetState: "partial", q: "unsupported" }), []);
    const selected = async (otherScope) => {
      const view = await readEvidenceOverview(db, ownerId, otherScope, memoryCache(), clock);
      return filterAnswerList(await rowsFor(view.answers), { citationSetState: "partial" }).map((row) => row.observationId);
    };
    assert.deepEqual(await selected({ ...scope, channel: frozen.channel }), [frozen.other]);
    assert.deepEqual(await selected({ ...scope, sourceMode: "consumer_ui", channel: undefined }), [consumerPartial]);
    assert.deepEqual(before[2], []);
    const citation = overview.metrics.officialSiteCited;
    assert.deepEqual([citation.citationComplete, citation.citationJudged], [1, 1]);
    assert.deepEqual(
      (await readEvidenceOverview(db, ownerId, scope, memoryCache(), clock)).metrics,
      overview.metrics,
    );
    assert.deepEqual(await snapshot(), before);
  });

  test(`${kind}: answer list filters stay inside the brand and do not change overview metrics`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await account(db);
    const outsider = await account(db);
    const brand = randomUUID();
    const otherBrand = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brand, capturedAt);
    await brands.insertVersion(brand, 1, fields, capturedAt);
    await brands.insertBrand(outsider, otherBrand, capturedAt);
    await brands.insertVersion(otherBrand, 1, { ...fields, name: "另一品牌" }, capturedAt);

    const installCluster = randomUUID();
    const budgetCluster = randomUUID();
    const decoyCluster = randomUUID();
    const otherCluster = randomUUID();
    const content = {
      clusters: [cluster(installCluster, "安装用户", "完成安装"), cluster(budgetCluster, "预算用户", "比较价格")],
      questions: [
        { ...question(installCluster, "如何安装这个设备"), primary: true },
        question(installCluster, "日常维护怎么做"),
        question(budgetCluster, "预算大概多少"),
        question(budgetCluster, "配件是否通用"),
      ],
    };
    const prompts = new PromptDao(db, brand);
    await prompts.insertSet({
      id: randomUUID(), setId: randomUUID(), version: 1, entityVersion: 1, region: "CN", language: "zh-CN",
      content: {
        clusters: [cluster(decoyCluster, "旧簇", "旧意图")],
        questions: [{ ...question(decoyCluster, "如何安装这个设备"), primary: true }],
      },
      createdAt: "2026-11-19T08:00:00.000Z",
    });
    await prompts.insertSet({
      id: randomUUID(), setId: randomUUID(), version: 1, entityVersion: 1, region: "CN", language: "zh-CN",
      content, createdAt: capturedAt,
    });
    await new PromptDao(db, otherBrand).insertSet({
      id: randomUUID(), setId: randomUUID(), version: 1, entityVersion: 1, region: "CN", language: "zh-CN",
      content: {
        clusters: [cluster(otherCluster, "其他品牌", "相同题目")],
        questions: [{ ...question(otherCluster, "如何安装这个设备"), primary: true }],
      },
      createdAt: capturedAt,
    });

    const install = randomUUID();
    const maintain = randomUUID();
    const budget = randomUUID();
    const parts = randomUUID();
    const unassigned = randomUUID();
    const foreign = randomUUID();
    const rows = [
      { id: install, ruleVersion: "s-m0-06-v1", questionText: "如何安装这个设备", answerText: "按说明书固定", mentioned: "true", recommended: "true", officialSiteCited: "false" },
      { id: maintain, questionText: "日常维护怎么做", answerText: "定期清洁", mentioned: "true", recommended: "false", officialSiteCited: "true" },
      { id: budget, questionText: "预算大概多少", answerText: "暂无明确报价", mentioned: "true", recommended: "unknown", officialSiteCited: "false" },
      { id: parts, questionText: "配件是否通用", answerText: "需要核对密封圈型号", mentioned: "unknown", recommended: "true", officialSiteCited: "unknown" },
      { id: unassigned, questionText: "是否支持户外使用", answerText: "可选户外型号", mentioned: "false", recommended: "false", officialSiteCited: "true" },
    ];
    for (const row of rows) {
      await insertObservation(db, {
        ...row, brandId: brand, ownerId: owner, fingerprint: sha(row.id),
      });
    }
    await insertObservation(db, {
      id: foreign, brandId: otherBrand, ownerId: outsider, questionText: "如何安装这个设备", answerText: "另一品牌也写了密封圈",
      mentioned: "true", recommended: "true", officialSiteCited: "false",
      fingerprint: sha(foreign),
    });

    const scope = { brandId: brand, sourceMode: "model_api" };
    const cache = memoryCache();
    const overview = await readEvidenceOverview(db, owner, scope, cache);
    assert.equal("error" in overview, false);
    assert.equal(overview.sampleCount, 5);
    assert.deepEqual(overview.answers.map((answer) => answer.observationId).sort(), [install, maintain, budget, parts, unassigned].sort());
    assert.equal(overview.metrics.recommended.equalWeight, 0.5);
    assert.equal(overview.metrics.recommended.fixedQuestions, null);
    assert.equal(overview.fixedQuestionCoverage.status, "unknown");
    assert.equal(overview.fixedQuestionCoverage.reason, "unlinked-legacy-records");
    const clusters = new Map(overview.questionClusters.map((row) => [row.cluster?.id ?? null, row]));
    const rates = (id) => Object.values(clusters.get(id).metrics).map((metric) => [metric.equalWeight, metric.coveredQuestions]);
    assert.deepEqual(rates(installCluster), [[1, 2], [0.5, 2], [0.5, 2]]);
    assert.deepEqual(rates(budgetCluster), [[1, 1], [1, 1], [0, 1]]);
    assert.deepEqual(rates(null), [[0, 1], [0, 1], [1, 1]]);
    const clusterQuestions = [...clusters.values()].flatMap((row) => row.questionKeys);
    assert.equal(clusterQuestions.length, overview.metrics.recommended.perQuestion.length);
    assert.equal(new Set(clusterQuestions).size, clusterQuestions.length);

    const context = await readAnswerListContext(db, owner, brand, [...overview.answers.map((answer) => answer.observationId), foreign]);
    assert.equal(context.rows.has(foreign), false);
    const detailed = overview.answers.map((answer) => {
      const row = context.rows.get(answer.observationId);
      const found = content.questions.find((question) => question.text === answer.questionText)?.clusterId;
      assert.equal(row?.promptSetId ?? null, null);
      const clusterId = context.latest?.questions.find((question) => question.text === answer.questionText)?.clusterId;
      assert.equal(clusterId, found);
      return {
        ...answer,
        answerText: row.answerText,
        clusterId,
        mentioned: answer.mentioned,
        recommended: answer.recommended,
        officialSiteCited: answer.officialSiteCited,
      };
    });
    assert.deepEqual(filterAnswerList(detailed, { q: "安装" }).map((row) => row.observationId), [install]);
    assert.deepEqual(filterAnswerList(detailed, { cluster: installCluster }).map((row) => row.observationId).sort(), [install, maintain].sort());
    assert.deepEqual(filterAnswerList(detailed, { recommended: "unknown" }).map((row) => row.observationId), [budget]);
    assert.equal(filterAnswerList(detailed, { recommended: "false" }).some((row) => row.observationId === budget), false);
    assert.deepEqual(filterAnswerList(detailed, { q: "密封圈" }).map((row) => row.observationId), [parts]);
    assert.equal(overview.sampleCount, 5);
    assert.deepEqual(filterAnswerList(detailed, { analysisRuleVersion: "s-m0-06-v1" }).map((a) => a.observationId), [install]);
    assert.equal(filterAnswerList(detailed, { analysisRuleVersion }).length, 4);
    assert.equal(overview.answers.length, 5);

    const built = answerListContextQuery(owner, brand, [install]);
    assert.match(built.sql, /o\.owner_id = \?/);
    assert.match(built.sql, /o\.brand_id = \?/);
    const explainPrefix = kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN (COSTS OFF) ";
    const plan = await queryWithParameters(db, `${explainPrefix}${built.sql}`, built.values);
    console.log(`${kind} answer-list context ${built.values.length} params`);
    console.log(plan.map((row) => JSON.stringify(row)).join("\n"));
    assert.ok(JSON.stringify(plan).length > 20);

    const cacheHit = await readEvidenceOverview(db, owner, scope, cache);
    assert.deepEqual(cacheHit.questionClusters, overview.questionClusters);
    const nextCluster = randomUUID();
    const moved = content.questions[0];
    await prompts.insertSet({
      id: randomUUID(), setId: randomUUID(), version: 1, entityVersion: 1, region: "CN", language: "zh-CN",
      content: {
        clusters: [cluster(nextCluster, "新题集", "新问题簇")],
        questions: [{ ...moved, clusterId: nextCluster }],
      },
      createdAt: "2026-11-21T08:00:00.000Z",
    });
    const nextView = await readEvidenceOverview(db, owner, scope, cache);
    assert.deepEqual(nextView.metrics, overview.metrics);
    assert.deepEqual(nextView.questionClusters.find((row) => row.cluster?.id === nextCluster)?.questionKeys, [sha(moved.text).slice(0, 32)]);
    assert.equal(nextView.questionClusters.find((row) => !row.cluster).questionKeys.length, 4);
  });
}
