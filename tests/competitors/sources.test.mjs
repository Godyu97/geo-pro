import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { PurgeDao } from "../../src/features/brands/purge-dao.ts";
import { competitorSourcesPath, sourceCitationAnswerPath, sourceCitationReturn } from "../../src/features/competitors/citation-navigation.ts";
import { inspectCitationSource, readCitationSources, readCompetitorWorkspace } from "../../src/features/competitors/commands.ts";
import { CompetitorDao } from "../../src/features/competitors/dao.ts";
import { supportedClaimRecord, linkSupportSummary } from "../../src/features/source-opportunities/rules.ts";
import { submitManualEvidence } from "../../src/features/evidence/commands.ts";
import { EvidenceDao } from "../../src/features/evidence/dao.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { migrateThrough, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-20T10:00:00.000Z";
const clock = () => time;
const fields = {
  name: "乙品牌",
  description: "Synthetic brand for source inspection",
  website: "https://yi.example.com",
  aliases: ["乙"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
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
    [id, "Source owner", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

test("a claim is stored only when the citation supports the brand", () => {
  assert.equal(supportedClaimRecord({
    support: "unknown",
    supportedClaim: "不该保存",
    factVersionId: "11111111-1111-4111-8111-111111111111",
  }).supportedClaim, null);
  assert.equal(supportedClaimRecord({
    support: "does_not_support",
    supportedClaim: "明确不支持",
  }).factVersionId, null);
  assert.equal(supportedClaimRecord({
    support: "supports",
    supportedClaim: "  公开售价 100 元  ",
  }).supportedClaim, "公开售价 100 元");
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: cited domains count distinct saved pages and answers within a complete track scope`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await account(db);
    const brand = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brand, time);
    await brands.insertVersion(brand, 1, fields, time);

    const host = "alpha.example.com";
    const url = `https://${host}`;
    const citation = (rawUrl, citationOrigin) => ({
      rawUrl, citationOrigin, ownership: "third_party", pageStatus: "reachable",
    });
    const native = (path) => citation(url + path, "provider_native");
    const save = async (label, citations, capturedAt, track = "model_api") => {
      const result = await submitManualEvidence(db, owner, {
        action: "submit-manual", brandId: brand, operationId: randomUUID(),
        questionText: "隔离算例：应查阅哪些页面？", answerText: `隔离回答 ${label}`,
        region: "CN", language: "zh-CN", requestedNetworkMode: "unknown", entityVersion: 1,
        citationSetState: "complete", citations, locatorRef: `fixture://domains/${label}`,
        collectorId: owner, contested: false, brandName: fields.name, aliases: [],
      }, () => capturedAt);
      assert.equal(result.error, undefined);
      if (track === "model_api") {
        await queryWithParameters(db,
          "UPDATE answer_observation SET source_mode = 'model_api', capture_method = 'official_api' WHERE id = ?",
          [result.observation.id]);
      }
      return result;
    };
    const later = "2026-11-20T11:00:00.000Z";
    const a = await save("A", [native("/a/"), native("/a?utm_source=example#section")], time);
    assert.equal(a.citations.length, 1);
    const b = await save("B", [
      native("/a"), native("/b"),
      citation(url + "/a", "search_candidate"),
      citation(url + "/c", "search_candidate"),
      citation("https://candidate.example.com/c", "search_candidate"),
      citation("https://analyst.example.com/d", "analyst_found"),
      citation("https://pipeline.example.com/e", "custom_pipeline"),
    ], later);
    // Simulate a legacy duplicate that already exists in storage.
    const evidence = new EvidenceDao(db);
    const legacy = { ...a.citations[0], id: randomUUID(), rawUrl: url + "/a#legacy" };
    await evidence.insertCitations([legacy]);
    const c = await save("C", [citation(url + "/a", "consumer_visible")], time, "consumer_ui");

    const source = await readCitationSources(db, owner, brand, "model_api");
    const workspace = await readCompetitorWorkspace(db, owner, brand, undefined, "model_api");
    const expected = [{ host, pages: 2, answers: 2 }];
    assert.equal(source.truncated, false);
    assert.deepEqual(source.hosts, expected);
    assert.deepEqual(workspace.hosts, expected);
    assert.equal(source.citationCount, 9);
    const shared = workspace.citations.filter(({ normalizedUrl, citationOrigin }) =>
      normalizedUrl === url + "/a" && citationOrigin === "provider_native");
    assert.ok(shared.some(({ observationId }) => observationId === a.observation.id));
    const selected = shared.find(({ observationId }) => observationId === b.observation.id);
    assert.equal(selected.citationId, b.citations[0].id);
    const channel = `${randomUUID()}@2`;
    const page = { version: 2, filters: { channel, from: time, to: later }, after: a.citations[0].id, citationId: selected.citationId };
    const evidenceLink = new URL(sourceCitationAnswerPath(selected.observationId, selected.citationId, page), "http://localhost");
    assert.equal(evidenceLink.pathname, `/dashboard/monitoring/evidence/${b.observation.id}`);
    assert.equal(evidenceLink.hash, `#citation-${b.citations[0].id}`);
    const sourceQuery = Object.fromEntries(evidenceLink.searchParams);
    assert.deepEqual(sourceCitationReturn(sourceQuery), { targetId: b.citations[0].id, page });
    const back = new URL(competitorSourcesPath({ brandId: brand, track: "model_api" }, page), "http://localhost");
    assert.deepEqual(Object.fromEntries(back.searchParams), {
      brandId: brand, track: "model_api", version: "2", channel, from: time, to: later,
      after: a.citations[0].id, citationId: b.citations[0].id,
    });
    assert.equal(sourceCitationReturn({ ...sourceQuery, citationId: a.citations[0].id }), null);
    assert.equal(sourceCitationReturn({ ...sourceQuery, version: "9999999999999999" }), null);
    assert.equal(sourceCitationReturn({ ...sourceQuery, after: ["invalid", "cursor"] }), null);
    assert.deepEqual(source.citations.filter((row) => row.citationOrigin === "search_candidate")
      .map((row) => row.rawUrl).sort(), [
      url + "/a", url + "/c", "https://candidate.example.com/c",
    ].sort());
    assert.ok(workspace.citations.some((row) => row.citationOrigin === "analyst_found"));
    assert.equal(workspace.linkSupportSummary.unknownCount, 4);
    assert.equal(workspace.linkSupportSummary.supportRate, null);

    const filtered = await readCitationSources(db, owner, brand, "model_api", { from: later });
    assert.deepEqual(filtered.hosts, [{ host, pages: 2, answers: 1 }]);
    const consumer = await readCompetitorWorkspace(db, owner, brand, undefined, "consumer_ui");
    assert.deepEqual(consumer.hosts, [{ host, pages: 1, answers: 1 }]);

    const extra = Array.from({ length: 192 }, (_, index) => ({
      ...b.citations[0], id: randomUUID(), ...citation(`${url}/extra-${index}`, "search_candidate"),
      normalizedUrl: `${url}/extra-${index}`,
    }));
    const statements = [];
    const counted = new CompetitorDao({
      kind,
      query: async (sql, values) => {
        const start = performance.now();
        const rows = await db.query(sql, values);
        statements.push({ sql, values, size: rows.length, ms: performance.now() - start });
        return rows;
      },
    });
    const scope = { ownerId: owner, brandId: brand, sourceMode: "model_api" };
    assert.equal((await counted.listCitationSources(scope)).rows.length, 9);
    assert.equal(statements.length, 1);
    statements.length = 0;
    await evidence.insertCitations(extra.slice(1));
    const atLimit = await readCitationSources(db, owner, brand, "model_api");
    assert.equal(atLimit.truncated, false);
    assert.equal(atLimit.citationCount, 200);
    assert.deepEqual(atLimit.hosts, expected);
    assert.ok(atLimit.nextCursor);
    const nextAtLimit = await readCitationSources(db, owner, brand, "model_api", {}, { after: atLimit.nextCursor });
    const nativeOnNextPage = nextAtLimit.citations.filter((row) => row.citationOrigin === "provider_native");
    assert.ok(nativeOnNextPage.length < atLimit.linkSupportSummary.totalCount);
    assert.deepEqual(nextAtLimit.hosts, atLimit.hosts);
    assert.deepEqual(nextAtLimit.linkSupportSummary, atLimit.linkSupportSummary);
    assert.equal(nextAtLimit.citationCount, 200);
    await evidence.insertCitations(extra.slice(0, 1));
    const overLimit = await readCitationSources(db, owner, brand, "model_api");
    const truncated = await readCompetitorWorkspace(db, owner, brand, undefined, "model_api");
    assert.equal(overLimit.truncated, true);
    assert.equal(truncated.sourcesTruncated, true);
    assert.deepEqual(overLimit.hosts, []);
    assert.deepEqual(truncated.hosts, []);
    assert.equal(truncated.citations.length, 50);
    assert.equal(truncated.nextCitationCursor, overLimit.nextCursor);
    assert.equal(truncated.linkSupportSummary.totalCount, 0);

    const seen = [];
    // The first two stored links share a timestamp, as do the other 199.
    const expectedIds = [[...a.citations, legacy], [...b.citations, ...extra]]
      .flatMap((tier) => tier.map(({ id }) => id).sort());
    let after;
    for (const length of [50, 50, 50, 50, 1]) {
      const page = await counted.listCitationSources(scope, after);
      assert.equal(page.rows.length, length);
      assert.equal(statements.length, after ? 2 : 1);
      assert.equal(statements.at(-1).size, length === 50 ? 51 : 1);
      assert.match(statements.at(-1).sql, /LIMIT 51$/);
      seen.push(...page.rows.map((row) => row.citationId));
      after = page.nextCursor;
      assert.equal(after, length === 50 ? seen.at(-1) : null);
      statements.length = 0;
    }
    assert.deepEqual(seen, expectedIds);
    assert.equal(new Set(seen).size, 201);
    await db.query("ANALYZE");
    await counted.listCitationSources(scope, seen[49]);
    const [{ sql: anchorSql, values: anchorValues }, { sql, values, ms }] = statements;
    const explain = kind === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN (ANALYZE, COSTS OFF) ";
    const plan = JSON.stringify(await db.query(explain + sql, values));
    assert.match(plan, /answer_citation_brand_created_idx/);
    assert.doesNotMatch(plan, /TEMP B-TREE FOR ORDER BY|"Sort Key"/i);
    const anchorPlan = JSON.stringify(await db.query(explain + anchorSql, anchorValues));
    assert.match(anchorPlan, kind === "sqlite" ? /sqlite_autoindex_answer_citation_1/ : /answer_citation_pkey/);

    const last = seen.at(-1);
    const otherBrand = randomUUID();
    const otherOwner = await account(db);
    await brands.insertBrand(otherOwner, otherBrand, time);
    await brands.insertVersion(otherBrand, 1, fields, time);
    for (const [actor, brandId, track, filters, cursor] of [
      [otherOwner, otherBrand, "model_api", {}, seen[49]],
      [owner, brand, "consumer_ui", {}, seen[49]],
      [owner, brand, "model_api", {}, c.citations[0].id],
      [owner, brand, "model_api", { from: later }, seen[0]],
    ]) {
      assert.deepEqual(await readCitationSources(db, actor, brandId, track, filters, { after: cursor }), { error: "NOT_FOUND" });
      assert.deepEqual(await readCitationSources(db, actor, brandId, track, filters, { citationId: cursor }), { error: "NOT_FOUND" });
    }
    const update = { brandId: brand, citationId: last, pageLive: true, readable: true, authorKnown: true, supportsBrand: true };
    assert.deepEqual(await inspectCitationSource(db, owner, { ...update, scope: { sourceMode: "consumer_ui" } }, clock),
      { error: "NOT_FOUND" });
    assert.equal((await inspectCitationSource(db, owner, { ...update, scope: { sourceMode: "model_api" } }, clock)).support, "supports");
    statements.length = 0;
    assert.equal((await counted.findCitationSource(scope, last)).support, "supports");
    assert.equal(statements.length, 1);
    const detailPlan = JSON.stringify(await db.query(explain + statements[0].sql, statements[0].values));
    assert.match(detailPlan, kind === "sqlite" ? /sqlite_autoindex_answer_citation_1/ : /answer_citation_pkey/);
    t.diagnostic(`201 links; continuation uses answer_citation_brand_created_idx (${ms.toFixed(3)} ms in this run); anchor and detail use the citation primary key`);
    const detail = await readCitationSources(db, owner, brand, "model_api", {}, { citationId: last });
    assert.deepEqual(detail.citations.map(({ citationId, support }) => [citationId, support]), [[last, "supports"]]);
    assert.equal(detail.nextCursor, null);
    assert.deepEqual((await readCitationSources(db, owner, brand, "consumer_ui")).hosts,
      [{ host, pages: 1, answers: 1 }]);
  });

  test(`${kind}: an unreadable citation stays visible with unknown support`, async (t) => {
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
    const saved = await submitManualEvidence(db, owner, {
      action: "submit-manual",
      brandId: brand,
      operationId: randomUUID(),
      questionText: "这个品类里该看哪一页？",
      answerText: "回答引用了一个打不开的第三方页面。",
      region: "CN",
      language: "zh-CN",
      requestedNetworkMode: "unknown",
      entityVersion: 1,
      citationSetState: "complete",
      citations: [{
        rawUrl: "https://alpha.example.com/restricted",
        citationOrigin: "consumer_visible",
        ownership: "third_party",
        pageStatus: "restricted",
      }, {
        rawUrl: "https://beta.example.com/live",
        citationOrigin: "analyst_found",
        ownership: "unknown",
        pageStatus: "reachable",
      }],
      locatorRef: "fixture://sources/restricted",
      collectorId: owner,
      contested: false,
      brandName: "乙品牌",
      aliases: ["乙"],
      officialWebsite: "https://yi.example.com",
      mentioned: "unknown",
      recommended: "unknown",
      officialSiteCited: "unknown",
    }, clock);
    assert.equal(saved.error, undefined);
    const restricted = saved.citations.find((item) => item.rawUrl.includes("alpha.example.com"));
    const live = saved.citations.find((item) => item.rawUrl.includes("beta.example.com"));
    assert.ok(restricted);
    assert.ok(live);

    const before = await readCitationSources(db, owner, brand);
    assert.equal(before.citations.length, 2);
    assert.equal(before.citations.every((item) => item.support === "unknown"), true);
    assert.deepEqual(before.hosts, [{ host: "alpha.example.com", pages: 1, answers: 1 }]);

    const limited = await inspectCitationSource(db, owner, {
      brandId: brand,
      citationId: restricted.id,
      pageLive: true,
      readable: false,
      authorKnown: false,
      supportsBrand: true,
      supportedClaim: "不该保存的主张",
    }, clock);
    assert.equal(limited.error, undefined);
    assert.equal(limited.support, "unknown");
    assert.equal(limited.state, "limited");
    assert.equal(limited.citationKept, true);
    assert.equal(limited.inspection.supportedClaim, null);
    assert.equal(limited.inspection.factVersionId, null);

    const dead = await inspectCitationSource(db, owner, {
      brandId: brand,
      citationId: live.id,
      pageLive: false,
      readable: false,
      authorKnown: false,
      supportsBrand: true,
    }, clock);
    assert.equal(dead.support, "unknown");
    assert.equal(dead.state, "observed");
    assert.equal(dead.citationKept, true);

    const after = await readCitationSources(db, owner, brand);
    assert.equal(after.citations.length, 2);
    assert.equal(after.citations.every((item) => item.support === "unknown"), true);

    const positive = await inspectCitationSource(db, owner, {
      brandId: brand,
      citationId: live.id,
      pageLive: true,
      readable: true,
      authorKnown: true,
      supportsBrand: true,
      supportedClaim: "公开售价 100 元",
    }, clock);
    assert.equal(positive.support, "supports");
    assert.equal(positive.state, "resolved");
    assert.equal(positive.inspection.supportedClaim, "公开售价 100 元");
    assert.equal(positive.inspection.factVersionId, null);
    const shown = await readCitationSources(db, owner, brand);
    assert.equal(shown.citations.find((item) => item.citationId === live.id)?.supportedClaim, "公开售价 100 元");
    assert.equal(shown.citations.find((item) => item.citationId === restricted.id)?.supportedClaim, null);
    const stillThere = await queryWithParameters(db, "SELECT id FROM answer_citation WHERE id = ?", [live.id]);
    assert.equal(stillThere.length, 1);

    const denied = await readCitationSources(db, outsider, brand);
    assert.equal(denied.error, "NOT_FOUND");

    await new PurgeDao(db).clearContents({ ownerId: owner, brandId: brand }, time);
    const left = await queryWithParameters(db, "SELECT id FROM source_inspection WHERE brand_id = ?", [brand]);
    assert.equal(left.length, 0);
  });

  test(`${kind}: third-party support rate counts positive and non-support while keeping unknown and legacy rows out of denominator`, async (t) => {
    const fixture = await testDatabase(kind, { migrateNow: false });
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    await migrateThrough(db, previousTag(kind));

    const [owner, owner2, outsider] = await Promise.all([account(db), account(db), account(db)]);
    const brand = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brand, time);
    await brands.insertVersion(brand, 1, fields, time);

    const legacySaved = await submitManualEvidence(db, owner, {
      action: "submit-manual",
      brandId: brand,
      operationId: randomUUID(),
      questionText: "旧复核问题",
      answerText: "旧复核回答引用了一个历史页面。",
      region: "CN",
      language: "zh-CN",
      requestedNetworkMode: "unknown",
      entityVersion: 1,
      citationSetState: "complete",
      citations: [{
        rawUrl: "https://legacy.example.com/old-review",
        citationOrigin: "consumer_visible",
        ownership: "third_party",
        pageStatus: "reachable",
      }],
      locatorRef: "fixture://sources/legacy",
      collectorId: owner,
      contested: false,
      brandName: "乙品牌",
      aliases: ["乙"],
      officialWebsite: "https://yi.example.com",
      mentioned: "unknown",
      recommended: "unknown",
      officialSiteCited: "unknown",
    }, clock);
    assert.equal(legacySaved.error, undefined);
    const legacyCitation = legacySaved.citations[0];

    // Insert a legacy unknown inspection created before does_not_support existed (supports_brand = 0 -> support = 'unknown')
    await queryWithParameters(
      db,
      `INSERT INTO source_inspection (
        id, brand_id, owner_id, citation_id, state, support, page_live, readable,
        author_known, supports_brand, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'resolved', 'unknown', 1, 1, 1, 0, ?, ?)`,
      [randomUUID(), brand, owner, legacyCitation.id, time, time],
    );

    execFileSync("pnpm", ["db:migrate"], {
      env: { ...process.env, ...fixture.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const afterMigrate = await readCitationSources(db, owner, brand);
    assert.equal(afterMigrate.citations[0].support, "unknown");
    assert.equal(afterMigrate.citations[0].recorded, true);
    assert.equal(afterMigrate.linkSupportSummary.supportRate, null);
    assert.equal(afterMigrate.linkSupportSummary.judgableCount, 0);
    assert.equal(afterMigrate.linkSupportSummary.unknownCount, 1);
    assert.equal(afterMigrate.linkSupportSummary.unavailableReason, "no_judgable_inspections");

    // Second brand with 4 observed citations: URL-only first -> N/A, then 1 positive, 1 non-support, 2 unreadable -> 1/2
    const brand2 = randomUUID();
    await brands.insertBrand(owner2, brand2, time);
    await brands.insertVersion(brand2, 1, fields, time);
    const fourSaved = await submitManualEvidence(db, owner2, {
      action: "submit-manual",
      brandId: brand2,
      operationId: randomUUID(),
      questionText: "哪四条第三方来源？",
      answerText: "回答带了四条观察引用。",
      region: "CN",
      language: "zh-CN",
      requestedNetworkMode: "unknown",
      entityVersion: 1,
      citationSetState: "complete",
      citations: [
        { rawUrl: "https://one.example.com/pos", citationOrigin: "consumer_visible", ownership: "third_party", pageStatus: "reachable" },
        { rawUrl: "https://two.example.com/neg", citationOrigin: "consumer_visible", ownership: "third_party", pageStatus: "reachable" },
        { rawUrl: "https://three.example.com/lim1", citationOrigin: "consumer_visible", ownership: "third_party", pageStatus: "restricted" },
        { rawUrl: "https://four.example.com/lim2", citationOrigin: "consumer_visible", ownership: "unknown", pageStatus: "restricted" },
      ],
      locatorRef: "fixture://sources/four",
      collectorId: owner2,
      contested: false,
      brandName: "乙品牌",
      aliases: ["乙"],
      officialWebsite: "https://yi.example.com",
      mentioned: "unknown",
      recommended: "unknown",
      officialSiteCited: "unknown",
    }, clock);
    assert.equal(fourSaved.error, undefined);
    const [cPos, cNeg, cLim1, cLim2] = fourSaved.citations;

    const urlOnly = await readCompetitorWorkspace(db, owner2, brand2);
    assert.equal("error" in urlOnly, false);
    if (!("error" in urlOnly)) {
      assert.equal(urlOnly.linkSupportSummary.supportRate, null);
      assert.equal(urlOnly.linkSupportSummary.unavailableReason, "uninspected_only");
      assert.equal(urlOnly.linkSupportSummary.judgableCount, 0);
      assert.equal(urlOnly.linkSupportSummary.unknownCount, 4);
      assert.equal(urlOnly.linkSupportSummary.uninspectedCount, 4);
    }

    const pos = await inspectCitationSource(db, owner2, {
      brandId: brand2, citationId: cPos.id, pageLive: true, readable: true, authorKnown: true, supportsBrand: true,
    }, clock);
    assert.equal(pos.support, "supports");
    assert.equal(pos.state, "resolved");

    const neg = await inspectCitationSource(db, owner2, {
      brandId: brand2, citationId: cNeg.id, pageLive: true, readable: true, authorKnown: true, supportsBrand: false,
    }, clock);
    assert.equal(neg.support, "does_not_support");
    assert.equal(neg.state, "resolved");

    const lim1 = await inspectCitationSource(db, owner2, {
      brandId: brand2, citationId: cLim1.id, pageLive: true, readable: false, authorKnown: true, supportsBrand: false,
    }, clock);
    assert.equal(lim1.support, "unknown");
    assert.equal(lim1.state, "limited");

    const lim2 = await inspectCitationSource(db, owner2, {
      brandId: brand2, citationId: cLim2.id, pageLive: true, readable: false, authorKnown: false, supportsBrand: true,
    }, clock);
    assert.equal(lim2.support, "unknown");
    assert.equal(lim2.state, "limited");

    const ws = await readCompetitorWorkspace(db, owner2, brand2);
    assert.equal("error" in ws, false);
    if (!("error" in ws)) {
      assert.equal(ws.track, "consumer_ui");
      assert.equal(ws.citations.length, 4);
      assert.equal(ws.linkSupportSummary.supportsCount, 1);
      assert.equal(ws.linkSupportSummary.doesNotSupportCount, 1);
      assert.equal(ws.linkSupportSummary.judgableCount, 2);
      assert.equal(ws.linkSupportSummary.unknownCount, 2);
      assert.equal(ws.linkSupportSummary.limitedCount, 2);
      assert.equal(ws.linkSupportSummary.supportRate, 0.5);
      assert.equal(ws.linkSupportSummary.unavailableReason, null);
    }
    const apiWorkspace = await readCompetitorWorkspace(db, owner2, brand2, undefined, "model_api");
    assert.equal(apiWorkspace.track, "model_api");
    assert.deepEqual(apiWorkspace.citations, []);
    assert.equal(apiWorkspace.linkSupportSummary.judgableCount, 0);

    // Unknown authorship stays unknown even if supportsBrand is checked, and outsider is refused
    const unknownAuth = await inspectCitationSource(db, owner2, {
      brandId: brand2, citationId: cLim2.id, pageLive: true, readable: true, authorKnown: false, supportsBrand: true,
    }, clock);
    assert.equal(unknownAuth.support, "unknown");
    assert.equal(unknownAuth.state, "unknown");

    const outsiderDenied = await inspectCitationSource(db, outsider, {
      brandId: brand2, citationId: cNeg.id, pageLive: true, readable: true, authorKnown: true, supportsBrand: false,
    }, clock);
    assert.equal(outsiderDenied.error, "NOT_FOUND");
  });

  test(`${kind}: old inspections and briefs stay unchanged when claim and handoff columns are added`, async (t) => {
    const fixture = await testDatabase(kind, { migrateNow: false });
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    await migrateThrough(db, previousTag(kind));
    const owner = await account(db);
    const brand = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brand, time);
    await brands.insertVersion(brand, 1, fields, time);
    const saved = await submitManualEvidence(db, owner, {
      action: "submit-manual",
      brandId: brand,
      operationId: randomUUID(),
      questionText: "升级前的引用",
      answerText: "升级前已经保存的引用。",
      region: "CN",
      language: "zh-CN",
      requestedNetworkMode: "unknown",
      entityVersion: 1,
      citationSetState: "complete",
      citations: [{
        rawUrl: "https://legacy.example.com/kept",
        citationOrigin: "consumer_visible",
        ownership: "third_party",
        pageStatus: "reachable",
      }],
      locatorRef: "fixture://sources/upgrade",
      collectorId: owner,
      contested: false,
      brandName: "乙品牌",
      aliases: ["乙"],
      officialWebsite: "https://yi.example.com",
      mentioned: "unknown",
      recommended: "unknown",
      officialSiteCited: "unknown",
    }, clock);
    assert.equal(saved.error, undefined);
    const citationId = saved.citations[0].id;
    const inspectionId = randomUUID();
    const briefId = randomUUID();
    await queryWithParameters(db, `INSERT INTO source_inspection (
      id, brand_id, owner_id, citation_id, state, support, page_live, readable,
      author_known, supports_brand, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'limited', 'unknown', 1, 0, 0, 0, ?, ?)`,
    [inspectionId, brand, owner, citationId, time, time]);
    await queryWithParameters(db, `INSERT INTO research_brief (
      id, brand_id, owner_id, question_cluster, gap, facts_json, source_ids_json, status, created_at, updated_at
    ) VALUES (?, ?, ?, '升级前问题簇', '升级前缺口', '[]', ?, 'proposed', ?, ?)`,
    [briefId, brand, owner, JSON.stringify([citationId]), time, time]);

    execFileSync("pnpm", ["db:migrate"], {
      env: { ...process.env, ...fixture.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const [inspection] = await queryWithParameters(db, `SELECT state, support, supported_claim AS "supportedClaim",
      fact_version_id AS "factVersionId" FROM source_inspection WHERE id = ?`, [inspectionId]);
    assert.equal(inspection.state, "limited");
    assert.equal(inspection.support, "unknown");
    assert.equal(inspection.supportedClaim, null);
    assert.equal(inspection.factVersionId, null);
    const [brief] = await queryWithParameters(db, `SELECT status, gap, content_brief_id AS "contentBriefId",
      optimization_task_id AS "optimizationTaskId" FROM research_brief WHERE id = ?`, [briefId]);
    assert.equal(brief.status, "proposed");
    assert.equal(brief.gap, "升级前缺口");
    assert.equal(brief.contentBriefId, null);
    assert.equal(brief.optimizationTaskId, null);
  });
}

test("linkSupportSummary handles empty, uninspected, and mixed citations", () => {
  const empty = linkSupportSummary([]);
  assert.equal(empty.supportRate, null);
  assert.equal(empty.unavailableReason, "no_citations");
  const mixed = linkSupportSummary([
    { state: "resolved", support: "supports", recorded: true },
    { state: "resolved", support: "does_not_support", recorded: true },
    { state: "limited", support: "unknown", recorded: true },
    { state: "observed", support: "unknown", recorded: false },
  ]);
  assert.equal(mixed.supportsCount, 1);
  assert.equal(mixed.doesNotSupportCount, 1);
  assert.equal(mixed.judgableCount, 2);
  assert.equal(mixed.unknownCount, 2);
  assert.equal(mixed.uninspectedCount, 1);
  assert.equal(mixed.limitedCount, 1);
  assert.equal(mixed.supportRate, 0.5);
});
