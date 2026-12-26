import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  generateReport,
  listReports,
  readSnapshot,
} from "../../src/features/reports/commands.ts";
import { computeD7DueAt, isD7WindowNotDue } from "../../src/features/reports/rules.ts";
import {
  generateSavedSnapshot,
  requestSavedComparison,
  requestSavedReminder,
} from "../../src/features/reports/saved-retest.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";
import { seedVerifiedPublication } from "./publication-fixture.mjs";
import { saveComparisonFixture } from "./saved-observations.mjs";

const storageEnv = {
  S3_ENDPOINT: "http://127.0.0.1:9",
  S3_REGION: "us-east-1",
  S3_BUCKET: "app-files",
  S3_ACCESS_KEY_ID: "local-app",
  S3_SECRET_ACCESS_KEY: "s3-secret-not-for-logs",
  S3_FORCE_PATH_STYLE: "true",
};

function memoryStorage() {
  const objects = new Map();
  return {
    objects,
    async putAndReadBack({ key, body, contentType }) {
      const copy = Uint8Array.from(body);
      objects.set(key, copy);
      return {
        ok: true,
        status: "ready",
        bucket: "app-files",
        key,
        byteSize: copy.byteLength,
        sha256: createHash("sha256").update(copy).digest("hex"),
        contentType,
      };
    },
    async getObject({ key }) {
      const body = objects.get(key);
      if (!body) return { ok: false, status: "failed", code: "unavailable" };
      return { ok: true, body, byteSize: body.byteLength, sha256: createHash("sha256").update(body).digest("hex") };
    },
    async deleteObject() {
      return { ok: true };
    },
    async presignGet() {
      return { ok: false, status: "failed", code: "unavailable" };
    },
  };
}

async function account(db, name) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, name, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

async function createBrand(db, owner, name, time) {
  const id = randomUUID();
  const groupId = await ensurePersonalGroup(db, owner, time);
  const brands = new BrandDao(db);
  await brands.insertBrand(owner, id, time, groupId);
  await brands.insertVersion(id, 1, {
    name,
    description: "Synthetic brand for D+7 todo loop",
    website: "https://reports-auth.example.com",
    aliases: ["D7"],
    region: "CN",
    language: "zh-CN",
    competitors: [],
    questions: [],
  }, time);
  return id;
}

test("computeD7DueAt honors brand timezone calendar days", () => {
  // 2026-11-08T12:00:00.000Z is 2026-11-08 20:00 in Asia/Shanghai (UTC+8).
  // D0 = 2026-11-08, after = [2026-11-09, 2026-11-16), dueAt = 2026-11-16 00:00 CST = 2026-11-15T16:00:00.000Z.
  const effectiveAt = "2026-11-08T12:00:00.000Z";
  assert.deepEqual(computeD7DueAt(effectiveAt, "Asia/Shanghai", "2026-11-08T15:59:59.000Z"), {
    dueAt: "2026-11-15T16:00:00.000Z",
    due: false,
    elapsedFullDays: 0,
    remainingFullDays: 7,
    progressOnly: true,
  });
  assert.deepEqual(computeD7DueAt(effectiveAt, "Asia/Shanghai", "2026-11-11T12:00:00.000Z"), {
    dueAt: "2026-11-15T16:00:00.000Z",
    due: false,
    elapsedFullDays: 2,
    remainingFullDays: 5,
    progressOnly: true,
  });
  assert.deepEqual(computeD7DueAt(effectiveAt, "Asia/Shanghai", "2026-11-15T15:59:59.000Z"), {
    dueAt: "2026-11-15T16:00:00.000Z",
    due: false,
    elapsedFullDays: 6,
    remainingFullDays: 1,
    progressOnly: true,
  });
  assert.deepEqual(computeD7DueAt(effectiveAt, "Asia/Shanghai", "2026-11-15T16:00:00.000Z"), {
    dueAt: "2026-11-15T16:00:00.000Z",
    due: true,
    elapsedFullDays: 7,
    remainingFullDays: 0,
    progressOnly: false,
  });

  // 2026-11-16T16:15:00.000Z is 2026-11-17 00:15 CST in Asia/Shanghai,
  // but 2026-11-16 08:15 PST (UTC-8) in America/Los_Angeles.
  const crossDate = "2026-11-16T16:15:00.000Z";
  assert.equal(computeD7DueAt(crossDate, "Asia/Shanghai", "2026-11-24T15:59:59.000Z").dueAt, "2026-11-24T16:00:00.000Z");
  assert.equal(computeD7DueAt(crossDate, "America/Los_Angeles", "2026-11-24T07:59:59.000Z").dueAt, "2026-11-24T08:00:00.000Z");
  assert.equal(isD7WindowNotDue({
    effectiveAt,
    timezone: "Asia/Shanghai",
    afterEndExclusiveMs: Date.parse("2026-11-15T16:00:00.000Z"),
    nowIso: "2026-11-11T12:00:00.000Z",
  }), true);
  assert.equal(isD7WindowNotDue({
    effectiveAt,
    timezone: "Asia/Shanghai",
    afterEndExclusiveMs: Date.parse("2026-11-15T16:00:00.000Z"),
    nowIso: "2026-11-15T16:00:00.000Z",
  }), false);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: D+7 todo blocks early settlement, advances to due, completes with snapshot echo and zero auto-charge, and enforces roles`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const storage = memoryStorage();
    const effectiveAt = "2026-11-08T12:00:00.000Z";
    const t0 = "2026-11-11T12:00:00.000Z";
    const t1 = "2026-11-15T16:00:00.000Z";
    const optionsAt = (iso) => ({ env: storageEnv, storage, now: new Date(iso) });

    const [owner, readOnly, admin, outsider] = await Promise.all([
      account(db, "Owner"),
      account(db, "ReadOnly"),
      account(db, "Admin"),
      account(db, "Outsider"),
    ]);
    await ensurePersonalGroup(db, admin, t0);
    await queryWithParameters(
      db,
      "INSERT INTO platform_account_role (user_id, role, updated_at) VALUES (?, 'admin', ?)",
      [admin, t0],
    );
    const brandId = await createBrand(db, owner, "D7 闭环联调品牌", t0);
    assert.ok((await grantBrandMember(db, owner, { userId: readOnly, brandId, role: "read_only", expiresAt: null }, t0)).grant);

    const fixtureData = await saveComparisonFixture(db, owner, brandId);
    const publicationId = await seedVerifiedPublication(db, owner, brandId, effectiveAt);

    const counts = async () => {
      const [row] = await queryWithParameters(
        db,
        `SELECT
          (SELECT count(*) FROM monitoring_run WHERE brand_id = ?) AS runs,
          (SELECT count(*) FROM monitoring_attempt WHERE brand_id = ?) AS attempts,
          (SELECT count(*) FROM quota_attempt WHERE brand_id = ?) AS charges,
          (SELECT count(*) FROM report_retest WHERE brand_id = ?) AS retests,
          (SELECT count(*) FROM report_snapshot WHERE brand_id = ?) AS snapshots`,
        [brandId, brandId, brandId, brandId, brandId],
      );
      return {
        runs: Number(row.runs),
        attempts: Number(row.attempts),
        charges: Number(row.charges),
        retests: Number(row.retests),
        snapshots: Number(row.snapshots),
      };
    };

    const initialCounts = await counts();

    // 1. Register D+7 reminder before due instant (t0).
    const reminder = await requestSavedReminder(db, owner, {
      brandId,
      operationId: randomUUID(),
      track: "model_api",
      timezone: "Asia/Shanghai",
      publicationId,
      locale: "zh-CN",
    }, () => t0);
    assert.equal(reminder.error, undefined);
    assert.equal(reminder.progressOnly, true);
    assert.equal(reminder.todo.autoCharge, 0);

    const beforeDueList = await listReports(db, owner, brandId, 20, optionsAt(t0));
    assert.equal(beforeDueList.error, undefined);
    assert.equal(beforeDueList.todos.length, 1);
    const scheduled = beforeDueList.todos[0];
    assert.equal(scheduled.status, "scheduled");
    assert.equal(scheduled.dueAt, t1);
    assert.equal(scheduled.track, "model_api");
    assert.equal(scheduled.timezone, "Asia/Shanghai");
    assert.equal(scheduled.progress.elapsedFullDays, 2);
    assert.equal(scheduled.progress.remainingFullDays, 5);
    assert.equal(scheduled.progress.autoCharge, false);
    assert.equal(scheduled.progress.due, false);
    assert.equal(scheduled.progress.progressOnly, true);
    assert.equal(scheduled.publication.id, publicationId);
    assert.equal(scheduled.publication.pageUrl, "https://reports-auth.example.com/guide");
    assert.equal(scheduled.publication.effectiveAt, effectiveAt);
    assert.equal(scheduled.publication.evidenceGrade, "public");
    assert.equal(scheduled.completedSnapshot, null);
    assert.deepEqual(scheduled.windows, {
      before: { start: "2026-10-25", endExclusive: "2026-11-08" },
      after: { start: "2026-11-09", endExclusive: "2026-11-16" },
    });

    // 2. Attempting full D+7 settlement before dueAt is rejected server-side with WINDOW_NOT_DUE.
    const countsBeforeEarly = await counts();
    const earlySaved = await requestSavedComparison(db, owner, {
      brandId,
      operationId: randomUUID(),
      intent: "business_loop",
      track: "model_api",
      timezone: "Asia/Shanghai",
      beforeStart: "2026-10-25",
      beforeEnd: "2026-11-08",
      afterStart: "2026-11-09",
      afterEnd: "2026-11-16",
      publicationId,
      locale: "zh-CN",
    }, () => t0);
    assert.deepEqual(earlySaved, { error: "WINDOW_NOT_DUE" });

    const earlySavedSnap = await generateSavedSnapshot(db, owner, {
      brandId,
      operationId: randomUUID(),
      retestId: reminder.retest.id,
      locale: "zh-CN",
    }, () => t0, optionsAt(t0));
    assert.deepEqual(earlySavedSnap, { error: "WINDOW_NOT_DUE" });

    const earlyDirectSnap = await generateReport(db, owner, {
      action: "generate-report",
      brandId,
      operationId: randomUUID(),
      retestId: reminder.retest.id,
      before: fixtureData.before,
      after: { ...fixtureData.after, start: "2026-11-09", endExclusive: "2026-11-16" },
      publicationId,
      effectiveAt,
      locale: "zh-CN",
      metric: "recommendation_rate",
    }, () => t0, optionsAt(t0));
    assert.deepEqual(earlyDirectSnap, { error: "WINDOW_NOT_DUE" });

    assert.deepEqual(await counts(), countsBeforeEarly, "early D+7 attempts must not write retests, snapshots, runs, or charges");

    // 3. Advance fixed clock to exact D+7 due instant (t1).
    const dueList = await listReports(db, owner, brandId, 20, optionsAt(t1));
    const dueTodo = dueList.todos[0];
    assert.equal(dueTodo.status, "due");
    assert.equal(dueTodo.progress.due, true);
    assert.equal(dueTodo.progress.elapsedFullDays, 7);
    assert.equal(dueTodo.progress.remainingFullDays, 0);
    assert.equal(dueTodo.progress.progressOnly, false);

    // 4. Submit same-scope comparison and generate snapshot at t1; verify todo completion echo and zero auto-charge.
    const saved = await requestSavedComparison(db, owner, {
      brandId,
      operationId: randomUUID(),
      intent: "business_loop",
      track: "model_api",
      timezone: "Asia/Shanghai",
      beforeStart: "2026-10-25",
      beforeEnd: "2026-11-08",
      afterStart: "2026-11-09",
      afterEnd: "2026-11-16",
      publicationId,
      locale: "zh-CN",
    }, () => t1);
    assert.equal(saved.error, undefined);
    assert.equal(saved.loopCompleted, true);

    const generated = await generateSavedSnapshot(db, owner, {
      brandId,
      operationId: randomUUID(),
      retestId: saved.retest.id,
      locale: "zh-CN",
    }, () => t1, optionsAt(t1));
    assert.equal(generated.error, undefined);
    const snapshotId = generated.snapshot.id;

    const afterCounts = await counts();
    assert.equal(afterCounts.runs, initialCounts.runs, "no automatic monitoring run");
    assert.equal(afterCounts.attempts, initialCounts.attempts, "no automatic monitoring attempt");
    assert.equal(afterCounts.charges, initialCounts.charges, "no automatic quota charge");

    const doneList = await listReports(db, owner, brandId, 20, optionsAt(t1));
    const doneTodo = doneList.todos[0];
    assert.equal(doneTodo.status, "done");
    assert.equal(doneTodo.autoCharge, 0);
    assert.equal(doneTodo.completedSnapshot?.id, snapshotId);
    assert.equal(doneTodo.completedSnapshot?.loopCompleted, true);
    assert.equal(doneTodo.publication?.id, publicationId);

    const snap = await readSnapshot(db, owner, snapshotId, optionsAt(t1));
    assert.equal(snap.error, undefined);

    // 5. Permissions: read_only & cross-group admin can read done todo + snapshot; writes rejected; outsider gets NOT_FOUND.
    for (const [viewer, expectedWriteError] of [
      [readOnly, "FORBIDDEN"],
      [admin, "NOT_FOUND"],
    ]) {
      const viewList = await listReports(db, viewer, brandId, 20, optionsAt(t1));
      assert.equal(viewList.error, undefined);
      assert.equal(viewList.todos[0].status, "done");
      assert.equal(viewList.todos[0].completedSnapshot?.id, snapshotId);
      assert.equal(viewList.todos[0].publication?.pageUrl, "https://reports-auth.example.com/guide");
      const denied = await requestSavedReminder(db, viewer, {
        brandId,
        operationId: randomUUID(),
        track: "model_api",
        timezone: "Asia/Shanghai",
        publicationId,
        locale: "zh-CN",
      }, () => t1);
      assert.deepEqual(denied, { error: expectedWriteError });
    }

    assert.deepEqual(await listReports(db, outsider, brandId, 20, optionsAt(t1)), { error: "NOT_FOUND" });
    assert.deepEqual(await requestSavedReminder(db, outsider, {
      brandId,
      operationId: randomUUID(),
      track: "model_api",
      timezone: "Asia/Shanghai",
      publicationId,
      locale: "zh-CN",
    }, () => t1), { error: "NOT_FOUND" });
  });
}
