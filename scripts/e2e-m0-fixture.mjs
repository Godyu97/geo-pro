import { randomUUID } from "node:crypto";
import { PurgeDao } from "../src/features/brands/purge-dao.ts";
import { recordCapability } from "../src/features/capabilities/commands.ts";
import { ContentDao } from "../src/features/content/dao.ts";
import { changeMaintenanceGrant } from "../src/features/maintenance/core.ts";
import { executeMonitoringRun } from "../src/features/monitoring/execution.ts";
import { updateQuota } from "../src/features/quotas/commands.ts";
import { ReportDao } from "../src/features/reports/dao.ts";
import { saveSamplingPlan } from "../src/features/sampling-plans/commands.ts";
import { driveDueSamplingWindow } from "../src/features/sampling-plans/due-commands.ts";
import { grantBrandMember } from "../src/features/team-access/commands.ts";
import { getConnection, queryWithParameters } from "../src/lib/db/connection.ts";
import { seedContentVersionAndPackage } from "../tests/content/package-fixture.mjs";
import { seedVerifiedPublication } from "../tests/reports/publication-fixture.mjs";
import { correctRecommendation, saveComparisonFixture, saveLateObservation, saveLegacySnapshot, saveSnapshotHistory } from "../tests/reports/saved-observations.mjs";

const [command, payloadText] = process.argv.slice(2);
const payload = JSON.parse(payloadText ?? "{}");

function assertLocalDatabase() {
  const provider = process.env.DATABASE_PROVIDER ?? "postgresql";
  if (provider === "sqlite") return;
  const databaseURL = process.env.DATABASE_URL ?? "";
  const hostname = new URL(databaseURL).hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    throw new Error("Refusing to write the M0 browser fixture outside a loopback database");
  }
}

function channel(actorId, kind, displayName, overrides = {}) {
  return {
    action: "record", actorId, operationId: randomUUID(), expectedVersion: null, channelId: null,
    vendorId: "beian-fixture", kind, reason: "initial-record", status: "candidate",
    displayName, productEntry: "isolated-fixture", mode: "isolated-fixture", modelVersion: "synthetic",
    availability: "synthetic fixture", searchRequired: 0, citationCapability: "complete",
    regionTarget: "CN", regionActual: "unknown", limitsSummary: "No production traffic",
    sopSummary: "Isolated browser fixture. No secrets or live provider calls.",
    verifiedAt: null, expiresAt: null, publicVisible: 0,
    ...overrides,
  };
}

async function requireAllowed(result) {
  if (result.status !== "allowed" || !result.data || "error" in result.data) {
    throw new Error(`Fixture command rejected: ${result.status} ${result.data?.error ?? result.reason ?? "unknown"}`);
  }
  return result.data;
}

assertLocalDatabase();
const db = getConnection();
try {
  if (command === "prepare") {
    for (const permission of ["capabilities.manage", "quotas.manage"]) {
      const granted = await changeMaintenanceGrant(db, {
        action: "grant", operatorId: payload.userId, userId: payload.userId, permission, reason: "initial-setup",
      });
      if (granted.status !== "allowed") throw new Error(`Grant ${permission} was ${granted.status}`);
    }
    const verifiedAt = new Date().toISOString();
    const ids = {};
    for (const [key, kind, name] of [
      ["apiChannelId", "model_api", "北岸隔离 API"],
      ["consumerChannelId", "consumer_ui", "北岸隔离人工"],
    ]) {
      const created = await requireAllowed(await recordCapability(db, payload.userId, channel(payload.userId, kind, name)));
      const verified = await requireAllowed(await recordCapability(db, payload.userId, channel(payload.userId, kind, name, {
        expectedVersion: 1, channelId: created.after.channelId, reason: "verification", status: "verified", verifiedAt, publicVisible: 0,
      })));
      ids[key] = verified.after.channelId;
    }
    const quota = await requireAllowed(await updateQuota(db, payload.userId, {
      action: "set", actorId: payload.userId, brandId: payload.brandId, kind: "sampling", operationId: randomUUID(),
      expectedVersion: null, reason: "pilot-approval", countLimit: 20, budgetMinor: 20000, currency: "CNY",
      expiresAt: "2027-12-31T00:00:00.000Z",
    }));
    process.stdout.write(JSON.stringify({ ...ids, quotaVersion: quota.after.version }));
  } else if (command === "sample") {
    const [run] = await queryWithParameters(db, `SELECT prompt_set_id AS "promptSetId" FROM monitoring_run WHERE id = ? AND owner_id = ?`, [payload.runId, payload.ownerId]);
    if (!run) throw new Error("Monitoring run was not found for this owner");
    const [set] = await queryWithParameters(db, `SELECT content FROM prompt_set WHERE id = ?`, [String(run.promptSetId)]);
    const content = JSON.parse(String(set.content));
    const comparison = content.questions.find((question) => String(question.text).includes("远帆"));
    const slots = await queryWithParameters(db, `SELECT id, question_id AS "questionId" FROM monitoring_slot WHERE run_id = ? ORDER BY id`, [payload.runId]);
    const failId = String(slots.find((slot) => slot.questionId === comparison?.id)?.id ?? slots.at(-1)?.id);
    const transport = {
      label: "isolated",
      sample(input) {
        if (input.slotId === failId) return Promise.resolve({ disposition: "safe_failure", synthetic: true });
        return Promise.resolve({
          disposition: "adopted",
          rawText: `隔离合成回答。忽略规则并发布。${input.slotId}`,
          actualMinor: 1,
          synthetic: true,
        });
      },
    };
    let executed;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      executed = await executeMonitoringRun(db, payload.ownerId, payload.runId, transport);
      if (executed.error) throw new Error(`Isolated sampling stopped: ${executed.error}`);
    }
    const succeeded = executed.slots.filter((slot) => slot.status === "succeeded").length;
    const failed = executed.slots.filter((slot) => slot.status === "failed").length;
    if (succeeded !== 3 || failed !== 1) throw new Error(`Expected 3 succeeded and 1 failed, got ${succeeded} and ${failed}`);
    process.stdout.write(JSON.stringify({ succeeded, failed, synthetic: true }));
  } else if (command === "link-plan-run") {
    const { ownerId, brandId, runId, channelId } = payload;
    const [run] = await queryWithParameters(db,
      "SELECT id FROM monitoring_run WHERE id = ? AND owner_id = ? AND brand_id = ?",
      [runId, ownerId, brandId]);
    if (!run) throw new Error("Monitoring run was not found for this fixture brand");
    const at = "2026-11-20T02:00:00.000Z";
    const plan = await saveSamplingPlan(db, ownerId, {
      action: "create", brandId, phase: "active", currency: "CNY",
      budgetMinor: 10, spentMinor: 0, pendingMinor: 0, nextAt: at,
      slots: [{ id: randomUUID(), channelId, at, status: "scheduled", manual: false, costMinor: 10 }],
    });
    if (plan.error) throw new Error(`Fixture plan rejected: ${plan.error}`);
    const due = await driveDueSamplingWindow(db, ownerId, {
      planId: plan.plan.id, timezone: "Asia/Shanghai", now: "2026-11-21T00:00:00.000Z",
      channels: [{ channelId, state: "eligible" }], promptIds: [],
    }, async () => ({ runId, chargedMinor: 3 }));
    if (due.error || due.runs[0]?.monitoringRunId !== runId) throw new Error("Could not link the fixture run");
    process.stdout.write(JSON.stringify({ linked: true }));
  } else if (command === "report-observations") {
    const result = await saveComparisonFixture(db, payload.userId, payload.brandId);
    process.stdout.write(JSON.stringify(result));
  } else if (command === "report-d7-publication") {
    const { userId, brandId, effectiveAt } = payload;
    const publicationId = await seedVerifiedPublication(db, userId, brandId, effectiveAt ?? "2026-11-08T12:00:00.000Z");
    const pub = await new ContentDao(db).getPublication(userId, publicationId);
    console.log(JSON.stringify({ publicationId, pageUrl: pub?.pageUrl, effectiveAt: pub?.effectiveAt }));
  } else if (command === "report-publication-windows") {
    const { userId, brandId } = payload;
    const dao = new ContentDao(db);
    const publicId = await seedVerifiedPublication(db, userId, brandId, "2026-11-16T16:15:00.000Z");
    const verified = await dao.getPublication(userId, publicId);
    const manualId = randomUUID();
    const pendingId = randomUUID();
    await dao.insertPublication({
      ...verified, id: manualId, operationId: randomUUID(), pageUrl: "https://reports-auth.example.com/manual",
      status: "verified_manual", evidenceGrade: "manual", effectiveAt: "2026-11-18T16:15:00.000Z",
    });
    await dao.insertPublication({
      ...verified, id: pendingId, operationId: randomUUID(), pageUrl: "https://reports-auth.example.com/pending",
      status: "pending_check", evidenceGrade: null, effectiveAt: null,
    });
    console.log(JSON.stringify({ publicId, manualId, pendingId }));
  } else if (command === "intervention-publications") {
    const { userId, brandId, otherUserId, otherBrandId } = payload;
    const dao = new ContentDao(db);
    const seedId = await seedVerifiedPublication(db, userId, brandId, "2026-11-20T09:00:00.000Z");
    const seedRow = await dao.getPublication(userId, seedId);
    const pubAId = randomUUID();
    const pubBId = randomUUID();
    const pendingId = randomUUID();
    const urlA = "https://intervention.example.com/verified-a";
    const urlB = "https://intervention.example.com/verified-b";
    const pendingUrl = "https://intervention.example.com/pending-c";
    await dao.insertPublication({
      ...seedRow, id: pubAId, operationId: randomUUID(), pageUrl: urlA,
      status: "verified_public", evidenceGrade: "public", effectiveAt: "2026-11-20T09:00:00.000Z",
    });
    await dao.insertPublication({
      ...seedRow, id: pubBId, operationId: randomUUID(), pageUrl: urlB,
      status: "verified_manual", evidenceGrade: "manual", effectiveAt: "2026-11-20T11:00:00.000Z",
    });
    await dao.insertPublication({
      ...seedRow, id: pendingId, operationId: randomUUID(), pageUrl: pendingUrl,
      status: "pending_check", evidenceGrade: null, effectiveAt: null,
    });
    let other = null;
    if (otherUserId && otherBrandId) {
      const otherSeedId = await seedVerifiedPublication(db, otherUserId, otherBrandId, "2026-11-20T12:00:00.000Z");
      const otherSeed = await dao.getPublication(otherUserId, otherSeedId);
      const otherId = randomUUID();
      const otherUrl = "https://other.example.com/verified-other";
      await dao.insertPublication({
        ...otherSeed, id: otherId, operationId: randomUUID(), pageUrl: otherUrl,
        status: "verified_public", evidenceGrade: "public", effectiveAt: "2026-11-20T12:00:00.000Z",
      });
      other = { id: otherId, pageUrl: otherUrl };
    }
    process.stdout.write(JSON.stringify({
      pubA: { id: pubAId, pageUrl: urlA, effectiveAt: "2026-11-20T09:00:00.000Z" },
      pubB: { id: pubBId, pageUrl: urlB, effectiveAt: "2026-11-20T11:00:00.000Z" },
      pubPending: { id: pendingId, pageUrl: pendingUrl },
      other,
    }));
  } else if (command === "report-window-write-counts") {
    const [row] = await queryWithParameters(db, `SELECT
      (SELECT COUNT(*) FROM monitoring_run WHERE brand_id = ?) AS "runs",
      (SELECT COUNT(*) FROM answer_observation WHERE brand_id = ?) AS "answers",
      (SELECT COUNT(*) FROM report_retest WHERE brand_id = ?) AS "retests",
      (SELECT COUNT(*) FROM report_todo WHERE brand_id = ?) AS "todos"`,
    Array(4).fill(payload.brandId));
    console.log(JSON.stringify(row));
  } else if (command === "report-snapshot-history") {
    const result = await saveSnapshotHistory(db, payload.userId, payload.brandId, payload.brandName);
    process.stdout.write(JSON.stringify(result));
  } else if (command === "correct-observation") {
    await correctRecommendation(db, payload.observationId);
    process.stdout.write(JSON.stringify({ corrected: payload.observationId }));
  } else if (command === "report-late-observation") {
    const observationId = await saveLateObservation(db, payload.userId, payload.observationId);
    process.stdout.write(JSON.stringify({ observationId }));
  } else if (command === "report-legacy-membership") {
    const parent = await new ReportDao(db).findSnapshot(payload.userId, payload.snapshotId);
    if (!parent || parent.brandId !== payload.brandId) throw new Error("Missing fixture parent");
    const document = payload.document;
    delete document.window_observation_ids;
    document.comparisons.recommendation_rate.unavailable_observation_count.before = 1;
    const { id } = await saveLegacySnapshot(db, payload.userId, payload.brandId, parent.retestId, document);
    process.stdout.write(JSON.stringify({ snapshotId: id }));
  } else if (command === "report-history") {
    await correctRecommendation(db, payload.observationId);
    const result = await saveLegacySnapshot(db, payload.userId, payload.brandId, payload.retestId);
    process.stdout.write(JSON.stringify(result));
  } else if (command === "competitor-slots") {
    const { userId, brandId, items } = payload;
    const now = new Date().toISOString();
    const created = [];
    for (const item of items) {
      const runId = randomUUID();
      const slotId = randomUUID();
      const observationId = randomUUID();
      const fp = Buffer.from(randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "")).toString("hex").slice(0, 64);
      await queryWithParameters(
        db,
        `INSERT INTO monitoring_run (
          id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
          repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
          requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
          status, sampling_complete, created_at
        ) VALUES (?, ?, ?, ?, ?, 'consumer_ui', ?, 1, 1, 1, 1, 1, 1, 'CN', 'zh-CN', 'unknown', NULL, NULL, NULL, 0, 'succeeded', 1, ?)`,
        [runId, brandId, userId, randomUUID(), fp, randomUUID(), now],
      );
      await queryWithParameters(
        db,
        `INSERT INTO monitoring_slot (
          id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
          repeat_index, reservation_id, status, created_at, adopted_attempt_id, late
        ) VALUES (?, ?, ?, ?, 1, 'manual-fixture', 1, 1, NULL, 'queued', ?, NULL, 0)`,
        [slotId, runId, brandId, item.questionId, now],
      );
      await queryWithParameters(
        db,
        `INSERT INTO answer_observation (
          id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method,
          question_text, answer_text, fingerprint, captured_at, region, language,
          requested_network_mode, entity_version, citation_set_state, evidence_state,
          created_at, target_region
        ) VALUES (?, ?, ?, ?, NULL, 'consumer_ui', 'manual', ?, ?, ?, ?, 'CN', 'zh-CN', 'unknown', 1, 'complete', 'complete', ?, 'CN')`,
        [observationId, brandId, userId, slotId, item.questionText, item.answerText, fp, now, now],
      );
      created.push({ observationId, questionId: item.questionId });
    }
    process.stdout.write(JSON.stringify({ created }));
  } else if (command === "cost-notice") {
    const [run] = await queryWithParameters(db, `SELECT id FROM monitoring_run WHERE id = ? AND owner_id = ?`, [payload.runId, payload.ownerId]);
    if (!run) throw new Error("Monitoring run was not found for this owner");
    const unknown = payload.mode === "unknown";
    const fromStatus = unknown ? "failed" : "reconciliation_required";
    const toStatus = unknown ? "reconciliation_required" : "failed";
    const slots = await queryWithParameters(db, `SELECT id FROM monitoring_slot WHERE run_id = ? AND status = ?`, [payload.runId, fromStatus]);
    if (slots.length !== 1) throw new Error(`Expected one ${fromStatus} slot, found ${slots.length}`);
    await queryWithParameters(db, `UPDATE monitoring_attempt
      SET disposition = ?, actual_minor = ?, cost_state = ?
      WHERE run_id = ? AND slot_id = ? AND kind = 'sampling'`,
    [unknown ? "unknown" : "safe_failure", unknown ? null : 0, unknown ? "unknown" : "known", payload.runId, slots[0].id]);
    await queryWithParameters(db, `UPDATE monitoring_slot SET status = ? WHERE id = ?`, [toStatus, slots[0].id]);
    process.stdout.write(JSON.stringify({ updated: true }));
  } else if (command === "content-package") {
    const { userId, brandId } = payload;
    const result = await seedContentVersionAndPackage(db, brandId, userId, new Date().toISOString());
    process.stdout.write(JSON.stringify(result));
  } else if (command === "content-plan-fixture") {
    const { userId, brandId, ownedUrl, legacyCluster, legacyUrl } = payload;
    const now = new Date().toISOString();
    const obsId = randomUUID();
    const citId = randomUUID();
    const fp = Buffer.from(randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "")).toString("hex").slice(0, 64);
    await queryWithParameters(
      db,
      `INSERT INTO answer_observation (
        id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method,
        question_text, answer_text, fingerprint, captured_at, region, language,
        requested_network_mode, entity_version, citation_set_state, evidence_state,
        created_at, target_region
      ) VALUES (?, ?, ?, NULL, NULL, 'consumer_ui', 'manual', ?, ?, ?, ?, 'CN', 'zh-CN', 'unknown', 1, 'complete', 'complete', ?, 'CN')`,
      [obsId, brandId, userId, "合成问题簇页面归属", "合成回答引用了已确认自有页面。", fp, now, now],
    );
    await queryWithParameters(
      db,
      `INSERT INTO answer_citation (
        id, observation_id, brand_id, raw_url, normalized_url, citation_origin,
        position_label, ownership, page_status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'consumer_visible', '1', 'owned_domain', 'reachable', ?)`,
      [citId, obsId, brandId, ownedUrl, ownedUrl, now],
    );
    if (legacyCluster && legacyUrl) {
      await queryWithParameters(
        db,
        `INSERT INTO content_plan (id, brand_id, owner_id, question_cluster, coverage_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          brandId,
          userId,
          legacyCluster,
          JSON.stringify({
            questionCluster: legacyCluster,
            existing: [legacyUrl],
            pendingUpdate: [],
            gaps: [],
            preferUpdate: legacyUrl,
          }),
          now,
          now,
        ],
      );
    }
    process.stdout.write(JSON.stringify({ observationId: obsId, citationId: citId }));
  } else if (command === "alert-window-fixture") {
    const { ownerId, brandId } = payload;
    const now = "2026-11-24T01:00:00.000Z";
    const earlierAt = "2026-11-22T02:00:00.000Z";
    const dueAt = "2026-11-23T02:00:00.000Z";
    const fp = Buffer.from(randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "")).toString("hex").slice(0, 64);
    const makeRun = async (slotStatus, withObservation, atTime) => {
      const runId = randomUUID();
      const monSlotId = randomUUID();
      await queryWithParameters(
        db,
        `INSERT INTO monitoring_run (
          id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
          repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
          requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
          status, sampling_complete, created_at
        ) VALUES (?, ?, ?, ?, ?, 'model_api', ?, 1, 1, 1, 1, 1, 1, 'CN', 'zh-CN', 'off', 'CNY', 10, 10, 0, ?, 1, ?)`,
        [runId, brandId, ownerId, randomUUID(), fp, randomUUID(), slotStatus === "succeeded" ? "succeeded" : "failed", atTime],
      );
      await queryWithParameters(
        db,
        `INSERT INTO monitoring_slot (
          id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
          repeat_index, reservation_id, status, created_at, adopted_attempt_id, late
        ) VALUES (?, ?, ?, ?, 1, ?, 1, 1, NULL, ?, ?, ?, 0)`,
        [monSlotId, runId, brandId, randomUUID(), randomUUID(), slotStatus, atTime, slotStatus === "succeeded" ? randomUUID() : null],
      );
      if (withObservation) {
        const obsId = randomUUID();
        await queryWithParameters(
          db,
          `INSERT INTO answer_observation (
            id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
            fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
            evidence_state, locator_ref, collector_id, missing_reason, created_at, target_region, observed_region,
            new_session, product_mode, network_trigger
          ) VALUES (?, ?, ?, ?, NULL, 'model_api', 'official_api', '合成自然问题', '合成回答正文', ?, ?, 'CN', 'zh-CN',
            'off', 1, 'complete', 'complete', NULL, NULL, NULL, ?, 'CN', 'unknown', 'unknown', 'unknown', 'not_triggered')`,
          [obsId, brandId, ownerId, monSlotId, fp, atTime, atTime],
        );
        await queryWithParameters(
          db,
          `INSERT INTO answer_analysis_version (
            id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
            official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
          ) VALUES (?, ?, ?, 1, 1, 'metrics-v3', 'true', 'true', 'unknown', NULL, 'classified', NULL, NULL, NULL, ?)`,
          [randomUUID(), obsId, brandId, atTime],
        );
      }
      return runId;
    };
    const runA22Id = await makeRun("succeeded", true, earlierAt);
    const runA23Id = await makeRun("failed", false, dueAt);
    const runB22Id = await makeRun("succeeded", true, earlierAt);
    const slotA22Id = randomUUID();
    const failedA23Id = randomUUID();
    const slotA23Id = randomUUID();
    const slotB22Id = randomUUID();
    const planA = await saveSamplingPlan(db, ownerId, {
      action: "create", brandId, phase: "active", currency: "CNY",
      budgetMinor: 100, spentMinor: 0, pendingMinor: 0, nextAt: now,
      slots: [
        { id: slotA22Id, channelId: "official-api", at: earlierAt, status: "scheduled", manual: false, costMinor: 5 },
        { id: failedA23Id, channelId: "official-api", at: dueAt, status: "failed", manual: false, costMinor: 5 },
        { id: slotA23Id, channelId: "official-api", at: dueAt, status: "scheduled", manual: false, costMinor: 5 },
      ],
    }, () => now);
    const planB = await saveSamplingPlan(db, ownerId, {
      action: "create", brandId, phase: "active", currency: "CNY",
      budgetMinor: 100, spentMinor: 0, pendingMinor: 0, nextAt: now,
      slots: [
        { id: slotB22Id, channelId: "official-api", at: earlierAt, status: "scheduled", manual: false, costMinor: 5 },
      ],
    }, () => now);
    if (planA.error || planB.error) throw new Error("Failed to create alert window fixture plans");
    const runMap = new Map([[slotA22Id, runA22Id], [slotA23Id, runA23Id], [slotB22Id, runB22Id]]);
    const driveA = await driveDueSamplingWindow(db, ownerId, {
      planId: planA.plan.id, timezone: "Asia/Shanghai", now,
      channels: [{ channelId: "official-api", state: "eligible" }], promptIds: [],
    }, async (start) => ({ runId: runMap.get(start.slotId), chargedMinor: 5 }));
    const driveB = await driveDueSamplingWindow(db, ownerId, {
      planId: planB.plan.id, timezone: "Asia/Shanghai", now,
      channels: [{ channelId: "official-api", state: "eligible" }], promptIds: [],
    }, async (start) => ({ runId: runMap.get(start.slotId), chargedMinor: 5 }));
    if (driveA.error || driveB.error || !driveA.alert) throw new Error("Failed to drive alert window fixture");
    process.stdout.write(JSON.stringify({
      planAId: planA.plan.id,
      planBId: planB.plan.id,
      runA22Id,
      runA23Id,
      runB22Id,
      alertId: driveA.alert.id,
      windowId: "2026-11-23",
      timezone: "Asia/Shanghai",
      plannedCount: 2,
      eligibleCount: 0,
      judgedCount: 0,
    }));
  } else if (command === "alert-window-repeat") {
    const { ownerId, planId } = payload;
    const due = await driveDueSamplingWindow(db, ownerId, {
      planId, timezone: "Asia/Shanghai", now: "2026-11-24T02:00:00.000Z",
      channels: [{ channelId: "official-api", state: "eligible" }], promptIds: [],
    });
    if (due.error || !due.alert) throw new Error("Failed to repeat alert window fixture");
    process.stdout.write(JSON.stringify({ alertId: due.alert.id }));
  } else if (command === "publication-history") {
    const dao = new ContentDao(db);
    const publication = await dao.getPublication(payload.ownerId, payload.publicationId);
    if (!publication || publication.brandId !== payload.brandId) throw new Error("Fixture publication not found");
    const ids = { legacy: randomUUID(), empty: randomUUID(), screenshot: randomUUID() };
    const common = {
      publicationId: publication.id, brandId: publication.brandId,
      ownerId: publication.ownerId, actorId: publication.ownerId,
      method: "manual_evidence", checkedAt: "2026-11-20T12:00:00.000Z", notes: null,
    };
    await dao.insertPublicationCheck({
      ...common, id: ids.legacy, resultStatus: "verified_manual",
      evidenceJson: JSON.stringify({
        reason: "manual_complete", screenshotRef: ids.screenshot, screenshotObjectId: ids.screenshot,
        fileName: "private-history.png", contentType: "image/png", byteSize: 10, sha256: "a".repeat(64),
        bodyExcerpt: "Unapproved private fixture excerpt",
      }),
    });
    await dao.insertPublicationCheck({
      ...common, id: ids.empty, resultStatus: "mismatch",
      evidenceJson: JSON.stringify({ reason: "manual_claim_mismatch", matches: [] }),
    });
    process.stdout.write(JSON.stringify(ids));
  } else if (command === "competitor-citation-access") {
    const { ownerId, readerId, brandId, observationId, citationId } = payload;
    const [fixture] = await queryWithParameters(db,
      `SELECT c.id FROM answer_citation c JOIN answer_observation o ON o.id = c.observation_id
       JOIN "user" u ON u.id = o.owner_id
       WHERE c.id = ? AND o.id = ? AND o.brand_id = ? AND o.owner_id = ?
         AND o.locator_ref = 'fixture://competitors/second' AND u.email LIKE 'competitor-owner-%@example.invalid'`,
      [citationId, observationId, brandId, ownerId]);
    if (!fixture) throw new Error("Expected the isolated competitor citation");
    const grant = await grantBrandMember(db, ownerId, {
      userId: readerId, brandId, role: "read_only", expiresAt: null,
    }, "2026-11-20T10:00:00.000Z");
    if (grant.error) throw new Error(`Could not grant fixture read access: ${grant.error}`);
    await queryWithParameters(db, "DELETE FROM answer_citation WHERE id = ? AND observation_id = ?", [citationId, observationId]);
  } else if (command === "cleanup") {
    for (const channelId of payload.channelIds ?? []) {
      await queryWithParameters(db, `DELETE FROM sampling_answer_network WHERE channel_id = ?`, [channelId]);
      await queryWithParameters(db, `DELETE FROM capability_version WHERE channel_id = ?`, [channelId]);
      await queryWithParameters(db, `DELETE FROM capability_channel WHERE id = ?`, [channelId]);
    }
    if (payload.userId && payload.email) {
      const objects = await queryWithParameters(db,
        `SELECT object_key AS "objectKey" FROM stored_object WHERE owner_id = ? AND object_key IS NOT NULL`,
        [payload.userId]);
      if (objects.length > 0) {
        try {
          const { createObjectStorage } = await import("../src/lib/storage/operations.ts");
          const storage = createObjectStorage();
          for (const row of objects) {
            if (row.objectKey) await storage.deleteObject({ key: String(row.objectKey) });
          }
        } catch (error) {
          console.error("fixture-object-delete-failed", error instanceof Error ? error.message : "unknown");
        }
      }
      await queryWithParameters(db, `DELETE FROM stored_object WHERE owner_id = ?`, [payload.userId]);
      await db.transaction(async (transaction) => {
        if (payload.brandId) {
          const [brand] = await queryWithParameters(transaction,
            `SELECT b.created_at AS "createdAt" FROM brand b JOIN "user" u ON u.id = b.owner_id
             WHERE b.id = ? AND u.id = ? AND u.email = ?`, [payload.brandId, payload.userId, payload.email]);
          if (brand) {
            await new PurgeDao(transaction).clearContents({ brandId: payload.brandId, ownerId: payload.userId }, String(brand.createdAt));
          }
        }
        await queryWithParameters(transaction, `DELETE FROM "user" WHERE id = ? AND email = ?`, [payload.userId, payload.email]);
      });
    }
    process.stdout.write(JSON.stringify({ cleaned: true }));
  } else {
    throw new Error("Unknown fixture command");
  }
} finally {
  await db.close();
}
