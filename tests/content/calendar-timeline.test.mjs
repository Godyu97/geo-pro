import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { calendarHref, hasActiveCalendarFilter, parseCalendarFilter } from "../../src/features/content/calendar-filters.ts";
import { buildCalendarTimeline } from "../../src/features/content/calendar-timeline.ts";
import {
  approveContent,
  confirmBrief,
  generateBatch,
  saveBriefDraft,
  submitReview,
  updateVariant,
} from "../../src/features/content/commands.ts";
import { ContentDao } from "../../src/features/content/dao.ts";
import { openContentMaintenance, readContentCalendar } from "../../src/features/content/maintenance.ts";
import { FormalObservationDao } from "../../src/features/formal-retest/dao.ts";
import { ReportDao } from "../../src/features/reports/dao.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const nowIso = "2026-12-19T04:00:00.000Z";
const expiredAt = "2027-01-15T00:00:00.000Z";
const baseTime = "2026-12-01T10:00:00.000Z";
const factClock = () => new Date(baseTime);
const clock = () => baseTime;

const brandFields = {
  name: "三轨日历合成品牌",
  description: "Synthetic brand for three-track calendar timeline tests",
  website: "https://timeline.example.com",
  aliases: ["三轨"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

const usableFact = {
  ...emptyFields,
  category: "price",
  title: "合成套餐价格",
  claim: "Synthetic price 199 CNY",
  sourceType: "url",
  sourceReference: "https://timeline.example.com/pricing",
  sourceLocator: "Section 1",
  sourceExcerpt: "Public pricing excerpt",
  sourceDate: "2026-11-28",
  permission: "public",
  validity: "dated",
  validThrough: "2026-12-31",
};

test("calendar filter helpers parse, swap inverted ranges, and preserve scope", () => {
  const brandId = randomUUID();
  const factVersionId = randomUUID();
  const taskId = randomUUID();

  assert.deepEqual(parseCalendarFilter({}), {
    track: "all",
    channel: "",
    status: "all",
    from: "",
    to: "",
  });
  assert.equal(hasActiveCalendarFilter(parseCalendarFilter({})), false);

  const parsed = parseCalendarFilter({
    track: "effective",
    channel: "zhihu",
    status: "blocked",
    from: "2026-12-25",
    to: "2026-12-05",
  });
  assert.deepEqual(parsed, {
    track: "effective",
    channel: "zhihu",
    status: "blocked",
    from: "2026-12-05",
    to: "2026-12-25",
  });
  assert.equal(hasActiveCalendarFilter(parsed), true);

  assert.deepEqual(
    parseCalendarFilter({ track: "invalid", channel: "INVALID!", status: "bogus", from: "2026-02-30", to: "not-a-date" }),
    { track: "all", channel: "", status: "all", from: "", to: "" },
  );

  const href = calendarHref(brandId, parsed, { factVersionId, taskId });
  const url = new URL(href, "http://localhost");
  assert.equal(url.pathname, "/dashboard/content/calendar");
  assert.equal(url.searchParams.get("brandId"), brandId);
  assert.equal(url.searchParams.get("factVersionId"), factVersionId);
  assert.equal(url.searchParams.get("taskId"), taskId);
  assert.equal(url.searchParams.get("track"), "effective");
  assert.equal(url.searchParams.get("channel"), "zhihu");
  assert.equal(url.searchParams.get("status"), "blocked");
  assert.equal(url.searchParams.get("from"), "2026-12-05");
  assert.equal(url.searchParams.get("to"), "2026-12-25");
});

test("timeline applies brand timezone boundaries strictly to effectiveAt vs claimedPublishedAt", () => {
  const brandId = randomUUID();
  const pubId = randomUUID();
  const versionId = randomUUID();
  const publication = {
    id: pubId,
    contentVersionId: versionId,
    contentTitle: "时区边界稿件",
    pageUrl: "https://timeline.example.com/tz",
    targetAccount: "official",
    channelDeclaration: "site",
    targetChannel: "primary_page",
    variantChannel: null,
    status: "verified_public",
    claimedPublishedAt: "2026-12-15T10:00:00.000Z",
    effectiveAt: "2026-12-15T17:00:00.000Z",
    evidenceGrade: "public",
    supersededBy: null,
    updatedAt: "2026-12-15T17:00:00.000Z",
  };

  const shanghai = buildCalendarTimeline({
    brandId,
    brandTimeZone: "Asia/Shanghai",
    nowIso: "2026-12-20T04:00:00.000Z",
    filter: parseCalendarFilter({}),
    briefs: [],
    versions: [],
    publications: [publication],
    blockedVariants: [],
    maintenancePages: [],
    retestTodos: [],
    observations: [],
    checkpoints: [],
  });
  assert.equal(shanghai.timeZone, "Asia/Shanghai");
  assert.equal(shanghai.effective.length, 1);
  assert.equal(shanghai.effective[0].effectiveDate, "2026-12-16");
  assert.equal(shanghai.effective[0].claimedDate, "2026-12-15");

  const utc = buildCalendarTimeline({
    brandId,
    brandTimeZone: "UTC",
    nowIso: "2026-12-20T04:00:00.000Z",
    filter: parseCalendarFilter({}),
    briefs: [],
    versions: [],
    publications: [publication],
    blockedVariants: [],
    maintenancePages: [],
    retestTodos: [],
    observations: [],
    checkpoints: [],
  });
  assert.equal(utc.effective[0].effectiveDate, "2026-12-15");
  assert.equal(utc.effective[0].claimedDate, "2026-12-15");
});

async function account(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

function watch(db) {
  const captured = [];
  return {
    captured,
    connection: {
      kind: db.kind,
      query(sql, values) {
        captured.push({ sql, values });
        return db.query(sql, values);
      },
      transaction: (work) => db.transaction((tx) => work({
        kind: db.kind,
        query(sql, values) {
          captured.push({ sql, values });
          return tx.query(sql, values);
        },
        savepoint: tx.savepoint.bind(tx),
      })),
    },
  };
}

async function createApprovedVersion(db, owner, brandId, factId, title) {
  const saved = await saveBriefDraft(db, owner, {
    action: "save-brief-draft",
    brandId,
    operationId: randomUUID(),
    questionCluster: `cluster-${randomUUID()}`,
    fields: {
      audience: "品牌负责人",
      targetGap: "缺少可核验说明",
      applicableBoundary: "仅适用于合成验收",
      primaryPage: "https://timeline.example.com/pricing",
      conversionAction: "预约演示",
      templateKind: "fact_faq",
      titleCandidates: [title],
      factVersionIds: [factId],
      competitorSource: null,
    },
  }, clock);
  assert.equal(saved.error, undefined);
  const confirmed = await confirmBrief(db, owner, {
    action: "confirm-brief",
    brandId,
    briefId: saved.briefId,
    operationId: randomUUID(),
  }, clock);
  assert.equal(confirmed.error, undefined);
  const batch = await generateBatch(db, owner, {
    action: "generate-batch",
    brandId,
    operationId: randomUUID(),
    briefIds: [saved.briefId],
  }, clock);
  assert.equal(batch.error, undefined);
  const versionId = batch.units[0].contentVersionId;
  assert.equal((await updateVariant(db, owner, {
    action: "update-variant",
    brandId,
    operationId: randomUUID(),
    versionId,
    title,
    labelingProfileVersion: "profile-2026-12",
    labelingProfileStatus: "verified",
  }, clock)).error, undefined);
  return { briefId: saved.briefId, versionId };
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: three-track calendar separates tracks, keeps verified channels, batches queries, and enforces RBAC`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;

    const [owner, member, reader, admin, outsider] = await Promise.all([
      account(db, "Owner"),
      account(db, "Member"),
      account(db, "Reader"),
      account(db, "Admin"),
      account(db, "Outsider"),
    ]);

    const brands = new BrandDao(db);
    const brandId = randomUUID();
    await brands.insertBrand(owner, brandId, baseTime);
    await brands.insertVersion(brandId, 1, brandFields, baseTime);

    const memberGrant = await grantBrandMember(db, owner, { brandId, userId: member, role: "member" }, baseTime);
    assert.equal(memberGrant.grant.role, "member");
    const readerGrant = await grantBrandMember(db, owner, { brandId, userId: reader, role: "read_only" }, baseTime);
    assert.equal(readerGrant.grant.role, "read_only");
    await queryWithParameters(
      db,
      `INSERT INTO platform_account_role (user_id, role, updated_at) VALUES (?, 'admin', ?)`,
      [admin, baseTime],
    );

    const factId = randomUUID();
    const runFact = (command) => executeFactCommand(db, { ownerId: owner, brandId }, command, factClock);
    assert.deepEqual(await runFact({ action: "create", id: factId, previousId: null, fields: usableFact }), { id: factId });
    assert.deepEqual(await runFact({ action: "submit", id: factId, revision: 1 }), { id: factId });
    assert.deepEqual(await runFact({ action: "approve", id: factId, revision: 2, confirmed: true, conflictId: null, revokeConflict: false }), { id: factId });

    // Confirmed brief with no version yet (Track 1)
    const briefOnly = await saveBriefDraft(db, owner, {
      action: "save-brief-draft",
      brandId,
      operationId: randomUUID(),
      questionCluster: `brief-only-${randomUUID()}`,
      fields: {
        audience: "采购经理",
        targetGap: "待生成稿件的 Brief",
        applicableBoundary: "合成范围",
        primaryPage: "https://timeline.example.com/brief-only",
        conversionAction: "咨询",
        templateKind: "fact_faq",
        titleCandidates: ["待生成 Brief 标题"],
        factVersionIds: [factId],
        competitorSource: null,
      },
    }, clock);
    assert.equal(briefOnly.error, undefined);
    assert.equal((await confirmBrief(db, owner, {
      action: "confirm-brief", brandId, briefId: briefOnly.briefId, operationId: randomUUID(),
    }, clock)).error, undefined);

    // Approved unpublished version (Track 1)
    const plannedDraft = await createApprovedVersion(db, owner, brandId, factId, "已批准待发布稿件");
    assert.equal((await submitReview(db, owner, {
      action: "submit-review", brandId, operationId: randomUUID(), versionId: plannedDraft.versionId,
    }, clock)).status, "in_review");
    const plannedApproved = await approveContent(db, owner, {
      action: "approve-content", brandId, operationId: randomUUID(), versionId: plannedDraft.versionId,
    }, clock);
    assert.equal(plannedApproved.error, undefined);

    // In-review version (Track 1)
    const inReviewDraft = await createApprovedVersion(db, owner, brandId, factId, "待审稿件");
    assert.equal((await submitReview(db, owner, {
      action: "submit-review", brandId, operationId: randomUUID(), versionId: inReviewDraft.versionId,
    }, clock)).status, "in_review");

    // Published version with 3 channels: site (verified_public), wechat (verified_manual), zhihu (access_limited)
    const publishedDraft = await createApprovedVersion(db, owner, brandId, factId, "多渠道发布稿件");
    assert.equal((await submitReview(db, owner, {
      action: "submit-review", brandId, operationId: randomUUID(), versionId: publishedDraft.versionId,
    }, clock)).status, "in_review");
    const publishedApproved = await approveContent(db, owner, {
      action: "approve-content", brandId, operationId: randomUUID(), versionId: publishedDraft.versionId,
    }, clock);
    assert.equal(publishedApproved.error, undefined);

    const dao = new ContentDao(db);
    const sitePubId = randomUUID();
    const wechatPubId = randomUUID();
    const zhihuPubId = randomUUID();

    await dao.insertPublication({
      id: sitePubId,
      brandId,
      ownerId: owner,
      contentVersionId: publishedDraft.versionId,
      approvalId: publishedApproved.approvalId,
      contentFingerprint: publishedApproved.contentFingerprint,
      targetAccount: "site-account",
      pageUrl: "https://timeline.example.com/site",
      publisherId: owner,
      claimedPublishedAt: "2026-12-05T02:00:00.000Z",
      channelDeclaration: "site",
      status: "verified_public",
      effectiveAt: "2026-12-10T03:00:00.000Z",
      evidenceGrade: "public",
      supersededBy: null,
      predecessorId: null,
      channelVariantId: null,
      operationId: randomUUID(),
      createdAt: baseTime,
      updatedAt: "2026-12-10T03:00:00.000Z",
    });

    await dao.insertPublication({
      id: wechatPubId,
      brandId,
      ownerId: owner,
      contentVersionId: publishedDraft.versionId,
      approvalId: publishedApproved.approvalId,
      contentFingerprint: publishedApproved.contentFingerprint,
      targetAccount: "wechat-account",
      pageUrl: "https://timeline.example.com/wechat",
      publisherId: owner,
      claimedPublishedAt: "2026-12-06T02:00:00.000Z",
      channelDeclaration: "wechat",
      status: "verified_manual",
      effectiveAt: "2026-12-11T17:30:00.000Z", // 2026-12-12 in Asia/Shanghai
      evidenceGrade: "manual",
      supersededBy: null,
      predecessorId: null,
      channelVariantId: null,
      operationId: randomUUID(),
      createdAt: baseTime,
      updatedAt: "2026-12-11T17:30:00.000Z",
    });

    await dao.insertPublication({
      id: zhihuPubId,
      brandId,
      ownerId: owner,
      contentVersionId: publishedDraft.versionId,
      approvalId: publishedApproved.approvalId,
      contentFingerprint: publishedApproved.contentFingerprint,
      targetAccount: "zhihu-account",
      pageUrl: "https://timeline.example.com/zhihu",
      publisherId: owner,
      claimedPublishedAt: "2026-12-07T02:00:00.000Z",
      channelDeclaration: "zhihu",
      status: "access_limited",
      effectiveAt: null,
      evidenceGrade: null,
      supersededBy: null,
      predecessorId: null,
      channelVariantId: null,
      operationId: randomUUID(),
      createdAt: baseTime,
      updatedAt: "2026-12-08T02:00:00.000Z",
    });

    // Blocked channel variant: zhihu duplicates blocked publication (should dedup); baijiahao is unique
    for (const channel of ["zhihu", "baijiahao"]) {
      await dao.insertChannelVariant({
        id: randomUUID(),
        brandId,
        ownerId: owner,
        authorId: owner,
        contentVersionId: publishedDraft.versionId,
        channel,
        bodyMarkdown: "Blocked variant body",
        approvalStatus: "draft",
        approvalId: null,
        needsOwnApproval: 1,
        blocked: 1,
        fingerprint: "a".repeat(64),
        channelProfileVersionId: null,
        profileVersionNumber: null,
        profileMaxCharacters: null,
        profileChannelKey: null,
        createdAt: baseTime,
        updatedAt: "2026-12-09T02:00:00.000Z",
      });
    }

    // Maintenance task with a planned page
    const opened = await openContentMaintenance(db, owner, {
      action: "open-maintenance",
      brandId,
      factVersionId: factId,
      reason: "expired",
      schedules: [{ pageId: sitePubId, plannedOn: "2026-12-03", verifiedOn: null }],
    }, () => expiredAt);
    assert.equal(opened.error, undefined);

    // Un-due D+7 todo
    const reportDao = new ReportDao(db);
    const retestId = randomUUID();
    const todoId = randomUUID();
    await reportDao.insertRetest({
      id: retestId,
      brandId,
      ownerId: owner,
      kind: "d7_reminder",
      status: "scheduled",
      intent: "business_loop",
      track: "model_api",
      timezone: "Asia/Shanghai",
      entityVersion: 1,
      beforeRunId: null,
      afterRunId: null,
      publicationId: wechatPubId,
      effectiveAt: "2026-12-11T17:30:00.000Z",
      operationId: randomUUID(),
      comparisonJson: null,
      blockReason: null,
      createdAt: baseTime,
      updatedAt: baseTime,
    });
    await reportDao.insertTodo({
      id: todoId,
      brandId,
      ownerId: owner,
      retestId,
      kind: "d7_reminder",
      status: "scheduled",
      dueAt: "2026-12-19T16:00:00.000Z",
      progressJson: "{}",
      autoCharge: 0,
      createdAt: baseTime,
      updatedAt: baseTime,
    });

    // Formal observation with D+7 recorded (exploratory), D+14 & D+28 upcoming
    const obsDao = new FormalObservationDao(db);
    const obsId = randomUUID();
    await obsDao.insertObservations([{
      id: obsId,
      brandId,
      ownerId: owner,
      frozenSetId: `set-${randomUUID().slice(0, 8)}`,
      effectiveOn: "2026-12-10",
      frozenNonBrandCount: 10,
      status: "observing",
      stopReason: null,
      createdAt: baseTime,
      updatedAt: baseTime,
    }]);
    await obsDao.insertCheckpoints([{
      id: randomUUID(),
      observationId: obsId,
      brandId,
      ownerId: owner,
      checkpoint: "d7",
      mode: "exploratory",
      comparableCount: 5,
      excludedJson: "[]",
      evaluationJson: null,
      conclusion: JSON.stringify({ kind: "exploratory" }),
      evaluatedOn: "2026-12-18",
      createdAt: "2026-12-18T02:00:00.000Z",
    }]);

    // Watch query count (zero N+1)
    const watched = watch(db);
    const calendar = await readContentCalendar(
      watched.connection,
      owner,
      { brandId },
      { clock: () => nowIso },
    );
    assert.equal("error" in calendar, false);
    assert.equal(calendar.canWrite, true);
    assert.equal(calendar.canOpenPublication, true);
    assert.ok(calendar.timeline);

    const timeline = calendar.timeline;
    assert.equal(timeline.timeZone, "Asia/Shanghai");

    // Track 1: planned delivery
    assert.ok(timeline.planned.some((item) => item.kind === "confirmed_brief" && item.detailHref === `/dashboard/content/briefs/${briefOnly.briefId}`));
    assert.ok(timeline.planned.some((item) => item.kind === "version_in_review" && item.detailHref === `/dashboard/content/versions/${inReviewDraft.versionId}`));
    assert.ok(timeline.planned.some((item) => item.kind === "version_approved" && item.detailHref === `/dashboard/content/versions/${plannedDraft.versionId}`));
    assert.ok(timeline.planned.some((item) => item.kind === "maintenance_planned" && item.date === "2026-12-03" && item.live === false));

    // Track 2: effective verified vs blocked (AC-M1-05-3)
    const siteItem = timeline.effective.find((item) => item.id === `pub-verified-${sitePubId}`);
    assert.ok(siteItem);
    assert.equal(siteItem.effectiveDate, "2026-12-10");
    assert.equal(siteItem.claimedDate, "2026-12-05");
    assert.equal(siteItem.evidenceGrade, "public");
    assert.equal(siteItem.blocked, false);
    assert.equal(siteItem.detailHref, `/dashboard/content/publications/${sitePubId}`);

    const wechatItem = timeline.effective.find((item) => item.id === `pub-verified-${wechatPubId}`);
    assert.ok(wechatItem);
    assert.equal(wechatItem.effectiveDate, "2026-12-12");
    assert.equal(wechatItem.claimedDate, "2026-12-06");
    assert.equal(wechatItem.evidenceGrade, "manual");
    assert.equal(wechatItem.blocked, false);

    const zhihuItem = timeline.effective.find((item) => item.id === `pub-blocked-${zhihuPubId}`);
    assert.ok(zhihuItem);
    assert.equal(zhihuItem.blocked, true);
    assert.equal(zhihuItem.effectiveDate, null);
    assert.equal(zhihuItem.publicationStatus, "access_limited");

    // Dedup: zhihu variant should NOT duplicate pub-blocked-zhihu; baijiahao variant SHOULD appear
    assert.equal(timeline.effective.some((item) => item.kind === "variant_blocked" && item.channel === "zhihu"), false);
    assert.equal(timeline.effective.some((item) => item.kind === "variant_blocked" && item.channel === "baijiahao"), true);

    // Track 3: D+7 todo & formal checkpoints
    const todoItem = timeline.retest.find((item) => item.id === `todo-${todoId}`);
    assert.ok(todoItem);
    assert.equal(todoItem.filterStatus, "upcoming");
    assert.equal(todoItem.dueDate, "2026-12-20");
    assert.equal(todoItem.effectiveDate, "2026-12-12");
    assert.equal(todoItem.detailHref, `/dashboard/reports?brandId=${encodeURIComponent(brandId)}`);
    assert.equal(todoItem.publicationHref, `/dashboard/content/publications/${wechatPubId}`);

    const d7Cp = timeline.retest.find((item) => item.id === `obs-${obsId}-d7`);
    const d14Cp = timeline.retest.find((item) => item.id === `obs-${obsId}-d14`);
    const d28Cp = timeline.retest.find((item) => item.id === `obs-${obsId}-d28`);
    assert.equal(d7Cp.filterStatus, "completed");
    assert.equal(d7Cp.checkpointMode, "exploratory");
    assert.equal(d7Cp.dueDate, "2026-12-18");
    assert.equal(d14Cp.filterStatus, "upcoming");
    assert.equal(d14Cp.dueDate, "2026-12-25");
    assert.equal(d28Cp.filterStatus, "upcoming");
    assert.equal(d28Cp.dueDate, "2027-01-08");
    assert.equal(d14Cp.detailHref, `/dashboard/reports/observations?brandId=${encodeURIComponent(brandId)}`);

    // Bounded query count (no N+1)
    assert.equal(watched.captured.filter((q) => q.sql.includes("FROM content_maintenance_page")).length, 1);
    assert.equal(watched.captured.filter((q) => q.sql.trim().startsWith("SELECT p.id, p.content_version_id")).length, 1);
    assert.equal(watched.captured.filter((q) => q.sql.includes("FROM report_todo t")).length, 1);
    assert.equal(watched.captured.filter((q) => q.sql.includes("FROM formal_checkpoint")).length, 1);

    // Filter by channel keeps full channels list
    const filtered = await readContentCalendar(
      db,
      owner,
      { brandId, track: "effective", channel: "zhihu", status: "blocked" },
      { clock: () => nowIso },
    );
    assert.equal(filtered.timeline.counts.planned, 0);
    assert.equal(filtered.timeline.counts.retest, 0);
    assert.equal(filtered.timeline.counts.effective, 1);
    assert.equal(filtered.timeline.effective[0].channel, "zhihu");
    assert.ok(filtered.timeline.channels.includes("site"));
    assert.ok(filtered.timeline.channels.includes("wechat"));
    assert.ok(filtered.timeline.channels.includes("zhihu"));

    // RBAC checks
    const memberCal = await readContentCalendar(db, member, { brandId }, { clock: () => nowIso });
    assert.equal(memberCal.canWrite, true);
    assert.equal(memberCal.canOpenPublication, false);

    const readerCal = await readContentCalendar(db, reader, { brandId }, { clock: () => nowIso });
    assert.equal(readerCal.canWrite, false);
    assert.equal(readerCal.canOpenPublication, false);

    const adminCal = await readContentCalendar(db, admin, { brandId }, { clock: () => nowIso });
    assert.equal(adminCal.canWrite, false);
    assert.equal(adminCal.canOpenPublication, false);
    assert.equal(adminCal.timeline.counts.total, timeline.counts.total);

    const outsiderCal = await readContentCalendar(db, outsider, { brandId }, { clock: () => nowIso });
    assert.deepEqual(outsiderCal, { error: "NOT_FOUND" });
  });
}
