import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { verifyPublication } from "../../src/features/content/commands.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  generateReport,
  listReports,
  readSnapshot,
  readSnapshotSummaryInput,
  readFocusedSnapshot,
  reviseReport,
} from "../../src/features/reports/commands.ts";
import { computeD7DueAt, isD7WindowNotDue, matchesD7TodoSettlement, expectedD7WindowBounds } from "../../src/features/reports/rules.ts";
import {
  generateSavedSnapshot,
  requestSavedComparison,
  requestSavedReminder,
  reviseSavedSnapshot,
} from "../../src/features/reports/saved-retest.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";
import { seedVerifiedPublication } from "./publication-fixture.mjs";
import { extractComparisonSummaryData, renderComparisonSummaryMarkdown, renderComparisonSummaryHtml } from "../../src/features/reports/summary-export.ts";
import { correctRecommendation, saveComparisonFixture, saveLegacySnapshot } from "./saved-observations.mjs";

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

test("D+7 matches every frozen dimension and all four boundaries across a DST change", () => {
  const scope = {
    brandId: randomUUID(), publicationId: randomUUID(), effectiveAt: "2026-10-30T10:00:00.000Z",
    track: "model_api", timezone: "America/Los_Angeles", entityVersion: 1,
  };
  const dueAt = "2026-11-07T08:00:00.000Z";
  const bounds = expectedD7WindowBounds(scope.effectiveAt, scope.timezone);
  assert.equal(bounds.after.start, Date.parse("2026-10-31T07:00:00Z"));
  assert.equal(bounds.after.endExclusive, Date.parse(dueAt));
  const todo = { ...scope, dueAt };
  const snapshot = { ...scope, bounds, intent: "business_loop", grade: "exploratory", loopCompleted: true };
  const matches = (changes, nowIso = dueAt) => matchesD7TodoSettlement({ todo, snapshot: { ...snapshot, ...changes }, nowIso });
  assert.ok(matches({}));
  assert.ok(!matches({}, "2026-11-07T07:59:59.999Z"));
  for (const change of [
    { brandId: randomUUID() }, { publicationId: randomUUID() }, { effectiveAt: "2026-10-30T10:00:01Z" },
    { track: "consumer_ui" }, { timezone: "America/Vancouver" }, { entityVersion: 2 },
    { intent: "diagnostic" }, { grade: "incomparable" }, { loopCompleted: false },
  ]) assert.equal(matches(change), false);
  for (const side of ["before", "after"]) {
    for (const edge of ["start", "endExclusive"]) {
      const moved = structuredClone(bounds);
      moved[side][edge] += edge === "start" ? -86400000 : 86400000;
      assert.equal(matches({ bounds: moved }), false, side + edge);
    }
  }
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: reports freeze verification, even after a manual publication becomes public`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const effectiveAt = "2026-11-08T13:00:00.000Z";
    const now = "2026-11-21T12:00:00.000Z";
    const clock = () => now;
    const options = { env: storageEnv, storage: memoryStorage(), now: new Date(now) };
    const owner = await account(db, "Owner");
    const brandId = await createBrand(db, owner, "Report verification", now);
    const otherOwner = await account(db, "Other owner");
    const other = await createBrand(db, otherOwner, "Other brand", now);
    assert.ok((await grantBrandMember(db, otherOwner, { userId: owner, brandId: other, role: "member", expiresAt: null }, now)).grant);
    const members = await saveComparisonFixture(db, owner, brandId);
    const publicationId = await seedVerifiedPublication(db, owner, brandId, effectiveAt, "manual");
    const compare = {
      brandId, intent: "business_loop", track: "model_api", timezone: "Asia/Shanghai",
      beforeStart: "2026-10-25", beforeEnd: "2026-11-08", afterStart: "2026-11-09", afterEnd: "2026-11-16",
      publicationId, locale: "zh-CN",
    };
    const foreign = await requestSavedComparison(db, owner, { ...compare, brandId: other, operationId: randomUUID() }, clock);
    assert.equal(foreign.error, "NOT_FOUND");

    async function generate(intent = "business_loop") {
      const saved = await requestSavedComparison(db, owner, { ...compare, intent, operationId: randomUUID() }, clock);
      assert.equal(saved.error, undefined);
      const result = await generateSavedSnapshot(db, owner, {
        brandId, retestId: saved.retest.id, operationId: randomUUID(), locale: "zh-CN",
      }, clock, options);
      assert.equal(result.error, undefined);
      return result.snapshot.id;
    }

    async function check(snapshotId, verification) {
      const opened = await readSnapshot(db, owner, snapshotId, options);
      const doc = JSON.parse(opened.json);
      const expected = verification ? { id: publicationId, effectiveAt, verification } : null;
      assert.deepEqual(doc.publication, expected);
      assert.equal(doc.loop_completed, Boolean(verification));
      const { view } = await readFocusedSnapshot(db, owner, { brandId, snapshotId }, options);
      assert.deepEqual(view.summary.publication, expected);
      assert.deepEqual(view.execution, expected ? { state: "verified", publication: expected } : { state: "diagnostic" });
      const { summaryInput } = await readSnapshotSummaryInput(db, owner, snapshotId, options);
      const manual = verification === "verified_manual";
      for (const locale of ["zh-CN", "en"]) {
        const zh = locale === "zh-CN";
        const label = !verification ? (zh ? /诊断复跑/ : /Diagnostic rerun/)
          : manual ? (zh ? /人工核验/ : /Manually verified/) : (zh ? /公开核验/ : /Publicly verified/);
        for (const body of [renderComparisonSummaryMarkdown(summaryInput, locale),
          renderComparisonSummaryHtml(summaryInput, locale), ...(locale === doc.locale ? [opened.html] : [])]) {
          assert.match(body, label);
          if (manual) assert.match(body, zh ? /无法证明匿名访客/ : /does not establish public access/);
          assert.equal(body.includes(publicationId), Boolean(verification));
          assert.equal(body.includes(effectiveAt), Boolean(verification));
          assert.doesNotMatch(body, /private-report-screen|private-reviewer-note|screenshotRef|actorId/);
        }
      }
      assert.doesNotMatch(opened.json, /private-report-screen|private-reviewer-note|screenshotRef|actorId/);
      if (manual) assert.match(doc.limitations.join(" "), doc.locale === "en" ? /anonymous visitors/ : /匿名访客/);
      return opened;
    }

    await check(await generate("diagnostic"), null);
    const snapshotId = await generate();
    const parent = await check(snapshotId, "verified_manual");
    const changed = await verifyPublication(db, owner, {
      action: "verify-publication", brandId, publicationId, operationId: randomUUID(),
      fixturePage: { accessClass: "public", httpStatus: 200, title: "Authorized Report Guide", bodyText: "Synthetic 100 CNY" },
    }, clock);
    assert.equal(changed.status, "verified_public");
    assert.equal(changed.effectiveAt, effectiveAt);
    await check(await generate(), "verified_public");
    const revision = { brandId, snapshotId, operationId: randomUUID(), locale: "en" };
    assert.equal((await reviseSavedSnapshot(db, owner, { ...revision, brandId: other }, clock, options)).error, "NOT_FOUND");
    const frozen = JSON.parse(parent.json);
    const wrongWindow = await reviseReport(db, owner, {
      ...revision, action: "revise-report", metric: "recommendation_rate",
      before: members.before, after: members.after,
    }, clock, options);
    assert.equal(wrongWindow.error, "CONFLICT");
    const revised = await reviseSavedSnapshot(db, owner, revision, clock, options);
    assert.equal(revised.error, undefined);
    const child = await check(revised.snapshot.id, "verified_manual");
    const next = JSON.parse(child.json);
    assert.equal(next.predecessor_id, snapshotId);
    assert.deepEqual(next.windows, frozen.windows);
    assert.deepEqual(next.window_observation_ids, frozen.window_observation_ids);
    // Current public status cannot fill gaps in an older parent or promote its generic "verified" marker.
    for (const publication of [null, { ...frozen.publication, verification: "verified" }]) {
      const legacy = await saveLegacySnapshot(db, owner, brandId, parent.snapshot.retestId, {
        ...frozen, publication, loop_completed: false,
      });
      const successor = await reviseSavedSnapshot(db, owner, {
        ...revision, snapshotId: legacy.id, operationId: randomUUID(),
      }, clock, options);
      assert.equal(successor.error, undefined);
      const files = await readSnapshot(db, owner, successor.snapshot.id, options);
      assert.deepEqual(JSON.parse(files.json).publication, publication);
      assert.match(files.html, publication ? /Historical verification method not recorded/ : /lacks the evidence/);
      assert.doesNotMatch(files.html, /Publicly verified/);
      assert.equal((await readSnapshot(db, owner, legacy.id, options)).json, legacy.json);
    }
    const original = await check(snapshotId, "verified_manual");
    for (const format of ["json", "html"]) {
      assert.equal(original[format], parent[format]);
      assert.equal(original.snapshot[format + "Sha256"], parent.snapshot[format + "Sha256"]);
    }
  });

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

    const compare = {
      brandId, intent: "business_loop", track: "model_api", timezone: "Asia/Shanghai",
      beforeStart: "2026-10-25", beforeEnd: "2026-11-08", afterStart: "2026-11-09", afterEnd: "2026-11-16",
      publicationId, locale: "zh-CN",
    };
    async function save(overrides = {}) {
      const input = { ...compare, operationId: randomUUID(), ...overrides };
      const saved = await requestSavedComparison(db, owner, input, () => t1);
      assert.equal(saved.error, undefined);
      const generate = { brandId, operationId: randomUUID(), retestId: saved.retest.id, locale: "zh-CN" };
      const generated = await generateSavedSnapshot(db, owner, generate, () => t1, optionsAt(t1));
      assert.equal(generated.error, undefined);
      assert.equal(generated.loopCompleted, saved.loopCompleted);
      assert.equal(generated.snapshot.grade, saved.grade);
      const replay = await requestSavedComparison(db, owner, input, () => t1);
      assert.equal(replay.loopCompleted, saved.loopCompleted);
      assert.equal(replay.retest.id, saved.retest.id);
      const again = await generateSavedSnapshot(db, owner, generate, () => t1, optionsAt(t1));
      assert.equal(again.snapshot.id, generated.snapshot.id);
      assert.equal(again.loopCompleted, saved.loopCompleted);
      return generated;
    }

    // A comparable diagnostic or a wider window must not clear the reminder.
    assert.equal((await save({ intent: "diagnostic" })).loopCompleted, false);
    assert.equal((await save({ afterEnd: "2026-11-17" })).grade, "exploratory");
    assert.equal((await listReports(db, owner, brandId, 20, optionsAt(t1))).todos[0].status, "due");

    // Drop below three assessable questions on both previously comparable metrics.
    const observationId = fixtureData.before.samples[0].observationId;
    await correctRecommendation(db, observationId, { mentioned: "unknown", recommended: "unknown" });
    const incomplete = await save();
    assert.equal(incomplete.grade, "incomparable");
    assert.equal(incomplete.loopCompleted, false);
    const stored = await readSnapshot(db, owner, incomplete.snapshot.id, optionsAt(t1));
    assert.equal(JSON.parse(stored.json).loop_completed, false);
    assert.match(stored.html, /Loop completed: false/);
    assert.doesNotMatch(stored.html, /0[.]0pp/);
    const { summaryInput } = await readSnapshotSummaryInput(db, owner, incomplete.snapshot.id, optionsAt(t1));
    const summary = extractComparisonSummaryData(summaryInput);
    assert.equal(summary.loopCompleted, false);
    assert.ok(summary.comparisons.every((metric) => metric.deltaPp === null && metric.commonQueryCount < 3));
    const legacy = { ...summaryInput, document: { ...summaryInput.document, loop_completed: true } };
    assert.equal(extractComparisonSummaryData(legacy).loopCompleted, false);
    assert.match(renderComparisonSummaryMarkdown(legacy, "zh-CN"), /旧快照曾标记/);
    assert.match(renderComparisonSummaryHtml(legacy, "en"), /Completion is unsupported/);
    const pending = await listReports(db, owner, brandId, 20, optionsAt(t1));
    assert.equal(pending.todos[0].status, "due");
    assert.equal(pending.todos[0].completedSnapshot, null);
    assert.equal(pending.snapshots.find((row) => row.id === incomplete.snapshot.id).loopCompleted, 0);

    // Mention alone qualifies. Its decline is an observation, not a reason to block settlement.
    await correctRecommendation(db, observationId, { mentioned: "true", recommended: "unknown" });
    const generated = await save();
    const snapshotId = generated.snapshot.id;
    assert.equal(generated.loopCompleted, true);
    const { view } = await readFocusedSnapshot(db, owner, { brandId, snapshotId }, optionsAt(t1));
    assert.equal(view.settledTodo, true);
    assert.equal(view.conclusions.mention_rate, "declined");
    assert.equal(view.comparisons.recommendation_rate.delta_pp, null);
    assert.equal(view.comparisons.official_site_citation_rate.delta_pp, null);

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

    await correctRecommendation(db, observationId, { mentioned: "unknown", recommended: "unknown" });
    const revised = await reviseSavedSnapshot(db, owner, {
      brandId, snapshotId, operationId: randomUUID(), locale: "zh-CN",
    }, () => t1, optionsAt(t1));
    assert.equal(revised.snapshot.grade, "incomparable");
    assert.equal(revised.snapshot.loopCompleted, 0);
    assert.equal((await readSnapshot(db, owner, snapshotId, optionsAt(t1))).json, snap.json);
    const history = (await listReports(db, owner, brandId, 20, optionsAt(t1))).todos[0].completedSnapshot;
    assert.equal(history.id, snapshotId);
    assert.equal(history.revision.id, revised.snapshot.id);
    assert.equal(history.revision.grade, "incomparable");

    // A second correction recovers comparability without moving the original settlement.
    await correctRecommendation(db, observationId, { mentioned: "true", recommended: "unknown" });
    for (const sample of fixtureData.after.samples.slice(1, 3)) {
      await correctRecommendation(db, sample.observationId, { mentioned: "true", recommended: "unknown" });
    }
    const correction = { brandId, snapshotId: revised.snapshot.id, operationId: randomUUID(), locale: "en" };
    const recovered = await reviseSavedSnapshot(db, owner, correction, () => t1, optionsAt(t1));
    assert.equal(recovered.loopCompleted, true);
    const replay = await reviseSavedSnapshot(db, owner, correction, () => t1, optionsAt(t1));
    assert.equal(replay.snapshot.id, recovered.snapshot.id);
    assert.equal(replay.loopCompleted, true);
    const active = await readFocusedSnapshot(db, owner, { brandId, snapshotId: recovered.snapshot.id }, optionsAt(t1));
    assert.equal(active.view.conclusions.mention_rate, "unchanged");
    assert.equal(active.view.comparisons.mention_rate.delta_pp, 0);
    assert.equal(active.view.settledTodo, false);
    const original = await readFocusedSnapshot(db, owner, { brandId, snapshotId }, optionsAt(t1));
    assert.equal(original.view.revision.id, recovered.snapshot.id);
    assert.equal(original.view.settledTodo, true);
    const finalCounts = await counts();
    assert.equal(finalCounts.runs, initialCounts.runs);
    assert.equal(finalCounts.attempts, initialCounts.attempts);
    assert.equal(finalCounts.charges, initialCounts.charges);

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
