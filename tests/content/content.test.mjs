import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import {
  approveContent,
  cancelBatch,
  confirmBrief,
  exportConfirm,
  exportPreflight,
  generateBatch,
  listBriefContentVersions,
  listBriefs,
  listBriefsForTask,
  pauseBatch,
  readBatch,
  readBriefDetail,
  readContentVersion,
  readExportJob,
  readPlan,
  resumeBatch,
  retryFailed,
  saveBriefDraft,
  submitReview,
  updateVariant,
} from "../../src/features/content/commands.ts";
import { draftContentFromBrief } from "../../src/features/content/fact-drafts.ts";
import {
  ContentDao,
  briefTitlesBatchQuery,
  clusterPublicationsQuery,
  latestBriefVersionsBatchQuery,
  ownedPageCitationsQuery,
} from "../../src/features/content/dao.ts";
import {
  briefDisplayTitle,
  buildClusterPlanViews,
  contentBriefGaps,
  coverageFromCluster,
  defaultSelectedBriefIds,
  fillDraftFromTemplate,
  normalizePlanPageUrl,
  parseSelectedBatchBriefIds,
} from "../../src/features/content/rules.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { QuotaDao } from "../../src/features/quotas/dao.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { migrateThrough, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-20T11:00:00.000Z";
const clock = () => time;
const factClock = () => new Date(time);
const fields = {
  name: "丙品牌",
  description: "Synthetic brand for content drafts",
  website: "https://bing.example.com",
  aliases: ["丙"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

const usableFact = {
  ...emptyFields,
  category: "price",
  title: "Synthetic plan price",
  claim: "Synthetic 100 CNY",
  sourceType: "internal",
  sourceReference: "Internal attachment description",
  sourceLocator: "Section 1",
  sourceExcerpt: "Private evidence fixture",
  sourceDate: "2026-11-18",
  permission: "public",
  validity: "dated",
  validThrough: "2026-12-31",
};

function previousTag(kind) {
  const journal = JSON.parse(readFileSync(
    kind === "sqlite" ? "drizzle/sqlite/meta/_journal.json" : "drizzle/meta/_journal.json",
    "utf8",
  ));
  return journal.entries.at(-2).tag;
}

async function account(db) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, "Content owner", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

async function approveFact(db, ownerId, brandId, claim = usableFact.claim) {
  const id = randomUUID();
  const scope = { ownerId, brandId };
  const run = (command) => executeFactCommand(db, scope, command, factClock);
  assert.deepEqual(await run({
    action: "create",
    id,
    previousId: null,
    fields: { ...usableFact, claim },
  }), { id });
  assert.deepEqual(await run({ action: "submit", id, revision: 1 }), { id });
  assert.deepEqual(await run({
    action: "approve",
    id,
    revision: 2,
    confirmed: true,
    conflictId: null,
    revokeConflict: false,
  }), { id });
  return id;
}

function completeFields(factVersionIds, overrides = {}) {
  return {
    audience: "采购负责人",
    targetGap: "价格口径不清晰",
    applicableBoundary: "仅适用于公开报价页",
    primaryPage: "https://bing.example.com/pricing",
    conversionAction: "预约演示",
    templateKind: "fact_faq",
    titleCandidates: ["公开报价怎么看", "价格口径说明"],
    factVersionIds,
    competitorSource: null,
    ...overrides,
  };
}

test("AC-M0-09-1 pure: missing source or boundary yields evidence gaps", () => {
  const gaps = contentBriefGaps(completeFields([], {
    applicableBoundary: "",
    factVersionIds: [],
  }));
  assert.ok(gaps.some((gap) => gap.code === "boundaryMissing"));
  assert.ok(gaps.some((gap) => gap.code === "sourceMissing"));
  const filled = fillDraftFromTemplate({
    templateKind: "fact_faq",
    titleCandidates: ["t"],
    audience: "a",
    targetGap: "g",
    applicableBoundary: "b",
    primaryPage: "https://bing.example.com/p",
    conversionAction: "cta",
    facts: [{ id: randomUUID(), claim: "claim-a" }],
  });
  assert.equal(filled.title, "t");
  assert.match(filled.bodyMarkdown, /claim-a/);
  assert.equal(Object.values(filled.claims).length, 1);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: AC-M0-09-1/2/3 content drafts, retry isolation, revoke resume, ownership`, async (t) => {
    const fixture = await testDatabase(kind, { migrateNow: false });
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    await migrateThrough(db, previousTag(kind));
    execFileSync("pnpm", ["db:migrate"], {
      env: { ...process.env, ...fixture.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const [owner, outsider] = await Promise.all([account(db), account(db)]);
    const brand = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brand, time);
    await brands.insertVersion(brand, 1, fields, time);

    const factA = await approveFact(db, owner, brand, "Synthetic 100 CNY");
    const factB = await approveFact(db, owner, brand, "Synthetic SLA 99.9%");
    const factC = await approveFact(db, owner, brand, "Synthetic region CN");

    const incomplete = await saveBriefDraft(db, owner, {
      action: "save-brief-draft",
      brandId: brand,
      operationId: randomUUID(),
      questionCluster: "cluster-gap",
      fields: completeFields([], { applicableBoundary: "", factVersionIds: [], primaryPage: " N/A " }),
    }, clock);
    assert.equal(incomplete.error, undefined);
    assert.ok(incomplete.gaps.some((gap) => gap.code === "boundaryMissing"));
    assert.ok(incomplete.gaps.some((gap) => gap.code === "sourceMissing"));
    assert.ok(incomplete.gaps.some((gap) => gap.code === "primaryPageMissing"));
    const savedIncomplete = await readBriefDetail(db, owner, incomplete.briefId);
    assert.equal(savedIncomplete.version.primaryPage, "");

    const confirmGap = await confirmBrief(db, owner, {
      action: "confirm-brief",
      brandId: brand,
      briefId: incomplete.briefId,
      operationId: randomUUID(),
    }, clock);
    assert.equal(confirmGap.error, "EVIDENCE_REQUIRED");
    assert.ok(confirmGap.gaps.some((gap) => gap.code === "primaryPageMissing"));

    const genGap = await generateBatch(db, owner, {
      action: "generate-batch",
      brandId: brand,
      operationId: randomUUID(),
      briefIds: [incomplete.briefId],
    }, clock);
    assert.equal(genGap.error, "EVIDENCE_REQUIRED");
    const versionsAfterGap = await queryWithParameters(
      db,
      "SELECT id FROM content_version WHERE brand_id = ?",
      [brand],
    );
    assert.equal(versionsAfterGap.length, 0);

    async function confirmedBrief(factId, cluster) {
      const saved = await saveBriefDraft(db, owner, {
        action: "save-brief-draft",
        brandId: brand,
        operationId: randomUUID(),
        questionCluster: cluster,
        fields: completeFields([factId]),
      }, clock);
      assert.equal(saved.error, undefined);
      const confirmed = await confirmBrief(db, owner, {
        action: "confirm-brief",
        brandId: brand,
        briefId: saved.briefId,
        operationId: randomUUID(),
      }, clock);
      assert.equal(confirmed.error, undefined);
      assert.equal(confirmed.status, "confirmed");
      return saved.briefId;
    }

    const brief1 = await confirmedBrief(factA, "cluster-1");
    const brief2 = await confirmedBrief(factB, "cluster-2");
    const brief3 = await confirmedBrief(factC, "cluster-3");

    const batchOp = randomUUID();
    const batch = await generateBatch(db, owner, {
      action: "generate-batch",
      brandId: brand,
      operationId: batchOp,
      briefIds: [brief1, brief2, brief3],
      fixtures: { failBriefIds: [brief3] },
    }, clock);
    assert.equal(batch.error, undefined);
    assert.equal(batch.units.length, 3);
    const succeeded = batch.units.filter((unit) => unit.status === "succeeded");
    const failed = batch.units.filter((unit) => unit.status === "failed");
    assert.equal(succeeded.length, 2);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].briefId, brief3);
    const successSnapshots = succeeded.map((unit) => ({
      unitId: unit.id,
      contentVersionId: unit.contentVersionId,
    }));
    const bodyBefore = {};
    for (const item of successSnapshots) {
      const detail = await readContentVersion(db, owner, item.contentVersionId);
      assert.equal(detail.error, undefined);
      assert.equal(detail.version.status, "draft");
      bodyBefore[item.contentVersionId] = detail.version.bodyMarkdown;
    }

    const replay = await generateBatch(db, owner, {
      action: "generate-batch",
      brandId: brand,
      operationId: batchOp,
      briefIds: [brief1, brief2, brief3],
      fixtures: { failBriefIds: [brief3] },
    }, clock);
    assert.equal(replay.replayed, true);

    const retried = await retryFailed(db, owner, {
      action: "retry-failed",
      brandId: brand,
      batchId: batch.batch.id,
      operationId: randomUUID(),
    }, clock);
    assert.equal(retried.error, undefined);
    for (const prior of successSnapshots) {
      const unit = retried.units.find((item) => item.id === prior.unitId);
      assert.equal(unit.contentVersionId, prior.contentVersionId);
      const detail = await readContentVersion(db, owner, prior.contentVersionId);
      assert.equal(detail.version.bodyMarkdown, bodyBefore[prior.contentVersionId]);
    }
    const failedUnit = retried.units.find((unit) => unit.briefId === brief3);
    assert.equal(failedUnit.status, "succeeded");
    assert.ok(failedUnit.attemptCount >= 2);
    assert.ok(failedUnit.contentVersionId);

    const brief4 = await confirmedBrief(factA, "cluster-4");
    const brief5Fact = await approveFact(db, owner, brand, "Synthetic revoke target");
    const brief5 = await confirmedBrief(brief5Fact, "cluster-5");
    const quotas = new QuotaDao(db);
    await quotas.appendGrant({
      action: "set", brandId: brand, actorId: owner, kind: "generation", expectedVersion: null,
      operationId: randomUUID(), reason: "pilot-approval", countLimit: 2, budgetMinor: 0, currency: "CNY",
      expiresAt: "2026-12-31T12:00:00.000Z",
    }, {
      action: "set", version: 1, countLimit: 2, budgetMinor: 0, currency: "CNY", changedAt: time,
      expiresAt: "2026-12-31T12:00:00.000Z",
    }, "a".repeat(64));
    const pausedBatch = await generateBatch(db, owner, {
      action: "generate-batch",
      brandId: brand,
      operationId: randomUUID(),
      briefIds: [brief4, brief5],
      fixtures: { pauseAfter: 0 },
    }, clock);
    assert.equal(pausedBatch.error, undefined);
    assert.equal(pausedBatch.batch.status, "paused");
    assert.equal(pausedBatch.units.every((unit) => unit.status === "queued"), true);

    const manualPause = await pauseBatch(db, owner, {
      action: "pause-batch",
      brandId: brand,
      batchId: pausedBatch.batch.id,
      operationId: randomUUID(),
    }, clock);
    assert.equal(manualPause.error, "INVALID_INPUT");

    const revoked = await executeFactCommand(db, { ownerId: owner, brandId: brand }, {
      action: "revoke",
      id: brief5Fact,
      revision: 3,
      confirmed: true,
    }, factClock);
    assert.deepEqual(revoked, { id: brief5Fact });

    const resumed = await resumeBatch(db, owner, {
      action: "resume-batch",
      brandId: brand,
      batchId: pausedBatch.batch.id,
      operationId: randomUUID(),
    }, clock);
    assert.equal(resumed.error, undefined);
    const unit4 = resumed.units.find((unit) => unit.briefId === brief4);
    const unit5 = resumed.units.find((unit) => unit.briefId === brief5);
    assert.equal(unit4.status, "succeeded");
    const reservation = await quotas.reservation({ brandId: brand, kind: "generation", reservationId: pausedBatch.batch.reservationId });
    assert.equal(reservation.upperMinor, 0);
    assert.equal(reservation.state, "settled");
    assert.equal(unit5.status, "blocked");
    assert.match(unit5.blockedReason ?? "", /facts_unusable|fact/);
    const brief5Detail = await readBriefDetail(db, owner, brief5);
    assert.equal(brief5Detail.brief.status, "invalidated");
    if (unit4.contentVersionId) {
      const draft = await readContentVersion(db, owner, unit4.contentVersionId);
      assert.equal(draft.version.status, "draft");
    }

    assert.equal((await readBriefDetail(db, outsider, brief1)).error, "NOT_FOUND");
    assert.equal((await readBatch(db, outsider, batch.batch.id)).error, "NOT_FOUND");
    assert.equal(
      (await readContentVersion(db, outsider, successSnapshots[0].contentVersionId)).error,
      "NOT_FOUND",
    );

    const briefNoTitle = await saveBriefDraft(db, owner, {
      action: "save-brief-draft",
      brandId: brand,
      operationId: randomUUID(),
      questionCluster: "cluster-fallback",
      fields: completeFields([factA], { titleCandidates: ["旧标题"], targetGap: "缺口回退标题" }),
    }, clock);
    assert.equal(briefNoTitle.error, undefined);
    const confirmedNoTitle = await confirmBrief(db, owner, {
      action: "confirm-brief",
      brandId: brand,
      briefId: briefNoTitle.briefId,
      operationId: randomUUID(),
    }, clock);
    assert.equal(confirmedNoTitle.error, undefined);

    const mixedBatch = await generateBatch(db, owner, {
      action: "generate-batch",
      brandId: brand,
      operationId: randomUUID(),
      briefIds: [brief1, briefNoTitle.briefId],
      fixtures: { failBriefIds: [briefNoTitle.briefId] },
    }, clock);
    assert.equal(mixedBatch.error, undefined);

    await saveBriefDraft(db, owner, {
      action: "save-brief-draft",
      brandId: brand,
      briefId: brief1,
      operationId: randomUUID(),
      questionCluster: "cluster-1",
      fields: completeFields([factA], { titleCandidates: ["批次单元最新标题"] }),
    }, clock);
    await saveBriefDraft(db, owner, {
      action: "save-brief-draft",
      brandId: brand,
      briefId: briefNoTitle.briefId,
      operationId: randomUUID(),
      questionCluster: "cluster-fallback",
      fields: completeFields([factA], { titleCandidates: ["  "], targetGap: "缺口回退标题" }),
    }, clock);

    const singleUnitTrace = traceQueries(db);
    const singleView = await readBatch(singleUnitTrace.connection, owner, pausedBatch.batch.id);
    assert.equal(singleView.error, undefined);
    const mixedTrace = traceQueries(db);
    const mixedView = await readBatch(mixedTrace.connection, owner, mixedBatch.batch.id);
    assert.equal(mixedView.error, undefined);
    assert.equal(mixedView.briefTitles[brief1], "批次单元最新标题");
    assert.equal(mixedView.briefTitles[briefNoTitle.briefId], "缺口回退标题");
    assert.equal(mixedTrace.queries.length, singleUnitTrace.queries.length);
    assert.equal((await readBatch(db, outsider, mixedBatch.batch.id)).error, "NOT_FOUND");
    assert.equal((await new ContentDao(db).listBriefTitlesByIds(outsider, brand, [brief1])).size, 0);

    if (kind === "postgresql") {
      await db.query("ANALYZE content_brief, content_brief_version");
    }
    const titleSpec = briefTitlesBatchQuery(owner, brand, [brief1, briefNoTitle.briefId]);
    const titlePlan = JSON.stringify(
      kind === "postgresql"
        ? await db.transaction(async (tx) => {
          await tx.query("SET LOCAL enable_seqscan = off");
          return queryWithParameters(tx, `EXPLAIN (COSTS OFF) ${titleSpec.sql}`, titleSpec.values);
        })
        : await queryWithParameters(db, `EXPLAIN QUERY PLAN ${titleSpec.sql}`, titleSpec.values),
    );
    assert.match(titlePlan, /content_brief_pkey|content_brief_version_rev_uidx|sqlite_autoindex/);
  });

  test(`${kind}: a missing primary page requires a new Brief confirmation and blocks formal export of the old draft`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await account(db);
    const brandId = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brandId, time);
    await brands.insertVersion(brandId, 1, fields, time);

    const factId = await approveFact(db, owner, brandId);
    const primaryPage = "待发布：官网巡检指南";
    const create = {
      action: "save-brief-draft",
      brandId,
      operationId: randomUUID(),
      questionCluster: "巡检",
      fields: completeFields([factId], { primaryPage }),
    };
    const { briefId, versionId, planId } = await saveBriefDraft(db, owner, create, clock);
    const confirm = { action: "confirm-brief", brandId, briefId, operationId: randomUUID() };
    assert.equal((await confirmBrief(db, owner, confirm, clock)).status, "confirmed");
    const generate = () => generateBatch(db, owner, {
      action: "generate-batch", brandId, operationId: randomUUID(), briefIds: [briefId],
    }, clock);
    const oldDraft = (await generate()).units[0].contentVersionId;
    const forDraft = { brandId, versionId: oldDraft };
    assert.equal((await updateVariant(db, owner, {
      ...forDraft, action: "update-variant", operationId: randomUUID(),
      labelingProfileVersion: "verified-profile", labelingProfileStatus: "verified",
    }, clock)).error, undefined);
    assert.equal((await submitReview(db, owner, {
      ...forDraft, action: "submit-review", operationId: randomUUID(),
    }, clock)).status, "in_review");
    assert.equal((await approveContent(db, owner, {
      ...forDraft, action: "approve-content", operationId: randomUUID(),
    }, clock)).error, undefined);
    const preflight = (mode, drafts = [oldDraft]) => exportPreflight(db, owner, {
      action: "export-preflight", brandId, operationId: randomUUID(), versionIds: drafts, mode,
    }, clock);
    const queued = await preflight("formal");
    assert.deepEqual(queued.eligibleVersionIds, [oldDraft]);

    // Recreate a legacy pinned Brief while retaining a queued job from before the gate.
    await queryWithParameters(db, "UPDATE content_brief_version SET primary_page = ? WHERE id = ?", [" N/A ", versionId]);

    const reopened = await readBriefDetail(db, owner, briefId);
    assert.equal(reopened.version.primaryPage, " N/A ");
    assert.equal(reopened.fields.primaryPage, "");
    assert.deepEqual(reopened.gaps, [{ code: "primaryPageMissing" }]);
    const { clusterPlan } = await readPlan(db, owner, brandId, planId);
    assert.equal(clusterPlan.gaps[0].primaryPage, "");
    assert.ok(clusterPlan.plannedPages.every((page) => page.url !== "n/a"));
    const missingPage = { error: "EVIDENCE_REQUIRED", gaps: [{ code: "primaryPageMissing" }] };
    assert.deepEqual(await confirmBrief(db, owner, confirm, clock), missingPage);
    assert.deepEqual(await generate(), missingPage);

    const saved = await saveBriefDraft(db, owner, { ...create, briefId, operationId: randomUUID() }, clock);
    assert.deepEqual(saved.gaps, []);
    assert.equal((await confirmBrief(db, owner, { ...confirm, operationId: randomUUID() }, clock)).status, "confirmed");
    const corrected = await readBriefDetail(db, owner, briefId);
    assert.equal(corrected.fields.primaryPage, primaryPage);
    assert.equal(corrected.version.revision, 2);
    const newDraft = (await generate()).units[0].contentVersionId;
    assert.equal((await readContentVersion(db, owner, oldDraft)).version.briefVersionId, versionId);
    assert.equal((await readContentVersion(db, owner, newDraft)).version.briefVersionId, corrected.version.id);

    const expectedBlocker = { versionId: oldDraft, codes: ["PRIMARY_PAGE_MISSING"], sourceBriefId: briefId };
    const stale = await readExportJob(db, owner, brandId, queued.operationId);
    assert.deepEqual(stale.eligibleVersionIds, []);
    assert.deepEqual(stale.items[0].blockers, expectedBlocker.codes);
    assert.equal(stale.items[0].sourceBriefId, briefId);
    const blocked = await exportConfirm(db, owner, {
      action: "export-confirm", brandId, operationId: queued.operationId, chosenVersionIds: [oldDraft],
    }, clock);
    assert.deepEqual(blocked, { error: "PRIMARY_PAGE_MISSING", blockers: [expectedBlocker] });
    assert.deepEqual((await readExportJob(db, owner, brandId, queued.operationId)).packages, []);

    const formal = await preflight("formal", [oldDraft, newDraft]);
    assert.deepEqual(formal.eligibleVersionIds, []);
    assert.deepEqual(formal.items[0].blockers, expectedBlocker.codes);
    assert.equal(formal.items[0].sourceBriefId, briefId);
    assert.ok(!formal.items[1].blockers.includes("PRIMARY_PAGE_MISSING"));
    assert.deepEqual((await preflight("auto")).items[0].blockers, expectedBlocker.codes);
    assert.deepEqual((await preflight("review", [oldDraft, newDraft])).eligibleVersionIds, [oldDraft, newDraft]);

    const single = traceQueries(db);
    assert.equal((await new ContentDao(single.connection).getPinnedBriefPages(owner, brandId, [oldDraft])).length, 1);
    const batch = traceQueries(db);
    const selected = [oldDraft, newDraft, ...Array.from({ length: 18 }, () => randomUUID())];
    assert.equal((await new ContentDao(batch.connection).getPinnedBriefPages(owner, brandId, selected)).length, 2);
    assert.equal(single.queries.length, 1);
    assert.equal(batch.queries.length, 1);
    const { sql, values } = batch.queries[0];
    const explain = kind === "sqlite" ? "EXPLAIN QUERY PLAN" : "EXPLAIN (COSTS OFF)";
    const plan = JSON.stringify(await db.query(`${explain} ${sql}`, values));
    assert.match(plan, kind === "sqlite"
      ? /SEARCH bv USING INDEX sqlite_autoindex_content_brief_version_1/
      : /Index Scan using content_brief_version_(pkey|brand_idx)/);
    assert.deepEqual(await new ContentDao(db).getPinnedBriefPages(owner, randomUUID(), [oldDraft]), []);

    const dao = new ContentDao(db);
    const historical = await dao.getContentVersion(owner, oldDraft);
    const current = await dao.getContentVersion(owner, newDraft);
    const scope = corrected.brief;
    const linked = traceQueries(db);
    const drafts = await listBriefContentVersions(linked.connection, scope, 1);
    assert.deepEqual(drafts, {
      versions: [historical, current].map((draft, index) => ({
        id: draft.id, title: draft.title, createdAt: draft.createdAt,
        briefVersionId: draft.briefVersionId, briefRevision: index + 1,
      })).sort((a, b) => b.id.localeCompare(a.id)),
      hasNext: false,
    });
    assert.equal(linked.queries.length, 1);
    assert.deepEqual((await listBriefContentVersions(db, { ...scope, ownerId: randomUUID() }, 1)).versions, []);
    assert.deepEqual((await listBriefContentVersions(db, { ...scope, brandId: randomUUID() }, 1)).versions, []);

    const otherBrief = await saveBriefDraft(db, owner, { ...create, operationId: randomUUID() }, clock);
    // Existing foreign keys permit a mismatched pinned version. It must never appear as a Brief link.
    await dao.insertContentVersion({ ...current, id: randomUUID(), briefVersionId: otherBrief.versionId });
    const extraIds = Array.from({ length: 19 }, () => randomUUID());
    for (const id of extraIds) await dao.insertContentVersion({ ...current, id });
    const first = traceQueries(db);
    const second = traceQueries(db);
    const page1 = await listBriefContentVersions(first.connection, scope, 1);
    const page2 = await listBriefContentVersions(second.connection, scope, 2);
    assert.equal(first.queries.length, 1);
    assert.equal(second.queries.length, 1);
    assert.equal(page1.hasNext, true);
    assert.equal(page2.hasNext, false);
    assert.equal(page1.versions.length, 20);
    assert.deepEqual([...page1.versions, ...page2.versions].map((row) => row.id),
      [oldDraft, newDraft, ...extraIds].sort().reverse());

    const draftQuery = first.queries[0];
    const draftPlan = kind === "sqlite"
      ? await db.query(`EXPLAIN QUERY PLAN ${draftQuery.sql}`, draftQuery.values)
      : await db.transaction(async (tx) => {
        await tx.query("SET LOCAL enable_seqscan = off");
        return tx.query(`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) ${draftQuery.sql}`, draftQuery.values);
      });
    assert.match(JSON.stringify(draftPlan), /content_version_brief_idx/);
    t.diagnostic(JSON.stringify(draftPlan));
  });
}

test("pure: cluster plan view distinguishes confirmed existing, planned, unverified legacy, update, and gap briefs", () => {
  assert.equal(
    normalizePlanPageUrl("HTTPS://Bing.Example.COM:443/pricing/?utm_source=ai#top"),
    "https://bing.example.com/pricing",
  );
  const existingUrl = "https://bing.example.com/pricing";
  const plannedUrl = "https://bing.example.com/new-guide";
  const legacyUrl = "https://bing.example.com/legacy-unverified";
  const views = buildClusterPlanViews({
    plans: [
      {
        id: "plan-1",
        questionCluster: "选购价格",
        coverageJson: JSON.stringify(coverageFromCluster({
          questionCluster: "选购价格",
          existingPages: [existingUrl, legacyUrl],
          pendingPages: [],
          gapPages: [],
        })),
        updatedAt: time,
      },
    ],
    briefs: [
      {
        id: "brief-update",
        planId: "plan-1",
        status: "confirmed",
        title: "更新价格页",
        primaryPage: `${existingUrl}/`,
        gaps: [],
      },
      {
        id: "brief-gap",
        planId: "plan-1",
        status: "draft",
        title: "缺主页面 Brief",
        primaryPage: "",
        gaps: [{ code: "primaryPageMissing" }],
      },
      {
        id: "brief-planned",
        planId: "plan-1",
        status: "draft",
        title: "待发布计划 Brief",
        primaryPage: plannedUrl,
        gaps: [{ code: "sourceMissing" }, { code: "factsMissing" }],
      },
    ],
    ownedCitations: [
      {
        id: "cit-1",
        observationId: "obs-1",
        rawUrl: existingUrl,
        normalizedUrl: existingUrl,
        ownership: "owned_domain",
      },
    ],
    publications: [],
  });
  assert.equal(views.length, 1);
  const [view] = views;
  assert.equal(view.existingPages.length, 1);
  assert.equal(view.existingPages[0].url, existingUrl);
  assert.equal(view.existingPages[0].evidence[0].kind, "citation_ownership");
  assert.equal(view.existingPages[0].linkedBriefs[0].briefId, "brief-update");
  assert.equal(view.plannedPages.length, 1);
  assert.equal(view.plannedPages[0].url, plannedUrl);
  assert.equal(view.plannedPages[0].kind, "planned");
  assert.equal(view.unverifiedPages.length, 1);
  assert.equal(view.unverifiedPages[0].url, legacyUrl);
  assert.equal(view.unverifiedPages[0].kind, "needs_verification");
  assert.equal(view.pendingUpdates.map((item) => item.briefId).join(","), "brief-update");
  assert.equal(view.gaps.map((item) => item.briefId).join(","), "brief-gap,brief-planned");
});

function traceQueries(db) {
  const queries = [];
  return {
    queries,
    connection: {
      kind: db.kind,
      query(sql, values) {
        queries.push({ sql, values });
        return db.query(sql, values);
      },
      transaction(fn) {
        return db.transaction(fn);
      },
    },
  };
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: task Brief links use the saved task, brand and owner and read latest titles in one query`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const [ownerId, otherOwner] = await Promise.all([account(db), account(db)]);
    const brands = new BrandDao(db);
    const brandId = randomUUID();
    const otherBrand = randomUUID();
    await brands.insertBrand(ownerId, otherBrand, time);
    await queryWithParameters(db, "UPDATE brand SET status = ? WHERE id = ?", ["archived", otherBrand]);
    await brands.insertBrand(ownerId, brandId, time);
    const task = { id: randomUUID(), ownerId, brandId };
    const dao = new ContentDao(db);
    const linked = {
      brandId, ownerId, optimizationTaskId: task.id, planId: null, status: "draft", createdAt: time, updatedAt: time,
    };
    const briefId = randomUUID();
    await dao.insertBrief({ ...linked, id: briefId });
    const version = {
      briefId, brandId, audience: "", targetGap: "Saved gap", applicableBoundary: "", primaryPage: "",
      conversionAction: "", templateKind: "fact_faq", factVersionIdsJson: "[]", competitorSource: null,
      confirmedAt: null, createdAt: time,
    };
    await dao.insertBriefVersion({ ...version, id: randomUUID(), revision: 1, titleCandidatesJson: '["Old title"]' });
    await dao.insertBriefVersion({ ...version, id: randomUUID(), revision: 2, titleCandidatesJson: '["New title"]' });
    await dao.insertBrief({ ...linked, id: randomUUID(), brandId: otherBrand });
    await dao.insertBrief({ ...linked, id: randomUUID(), ownerId: otherOwner });
    await dao.insertBrief({ ...linked, id: randomUUID(), optimizationTaskId: randomUUID() });
    await dao.insertBrief({ ...linked, id: randomUUID(), optimizationTaskId: null });

    const one = traceQueries(db);
    assert.deepEqual(await listBriefsForTask(one.connection, task), [{ id: briefId, title: "New title" }]);
    assert.equal(one.queries.length, 1);

    const fallbackId = randomUUID();
    await dao.insertBrief({ ...linked, id: fallbackId, updatedAt: "2026-11-21T11:00:00.000Z" });
    const several = traceQueries(db);
    assert.deepEqual(await listBriefsForTask(several.connection, task), [
      { id: fallbackId, title: fallbackId },
      { id: briefId, title: "New title" },
    ]);
    assert.equal(several.queries.length, 1);
    assert.deepEqual(await listBriefsForTask(db, { ...task, id: randomUUID() }), []);

    const [{ sql, values }] = one.queries;
    const plan = kind === "postgresql"
      ? await db.transaction(async (tx) => {
        await tx.query("SET LOCAL enable_seqscan = off");
        return tx.query(`EXPLAIN (COSTS OFF) ${sql}`, values);
      })
      : await db.query(`EXPLAIN QUERY PLAN ${sql}`, values);
    const explain = JSON.stringify(plan);
    assert.match(explain, /content_brief_(brand|owner)_idx/);
    assert.match(explain, /content_brief_version_rev_uidx/);
    t.diagnostic(explain);
  });

  test(`${kind}: cluster plan view preserves existing basis, update/gap briefs, idempotent saves, cross-brand isolation, and batch queries`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;

    const [ownerA, ownerB] = await Promise.all([account(db), account(db)]);
    const brandA = randomUUID();
    const brandB = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(ownerA, brandA, time);
    await brands.insertVersion(brandA, 1, fields, time);
    await brands.insertBrand(ownerB, brandB, time);
    await brands.insertVersion(brandB, 1, { ...fields, name: "丁品牌", website: "https://ding.example.com" }, time);

    const factA = await approveFact(db, ownerA, brandA, "Synthetic 100 CNY");
    const factB = await approveFact(db, ownerB, brandB, "Synthetic 200 CNY");
    const existingUrl = "https://bing.example.com/pricing";
    const plannedUrl = "https://bing.example.com/new-guide";
    const legacyUrl = "https://bing.example.com/legacy-page";
    const otherBrandUrl = "https://ding.example.com/secret-page";
    const clusterName = "选购价格簇";
    const legacyCluster = "历史待核对簇";
    const plannedCluster = "待发布计划簇";

    const obsId = randomUUID();
    const citId = randomUUID();
    const fp = "a".repeat(64);
    await queryWithParameters(
      db,
      `INSERT INTO answer_observation (
        id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method,
        question_text, answer_text, fingerprint, captured_at, region, language,
        requested_network_mode, entity_version, citation_set_state, evidence_state,
        created_at, target_region
      ) VALUES (?, ?, ?, NULL, NULL, 'consumer_ui', 'manual', ?, ?, ?, ?, 'CN', 'zh-CN', 'unknown', 1, 'complete', 'complete', ?, 'CN')`,
      [obsId, brandA, ownerA, "价格怎么选", "可参考官方定价页。", fp, time, time],
    );
    await queryWithParameters(
      db,
      `INSERT INTO answer_citation (
        id, observation_id, brand_id, raw_url, normalized_url, citation_origin,
        position_label, ownership, page_status, created_at
      ) VALUES (?, ?, ?, ?, ?, 'consumer_visible', '1', 'owned_domain', 'reachable', ?)`,
      [citId, obsId, brandA, existingUrl, existingUrl, time],
    );

    const updateSaved = await saveBriefDraft(db, ownerA, {
      action: "save-brief-draft",
      brandId: brandA,
      operationId: randomUUID(),
      questionCluster: clusterName,
      fields: completeFields([factA], {
        primaryPage: `${existingUrl}/`,
        titleCandidates: ["更新现有定价页"],
      }),
    }, clock);
    assert.equal(updateSaved.error, undefined);
    const confirmed = await confirmBrief(db, ownerA, {
      action: "confirm-brief",
      brandId: brandA,
      briefId: updateSaved.briefId,
      operationId: randomUUID(),
    }, clock);
    assert.equal(confirmed.error, undefined);

    const gapSaved = await saveBriefDraft(db, ownerA, {
      action: "save-brief-draft",
      brandId: brandA,
      operationId: randomUUID(),
      questionCluster: clusterName,
      fields: completeFields([factA], {
        primaryPage: "",
        titleCandidates: ["缺主页面待补齐"],
      }),
    }, clock);
    assert.equal(gapSaved.error, undefined);

    // Repeat save of the gap brief (without questionCluster, as in brief-page edit) preserves update brief & avoids duplicates.
    const repeatSave = await saveBriefDraft(db, ownerA, {
      action: "save-brief-draft",
      brandId: brandA,
      operationId: randomUUID(),
      briefId: gapSaved.briefId,
      fields: completeFields([factA], {
        primaryPage: "",
        titleCandidates: ["缺主页面待补齐"],
        targetGap: "补充具体承接页",
      }),
    }, clock);
    assert.equal(repeatSave.error, undefined);
    assert.equal(repeatSave.planId, updateSaved.planId);

    // Planned-only cluster + missing-evidence brief gate check.
    const plannedSaved = await saveBriefDraft(db, ownerA, {
      action: "save-brief-draft",
      brandId: brandA,
      operationId: randomUUID(),
      questionCluster: plannedCluster,
      fields: completeFields([], {
        primaryPage: plannedUrl,
        applicableBoundary: "",
        titleCandidates: ["待发布计划页"],
      }),
    }, clock);
    assert.equal(plannedSaved.error, undefined);
    const gateBlocked = await confirmBrief(db, ownerA, {
      action: "confirm-brief",
      brandId: brandA,
      briefId: plannedSaved.briefId,
      operationId: randomUUID(),
    }, clock);
    assert.equal(gateBlocked.error, "EVIDENCE_REQUIRED");

    // Historical content_plan record lacking ownership/publication basis.
    await new ContentDao(db).insertPlan({
      id: randomUUID(),
      brandId: brandA,
      ownerId: ownerA,
      questionCluster: legacyCluster,
      coverageJson: JSON.stringify(coverageFromCluster({
        questionCluster: legacyCluster,
        existingPages: [legacyUrl],
        pendingPages: [],
        gapPages: [],
      })),
      createdAt: time,
      updatedAt: time,
    });

    // Other brand with same question cluster name must never leak into brandA.
    const otherSaved = await saveBriefDraft(db, ownerB, {
      action: "save-brief-draft",
      brandId: brandB,
      operationId: randomUUID(),
      questionCluster: clusterName,
      fields: completeFields([factB], {
        primaryPage: otherBrandUrl,
        titleCandidates: ["丁品牌隐私计划"],
      }),
    }, clock);
    assert.equal(otherSaved.error, undefined);

    const listTwo = traceQueries(db);
    const listed = await listBriefs(listTwo.connection, ownerA, brandA, 50, time);
    assert.equal("error" in listed, false);
    assert.equal(JSON.stringify(listed).includes(otherBrandUrl), false);
    assert.equal(JSON.stringify(listed).includes("丁品牌隐私计划"), false);

    const clusterView = listed.clusterPlans.find((item) => item.questionCluster === clusterName);
    assert.ok(clusterView);
    assert.equal(clusterView.existingPages.length, 1);
    assert.equal(clusterView.existingPages[0].url, existingUrl);
    assert.equal(clusterView.existingPages[0].evidence[0].kind, "citation_ownership");
    assert.equal(clusterView.existingPages[0].evidence[0].observationId, obsId);
    assert.equal(clusterView.pendingUpdates.length, 1);
    assert.equal(clusterView.pendingUpdates[0].briefId, updateSaved.briefId);
    assert.equal(clusterView.pendingUpdates[0].status, "confirmed");
    assert.equal(clusterView.pendingUpdates[0].targetsExisting, true);
    assert.equal(clusterView.gaps.length, 1);
    assert.equal(clusterView.gaps[0].briefId, gapSaved.briefId);
    assert.equal(clusterView.gaps[0].status, "draft");
    assert.ok(clusterView.gaps[0].gaps.some((gap) => gap.code === "primaryPageMissing"));

    const persistedPlan = await readPlan(db, ownerA, brandA, updateSaved.planId);
    assert.equal("error" in persistedPlan, false);
    const parsedCoverage = JSON.parse(persistedPlan.plan.coverageJson);
    assert.deepEqual(parsedCoverage.existing, [existingUrl]);
    assert.deepEqual(parsedCoverage.pendingUpdate, []);

    await grantBrandMember(db, ownerA, { userId: ownerB, brandId: brandA, role: "read_only", expiresAt: null }, time);
    const readOnlyPlan = await readPlan(db, ownerB, brandA, updateSaved.planId);
    const readOnlyList = await listBriefs(db, ownerB, brandA, 50, time);
    assert.equal(readOnlyPlan.plan.id, updateSaved.planId);
    assert.ok(readOnlyList.clusterPlans.some((item) => item.questionCluster === clusterName));
    for (const result of [readOnlyPlan, readOnlyList]) {
      const serialized = JSON.stringify(result);
      assert.equal(serialized.includes(citId), false);
      assert.equal(serialized.includes(obsId), false);
      assert.equal(serialized.includes("citation_ownership"), false);
    }
    assert.equal(parsedCoverage.gaps.length, 1);

    const plannedView = listed.clusterPlans.find((item) => item.questionCluster === plannedCluster);
    assert.ok(plannedView);
    assert.equal(plannedView.existingPages.length, 0);
    assert.equal(plannedView.plannedPages.length, 1);
    assert.equal(plannedView.plannedPages[0].url, plannedUrl);
    assert.equal(plannedView.plannedPages[0].kind, "planned");

    const legacyView = listed.clusterPlans.find((item) => item.questionCluster === legacyCluster);
    assert.ok(legacyView);
    assert.equal(legacyView.existingPages.length, 0);
    assert.equal(legacyView.unverifiedPages.length, 1);
    assert.equal(legacyView.unverifiedPages[0].url, legacyUrl);
    assert.equal(legacyView.unverifiedPages[0].kind, "needs_verification");

    // Batch query count stays constant regardless of brief count (no N+1).
    for (let i = 0; i < 10; i += 1) {
      await saveBriefDraft(db, ownerA, {
        action: "save-brief-draft",
        brandId: brandA,
        operationId: randomUUID(),
        questionCluster: clusterName,
        fields: completeFields([factA], {
          primaryPage: existingUrl,
          titleCandidates: [`批量测试-${i}`],
        }),
      }, clock);
    }
    const listMany = traceQueries(db);
    const listedMany = await listBriefs(listMany.connection, ownerA, brandA, 50, time);
    assert.equal("error" in listedMany, false);
    assert.equal(listMany.queries.length, listTwo.queries.length);

    if (kind === "postgresql") {
      await db.query("ANALYZE content_brief, content_brief_version, content_plan, content_publication, answer_citation, answer_observation");
    }
    const explainSql = (spec) => (
      kind === "postgresql"
        ? db.transaction(async (tx) => {
          await tx.query("SET LOCAL enable_seqscan = off");
          return queryWithParameters(tx, `EXPLAIN (COSTS OFF) ${spec.sql}`, spec.values);
        })
        : queryWithParameters(db, `EXPLAIN QUERY PLAN ${spec.sql}`, spec.values)
    );
    const batchPlan = JSON.stringify(await explainSql(latestBriefVersionsBatchQuery(brandA, [updateSaved.briefId, gapSaved.briefId])));
    const citationsPlan = JSON.stringify(await explainSql(ownedPageCitationsQuery(ownerA, brandA, 200)));
    const pubsPlan = JSON.stringify(await explainSql(clusterPublicationsQuery(ownerA, brandA, 200)));
    assert.match(batchPlan, /content_brief_version_rev_uidx|content_brief_version_brand_idx|sqlite_autoindex/);
    assert.match(citationsPlan, /answer_observation_(owner_idx|brand_idx|brand_capture_idx)|answer_citation_(brand_created_idx|brand_idx|observation_idx)/);
    assert.match(pubsPlan, /content_publication_(brand_idx|owner_idx)/);
  });

  test(`${kind}: read-only members and archived brands expose readOnly flags and block brief/batch writes`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await account(db);
    const member = await account(db);
    const reader = await account(db);
    const brand = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brand, time);
    await brands.insertVersion(brand, 1, fields, time);
    await grantBrandMember(db, owner, { userId: member, brandId: brand, role: "member", expiresAt: null }, time);
    await grantBrandMember(db, owner, { userId: reader, brandId: brand, role: "read_only", expiresAt: null }, time);

    const factId = await approveFact(db, owner, brand);
    const saved = await saveBriefDraft(db, owner, {
      action: "save-brief-draft",
      brandId: brand,
      operationId: randomUUID(),
      questionCluster: "只读门禁",
      fields: completeFields([factId]),
    }, clock);
    assert.equal(saved.error, undefined);
    const confirmed = await confirmBrief(db, owner, {
      action: "confirm-brief",
      brandId: brand,
      briefId: saved.briefId,
      operationId: randomUUID(),
    }, clock);
    assert.equal(confirmed.error, undefined);

    const paused = await generateBatch(db, owner, {
      action: "generate-batch",
      brandId: brand,
      operationId: randomUUID(),
      briefIds: [saved.briefId],
      fixtures: { pauseAfter: 0 },
    }, clock);
    assert.equal(paused.error, undefined);

    for (const actor of [owner, member]) {
      const listView = await listBriefs(db, actor, brand, 20, time);
      assert.equal(listView.readOnly, false);
      assert.equal(listView.readOnlyReason, null);
      const briefView = await readBriefDetail(db, actor, saved.briefId);
      assert.equal(briefView.readOnly, false);
      assert.equal(briefView.readOnlyReason, null);
      const batchView = await readBatch(db, actor, paused.batch.id);
      assert.equal(batchView.readOnly, false);
      assert.equal(batchView.readOnlyReason, null);
    }

    const readerList = await listBriefs(db, reader, brand, 20, time);
    assert.equal(readerList.readOnly, true);
    assert.equal(readerList.readOnlyReason, "grant");
    const readerBrief = await readBriefDetail(db, reader, saved.briefId);
    assert.equal(readerBrief.readOnly, true);
    assert.equal(readerBrief.readOnlyReason, "grant");
    assert.equal(readerBrief.brief.id, saved.briefId);
    const readerBatch = await readBatch(db, reader, paused.batch.id);
    assert.equal(readerBatch.readOnly, true);
    assert.equal(readerBatch.readOnlyReason, "grant");
    assert.equal(readerBatch.batch.id, paused.batch.id);

    assert.equal((await saveBriefDraft(db, reader, {
      action: "save-brief-draft",
      brandId: brand,
      briefId: saved.briefId,
      operationId: randomUUID(),
      fields: completeFields([factId]),
    }, clock)).error, "NOT_FOUND");
    assert.equal((await confirmBrief(db, reader, {
      action: "confirm-brief",
      brandId: brand,
      briefId: saved.briefId,
      operationId: randomUUID(),
    }, clock)).error, "NOT_FOUND");
    assert.equal((await draftContentFromBrief(db, reader, {
      action: "draft-from-facts",
      brandId: brand,
      briefId: saved.briefId,
      operationId: randomUUID(),
    }, { clock })).error, "FORBIDDEN");
    assert.equal((await generateBatch(db, reader, {
      action: "generate-batch",
      brandId: brand,
      operationId: randomUUID(),
      briefIds: [saved.briefId],
    }, clock)).error, "NOT_FOUND");
    assert.equal((await pauseBatch(db, reader, {
      action: "pause-batch",
      brandId: brand,
      batchId: paused.batch.id,
      operationId: randomUUID(),
    }, clock)).error, "NOT_FOUND");
    assert.equal((await resumeBatch(db, reader, {
      action: "resume-batch",
      brandId: brand,
      batchId: paused.batch.id,
      operationId: randomUUID(),
    }, clock)).error, "NOT_FOUND");
    assert.equal((await cancelBatch(db, reader, {
      action: "cancel-batch",
      brandId: brand,
      batchId: paused.batch.id,
      operationId: randomUUID(),
    }, clock)).error, "NOT_FOUND");
    assert.equal((await retryFailed(db, reader, {
      action: "retry-failed",
      brandId: brand,
      batchId: paused.batch.id,
      operationId: randomUUID(),
    }, clock)).error, "NOT_FOUND");
    assert.equal((await exportPreflight(db, reader, {
      action: "export-preflight",
      brandId: brand,
      operationId: randomUUID(),
      versionIds: [randomUUID()],
      mode: "auto",
    }, clock)).error, "NOT_FOUND");

    await queryWithParameters(db, "UPDATE brand SET status = ? WHERE id = ?", ["archived", brand]);
    const archivedList = await listBriefs(db, owner, brand, 20, time);
    assert.equal(archivedList.readOnly, true);
    assert.equal(archivedList.readOnlyReason, "archived");
    const archivedBrief = await readBriefDetail(db, owner, saved.briefId);
    assert.equal(archivedBrief.readOnly, true);
    assert.equal(archivedBrief.readOnlyReason, "archived");
    const archivedBatch = await readBatch(db, owner, paused.batch.id);
    assert.equal(archivedBatch.readOnly, true);
    assert.equal(archivedBatch.readOnlyReason, "archived");
  });
}

test("batch brief selection defaults to one brief, resolves titles, and preserves >5 rejection", () => {
  assert.deepEqual(defaultSelectedBriefIds([]), []);
  assert.deepEqual(defaultSelectedBriefIds(["b1", "b2", "b3"]), ["b1"]);

  assert.equal(
    briefDisplayTitle("b1", { titleCandidatesJson: '["  ", "主标题"]', targetGap: "缺口" }),
    "主标题",
  );
  assert.equal(
    briefDisplayTitle("b1", { titleCandidatesJson: "[]", targetGap: "目标缺口" }),
    "目标缺口",
  );
  assert.equal(
    briefDisplayTitle("b1", { titleCandidatesJson: "not-json", targetGap: "" }),
    "b1",
  );

  assert.deepEqual(parseSelectedBatchBriefIds(["b2", "b2", " b3 "], "b1"), ["b2", "b3"]);
  assert.deepEqual(parseSelectedBatchBriefIds([], "b1\nb2, b1"), ["b1", "b2"]);
  assert.equal(parseSelectedBatchBriefIds(["b1", "b2", "b3", "b4", "b5", "b6"]).length, 6);
});
