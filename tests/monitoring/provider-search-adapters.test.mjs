import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { recordCapability } from "../../src/features/capabilities/commands.ts";
import { capabilityErrors } from "../../src/features/capabilities/contracts.ts";
import { CapabilityDao } from "../../src/features/capabilities/dao.ts";
import {
  buildSearchConditionScope,
  describeSearchConditionDiff,
  evaluateSearchEligibility,
} from "../../src/features/evidence/search-eligibility.ts";
import { changeMaintenanceGrant } from "../../src/features/maintenance/core.ts";
import { acceptMonitoringRun, previewMonitoringRun, readRunForViewer } from "../../src/features/monitoring/commands.ts";
import { monitoringErrors } from "../../src/features/monitoring/contracts.ts";
import { createOfficialSamplingPort } from "../../src/features/monitoring/official-port.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { updateQuota } from "../../src/features/quotas/commands.ts";
import { QuotaDao } from "../../src/features/quotas/dao.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { nativeSearchSchema } from "../../src/lib/ai/native-search.ts";
import { interpretOfficialPayload, serializeOfficialReceipt } from "../../src/lib/ai/official-sampling.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-12-26T00:00:00.000Z";
const expiresAt = "2027-01-25T00:00:00.000Z";
const secret = "provider-search-adapters-test-secret-456";
const apiKey = "loopback-provider-key";
const clock = () => time;

// 1_000_000 input + 2_000_000 output minor/million => 1 in + 1 out = 3 minor.
const priceTable = {
  version: "provider-table-v1",
  currency: "CNY",
  models: {
    "deepseek-flash": { inputMinorPerMillion: 1_000_000, outputMinorPerMillion: 2_000_000 },
    "doubao-seed-responses": { inputMinorPerMillion: 1_000_000, outputMinorPerMillion: 2_000_000 },
    "qwen-responses": { inputMinorPerMillion: 1_000_000, outputMinorPerMillion: 2_000_000 },
  },
};

const perCallPricing = {
  priceVersion: "pc-v1",
  currency: "CNY",
  billingMode: "per_call",
  unitMinor: 10,
  retrievalIncluded: true,
  retrievalMinorPerCall: 0,
  maxToolCalls: 3,
  maxBilledUnitsPerRequest: null,
};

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
    vendorId: "cn-provider",
    kind: "model_api",
    reason: "initial-record",
    status: "candidate",
    displayName: "CN Provider API",
    productEntry: "official-responses",
    mode: "official-api",
    modelVersion: "deepseek-flash",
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

test("nativeSearchSchema validates optional sources and enforces deepseek_web_search restrictions", () => {
  assert.equal(nativeSearchSchema.safeParse({
    tool: "web_search", version: "1", forced: true, includeSources: true, sources: ["doubao"],
  }).success, true);
  assert.equal(nativeSearchSchema.safeParse({
    tool: "web_search", version: "1", forced: false, includeSources: false,
  }).success, true);
  // Duplicates and invalid source tokens rejected.
  assert.equal(nativeSearchSchema.safeParse({
    tool: "web_search", version: "1", forced: false, includeSources: false, sources: ["doubao", "doubao"],
  }).success, false);
  assert.equal(nativeSearchSchema.safeParse({
    tool: "web_search", version: "1", forced: false, includeSources: false, sources: ["INVALID!"],
  }).success, false);
  // DeepSeek cannot enable forced, includeSources, or sources.
  assert.equal(nativeSearchSchema.safeParse({
    tool: "deepseek_web_search", version: "1", forced: false, includeSources: false, sources: ["doubao"],
  }).success, false);
  assert.equal(nativeSearchSchema.safeParse({
    tool: "deepseek_web_search", version: "1", forced: true, includeSources: false,
  }).success, false);
  assert.equal(nativeSearchSchema.safeParse({
    tool: "deepseek_web_search", version: "1", forced: false, includeSources: true,
  }).success, false);
});

test("DeepSeek loopback contract: kind classification, image exclusion, forced guard, and server_tool_use billing", async (t) => {
  const mode = { current: "mixed" };
  const server = await listen((_req, res) => {
    const payloads = {
      mixed: {
        id: "resp-ds-mixed",
        status: "completed",
        model: "deepseek-flash",
        output: [
          {
            type: "web_search_call",
            id: "ws_text_1",
            kind: "web_search",
            status: "completed",
            action: {
              type: "search",
              queries: ["离线巡检设备推荐"],
              sources: [{ type: "url", url: "https://cand.example/text-result", title: "Text Candidate" }],
            },
          },
          {
            type: "web_search_call",
            id: "ws_img_1",
            kind: "image_search",
            status: "completed",
            action: {
              type: "search",
              queries: [],
              sources: [{ type: "url", url: "https://img.example/photo.png", title: "Image Candidate" }],
            },
          },
          {
            type: "message",
            role: "assistant",
            content: [{
              type: "output_text",
              text: "参考以下说明。",
              annotations: [{ type: "url_citation", url: "https://native.example/ds-doc", title: "Native Doc" }],
            }],
          },
        ],
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          total_tokens: 2,
          server_tool_use: { tool_search: 1 },
          tool_usage: { deepseek_web_search: 1 },
        },
      },
      imageOnly: {
        id: "resp-ds-img",
        status: "completed",
        model: "deepseek-flash",
        output: [
          {
            type: "web_search_call",
            id: "ws_img_only",
            kind: "image_search",
            status: "completed",
            action: {
              type: "search",
              queries: [],
              sources: [{ type: "url", url: "https://img.example/only.png" }],
            },
          },
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "图片搜索回答。", annotations: [] }],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, server_tool_use: { tool_image_search: 1 } },
      },
      openPageOnly: {
        id: "resp-ds-open",
        status: "completed",
        model: "deepseek-flash",
        output: [
          {
            type: "web_search_call",
            id: "ws_open",
            kind: "open_page",
            status: "completed",
            action: { type: "open_page", url: "https://page.example/a" },
          },
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "读取页面回答。", annotations: [] }],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, server_tool_use: { tool_fetch: 1 } },
      },
      unpricedExtra: {
        id: "resp-ds-extra",
        status: "completed",
        model: "deepseek-flash",
        output: [
          {
            type: "web_search_call",
            id: "ws_t1",
            kind: "web_search",
            status: "completed",
            action: { type: "search", queries: ["q1"], sources: [{ type: "url", url: "https://cand.example/1" }] },
          },
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "混合工具但缺总用量。", annotations: [] }],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, server_tool_use: { tool_search: 1, tool_image_search: 1 } },
      },
    };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payloads[mode.current]));
  });
  t.after(() => server.close());

  const port = createOfficialSamplingPort({
    baseUrl: server.baseUrl, apiKey, productEntry: "official-responses", priceTable,
  });
  const channelId = randomUUID();
  const deepseekProfile = { tool: "deepseek_web_search", version: "ds-v1", forced: false, includeSources: false };
  const capability = {
    channelId, version: 1, kind: "model_api", status: "verified", productEntry: "official-responses",
    modelVersion: "deepseek-flash", nativeSearch: deepseekProfile, searchPricing: perCallPricing,
    citationCapability: "complete", searchRequired: 0, verifiedAt: time, expiresAt,
  };

  // Forced policy blocked before HTTP request.
  const forcedResult = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 1, now: time,
    requestedNetworkMode: "on", searchPolicy: "forced", questionText: "测试问题",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.equal(forcedResult.disposition, "safe_failure");
  assert.equal(server.requests.length, 0);

  // Mixed web_search + image_search: triggered, image excluded from searchResults/citations, zero double-counting.
  const mixed = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 1, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试问题",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.equal(server.requests.length, 1);
  assert.deepEqual(server.requests[0].body.tools, [{ type: "deepseek_web_search" }]);
  assert.equal(server.requests[0].body.tool_choice, "auto");
  assert.equal(server.requests[0].body.include, undefined);
  assert.equal(server.requests[0].body.tools[0].sources, undefined);
  assert.equal(mixed.disposition, "adopted");
  assert.equal(mixed.networkTrigger, "triggered");
  assert.equal(mixed.searchEvidence.actions.length, 2);
  assert.deepEqual(mixed.searchEvidence.actions.map((a) => a.type), ["search", "image_search"]);
  assert.deepEqual(mixed.searchResults.map((item) => item.url), ["https://cand.example/text-result"]);
  assert.deepEqual(mixed.citations.map((item) => item.url), ["https://native.example/ds-doc"]);
  // Model 3 + 1 * 10 = 13 (NOT 23 — zero double-counting between server_tool_use and tool_usage).
  assert.equal(mixed.actualMinor, 13);
  assert.equal(mixed.costBreakdown.toolBilledUnits, 1);
  assert.equal(mixed.costBreakdown.toolCostMinor, 10);

  // Only image_search -> unknown & ineligible when searchRequired=true.
  mode.current = "imageOnly";
  const imgOnly = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 2, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试问题",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.equal(imgOnly.networkTrigger, "unknown");
  assert.deepEqual(imgOnly.searchResults, []);
  assert.equal(imgOnly.searchEvidence.actions[0].type, "image_search");
  assert.equal(evaluateSearchEligibility({
    requestedNetworkMode: "on",
    networkTrigger: imgOnly.networkTrigger,
    searchRequired: true,
    searchPolicy: "auto",
    nativeSearch: deepseekProfile,
    channelModelVersion: "deepseek-flash",
    officialReceipt: serializeOfficialReceipt(imgOnly),
  }).eligible, false);

  // Only open_page -> unknown & ineligible.
  mode.current = "openPageOnly";
  const openOnly = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 3, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试问题",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.equal(openOnly.networkTrigger, "unknown");
  assert.equal(openOnly.searchEvidence.actions[0].type, "open_page");
  assert.equal(evaluateSearchEligibility({
    requestedNetworkMode: "on",
    networkTrigger: openOnly.networkTrigger,
    searchRequired: true,
    searchPolicy: "auto",
    nativeSearch: deepseekProfile,
    channelModelVersion: "deepseek-flash",
    officialReceipt: serializeOfficialReceipt(openOnly),
  }).eligible, false);

  // server_tool_use has tool_image_search > 0 without explicit tool_usage total -> reconciliation_required.
  mode.current = "unpricedExtra";
  const extra = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 4, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试问题",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.equal(extra.disposition, "unknown");
  assert.equal(extra.reconciliationRequired, true);
  assert.equal(extra.actualMinor, null);
});

test("Volcano Ark loopback contract: sources=['doubao'], tool_usage_details agreement/conflict, and unauthorized source rejection", async (t) => {
  const mode = { current: "ok" };
  const server = await listen((_req, res) => {
    const base = {
      id: "resp-ark-1",
      status: "completed",
      model: "doubao-seed-responses",
      tools: [{ type: "web_search", sources: mode.current === "unauthorized" ? ["private_kb"] : ["doubao"] }],
      output: [
        {
          type: "web_search_call",
          id: "ws_ark_1",
          status: "completed",
          action: {
            type: "search",
            queries: ["工业巡检对比"],
            sources: [{ type: "url", url: "https://cand.example/ark-1", title: "Ark Candidate" }],
          },
        },
        {
          type: "web_search_call",
          id: "ws_ark_2",
          status: "completed",
          action: {
            type: "search",
            queries: ["离线设备管理"],
            sources: [{ type: "url", url: "https://cand.example/ark-2", title: "Ark Candidate 2" }],
          },
        },
        {
          type: "message",
          role: "assistant",
          content: [{
            type: "output_text",
            text: "豆包检索回答。",
            annotations: [{ type: "url_citation", url: "https://native.example/ark-doc", title: "Ark Native" }],
          }],
        },
      ],
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        total_tokens: 2,
        tool_usage: { web_search: 2 },
        tool_usage_details: { web_search: { doubao: mode.current === "conflict" ? 3 : 2 } },
      },
    };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(base));
  });
  t.after(() => server.close());

  const port = createOfficialSamplingPort({
    baseUrl: server.baseUrl, apiKey, productEntry: "official-responses", priceTable,
  });
  const channelId = randomUUID();
  const arkProfile = { tool: "web_search", version: "ark-v1", forced: true, includeSources: true, sources: ["doubao"] };
  const capability = {
    channelId, version: 1, kind: "model_api", status: "verified", productEntry: "official-responses",
    modelVersion: "doubao-seed-responses", nativeSearch: arkProfile, searchPricing: perCallPricing,
    citationCapability: "complete", searchRequired: 0, verifiedAt: time, expiresAt,
  };

  const ok = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 1, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试火山方舟",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.deepEqual(server.requests[0].body.tools, [{ type: "web_search", sources: ["doubao"] }]);
  assert.equal(ok.disposition, "adopted");
  assert.equal(ok.networkTrigger, "triggered");
  // Model 3 + 2 * 10 = 23 (zero double-counting between tool_usage and tool_usage_details).
  assert.equal(ok.actualMinor, 23);
  assert.equal(ok.costBreakdown.toolBilledUnits, 2);
  assert.deepEqual(ok.citations.map((c) => c.url), ["https://native.example/ark-doc"]);
  assert.deepEqual(ok.searchResults.map((c) => c.url), ["https://cand.example/ark-1", "https://cand.example/ark-2"]);

  mode.current = "conflict";
  const conflict = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 2, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试用量冲突",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.equal(conflict.disposition, "unknown");
  assert.equal(conflict.reconciliationRequired, true);
  assert.equal(conflict.actualMinor, null);

  mode.current = "unauthorized";
  const unauthorized = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 3, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试未授权来源",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.equal(unauthorized.networkTrigger, "unknown");
  assert.equal(unauthorized.searchEvidence.reason, "toolUnsupported");
});

test("Alibaba Cloud Bailian loopback contract: omits DashScope fields, x_tools never fakes trigger, separates candidates and citations", async (t) => {
  const mode = { current: "ok" };
  const server = await listen((_req, res) => {
    const payloads = {
      ok: {
        id: "resp-qwen-1",
        status: "completed",
        model: "qwen-responses",
        output: [
          {
            type: "web_search_call",
            id: "ws_qwen_1",
            status: "completed",
            action: {
              type: "search",
              query: "百炼联网搜索",
              sources: [{ type: "url", url: "https://cand.example/bailian-source", title: "Source Only" }],
            },
          },
          {
            type: "message",
            role: "assistant",
            content: [{
              type: "output_text",
              text: "百炼回答正文。",
              annotations: [{ type: "url_citation", url: "https://native.example/bailian-cited", title: "Cited" }],
            }],
          },
        ],
        tool_usage: { web_search: { num_requests: 1 } },
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          total_tokens: 2,
          x_tools: { web_search: { count: 1 } },
        },
      },
      candidatesOnly: {
        id: "resp-qwen-2",
        status: "completed",
        model: "qwen-responses",
        output: [
          {
            type: "web_search_call",
            id: "ws_qwen_2",
            status: "completed",
            action: {
              type: "search",
              query: "百炼无角标",
              sources: [{ type: "url", url: "https://cand.example/only-candidate" }],
            },
          },
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "只有来源没有角标。", annotations: [] }],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, x_tools: { web_search: { count: 1 } } },
      },
      xToolsOnlyNoCall: {
        id: "resp-qwen-3",
        status: "completed",
        model: "qwen-responses",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "没有调用块但有 x_tools。", annotations: [] }],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, x_tools: { web_search: { count: 1 } } },
      },
    };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payloads[mode.current]));
  });
  t.after(() => server.close());

  const port = createOfficialSamplingPort({
    baseUrl: server.baseUrl, apiKey, productEntry: "official-responses", priceTable,
  });
  const channelId = randomUUID();
  const bailianProfile = { tool: "web_search", version: "qwen-v1", forced: true, includeSources: false };
  const capability = {
    channelId, version: 1, kind: "model_api", status: "verified", productEntry: "official-responses",
    modelVersion: "qwen-responses", nativeSearch: bailianProfile, searchPricing: perCallPricing,
    citationCapability: "complete", searchRequired: 0, verifiedAt: time, expiresAt,
  };

  const ok = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 1, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试百炼",
    currency: "CNY", upperMinor: 100, capability,
  });
  const sentBody = server.requests[0].body;
  assert.deepEqual(sentBody.tools, [{ type: "web_search" }]);
  assert.equal("enable_search" in sentBody, false);
  assert.equal("search_options" in sentBody, false);
  assert.equal("enable_source" in sentBody, false);
  assert.equal("enable_citation" in sentBody, false);
  assert.equal(ok.disposition, "adopted");
  assert.equal(ok.networkTrigger, "triggered");
  // Model 3 + 1 * 10 = 13 (zero double-counting between x_tools and top-level tool_usage.num_requests).
  assert.equal(ok.actualMinor, 13);
  assert.equal(ok.costBreakdown.toolBilledUnits, 1);
  assert.deepEqual(ok.citations.map((c) => c.url), ["https://native.example/bailian-cited"]);
  assert.deepEqual(ok.searchResults.map((c) => c.url), ["https://cand.example/bailian-source"]);

  mode.current = "candidatesOnly";
  const candidatesOnly = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 2, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试无角标",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.deepEqual(candidatesOnly.citations, []);
  assert.deepEqual(candidatesOnly.searchResults.map((c) => c.url), ["https://cand.example/only-candidate"]);

  mode.current = "xToolsOnlyNoCall";
  const noCall = await port.sample({
    slotId: randomUUID(), questionId: randomUUID(), channelId, ordinal: 3, now: time,
    requestedNetworkMode: "on", searchPolicy: "auto", questionText: "测试无调用块",
    currency: "CNY", upperMinor: 100, capability,
  });
  assert.equal(noCall.networkTrigger, "unknown");
  assert.equal(noCall.searchEvidence.reason, "noCall");

  // Disagreement between x_tools and top-level tool_usage.web_search.num_requests fails closed.
  const mismatch = interpretOfficialPayload({
    httpStatus: 200,
    payload: {
      id: "resp-qwen-mismatch",
      status: "completed",
      model: "qwen-responses",
      output: [
        { type: "web_search_call", id: "ws_m", status: "completed", action: { type: "search", queries: ["q"] } },
        { type: "message", role: "assistant", content: [{ type: "output_text", text: "用量不一致。", annotations: [] }] },
      ],
      tool_usage: { web_search: { num_requests: 2 } },
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2, x_tools: { web_search: { count: 1 } } },
    },
    searchPolicy: "auto",
    searchPricing: perCallPricing,
    requestedModel: "qwen-responses",
    requestedNetworkMode: "on",
    citationCapability: "complete",
    priceTable,
    currency: "CNY",
    upperMinor: 100,
  });
  assert.equal(mismatch.disposition, "unknown");
  assert.equal(mismatch.reconciliationRequired, true);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: non-maintainer 403, deepseek forced HTTP 409 zero-cost block, sources round-trip, and immutable channel versions`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const operator = await createAccount(db, "maintainer");
    const owner = await createAccount(db, "owner");

    // Non-maintainer rejected with FORBIDDEN (HTTP 403).
    const deniedWrite = await recordCapability(db, owner, makeCapabilityInput(owner), clock);
    assert.equal(deniedWrite.status, "denied");
    assert.equal(capabilityErrors.FORBIDDEN, 403);

    for (const permission of ["capabilities.manage", "quotas.manage"]) {
      const granted = await changeMaintenanceGrant(db, {
        action: "grant", operatorId: operator, userId: operator, permission, reason: "initial-setup",
      });
      assert.equal(granted.status, "allowed");
    }

    // Register DeepSeek v1 (auto-only).
    const dsCreate = await recordCapability(db, operator, makeCapabilityInput(operator, {
      vendorId: "deepseek",
      displayName: "DeepSeek Responses",
      modelVersion: "deepseek-flash",
    }), clock);
    assert.equal(dsCreate.status, "allowed");
    const dsChannelId = dsCreate.data.after.channelId;
    const dsVerified = await recordCapability(db, operator, makeCapabilityInput(operator, {
      expectedVersion: 1,
      channelId: dsChannelId,
      vendorId: "deepseek",
      displayName: "DeepSeek Responses",
      modelVersion: "deepseek-flash",
      reason: "verification",
      status: "verified",
      verifiedAt: time,
      expiresAt,
      nativeSearch: { tool: "deepseek_web_search", version: "ds-v1", forced: false, includeSources: false },
      searchPricing: perCallPricing,
    }), clock);
    assert.equal(dsVerified.status, "allowed");
    assert.equal(dsVerified.data.after.version, 2);

    // Register Volcano Ark v1 with sources: ["doubao"] and verify DB round-trip.
    const arkCreate = await recordCapability(db, operator, makeCapabilityInput(operator, {
      vendorId: "volcengine",
      displayName: "Volcano Ark Responses",
      modelVersion: "doubao-seed-responses",
    }), clock);
    assert.equal(arkCreate.status, "allowed");
    const arkChannelId = arkCreate.data.after.channelId;
    const arkVerified = await recordCapability(db, operator, makeCapabilityInput(operator, {
      expectedVersion: 1,
      channelId: arkChannelId,
      vendorId: "volcengine",
      displayName: "Volcano Ark Responses",
      modelVersion: "doubao-seed-responses",
      reason: "verification",
      status: "verified",
      verifiedAt: time,
      expiresAt,
      nativeSearch: { tool: "web_search", version: "ark-v1", forced: true, includeSources: true, sources: ["doubao"] },
      searchPricing: perCallPricing,
    }), clock);
    assert.equal(arkVerified.status, "allowed");
    const arkV2 = await new CapabilityDao(db).snapshot(arkChannelId, 2);
    assert.deepEqual(arkV2.nativeSearch.sources, ["doubao"]);

    // Seed brand, frozen prompt set, and quota.
    const ownerGroupId = await ensurePersonalGroup(db, owner, "Owner", time);
    const brandId = randomUUID();
    const brandDao = new BrandDao(db);
    await brandDao.insertBrand(owner, brandId, time, ownerGroupId);
    await brandDao.insertVersion(brandId, 1, {
      name: "厂商适配品牌",
      description: "Provider adapter test brand",
      website: "https://provider.example",
      aliases: [],
      region: "CN",
      language: "zh-CN",
      competitors: [],
      questions: [],
    }, time);
    const setId = randomUUID();
    await new PromptDao(db, brandId).insertSet({
      id: setId,
      setId,
      version: 1,
      entityVersion: 1,
      region: "CN",
      language: "zh-CN",
      createdAt: time,
      content: makeQuestions(),
    });
    const quotaRes = await updateQuota(db, operator, {
      action: "set",
      actorId: operator,
      operationId: randomUUID(),
      brandId,
      kind: "sampling",
      expectedVersion: null,
      countLimit: 20,
      budgetMinor: 5000,
      currency: "CNY",
      expiresAt,
      reason: "pilot-approval",
    }, clock);
    assert.equal(quotaRes.status, "allowed");

    // Brand owner tries forced search on deepseek_web_search -> FORCE_UNSUPPORTED (HTTP 409), zero ledger debit.
    const forcedPreview = await previewMonitoringRun(db, owner, {
      action: "preview",
      brandId,
      track: "model_api",
      promptSetId: setId,
      repeats: 1,
      requestedNetworkMode: "on",
      searchPolicy: "forced",
      channelIds: [dsChannelId],
      ceiling: { currency: "CNY", upperMinor: 100 },
    }, secret, clock);
    assert.equal(forcedPreview.error, "FORCE_UNSUPPORTED");
    assert.equal(monitoringErrors.FORCE_UNSUPPORTED, 409);
    const ledgerAfterBlock = await new QuotaDao(db).ledger(brandId, "sampling");
    assert.equal(ledgerAfterBlock.reserved, 0);
    assert.equal(ledgerAfterBlock.committedMinor, 0);

    // Valid auto run on Ark v2 freezes channel version 2.
    const autoPreview = await previewMonitoringRun(db, owner, {
      action: "preview",
      brandId,
      track: "model_api",
      promptSetId: setId,
      repeats: 1,
      requestedNetworkMode: "on",
      searchPolicy: "auto",
      channelIds: [arkChannelId],
      ceiling: { currency: "CNY", upperMinor: 100 },
    }, secret, clock);
    assert.equal(autoPreview.error, undefined);
    const accepted = await acceptMonitoringRun(db, owner, {
      action: "accept",
      operationId: randomUUID(),
      ...autoPreview.snapshot,
      token: autoPreview.token,
    }, secret, clock);
    assert.equal(accepted.error, undefined);

    // Updating tool sources creates immutable v3; v2 and accepted run remain pinned to v2.
    const arkV3Write = await recordCapability(db, operator, makeCapabilityInput(operator, {
      expectedVersion: 2,
      channelId: arkChannelId,
      vendorId: "volcengine",
      displayName: "Volcano Ark Responses",
      modelVersion: "doubao-seed-responses",
      reason: "verification",
      status: "verified",
      verifiedAt: time,
      expiresAt,
      nativeSearch: { tool: "web_search", version: "ark-v1", forced: true, includeSources: true, sources: ["doubao", "toutiao"] },
      searchPricing: perCallPricing,
    }), clock);
    assert.equal(arkV3Write.status, "allowed");
    assert.equal(arkV3Write.data.after.version, 3);

    const oldSnap = await new CapabilityDao(db).snapshot(arkChannelId, 2);
    const newSnap = await new CapabilityDao(db).snapshot(arkChannelId, 3);
    assert.deepEqual(oldSnap.nativeSearch.sources, ["doubao"]);
    assert.deepEqual(newSnap.nativeSearch.sources, ["doubao", "toutiao"]);

    const stored = await readRunForViewer(db, owner, accepted.id);
    assert.ok(stored?.run);
    assert.ok(stored.run.slots.every((slot) => slot.channelId === arkChannelId && slot.channelVersion === 2));

    const scopeV2 = buildSearchConditionScope({
      channelId: arkChannelId, channelVersion: 2, nativeSearch: oldSnap.nativeSearch,
      requestedNetworkMode: "on", searchPolicy: "auto", searchRequired: false,
    });
    const scopeV3 = buildSearchConditionScope({
      channelId: arkChannelId, channelVersion: 3, nativeSearch: newSnap.nativeSearch,
      requestedNetworkMode: "on", searchPolicy: "auto", searchRequired: false,
    });
    assert.deepEqual(describeSearchConditionDiff(scopeV2, scopeV3), [
      "channel_version_changed",
      "search_tool_version_changed",
    ]);
  });
}
