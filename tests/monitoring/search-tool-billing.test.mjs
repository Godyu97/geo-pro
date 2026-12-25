import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { recordCapability } from "../../src/features/capabilities/commands.ts";
import { changeMaintenanceGrant } from "../../src/features/maintenance/core.ts";
import { acceptMonitoringRun, previewMonitoringRun, readRunForViewer } from "../../src/features/monitoring/commands.ts";
import { executeMonitoringRun } from "../../src/features/monitoring/execution.ts";
import { createOfficialSamplingPort } from "../../src/features/monitoring/official-port.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { updateQuota } from "../../src/features/quotas/commands.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { interpretOfficialPayload, officialPriceTableSchema } from "../../src/lib/ai/official-sampling.ts";
import {
  evaluateSearchToolCeiling,
  resolveEffectiveSearchPricing,
  searchPricingBlocker,
  searchToolPricingSchema,
} from "../../src/lib/ai/search-pricing.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { migrateThrough, structure, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-12-26T00:00:00.000Z";
const expiresAt = "2027-01-25T00:00:00.000Z";
const secret = "search-billing-test-secret-value-123";
const apiKey = "loopback-billing-key";
const clock = () => time;

const brandFields = {
  name: "计费测试品牌",
  description: "Search tool billing contract fixture",
  website: "https://billing.example",
  aliases: [],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

// 1_000_000 input + 2_000_000 output minor/million => 1 in + 1 out = 1 + 2 = 3 minor.
const basePriceTable = {
  version: "table-v1",
  currency: "CNY",
  models: {
    "fixture-model": { inputMinorPerMillion: 1_000_000, outputMinorPerMillion: 2_000_000 },
  },
};

function previousTag(kind) {
  const journal = JSON.parse(
    readFileSync(kind === "sqlite" ? "drizzle/sqlite/meta/_journal.json" : "drizzle/meta/_journal.json", "utf8"),
  );
  return journal.entries.at(-2).tag;
}

async function createAccount(db, emailPrefix = "user") {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, `Synthetic ${emailPrefix}`, `${emailPrefix}-${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

function makeQuestions() {
  const clusterId = randomUUID();
  return {
    clusters: [{ id: clusterId, audience: "买家", intent: "选型", primaryPage: "", conversionAction: "" }],
    questions: [
      "Q1 支持离线巡检的产品有哪些",
      "Q2 多站点运维怎么选设备工具",
      "Q3 预算有限时该重点比较哪些指标",
    ].map((text) => ({
      id: randomUUID(),
      clusterId,
      text,
      source: "manual",
      sourceNote: "",
      type: "discovery",
      stage: "awareness",
      region: "CN",
      language: "zh-CN",
      status: "confirmed",
      acceptSimilar: false,
      primary: true,
    })),
  };
}

function makeCapabilityInput(actorId, overrides = {}) {
  return {
    action: "record",
    actorId,
    operationId: randomUUID(),
    expectedVersion: null,
    channelId: null,
    vendorId: "fixture-ai",
    kind: "model_api",
    reason: "initial-record",
    status: "candidate",
    displayName: "Fixture Search API",
    productEntry: "official-responses",
    mode: "official-api",
    modelVersion: "fixture-model",
    availability: "loopback",
    searchRequired: 0,
    citationCapability: "complete",
    regionTarget: "CN",
    regionActual: "unknown",
    limitsSummary: "Loopback only",
    sopSummary: "No credentials",
    verifiedAt: null,
    expiresAt: null,
    publicVisible: 0,
    ...overrides,
  };
}

async function createVerifiedSearchChannel(db, operator, searchPricing, extra = {}) {
  const created = await recordCapability(db, operator, makeCapabilityInput(operator), clock);
  assert.equal(created.status, "allowed");
  assert.equal(created.data.error, undefined);
  const channelId = created.data.after.channelId;
  const verified = await recordCapability(db, operator, makeCapabilityInput(operator, {
    expectedVersion: 1,
    channelId,
    reason: "verification",
    status: "verified",
    verifiedAt: time,
    expiresAt,
    nativeSearch: { tool: "web_search", version: "1", forced: true, includeSources: true },
    ...(searchPricing ? { searchPricing } : {}),
    ...extra,
  }), clock);
  assert.equal(verified.status, "allowed");
  assert.equal(verified.data.error, undefined, verified.data.error);
  return verified.data.after;
}

async function listen(handler) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        body = null;
      }
      requests.push({ url: req.url, body });
      handler(req, res, body);
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address();
  return {
    requests,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function multiSearchPayload(overrides = {}) {
  const citations = [1, 2, 3, 4, 5].map((index) => ({
    type: "url_citation",
    url: `https://source.example/doc-${index}`,
    title: `Doc ${index}`,
  }));
  return {
    id: `resp-${randomUUID().slice(0, 8)}`,
    status: "completed",
    model: "fixture-model",
    output: [
      { type: "web_search_call", id: "ws_1", status: "completed", action: { type: "search", queries: ["离线巡检 A", "离线巡检 B"] } },
      { type: "web_search_call", id: "ws_2", status: "completed", action: { type: "search", queries: ["设备管理对比"] } },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "这是一条包含五条原生引用的回答。", annotations: citations }] },
    ],
    usage: {
      input_tokens: 1,
      output_tokens: 1,
      total_tokens: 2,
      tool_usage: { web_search: 2 },
    },
    ...overrides,
  };
}

test("searchToolPricingSchema prevents double-counting and validates bounds", () => {
  assert.equal(searchToolPricingSchema.safeParse({
    priceVersion: "p-v1", currency: "CNY", billingMode: "included", unitMinor: 5,
    retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2,
  }).success, false);
  assert.equal(searchToolPricingSchema.safeParse({
    priceVersion: "p-v1", currency: "CNY", billingMode: "per_call", unitMinor: 10,
    retrievalIncluded: true, retrievalMinorPerCall: 2, maxToolCalls: 2,
  }).success, false);
  assert.equal(officialPriceTableSchema.safeParse({
    version: "t-v2",
    currency: "CNY",
    models: {
      "fixture-model": {
        inputMinorPerMillion: 100,
        outputMinorPerMillion: 200,
        searchTool: {
          priceVersion: "search-v2", currency: "CNY", billingMode: "per_call", unitMinor: 15,
          retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 3,
        },
      },
    },
  }).success, true);

  const conflict = resolveEffectiveSearchPricing(
    { priceVersion: "a", currency: "CNY", billingMode: "per_call", unitMinor: 10, retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: null },
    { priceVersion: "b", currency: "CNY", billingMode: "per_call", unitMinor: 10, retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: null },
  );
  assert.equal(conflict.conflict, true);
  assert.equal(searchPricingBlocker([{ pricingConflict: true }], "auto", { currency: "CNY", upperMinor: 100 })?.issue, "PRICING_CONFLICT");

  assert.equal(evaluateSearchToolCeiling({
    searchPolicy: "auto",
    pricing: { priceVersion: "v1", currency: "CNY", billingMode: "per_query", unitMinor: 5, retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 3, maxBilledUnitsPerRequest: null },
    ceiling: { currency: "CNY", upperMinor: 100 },
  }).issue, "MISSING_MAX_BILLED_UNITS");
  assert.equal(evaluateSearchToolCeiling({
    searchPolicy: "off",
    pricing: { priceVersion: "v1", currency: "CNY", billingMode: "tiered", unitMinor: 5, retrievalIncluded: false, retrievalMinorPerCall: 0, maxToolCalls: null, maxBilledUnitsPerRequest: null },
    ceiling: { currency: "CNY", upperMinor: 100 },
  }).trusted, true);
});

test("interpretOfficialPayload separates billing units, visible queries and citations, and fails closed on missing/excess usage", () => {
  const perCallPricing = {
    priceVersion: "pc-v1", currency: "CNY", billingMode: "per_call", unitMinor: 10,
    retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: null,
  };
  const perCallWithRetrieval = {
    priceVersion: "pcr-v1", currency: "CNY", billingMode: "per_call", unitMinor: 10,
    retrievalIncluded: false, retrievalMinorPerCall: 4, maxToolCalls: 2, maxBilledUnitsPerRequest: null,
  };
  const includedPricing = {
    priceVersion: "inc-v1", currency: "CNY", billingMode: "included", unitMinor: 0,
    retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 3, maxBilledUnitsPerRequest: null,
  };
  const perQueryPricing = {
    priceVersion: "pq-v1", currency: "CNY", billingMode: "per_query", unitMinor: 5,
    retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: 4,
  };

  // Multi-search: 2 calls, 3 visible queries, 5 citations => model 3 + tool 2*10=20 => 23 minor.
  const s1 = interpretOfficialPayload({
    httpStatus: 200,
    payload: multiSearchPayload(),
    searchPolicy: "auto",
    searchPricing: perCallPricing,
    requestedModel: "fixture-model",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable: basePriceTable,
    currency: "CNY",
    upperMinor: 100,
  });
  assert.equal(s1.disposition, "adopted");
  assert.equal(s1.actualMinor, 23);
  assert.equal(s1.costBreakdown.modelCostMinor, 3);
  assert.equal(s1.costBreakdown.toolCostMinor, 20);
  assert.equal(s1.costBreakdown.retrievalCostMinor, 0);
  assert.equal(s1.costBreakdown.toolBilledUnits, 2);
  assert.equal(s1.costBreakdown.visibleQueryCount, 3);
  assert.equal(s1.costBreakdown.nativeCitationCount, 5);
  assert.equal(s1.costBreakdown.priceVersion, "pc-v1");
  assert.equal(s1.costBreakdown.toolUsageSource, "usage");

  // Extra retrieval fee: model 3 + tool 20 + retrieval 2*4=8 => 31 minor.
  const s2 = interpretOfficialPayload({
    httpStatus: 200,
    payload: multiSearchPayload(),
    searchPolicy: "auto",
    searchPricing: perCallWithRetrieval,
    requestedModel: "fixture-model",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable: basePriceTable,
    currency: "CNY",
    upperMinor: 100,
  });
  assert.equal(s2.disposition, "adopted");
  assert.equal(s2.actualMinor, 31);
  assert.equal(s2.costBreakdown.retrievalCostMinor, 8);

  // Included billing: 0 extra tool fee, no double-counting.
  const s3 = interpretOfficialPayload({
    httpStatus: 200,
    payload: multiSearchPayload(),
    searchPolicy: "auto",
    searchPricing: includedPricing,
    requestedModel: "fixture-model",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable: basePriceTable,
    currency: "CNY",
    upperMinor: 100,
  });
  assert.equal(s3.disposition, "adopted");
  assert.equal(s3.actualMinor, 3);
  assert.equal(s3.costBreakdown.toolCostMinor, 0);

  // Per-query with explicit query usage (separate from call count) succeeds: 3 + 3*5 = 18.
  const s4 = interpretOfficialPayload({
    httpStatus: 200,
    payload: multiSearchPayload({
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, tool_usage: { web_search: 2, search_queries: 3 } },
    }),
    searchPolicy: "auto",
    searchPricing: perQueryPricing,
    requestedModel: "fixture-model",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable: basePriceTable,
    currency: "CNY",
    upperMinor: 100,
  });
  assert.equal(s4.disposition, "adopted");
  assert.equal(s4.actualMinor, 18);
  assert.equal(s4.costBreakdown.toolBilledUnits, 3);
  assert.equal(s4.costBreakdown.toolCostMinor, 15);

  // Per-query WITHOUT explicit billed query usage fails closed (does NOT infer from visible queries or citations!).
  const s5 = interpretOfficialPayload({
    httpStatus: 200,
    payload: multiSearchPayload({
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    }),
    searchPolicy: "auto",
    searchPricing: perQueryPricing,
    requestedModel: "fixture-model",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable: basePriceTable,
    currency: "CNY",
    upperMinor: 100,
  });
  assert.equal(s5.disposition, "unknown");
  assert.equal(s5.reconciliationRequired, true);
  assert.equal(s5.actualMinor, null);
  assert.equal(s5.costState, "unknown");
  assert.equal(s5.costBreakdown.toolBilledUnits, null);
  assert.equal(s5.costBreakdown.visibleQueryCount, 3);
  assert.equal(s5.costBreakdown.nativeCitationCount, 5);

  // Per-call with missing tool usage and no completed actions fails closed (does NOT write 0!).
  const s6 = interpretOfficialPayload({
    httpStatus: 200,
    payload: {
      id: "resp-missing-usage",
      status: "completed",
      model: "fixture-model",
      output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "无动作且无工具用量的回答。", annotations: [] }] }],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    },
    searchPolicy: "auto",
    searchPricing: perCallPricing,
    requestedModel: "fixture-model",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable: basePriceTable,
    currency: "CNY",
    upperMinor: 100,
  });
  assert.equal(s6.disposition, "unknown");
  assert.equal(s6.actualMinor, null);
  assert.equal(s6.costState, "unknown");
  assert.equal(s6.costBreakdown.toolCostMinor, null);

  // Tool calls exceeding maxToolCalls fails closed into reconciliation_required.
  const s7 = interpretOfficialPayload({
    httpStatus: 200,
    payload: multiSearchPayload({
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, tool_usage: { web_search: 3 } },
    }),
    searchPolicy: "auto",
    searchPricing: perCallPricing,
    requestedModel: "fixture-model",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable: basePriceTable,
    currency: "CNY",
    upperMinor: 100,
  });
  assert.equal(s7.disposition, "unknown");
  assert.equal(s7.reconciliationRequired, true);
  assert.equal(s7.actualMinor, null);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: search tool billing migration, ceiling gate, reconciliation, no-search adoption, and permissions`, async (t) => {
    const fixture = await testDatabase(kind, { migrateNow: false });
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    await migrateThrough(db, previousTag(kind));
    execFileSync("pnpm", ["db:migrate"], { env: { ...process.env, ...fixture.env }, stdio: ["ignore", "pipe", "pipe"] });
    const ddl = await testDatabase(kind, { ddl: true });
    try {
      const migratedStruct = await structure(db);
      const ddlStruct = await structure(ddl.connection);
      if (kind === "postgresql") {
        assert.deepEqual(migratedStruct.constraints, ddlStruct.constraints);
        assert.deepEqual(migratedStruct.indexes, ddlStruct.indexes);
        // Sort columns by table + name to ignore pre-existing #328 ordinal offset on native_search/search_policy.
        const sortCols = (cols) => [...cols].sort((a, b) =>
          `${a.table_name}.${a.column_name}`.localeCompare(`${b.table_name}.${b.column_name}`));
        assert.deepEqual(sortCols(migratedStruct.columns), sortCols(ddlStruct.columns));
        // Assert all 7 columns added by #330 match DDL ordinal, type, nullability and default exactly.
        const newColumns = new Set([
          "capability_version.search_pricing",
          "monitoring_attempt.model_cost_minor",
          "monitoring_attempt.tool_cost_minor",
          "monitoring_attempt.tool_billed_units",
          "monitoring_attempt.visible_query_count",
          "monitoring_attempt.native_citation_count",
          "monitoring_attempt.price_version",
        ]);
        for (const key of newColumns) {
          const [tbl, col] = key.split(".");
          const mIdx = migratedStruct.columns.findIndex((c) => c.table_name === tbl && c.column_name === col);
          const dIdx = ddlStruct.columns.findIndex((c) => c.table_name === tbl && c.column_name === col);
          assert.ok(mIdx >= 0 && mIdx === dIdx, `ordinal mismatch for ${key}: ${mIdx} vs ${dIdx}`);
          assert.deepEqual(migratedStruct.columns[mIdx], ddlStruct.columns[dIdx], key);
        }
      } else {
        // Ignore only the 3 pre-existing #328 CREATE TABLE column-order diffs (native_search / search_policy).
        const byName = new Map(migratedStruct.map((item) => [`${item.type}:${item.name}`, item]));
        const ddlByName = new Map(ddlStruct.map((item) => [`${item.type}:${item.name}`, item]));
        assert.deepEqual([...byName.keys()].sort(), [...ddlByName.keys()].sort());
        for (const [key, item] of byName) {
          if (["table:capability_version", "table:monitoring_run", "table:sampling_protocol"].includes(key)) continue;
          assert.deepEqual(item, ddlByName.get(key), key);
        }
        const mCols = await db.query("PRAGMA table_info(monitoring_attempt)");
        const dCols = await ddl.connection.query("PRAGMA table_info(monitoring_attempt)");
        assert.deepEqual(mCols, dCols);
        const mCap = await db.query("PRAGMA table_info(capability_version)");
        const dCap = await ddl.connection.query("PRAGMA table_info(capability_version)");
        assert.deepEqual(mCap.at(-1), dCap.at(-1));
        assert.equal(mCap.at(-1).name, "search_pricing");
      }
    } finally {
      await ddl.cleanup();
    }

    const [owner, operator, readOnly, outsider] = await Promise.all([
      createAccount(db, "owner"),
      createAccount(db, "operator"),
      createAccount(db, "readonly"),
      createAccount(db, "outsider"),
    ]);
    const ownerGroupId = await ensurePersonalGroup(db, owner, "Owner", time);
    await ensurePersonalGroup(db, readOnly, "ReadOnly", time);
    await ensurePersonalGroup(db, outsider, "Outsider", time);
    const brandId = randomUUID();
    await new BrandDao(db).insertBrand(owner, brandId, time, ownerGroupId);
    await new BrandDao(db).insertVersion(brandId, 1, brandFields, time);
    const memberGrant = await grantBrandMember(db, owner, {
      brandId,
      userId: readOnly,
      role: "read_only",
      expiresAt: null,
    }, time);
    assert.equal(memberGrant.error, undefined);

    for (const permission of ["capabilities.manage", "quotas.manage"]) {
      assert.equal((await changeMaintenanceGrant(db, {
        action: "grant", operatorId: operator, userId: operator, permission, reason: "initial-setup",
      })).status, "allowed");
    }
    assert.equal((await updateQuota(db, operator, {
      action: "set", actorId: operator, brandId, kind: "sampling", operationId: randomUUID(),
      expectedVersion: null, reason: "pilot-approval", countLimit: 50, budgetMinor: 50_000, currency: "CNY",
      expiresAt,
    }, clock)).status, "allowed");

    const setId = randomUUID();
    await new PromptDao(db, brandId).insertSet({
      id: setId, setId, version: 1, entityVersion: 1, region: "CN", language: "zh-CN", createdAt: time, content: makeQuestions(),
    });

    // 1. Pre-flight blocking for every unbounded pricing configuration (0 HTTP requests, 0 reservations, 0 charges).
    const blockedConfigs = [
      { priceVersion: "b1", currency: "CNY", billingMode: "per_call", unitMinor: 10, retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: null, maxBilledUnitsPerRequest: null },
      { priceVersion: "b2", currency: "CNY", billingMode: "per_query", unitMinor: 5, retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 3, maxBilledUnitsPerRequest: null },
      { priceVersion: "b3", currency: "CNY", billingMode: "tiered", unitMinor: 5, retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: null },
      { priceVersion: "b4", currency: "CNY", billingMode: "unobservable", unitMinor: 5, retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: null },
      { priceVersion: "b5", currency: "CNY", billingMode: "included", unitMinor: 0, retrievalIncluded: false, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: null },
      { priceVersion: "b6", currency: "USD", billingMode: "per_call", unitMinor: 5, retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: null },
    ];
    for (const pricing of blockedConfigs) {
      const ch = await createVerifiedSearchChannel(db, operator, pricing);
      const preview = await previewMonitoringRun(db, owner, {
        action: "preview", brandId, track: "model_api", promptSetId: setId, repeats: 1,
        requestedNetworkMode: "on", searchPolicy: "auto", channelIds: [ch.channelId], ceiling: { currency: "CNY", upperMinor: 100 },
      }, secret, clock);
      assert.equal(preview.error, "NO_TRUSTED_CEILING", pricing.priceVersion);
    }

    // Also block when ceiling < extraSearchUpperMinor (2 calls * 10 = 20 > 15).
    const boundedChannel = await createVerifiedSearchChannel(db, operator, {
      priceVersion: "pc-v2", currency: "CNY", billingMode: "per_call", unitMinor: 10,
      retrievalIncluded: true, retrievalMinorPerCall: 0, maxToolCalls: 2, maxBilledUnitsPerRequest: null,
    });
    const tooLow = await previewMonitoringRun(db, owner, {
      action: "preview", brandId, track: "model_api", promptSetId: setId, repeats: 1,
      requestedNetworkMode: "on", searchPolicy: "auto", channelIds: [boundedChannel.channelId], ceiling: { currency: "CNY", upperMinor: 15 },
    }, secret, clock);
    assert.equal(tooLow.error, "NO_TRUSTED_CEILING");

    // Non-search mode is allowed even on tiered channel, and omits max_tool_calls.
    const tieredChannel = await createVerifiedSearchChannel(db, operator, blockedConfigs[2]);
    const offPreview = await previewMonitoringRun(db, owner, {
      action: "preview", brandId, track: "model_api", promptSetId: setId, repeats: 1,
      requestedNetworkMode: "off", searchPolicy: "off", channelIds: [tieredChannel.channelId], ceiling: { currency: "CNY", upperMinor: 10 },
    }, secret, clock);
    assert.equal(offPreview.error, undefined);

    const [resCountBefore] = await queryWithParameters(db, "SELECT COUNT(*) AS count FROM quota_reservation WHERE brand_id = ?", [brandId]);
    assert.equal(Number(resCountBefore.count), 0);

    // 2. Execute multi-search (Q1), autonomous no-search / no brand mention (Q2), and missing tool usage (Q3).
    const server = await listen((req, res, body) => {
      if (req.url !== "/responses") {
        res.writeHead(404);
        res.end();
        return;
      }
      const code = String(body?.input ?? "").slice(0, 2);
      if (code === "Q1") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(multiSearchPayload()));
        return;
      }
      if (code === "Q2") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          id: "resp-q2",
          status: "completed",
          model: "fixture-model",
          output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "这里没有提及任何品牌名称。", annotations: [] }] }],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, tool_usage: { web_search: 0 } },
        }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: "resp-q3",
        status: "completed",
        model: "fixture-model",
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "已受理但缺少工具用量的回答。", annotations: [] }] }],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      }));
    });
    t.after(() => server.close());

    const port = createOfficialSamplingPort({
      baseUrl: server.baseUrl, apiKey, productEntry: "official-responses", priceTable: basePriceTable, timeoutMs: 2_000,
    });
    const okPreview = await previewMonitoringRun(db, owner, {
      action: "preview", brandId, track: "model_api", promptSetId: setId, repeats: 1,
      requestedNetworkMode: "on", searchPolicy: "auto", channelIds: [boundedChannel.channelId], ceiling: { currency: "CNY", upperMinor: 50 },
    }, secret, clock);
    assert.equal(okPreview.error, undefined, okPreview.error);
    assert.equal(okPreview.searchCostPreview[0].extraSearchUpperMinor, 20);
    assert.equal(okPreview.searchCostPreview[0].maxToolCalls, 2);

    // Permissions on preview/accept: read_only -> FORBIDDEN, outsider -> NOT_FOUND.
    assert.equal((await previewMonitoringRun(db, readOnly, {
      action: "preview", brandId, track: "model_api", promptSetId: setId, repeats: 1,
      requestedNetworkMode: "on", searchPolicy: "auto", channelIds: [boundedChannel.channelId], ceiling: { currency: "CNY", upperMinor: 50 },
    }, secret, clock)).error, "FORBIDDEN");
    assert.equal((await previewMonitoringRun(db, outsider, {
      action: "preview", brandId, track: "model_api", promptSetId: setId, repeats: 1,
      requestedNetworkMode: "on", searchPolicy: "auto", channelIds: [boundedChannel.channelId], ceiling: { currency: "CNY", upperMinor: 50 },
    }, secret, clock)).error, "NOT_FOUND");

    const accepted = await acceptMonitoringRun(db, owner, {
      action: "accept", ...okPreview.snapshot, token: okPreview.token, operationId: randomUUID(),
    }, secret, clock);
    assert.equal(accepted.error, undefined, accepted.error);
    assert.equal(accepted.slotCount, 3);

    const executed = await executeMonitoringRun(db, owner, accepted.id, port, clock);
    assert.equal(executed.error, undefined, executed.error);
    // Re-running must NOT re-send Q3 or Q2!
    const rerun = await executeMonitoringRun(db, owner, accepted.id, port, clock);
    assert.equal(rerun.error, undefined, rerun.error);
    assert.equal(server.requests.length, 3);
    assert.equal(server.requests.every((item) => item.body.max_tool_calls === 2), true);

    const prompt = await new PromptDao(db, brandId).version(setId);
    const codeByQuestion = new Map(prompt.content.questions.map((q) => [q.id, q.text.slice(0, 2)]));
    const slotByCode = (code) => rerun.slots.find((slot) => codeByQuestion.get(slot.questionId) === code);
    const attemptByCode = (code) => rerun.attempts.find((attempt) => attempt.slotId === slotByCode(code).id);

    // Q1: multi-search in 1 attempt => slot 1, adopted 1, model 3 + tool 20 = 23 minor.
    const a1 = attemptByCode("Q1");
    assert.equal(slotByCode("Q1").status, "succeeded");
    assert.equal(a1.disposition, "adopted");
    assert.equal(Number(a1.modelCostMinor), 3);
    assert.equal(Number(a1.toolCostMinor), 20);
    assert.equal(Number(a1.actualMinor), 23);
    assert.equal(Number(a1.toolBilledUnits), 2);
    assert.equal(Number(a1.visibleQueryCount), 3);
    assert.equal(Number(a1.nativeCitationCount), 5);
    assert.equal(a1.priceVersion, "pc-v2");

    // Q2: autonomous no-search, no brand mention => adopted on attempt 1, NO retry.
    const a2 = attemptByCode("Q2");
    assert.equal(slotByCode("Q2").status, "succeeded");
    assert.equal(a2.disposition, "adopted");
    assert.equal(Number(a2.modelCostMinor), 3);
    assert.equal(Number(a2.toolCostMinor), 0);
    assert.equal(Number(a2.actualMinor), 3);
    assert.equal(Number(a2.toolBilledUnits), 0);
    assert.equal(server.requests.filter((r) => String(r.body?.input ?? "").startsWith("Q2")).length, 1);

    // Q3: accepted with missing tool usage => reconciliation_required, reservation held, actualMinor null (NOT 0).
    const s3 = slotByCode("Q3");
    const a3 = attemptByCode("Q3");
    assert.equal(s3.status, "reconciliation_required");
    assert.equal(a3.disposition, "unknown");
    assert.equal(a3.costState, "unknown");
    assert.equal(a3.actualMinor, null);
    assert.equal(a3.toolCostMinor, null);
    assert.equal(a3.toolBilledUnits, null);
    const [q3Reservation] = await queryWithParameters(
      db,
      "SELECT state, upper_minor AS \"upperMinor\" FROM quota_reservation WHERE brand_id = ? AND id = ?",
      [brandId, s3.reservationId],
    );
    assert.equal(q3Reservation.state, "reserved");
    assert.equal(Number(q3Reservation.upperMinor), 50);

    // 3. Permissions on readRunForViewer: read_only sees cost/metering without rawText/receipt; outsider sees null.
    const roView = await readRunForViewer(db, readOnly, accepted.id);
    assert.ok(roView);
    assert.equal(roView.canReadOriginal, false);
    const roA1 = roView.run.attempts.find((a) => a.id === a1.id);
    assert.equal(roA1.rawText, null);
    assert.equal(roA1.receipt, null);
    assert.equal(Number(roA1.modelCostMinor), 3);
    assert.equal(Number(roA1.toolCostMinor), 20);
    assert.equal(Number(roA1.toolBilledUnits), 2);
    assert.equal(Number(roA1.visibleQueryCount), 3);
    assert.equal(Number(roA1.nativeCitationCount), 5);
    assert.equal(await readRunForViewer(db, outsider, accepted.id), null);
  });
}
