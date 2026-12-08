import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  approveContent,
  confirmBrief,
  generateBatch,
  saveBriefDraft,
  submitPublication,
  submitReview,
} from "../../src/features/content/commands.ts";
import { ContentDao } from "../../src/features/content/dao.ts";
import {
  generateReport,
  listBrandDecisions,
  listReports,
  readFocusedSnapshot,
  readSnapshot,
  readSnapshotDecisions,
  requestRetest,
  reviseReport,
  saveReportDecision,
  saveSnapshotDecision,
  snapshotViews,
} from "../../src/features/reports/commands.ts";
import {
  generateSavedSnapshot,
  requestSavedComparison,
  previewSavedComparison,
  requestSavedReminder,
  reviseSavedSnapshot,
} from "../../src/features/reports/saved-retest.ts";
import { authorizeBrandActor } from "../../src/features/team-access/brand-scope.ts";
import { grantBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";
import { correctRecommendation, saveComparisonFixture, saveLegacySnapshot, saveSnapshotHistory } from "./saved-observations.mjs";

const time = "2026-11-20T12:00:00.000Z";
const clock = () => time;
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

async function createBrand(db, owner, name) {
  const id = randomUUID();
  const groupId = await ensurePersonalGroup(db, owner, time);
  const brands = new BrandDao(db);
  await brands.insertBrand(owner, id, time, groupId);
  await brands.insertVersion(id, 1, {
    name,
    description: "Synthetic brand for report authorization",
    website: "https://reports-auth.example.com",
    aliases: ["RAuth"],
    region: "CN",
    language: "zh-CN",
    competitors: [],
    questions: [],
  }, time);
  return id;
}

async function seedVerifiedPublication(db, ownerId, brandId) {
  const claimText = "Synthetic 100 CNY";
  const factId = randomUUID();
  const factClock = () => new Date(time);
  const fact = (command) => executeFactCommand(db, { ownerId, brandId }, command, factClock);
  assert.deepEqual(await fact({
    action: "create",
    id: factId,
    previousId: null,
    fields: {
      ...emptyFields,
      category: "price",
      title: "Synthetic plan price",
      claim: claimText,
      sourceType: "url",
      sourceReference: "https://reports-auth.example.com/pricing",
      sourceLocator: "Section 1",
      sourceExcerpt: "Public price excerpt",
      sourceDate: "2026-11-01",
      permission: "public",
      validity: "dated",
      validThrough: "2026-12-31",
    },
  }), { id: factId });
  assert.deepEqual(await fact({ action: "submit", id: factId, revision: 1 }), { id: factId });
  assert.deepEqual(await fact({
    action: "approve",
    id: factId,
    revision: 2,
    confirmed: true,
    conflictId: null,
    revokeConflict: false,
  }), { id: factId });

  const brief = await saveBriefDraft(db, ownerId, {
    action: "save-brief-draft",
    brandId,
    operationId: randomUUID(),
    questionCluster: `cluster-${randomUUID()}`,
    fields: {
      audience: "Procurement",
      targetGap: "Price clarity",
      applicableBoundary: "Public quote only",
      primaryPage: "https://reports-auth.example.com/pricing",
      conversionAction: "Book demo",
      templateKind: "fact_faq",
      titleCandidates: ["Authorized Report Guide"],
      factVersionIds: [factId],
      competitorSource: null,
    },
  }, clock);
  assert.equal(brief.error, undefined);
  assert.equal((await confirmBrief(db, ownerId, {
    action: "confirm-brief",
    brandId,
    briefId: brief.briefId,
    operationId: randomUUID(),
  }, clock)).error, undefined);
  const batch = await generateBatch(db, ownerId, {
    action: "generate-batch",
    brandId,
    operationId: randomUUID(),
    briefIds: [brief.briefId],
  }, clock);
  assert.equal(batch.error, undefined);
  const versionId = batch.units[0].contentVersionId;
  assert.ok(versionId);
  assert.equal((await submitReview(db, ownerId, {
    action: "submit-review",
    brandId,
    versionId,
    operationId: randomUUID(),
  }, clock)).error, undefined);
  const approved = await approveContent(db, ownerId, {
    action: "approve-content",
    brandId,
    versionId,
    operationId: randomUUID(),
  }, clock);
  assert.equal(approved.error, undefined);
  const pub = await submitPublication(db, ownerId, {
    action: "submit-publication",
    brandId,
    versionId,
    targetAccount: "official",
    pageUrl: "https://reports-auth.example.com/guide",
    publisherId: ownerId,
    claimedPublishedAt: "2026-11-08T12:00:00.000Z",
    channelDeclaration: "Synthetic authorized publication",
    operationId: randomUUID(),
    fixturePage: {
      accessClass: "public",
      httpStatus: 200,
      title: "Authorized Report Guide",
      bodyText: `Price is ${claimText}`,
    },
  }, () => "2026-11-08T12:00:00.000Z");
  assert.equal(pub.error, undefined);
  assert.equal(pub.status, "verified_public");
  return pub.publicationId;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: a focused snapshot outside the recent list stays inside its authorized brand`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const storage = memoryStorage();
    const options = { env: storageEnv, storage, now: new Date(time) };
    const [owner, member, outsider, otherOwner] = await Promise.all([
      account(db, "History owner"), account(db, "History member"), account(db, "History outsider"), account(db, "Other brand owner"),
    ]);
    const brandName = "Private historical snapshot";
    const brandId = await createBrand(db, owner, brandName);
    const otherBrandId = await createBrand(db, otherOwner, "Other authorized brand");
    assert.ok((await grantBrandMember(db, owner, { userId: member, brandId, role: "member", expiresAt: null }, time)).grant);
    assert.ok((await grantBrandMember(db, otherOwner, { userId: member, brandId: otherBrandId, role: "member", expiresAt: null }, time)).grant);
    const { oldest, latest, removedObservationId } = await saveSnapshotHistory(db, owner, brandId, brandName, options);

    const queries = [];
    const objectReads = [];
    const reader = {
      kind: db.kind,
      query(sql, values) {
        queries.push({ sql, values });
        return db.query(sql, values);
      },
    };
    const readOptions = { ...options, storage: {
      ...storage,
      getObject(input) {
        objectReads.push(input.key);
        return storage.getObject(input);
      },
    } };
    const listStartedAt = performance.now();
    const recent = await listReports(reader, member, brandId, undefined, readOptions);
    const listMs = performance.now() - listStartedAt;
    assert.equal(recent.snapshots.length, 20);
    assert.equal(recent.snapshots[0].id, latest.id);
    assert.equal(recent.snapshots.some((row) => row.id === oldest.id), false);
    assert.equal(recent.retests.some((row) => row.id === oldest.retestId), false);
    const listReads = { sql: queries.length, json: objectReads.length };
    assert.equal(listReads.json, 20);
    queries.length = 0;
    objectReads.length = 0;

    const selection = { brandId, snapshotId: oldest.id };
    const focusStartedAt = performance.now();
    const opened = await readFocusedSnapshot(reader, member, selection, readOptions);
    const focusMs = performance.now() - focusStartedAt;
    assert.equal(opened.snapshot.id, oldest.id);
    assert.equal(opened.snapshot.createdAt, "2026-11-20T12:00:00.000Z");
    assert.equal(opened.view.summary.brandName, brandName);
    assert.equal(opened.view.summary.track, "model_api");
    assert.equal(opened.view.summary.comparisons.find(({ metric }) => metric === "recommendation_rate").before, 0);
    assert.deepEqual(opened.decisions.map(({ snapshotId, action }) => ({ snapshotId, action })), [
      { snapshotId: oldest.id, action: "continue_observation" },
    ]);
    assert.equal(objectReads.length, 1);
    assert.match(objectReads[0], /report\.json$/);
    assert.equal(queries.filter(({ sql }) => /FROM report_snapshot/.test(sql)).length, 1);
    assert.equal(queries.filter(({ sql }) => /FROM report_retest/.test(sql)).length, 1);
    assert.equal(queries.filter(({ sql }) => /FROM report_decision/.test(sql)).length, 1);
    assert.equal(queries.some(({ sql }) => /FROM report_(snapshot|retest|todo).*LIMIT/s.test(sql)), false);
    t.diagnostic(`recent ${listReads.sql} SQL / ${listReads.json} JSON reads (${listMs.toFixed(1)} ms); focused ${queries.length} SQL / ${objectReads.length} JSON read (${focusMs.toFixed(1)} ms)`);
    const explain = kind === "sqlite" ? "EXPLAIN QUERY PLAN" : "EXPLAIN (COSTS OFF)";
    for (const { sql, values } of queries.filter(({ sql }) => /FROM report_(snapshot|retest|decision)\b/.test(sql))) {
      const plan = await db.query(`${explain} ${sql}`, values);
      t.diagnostic(plan.map((row) => row.detail ?? row["QUERY PLAN"]).join(" "));
    }

    objectReads.length = 0;
    for (const [actor, target] of [
      [outsider, selection],
      [member, { ...selection, brandId: otherBrandId }],
      [member, { ...selection, snapshotId: randomUUID() }],
    ]) {
      assert.deepEqual(await readFocusedSnapshot(reader, actor, target, readOptions), { error: "NOT_FOUND" });
    }
    assert.deepEqual(objectReads, []);

    const legacy = await saveLegacySnapshot(db, owner, brandId, oldest.retestId);
    const inline = await readFocusedSnapshot(reader, owner, { snapshotId: legacy.id }, readOptions);
    assert.equal(inline.view.summary.snapshotId, legacy.id);
    assert.equal(inline.view.summary.legacyMetric, "recommendation_rate");
    assert.equal(inline.snapshot.jsonBytes, legacy.json);
    assert.deepEqual(objectReads, []);

    await queryWithParameters(db, "DELETE FROM answer_observation WHERE id = ?", [removedObservationId]);
    const reopened = await readFocusedSnapshot(db, member, selection, options);
    assert.deepEqual(reopened.view.source, { sourceMissing: true, missingObservationCount: 1 });
    assert.deepEqual(reopened.view.summary.comparisons, opened.view.summary.comparisons);
    const downloaded = await readSnapshot(db, member, oldest.id, options);
    assert.equal(createHash("sha256").update(downloaded.json).digest("hex"), oldest.jsonSha256);
    assert.equal(createHash("sha256").update(downloaded.html).digest("hex"), oldest.htmlSha256);
  });

  test(`${kind}: reports comparisons, reminders, snapshots, revisions, and decisions follow brand grants`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const storage = memoryStorage();
    const options = { env: storageEnv, storage, now: new Date(time) };

    const [owner, member, readOnly, outsider, otherOwner] = await Promise.all([
      account(db, "Owner"),
      account(db, "Member"),
      account(db, "ReadOnly"),
      account(db, "Outsider"),
      account(db, "OtherOwner"),
    ]);
    const brandId = await createBrand(db, owner, "甲品牌报告授权");
    const otherBrandId = await createBrand(db, otherOwner, "乙品牌报告隔离");

    const memberGrant = await grantBrandMember(db, owner, { userId: member, brandId, role: "member", expiresAt: null }, time);
    assert.ok(memberGrant.grant);
    assert.ok((await grantBrandMember(db, owner, { userId: readOnly, brandId, role: "read_only", expiresAt: null }, time)).grant);
    assert.ok((await grantBrandMember(db, otherOwner, { userId: member, brandId: otherBrandId, role: "member", expiresAt: null }, time)).grant);

    const fixtureData = await saveComparisonFixture(db, owner, brandId);
    const publicationId = await seedVerifiedPublication(db, owner, brandId);
    const otherPublicationId = await seedVerifiedPublication(db, otherOwner, otherBrandId);

    // 1. Member reads owner's publication via brand scope ownerId
    const memberReadScope = await authorizeBrandActor(db, member, brandId, "read", time);
    assert.ok(memberReadScope);
    assert.equal(memberReadScope.ownerId, owner);
    const memberPubs = await new ContentDao(db).listPublicationsForBrand(memberReadScope.ownerId, brandId, 20);
    assert.equal(memberPubs.some((item) => item.id === publicationId), true);
    assert.equal(memberPubs.some((item) => item.id === otherPublicationId), false);

    const loopInput = {
      brandId,
      intent: "business_loop",
      track: "model_api",
      timezone: "Asia/Shanghai",
      beforeStart: "2026-11-01",
      beforeEnd: "2026-11-08",
      afterStart: "2026-11-09",
      afterEnd: "2026-11-16",
      publicationId,
      locale: "zh-CN",
    };
    assert.deepEqual(await previewSavedComparison(db, member, loopInput), {
      before: { count: 4 }, after: { count: 4 },
    });
    assert.deepEqual(await previewSavedComparison(db, readOnly, loopInput), { error: "FORBIDDEN" });
    assert.deepEqual(await previewSavedComparison(db, outsider, loopInput), { error: "NOT_FOUND" });
    assert.deepEqual(await previewSavedComparison(db, member, { ...loopInput, publicationId: otherPublicationId }), {
      error: "NOT_FOUND",
    });
    for (const [windows, error] of [
      // Nov 8 at 00:00 in Shanghai is before the Nov 8 12:00 UTC verification.
      [{ afterStart: "2026-11-08" }, "AFTER_WINDOW_BEFORE_EFFECTIVE"],
      [{ beforeEnd: "2026-11-09" }, "BEFORE_WINDOW_AFTER_EFFECTIVE"],
    ]) {
      const operationId = randomUUID();
      const rejected = await requestSavedComparison(db, member, { ...loopInput, ...windows, operationId }, clock);
      assert.equal(rejected.error, error);
      const preview = await previewSavedComparison(db, member, { ...loopInput, ...windows });
      assert.deepEqual(preview, error.startsWith("AFTER")
        ? { before: { count: 4 }, after: { error } }
        : { before: { error }, after: { count: 4 } });
      assert.ok(!(await listReports(db, member, brandId)).retests.some((item) => item.operationId === operationId));
    }

    const effectiveAt = memberPubs.find((item) => item.id === publicationId).effectiveAt;
    const directInput = {
      action: "request-retest",
      brandId,
      kind: "exploratory",
      intent: "business_loop",
      track: "model_api",
      timezone: loopInput.timezone,
      entityVersion: 1,
      before: { ...fixtureData.before, endExclusive: effectiveAt },
      after: { ...fixtureData.after, start: effectiveAt },
      publicationId,
      effectiveAt: "2026-11-07T12:00:00.000Z",
      locale: "zh-CN",
      metric: "recommendation_rate",
    };
    const directOperation = randomUUID();
    const directRejected = await requestRetest(db, member, {
      ...directInput,
      operationId: directOperation,
      before: { ...directInput.before, endExclusive: directInput.effectiveAt },
      after: { ...directInput.after, start: directInput.effectiveAt },
    }, clock);
    assert.deepEqual(directRejected, { error: "AFTER_WINDOW_BEFORE_EFFECTIVE" });
    assert.ok(!(await listReports(db, member, brandId)).retests.some((item) => item.operationId === directOperation));

    const directAccepted = await requestRetest(db, member, {
      ...directInput,
      operationId: randomUUID(),
    }, clock);
    assert.equal(directAccepted.retest.intent, "business_loop");
    assert.equal(directAccepted.retest.effectiveAt, effectiveAt);

    // 2. Missing after-window samples are rejected cleanly without fabricating a comparison
    const missingAfter = await requestSavedComparison(db, member, {
      brandId,
      operationId: randomUUID(),
      intent: "business_loop",
      track: "model_api",
      timezone: "Asia/Shanghai",
      beforeStart: "2026-11-01",
      beforeEnd: "2026-11-08",
      afterStart: "2026-12-01",
      afterEnd: "2026-12-08",
      publicationId,
      locale: "zh-CN",
    }, clock);
    assert.deepEqual(missingAfter, { error: "WINDOWS_MISSING_ANSWERS" });

    // Cross-brand publication cannot be linked
    const crossPub = await requestSavedComparison(db, member, {
      brandId,
      operationId: randomUUID(),
      intent: "business_loop",
      track: "model_api",
      timezone: "Asia/Shanghai",
      beforeStart: "2026-11-01",
      beforeEnd: "2026-11-08",
      afterStart: "2026-11-09",
      afterEnd: "2026-11-16",
      publicationId: otherPublicationId,
      locale: "zh-CN",
    }, clock);
    assert.deepEqual(crossPub, { error: "NOT_FOUND" });

    // 3. Member requests same-scope comparison + D+7 reminder + generates snapshot
    const saved = await requestSavedComparison(db, member, {
      ...loopInput,
      operationId: randomUUID(),
      // Both boundaries now equal 12:00 UTC on Nov 8.
      timezone: "Etc/GMT+12",
      afterStart: "2026-11-08",
    }, clock);
    assert.equal(saved.error, undefined);
    assert.equal(saved.loopCompleted, true);
    assert.equal(saved.retest.ownerId, owner);
    assert.equal(saved.retest.publicationId, publicationId);

    const reminder = await requestSavedReminder(db, member, {
      brandId,
      operationId: randomUUID(),
      track: "model_api",
      timezone: "Asia/Shanghai",
      publicationId,
      locale: "zh-CN",
    }, clock);
    assert.equal(reminder.error, undefined);
    assert.equal(reminder.retest.kind, "d7_reminder");
    assert.equal(reminder.todo.ownerId, owner);

    const generated = await generateSavedSnapshot(db, member, {
      brandId,
      operationId: randomUUID(),
      retestId: saved.retest.id,
      locale: "zh-CN",
    }, clock, options);
    assert.equal(generated.error, undefined);
    const snapshotId = generated.snapshot.id;
    assert.equal(generated.snapshot.ownerId, owner);
    assert.equal(generated.snapshot.predecessorId, null);

    const openedByMember = await readSnapshot(db, member, snapshotId, options);
    assert.equal(openedByMember.error, undefined);
    const firstJson = openedByMember.json;
    const firstHtml = openedByMember.html;

    // 4. Member saves next-round decision; decidedBy records member while ownerId stays brand owner
    const decisionClock = () => "2026-11-26T03:00:00.000Z";
    const savedDecision = await saveSnapshotDecision(db, member, snapshotId, "continue_content", decisionClock, options);
    assert.equal(savedDecision.error, undefined);
    assert.equal(savedDecision.decisions.length, 1);
    assert.equal(savedDecision.decisions[0].action, "continue_content");
    assert.equal(savedDecision.decisions[0].decidedBy, member);

    // 5. Member revises snapshot after analysis correction; links predecessor without altering prior bytes
    await correctRecommendation(db, fixtureData.before.samples[0].observationId);
    const revised = await reviseSavedSnapshot(db, member, {
      brandId,
      operationId: randomUUID(),
      snapshotId,
      locale: "zh-CN",
    }, () => "2026-11-21T12:00:00.000Z", options);
    assert.equal(revised.error, undefined);
    assert.equal(revised.snapshot.predecessorId, snapshotId);
    assert.equal(revised.previous.status, "superseded");
    const preserved = await readSnapshot(db, owner, snapshotId, options);
    assert.equal(preserved.json, firstJson);
    assert.equal(preserved.html, firstHtml);

    // 6. read_only can view list, snapshot views, and decisions, cannot download, and gets FORBIDDEN (403) on all writes
    const roList = await listReports(db, readOnly, brandId, 20, options);
    assert.equal(roList.error, undefined);
    assert.equal(roList.snapshots.length, 2);
    assert.deepEqual(
      new Set(roList.retests.map((item) => item.id)),
      new Set([directAccepted.retest.id, saved.retest.id, reminder.retest.id]),
    );
    assert.equal(roList.todos.length, 1);
    const roViews = await snapshotViews(db, owner, roList.snapshots, options);
    assert.ok(roViews.get(snapshotId)?.comparisons);
    assert.equal((await listBrandDecisions(db, readOnly, brandId, [snapshotId])).decisions.length, 1);
    assert.equal((await readSnapshotDecisions(db, readOnly, snapshotId)).decisions.length, 1);
    assert.equal(await authorizeBrandActor(db, readOnly, brandId, "download", time), null);

    const writeCalls = (actor) => [
      () => requestSavedComparison(db, actor, {
        brandId, operationId: randomUUID(), intent: "diagnostic", track: "model_api", timezone: "Asia/Shanghai",
        beforeStart: "2026-11-01", beforeEnd: "2026-11-08", afterStart: "2026-11-09", afterEnd: "2026-11-16", locale: "zh-CN",
      }, clock),
      () => requestSavedReminder(db, actor, {
        brandId, operationId: randomUUID(), track: "model_api", timezone: "Asia/Shanghai", publicationId, locale: "zh-CN",
      }, clock),
      () => generateSavedSnapshot(db, actor, {
        brandId, operationId: randomUUID(), retestId: saved.retest.id, locale: "zh-CN",
      }, clock, options),
      () => reviseSavedSnapshot(db, actor, {
        brandId, operationId: randomUUID(), snapshotId: revised.snapshot.id, locale: "zh-CN",
      }, clock, options),
      () => requestRetest(db, actor, {
        action: "request-retest", brandId, operationId: randomUUID(), kind: "diagnostic", intent: "diagnostic",
        track: "model_api", timezone: "Asia/Shanghai", entityVersion: 1,
        before: fixtureData.before, after: fixtureData.after, locale: "zh-CN", metric: "recommendation_rate",
      }, clock),
      () => generateReport(db, actor, {
        action: "generate-report", brandId, operationId: randomUUID(), retestId: saved.retest.id,
        before: fixtureData.before, after: fixtureData.after, locale: "zh-CN", metric: "recommendation_rate",
      }, clock, options),
      () => reviseReport(db, actor, {
        action: "revise-report", brandId, operationId: randomUUID(), snapshotId: revised.snapshot.id,
        before: fixtureData.before, after: fixtureData.after, locale: "zh-CN", metric: "recommendation_rate",
      }, clock, options),
      () => saveReportDecision(db, actor, { brandId, snapshotId, action: "stop" }, decisionClock, options),
      () => saveSnapshotDecision(db, actor, snapshotId, "stop", decisionClock, options),
    ];

    for (const write of writeCalls(readOnly)) {
      assert.deepEqual(await write(), { error: "FORBIDDEN" });
    }

    // 7. outsider and cross-brand access return NOT_FOUND (404)
    const readCalls = (actor) => [
      () => listReports(db, actor, brandId, 20, options),
      () => readSnapshot(db, actor, snapshotId, options),
      () => listBrandDecisions(db, actor, brandId, [snapshotId]),
      () => readSnapshotDecisions(db, actor, snapshotId),
    ];
    for (const call of [...readCalls(outsider), ...writeCalls(outsider)]) {
      assert.deepEqual(await call(), { error: "NOT_FOUND" });
    }
    assert.deepEqual(await saveReportDecision(db, member, {
      brandId: otherBrandId, snapshotId, action: "stop",
    }, decisionClock, options), { error: "NOT_FOUND" });

    // 8. Revoking member grant immediately revokes all read & write access while owner retains access
    assert.ok((await revokeBrandGrant(db, owner, memberGrant.grant.id, time)).grant);
    for (const call of [...readCalls(member), ...writeCalls(member)]) {
      assert.deepEqual(await call(), { error: "NOT_FOUND" });
    }
    assert.equal((await listReports(db, owner, brandId, 20, options)).snapshots.length, 2);
    assert.equal((await readSnapshotDecisions(db, owner, snapshotId)).decisions.length, 1);
  });
}
