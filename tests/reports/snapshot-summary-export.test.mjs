import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  exportWhitelabelShareSummary,
  loadWhitelabelShareSummary,
  registerWhitelabelShare,
  revokeWhitelabelShare,
  viewWhitelabelShare,
} from "../../src/features/commercial/share-commands.ts";
import { parseShareExportFormat } from "../../src/features/commercial/share-contracts.ts";
import { parseSnapshotExportFormat } from "../../src/features/reports/contracts.ts";
import { readSnapshot, readSnapshotSummaryInput } from "../../src/features/reports/commands.ts";
import { ReportDao } from "../../src/features/reports/dao.ts";
import { buildSnapshotDocument } from "../../src/features/reports/snapshot.ts";
import {
  extractComparisonSummaryData,
  renderComparisonSummaryHtml,
  renderComparisonSummaryMarkdown,
} from "../../src/features/reports/summary-export.ts";
import { saveStoredObject } from "../../src/features/stored-objects/commands.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { authorizeBrandActor } from "../../src/features/team-access/brand-scope.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-11-28T09:00:00.000Z";
const expiry = "2026-12-31T00:00:00.000Z";
const storageEnv = {
  S3_ENDPOINT: "http://127.0.0.1:9",
  S3_REGION: "us-east-1",
  S3_BUCKET: "app-files",
  S3_ACCESS_KEY_ID: "local-app",
  S3_SECRET_ACCESS_KEY: "s3-secret-not-for-logs",
  S3_FORCE_PATH_STYLE: "true",
};

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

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

function sampleComparison(conclusion, common, frozen, beforeRate, afterRate, deltaPp, queryId) {
  return {
    result: {
      grade: common >= 3 ? "exploratory" : "incomparable",
      conclusion,
      commonQueryCount: common,
      frozenQueryCount: frozen,
      before: common >= 3 ? beforeRate : null,
      after: common >= 3 ? afterRate : null,
      deltaPp: common >= 3 ? deltaPp : null,
      included: queryId ? [{
        queryId,
        queryVersion: "v1",
        before: { numerator: 1, denominator: 2, rate: 0.5, observationIds: ["obs-b1"] },
        after: { numerator: 2, denominator: 2, rate: 1, observationIds: ["obs-a1"] },
        sourceMissing: false,
      }] : [],
      excluded: [{ queryId: "q-excl", side: "after", reason: "missing_side" }],
      sourceMissing: false,
      causality: "not_established",
    },
    excludedSamples: {
      before: [{ observation_id: "obs-excl", query_id: "q-sample", reason: "outside_window" }],
      after: [],
    },
    unavailable: { before: 0, after: 0 },
  };
}

test("format parsers validate snapshot and share export formats strictly", () => {
  assert.equal(parseSnapshotExportFormat(null), "json");
  assert.equal(parseSnapshotExportFormat(""), "json");
  assert.equal(parseSnapshotExportFormat("json"), "json");
  assert.equal(parseSnapshotExportFormat("html"), "html");
  assert.equal(parseSnapshotExportFormat("summary-md"), "summary-md");
  assert.equal(parseSnapshotExportFormat("summary-html"), "summary-html");
  assert.equal(parseSnapshotExportFormat("xml"), null);

  assert.equal(parseShareExportFormat(null), "md");
  assert.equal(parseShareExportFormat("summary-md"), "md");
  assert.equal(parseShareExportFormat("md"), "md");
  assert.equal(parseShareExportFormat("summary-html"), "html");
  assert.equal(parseShareExportFormat("html"), "html");
  assert.equal(parseShareExportFormat("json"), null);
});

test("deterministic comparison summary preserves scope, denominators, windows, effective point, and escapes unsafe text", () => {
  const document = buildSnapshotDocument({
    reportId: "snap-summary-1",
    brandId: "brand-summary-1",
    brandName: "北岸 <script>alert(1)</script> | 品牌",
    entityVersion: 2,
    timezone: "Asia/Shanghai",
    locale: "zh-CN",
    intent: "business_loop",
    loopCompleted: true,
    metrics: {
      comparisons: {
        mention_rate: sampleComparison("improved", 3, 4, 0.25, 0.5, 25, "q|1"),
        recommendation_rate: sampleComparison("unchanged", 3, 4, 0.5, 0.5, 0, "q-2"),
        official_site_citation_rate: sampleComparison("incomparable", 2, 4, 0.1, 0.2, 10, "q-3"),
      },
      evidence: {
        "obs-1": {
          prompt_set_id: "ps-1",
          analysis_id: "an-1",
          analysis_version: 1,
          scope: { track: "model_api" },
        },
      },
    },
    windows: {
      before: { start: "2026-11-01", endExclusive: "2026-11-08" },
      after: { start: "2026-11-18", endExclusive: "2026-11-25" },
    },
    publication: {
      id: "pub-123",
      effectiveAt: "2026-11-17T07:00:00.000Z",
      verification: "verified",
    },
    createdAt: "2026-11-26T00:00:00.000Z",
    cost: { status: "summarized", known: [{ currency: "CNY", minor: 12 }], pending_count: 1 },
    labor: { status: "not_applicable", reason: "unrecorded" },
  });

  const input = {
    snapshotId: "snap-summary-1",
    brandId: "brand-summary-1",
    brandName: "北岸 <script>alert(1)</script> | 品牌",
    status: "created",
    grade: "exploratory",
    intent: "business_loop",
    loopCompleted: true,
    entityVersion: 2,
    timezone: "Asia/Shanghai",
    track: "model_api",
    predecessorId: null,
    createdAt: "2026-11-26T00:00:00.000Z",
    sourceMissing: false,
    missingObservationCount: 0,
    document,
  };

  const mdZh1 = renderComparisonSummaryMarkdown(input, "zh-CN");
  const mdZh2 = renderComparisonSummaryMarkdown(input, "zh-CN");
  assert.equal(mdZh1, mdZh2);
  for (const render of [renderComparisonSummaryMarkdown, renderComparisonSummaryHtml]) {
    assert.match(render(input, "zh-CN"), /历史核验等级未记录/);
    assert.match(render(input, "en"), /Historical verification method not recorded/);
    for (const publication of [null, undefined, { ...document.publication, verification: "unknown" },
      { ...document.publication, id: "https://private.invalid/?signature=private" },
      { ...document.publication, effectiveAt: "invalid" }]) {
      const missing = render({ ...input, document: { ...document, publication, loop_completed: false } }, "zh-CN");
      assert.match(missing, /缺少可核对的发布依据/);
      assert.doesNotMatch(missing, /公开核验|人工核验|诊断复跑|signature=private/);
    }
  }
  assert.match(mdZh1, /model_api/);
  assert.match(mdZh1, /Asia\/Shanghai/);
  assert.match(mdZh1, /2026-11-01 至 2026-11-08/);
  assert.match(mdZh1, /2026-11-18 至 2026-11-25/);
  assert.match(mdZh1, /2026-11-17T07:00:00\.000Z/);
  assert.match(mdZh1, /3\/4/);
  assert.match(mdZh1, /2\/4/);
  assert.match(mdZh1, /\+25\.0pp/);
  assert.match(mdZh1, /小样本探索，不代表稳定趋势/);
  assert.match(mdZh1, /不建立因果/);
  assert.equal(mdZh1.includes("q\\|1"), true);

  const mdEn = renderComparisonSummaryMarkdown(input, "en");
  assert.match(mdEn, /Retest Comparison Summary/);
  assert.match(mdEn, /Official API \(model_api\)/);
  assert.match(mdEn, /2026-11-01 to 2026-11-08 \(exclusive\)/);
  assert.match(mdEn, /Observed improvement\. This does not establish causality\./);
  assert.match(mdEn, /They do not establish causality or guarantee outcomes\./);

  const htmlEn1 = renderComparisonSummaryHtml(input, "en");
  const htmlEn2 = renderComparisonSummaryHtml(input, "en");
  assert.equal(htmlEn1, htmlEn2);
  assert.equal(htmlEn1.includes("<script>alert(1)</script>"), false);
  assert.equal(htmlEn1.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), true);
  assert.match(htmlEn1, /@media print/);
  assert.match(htmlEn1, /model_api/);
  assert.match(htmlEn1, /Asia\/Shanghai/);
  assert.match(htmlEn1, /3\/4/);

  const summary = extractComparisonSummaryData({
    ...input,
    document: { schema_version: "report-v3", metric: "recommendation_rate", source_missing: true },
    sourceMissing: true,
    missingObservationCount: 2,
  });
  assert.equal(summary.comparisons, null);
  assert.equal(summary.legacyMetric, "recommendation_rate");
  const legacyMd = renderComparisonSummaryMarkdown({
    ...input,
    document: { schema_version: "report-v3", metric: "recommendation_rate", source_missing: true },
    sourceMissing: true,
    missingObservationCount: 2,
  }, "zh-CN");
  assert.match(legacyMd, /缺失 2 条观察/);
  assert.match(legacyMd, /可见性比较缺失/);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: snapshot and white-label share summary export enforces authorization, revocation, and immutability`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const storage = memoryStorage();
    const options = { env: storageEnv, storage, now: new Date(now) };

    const addUser = async (name) => {
      const id = randomUUID();
      await queryWithParameters(
        db,
        'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
        [id, name, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
      );
      return id;
    };

    const [owner, member, readOnly, outsider] = await Promise.all([
      addUser("Owner"),
      addUser("Member"),
      addUser("ReadOnly"),
      addUser("Outsider"),
    ]);

    const brandId = randomUUID();
    const groupId = await ensurePersonalGroup(db, owner, now);
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brandId, now, groupId);
    await brands.insertVersion(brandId, 1, {
      name: "摘要导出测试品牌",
      description: "Synthetic brand for summary export tests",
      website: "https://summary-export.example",
      aliases: [],
      region: "CN",
      language: "zh-CN",
      competitors: [],
      questions: [],
    }, now);
    await grantBrandMember(db, owner, { userId: member, brandId, role: "member", expiresAt: null }, now);
    await grantBrandMember(db, owner, { userId: readOnly, brandId, role: "read_only", expiresAt: null }, now);

    const retestId = randomUUID();
    const snapshotId = randomUUID();
    const dao = new ReportDao(db);
    await dao.insertRetest({
      id: retestId,
      brandId,
      ownerId: owner,
      kind: "diagnostic",
      status: "inconclusive",
      intent: "diagnostic",
      track: "consumer_ui",
      timezone: "Asia/Shanghai",
      entityVersion: 1,
      beforeRunId: null,
      afterRunId: null,
      publicationId: null,
      effectiveAt: null,
      operationId: randomUUID(),
      comparisonJson: null,
      blockReason: "no-verified-effective-time",
      createdAt: now,
      updatedAt: now,
    });

    const doc = buildSnapshotDocument({
      reportId: snapshotId,
      brandId,
      brandName: "摘要导出测试品牌",
      entityVersion: 1,
      timezone: "Asia/Shanghai",
      locale: "zh-CN",
      intent: "diagnostic",
      loopCompleted: false,
      metrics: {
        comparisons: {
          mention_rate: sampleComparison("incomparable", 1, 3, null, null, null, null),
          recommendation_rate: sampleComparison("incomparable", 1, 3, null, null, null, null),
          official_site_citation_rate: sampleComparison("incomparable", 0, 3, null, null, null, null),
        },
        evidence: {},
      },
      windows: {
        before: { start: "2026-11-26", endExclusive: "2026-11-27" },
        after: { start: "2026-11-27", endExclusive: "2026-11-28" },
      },
      publication: null,
      createdAt: now,
      cost: { status: "not_applicable", reason: "no_sampling_cost" },
      labor: { status: "not_applicable", reason: "unrecorded" },
    });
    const jsonText = JSON.stringify(doc);
    const htmlText = "<!doctype html><html><body><p>immutable-snapshot</p></body></html>";
    const jsonObj = await saveStoredObject(db, {
      actorId: owner,
      brandId,
      class: "report-snapshot",
      visibility: "internal",
      fileName: "report.json",
      contentType: "application/json",
      body: new TextEncoder().encode(jsonText),
    }, options);
    const htmlObj = await saveStoredObject(db, {
      actorId: owner,
      brandId,
      class: "report-snapshot",
      visibility: "internal",
      fileName: "report.html",
      contentType: "text/html",
      body: new TextEncoder().encode(htmlText),
    }, options);
    assert.equal(jsonObj.ok, true);
    assert.equal(htmlObj.ok, true);

    await dao.insertSnapshot({
      id: snapshotId,
      brandId,
      ownerId: owner,
      retestId,
      status: "created",
      grade: "incomparable",
      intent: "diagnostic",
      loopCompleted: 0,
      predecessorId: null,
      entityVersion: 1,
      timezone: "Asia/Shanghai",
      locale: "zh-CN",
      sourceMissing: 0,
      jsonBytes: "",
      htmlBytes: "",
      jsonSha256: jsonObj.sha256,
      htmlSha256: htmlObj.sha256,
      operationId: randomUUID(),
      createdAt: now,
      htmlObjectId: htmlObj.id,
      jsonObjectId: jsonObj.id,
    });

    // Member reads summary input without altering immutable bytes
    const memberRead = await readSnapshotSummaryInput(db, member, snapshotId, options);
    assert.equal("summaryInput" in memberRead, true);
    assert.equal(memberRead.summaryInput.track, "consumer_ui");
    const md = renderComparisonSummaryMarkdown(memberRead.summaryInput, "zh-CN");
    const html = renderComparisonSummaryHtml(memberRead.summaryInput, "en");
    assert.match(md, /consumer_ui/);
    assert.match(md, /2026-11-26 至 2026-11-27/);
    assert.match(md, /1\/3/);
    assert.match(html, /Consumer UI \(consumer_ui\)/);
    assert.match(html, /Incomparable/);

    // read_only has read permission (can view page) but NOT download permission
    assert.equal(await authorizeBrandActor(db, readOnly, brandId, "download", now), null);
    assert.deepEqual(await readSnapshotSummaryInput(db, outsider, snapshotId, options), { error: "NOT_FOUND" });

    // Create active white-label share
    const createdShare = await registerWhitelabelShare(db, member, { brandId, snapshotId, expiresAt: expiry }, now, options);
    assert.equal("share" in createdShare, true);
    const shareId = createdShare.share.id;

    // read_only can view preview & load summary for on-page display/print, but cannot export download
    const roView = await viewWhitelabelShare(db, readOnly, shareId, now);
    assert.equal("share" in roView, true);
    const roLoaded = await loadWhitelabelShareSummary(db, readOnly, roView.share, options);
    assert.equal(Boolean(roLoaded && "summaryInput" in roLoaded), true);
    assert.deepEqual(await exportWhitelabelShareSummary(db, readOnly, shareId, now, options), { error: "NOT_FOUND" });
    assert.deepEqual(await exportWhitelabelShareSummary(db, outsider, shareId, now, options), { error: "NOT_FOUND" });

    // member can export via active share and access is recorded
    const memberExport = await exportWhitelabelShareSummary(db, member, shareId, now, options);
    assert.equal("summaryInput" in memberExport, true);
    assert.equal(memberExport.summaryInput.share?.id, shareId);
    assert.equal(memberExport.summaryInput.track, "consumer_ui");

    // Expired share returns NOT_FOUND
    assert.deepEqual(await exportWhitelabelShareSummary(db, member, shareId, expiry, options), { error: "NOT_FOUND" });

    // Revoked share immediately blocks export
    const revoked = await revokeWhitelabelShare(db, owner, shareId, now);
    assert.equal("share" in revoked, true);
    assert.deepEqual(await exportWhitelabelShareSummary(db, member, shareId, now, options), { error: "NOT_FOUND" });

    // Historical snapshot bytes remain untouched
    const after = await readSnapshot(db, owner, snapshotId, options);
    assert.equal(after.json, jsonText);
    assert.equal(after.html, htmlText);
    assert.equal(sha256(after.json), jsonObj.sha256);
    assert.equal(sha256(after.html), htmlObj.sha256);
  });
}
