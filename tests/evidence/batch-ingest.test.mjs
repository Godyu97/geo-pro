import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { recordCapability } from "../../src/features/capabilities/commands.ts";
import {
  ingestAdoptedObservation,
  ingestAdoptedRunObservations,
} from "../../src/features/evidence/commands.ts";
import { evidenceErrors, evidenceWriteSchema } from "../../src/features/evidence/contracts.ts";
import { readEvidenceOverview } from "../../src/features/evidence/overview-commands.ts";
import { changeMaintenanceGrant } from "../../src/features/maintenance/core.ts";
import { acceptMonitoringRun, previewMonitoringRun } from "../../src/features/monitoring/commands.ts";
import { executeMonitoringRun } from "../../src/features/monitoring/execution.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { updateQuota } from "../../src/features/quotas/commands.ts";
import { grantBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { memoryCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-12-20T08:00:00.000Z";
const expiresAt = "2027-06-20T08:00:00.000Z";
const clock = () => time;
const secret = "batch-ingest-test-secret-0123456789";

const brandFields = {
  name: "批量入证测试品牌",
  description: "Synthetic brand for batch evidence ingest tests",
  website: "https://batch-ingest.example.com",
  aliases: ["批量入证"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

async function createUser(db, label, platformRole = "user") {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  const groupId = await ensurePersonalGroup(db, id, time);
  if (platformRole === "admin") {
    await queryWithParameters(
      db,
      "INSERT INTO platform_account_role (user_id, role, updated_at) VALUES (?, 'admin', ?)",
      [id, time],
    );
  }
  return { id, groupId };
}

function capabilityInput(actorId, overrides = {}) {
  return {
    action: "record",
    actorId,
    operationId: randomUUID(),
    expectedVersion: null,
    channelId: null,
    vendorId: "acme-ai",
    kind: "model_api",
    reason: "initial-record",
    status: "candidate",
    displayName: "Acme API",
    productEntry: "chat.completions",
    mode: "official-api",
    modelVersion: "unknown",
    availability: "synthetic fixture",
    searchRequired: 0,
    citationCapability: "complete",
    regionTarget: "CN",
    regionActual: "unknown",
    limitsSummary: "No production traffic",
    sopSummary: "Human SOP without secrets",
    verifiedAt: null,
    expiresAt: null,
    publicVisible: 0,
    ...overrides,
  };
}

async function seedBrandWithPromptSet(db, owner, brandId, questionCount, name = brandFields.name) {
  const brands = new BrandDao(db);
  await brands.insertBrand(owner.id, brandId, time, owner.groupId);
  await brands.insertVersion(brandId, 1, { ...brandFields, name }, time);

  const clusterId = randomUUID();
  const promptSetId = randomUUID();
  const questions = Array.from({ length: questionCount }, (_, idx) => ({
    id: randomUUID(),
    clusterId,
    text: `批量入证购买问题 ${idx + 1}？`,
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
  await new PromptDao(db, brandId).insertSet({
    id: promptSetId,
    setId: promptSetId,
    version: 1,
    entityVersion: 1,
    region: "CN",
    language: "zh-CN",
    createdAt: time,
    content: {
      clusters: [{ id: clusterId, audience: "采购", intent: "比较", primaryPage: "", conversionAction: "" }],
      questions,
    },
  });
  return { promptSetId, questions };
}

async function acceptAndExecuteRun(db, actorId, brandId, promptSetId, channelId, sample) {
  const preview = await previewMonitoringRun(db, actorId, {
    action: "preview",
    brandId,
    track: "model_api",
    promptSetId,
    repeats: 1,
    requestedNetworkMode: "unknown",
    channelIds: [channelId],
    ceiling: { currency: "CNY", upperMinor: 10 },
  }, secret, clock);
  assert.equal(preview.error, undefined, preview.error);
  const run = await acceptMonitoringRun(db, actorId, {
    action: "accept",
    ...preview.snapshot,
    token: preview.token,
    operationId: randomUUID(),
  }, secret, clock);
  assert.equal(run.error, undefined, run.error);
  const executed = await executeMonitoringRun(db, actorId, run.id, { label: "isolated", sample }, clock);
  assert.equal(executed.error, undefined, executed.error);
  return executed;
}

test("evidenceWriteSchema accepts ingest-run and rejects unknown fields", () => {
  const valid = evidenceWriteSchema.safeParse({
    action: "ingest-run",
    brandId: randomUUID(),
    runId: randomUUID(),
    operationId: randomUUID(),
  });
  assert.equal(valid.success, true);

  const invalid = evidenceWriteSchema.safeParse({
    action: "ingest-run",
    brandId: randomUUID(),
    runId: randomUUID(),
    operationId: randomUUID(),
    unexpected: true,
  });
  assert.equal(invalid.success, false);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: batch ingest handles 3 pending + 1 reused + 1 reconciliation_required, idempotency, zero cost, and authorization`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const cache = memoryCache();

    const [owner, member, readOnly, crossAdmin, outsider, operator] = await Promise.all([
      createUser(db, "Owner"),
      createUser(db, "Member"),
      createUser(db, "ReadOnly"),
      createUser(db, "CrossAdmin", "admin"),
      createUser(db, "Outsider"),
      createUser(db, "Operator"),
    ]);

    for (const permission of ["capabilities.manage", "quotas.manage"]) {
      assert.equal((await changeMaintenanceGrant(db, {
        action: "grant",
        operatorId: operator.id,
        userId: operator.id,
        permission,
        reason: "initial-setup",
      })).status, "allowed");
    }

    const brandA = randomUUID();
    const brandB = randomUUID();
    const { promptSetId, questions } = await seedBrandWithPromptSet(db, owner, brandA, 5);
    await seedBrandWithPromptSet(db, member, brandB, 1, "成员自有品牌");

    const memberGrant = await grantBrandMember(db, owner.id, {
      userId: member.id,
      brandId: brandA,
      role: "member",
      expiresAt: null,
    }, time);
    assert.equal(memberGrant.error, undefined);

    const readOnlyGrant = await grantBrandMember(db, owner.id, {
      userId: readOnly.id,
      brandId: brandA,
      role: "read_only",
      expiresAt: null,
    }, time);
    assert.equal(readOnlyGrant.error, undefined);

    const recorded = await recordCapability(db, operator.id, capabilityInput(operator.id), clock);
    const channel = (await recordCapability(db, operator.id, capabilityInput(operator.id, {
      expectedVersion: 1,
      channelId: recorded.data.after.channelId,
      reason: "verification",
      status: "verified",
      verifiedAt: time,
      expiresAt,
      publicVisible: 0,
    }), clock)).data.after;

    assert.equal((await updateQuota(db, operator.id, {
      action: "set",
      actorId: operator.id,
      brandId: brandA,
      kind: "sampling",
      operationId: randomUUID(),
      expectedVersion: null,
      reason: "pilot-approval",
      countLimit: 20,
      budgetMinor: 200,
      currency: "CNY",
      expiresAt,
    }, clock)).status, "allowed");

    const reconQuestionId = questions[4].id;
    const executed = await acceptAndExecuteRun(db, member.id, brandA, promptSetId, channel.channelId, (input) => {
      if (input.questionId === reconQuestionId) {
        return Promise.resolve({ disposition: "unknown", rawText: null, actualMinor: null, synthetic: true });
      }
      return Promise.resolve({
        disposition: "adopted",
        rawText: `回答 ${input.slotId}，推荐批量入证测试品牌。`,
        actualMinor: 2,
        synthetic: true,
      });
    });

    const succeededSlots = executed.slots.filter((slot) => slot.status === "succeeded");
    const reconSlots = executed.slots.filter((slot) => slot.status === "reconciliation_required");
    assert.equal(succeededSlots.length, 4);
    assert.equal(reconSlots.length, 1);

    // Pre-ingest 1 adopted slot.
    const preIngested = await ingestAdoptedObservation(db, member.id, {
      action: "ingest-adopted",
      brandId: brandA,
      slotId: succeededSlots[0].id,
      operationId: randomUUID(),
      brandName: brandFields.name,
      aliases: brandFields.aliases,
      officialWebsite: brandFields.website,
      citationSetState: "complete",
      citations: [],
    }, clock, cache);
    assert.equal(preIngested.error, undefined);

    // Pre-warm overview cache (must show 1 observation before batch ingest).
    const overviewBefore = await readEvidenceOverview(db, readOnly.id, {
      brandId: brandA,
      sourceMode: "model_api",
    }, cache, clock);
    assert.equal(overviewBefore.sampleCount, 1);

    const [attemptsBefore] = await queryWithParameters(
      db,
      "SELECT COUNT(*) AS count FROM monitoring_attempt WHERE run_id = ?",
      [executed.id],
    );
    const [quotaBefore] = await queryWithParameters(
      db,
      "SELECT COUNT(*) AS count FROM quota_attempt WHERE brand_id = ?",
      [brandA],
    );

    // Authorization checks: read_only -> 403, cross-group admin -> 404, outsider -> 404, cross-brand -> 404.
    const batchOpId = randomUUID();
    const batchInput = {
      action: "ingest-run",
      brandId: brandA,
      runId: executed.id,
      operationId: batchOpId,
    };
    assert.equal(evidenceErrors.FORBIDDEN, 403);
    assert.equal(evidenceErrors.NOT_FOUND, 404);
    assert.equal((await ingestAdoptedRunObservations(db, readOnly.id, batchInput, clock, cache)).error, "FORBIDDEN");
    assert.equal((await ingestAdoptedRunObservations(db, crossAdmin.id, batchInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await ingestAdoptedRunObservations(db, outsider.id, batchInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await ingestAdoptedRunObservations(db, member.id, {
      ...batchInput,
      brandId: brandB,
    }, clock, cache)).error, "NOT_FOUND");

    // Authorized member runs batch ingest.
    const batched = await ingestAdoptedRunObservations(db, member.id, batchInput, clock, cache);
    assert.equal(batched.error, undefined);
    assert.equal(batched.replayed, false);
    assert.deepEqual(batched.summary, {
      totalSlots: 5,
      adoptedSlots: 4,
      ingestedCount: 3,
      reusedCount: 1,
      skippedCount: 1,
      failedCount: 0,
    });

    const reusedRow = batched.slots.find((slot) => slot.slotId === succeededSlots[0].id);
    assert.equal(reusedRow.outcome, "reused");
    assert.equal(reusedRow.reason, "already_ingested");
    assert.equal(reusedRow.observationId, preIngested.observation.id);

    const skippedRow = batched.slots.find((slot) => slot.slotId === reconSlots[0].id);
    assert.equal(skippedRow.outcome, "skipped");
    assert.equal(skippedRow.reason, "slot_reconciliation_required");
    assert.equal(skippedRow.observationId, null);

    // Exactly 4 observations and 4 v1 analysis versions, all under original brand ownerId.
    const obsRows = await queryWithParameters(
      db,
      `SELECT o.id, o.owner_id AS "ownerId", o.slot_id AS "slotId",
              (SELECT COUNT(*) FROM answer_analysis_version a WHERE a.observation_id = o.id AND a.version = 1) AS "v1Count"
       FROM answer_observation o
       JOIN monitoring_slot s ON s.id = o.slot_id
       WHERE s.run_id = ?`,
      [executed.id],
    );
    assert.equal(obsRows.length, 4);
    for (const row of obsRows) {
      assert.equal(row.ownerId, owner.id);
      assert.equal(Number(row.v1Count), 1);
    }

    // Zero new supplier attempts and zero new quota cost rows.
    const [attemptsAfter] = await queryWithParameters(
      db,
      "SELECT COUNT(*) AS count FROM monitoring_attempt WHERE run_id = ?",
      [executed.id],
    );
    const [quotaAfter] = await queryWithParameters(
      db,
      "SELECT COUNT(*) AS count FROM quota_attempt WHERE brand_id = ?",
      [brandA],
    );
    assert.equal(Number(attemptsAfter.count), Number(attemptsBefore.count));
    assert.equal(Number(quotaAfter.count), Number(quotaBefore.count));

    // Overview cache invalidated.
    const overviewAfter = await readEvidenceOverview(db, readOnly.id, {
      brandId: brandA,
      sourceMode: "model_api",
    }, cache, clock);
    assert.equal(overviewAfter.sampleCount, 4);

    // Repeated submission with same operationId is idempotent.
    const replayed = await ingestAdoptedRunObservations(db, member.id, batchInput, clock, cache);
    assert.equal(replayed.error, undefined);
    assert.equal(replayed.replayed, true);
    assert.deepEqual(replayed.summary, batched.summary);
    assert.deepEqual(replayed.slots, batched.slots);

    // Conflicting runId with same operationId returns OPERATION_CONFLICT.
    assert.equal((await ingestAdoptedRunObservations(db, member.id, {
      ...batchInput,
      runId: randomUUID(),
    }, clock, cache)).error, "OPERATION_CONFLICT");

    // Revoked member gets NOT_FOUND.
    await revokeBrandGrant(db, owner.id, memberGrant.grant.id, time);
    assert.equal((await ingestAdoptedRunObservations(db, member.id, {
      ...batchInput,
      operationId: randomUUID(),
    }, clock, cache)).error, "NOT_FOUND");

    // Frozen brand gets NOT_ENTITLED.
    await queryWithParameters(db, "UPDATE brand SET frozen_at = ?, restore_until = ? WHERE id = ?", [time, expiresAt, brandA]);
    assert.equal((await ingestAdoptedRunObservations(db, owner.id, {
      ...batchInput,
      operationId: randomUUID(),
    }, clock, cache)).error, "NOT_ENTITLED");
  });

  test(`${kind}: batch ingest does not roll back committed slots when entity version disappears mid-run`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const cache = memoryCache();

    const [owner, operator] = await Promise.all([createUser(db, "Owner"), createUser(db, "Operator")]);
    for (const permission of ["capabilities.manage", "quotas.manage"]) {
      assert.equal((await changeMaintenanceGrant(db, {
        action: "grant",
        operatorId: operator.id,
        userId: operator.id,
        permission,
        reason: "initial-setup",
      })).status, "allowed");
    }

    const brandId = randomUUID();
    const { promptSetId } = await seedBrandWithPromptSet(db, owner, brandId, 3);
    const recorded = await recordCapability(db, operator.id, capabilityInput(operator.id), clock);
    const channel = (await recordCapability(db, operator.id, capabilityInput(operator.id, {
      expectedVersion: 1,
      channelId: recorded.data.after.channelId,
      reason: "verification",
      status: "verified",
      verifiedAt: time,
      expiresAt,
      publicVisible: 0,
    }), clock)).data.after;
    assert.equal((await updateQuota(db, operator.id, {
      action: "set",
      actorId: operator.id,
      brandId,
      kind: "sampling",
      operationId: randomUUID(),
      expectedVersion: null,
      reason: "pilot-approval",
      countLimit: 10,
      budgetMinor: 100,
      currency: "CNY",
      expiresAt,
    }, clock)).status, "allowed");

    const executed = await acceptAndExecuteRun(db, owner.id, brandId, promptSetId, channel.channelId, (input) =>
      Promise.resolve({
        disposition: "adopted",
        rawText: `部分失败测试原文 ${input.slotId}。`,
        actualMinor: 1,
        synthetic: true,
      }));
    assert.equal(executed.slots.length, 3);

    // Pre-warm overview cache (0 observations).
    assert.equal((await readEvidenceOverview(db, owner.id, { brandId, sourceMode: "model_api" }, cache, clock)).sampleCount, 0);

    let txCount = 0;
    const wrappedDb = {
      ...db,
      async transaction(fn) {
        txCount += 1;
        const result = await db.transaction(fn);
        if (txCount === 1) {
          // Delete brand_version after slot 1 commits so slots 2 and 3 fail with entity_version_missing.
          await queryWithParameters(db, "DELETE FROM brand_version WHERE brand_id = ?", [brandId]);
        }
        return result;
      },
    };

    const batched = await ingestAdoptedRunObservations(wrappedDb, owner.id, {
      action: "ingest-run",
      brandId,
      runId: executed.id,
      operationId: randomUUID(),
    }, clock, cache);
    assert.equal(batched.error, undefined);
    assert.deepEqual(batched.summary, {
      totalSlots: 3,
      adoptedSlots: 3,
      ingestedCount: 1,
      reusedCount: 0,
      skippedCount: 0,
      failedCount: 2,
    });
    assert.equal(batched.slots[0].outcome, "ingested");
    assert.ok(batched.slots[0].observationId);
    assert.equal(batched.slots[1].outcome, "failed");
    assert.equal(batched.slots[1].reason, "entity_version_missing");
    assert.equal(batched.slots[2].outcome, "failed");
    assert.equal(batched.slots[2].reason, "entity_version_missing");

    // Slot 1 remains committed in DB and overview cache is refreshed to reflect it.
    const [obsCount] = await queryWithParameters(
      db,
      "SELECT COUNT(*) AS count FROM answer_observation WHERE brand_id = ?",
      [brandId],
    );
    assert.equal(Number(obsCount.count), 1);
    assert.equal((await readEvidenceOverview(db, owner.id, { brandId, sourceMode: "model_api" }, cache, clock)).sampleCount, 1);
  });

  test(`${kind}: batch ingest isolates a succeeded slot with missing raw_text`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const cache = memoryCache();

    const [owner, operator] = await Promise.all([createUser(db, "Owner"), createUser(db, "Operator")]);
    for (const permission of ["capabilities.manage", "quotas.manage"]) {
      assert.equal((await changeMaintenanceGrant(db, {
        action: "grant",
        operatorId: operator.id,
        userId: operator.id,
        permission,
        reason: "initial-setup",
      })).status, "allowed");
    }

    const brandId = randomUUID();
    const { promptSetId } = await seedBrandWithPromptSet(db, owner, brandId, 3);
    const recorded = await recordCapability(db, operator.id, capabilityInput(operator.id), clock);
    const channel = (await recordCapability(db, operator.id, capabilityInput(operator.id, {
      expectedVersion: 1,
      channelId: recorded.data.after.channelId,
      reason: "verification",
      status: "verified",
      verifiedAt: time,
      expiresAt,
      publicVisible: 0,
    }), clock)).data.after;
    assert.equal((await updateQuota(db, operator.id, {
      action: "set",
      actorId: operator.id,
      brandId,
      kind: "sampling",
      operationId: randomUUID(),
      expectedVersion: null,
      reason: "pilot-approval",
      countLimit: 10,
      budgetMinor: 100,
      currency: "CNY",
      expiresAt,
    }, clock)).status, "allowed");

    const executed = await acceptAndExecuteRun(db, owner.id, brandId, promptSetId, channel.channelId, (input) =>
      Promise.resolve({
        disposition: "adopted",
        rawText: `缺失原文隔离测试 ${input.slotId}。`,
        actualMinor: 1,
        synthetic: true,
      }));

    // Corrupt slot 2's adopted attempt raw_text to NULL.
    const defectiveSlot = executed.slots[1];
    await queryWithParameters(
      db,
      "UPDATE monitoring_attempt SET raw_text = NULL WHERE id = ?",
      [defectiveSlot.adoptedAttemptId],
    );

    const batched = await ingestAdoptedRunObservations(db, owner.id, {
      action: "ingest-run",
      brandId,
      runId: executed.id,
      operationId: randomUUID(),
    }, clock, cache);
    assert.equal(batched.error, undefined);
    assert.deepEqual(batched.summary, {
      totalSlots: 3,
      adoptedSlots: 3,
      ingestedCount: 2,
      reusedCount: 0,
      skippedCount: 0,
      failedCount: 1,
    });
    const defectiveResult = batched.slots.find((slot) => slot.slotId === defectiveSlot.id);
    assert.equal(defectiveResult.outcome, "failed");
    assert.equal(defectiveResult.reason, "adopted_answer_missing");
    assert.equal(defectiveResult.observationId, null);

    const [obsCount] = await queryWithParameters(
      db,
      "SELECT COUNT(*) AS count FROM answer_observation WHERE brand_id = ?",
      [brandId],
    );
    assert.equal(Number(obsCount.count), 2);
  });
}
