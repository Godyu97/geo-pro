import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { inspectCitationSource, readCitationSources, readCompetitorWorkspace } from "../../src/features/competitors/commands.ts";
import { supportCitationFlagsQuery, supportPopulationQuery } from "../../src/features/competitors/support-dao.ts";
import { readAnswerSupport } from "../../src/features/competitors/support.ts";
import { readObservation } from "../../src/features/evidence/commands.ts";
import { functionalMockMarker } from "../../src/features/functional-mock/mode.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { grantBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const at = (minute) => new Date(Date.UTC(2026, 10, 26, 0, minute)).toISOString();
const brandFields = {
  name: "测试品牌", description: "隔离算例", website: "https://brand.example.invalid",
  aliases: [], region: "CN", language: "zh-CN", competitors: [], questions: [],
};
const fp = "0".repeat(64);

async function account(db) {
  const id = randomUUID();
  await queryWithParameters(db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, "Fixture user", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true]);
  return id;
}

async function seed(db) {
  const ownerId = await account(db);
  const brandId = randomUUID();
  const groupId = await ensurePersonalGroup(db, ownerId, at(0));
  const brands = new BrandDao(db);
  await brands.insertBrand(ownerId, brandId, at(0), groupId);
  await brands.insertVersion(brandId, 1, brandFields, at(0));
  const promptSetId = randomUUID();
  const clusterId = randomUUID();
  const questions = ["如何挑选这类设备？", "有哪些安装条件？", "比较指定品牌。"].map((text, index) => ({
    id: randomUUID(), text, clusterId, source: "manual", sourceNote: "", type: index === 2 ? "comparison" : "discovery",
    stage: "consider", region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: index !== 2,
  }));
  await new PromptDao(db, brandId).insertSet({
    id: promptSetId, setId: promptSetId, version: 1, entityVersion: 1, region: "CN", language: "zh-CN",
    createdAt: at(0), content: {
      questions, clusters: [{ id: clusterId, audience: "买家", intent: "选型", primaryPage: "", conversionAction: "" }],
    },
  });
  const protocolId = randomUUID();
  const protocol = async (version, searchRequired, newSessionRequired) => queryWithParameters(db,
    `INSERT INTO sampling_protocol (id, protocol_id, brand_id, owner_id, version, new_session_required, search_required,
      target_region, timezone, status, fingerprint, operation_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'CN', 'Asia/Shanghai', 'frozen', ?, ?, ?)`,
    [randomUUID(), protocolId, brandId, ownerId, version, newSessionRequired, searchRequired, String(version).repeat(64), randomUUID(), at(0)]);
  await protocol(1, 0, 0);
  await protocol(2, 1, 1);
  return { ownerId, brandId, promptSetId, protocolId, questions };
}

async function addAnswer(db, fixture, {
  minute, question = 0, citationSetState = "complete", version = 1, track = "model_api", protocol = 1,
  requestedNetworkMode = "unknown", networkTrigger = "unknown", newSession = "unknown", synthetic = false, marker = false, retry = false,
  draft = false, observedRegion = "unknown",
}) {
  const { ownerId, brandId, promptSetId, protocolId, questions } = fixture;
  const runId = randomUUID();
  const slotId = randomUUID();
  const attemptId = randomUUID();
  const id = randomUUID();
  const official = track === "model_api";
  const answerText = marker ? `${functionalMockMarker}合成标记` : "保留原文，不翻译。";
  const time = at(minute);
  await queryWithParameters(db, `INSERT INTO monitoring_run (
    id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
    repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
    requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor, status, sampling_complete, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, 1, 1, 'CN', 'zh-CN', ?, ?, ?, ?, 0, 'succeeded', 1, ?)`,
  [runId, brandId, ownerId, randomUUID(), fp, track, promptSetId, requestedNetworkMode, official ? "CNY" : null, official ? 0 : null, official ? 0 : null, time]);
  if (protocol) await queryWithParameters(db, `INSERT INTO run_protocol_pin
    (run_id, brand_id, owner_id, protocol_id, version, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  [runId, brandId, ownerId, protocolId, protocol, time]);
  await queryWithParameters(db, `INSERT INTO monitoring_slot (
    id, run_id, brand_id, question_id, natural_question, channel_id, channel_version, repeat_index, status, created_at
    ) VALUES (?, ?, ?, ?, 1, 'scope-fixture', ?, 1, 'queued', ?)`, [slotId, runId, brandId, questions[question].id, version, time]);
  const attempt = (attempt, ordinal, disposition) => queryWithParameters(db, `INSERT INTO monitoring_attempt (
    id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, raw_text, cost_state, created_at
    ) VALUES (?, ?, ?, ?, 'sampling', ?, ?, ?, ?, ?, 'none', ?)`,
  [attempt, slotId, runId, brandId, ordinal, synthetic ? "isolated" : "official_api", Number(synthetic), disposition, answerText, time]);
  const retryId = retry ? randomUUID() : null;
  if (retryId) await attempt(retryId, 1, "safe_failure");
  await attempt(attemptId, retry ? 2 : 1, "adopted");
  await queryWithParameters(db, "UPDATE monitoring_slot SET status = 'succeeded', adopted_attempt_id = ? WHERE id = ?", [attemptId, slotId]);
  await queryWithParameters(db, `INSERT INTO answer_observation (
    id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
    fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state, evidence_state,
    created_at, target_region, observed_region, network_trigger, new_session
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CN', 'zh-CN', ?, 1, ?, ?, ?, 'CN', ?, ?, ?)`,
  [id, brandId, ownerId, slotId, draft ? retryId : attemptId, track, official ? "official_api" : "manual",
    questions[question].text, answerText, fp, time, requestedNetworkMode, citationSetState, draft ? "draft_evidence" : "complete",
    time, observedRegion, networkTrigger, newSession]);
  return id;
}

async function addLink(db, fixture, answer, {
  ownership = "third_party", support, origin = "provider_native", status = "reachable",
} = {}) {
  const id = randomUUID();
  const url = `https://fixture.example.invalid/${id}`;
  await queryWithParameters(db, `INSERT INTO answer_citation
    (id, observation_id, brand_id, raw_url, normalized_url, citation_origin, ownership, page_status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [id, answer, fixture.brandId, url, url, origin, ownership, status, at(0)]);
  if (support) await queryWithParameters(db, `INSERT INTO source_inspection
    (id, brand_id, owner_id, citation_id, state, support, page_live, readable, author_known, supports_brand, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'resolved', ?, 1, 1, 1, ?, ?, ?)`,
  [randomUUID(), fixture.brandId, fixture.ownerId, id, support, Number(support === "supports"), at(0), at(0)]);
  return id;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: frozen answer support, coverage, scope, access and batched plans`, async (t) => {
    const database = await testDatabase(kind);
    t.after(() => database.cleanup());
    const db = database.connection;
    const fixture = await seed(db);
    const { ownerId, brandId } = fixture;
    const scope = { ownerId, brandId, sourceMode: "model_api", channel: "scope-fixture@1" };
    const adds = (options) => addAnswer(db, fixture, options);
    const link = (answer, options) => addLink(db, fixture, answer, options);
    const positive = await adds({ minute: 1, retry: true });
    const negative = await adds({ minute: 2 });
    const empty = await adds({ minute: 3 });
    const partial = await adds({ minute: 4, citationSetState: "partial" });
    for (let index = 0; index < 3; index++) await link(positive, { support: "supports" });
    await link(negative, { support: "does_not_support" });

    const statements = [];
    const counted = { kind, query: (sql, values) => { statements.push(sql); return db.query(sql, values); } };
    let result = await readAnswerSupport(counted, { ...scope, to: at(4) }, true);
    let [group] = result.groups;
    assert.deepEqual(group.totals, { eligible: 4, judged: 3, positive: 1 });
    assert.equal(group.equalWeight, 1 / 3);
    assert.equal(group.coveredQuestions, 1);
    assert.equal(group.questions.length, 2);
    assert.deepEqual(group.questions[0].reasons, { partial: 1 });
    assert.deepEqual(Object.fromEntries(group.questions[0].answers.map(({ id, verdict }) => [id, verdict])), {
      [positive]: "supports", [negative]: "doesNotSupport", [empty]: "doesNotSupport", [partial]: "unknown",
    });
    assert.equal(statements.length, 3);
    const old = await readCitationSources(db, ownerId, brandId, "model_api");
    assert.equal(old.linkSupportSummary.supportRate, 3 / 4);
    const partialOnly = await readAnswerSupport(db, { ...scope, from: at(4), to: at(4) }, true);
    assert.equal(partialOnly.groups[0].equalWeight, null);
    assert.deepEqual(partialOnly.groups[0].questions[0].reasons, { partial: 1 });

    await link(empty, { origin: "search_candidate", support: "supports" });
    await link(empty, { origin: "analyst_found", support: "supports" });
    await link(positive, { ownership: "unknown" });
    await link(partial, { support: "supports" });
    await adds({ minute: 4, retry: true, draft: true });
    await adds({ minute: 4, synthetic: true });
    await adds({ minute: 4, marker: true });
    await adds({ minute: 4, question: 2 });
    await adds({ minute: 4, observedRegion: "US" });
    await adds({ minute: 4, protocol: 2 });
    const second = await adds({ minute: 5, question: 1 });
    await link(second, { support: "supports" });
    assert.deepEqual((await readAnswerSupport(db, { ...scope, to: at(4) }, true)).groups[0].totals,
      { eligible: 4, judged: 3, positive: 1 });

    const reference = await adds({ minute: 6, version: 2 });
    await link(reference, { ownership: "owned_domain" });
    await link(reference, { ownership: "owned_account", support: "supports" });
    const consumer = await adds({ minute: 7, track: "consumer_ui" });
    await link(consumer, { origin: "consumer_visible", support: "supports" });
    const owner = await adds({ minute: 8, protocol: 2, requestedNetworkMode: "on", networkTrigger: "triggered", newSession: "true" });
    await link(owner, { ownership: "owned_domain" });
    await adds({ minute: 9, protocol: 0 });
    const unjudged = await adds({ minute: 11 });
    await link(unjudged);
    const unknown = await adds({ minute: 12 });
    await link(unknown, { ownership: "unknown", support: "supports" });
    const restricted = await adds({ minute: 13 });
    await link(restricted, { status: "restricted" });
    await adds({ minute: 14, citationSetState: "missing" });
    await adds({ minute: 15, citationSetState: "unsupported" });

    const selected = { channel: scope.channel, to: at(5) };
    const member = await account(db);
    const reader = await account(db);
    const outsider = await account(db);
    const memberGrant = await grantBrandMember(db, ownerId, { userId: member, brandId, role: "member", expiresAt: null }, at(0));
    assert.equal(memberGrant.error, undefined);
    const readerGrant = await grantBrandMember(db, ownerId, { userId: reader, brandId, role: "read_only", expiresAt: null }, at(0));
    assert.equal(readerGrant.error, undefined);

    // The first answer contributes one vote even when its links exceed the detail limit.
    await db.transaction(async (tx) => {
      for (let index = 0; index < 201; index++) await addLink(tx, fixture, positive, { support: "supports" });
    });
    statements.length = 0;
    const started = performance.now();
    const expanded = await readAnswerSupport(counted, { ...scope, to: at(5) }, true);
    const elapsed = performance.now() - started;
    assert.equal(statements.length, 3);
    assert.deepEqual(expanded.groups[0].totals, { eligible: 5, judged: 4, positive: 2 });

    const workspace = await readCompetitorWorkspace(db, member, brandId, undefined, "model_api", selected);
    const sources = await readCitationSources(db, member, brandId, "model_api", selected);
    assert.deepEqual(workspace.supportSummary, sources.supportSummary);
    assert.equal(workspace.sourcesTruncated, true);
    assert.equal(sources.truncated, true);
    [group] = workspace.supportSummary.groups;
    assert.deepEqual(group.totals, { eligible: 5, judged: 4, positive: 2 });
    assert.equal(group.equalWeight.toFixed(6), "0.666667");
    assert.equal(group.totals.positive / group.totals.judged, 0.5);
    assert.ok(group.questions[0].answers.some((answer) => answer.id === positive));
    assert.equal((await readObservation(db, member, positive)).observation.answerText, "保留原文，不翻译。");

    const readerWorkspace = await readCompetitorWorkspace(db, reader, brandId, undefined, "model_api", selected);
    assert.deepEqual(readerWorkspace.supportSummary.groups[0].totals, group.totals);
    assert.ok(readerWorkspace.supportSummary.groups[0].questions.every((question) => !question.answers.length));
    assert.equal(JSON.stringify(readerWorkspace).includes(positive), false);
    assert.equal(await readObservation(db, reader, positive), null);
    assert.equal((await readCompetitorWorkspace(db, outsider, brandId)).error, "NOT_FOUND");
    assert.ok(await revokeBrandGrant(db, ownerId, memberGrant.grant.id, at(30)));
    assert.equal((await readCompetitorWorkspace(db, member, brandId)).error, "NOT_FOUND");
    assert.equal(await readObservation(db, member, positive), null);

    const otherVersion = await readCitationSources(db, ownerId, brandId, "model_api", { channel: "scope-fixture@2" });
    assert.deepEqual(otherVersion.supportSummary.groups[0].totals, { eligible: 1, judged: 1, positive: 0 });
    assert.ok(otherVersion.citations.every((citation) => citation.observationId === reference));
    const consumerScope = await readCitationSources(db, ownerId, brandId, "consumer_ui", selected);
    assert.deepEqual(consumerScope.supportSummary.groups, []);
    const consumerResult = await readCitationSources(db, ownerId, brandId, "consumer_ui", { channel: scope.channel });
    assert.deepEqual(consumerResult.supportSummary.groups[0].totals, { eligible: 1, judged: 1, positive: 1 });
    const all = await readAnswerSupport(db, { ...scope, channel: undefined }, true);
    assert.deepEqual(all.groups.map((item) => [item.conditions.channel, item.conditions.protocolVersion]).sort(),
      [["scope-fixture@1", null], ["scope-fixture@1", 1], ["scope-fixture@1", 2], ["scope-fixture@2", 1]]);
    const unknownWindow = await readAnswerSupport(db, { ...scope, from: at(11) }, false);
    assert.deepEqual(unknownWindow.groups[0].totals, { eligible: 5, judged: 0, positive: 0 });
    assert.deepEqual(unknownWindow.groups[0].questions[0].reasons, { unsupported: 1, missing: 1, limited: 1, unknownOwnership: 1, unjudged: 1 });

    const inspect = await inspectCitationSource(db, ownerId, {
      brandId, citationId: otherVersion.citations[0].citationId, pageLive: true, authorKnown: true, readable: true, supportsBrand: true,
    });
    assert.equal(inspect.citationKept, true);

    await db.transaction(async (tx) => {
      for (let index = 0; index < 101; index++) await addAnswer(tx, fixture, { minute: 21 });
    });
    statements.length = 0;
    const batched = await readAnswerSupport(counted, { ...scope, from: at(21), to: at(21) }, false);
    assert.deepEqual(batched.groups[0].totals, { eligible: 101, judged: 101, positive: 0 });
    assert.equal(statements.length, 4);

    await db.query("ANALYZE");
    const explain = kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN (ANALYZE, COSTS OFF) ";
    const population = supportPopulationQuery({ ...scope, to: at(5) });
    const citations = supportCitationFlagsQuery(ownerId, brandId, [positive, negative, empty, second]);
    const oneAnswer = supportCitationFlagsQuery(ownerId, brandId, [negative]);
    const plans = await Promise.all([population, citations, oneAnswer].map((query) =>
      queryWithParameters(db, explain + query.sql, query.values)));
    assert.match(JSON.stringify(plans[0]), /monitoring_slot|SEARCH s USING INDEX/);
    assert.match(JSON.stringify(plans[1]), /answer_citation/);
    assert.match(JSON.stringify(plans[1]), /source_inspection|SEARCH i USING INDEX/);
    assert.match(JSON.stringify(plans[2]), /answer_citation_(brand|observation)_idx/);
    assert.match(JSON.stringify(plans[2]), /source_inspection_(citation_uidx|brand_idx)/);
    t.diagnostic(`Three reads for five answers and over 200 links (${elapsed.toFixed(1)} ms), four reads for 101 answers.`);
    for (const plan of plans) t.diagnostic(plan.map((row) => Object.values(row).join(" ")).join("\n"));
  });
}
