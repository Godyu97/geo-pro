import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { listEntityReviews, readEntityReviewWorkspace, recordEntityReviews } from "../../src/features/entity-accuracy/commands.ts";
import {
  entityReviewBodySchema,
  entityReviewErrors,
  entityReviewWriteSchema,
} from "../../src/features/entity-accuracy/contracts.ts";
import {
  entityReviewListQuery,
  entityReviewSamplesQuery,
  entityReviewSavedSamplesQuery,
} from "../../src/features/entity-accuracy/dao.ts";
import { functionalMockMarker } from "../../src/features/functional-mock/mode.ts";
import { grantBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { seedBrandFactClaims } from "./fixtures.mjs";
import { structure, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-22T08:00:00.000Z";
const method = "随机抽检";

test("review writes reject a population rate and keep the insufficient label free of one", async () => {
  assert.equal(entityReviewErrors.INVALID_INPUT, 400);
  assert.equal(entityReviewErrors.NOT_FOUND, 404);
  const brandId = "3160d7dc-1cae-4d26-8ce4-fd2b886c8192";
  const sample = mark(randomUUID(), randomUUID(), { confirmed: true });
  const body = { method, population: 50, marks: [sample] };
  assert.equal(entityReviewBodySchema.safeParse(body).success, true);
  assert.equal(entityReviewBodySchema.safeParse({ ...body, populationRate: 0.04 }).success, false);
  assert.equal(entityReviewWriteSchema.safeParse({ ...body, brandId, overallErrorRate: 0.04 }).success, false);
  assert.equal(entityReviewWriteSchema.safeParse({
    brandId,
    method,
    population: 50,
    marks: [mark(randomUUID(), randomUUID(), { reviewed: false, confirmed: true })],
  }).success, false);
  assert.equal(entityReviewWriteSchema.safeParse({
    brandId,
    method,
    population: 50,
    marks: [mark(randomUUID(), randomUUID(), { fact: "expired", confirmed: true })],
  }).success, false);
  assert.equal(entityReviewWriteSchema.safeParse({
    brandId,
    method,
    population: 50,
    marks: [mark(randomUUID(), randomUUID(), { fact: "conflict", confirmed: true })],
  }).success, false);
  const zh = JSON.parse(await readFile(new URL("../../src/lib/i18n/messages/zh-CN.json", import.meta.url), "utf8"));
  const en = JSON.parse(await readFile(new URL("../../src/lib/i18n/messages/en.json", import.meta.url), "utf8"));
  assert.equal(zh.entityReviews.insufficient.includes("%"), false);
  assert.equal(en.entityReviews.insufficient.includes("%"), false);
  assert.equal(zh.entityReviews.sample.includes("%"), false);
  assert.equal(en.entityReviews.coverage.includes("%"), false);
  for (const catalog of [zh.entityReviews, en.entityReviews]) {
    for (const key of ["savedAnswerLabel", "savedAnswerPlaceholder", "savedAnswerEmpty", "savedAnswerOption", "savedAnswerSummary", "trackModelApi", "trackConsumerUi"]) {
      assert.equal(catalog[key].includes("%"), false);
    }
  }
});

function mark(observationId, analysisVersionId, overrides = {}) {
  return {
    observationId,
    analysisVersionId,
    reviewed: true,
    confirmed: false,
    fact: "active",
    ...overrides,
  };
}

function input(brandId, marks, population = 50) {
  return { brandId, method, population, marks };
}

async function account(db) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, "Entity review owner", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

function watch(db) {
  const captured = [];
  const wrap = (target) => ({
    kind: target.kind,
    query(sql, values) {
      captured.push({ sql, values });
      return target.query(sql, values);
    },
    transaction: target.transaction
      ? (work) => target.transaction((tx) => work(wrap(tx)))
      : undefined,
    savepoint: target.savepoint
      ? (work) => target.savepoint((inner) => work(wrap(inner)))
      : undefined,
  });
  return { captured, connection: wrap(db) };
}

function clockFrom(stamps) {
  let index = 0;
  return () => stamps[Math.min(index++, stamps.length - 1)];
}

async function stored(db, brandId) {
  return queryWithParameters(
    db,
    `SELECT id, observation_id AS "observationId", confirmed_error AS "confirmedError", reviewed, fact
     FROM entity_review WHERE brand_id = ? ORDER BY created_at ASC, id ASC`,
    [brandId],
  );
}

function hides(body, ids) {
  const text = JSON.stringify(body);
  assert.equal(text.includes("%"), false);
  assert.equal(text.includes("0.04"), false);
  assert.equal(text.includes("0.2"), false);
  for (const id of ids) assert.equal(text.includes(id), false);
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: reviewed errors stay a sample ratio and corrections append`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const ddl = await testDatabase(kind, { ddl: true });
      try {
        const db = fixture.connection;
        assert.deepEqual(await structure(db), await structure(ddl.connection));
        const [owner, member, readOnly, outsider] = await Promise.all(Array.from({ length: 4 }, () => account(db)));
        const probe = randomUUID();
        const brand = randomUUID();
        const groupId = await ensurePersonalGroup(db, owner);
        const seeded = await seedBrandFactClaims(db, owner, brand, { extraSamples: 9, groupId });
        const other = await seedBrandFactClaims(db, outsider, probe);
        const readEvidence = () => Promise.all([
          queryWithParameters(db, "SELECT id, answer_text FROM answer_observation ORDER BY id", []),
          queryWithParameters(db, "SELECT id, mentioned, status FROM answer_analysis_version ORDER BY id", []),
        ]);
        const originalEvidence = await readEvidence();
        const memberGrant = await grantBrandMember(db, owner, { brandId: brand, userId: member, role: "member", expiresAt: null });
        assert.ok(memberGrant.grant);
        assert.ok((await grantBrandMember(db, owner, { brandId: brand, userId: readOnly, role: "read_only", expiresAt: null })).grant);
        assert.equal((await readEntityReviewWorkspace(db, member, brand)).canWrite, true);
        assert.equal((await readEntityReviewWorkspace(db, readOnly, brand)).canWrite, false);

        // Verify savedSamples loading: includes discovery answers, picks latest analysis version, excludes draft_evidence & functional-mock, isolates brands
        const memberWorkspace = await readEntityReviewWorkspace(db, member, brand);
        assert.equal(memberWorkspace.samples.length, 12);
        const discoverySample = memberWorkspace.samples.find((item) => item.observationId === seeded.discovery.observationId);
        assert.ok(discoverySample);
        assert.equal(discoverySample.analysisVersionId, seeded.discovery.analysisId);
        assert.equal(discoverySample.analysisVersion, 1);
        assert.equal(discoverySample.sourceMode, "consumer_ui");
        assert.equal(discoverySample.captureMethod, "manual");
        assert.equal(memberWorkspace.samples.some((item) => item.observationId === other.conflict.observationId), false);

        const newerAnalysisId = randomUUID();
        await queryWithParameters(db, `INSERT INTO answer_analysis_version (
            id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
            official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
          ) VALUES (?, ?, ?, 2, 1, 's-m1-03-v1', 'false', 'unknown', 'unknown', NULL, 'revised', ?, 'same_name_different_entity', ?, ?)`, [
          newerAnalysisId, seeded.discovery.observationId, brand, seeded.discovery.analysisId, owner, time,
        ]);
        const draftObsId = randomUUID();
        const draftAnalysisId = randomUUID();
        await queryWithParameters(db, `INSERT INTO answer_observation (
            id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
            fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
            evidence_state, locator_ref, collector_id, missing_reason, created_at,
            target_region, observed_region, new_session, product_mode
          ) VALUES (?, ?, ?, NULL, NULL, 'consumer_ui', 'manual', '草稿问题', '', ?, ?, 'CN', 'zh-CN', 'unknown', 1, 'missing', 'draft_evidence', NULL, NULL, NULL, ?, 'CN', 'unknown', 'unknown', 'unknown')`, [
          draftObsId, brand, owner, "a".repeat(64), time, time,
        ]);
        await queryWithParameters(db, `INSERT INTO answer_analysis_version (
            id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
            official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
          ) VALUES (?, ?, ?, 1, 1, 's-m1-03-v1', 'unknown', 'unknown', 'unknown', NULL, 'needs_review', NULL, NULL, NULL, ?)`, [
          draftAnalysisId, draftObsId, brand, time,
        ]);
        const mockObsId = randomUUID();
        const mockAnalysisId = randomUUID();
        await queryWithParameters(db, `INSERT INTO answer_observation (
            id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
            fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
            evidence_state, locator_ref, collector_id, missing_reason, created_at,
            target_region, observed_region, new_session, product_mode
          ) VALUES (?, ?, ?, NULL, NULL, 'model_api', 'official_api', 'mock 问题', ?, ?, ?, 'CN', 'zh-CN', 'unknown', 1, 'complete', 'complete', NULL, NULL, NULL, ?, 'CN', 'unknown', 'unknown', 'unknown')`, [
          mockObsId, brand, owner, `${functionalMockMarker} 合成回答`, "b".repeat(64), time, time,
        ]);
        await queryWithParameters(db, `INSERT INTO answer_analysis_version (
            id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
            official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
          ) VALUES (?, ?, ?, 1, 1, 's-m1-03-v1', 'unknown', 'unknown', 'unknown', NULL, 'classified', NULL, NULL, NULL, ?)`, [
          mockAnalysisId, mockObsId, brand, time,
        ]);

        const refreshedSamplesWorkspace = await readEntityReviewWorkspace(db, member, brand);
        const updatedDiscoverySample = refreshedSamplesWorkspace.samples.find((item) => item.observationId === seeded.discovery.observationId);
        assert.equal(updatedDiscoverySample.analysisVersionId, newerAnalysisId);
        assert.equal(updatedDiscoverySample.analysisVersion, 2);
        assert.equal(refreshedSamplesWorkspace.samples.some((item) => item.observationId === draftObsId), false);
        assert.equal(refreshedSamplesWorkspace.samples.some((item) => item.observationId === mockObsId), false);
        const savedSamplesPlanQuery = entityReviewSavedSamplesQuery(owner, brand);
        const savedSamplesPlan = JSON.stringify(await queryWithParameters(
          db,
          (kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ") + savedSamplesPlanQuery.sql,
          savedSamplesPlanQuery.values,
        ));
        assert.match(savedSamplesPlan, /answer_analysis_brand_idx|answer_analysis_version_uidx/i);
        assert.match(savedSamplesPlan, /answer_observation_pkey|answer_observation_owner_idx|sqlite_autoindex_answer_observation/i);

        // Clean up extra test analysis/observation rows before readEvidence comparison below
        await queryWithParameters(db, "DELETE FROM answer_analysis_version WHERE id IN (?, ?, ?)", [newerAnalysisId, draftAnalysisId, mockAnalysisId]);
        await queryWithParameters(db, "DELETE FROM answer_observation WHERE id IN (?, ?)", [draftObsId, mockObsId]);
        const clock = clockFrom(Array.from({ length: 20 }, (_, index) =>
          new Date(Date.parse(time) + index * 1000).toISOString(),
        ));
        const samples = [seeded.conflict, ...seeded.extras].map((sample) => ({
          observationId: sample.observationId, analysisVersionId: sample.analysisId,
        }));
        const marks = samples.map((sample, index) => mark(sample.observationId, sample.analysisVersionId, { confirmed: index < 2 }));
        const rejectedWatch = watch(db);
        const rejected = await recordEntityReviews(rejectedWatch.connection, owner, input(brand, [
          mark(randomUUID(), randomUUID(), { reviewed: false, confirmed: true }),
        ]), clock);
        assert.equal(rejected.error, "INVALID_INPUT");
        assert.equal(rejectedWatch.captured.some((item) => item.sql.includes("INSERT INTO entity_review")), false);
        assert.deepEqual(await stored(db, brand), []);
        const expired = await recordEntityReviews(db, owner, input(probe, [
          mark(randomUUID(), randomUUID(), { fact: "expired", confirmed: true }),
        ]), clock);
        assert.equal(expired.error, "INVALID_INPUT");
        const conflict = await recordEntityReviews(db, owner, input(probe, [
          mark(randomUUID(), randomUUID(), { fact: "conflict", confirmed: true }),
        ]), clock);
        assert.equal(conflict.error, "INVALID_INPUT");
        assert.deepEqual(await stored(db, probe), []);

        const foreignSample = await recordEntityReviews(db, owner, input(brand, [
          ...marks,
          mark(other.expired.observationId, other.expired.analysisId, { fact: "expired" }),
        ]), clock);
        assert.equal(foreignSample.error, "NOT_FOUND");
        assert.deepEqual(await stored(db, brand), []);

        const hidden = await recordEntityReviews(db, outsider, input(brand, marks), clock);
        assert.equal(hidden.error, "NOT_FOUND");
        hides(hidden, samples.flatMap((sample) => [sample.observationId, sample.analysisVersionId]));
        assert.deepEqual(await stored(db, brand), []);

        const firstWatch = watch(db);
        assert.deepEqual(await recordEntityReviews(db, readOnly, input(brand, marks), clock), { error: "FORBIDDEN" });
        const first = await recordEntityReviews(firstWatch.connection, member, input(brand, marks), clock);
        assert.equal(first.board.errorLabel, "2/10");
        assert.equal(first.board.coverage, "10/50");
        assert.equal(first.board.populationRate, null);
        assert.equal(first.board.label, "sample");
        assert.equal("rate" in first.board, false);
        assert.equal(first.board.reviews.length, 10);
        assert.equal(first.board.reviews.filter((review) => review.confirmed).length, 2);
        assert.equal(JSON.stringify(first.board).includes("%"), false);
        assert.equal(JSON.stringify(first.board).includes("0.04"), false);
        assert.equal(firstWatch.captured.filter((item) => item.sql.includes("INSERT INTO entity_review")).length, 1);
        assert.equal(firstWatch.captured.some((item) => /UPDATE\s+entity_review/i.test(item.sql)), false);
        assert.equal(firstWatch.captured.filter((item) => /FROM answer_analysis_version a\b/.test(item.sql)).length, 1);
        assert.equal(firstWatch.captured.some((item) => /^\s*UPDATE/i.test(item.sql)), false);
        const samplesQuery = entityReviewSamplesQuery(owner, brand, samples.map((sample) => sample.analysisVersionId));
        const sampleExplain = kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ";
        const samplePlan = JSON.stringify(await queryWithParameters(db, sampleExplain + samplesQuery.sql, samplesQuery.values));
        assert.match(samplePlan, /answer_analysis_brand_idx|answer_analysis_version_pkey|sqlite_autoindex_answer_analysis_version/i);
        assert.match(samplePlan, /answer_observation_owner_idx|answer_observation_pkey|sqlite_autoindex_answer_observation/i);
        const original = first.board.reviews.find((review) => review.confirmed);
        const originalRow = (await stored(db, brand)).find((row) => row.id === original.id);
        assert.equal(originalRow.confirmedError, 1);

        const deniedList = await listEntityReviews(db, outsider, brand);
        hides(deniedList, [
          ...first.board.reviews.map((review) => review.id),
          ...samples.flatMap((sample) => [sample.observationId, sample.analysisVersionId]),
        ]);
        const listWatch = watch(db);
        const listed = await listEntityReviews(listWatch.connection, owner, brand);
        assert.equal(listed.board.errorLabel, "2/10");
        assert.equal(listed.board.coverage, "10/50");
        assert.deepEqual(await listEntityReviews(db, readOnly, brand), listed);
        assert.equal(listWatch.captured.filter((item) => item.sql.includes("FROM entity_review")).length, 1);
        assert.equal(listWatch.captured.some((item) => /count\s*\(/i.test(item.sql)), false);

        const corrected = await recordEntityReviews(db, owner, input(brand, [
          mark(original.observationId, original.analysisVersionId, { confirmed: false }),
        ]), clock);
        assert.equal(corrected.board.errorLabel, "1/10");
        assert.equal(corrected.board.coverage, "10/50");
        assert.equal(corrected.board.populationRate, null);
        const afterCorrection = await stored(db, brand);
        assert.equal(afterCorrection.length, 11);
        assert.equal(afterCorrection.find((row) => row.id === original.id).confirmedError, 1);
        assert.equal(afterCorrection.find((row) => row.id === original.id).reviewed, 1);
        assert.notEqual(corrected.board.reviews.find((review) => review.observationId === original.observationId).id, original.id);

        const cleared = await recordEntityReviews(db, owner, input(brand, samples.map((sample) => mark(
          sample.observationId,
          sample.analysisVersionId,
          { reviewed: false, confirmed: false },
        ))), clock);
        assert.equal(cleared.board.label, "insufficient");
        assert.equal(cleared.board.errorLabel, null);
        assert.equal(cleared.board.coverage, null);
        assert.equal(cleared.board.populationRate, null);
        assert.equal(cleared.board.reviews.length, 0);
        hides(cleared.board, []);
        assert.equal((await stored(db, brand)).length, 21);
        assert.equal((await stored(db, brand)).find((row) => row.id === original.id).confirmedError, 1);

        assert.equal((await revokeBrandGrant(db, owner, memberGrant.grant.id)).error, undefined);
        assert.deepEqual(await listEntityReviews(db, member, brand), { error: "NOT_FOUND" });
        assert.deepEqual(await recordEntityReviews(db, member, input(brand, marks), clock), { error: "NOT_FOUND" });

        await assert.rejects(
          () => queryWithParameters(
            db,
            `INSERT INTO entity_review (
              id, brand_id, owner_id, observation_id, analysis_version_id, confirmed_error, reviewed,
              population_count, method, fact, created_at
            ) VALUES (?, ?, ?, ?, ?, 1, 1, 50, '手工', 'expired', ?)`,
            [randomUUID(), brand, owner, randomUUID(), randomUUID(), time],
          ),
          /CHECK|check constraint/i,
        );
        await assert.rejects(
          () => queryWithParameters(
            db,
            `INSERT INTO entity_review (
              id, brand_id, owner_id, observation_id, analysis_version_id, confirmed_error, reviewed,
              population_count, method, fact, created_at
            ) VALUES (?, ?, ?, ?, ?, 1, 0, 50, '手工', 'active', ?)`,
            [randomUUID(), brand, owner, randomUUID(), randomUUID(), time],
          ),
          /CHECK|check constraint/i,
        );

        const extraBrands = Array.from({ length: 200 }, () => randomUUID());
        await queryWithParameters(
          db,
          `INSERT INTO brand (id, owner_id, status, revision, entity_version, created_at)
           VALUES ${extraBrands.map(() => "(?, ?, 'archived', 1, 1, ?)").join(", ")}`,
          extraBrands.flatMap((id) => [id, outsider, time]),
        );
        await queryWithParameters(
          db,
          `INSERT INTO entity_review (
            id, brand_id, owner_id, observation_id, analysis_version_id, confirmed_error, reviewed,
            population_count, method, fact, created_at
          ) VALUES ${extraBrands.map(() => "(?, ?, ?, ?, ?, 0, 1, 1, '批量', 'active', ?)").join(", ")}`,
          extraBrands.flatMap((id) => [randomUUID(), id, outsider, id, id, time]),
        );
        if (db.kind === "postgresql") await db.query("ANALYZE entity_review");
        const explain = db.kind === "postgresql" ? "EXPLAIN (COSTS OFF) " : "EXPLAIN QUERY PLAN ";
        const listQuery = entityReviewListQuery(owner, brand);
        const plan = JSON.stringify(await queryWithParameters(db, explain + listQuery.sql, listQuery.values));
        assert.match(plan, /entity_review_owner_idx/);
        assert.deepEqual(await readEvidence(), originalEvidence);
      } finally {
        await ddl.cleanup();
      }
    } finally {
      await fixture.cleanup();
    }
  });
}
