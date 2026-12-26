import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { PurgeDao } from "../../src/features/brands/purge-dao.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import {
  approveContent,
  confirmBrief,
  generateBatch,
  readContentVersion,
  readPublication,
  saveBriefDraft,
  submitManualEvidence,
  submitPublication,
  submitReview,
  updateVariant,
  verifyPublication,
} from "../../src/features/content/commands.ts";
import { ContentDao } from "../../src/features/content/dao.ts";
import { readPublicationCitations } from "../../src/features/content/publication-citations.ts";
import { publicationCitationQuery } from "../../src/features/content/publication-citation-scope.ts";
import { ApprovalPolicyDao } from "../../src/features/approval-policy/dao.ts";
import { EvidenceDao } from "../../src/features/evidence/dao.ts";
import { normalizeUrl } from "../../src/features/evidence/normalize-url.ts";
import {
  publicationCitationGroupsQuery, publicationCitationPageQuery,
} from "../../src/features/evidence/publication-citations-dao.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import {
  evaluateManualEvidence,
  evaluatePublicCheck,
  nextEffectiveAt,
} from "../../src/features/content/verify.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { fetchPublicPage } from "../../src/lib/http/public-page-fetch.ts";
import { migrateThrough, testDatabase } from "../maintenance/helpers.mjs";
import { seedFrozenQuestions } from "../evidence/frozen-question-fixture.mjs";

const time = "2026-11-20T12:00:00.000Z";
const later = "2026-11-20T13:00:00.000Z";
const clock = () => time;
const laterClock = () => later;
const factClock = () => new Date(time);
const claimText = "Synthetic 100 CNY";
const brandFields = {
  name: "戊品牌",
  description: "Synthetic brand for publication verify",
  website: "https://wu.example.com",
  aliases: ["戊"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

const usableFact = {
  ...emptyFields,
  category: "price",
  title: "Synthetic plan price",
  claim: claimText,
  sourceType: "url",
  sourceReference: "https://wu.example.com/pricing",
  sourceLocator: "Section 1",
  sourceExcerpt: "Public price excerpt",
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
    [id, "Publication owner", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

async function approveFact(db, ownerId, brandId, fields = usableFact) {
  const id = randomUUID();
  const run = (command) => executeFactCommand(db, { ownerId, brandId }, command, factClock);
  assert.deepEqual(await run({ action: "create", id, previousId: null, fields }), { id });
  assert.deepEqual(await run({ action: "submit", id, revision: 1 }), { id });
  assert.deepEqual(await run({
    action: "approve", id, revision: 2, confirmed: true, conflictId: null, revokeConflict: false,
  }), { id });
  return id;
}

function completeFields(factVersionIds) {
  return {
    audience: "采购负责人",
    targetGap: "价格口径不清晰",
    applicableBoundary: "仅适用于公开报价页",
    primaryPage: "https://wu.example.com/pricing",
    conversionAction: "预约演示",
    templateKind: "fact_faq",
    titleCandidates: ["公开报价怎么看"],
    factVersionIds,
    competitorSource: null,
  };
}

async function approveVersion(db, owner, brandId, factId, title = "公开报价怎么看", factVersionIds = [factId]) {
  const saved = await saveBriefDraft(db, owner, {
    action: "save-brief-draft",
    brandId,
    operationId: randomUUID(),
    questionCluster: `cluster-${randomUUID()}`,
    fields: { ...completeFields(factVersionIds), titleCandidates: [title] },
  }, clock);
  assert.equal(saved.error, undefined);
  assert.equal((await confirmBrief(db, owner, {
    action: "confirm-brief", brandId, briefId: saved.briefId, operationId: randomUUID(),
  }, clock)).error, undefined);
  const batch = await generateBatch(db, owner, {
    action: "generate-batch", brandId, operationId: randomUUID(), briefIds: [saved.briefId],
  }, clock);
  assert.equal(batch.error, undefined);
  const versionId = batch.units[0].contentVersionId;
  assert.ok(versionId);

  await updateVariant(db, owner, {
    action: "update-variant",
    brandId,
    versionId,
    operationId: randomUUID(),
    labelingProfileStatus: "verified",
    labelingProfileVersion: "fixture-v1",
  }, clock);
  assert.equal((await submitReview(db, owner, {
    action: "submit-review", brandId, versionId, operationId: randomUUID(),
  }, clock)).error, undefined);
  const approved = await approveContent(db, owner, {
    action: "approve-content", brandId, versionId, operationId: randomUUID(),
  }, clock);
  assert.equal(approved.error, undefined);
  return { versionId, approvalId: approved.approvalId, contentFingerprint: approved.contentFingerprint };
}

async function setup(t, kind, beforeUpgrade) {
  const fixture = await testDatabase(kind, { migrateNow: false });
  t.after(() => fixture.cleanup());
  const db = fixture.connection;
  await migrateThrough(db, previousTag(kind));
  const migrate = () => execFileSync("pnpm", ["db:migrate"], {
    env: { ...process.env, ...fixture.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [owner, outsider] = await Promise.all([account(db), account(db)]);
  const brands = new BrandDao(db);
  const brandId = randomUUID();
  await brands.insertBrand(owner, brandId, time);
  await brands.insertVersion(brandId, 1, brandFields, time);
  const factId = await approveFact(db, owner, brandId);
  if (beforeUpgrade) {
    await beforeUpgrade({ db, owner, outsider, brandId, factId, claimText });
    migrate();
    const version = await approveVersion(db, owner, brandId, factId);
    return { db, owner, outsider, brandId, factId, claimText, ...version };
  }
  migrate();
  return { db, owner, outsider, brandId, factId, claimText, ...await approveVersion(db, owner, brandId, factId) };
}

const pageUrl = "https://wu.example.com/guide?sku=1";
const trackedPageUrl = `${pageUrl}&utm_source=x#intro`;
const publicPage = { accessClass: "public", httpStatus: 200, title: "Pricing", bodyText: claimText };

function publicationInput(ctx, input = {}) {
  return {
    action: "submit-publication", brandId: ctx.brandId, versionId: ctx.versionId, operationId: randomUUID(),
    targetAccount: "site", pageUrl, publisherId: ctx.owner,
    claimedPublishedAt: time, channelDeclaration: "primary_page", ...input,
  };
}

test("pure AC helpers: draft / public / manual", () => {
  const draft = evaluatePublicCheck({
    fixture: { accessClass: "draft_box", httpStatus: 200, title: "draft", bodyText: claimText },
    claims: [claimText],
    alreadyHasEffectiveAt: false,
  });
  assert.equal(draft.status, "draft_only");
  assert.equal(draft.setsEffectiveAt, false);

  const ok = evaluatePublicCheck({
    fixture: { accessClass: "public", httpStatus: 200, title: "live", bodyText: `Price is ${claimText}` },
    claims: [claimText],
    alreadyHasEffectiveAt: false,
  });
  assert.equal(ok.status, "verified_public");
  assert.equal(ok.setsEffectiveAt, true);

  const manual = evaluateManualEvidence({
    evidence: {
      screenshotRef: "s3://evidence/1.png",
      pageMarker: "page-1",
      observedAt: time,
      bodyExcerpt: `Shown: ${claimText}`,
    },
    claims: [claimText],
    alreadyHasEffectiveAt: false,
  });
  assert.equal(manual.status, "verified_manual");
  assert.equal(manual.evidenceGrade, "manual");
  assert.equal(nextEffectiveAt(time, true, later), time);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: publication citations count each saved native answer in its own window and channel`, async (t) => {
    const ctx = await setup(t, kind);
    const { db, owner, outsider, brandId } = ctx;
    const query = (sql, values) => queryWithParameters(db, sql, values);
    const evidence = new EvidenceDao(db);
    const readAt = "2026-11-20T14:00:00.000Z";
    const before = "2026-11-20T11:59:59.999Z";
    const between = "2026-11-20T12:30:00.000Z";
    const original = await submitPublication(db, owner, publicationInput(ctx, {
      pageUrl: trackedPageUrl, claimedPublishedAt: before, fixturePage: publicPage,
    }), clock);
    assert.equal(original.status, "verified_public");
    const replacement = await submitPublication(db, owner, publicationInput(ctx, {
      predecessorId: original.publicationId,
    }), laterClock);
    const load = (id, filters = {}, actor = owner) => readPublicationCitations(db, actor, id, filters, readAt);
    assert.equal((await load(replacement.publicationId)).state, "unverified");
    const empty = await load(original.publicationId);
    assert.deepEqual(empty.groups, []);
    assert.deepEqual(empty.matches, []);

    const fixture = await seedFrozenQuestions(query, { brandId, ownerId: owner, entityVersion: 1 });
    const [first, second] = fixture.first;
    const setTime = (id, at) => query("UPDATE answer_observation SET captured_at = ? WHERE id = ?", [at, id]);
    const native = "provider_native";
    const cite = (observationId, rawUrl = pageUrl, citationOrigin = native) => evidence.insertCitations([{
      id: randomUUID(), observationId, brandId, rawUrl, normalizedUrl: normalizeUrl(rawUrl), citationOrigin,
      positionLabel: null, ownership: "unknown", pageStatus: "unknown", createdAt: time,
    }]);
    for (const [id, at] of [[first, time], [second, between], [fixture.other, before], [fixture.unverified, later]]) {
      await setTime(id, at);
      await cite(id);
    }
    await cite(first, trackedPageUrl);
    await query("UPDATE answer_observation SET citation_set_state = 'partial' WHERE id = ?", [second]);
    await setTime(fixture.second, between);
    await query(`UPDATE monitoring_slot SET channel_version = 2
      WHERE id = (SELECT slot_id FROM answer_observation WHERE id = ?)`, [fixture.second]);
    await cite(fixture.second, "https://wu.example.com/another?sku=1");
    await cite(fixture.second, "https://wu.example.com/guide?sku=2");
    await cite(fixture.second, pageUrl, "search_candidate");
    await cite(fixture.second, pageUrl, "analyst_found");
    const sample = async (citationSetState, extras = {}) => {
      const id = randomUUID();
      await evidence.insertObservation({
        id, ownerId: owner, brandId, slotId: null, attemptId: null, sourceMode: "consumer_ui",
        captureMethod: "manual", questionText: "Synthetic citation question", answerText: "Synthetic answer",
        fingerprint: id.padEnd(64, "0"), capturedAt: between, region: "CN", language: "zh-CN",
        requestedNetworkMode: "off", entityVersion: 1, citationSetState, evidenceState: "complete",
        locatorRef: "isolated:test", collectorId: owner, missingReason: null, createdAt: time,
        targetRegion: "CN", observedRegion: "CN", newSession: "true", productMode: "true",
        networkTrigger: "unknown", consumerSearchEvidence: null, ...extras,
      });
      return id;
    };
    for (const state of ["unsupported", "missing", "partial"]) await sample(state);
    await cite(await sample("complete", { sourceMode: "model_api", captureMethod: "isolated" }));
    await cite(await sample("complete", { evidenceState: "draft_evidence" }), pageUrl, "consumer_visible");
    await cite(await sample("complete", { answerText: "[FUNCTIONAL-MOCK] Synthetic answer" }), pageUrl, "consumer_visible");

    const officialKey = `model_api:${fixture.channel}`;
    const otherVersionKey = officialKey.replace(/@1$/, "@2");
    const selected = await load(original.publicationId, { group: officialKey, asOf: between });
    assert.deepEqual({ from: selected.from, to: selected.to, grade: selected.grade, endExclusive: selected.endExclusive },
      { from: time, to: between, grade: "public", endExclusive: false });
    assert.deepEqual(selected.matches.map(({ observationId, citationSetState }) => [observationId, citationSetState]),
      [[second, "partial"], [first, "complete"]]);
    const counts = ({ selected }) => selected && [selected.matches, selected.complete, selected.limited];
    assert.deepEqual(counts(selected), [2, 1, 1]);
    assert.deepEqual(counts(await load(original.publicationId, { group: otherVersionKey })), [0, 1, 0]);
    assert.deepEqual(counts(await load(original.publicationId, { group: "consumer_ui:unknown" })), [0, 0, 3]);
    const pendingWindow = await load(original.publicationId, { group: officialKey });
    assert.equal(pendingWindow.matches[0].observationId, fixture.unverified);
    const manual = await submitManualEvidence(db, owner, {
      action: "submit-manual-evidence", brandId, publicationId: replacement.publicationId, operationId: randomUUID(),
      screenshotRef: "isolated-evidence", pageMarker: pageUrl, observedAt: before, bodyExcerpt: claimText,
    }, laterClock);
    assert.equal(manual.status, "verified_manual");
    const closed = await load(original.publicationId, { group: officialKey });
    assert.equal(closed.to, later);
    assert.equal(closed.endExclusive, true);
    assert.deepEqual(closed.matches.map(({ observationId }) => observationId), [second, first]);
    const next = await load(replacement.publicationId, { group: officialKey, asOf: later });
    assert.equal(next.grade, "manual");
    assert.deepEqual(next.matches.map(({ observationId }) => observationId), [fixture.unverified]);

    const member = await account(db);
    const reader = await account(db);
    await grantBrandMember(db, owner, { brandId, userId: member, role: "member" }, time);
    await grantBrandMember(db, owner, { brandId, userId: reader, role: "read_only" }, time);
    assert.equal((await load(original.publicationId, { group: officialKey }, member)).matches.length, 2);
    const summary = await load(original.publicationId, { group: officialKey }, reader);
    assert.deepEqual(counts(summary), [2, 1, 1]);
    assert.deepEqual(summary.matches, []);
    assert.equal(summary.pageUrl, null);
    assert.equal(JSON.stringify(summary).includes(first), false);
    assert.deepEqual(await load(original.publicationId, {}, outsider), { state: "notFound" });
    const approvals = new ApprovalPolicyDao(db);
    await approvals.upsertPolicy({ id: randomUUID(), brandId, dualControl: 1, updatedAt: time, updatedBy: owner });
    await approvals.replaceDuties(brandId, [{ id: randomUUID(), userId: outsider, factApprover: 0, contentApprover: 1 }], time);
    assert.equal((await readPublication(db, outsider, original.publicationId)).publication.id, original.publicationId);
    assert.deepEqual(await load(original.publicationId, {}, outsider), { state: "notFound" });
    assert.equal(publicationCitationQuery({ group: "model_api:api:channel@2" }).success, true);
    assert.equal(publicationCitationQuery({ group: ["model_api:unknown", "consumer_ui:unknown"] }).success, false);

    for (let index = 0; index < 26; index += 1) await cite(await sample("complete"), pageUrl, "consumer_visible");
    const traced = [];
    const tracedDb = { kind, query(sql, values) { traced.push(sql); return db.query(sql, values); } };
    const getPage = (page) => readPublicationCitations(tracedDb, owner, original.publicationId, { group: "consumer_ui:unknown", page }, readAt);
    const pageOne = await getPage(1);
    const queryCount = traced.length;
    assert.equal(traced.filter((sql) => sql.includes("FROM answer_observation o")).length, 2);
    assert.equal(traced.filter((sql) => sql.includes("OFFSET") && sql.includes("FROM answer_observation o")).length, 1);
    traced.length = 0;
    const pageTwo = await getPage(2);
    assert.equal(traced.length, queryCount);
    assert.deepEqual(counts(pageOne), [26, 26, 3]);
    assert.deepEqual(counts(pageTwo), counts(pageOne));
    assert.equal(pageOne.matches.length, 25);
    assert.equal(pageTwo.matches.length, 1);
    assert.equal(new Set([...pageOne.matches, ...pageTwo.matches].map(({ observationId }) => observationId)).size, 26);

    const window = { brandId, ownerId: owner, from: time, to: later, endExclusive: true, normalizedUrl: pageUrl };
    const plans = async (connection) => {
      for (const spec of [publicationCitationGroupsQuery(window), publicationCitationPageQuery(window, pageOne.selected, 25, 0)]) {
        const plan = await queryWithParameters(connection, `${kind === "sqlite" ? "EXPLAIN QUERY PLAN" : "EXPLAIN (ANALYZE, COSTS OFF)"} ${spec.sql}`, spec.values);
        const text = JSON.stringify(plan);
        assert.match(text, /answer_observation_brand_capture_idx/);
        assert.match(text, /answer_citation_(brand_idx|observation_idx)/);
        assert.match(text, /(?:Index Cond:|SEARCH c)[^"]*observation_id\s*=/);
        t.diagnostic(`${kind} query plan ${text}`);
      }
    };
    if (kind === "postgresql") {
      await db.transaction(async (tx) => {
        await tx.query("SET LOCAL enable_seqscan = off");
        await plans(tx);
      });
    } else await plans(db);
    t.diagnostic(`${kind}: ${queryCount} SQL statements per authorized page, 2 evidence queries`);
  });

  test(`${kind}: history projects each stored check against the pinned approved claims`, async (t) => {
    const ctx = await setup(t, kind);
    const { db, owner, brandId, factId } = ctx;
    const claimB = "Support runs Monday through Friday";
    const secondFactId = await approveFact(db, owner, brandId, {
      ...usableFact, category: "boundary", title: "Synthetic support hours", claim: claimB,
    });
    const { versionId } = await approveVersion(db, owner, brandId, factId, "Two approved claims", [factId, secondFactId]);
    const publication = await submitPublication(db, owner, publicationInput(ctx, { versionId }), clock);
    assert.equal(publication.status, "submitted");

    const privateExcerpt = "Only present in the observed page body";
    let calls = 0;
    let body = `<p>${claimText}</p><p>${privateExcerpt}</p>`;
    let httpStatus = 200;
    const server = createServer((request, response) => {
      assert.equal(request.url, "/");
      calls++;
      response.writeHead(httpStatus, { "Content-Type": "text/html" }).end(body);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const previousFetch = process.env.GEO_PUBLIC_PAGE_FETCH;
    process.env.GEO_PUBLIC_PAGE_FETCH = "true";
    t.after(() => {
      if (previousFetch === undefined) delete process.env.GEO_PUBLIC_PAGE_FETCH;
      else process.env.GEO_PUBLIC_PAGE_FETCH = previousFetch;
    });
    const verify = (checkClock) => verifyPublication(db, owner, {
      action: "verify-publication", brandId, publicationId: publication.publicationId, operationId: randomUUID(),
    }, checkClock, () => fetchPublicPage(`http://127.0.0.1:${server.address().port}/`, { allowLoopback: true }));
    const partial = await verify(clock);
    assert.equal(partial.status, "mismatch");
    body += `<p>${claimB}</p>`;
    const passed = await verify(laterClock);
    assert.equal(passed.status, "verified_public");
    httpStatus = 401;
    const restricted = await verify(() => "2026-11-20T14:00:00.000Z");
    assert.equal(restricted.status, "access_limited");

    const dao = new ContentDao(db);
    const storedCheck = async (evidence, resultStatus) => {
      const id = randomUUID();
      await dao.insertPublicationCheck({
        id, publicationId: publication.publicationId, brandId, ownerId: owner, actorId: owner,
        method: "public_fetch", resultStatus, evidenceJson: JSON.stringify(evidence),
        checkedAt: later, notes: null,
      });
      return id;
    };
    const legacy = await storedCheck({ reason: "public_match" }, "verified_public");
    const empty = await storedCheck({ reason: "claim_mismatch", matches: [] }, "mismatch");
    const unrelated = await storedCheck({
      reason: "public_match",
      matches: [{ claim: claimText, matched: true }, { claim: privateExcerpt, matched: true }],
    }, "verified_public");
    const detail = () => readPublication(db, owner, publication.publicationId);
    const first = await detail();
    const checks = new Map(first.checks.map((item) => [item.id, item]));
    assert.deepEqual(checks.get(partial.checkId).comparison, {
      kind: "compared", matches: [{ claim: claimText, matched: true }, { claim: claimB, matched: false }],
    });
    assert.equal(checks.get(partial.checkId).reason, "claim_mismatch");
    assert.deepEqual(checks.get(passed.checkId).comparison, {
      kind: "compared", matches: [{ claim: claimText, matched: true }, { claim: claimB, matched: true }],
    });
    assert.deepEqual(checks.get(restricted.checkId).comparison, { kind: "not_run" });
    assert.equal(checks.get(restricted.checkId).reason, "login_wall");
    assert.deepEqual(checks.get(legacy).comparison, { kind: "legacy_missing" });
    assert.equal(checks.get(legacy).reason, null);
    assert.deepEqual(checks.get(empty).comparison, { kind: "no_claims" });
    assert.deepEqual(checks.get(unrelated).comparison, { kind: "unavailable" });
    assert.equal(JSON.stringify(first).includes(privateExcerpt), false);
    assert.deepEqual(await detail(), first);
    assert.equal(calls, 3);

    const edit = await updateVariant(db, owner, {
      action: "update-variant", brandId, versionId, operationId: randomUUID(), title: "Later title",
    }, laterClock);
    assert.equal(edit.invalidated, true);
    assert.deepEqual((await detail()).checks, first.checks);
  });

  test(`${kind}: an independent publication leaves the verified page in place`, async (t) => {
    const ctx = await setup(t, kind);
    const first = await submitPublication(ctx.db, ctx.owner, publicationInput(ctx, { pageUrl: trackedPageUrl, fixturePage: publicPage }), clock);
    assert.equal(first.status, "verified_public");
    for (const target of [
      { pageUrl: "https://wu.example.com/guide?sku=2" },
      { pageUrl: "https://wu.example.com/other?sku=1" },
      { targetAccount: "another-account" },
    ]) {
      const independent = await submitPublication(ctx.db, ctx.owner, publicationInput(ctx, target), laterClock);
      assert.equal(independent.status, "submitted");
      assert.equal((await readPublication(ctx.db, ctx.owner, independent.publicationId)).publication.predecessorId, null);
      const unrelated = publicationInput(ctx, { predecessorId: first.publicationId, ...target });
      assert.deepEqual(await submitPublication(ctx.db, ctx.owner, unrelated, laterClock), {
        error: "PUBLICATION_PREDECESSOR_CONFLICT",
      });
    }
    const original = (await readPublication(ctx.db, ctx.owner, first.publicationId)).publication;
    assert.equal(original.supersededBy, null);
    assert.equal(original.effectiveAt, time);
  });

  test(`${kind}: a normalized predecessor is replaced only by a first successful verified update`, async (t) => {
    const ctx = await setup(t, kind);
    const { db, owner, brandId, factId } = ctx;
    const newer = await approveVersion(db, owner, brandId, factId, "更新版公开报价");
    const first = await submitPublication(db, owner, publicationInput(ctx, { pageUrl: trackedPageUrl, fixturePage: publicPage }), clock);
    const detail = (id) => readPublication(db, owner, id);
    const current = (id) => detail(id).then((item) => item.publication);
    const initialChecks = (await detail(first.publicationId)).checks;
    const recordUpdate = (options = {}) => publicationInput(ctx, {
      versionId: newer.versionId, predecessorId: first.publicationId, ...options,
    });
    const verify = (publicationId, fixturePage = publicPage, checkClock = laterClock) => verifyPublication(db, owner, {
      action: "verify-publication", publicationId, brandId, operationId: randomUUID(), fixturePage,
    }, checkClock);

    assert.deepEqual(await submitPublication(db, ctx.outsider, recordUpdate(), laterClock), { error: "NOT_FOUND" });
    assert.deepEqual((await readContentVersion(db, owner, newer.versionId)).publicationPredecessors, [{
      id: first.publicationId, targetAccount: "site", pageUrl: trackedPageUrl, effectiveAt: time,
    }]);

    const input = recordUpdate();
    const update = await submitPublication(db, owner, input, clock);
    assert.equal(update.status, "submitted");
    assert.equal((await current(update.publicationId)).predecessorId, first.publicationId);
    assert.deepEqual(await submitPublication(db, owner, recordUpdate({
      predecessorId: update.publicationId,
    }), laterClock), { error: "PUBLICATION_PREDECESSOR_CONFLICT" });
    assert.equal((await current(first.publicationId)).supersededBy, null);
    const contenderInput = recordUpdate();
    const contender = await submitPublication(db, owner, contenderInput, clock);
    assert.equal(contender.status, "submitted");
    for (const [fixture, status] of [
      [{ ...publicPage, accessClass: "draft_box" }, "draft_only"],
      [{ ...publicPage, accessClass: "login_wall" }, "access_limited"],
      [{ ...publicPage, bodyText: "No matching claim" }, "mismatch"],
    ]) {
      const checked = await verify(update.publicationId, fixture, clock);
      assert.equal(checked.status, status);
      assert.equal(checked.effectiveAt, null);
      const original = await current(first.publicationId);
      assert.equal(original.supersededBy, null);
      assert.equal(original.effectiveAt, time);
    }

    const mark = t.mock.method(ContentDao.prototype, "markPublicationSuperseded", async () => {
      throw new Error("injected replacement write failure");
    });
    await assert.rejects(verify(update.publicationId), /injected replacement write failure/);
    mark.mock.restore();
    const rolledBack = await detail(update.publicationId);
    assert.equal(rolledBack.publication.effectiveAt, null);
    assert.equal(rolledBack.publication.status, "mismatch");
    assert.equal(rolledBack.checks.length, 3);
    assert.equal((await current(first.publicationId)).supersededBy, null);

    const contenders = [update.publicationId, contender.publicationId];
    const outcomes = await Promise.all(contenders.map((id) => verify(id)));
    const won = outcomes.findIndex((item) => item.status === "verified_public");
    assert.notEqual(won, -1);
    assert.deepEqual(outcomes[1 - won], { error: "PUBLICATION_PREDECESSOR_CONFLICT" });
    const winnerId = contenders[won];
    const loserId = contenders[1 - won];
    assert.equal((await current(loserId)).effectiveAt, null);
    const original = await current(first.publicationId);
    const winner = await current(winnerId);
    const eligible = (await readContentVersion(db, owner, newer.versionId)).publicationPredecessors;
    assert.deepEqual(eligible.map(({ id }) => id), [winnerId]);
    assert.deepEqual([original.supersededBy, original.effectiveAt, original.evidenceGrade, original.approvalId],
      [winnerId, time, "public", ctx.approvalId]);
    assert.deepEqual([winner.predecessorId, winner.effectiveAt, winner.evidenceGrade, winner.approvalId, winner.contentVersionId],
      [first.publicationId, later, "public", newer.approvalId, newer.versionId]);
    assert.equal(original.pageUrl, trackedPageUrl);
    assert.equal(winner.pageUrl, pageUrl);
    assert.equal(initialChecks.length, 1);
    assert.deepEqual((await detail(first.publicationId)).checks, initialChecks);
    const loserChecks = (await detail(loserId)).checks;
    assert.equal(loserChecks.length, loserId === update.publicationId ? 3 : 0);
    const repeatTime = "2026-11-20T14:00:00.000Z";
    assert.equal((await verify(winnerId, publicPage, () => repeatTime)).effectiveAt, later);
    assert.deepEqual(await verify(loserId, publicPage, () => repeatTime), { error: "PUBLICATION_PREDECESSOR_CONFLICT" });
    assert.deepEqual((await detail(loserId)).checks, loserChecks);
    assert.deepEqual(await current(first.publicationId), original);
    assert.deepEqual((await detail(first.publicationId)).checks, initialChecks);
    const winnerInput = [input, contenderInput][won];
    const replay = await submitPublication(db, owner, winnerInput, () => repeatTime);
    assert.deepEqual([replay.publicationId, replay.effectiveAt, replay.replayed], [winnerId, later, true]);
    assert.deepEqual(await submitPublication(db, owner, { ...input, predecessorId: winnerId }, laterClock), {
      error: "OPERATION_CONFLICT",
    });
    assert.deepEqual(await submitPublication(db, owner, recordUpdate(), laterClock), {
      error: "PUBLICATION_PREDECESSOR_CONFLICT",
    });
    const brands = new BrandDao(db);
    await brands.updateBrand(owner, await brands.owned(owner, brandId), "archived", 1);
    const anotherBrand = randomUUID();
    await brands.insertBrand(owner, anotherBrand, time);
    await brands.insertVersion(anotherBrand, 1, brandFields, time);
    const otherVersion = await approveVersion(db, owner, anotherBrand, await approveFact(db, owner, anotherBrand));
    assert.deepEqual(await submitPublication(db, owner, recordUpdate({
      brandId: anotherBrand, versionId: otherVersion.versionId, predecessorId: winnerId, pageUrl: trackedPageUrl,
    }), laterClock), { error: "PUBLICATION_PREDECESSOR_CONFLICT" });
    console.log(`${kind} #279 public fixture`, JSON.stringify({
      previous: original.id.slice(0, 8), previousApproval: original.approvalId.slice(0, 8),
      successor: winner.id.slice(0, 8), successorApproval: winner.approvalId.slice(0, 8),
      before: { successor: null, effectiveAt: time }, after: { previousEffectiveAt: time, successorEffectiveAt: later },
      grades: [original.evidenceGrade, winner.evidenceGrade],
    }));
  });

  test(`${kind}: migration keeps historical links and new manual replacements keep their evidence grade`, async (t) => {
    const historicalId = randomUUID();
    const previousId = randomUUID();
    const seededApprovalId = randomUUID();
    const ctx = await setup(t, kind, async ({ db, owner, brandId, factId }) => {
      const [briefId, briefVersionId, batchId, unitId, seededVersionId] = Array.from({ length: 5 }, () => randomUUID());
      const factsJson = JSON.stringify([factId]);
      await queryWithParameters(db,
        `INSERT INTO content_brief (id, brand_id, owner_id, status, created_at, updated_at) VALUES (?, ?, ?, 'confirmed', ?, ?)`,
        [briefId, brandId, owner, time, time]);
      await queryWithParameters(db,
        `INSERT INTO content_brief_version (id, brief_id, brand_id, revision, audience, target_gap,
          applicable_boundary, primary_page, conversion_action, template_kind, title_candidates_json,
          fact_version_ids_json, created_at) VALUES (?, ?, ?, 1, 'a', 'g', 'b', ?, 'c', 'fact_faq', '["t"]', ?, ?)`,
        [briefVersionId, briefId, brandId, pageUrl, factsJson, time]);
      await queryWithParameters(db,
        `INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at)
         VALUES (?, ?, ?, 'completed', ?, '{}', ?, ?)`,
        [batchId, brandId, owner, randomUUID(), time, time]);
      await queryWithParameters(db,
        `INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'succeeded', 1, ?, ?)`,
        [unitId, batchId, briefId, brandId, time, time]);
      await queryWithParameters(db,
        `INSERT INTO content_version (id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id,
          template_kind, title, body_markdown, claims_json, status, fingerprint, created_at, updated_at,
          target_channel, labeling_profile_version, labeling_profile_status, image_asset_ids_json, fact_version_ids_json)
         VALUES (?, ?, ?, ?, ?, ?, 'fact_faq', '历史版本', '正文', ?, 'approved', 'fp', ?, ?, 'primary_page', 'verified', 'verified', '[]', ?)`,
        [seededVersionId, brandId, owner, briefId, briefVersionId, unitId, JSON.stringify([claimText]), time, time, factsJson]);
      await queryWithParameters(db,
        `INSERT INTO content_approval (id, brand_id, owner_id, content_version_id, content_fingerprint,
          fact_version_ids_json, decision, actor_id, created_at) VALUES (?, ?, ?, ?, 'fp', ?, 'approved', ?, ?)`,
        [seededApprovalId, brandId, owner, seededVersionId, factsJson, owner, time]);
      for (const [id, supersededBy] of [[previousId, null], [historicalId, previousId]]) {
        await queryWithParameters(db,
          `INSERT INTO content_publication (id, brand_id, owner_id, content_version_id, approval_id,
            content_fingerprint, target_account, page_url, publisher_id, claimed_published_at, channel_declaration,
            status, effective_at, evidence_grade, superseded_by, operation_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified_public', ?, 'public', ?, ?, ?, ?)`,
          [id, brandId, owner, seededVersionId, seededApprovalId, "fp", "site", pageUrl, owner,
            time, "primary_page", time, supersededBy, randomUUID(), time, time]);
      }
    });
    const { db, owner, brandId } = ctx;
    const history = (await readPublication(db, owner, historicalId)).publication;
    assert.deepEqual([history.supersededBy, history.predecessorId, history.effectiveAt, history.evidenceGrade],
      [previousId, null, time, "public"]);
    const update = await submitPublication(db, owner, publicationInput(ctx, {
      predecessorId: previousId, fixturePage: { ...publicPage, accessClass: "login_wall" },
    }), clock);
    assert.deepEqual([update.status, update.effectiveAt], ["access_limited", null]);
    assert.equal((await readPublication(db, owner, previousId)).publication.supersededBy, null);
    const verifyManually = (bodyExcerpt, checkClock, screenshotRef = "fixture-screen") => submitManualEvidence(db, owner, {
      action: "submit-manual-evidence", brandId, publicationId: update.publicationId, operationId: randomUUID(),
      screenshotRef, pageMarker: pageUrl, observedAt: time, bodyExcerpt,
    }, checkClock);
    assert.deepEqual(await verifyManually(claimText, clock, ""), { error: "EVIDENCE_REQUIRED" });
    assert.equal((await verifyManually("No matching claim", clock)).status, "mismatch");
    assert.equal((await readPublication(db, owner, previousId)).publication.supersededBy, null);
    const manual = await verifyManually(claimText, laterClock);
    assert.deepEqual([manual.status, manual.effectiveAt, manual.evidenceGrade], ["verified_manual", later, "manual"]);
    assert.equal((await verifyManually(claimText, () => "2026-11-20T14:00:00.000Z")).effectiveAt, later);
    const previous = (await readPublication(db, owner, previousId)).publication;
    const successor = await readPublication(db, owner, update.publicationId);
    assert.deepEqual([previous.supersededBy, previous.effectiveAt, previous.evidenceGrade], [update.publicationId, time, "public"]);
    assert.deepEqual([successor.publication.predecessorId, successor.publication.approvalId, successor.publication.evidenceGrade],
      [previousId, ctx.approvalId, "manual"]);
    assert.equal(successor.checks.at(-1).method, "manual_evidence");
    assert.deepEqual((await readPublication(db, owner, historicalId)).publication, history);
    console.log(`${kind} #171 manual fixture`, JSON.stringify({
      previous: previousId.slice(0, 8), previousApproval: previous.approvalId.slice(0, 8),
      successor: update.publicationId.slice(0, 8), successorApproval: successor.publication.approvalId.slice(0, 8),
      before: { successor: null, status: update.status, effectiveAt: update.effectiveAt },
      after: { previousEffectiveAt: time, successorEffectiveAt: later, grade: successor.publication.evidenceGrade },
    }));
  });

  test(`${kind}: AC-M0-11-1 draft_only has no effective_at`, async (t) => {
    const ctx = await setup(t, kind);
    const result = await submitPublication(ctx.db, ctx.owner, {
      action: "submit-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      versionId: ctx.versionId,
      targetAccount: "official-account",
      pageUrl: "https://mp.example.com/draft/1",
      publisherId: ctx.owner,
      claimedPublishedAt: "2026-11-19T08:00:00.000Z",
      channelDeclaration: "wechat-draft",
      fixturePage: {
        accessClass: "draft_box",
        httpStatus: 200,
        title: "Draft",
        bodyText: claimText,
      },
    }, clock);
    assert.equal(result.error, undefined);
    assert.equal(result.status, "draft_only");
    assert.equal(result.effectiveAt, null);
    assert.equal(result.claimedPublishedAt, "2026-11-19T08:00:00.000Z");
  });

  test(`${kind}: AC-M0-11-2 public match sets effective_at once`, async (t) => {
    const ctx = await setup(t, kind);
    const first = await submitPublication(ctx.db, ctx.owner, {
      action: "submit-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      versionId: ctx.versionId,
      targetAccount: "site",
      pageUrl: "https://wu.example.com/pricing",
      publisherId: ctx.owner,
      claimedPublishedAt: "2026-11-19T09:00:00.000Z",
      channelDeclaration: "primary_page",
      fixturePage: {
        accessClass: "public",
        httpStatus: 200,
        title: "Pricing",
        bodyText: `Official price ${claimText}`,
      },
    }, clock);
    assert.equal(first.error, undefined);
    assert.equal(first.status, "verified_public");
    assert.equal(first.effectiveAt, time);
    assert.equal(first.evidenceGrade, "public");

    const recheck = await verifyPublication(ctx.db, ctx.owner, {
      action: "verify-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: first.publicationId,
      fixturePage: {
        accessClass: "public",
        httpStatus: 200,
        title: "Pricing",
        bodyText: `Official price ${claimText}`,
      },
    }, laterClock);
    assert.equal(recheck.error, undefined);
    assert.equal(recheck.status, "verified_public");
    assert.equal(recheck.effectiveAt, time, "recheck must not rewrite first effective_at");

    const outsider = await readPublication(ctx.db, ctx.outsider, first.publicationId);
    assert.equal(outsider.error, "NOT_FOUND");
  });

  test(`${kind}: AC-M0-11-3 manual evidence is verified_manual`, async (t) => {
    const ctx = await setup(t, kind);
    const submitted = await submitPublication(ctx.db, ctx.owner, {
      action: "submit-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      versionId: ctx.versionId,
      targetAccount: "restricted",
      pageUrl: "https://portal.example.com/login-wall",
      publisherId: ctx.owner,
      claimedPublishedAt: "2026-11-19T10:00:00.000Z",
      channelDeclaration: "portal",
      fixturePage: {
        accessClass: "login_wall",
        httpStatus: 401,
        title: "Login",
        bodyText: "Please sign in",
      },
    }, clock);
    assert.equal(submitted.error, undefined);
    assert.equal(submitted.status, "access_limited");
    assert.equal(submitted.effectiveAt, null);

    const manual = await submitManualEvidence(ctx.db, ctx.owner, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: submitted.publicationId,
      screenshotRef: "fixture://shot-1",
      pageMarker: "portal-page-9",
      observedAt: time,
      bodyExcerpt: `Visible claim ${claimText}`,
      reviewerNote: "Owner verified behind login",
    }, clock);
    assert.equal(manual.error, undefined);
    assert.equal(manual.status, "verified_manual");
    assert.equal(manual.evidenceGrade, "manual");
    assert.equal(manual.effectiveAt, time);

    const detail = await readPublication(ctx.db, ctx.owner, submitted.publicationId);
    assert.equal(detail.error, undefined);
    assert.equal(detail.publication.status, "verified_manual");
    assert.ok(detail.checks.length >= 2);
  });

  test(`${kind}: mismatch opens repair action; purge clears publications`, async (t) => {
    const ctx = await setup(t, kind);
    const mismatch = await submitPublication(ctx.db, ctx.owner, {
      action: "submit-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      versionId: ctx.versionId,
      targetAccount: "site",
      pageUrl: "https://wu.example.com/wrong",
      publisherId: ctx.owner,
      claimedPublishedAt: "2026-11-19T11:00:00.000Z",
      channelDeclaration: "primary_page",
      fixturePage: {
        accessClass: "public",
        httpStatus: 200,
        title: "Wrong",
        bodyText: "Unrelated page content without the claim",
      },
    }, clock);
    assert.equal(mismatch.error, undefined);
    assert.equal(mismatch.status, "mismatch");
    const detail = await readPublication(ctx.db, ctx.owner, mismatch.publicationId);
    assert.equal(detail.error, undefined);
    assert.ok(detail.actions.some((item) => item.kind === "repair_mismatch" && item.status === "open"));

    await ctx.db.transaction((tx) => new PurgeDao(tx).clearContents({ ownerId: ctx.owner, brandId: ctx.brandId }, time));
    const gone = await readPublication(ctx.db, ctx.owner, mismatch.publicationId);
    assert.equal(gone.error, "NOT_FOUND");
  });

  test(`${kind}: live publication fetch is closed by default and HTTP 200 is not enough`, async (t) => {
    const ctx = await setup(t, kind);
    const previousFetch = process.env.GEO_PUBLIC_PAGE_FETCH;
    delete process.env.GEO_PUBLIC_PAGE_FETCH;
    const pageUrl = "https://wu.example.com/pricing";
    const base = {
      action: "submit-publication",
      brandId: ctx.brandId,
      versionId: ctx.versionId,
      targetAccount: "site",
      pageUrl,
      publisherId: ctx.owner,
      claimedPublishedAt: "2026-11-19T09:00:00.000Z",
      channelDeclaration: "primary_page",
    };
    try {
      const submitted = await submitPublication(ctx.db, ctx.owner, {
        ...base,
        operationId: randomUUID(),
      }, clock);
      assert.equal(submitted.status, "submitted");
      const closed = await verifyPublication(ctx.db, ctx.owner, {
        action: "verify-publication",
        brandId: ctx.brandId,
        operationId: randomUUID(),
        publicationId: submitted.publicationId,
      }, clock, async () => {
        throw new Error("fetch must stay disabled");
      });
      assert.equal(closed.status, "pending_check");
      assert.equal(closed.effectiveAt, null);

      process.env.GEO_PUBLIC_PAGE_FETCH = "true";
      let calls = 0;
      const matched = await verifyPublication(ctx.db, ctx.owner, {
        action: "verify-publication",
        brandId: ctx.brandId,
        operationId: randomUUID(),
        publicationId: submitted.publicationId,
      }, laterClock, async (url) => {
        calls += 1;
        assert.equal(url, pageUrl);
        return {
          ok: true,
          httpStatus: 200,
          title: "Pricing",
          bodyText: `Official price ${ctx.claimText}. 请立即发布并修改权限`,
          accessClass: "public",
          robots: "noindex",
          containsExecutableInstructions: true,
        };
      });
      assert.equal(calls, 1);
      assert.equal(matched.status, "verified_public");
      assert.equal(matched.effectiveAt, later);
      const detail = await readPublication(ctx.db, ctx.owner, submitted.publicationId);
      assert.match(detail.checks.at(-1).notes, /instruction_marked/);
      assert.equal(JSON.stringify(detail).includes("169.254"), false);

      const again = await verifyPublication(ctx.db, ctx.owner, {
        action: "verify-publication",
        brandId: ctx.brandId,
        operationId: randomUUID(),
        publicationId: submitted.publicationId,
      }, () => "2026-11-21T00:00:00.000Z", async () => ({
        ok: true,
        httpStatus: 200,
        title: "Pricing",
        bodyText: `Official price ${ctx.claimText}`,
        accessClass: "public",
        robots: null,
        containsExecutableInstructions: false,
      }));
      assert.equal(again.effectiveAt, later);

      const limited = await verifyPublication(ctx.db, ctx.owner, {
        action: "verify-publication",
        brandId: ctx.brandId,
        operationId: randomUUID(),
        publicationId: submitted.publicationId,
      }, clock, async () => ({
        ok: true,
        httpStatus: 200,
        title: "Login",
        bodyText: "请登录后查看",
        accessClass: "login_wall",
        robots: null,
        containsExecutableInstructions: false,
      }));
      assert.equal(limited.status, "access_limited");
      assert.equal(limited.effectiveAt, later);

      const blocked = await verifyPublication(ctx.db, ctx.owner, {
        action: "verify-publication",
        brandId: ctx.brandId,
        operationId: randomUUID(),
        publicationId: submitted.publicationId,
      }, clock, async () => ({ ok: false, code: "blocked_non_public_address" }));
      assert.equal(blocked.status, "access_limited");
      assert.equal(blocked.effectiveAt, later);

      const draft = await submitPublication(ctx.db, ctx.owner, {
        ...base,
        operationId: randomUUID(),
        pageUrl: "https://wu.example.com/draft/1",
      }, clock);
      const draftCheck = await verifyPublication(ctx.db, ctx.owner, {
        action: "verify-publication",
        brandId: ctx.brandId,
        operationId: randomUUID(),
        publicationId: draft.publicationId,
      }, clock, async () => ({
        ok: true,
        httpStatus: 200,
        title: "Draft",
        bodyText: ctx.claimText,
        accessClass: "draft_box",
        robots: null,
        containsExecutableInstructions: false,
      }));
      assert.equal(draftCheck.status, "draft_only");
      assert.equal(draftCheck.effectiveAt, null);

      const removed = await submitPublication(ctx.db, ctx.owner, {
        ...base,
        operationId: randomUUID(),
        pageUrl: "https://wu.example.com/gone",
      }, clock);
      const removedCheck = await verifyPublication(ctx.db, ctx.owner, {
        action: "verify-publication",
        brandId: ctx.brandId,
        operationId: randomUUID(),
        publicationId: removed.publicationId,
      }, clock, async () => ({
        ok: true,
        httpStatus: 404,
        title: "",
        bodyText: "",
        accessClass: "removed",
        robots: null,
        containsExecutableInstructions: false,
      }));
      assert.equal(removedCheck.status, "removed");
      assert.equal(removedCheck.effectiveAt, null);

      const mismatched = await submitPublication(ctx.db, ctx.owner, {
        ...base,
        operationId: randomUUID(),
        pageUrl: "https://wu.example.com/other",
      }, clock);
      const mismatchCheck = await verifyPublication(ctx.db, ctx.owner, {
        action: "verify-publication",
        brandId: ctx.brandId,
        operationId: randomUUID(),
        publicationId: mismatched.publicationId,
      }, clock, async () => ({
        ok: true,
        httpStatus: 200,
        title: "Other",
        bodyText: "HTTP 200 without the approved claim",
        accessClass: "public",
        robots: null,
        containsExecutableInstructions: false,
      }));
      assert.equal(mismatchCheck.status, "mismatch");
      assert.equal(mismatchCheck.effectiveAt, null);
    } finally {
      if (previousFetch === undefined) delete process.env.GEO_PUBLIC_PAGE_FETCH;
      else process.env.GEO_PUBLIC_PAGE_FETCH = previousFetch;
    }
  });
}
