import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { recordCapability } from "../../src/features/capabilities/commands.ts";
import { executeAnalysisDraft } from "../../src/features/evidence/analysis-drafts.ts";
import {
  appendReferenceLink,
  ingestAdoptedObservation,
  readObservation,
  reviseAnalysis,
  submitManualEvidence,
} from "../../src/features/evidence/commands.ts";
import { EvidenceDao } from "../../src/features/evidence/dao.ts";
import { readEvidenceOverview } from "../../src/features/evidence/overview-commands.ts";
import {
  classifyLabels,
  evaluateOfficialSiteCitation,
} from "../../src/features/evidence/rules.ts";
import { evaluateFormalCheckpointGate } from "../../src/features/formal-retest/rules.ts";
import { changeMaintenanceGrant } from "../../src/features/maintenance/core.ts";
import { acceptMonitoringRun, previewMonitoringRun } from "../../src/features/monitoring/commands.ts";
import { executeMonitoringRun } from "../../src/features/monitoring/execution.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { updateQuota } from "../../src/features/quotas/commands.ts";
import { loadSnapshotComparisons } from "../../src/features/reports/snapshot-comparisons.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { serializeOfficialReceipt } from "../../src/lib/ai/official-sampling.ts";
import { memoryCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-20T08:00:00.000Z";
const afterTime = "2026-11-22T08:00:00.000Z";
const expiresAt = "2027-02-28T08:00:00.000Z";
const secret = "official-site-citation-contract-secret";
const aiEnv = {
  OPENAI_BASE_URL: "http://127.0.0.1:9/v1",
  OPENAI_API_KEY: "test-key",
  OPENAI_MODEL: "loopback-model",
};

const brandFields = {
  name: "乙品牌",
  description: "Synthetic brand for official-site citation contract tests",
  website: "https://yi.example.com",
  aliases: ["乙"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

const nativeAutoV1 = {
  tool: "web_search",
  version: "v1",
  forced: false,
  includeSources: true,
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

function makeReceipt(responseId, { citationSetState, citations = [], searchResults = [] }) {
  const serialized = serializeOfficialReceipt({
    responseId,
    reportedModel: { state: "reported", value: "fixture-model" },
    networkTrigger: "triggered",
    citationSetState,
    citations,
    searchResults,
    searchEvidence: {
      reason: "completed",
      truncated: false,
      actions: [{
        id: `ws_${responseId}`,
        type: "search",
        status: "completed",
        access: "web",
        error: false,
        queries: ["设备管理怎么选"],
        sources: searchResults.length > 0 ? searchResults.map((item) => item.position) : [],
      }],
    },
  });
  assert.ok(serialized);
  return serialized;
}

function capabilityInput(actorId, overrides = {}) {
  return {
    action: "record",
    actorId,
    operationId: randomUUID(),
    expectedVersion: null,
    channelId: null,
    vendorId: "acme-ai",
    kind: "model_api",
    reason: "initial-record",
    status: "candidate",
    displayName: "Acme Search API",
    productEntry: "responses.create",
    mode: "official-api",
    modelVersion: "fixture-model",
    availability: "synthetic fixture",
    searchRequired: 1,
    citationCapability: "complete",
    regionTarget: "CN",
    regionActual: "unknown",
    limitsSummary: "No production traffic",
    sopSummary: "Human SOP without secrets",
    verifiedAt: null,
    expiresAt: null,
    publicVisible: 0,
    ...overrides,
  };
}

test("pure evaluateOfficialSiteCitation and classifyLabels enforce contract rules", () => {
  const officialWebsite = "https://yi.example.com";
  const candidate = { rawUrl: "https://yi.example.com/guide", citationOrigin: "search_candidate", ownership: "unknown" };
  const analyst = { rawUrl: "https://yi.example.com/analyst", citationOrigin: "analyst_found", ownership: "owned_domain" };
  const custom = { rawUrl: "https://yi.example.com/custom", citationOrigin: "custom_pipeline", ownership: "owned_domain" };

  assert.deepEqual(evaluateOfficialSiteCitation({
    citationSetState: "complete", officialWebsite, citations: [candidate, analyst, custom],
  }), {
    value: "false", basis: "complete_empty_native", citationSetState: "complete", nativeCitationCount: 0,
  });

  const partialWithNative = evaluateOfficialSiteCitation({
    citationSetState: "partial",
    officialWebsite,
    citations: [
      { rawUrl: "https://yi.example.com/native", citationOrigin: "provider_native", ownership: "owned_domain" },
      candidate,
    ],
  });
  assert.deepEqual(partialWithNative, {
    value: "unknown", basis: "incomplete_citation_set", citationSetState: "partial", nativeCitationCount: 1,
  });

  assert.deepEqual(evaluateOfficialSiteCitation({
    citationSetState: "missing", officialWebsite, citations: [candidate],
  }), {
    value: "unknown", basis: "incomplete_citation_set", citationSetState: "missing", nativeCitationCount: 0,
  });

  assert.deepEqual(evaluateOfficialSiteCitation({
    citationSetState: "unsupported", officialWebsite, citations: [candidate],
  }), {
    value: "unknown", basis: "incomplete_citation_set", citationSetState: "unsupported", nativeCitationCount: 0,
  });

  assert.deepEqual(evaluateOfficialSiteCitation({
    citationSetState: "complete",
    officialWebsite,
    citations: [
      { rawUrl: "https://short.example/abc", citationOrigin: "provider_native", ownership: "unknown" },
      candidate,
    ],
  }), {
    value: "unknown", basis: "native_ownership_unknown", citationSetState: "complete", nativeCitationCount: 1,
  });

  assert.deepEqual(evaluateOfficialSiteCitation({
    citationSetState: "complete",
    officialWebsite,
    citations: [
      { rawUrl: "https://redirect.example/to-official", citationOrigin: "provider_native", ownership: "owned_domain" },
    ],
  }), {
    value: "true", basis: "native_official_confirmed", citationSetState: "complete", nativeCitationCount: 1,
  });

  assert.deepEqual(evaluateOfficialSiteCitation({
    citationSetState: "complete",
    officialWebsite,
    citations: [
      { rawUrl: "https://docs.yi.example.com/spec", citationOrigin: "provider_native", ownership: "unknown" },
    ],
  }), {
    value: "true", basis: "native_official_confirmed", citationSetState: "complete", nativeCitationCount: 1,
  });

  assert.deepEqual(evaluateOfficialSiteCitation({
    citationSetState: "complete",
    officialWebsite,
    citations: [
      { rawUrl: "https://media.example/1", citationOrigin: "provider_native", ownership: "third_party" },
      { rawUrl: "https://rival.example/2", citationOrigin: "provider_native", ownership: "competitor" },
      { rawUrl: "https://social.example/yi", citationOrigin: "consumer_visible", ownership: "owned_account" },
    ],
  }), {
    value: "false", basis: "native_non_official_only", citationSetState: "complete", nativeCitationCount: 3,
  });

  assert.deepEqual(evaluateOfficialSiteCitation({
    citationSetState: "complete",
    officialWebsite: null,
    citations: [
      { rawUrl: "https://yi.example.com/guide", citationOrigin: "provider_native", ownership: "owned_domain" },
    ],
  }), {
    value: "unknown", basis: "no_official_website", citationSetState: "complete", nativeCitationCount: 1,
  });

  // classifyLabels must override caller-supplied officialSiteCited when it conflicts with native contract.
  const overridden = classifyLabels({
    answerText: "推荐乙品牌，官网见 https://yi.example.com/guide",
    brandName: "乙品牌",
    aliases: ["乙"],
    officialWebsite,
    citationSetState: "complete",
    citations: [candidate],
    mentioned: "true",
    recommended: "true",
    officialSiteCited: "true",
  });
  assert.equal(overridden.mentioned, "true");
  assert.equal(overridden.recommended, "true");
  assert.equal(overridden.officialSiteCited, "false");
  assert.equal(overridden.evidenceSpan, null);
});

test("zh-CN and en message catalogs include bilingual official citation contract keys with matching placeholders", () => {
  const zh = JSON.parse(readFileSync("src/lib/i18n/messages/zh-CN.json", "utf8")).evidence;
  const en = JSON.parse(readFileSync("src/lib/i18n/messages/en.json", "utf8")).evidence;
  const required = [
    "officialCitationContractHint",
    "officialCitationConflictNotice",
    "officialCitationBasis_incomplete_citation_set",
    "officialCitationBasis_no_official_website",
    "officialCitationBasis_complete_empty_native",
    "officialCitationBasis_native_official_confirmed",
    "officialCitationBasis_native_ownership_unknown",
    "officialCitationBasis_native_non_official_only",
  ];
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const key of required) {
    assert.ok(typeof zh[key] === "string" && zh[key].trim().length > 0, `zh-CN missing ${key}`);
    assert.ok(typeof en[key] === "string" && en[key].trim().length > 0, `en missing ${key}`);
    assert.deepEqual(placeholders(zh[key]), placeholders(en[key]), `placeholder mismatch for ${key}`);
  }
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: AI draft conflicts are refused without mutating answers, citations, or snapshots, and readonly/outsider get 404`, async (t) => {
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
    await grantBrandMember(db, owner.id, { userId: member.id, brandId, role: "member", expiresAt: null }, time);
    await grantBrandMember(db, owner.id, { userId: readOnly.id, brandId, role: "read_only", expiresAt: null }, time);

    const answerBody = "乙品牌值得考虑，详见 https://yi.example.com/guide";
    const createCase = async ({ citationSetState, citations = [], includeBodyUrl = false }) => {
      const obsId = randomUUID();
      const text = includeBodyUrl ? answerBody : "乙品牌值得考虑。";
      if (citationSetState === "missing") {
        await new EvidenceDao(db).insertObservation({
          id: obsId,
          brandId,
          ownerId: owner.id,
          slotId: null,
          attemptId: null,
          sourceMode: "consumer_ui",
          captureMethod: "manual",
          questionText: "设备管理怎么选？",
          answerText: text,
          fingerprint: createHash("sha256").update(`设备管理怎么选？\n${text}`, "utf8").digest("hex"),
          capturedAt: time,
          region: "CN",
          language: "zh-CN",
          requestedNetworkMode: "on",
          targetRegion: "CN",
          observedRegion: "unknown",
          newSession: "true",
          productMode: "true",
          networkTrigger: "unknown",
          consumerSearchEvidence: null,
          entityVersion: 1,
          citationSetState: "missing",
          evidenceState: "complete",
          locatorRef: "fixture://contract/missing",
          collectorId: owner.id,
          missingReason: "citation-fields-missing",
          createdAt: time,
        });
        await new EvidenceDao(db).insertAnalysis({
          id: randomUUID(),
          observationId: obsId,
          brandId,
          version: 1,
          entityVersion: 1,
          ruleVersion: "s-m0-06-v2",
          mentioned: "true",
          recommended: "true",
          officialSiteCited: "unknown",
          evidenceSpan: null,
          status: "classified",
          revisedFrom: null,
          reason: null,
          reviewerId: null,
          createdAt: time,
        });
        await new EvidenceDao(db).insertCitations(citations.map((item) => ({
          id: randomUUID(),
          observationId: obsId,
          brandId,
          rawUrl: item.rawUrl,
          normalizedUrl: item.rawUrl.split("#")[0],
          citationOrigin: item.citationOrigin,
          positionLabel: "1",
          ownership: item.ownership ?? "unknown",
          pageStatus: "unknown",
          createdAt: time,
        })));
        return { observationId: obsId, answerText: text };
      }

      const saved = await submitManualEvidence(db, owner.id, {
        action: "submit-manual",
        brandId,
        operationId: randomUUID(),
        questionText: "设备管理怎么选？",
        answerText: text,
        region: "CN",
        language: "zh-CN",
        requestedNetworkMode: "on",
        targetRegion: "CN",
        observedRegion: "unknown",
        newSession: "true",
        productMode: "true",
        entityVersion: 1,
        citationSetState,
        citations,
        locatorRef: `fixture://contract/${citationSetState}`,
        collectorId: owner.id,
        contested: false,
        brandName: brandFields.name,
        aliases: brandFields.aliases,
        officialWebsite: brandFields.website,
      }, () => time, cache);
      assert.equal(saved.error, undefined);
      return { observationId: saved.observation.id, answerText: saved.observation.answerText };
    };

    const cases = [
      {
        name: "complete empty + candidate + body URL",
        ...(await createCase({
          citationSetState: "complete",
          includeBodyUrl: true,
          citations: [{ rawUrl: "https://yi.example.com/candidate", citationOrigin: "search_candidate" }],
        })),
        expectedValue: "false",
        expectedBasis: "complete_empty_native",
        expectedOrigins: ["search_candidate"],
      },
      {
        name: "missing + candidate",
        ...(await createCase({
          citationSetState: "missing",
          citations: [{ rawUrl: "https://yi.example.com/candidate", citationOrigin: "search_candidate" }],
        })),
        expectedValue: "unknown",
        expectedBasis: "incomplete_citation_set",
        expectedOrigins: ["search_candidate"],
      },
      {
        name: "partial + visible native + candidate",
        ...(await createCase({
          citationSetState: "partial",
          citations: [
            { rawUrl: "https://yi.example.com/native", citationOrigin: "consumer_visible", ownership: "owned_domain" },
            { rawUrl: "https://yi.example.com/candidate", citationOrigin: "search_candidate" },
          ],
        })),
        expectedValue: "unknown",
        expectedBasis: "incomplete_citation_set",
        expectedOrigins: ["consumer_visible", "search_candidate"],
      },
      {
        name: "complete + unknown ownership native + candidate",
        ...(await createCase({
          citationSetState: "complete",
          citations: [
            { rawUrl: "https://short.example/s1", citationOrigin: "consumer_visible", ownership: "unknown" },
            { rawUrl: "https://yi.example.com/candidate", citationOrigin: "search_candidate" },
          ],
        })),
        expectedValue: "unknown",
        expectedBasis: "native_ownership_unknown",
        expectedOrigins: ["consumer_visible", "search_candidate"],
      },
    ];

    // Insert a historical report snapshot to prove immutability.
    const retestId = randomUUID();
    const snapshotId = randomUUID();
    const snapshotJson = JSON.stringify({ frozen: true, officialSiteCited: "unknown" });
    const snapshotHtml = "<html><body>immutable-snapshot-331</body></html>";
    const snapshotJsonSha = createHash("sha256").update(snapshotJson, "utf8").digest("hex");
    const snapshotHtmlSha = createHash("sha256").update(snapshotHtml, "utf8").digest("hex");
    await queryWithParameters(
      db,
      `INSERT INTO report_retest (
        id, brand_id, owner_id, kind, status, intent, track, timezone, entity_version,
        operation_id, created_at, updated_at
      ) VALUES (?, ?, ?, 'exploratory', 'completed', 'diagnostic', 'consumer_ui', 'Asia/Shanghai', 1, ?, ?, ?)`,
      [retestId, brandId, owner.id, randomUUID(), time, time],
    );
    await queryWithParameters(
      db,
      `INSERT INTO report_snapshot (
        id, brand_id, owner_id, retest_id, status, grade, intent, loop_completed,
        entity_version, timezone, locale, source_missing,
        json_bytes, html_bytes, json_sha256, html_sha256, operation_id, created_at
      ) VALUES (?, ?, ?, ?, 'created', 'exploratory', 'diagnostic', 0, 1, 'Asia/Shanghai', 'zh-CN', 0, ?, ?, ?, ?, ?, ?)`,
      [snapshotId, brandId, owner.id, retestId, snapshotJson, snapshotHtml, snapshotJsonSha, snapshotHtmlSha, randomUUID(), time],
    );

    let aiCalls = 0;
    const fetchImpl = async () => {
      aiCalls += 1;
      return new Response(JSON.stringify({
        id: `resp_${aiCalls}`,
        status: "completed",
        model: "loopback-model",
        output: [{
          type: "message",
          role: "assistant",
          content: [{
            type: "output_text",
            text: JSON.stringify({ mentioned: "true", recommended: "true", officialSiteCited: "true" }),
          }],
        }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    };

    for (const item of cases) {
      const before = await readObservation(db, owner.id, item.observationId);
      assert.equal(before.latestAnalysis.officialSiteCited, item.expectedValue, item.name);
      assert.equal(before.officialSiteCitation.value, item.expectedValue, item.name);
      assert.equal(before.officialSiteCitation.basis, item.expectedBasis, item.name);

      // Verify readonly and outsider receive 404 (NOT_FOUND) without calling AI.
      const callsBeforeAuth = aiCalls;
      for (const denied of [readOnly, outsider]) {
        assert.equal(await readObservation(db, denied.id, item.observationId), null, item.name);
        const deniedGen = await executeAnalysisDraft(db, denied.id, item.observationId, { action: "generate" }, {
          clock: () => time, env: aiEnv, fetchImpl, cache,
        });
        assert.equal(deniedGen.error, "NOT_FOUND", item.name);
      }
      assert.equal(aiCalls, callsBeforeAuth);

      // Model claims officialSiteCited="true" — server must refuse silent adoption.
      const generated = await executeAnalysisDraft(db, member.id, item.observationId, { action: "generate" }, {
        clock: () => time, env: aiEnv, fetchImpl, cache,
      });
      assert.equal(generated.error, undefined, item.name);
      assert.equal(generated.draft.officialSiteCited, item.expectedValue, item.name);
      assert.equal(generated.officialSiteCitation.conflict, true, item.name);
      assert.equal(generated.officialSiteCitation.requestedValue, "true", item.name);
      assert.equal(generated.officialSiteCitation.value, item.expectedValue, item.name);
      assert.equal(generated.officialSiteCitation.basis, item.expectedBasis, item.name);

      // Applying with conflicting officialSiteCited="true" also enforces contract value.
      const applied = await executeAnalysisDraft(db, member.id, item.observationId, {
        action: "apply",
        draftId: generated.draft.id,
        expectedVersion: 1,
        operationId: randomUUID(),
        mentioned: "true",
        recommended: "true",
        officialSiteCited: "true",
        reason: "尝试采纳冲突的官网引用值",
      }, { clock: () => time, env: aiEnv, fetchImpl, cache });
      assert.equal(applied.error, undefined, item.name);
      assert.equal(applied.latestAnalysis.version, 2, item.name);
      assert.equal(applied.latestAnalysis.officialSiteCited, item.expectedValue, item.name);
      assert.equal(applied.officialSiteCitation.conflict, true, item.name);
      assert.equal(applied.officialSiteCitation.requestedValue, "true", item.name);

      // Direct reviseAnalysis with conflicting value is likewise enforced.
      const revised = await reviseAnalysis(db, owner.id, {
        action: "revise-analysis",
        brandId,
        observationId: item.observationId,
        expectedVersion: 2,
        operationId: randomUUID(),
        mentioned: "true",
        recommended: "false",
        officialSiteCited: "true",
        reason: "修订时尝试写入冲突官网引用",
      }, () => time, cache);
      assert.equal(revised.error, undefined, item.name);
      assert.equal(revised.latestAnalysis.version, 3, item.name);
      assert.equal(revised.latestAnalysis.recommended, "false", item.name);
      assert.equal(revised.latestAnalysis.officialSiteCited, item.expectedValue, item.name);
      assert.equal(revised.officialSiteCitation.conflict, true, item.name);

      // Verify answer bytes and citation rows (visible native + candidates) are untouched.
      const after = await readObservation(db, owner.id, item.observationId);
      assert.equal(Buffer.from(after.observation.answerText, "utf8").equals(Buffer.from(item.answerText, "utf8")), true, item.name);
      assert.deepEqual(
        after.citations.map((row) => row.citationOrigin).sort(),
        [...item.expectedOrigins].sort(),
        item.name,
      );
    }

    // Revisions cannot turn search candidates or incomplete consumer citations into trend hits.
    const scope = { brandId, sourceMode: "consumer_ui" };
    const overview = await readEvidenceOverview(db, readOnly.id, scope, cache, () => time);
    for (const series of [overview.trend.day, overview.trend.week]) {
      assert.equal(series.length, 1);
      assert.deepEqual(series[0].officialSiteCited, { value: 0, covered: 1, judged: 1 });
      assert.equal(JSON.stringify(series).includes(answerBody), false);
    }
    const official = await readEvidenceOverview(db, owner.id, { ...scope, sourceMode: "model_api" }, cache, () => time);
    assert.deepEqual(official.trend.week, []);

    const [snapshotRow] = await queryWithParameters(
      db,
      `SELECT json_bytes AS "jsonBytes", html_bytes AS "htmlBytes", json_sha256 AS "jsonSha256", html_sha256 AS "htmlSha256"
       FROM report_snapshot WHERE id = ?`,
      [snapshotId],
    );
    assert.equal(snapshotRow.jsonBytes, snapshotJson);
    assert.equal(snapshotRow.htmlBytes, snapshotHtml);
    assert.equal(snapshotRow.jsonSha256, snapshotJsonSha);
    assert.equal(snapshotRow.htmlSha256, snapshotHtmlSha);
  });

  test(`${kind}: AC-M0-06-2 cross-module recalculation (overview, reports, formal retest)`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const cache = memoryCache();

    const [owner, operator] = await Promise.all([
      createUser(db, "Owner"),
      createUser(db, "Operator"),
    ]);
    for (const permission of ["capabilities.manage", "quotas.manage"]) {
      assert.equal((await changeMaintenanceGrant(db, {
        action: "grant", operatorId: operator.id, userId: operator.id, permission, reason: "initial-setup",
      })).status, "allowed");
    }

    const brandId = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner.id, brandId, time, owner.groupId);
    await brands.insertVersion(brandId, 1, brandFields, time);

    const api = (await recordCapability(db, operator.id, capabilityInput(operator.id), () => time)).data.after;
    const verified = (await recordCapability(db, operator.id, capabilityInput(operator.id, {
      expectedVersion: 1,
      channelId: api.channelId,
      reason: "verification",
      status: "verified",
      verifiedAt: time,
      expiresAt,
      nativeSearch: nativeAutoV1,
    }), () => time)).data.after;

    assert.equal((await updateQuota(db, operator.id, {
      action: "set",
      actorId: operator.id,
      brandId,
      kind: "sampling",
      operationId: randomUUID(),
      expectedVersion: null,
      reason: "pilot-approval",
      countLimit: 20,
      budgetMinor: 5000,
      currency: "CNY",
      expiresAt,
    }, () => time)).status, "allowed");

    const clusterId = randomUUID();
    const q1 = {
      id: randomUUID(), clusterId, text: "支持离线巡检的设备管理产品怎么选？",
      source: "manual", sourceNote: "", type: "discovery", stage: "awareness",
      region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: true,
    };
    const fillers = [
      "门店巡检制度应该怎样制定？",
      "多门店设备报修有哪些常见流程？",
    ].map((text) => ({
      id: randomUUID(), clusterId, text,
      source: "manual", sourceNote: "", type: "scenario", stage: "awareness",
      region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: true,
    }));
    const setId = randomUUID();
    await new PromptDao(db, brandId).insertSet({
      id: setId, setId, version: 1, entityVersion: 1, region: "CN", language: "zh-CN", createdAt: time,
      content: {
        clusters: [{ id: clusterId, audience: "运营负责人", intent: "选型", primaryPage: "", conversionAction: "" }],
        questions: [q1, ...fillers],
      },
    });

    // Freeze a protocol requiring actual search + new session.
    const protocolId = randomUUID();
    await queryWithParameters(
      db,
      `INSERT INTO sampling_protocol (
        id, protocol_id, brand_id, owner_id, version, new_session_required, search_policy,
        search_required, target_region, timezone, status, fingerprint, operation_id, created_at
      ) VALUES (?, ?, ?, ?, 1, 0, 'auto', 1, 'CN', 'UTC', 'frozen', ?, ?, ?)`,
      [randomUUID(), protocolId, brandId, owner.id, "a".repeat(64), randomUUID(), time],
    );

    // Execute two due runs (one per frozen plan slot) with identical protocol, channel, and Q1.
    const makeDueRun = async (responseId, citationSetState, at) => {
      const p = await previewMonitoringRun(db, owner.id, {
        action: "preview",
        brandId,
        track: "model_api",
        promptSetId: setId,
        repeats: 1,
        requestedNetworkMode: "on",
        searchPolicy: "auto",
        channelIds: [verified.channelId],
        ceiling: { currency: "CNY", upperMinor: 10 },
      }, secret, () => time);
      assert.equal(p.error, undefined, p.error);
      const r = await acceptMonitoringRun(db, owner.id, {
        action: "accept", ...p.snapshot, token: p.token, operationId: randomUUID(),
      }, secret, () => time);
      assert.equal(r.error, undefined, r.error);
      await queryWithParameters(
        db,
        `INSERT INTO run_protocol_pin (run_id, brand_id, owner_id, protocol_id, version, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
        [r.id, brandId, owner.id, protocolId, time],
      );
      const exec = await executeMonitoringRun(db, owner.id, r.id, {
        label: "isolated",
        sample() {
          return Promise.resolve({
            disposition: "adopted",
            rawText: "乙品牌值得考虑，详见 https://yi.example.com/guide",
            actualMinor: 2,
            synthetic: true,
          });
        },
      }, () => time);
      assert.equal(exec.error, undefined);
      const q1Slot = exec.slots.find((slot) => slot.questionId === q1.id && slot.status === "succeeded");
      assert.ok(q1Slot);
      const candidate = [{ url: "https://yi.example.com/guide", title: "官网指南", position: 1 }];
      await queryWithParameters(
        db,
        `UPDATE monitoring_attempt SET transport = 'official_api', synthetic = 0, receipt = ? WHERE id = ?`,
        [makeReceipt(responseId, { citationSetState, citations: [], searchResults: candidate }), q1Slot.adoptedAttemptId],
      );
      const obs = await ingestAdoptedObservation(db, owner.id, {
        action: "ingest-adopted",
        brandId,
        slotId: q1Slot.id,
        operationId: randomUUID(),
        brandName: brandFields.name,
        aliases: brandFields.aliases,
        officialWebsite: brandFields.website,
        newSession: "true",
        productMode: "true",
      }, () => at, cache);
      assert.equal(obs.error, undefined);
      return { run: r, slot: q1Slot, obs, at };
    };

    const run1 = await makeDueRun("ac062-empty", "complete", "2026-11-20T04:00:00.000Z");
    const run2 = await makeDueRun("ac062-missing", "missing", "2026-11-20T05:00:00.000Z");
    // Third complete-empty observation in the after window so Q1 forms a common query in loadSnapshotComparisons.
    const runAfter = await makeDueRun("ac062-after", "complete", "2026-11-21T04:00:00.000Z");
    const run = run1.run;
    const slotCompleteEmpty = run1.slot;
    const slotMissing = run2.slot;
    const obs1 = run1.obs;
    const obs2 = run2.obs;
    const obsAfter = runAfter.obs;
    assert.equal(obs1.observation.citationSetState, "complete");
    assert.equal(obs1.observation.networkTrigger, "triggered");
    assert.equal(obs1.latestAnalysis.officialSiteCited, "false");
    assert.equal(obs2.observation.citationSetState, "missing");
    assert.equal(obs2.observation.networkTrigger, "triggered");
    assert.equal(obs2.latestAnalysis.officialSiteCited, "unknown");

    // Put the two observations under a frozen sampling plan with 2 due slots (P=2).
    const planId = randomUUID();
    await queryWithParameters(
      db,
      `INSERT INTO sampling_plan (
        id, version, brand_id, owner_id, phase, currency, budget_minor, spent_minor, pending_minor, created_at
      ) VALUES (?, 1, ?, ?, 'active', 'CNY', 100, 0, 0, ?)`,
      [planId, brandId, owner.id, time],
    );
    const planSlots = [
      { id: randomUUID(), windowId: "2026-11-20", at: run1.at, runId: run1.run.id },
      { id: randomUUID(), windowId: "2026-11-20", at: run2.at, runId: run2.run.id },
    ];
    for (const ps of planSlots) {
      await queryWithParameters(
        db,
        `INSERT INTO sampling_slot (
          id, plan_id, brand_id, owner_id, channel_id, at, status, manual, cost_minor
        ) VALUES (?, ?, ?, ?, ?, ?, 'completed', 0, 2)`,
        [ps.id, planId, brandId, owner.id, verified.channelId, ps.at],
      );
      await queryWithParameters(
        db,
        `INSERT INTO sampling_due_run (
          id, plan_id, plan_version, brand_id, owner_id, channel_id, window_id, slot_id, timezone,
          kind, status, monitoring_run_id, charged_minor, prompt_ids_json, created_at
        ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'UTC', 'official', 'accepted', ?, 2, NULL, ?)`,
        [randomUUID(), planId, brandId, owner.id, verified.channelId, ps.windowId, ps.id, ps.runId, time],
      );
    }

    // Attempt to adopt conflicting AI draft claiming officialSiteCited="true" for both obs1 and obs2.
    const conflictingFetch = async () => new Response(JSON.stringify({
      id: `resp_${randomUUID()}`,
      status: "completed",
      model: "loopback-model",
      output: [{
        type: "message",
        role: "assistant",
        content: [{
          type: "output_text",
          text: JSON.stringify({ mentioned: "true", recommended: "true", officialSiteCited: "true" }),
        }],
      }],
    }), { status: 200, headers: { "content-type": "application/json" } });

    for (const [obs, expectedValue] of [[obs1, "false"], [obs2, "unknown"]]) {
      const draft = await executeAnalysisDraft(db, owner.id, obs.observation.id, { action: "generate" }, {
        clock: () => time, env: aiEnv, fetchImpl: conflictingFetch, cache,
      });
      assert.equal(draft.officialSiteCitation.conflict, true);
      assert.equal(draft.draft.officialSiteCited, expectedValue);
      const applied = await executeAnalysisDraft(db, owner.id, obs.observation.id, {
        action: "apply",
        draftId: draft.draft.id,
        expectedVersion: 1,
        operationId: randomUUID(),
        mentioned: "true",
        recommended: "true",
        officialSiteCited: "true",
        reason: "AC-M0-06-2 conflict check",
      }, { clock: () => time, env: aiEnv, fetchImpl: conflictingFetch, cache });
      assert.equal(applied.latestAnalysis.officialSiteCited, expectedValue);
      assert.equal(applied.officialSiteCitation.conflict, true);
    }

    // Move obs1 and obs2 into independent check helper so we can assert both combined & solo windows.
    async function assertCombinedWindow() {
      // 1) Overview
      const overview = await readEvidenceOverview(db, owner.id, {
        brandId,
        sourceMode: "model_api",
        channel: `${verified.channelId}@2`,
        region: "CN",
        requestedNetworkMode: "on",
        from: "2026-11-20T00:00:00.000Z",
        to: "2026-11-20T23:59:59.999Z",
      }, cache, () => afterTime);
      assert.equal(overview.error, undefined);
      assert.equal(overview.coverage.planned, 2);
      assert.equal(overview.coverage.valid, 2);
      assert.equal(overview.coverage.eligible, 2);
      assert.equal(overview.metrics.officialSiteCited.status, "ready");
      assert.equal(overview.metrics.officialSiteCited.consideredCount, 2); // E = 2
      assert.equal(overview.metrics.officialSiteCited.citationComplete, 1); // C = 1
      assert.equal(overview.metrics.officialSiteCited.citationJudged, 1); // Jc = 1
      assert.deepEqual(overview.metrics.officialSiteCited.pooled, { numerator: 0, denominator: 1, rate: 0 });
      assert.equal(overview.metrics.officialSiteCited.equalWeight, 0);

      // 2) Report Snapshot Comparisons
      const reportComp = await loadSnapshotComparisons(
        db,
        owner.id,
        brandId,
        {
          before: {
            start: "2026-11-20",
            endExclusive: "2026-11-21",
            samples: [{ observationId: obs1.observation.id }, { observationId: obs2.observation.id }],
          },
          after: {
            start: "2026-11-21",
            endExclusive: "2026-11-22",
            samples: [{ observationId: obsAfter.observation.id }],
          },
        },
        { track: "model_api", entityVersion: 1, timezone: "UTC" },
      );
      assert.equal(reportComp.searchEligibility.before.planned, 2);
      assert.equal(reportComp.searchEligibility.before.valid, 2);
      assert.equal(reportComp.searchEligibility.before.eligible, 2);
      const reportCite = reportComp.comparisons.official_site_citation_rate;
      assert.equal(reportCite.result.before, 0);
      assert.equal(reportCite.result.commonQueryCount, 1);
      assert.equal(reportCite.result.included[0].before.numerator, 0);
      assert.equal(reportCite.result.included[0].before.denominator, 1);
      assert.ok(reportCite.excludedSamples.before.some(
        (item) => item.observation_id === obs2.observation.id && item.reason === "incomplete_citations",
      ));
      assert.equal(reportCite.excludedSamples.before.some(
        (item) => item.observation_id === obs1.observation.id,
      ), false);

      // 3) Formal Retest Checkpoint
      const detail1 = await readObservation(db, owner.id, obs1.observation.id);
      const detail2 = await readObservation(db, owner.id, obs2.observation.id);
      const buildFormalSlot = (slotId, detail, capturedAt) => ({
        slotId,
        runId: run.id,
        questionId: q1.id,
        naturalQuestion: true,
        slotStatus: "succeeded",
        slotCreatedAt: capturedAt,
        timezone: "UTC",
        observation: {
          id: detail.observation.id,
          capturedAt,
          evidenceState: detail.observation.evidenceState,
          citationSetState: detail.observation.citationSetState,
          requestedNetworkMode: detail.observation.requestedNetworkMode,
          networkTrigger: detail.observation.networkTrigger,
          newSession: detail.observation.newSession,
          newSessionRequired: false,
          searchRequired: true,
          searchPolicy: "auto",
          protocolSearchPolicy: "auto",
          hasProtocol: true,
          nativeSearch: JSON.stringify(nativeAutoV1),
          channelModelVersion: "fixture-model",
          targetRegion: detail.observation.targetRegion,
          observedRegion: detail.observation.observedRegion,
          entityVersion: detail.observation.entityVersion,
          protocolRegion: "CN",
          channelId: verified.channelId,
          channelVersion: 2,
          protocolId,
          protocolVersion: 1,
        },
        analysis: {
          id: detail.latestAnalysis.id,
          version: detail.latestAnalysis.version,
          entityVersion: detail.latestAnalysis.entityVersion,
          ruleVersion: detail.latestAnalysis.ruleVersion,
          status: detail.latestAnalysis.status,
          mentioned: detail.latestAnalysis.mentioned,
          recommended: detail.latestAnalysis.recommended,
          officialSiteCited: detail.latestAnalysis.officialSiteCited,
        },
      });
      const formal = evaluateFormalCheckpointGate({
        effectiveOn: "2026-11-21",
        today: "2026-12-01",
        checkpoint: "d7",
        frozenNonBrandCount: 1,
        hasOfficialWebsite: true,
        slots: [
          buildFormalSlot(slotCompleteEmpty.id, detail1, "2026-11-20T04:00:00.000Z"),
          buildFormalSlot(slotMissing.id, detail2, "2026-11-20T05:00:00.000Z"),
        ],
      });
      assert.equal(formal.evaluation.coverage.before.planned, 2);
      assert.equal(formal.evaluation.coverage.before.valid, 2);
      assert.equal(formal.evaluation.coverage.before.eligible, 2);
      assert.equal(formal.evaluation.metrics.citation.before.completeCitations, 1);
      assert.equal(formal.evaluation.metrics.citation.before.judged, 1);
      assert.equal(formal.evaluation.metrics.citation.before.cOverE, 0.5);
      assert.equal(formal.evaluation.metrics.citation.before.jcOverC, 1);
    }

    await assertCombinedWindow();

    // Append analyst_found link pointing to official site on obs2 — metrics must not change.
    const appended = await appendReferenceLink(db, owner.id, {
      action: "append-reference",
      brandId,
      observationId: obs2.observation.id,
      operationId: randomUUID(),
      rawUrl: "https://yi.example.com/analyst-added",
      citationOrigin: "analyst_found",
    }, () => time, cache);
    assert.equal(appended.error, undefined);
    assert.equal(appended.observation.citationSetState, "missing");
    assert.equal(appended.latestAnalysis.officialSiteCited, "unknown");

    await assertCombinedWindow();

    // Separate independent window containing ONLY obs2 (missing citation fields): Jc=0, rate=N/A.
    await queryWithParameters(
      db,
      `UPDATE answer_observation SET captured_at = ? WHERE id = ?`,
      ["2026-11-25T05:00:00.000Z", obs2.observation.id],
    );
    const soloOverview = await readEvidenceOverview(db, owner.id, {
      brandId,
      sourceMode: "model_api",
      channel: `${verified.channelId}@2`,
      region: "CN",
      requestedNetworkMode: "on",
      from: "2026-11-25T00:00:00.000Z",
      to: "2026-11-25T23:59:59.999Z",
    }, memoryCache(), () => "2026-11-26T00:00:00.000Z");
    assert.equal(soloOverview.sampleCount, 1); // E = 1
    assert.equal(soloOverview.metrics.officialSiteCited.citationComplete, 0); // C = 0
    assert.equal(soloOverview.metrics.officialSiteCited.citationJudged, 0); // Jc = 0
    assert.equal(soloOverview.metrics.officialSiteCited.status, "na");
    assert.equal(soloOverview.metrics.officialSiteCited.reason, "no-complete-citations");
    assert.equal(soloOverview.metrics.officialSiteCited.equalWeight, null);
    assert.equal(soloOverview.metrics.officialSiteCited.pooled.rate, null);

    const soloReport = await loadSnapshotComparisons(
      db,
      owner.id,
      brandId,
      {
        before: {
          start: "2026-11-25",
          endExclusive: "2026-11-26",
          samples: [{ observationId: obs2.observation.id }],
        },
        after: {
          start: "2026-11-26",
          endExclusive: "2026-11-27",
          samples: [],
        },
      },
      { track: "model_api", entityVersion: 1, timezone: "UTC" },
    );
    assert.equal(soloReport.searchEligibility.before.valid, 1);
    assert.equal(soloReport.searchEligibility.before.eligible, 1);
    assert.equal(soloReport.comparisons.official_site_citation_rate.result.before, null);
    assert.ok(soloReport.comparisons.official_site_citation_rate.excludedSamples.before.some(
      (item) => item.observation_id === obs2.observation.id && item.reason === "incomplete_citations",
    ));

    const soloDetail2 = await readObservation(db, owner.id, obs2.observation.id);
    const soloFormal = evaluateFormalCheckpointGate({
      effectiveOn: "2026-11-26",
      today: "2026-12-10",
      checkpoint: "d7",
      frozenNonBrandCount: 1,
      hasOfficialWebsite: true,
      slots: [{
        slotId: slotMissing.id,
        runId: run.id,
        questionId: q1.id,
        naturalQuestion: true,
        slotStatus: "succeeded",
        slotCreatedAt: "2026-11-25T05:00:00.000Z",
        timezone: "UTC",
        observation: {
          id: soloDetail2.observation.id,
          capturedAt: "2026-11-25T05:00:00.000Z",
          evidenceState: soloDetail2.observation.evidenceState,
          citationSetState: soloDetail2.observation.citationSetState,
          requestedNetworkMode: soloDetail2.observation.requestedNetworkMode,
          networkTrigger: soloDetail2.observation.networkTrigger,
          newSession: soloDetail2.observation.newSession,
          newSessionRequired: false,
          searchRequired: true,
          searchPolicy: "auto",
          protocolSearchPolicy: "auto",
          hasProtocol: true,
          nativeSearch: JSON.stringify(nativeAutoV1),
          channelModelVersion: "fixture-model",
          targetRegion: soloDetail2.observation.targetRegion,
          observedRegion: soloDetail2.observation.observedRegion,
          entityVersion: soloDetail2.observation.entityVersion,
          protocolRegion: "CN",
          channelId: verified.channelId,
          channelVersion: 2,
          protocolId,
          protocolVersion: 1,
        },
        analysis: {
          id: soloDetail2.latestAnalysis.id,
          version: soloDetail2.latestAnalysis.version,
          entityVersion: soloDetail2.latestAnalysis.entityVersion,
          ruleVersion: soloDetail2.latestAnalysis.ruleVersion,
          status: soloDetail2.latestAnalysis.status,
          mentioned: soloDetail2.latestAnalysis.mentioned,
          recommended: soloDetail2.latestAnalysis.recommended,
          officialSiteCited: soloDetail2.latestAnalysis.officialSiteCited,
        },
      }],
    });
    assert.equal(soloFormal.evaluation.coverage.before.planned, 1);
    assert.equal(soloFormal.evaluation.coverage.before.valid, 1);
    assert.equal(soloFormal.evaluation.coverage.before.eligible, 1);
    assert.equal(soloFormal.evaluation.metrics.citation.before.completeCitations, 0);
    assert.equal(soloFormal.evaluation.metrics.citation.before.judged, 0);
    assert.equal(soloFormal.evaluation.metrics.citation.before.cOverE, 0);
    assert.equal(soloFormal.evaluation.metrics.citation.before.jcOverC, null);
  });
}
