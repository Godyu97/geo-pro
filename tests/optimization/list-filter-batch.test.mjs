import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { submitManualEvidence } from "../../src/features/evidence/commands.ts";
import {
  batchUpdateTasks,
  checkPages,
  generateFromEvidence,
  listPrioritizedTasks,
  readTaskDetail,
  updateTask,
} from "../../src/features/optimization/commands.ts";
import {
  hasActiveOptimizationFilter,
  optimizationDetailHref,
  optimizationListHref,
  parseOptimizationFilter,
  safeOptimizationReturnTo,
} from "../../src/features/optimization/filters.ts";
import { grantBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { memoryCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-12-02T09:00:00.000Z";
const later = "2026-12-02T09:05:00.000Z";
const clock = () => time;

const brandFields = {
  name: "筛选批量测试品牌",
  description: "Synthetic brand for optimization filter and batch update tests",
  website: "https://filter-batch.example.com",
  aliases: ["筛批"],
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

test("pure: optimization filter parsing, return links, and safe returnTo validation", () => {
  const empty = parseOptimizationFilter({});
  assert.deepEqual(empty, { q: "", status: "open", priority: "", cluster: "" });
  assert.equal(hasActiveOptimizationFilter(empty), false);

  const taskId = randomUUID();
  const brandId = randomUUID();
  assert.equal(optimizationDetailHref(taskId, empty), `/dashboard/optimization/${taskId}`);
  assert.equal(optimizationListHref(brandId, empty), `/dashboard/optimization?brandId=${brandId}`);

  const active = parseOptimizationFilter({
    q: "  关键词%_! ",
    status: "closed",
    priority: "urgent",
    cluster: "cluster-abc",
  });
  assert.deepEqual(active, {
    q: "关键词%_!",
    status: "closed",
    priority: "urgent",
    cluster: "cluster-abc",
  });
  assert.equal(hasActiveOptimizationFilter(active), true);
  const expectedQuery = new URLSearchParams({
    q: "关键词%_!",
    status: "closed",
    priority: "urgent",
    cluster: "cluster-abc",
  }).toString();
  assert.equal(
    optimizationDetailHref(taskId, active),
    `/dashboard/optimization/${taskId}?${expectedQuery}`,
  );
  assert.equal(
    optimizationListHref(brandId, active),
    `/dashboard/optimization?brandId=${brandId}&${expectedQuery}`,
  );

  const invalid = parseOptimizationFilter({ status: "bogus", priority: "high" });
  assert.deepEqual(invalid, { q: "", status: "open", priority: "", cluster: "" });

  assert.equal(
    safeOptimizationReturnTo("/dashboard/optimization?brandId=123&q=foo&status=doing"),
    "/dashboard/optimization?brandId=123&q=foo&status=doing",
  );
  assert.equal(safeOptimizationReturnTo("https://evil.example/dashboard/optimization"), null);
  assert.equal(safeOptimizationReturnTo("//evil.example/dashboard/optimization"), null);
  assert.equal(safeOptimizationReturnTo("/dashboard/optimization\\..\\brands"), null);
  assert.equal(safeOptimizationReturnTo("/dashboard/brands"), null);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: list filtering, counts, batch updates, partial failure, idempotency, and permissions`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const cache = memoryCache();

    const [owner, member, readOnly, outsider] = await Promise.all([
      createUser(db, "Owner"),
      createUser(db, "Member"),
      createUser(db, "ReadOnly"),
      createUser(db, "Outsider"),
    ]);

    const brandId = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner.id, brandId, time, owner.groupId);
    await brands.insertVersion(brandId, 1, brandFields, time);

    await grantBrandMember(db, owner.id, {
      userId: member.id,
      brandId,
      role: "member",
      expiresAt: null,
    }, time);
    await grantBrandMember(db, owner.id, {
      userId: readOnly.id,
      brandId,
      role: "read_only",
      expiresAt: null,
    }, time);

    const obs1 = await submitManualEvidence(db, owner.id, {
      action: "submit-manual",
      brandId,
      operationId: randomUUID(),
      questionText: "工业传感器如何选型对比",
      answerText: "回答未提及目标品牌。",
      region: "CN",
      language: "zh-CN",
      requestedNetworkMode: "unknown",
      entityVersion: 1,
      citationSetState: "complete",
      citations: [],
      locatorRef: "fixture://filter/1",
      collectorId: owner.id,
      contested: false,
      brandName: brandFields.name,
      aliases: brandFields.aliases,
      officialWebsite: brandFields.website,
      mentioned: "false",
      recommended: "false",
      officialSiteCited: "false",
    }, clock);
    const obs2 = await submitManualEvidence(db, owner.id, {
      action: "submit-manual",
      brandId,
      operationId: randomUUID(),
      questionText: "私有部署支持哪些协议",
      answerText: "回答未提及目标品牌，但需要补充协议说明。",
      region: "CN",
      language: "zh-CN",
      requestedNetworkMode: "unknown",
      entityVersion: 1,
      citationSetState: "complete",
      citations: [],
      locatorRef: "fixture://filter/2",
      collectorId: owner.id,
      contested: false,
      brandName: brandFields.name,
      aliases: brandFields.aliases,
      officialWebsite: brandFields.website,
      mentioned: "false",
      recommended: "false",
      officialSiteCited: "false",
    }, clock);

    const gen1 = await generateFromEvidence(db, owner.id, {
      action: "generate-from-evidence",
      brandId,
      operationId: randomUUID(),
      observationId: obs1.observation.id,
      businessImportance: 3,
    }, clock, cache);
    const gen2 = await generateFromEvidence(db, owner.id, {
      action: "generate-from-evidence",
      brandId,
      operationId: randomUUID(),
      observationId: obs2.observation.id,
      businessImportance: 1,
    }, clock, cache);
    const pageCheck = await checkPages(db, owner.id, {
      action: "check-pages",
      brandId,
      operationId: randomUUID(),
      urls: ["https://filter-batch.example.com/restricted-spec"],
      fixtures: [{
        url: "https://filter-batch.example.com/restricted-spec",
        status: "restricted",
        accessCondition: "login-wall",
      }],
    }, clock, cache);

    const task1Id = gen1.tasks[0].taskId;
    const task2Id = gen2.tasks[0].taskId;
    const task3Id = pageCheck.tasks[0].taskId;

    // Make task1 urgent and give it a completion note; leave task2 without completion note.
    await queryWithParameters(
      db,
      "UPDATE optimization_task SET priority_bucket = 'urgent', completion_note = '已有完成说明' WHERE id = ?",
      [task1Id],
    );
    await updateTask(db, owner.id, {
      action: "update-task",
      brandId,
      taskId: task3Id,
      operationId: randomUUID(),
      status: "doing",
      completionNote: "排查页面权限中",
    }, clock, cache);

    // Filter by keyword (escaped LIKE characters should also not break), priority, status, cluster.
    const allOpen = await listPrioritizedTasks(db, member.id, brandId, 50);
    assert.equal(allOpen.error, undefined);
    assert.equal(allOpen.totalCount, 3);
    assert.equal(allOpen.tasks.length, 3);
    assert.equal(allOpen.clusters.length, 3);

    const byKeyword = await listPrioritizedTasks(db, member.id, brandId, 50, { q: "传感器" });
    assert.equal(byKeyword.totalCount, 1);
    assert.equal(byKeyword.tasks[0].id, task1Id);

    const byEscapedWildcard = await listPrioritizedTasks(db, member.id, brandId, 50, { q: "100%_!" });
    assert.equal(byEscapedWildcard.totalCount, 0);

    const byPriority = await listPrioritizedTasks(db, member.id, brandId, 50, { priority: "urgent" });
    assert.equal(byPriority.totalCount, 1);
    assert.equal(byPriority.tasks[0].id, task1Id);

    const byStatus = await listPrioritizedTasks(db, member.id, brandId, 50, { status: "doing" });
    assert.equal(byStatus.totalCount, 1);
    assert.equal(byStatus.tasks[0].id, task3Id);

    const task2Detail = await readTaskDetail(db, member.id, task2Id);
    const byCluster = await listPrioritizedTasks(db, member.id, brandId, 50, {
      cluster: task2Detail.task.questionCluster,
    });
    assert.equal(byCluster.totalCount, 1);
    assert.equal(byCluster.tasks[0].id, task2Id);

    // read_only is forbidden; outsider gets NOT_FOUND.
    const roBatch = await batchUpdateTasks(db, readOnly.id, {
      action: "batch-update-tasks",
      brandId,
      items: [{ taskId: task1Id, operationId: randomUUID() }],
      status: "doing",
    }, () => later, cache);
    assert.equal(roBatch.error, "FORBIDDEN");

    const outsiderBatch = await batchUpdateTasks(db, outsider.id, {
      action: "batch-update-tasks",
      brandId,
      items: [{ taskId: task1Id, operationId: randomUUID() }],
      status: "doing",
    }, () => later, cache);
    assert.equal(outsiderBatch.error, "NOT_FOUND");

    // Partial failure: task1 has completionNote -> succeeds; task2 lacks completionNote -> INVALID_INPUT;
    // missingId -> NOT_FOUND. task1 must remain committed and keep original owner.id.
    const op1 = randomUUID();
    const op2 = randomUUID();
    const opMissing = randomUUID();
    const missingId = randomUUID();
    const partial = await batchUpdateTasks(db, member.id, {
      action: "batch-update-tasks",
      brandId,
      items: [
        { taskId: task1Id, operationId: op1 },
        { taskId: task2Id, operationId: op2 },
        { taskId: missingId, operationId: opMissing },
      ],
      status: "implemented",
    }, () => later, cache);
    assert.equal(partial.error, undefined);
    assert.equal(partial.total, 3);
    assert.equal(partial.succeeded, 1);
    assert.equal(partial.failed, 2);
    assert.equal(partial.results[0].ok, true);
    assert.equal(partial.results[0].idempotent, false);
    assert.equal(partial.results[0].task.status, "implemented");
    assert.equal(partial.results[0].task.ownerId, owner.id);
    assert.equal(partial.results[1].ok, false);
    assert.equal(partial.results[1].error, "INVALID_INPUT");
    assert.equal(partial.results[2].ok, false);
    assert.equal(partial.results[2].error, "NOT_FOUND");

    // Verify task1 is persisted with owner.id preserved and task2 is still todo.
    const afterPartial1 = await readTaskDetail(db, member.id, task1Id);
    const afterPartial2 = await readTaskDetail(db, member.id, task2Id);
    assert.equal(afterPartial1.task.status, "implemented");
    assert.equal(afterPartial1.task.ownerId, owner.id);
    assert.equal(afterPartial2.task.status, "todo");

    // Per-item idempotency: replay op1 with same payload -> idempotent: true;
    // retry op1 with DIFFERENT status -> OPERATION_CONFLICT; while new op on task2 succeeds.
    const op2Retry = randomUUID();
    const replay = await batchUpdateTasks(db, member.id, {
      action: "batch-update-tasks",
      brandId,
      items: [
        { taskId: task1Id, operationId: op1 },
        { taskId: task2Id, operationId: op2Retry },
      ],
      status: "implemented",
    }, () => later, cache);
    assert.equal(replay.succeeded, 1); // task2 lacks completionNote again, task1 idempotent
    assert.equal(replay.results[0].ok, true);
    assert.equal(replay.results[0].idempotent, true);

    const conflict = await batchUpdateTasks(db, member.id, {
      action: "batch-update-tasks",
      brandId,
      items: [{ taskId: task1Id, operationId: op1 }],
      status: "doing",
    }, () => later, cache);
    assert.equal(conflict.succeeded, 0);
    assert.equal(conflict.failed, 1);
    assert.equal(conflict.results[0].ok, false);
    assert.equal(conflict.results[0].error, "OPERATION_CONFLICT");

    // Batch close task1 and task3, then filter by status=closed and status=all.
    const closeBatch = await batchUpdateTasks(db, member.id, {
      action: "batch-update-tasks",
      brandId,
      items: [
        { taskId: task1Id, operationId: randomUUID() },
        { taskId: task3Id, operationId: randomUUID() },
      ],
      status: "closed",
      completionNote: "批量核验完成并关闭",
    }, () => later, cache);
    assert.equal(closeBatch.succeeded, 2);

    const closedOnly = await listPrioritizedTasks(db, member.id, brandId, 50, { status: "closed" });
    assert.equal(closedOnly.totalCount, 2);
    const allStatuses = await listPrioritizedTasks(db, member.id, brandId, 50, { status: "all" });
    assert.equal(allStatuses.totalCount, 3);

    // Reopen dedupe safety: create a new open task on the same cluster/page/gapType as closed task1
    // (or verify reopening closed task1 collides cleanly with OPERATION_CONFLICT without aborting tx).
    const regen = await generateFromEvidence(db, member.id, {
      action: "generate-from-evidence",
      brandId,
      operationId: randomUUID(),
      observationId: obs1.observation.id,
      businessImportance: 3,
    }, () => later, cache);
    const openReplacementId = regen.tasks[0].taskId;
    assert.notEqual(openReplacementId, task1Id);

    const reopenCollision = await batchUpdateTasks(db, member.id, {
      action: "batch-update-tasks",
      brandId,
      items: [
        { taskId: task1Id, operationId: randomUUID() },
        { taskId: task2Id, operationId: randomUUID() },
      ],
      status: "doing",
    }, () => later, cache);
    assert.equal(reopenCollision.succeeded, 1);
    assert.equal(reopenCollision.failed, 1);
    assert.equal(reopenCollision.results[0].ok, false);
    assert.equal(reopenCollision.results[0].error, "OPERATION_CONFLICT");
    assert.equal(reopenCollision.results[1].ok, true);
    assert.equal(reopenCollision.results[1].task.status, "doing");

    // Revoking member grant immediately blocks batch update.
    const memberGrant = await queryWithParameters(
      db,
      "SELECT id FROM brand_member_grant WHERE brand_id = ? AND user_id = ? AND active = 1",
      [brandId, member.id],
    );
    await revokeBrandGrant(db, owner.id, memberGrant[0].id, later);
    const afterRevoke = await batchUpdateTasks(db, member.id, {
      action: "batch-update-tasks",
      brandId,
      items: [{ taskId: task2Id, operationId: randomUUID() }],
      status: "todo",
    }, () => later, cache);
    assert.equal(afterRevoke.error, "NOT_FOUND");
  });
}
