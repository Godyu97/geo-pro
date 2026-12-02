import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { assistantBacklogQueries } from "../../src/features/assistant/backlog-dao.ts";
import { confirmPlanItems, draftBacklogPlan, executeConfirmedPlan, listAssistantPlans } from "../../src/features/assistant/commands.ts";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { initialBrandFields } from "../../src/features/brands/contracts.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { confirmBrief, generateBatch, saveBriefDraft } from "../../src/features/content/commands.ts";
import { ContentDao } from "../../src/features/content/dao.ts";
import { readContentCalendar } from "../../src/features/content/maintenance.ts";
import { OptimizationDao } from "../../src/features/optimization/dao.ts";
import { QualityAlertDao } from "../../src/features/quality-alerts/dao.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-12-02T11:00:00.000Z";
const clock = () => now;
const today = now.slice(0, 10);
const targetPage = "https://assistant-backlog.example.invalid/faq";
const stamp = { createdAt: now, updatedAt: now };

async function account(db, name) {
  const id = randomUUID();
  await queryWithParameters(db, 'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, name, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true]);
  return id;
}

async function brand(db, ownerId) {
  const brandId = randomUUID();
  const dao = new BrandDao(db);
  await dao.insertBrand(ownerId, brandId, now);
  await dao.insertVersion(brandId, 1, { ...initialBrandFields, name: "Synthetic backlog brand" }, now);
  return { brandId, ownerId };
}

async function task(db, scope, status, priorityBucket = "normal") {
  const dao = new OptimizationDao(db);
  const primaryFindingId = randomUUID();
  const questionCluster = primaryFindingId;
  const gapType = "needs_evidence";
  await dao.insertFinding({
    ...scope, id: primaryFindingId, questionCluster, targetPage, gapType, observationId: null,
    analysisVersionId: null, evidenceSummary: "Synthetic fixture", problemStatement: "Follow up",
    hypothesis: "Pending", assumptionLevel: "pending", stepsJson: "[]", completionCriteria: "Verify",
    retestMethod: "Compare", businessImportance: 1, estimatedEffort: 1, verifiedEvidence: 0,
    privacyRisk: 0, createdAt: now,
  });
  const id = randomUUID();
  await dao.insertTask({
    ...scope, id, primaryFindingId, questionCluster, targetPage, gapType, title: "Synthetic follow-up",
    status, priorityBucket, manualRank: null, reorderReason: null, completionNote: null,
    dismissReason: status === "dismissed" ? "Test terminal state" : null, retestConclusion: null, ...stamp,
  });
  return id;
}

function alert(scope, status, kind = "data_quality") {
  const id = randomUUID();
  return {
    ...scope, id, status, kind, windowId: id, claimBrandDecline: kind === "trend" ? 1 : 0,
    reason: kind === "trend" ? "recommendation_drop" : "coverage_insufficient", ...stamp,
  };
}

async function fact(db, scope) {
  const id = randomUUID();
  await queryWithParameters(db, `INSERT INTO brand_fact_version
    (brand_id, id, fact_id, version, entity_version, paste_id, revision, state, content, created_at, confirmed_by, confirmed_at)
    VALUES (?, ?, ?, 1, 1, NULL, 1, 'approved', ?, ?, ?, ?)`, [
    scope.brandId, id, id, JSON.stringify({
      ...emptyFields, title: "Fixture fact", category: "specification", claim: "Fixture claim",
      sourceType: "url", sourceReference: targetPage, sourceLocator: "Fixture section",
      sourceExcerpt: "Fixture excerpt", sourceDate: today, permission: "public", validity: "longTerm",
    }), now, scope.ownerId, now,
  ]);
  return id;
}

async function contentVersion(db, { brandId, ownerId }, factVersionId) {
  const { briefId } = await saveBriefDraft(db, ownerId, {
    action: "save-brief-draft", brandId, operationId: randomUUID(), questionCluster: "Fixture cluster",
    fields: {
      audience: "Synthetic reader", targetGap: "Synthetic gap", applicableBoundary: "Synthetic boundary",
      primaryPage: targetPage, conversionAction: "Read details", templateKind: "fact_faq",
      titleCandidates: ["Synthetic FAQ"], factVersionIds: [factVersionId], competitorSource: null,
    },
  }, clock);
  assert.ok(briefId);
  const confirmed = await confirmBrief(db, ownerId, { action: "confirm-brief", brandId, briefId, operationId: randomUUID() }, clock);
  assert.equal(confirmed.briefId, briefId);
  const { units } = await generateBatch(db, ownerId, {
    action: "generate-batch", brandId, operationId: randomUUID(), briefIds: [briefId],
  }, clock);
  assert.ok(units[0].contentVersionId);
  return units[0].contentVersionId;
}

async function maintenance(db, scope, draftId, factVersionId, dates) {
  const dao = new ContentDao(db);
  const taskId = randomUUID();
  await dao.insertMaintenanceTask({ ...scope, id: taskId, factVersionId, status: "open", reason: "mismatch", ...stamp });
  await dao.insertMaintenancePages(dates.map(([plannedOn, status]) => ({
    ...scope, id: randomUUID(), taskId, pageId: randomUUID(), draftId, pageUrl: targetPage, channel: "site",
    plannedOn, verifiedOn: status === "verified" ? today : null, status, ...stamp,
  })));
  return taskId;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: a backlog draft is bounded, owner-scoped, source-linked and only explicitly confirmed`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const ownerId = await account(db, "Owner");
    const memberId = await account(db, "Member");
    const readOnlyId = await account(db, "Read only");
    const outsiderId = await account(db, "Outsider");
    const scope = await brand(db, ownerId);
    const extraBrand = await brand(db, outsiderId);
    const emptyBrand = await brand(db, memberId);
    await grantBrandMember(db, ownerId, { brandId: scope.brandId, userId: memberId, role: "member" }, now);
    await grantBrandMember(db, ownerId, { brandId: scope.brandId, userId: readOnlyId, role: "read_only" }, now);

    const pendingTask = await task(db, scope, "doing", "urgent");
    for (let index = 0; index < 8; index++) await task(db, scope, "todo");
    const closed = await task(db, scope, "closed", "urgent");
    const dismissed = await task(db, scope, "dismissed", "urgent");
    const foreignTask = await task(db, extraBrand, "todo", "urgent");
    const pendingAlert = alert(scope, "open");
    await new QualityAlertDao(db).insertAlerts([
      pendingAlert, alert(scope, "acknowledged"), alert(scope, "snoozed"), alert(scope, "resolved"),
      alert(scope, "open", "trend"), alert(extraBrand, "open"),
    ]);
    const factId = await fact(db, scope);
    const draftId = await contentVersion(db, scope, factId);
    const dueTask = await maintenance(db, scope, draftId, factId, [
      [today, "planned"], ["2026-11-30", "blocked"], ["2026-11-29", "verified"],
    ]);
    const futureTask = await maintenance(db, scope, draftId, await fact(db, scope), [
      ["2026-12-08", "planned"], [null, "planned"],
    ]);
    const closedTask = await maintenance(db, scope, draftId, await fact(db, scope), [[today, "planned"]]);
    await queryWithParameters(db, "UPDATE content_maintenance_task SET status = 'closed' WHERE id = ?", [closedTask]);
    const foreignDue = await maintenance(db, extraBrand, draftId, await fact(db, extraBrand), [[today, "planned"]]);

    const request = { kind: "backlog", brandId: scope.brandId };
    const options = { clock };
    assert.deepEqual(await draftBacklogPlan(db, memberId, { ...request, brandId: emptyBrand.brandId }, options), { plan: null });
    assert.deepEqual((await listAssistantPlans(db, memberId, emptyBrand.brandId)).plans, []);
    assert.deepEqual(await draftBacklogPlan(db, readOnlyId, request, options), { error: "FORBIDDEN" });
    assert.deepEqual(await draftBacklogPlan(db, outsiderId, request, options), { error: "NOT_FOUND" });
    assert.deepEqual(await draftBacklogPlan(db, memberId, { ...request, items: [foreignTask] }, options), { error: "INVALID_INPUT" });

    const measured = [];
    const watched = {
      ...db,
      transaction: (work) => db.transaction((tx) => work({
        ...tx,
        query: (sql, values) => {
          if (/FROM (optimization_task|quality_alert|content_maintenance_task)\b/.test(sql)) measured.push(sql);
          return tx.query(sql, values);
        },
      })),
    };
    const [{ plan }, repeated] = await Promise.all([
      draftBacklogPlan(watched, memberId, request, options),
      draftBacklogPlan(db, memberId, request, options),
    ]);
    assert.equal(measured.length, 3);
    assert.equal(repeated.plan.id, plan.id);
    assert.equal(plan.items.length, 5);
    assert.equal(plan.budgetMinor, 0);
    assert.deepEqual(plan.items.map((item) => item.source.kind), ["optimization", "qualityAlert", "maintenance", "optimization", "optimization"]);
    assert.deepEqual(plan.items.slice(0, 3).map((item) => item.source.id), [pendingTask, pendingAlert.id, dueTask]);
    assert.equal(plan.items[2].source.dueOn, "2026-11-30");
    assert.ok(plan.items.every((item) => item.status === "draft" && item.factVersionId === null));
    const selectedSources = plan.items.map((item) => item.source.id);
    assert.ok([closed, dismissed, foreignTask, foreignDue, futureTask, closedTask].every((id) => !selectedSources.includes(id)));
    assert.equal((await queryWithParameters(db, "SELECT owner_id FROM assistant_plan WHERE id = ?", [plan.id]))[0].owner_id, ownerId);

    const calendar = await readContentCalendar(db, memberId, { brandId: scope.brandId, taskId: dueTask });
    assert.deepEqual(calendar.tasks.map(({ id }) => id), [dueTask]);
    assert.deepEqual((await readContentCalendar(db, memberId, { brandId: scope.brandId, taskId: foreignDue })).tasks, []);
    const action = { itemIds: [plan.items[0].id] };
    assert.deepEqual(await confirmPlanItems(db, readOnlyId, plan.id, action, options), { error: "FORBIDDEN" });
    assert.deepEqual(await confirmPlanItems(db, outsiderId, plan.id, action, options), { error: "NOT_FOUND" });
    const confirmed = await confirmPlanItems(db, memberId, plan.id, action, options);
    assert.deepEqual(confirmed.plan.items.map((item) => item.status), ["confirmed", "draft", "draft", "draft", "draft"]);
    assert.deepEqual(await executeConfirmedPlan(db, memberId, plan.id, options), { error: "PLAN_SOURCE_ACTION_REQUIRED" });
    assert.deepEqual((await listAssistantPlans(db, readOnlyId, scope.brandId)).plans, [confirmed.plan]);
    assert.equal((await draftBacklogPlan(db, memberId, request, options)).plan.id, plan.id);
    const nextWeek = await draftBacklogPlan(db, memberId, request, { clock: () => "2026-12-07T09:00:00.000Z" });
    assert.notEqual(nextWeek.plan.id, plan.id);
    assert.ok(nextWeek.plan.items.every((item) => item.status === "draft"));

    const failingWrite = {
      ...db,
      transaction: (work) => db.transaction((tx) => work({
        ...tx,
        query: (sql, values) => {
          if (sql.includes("INSERT INTO assistant_plan_item")) throw new Error("Fixture insert failed");
          return tx.query(sql, values);
        },
      })),
    };
    await assert.rejects(
      draftBacklogPlan(failingWrite, memberId, request, { clock: () => "2026-12-14T09:00:00.000Z" }),
      /Fixture insert failed/,
    );
    assert.equal((await listAssistantPlans(db, memberId, scope.brandId)).plans.length, 2);

    for (const { sql, values } of assistantBacklogQueries(scope, today)) {
      const explain = kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) ";
      const planRows = await queryWithParameters(db, explain + sql, values);
      t.diagnostic(planRows.map((row) => row.detail ?? row["QUERY PLAN"]).join("\n"));
      assert.ok(planRows.length > 0);
    }
  });
}
