import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const baseURL = "http://localhost:3100";
const day = "2026-11-20T08:00:00.000Z";
const nextDay = "2026-11-21T08:00:00.000Z";

function localDatabaseURL() {
  const databaseURL = process.env.DATABASE_URL;
  if (!databaseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseURL).hostname)) {
    throw new Error("Browser flow tests require a local development database");
  }
  return databaseURL;
}

function cleanupAccount(userId: string, email: string, channelIds: string[] = []) {
  execFileSync(process.execPath, [
    "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
    JSON.stringify({ userId, email, channelIds }),
  ], { stdio: "inherit" });
}

async function verifyEmail(userId: string) {
  const sql = postgres(localDatabaseURL(), { max: 1 });
  try {
    await sql`update "user" set email_verified = true where id = ${userId}`;
  } finally {
    await sql.end();
  }
}

function sha(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function insertObservations(input: {
  ownerId: string;
  brandId: string;
  rows: Array<{
    id: string;
    slotId?: string;
    attemptId?: string;
    sourceMode: "model_api" | "consumer_ui";
    captureMethod: "official_api" | "manual";
    questionText: string;
    targetRegion: string;
    observedRegion: string;
    requestedNetworkMode: "on" | "off" | "unknown";
    capturedAt: string;
    recommended: "true" | "false";
  }>;
}) {
  const sql = postgres(localDatabaseURL(), { max: 1 });
  try {
    for (const row of input.rows) {
      await sql`
        insert into answer_observation (
          id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
          fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
          evidence_state, locator_ref, collector_id, missing_reason, created_at,
          target_region, observed_region, new_session, product_mode, network_trigger
        ) values (
          ${row.id}, ${input.brandId}, ${input.ownerId}, ${row.slotId ?? null}, ${row.attemptId ?? null}, ${row.sourceMode}, ${row.captureMethod},
          ${row.questionText}, ${"隔离范围样本，不得用于真实营销。"}, ${sha(row.id)}, ${row.capturedAt},
          ${row.targetRegion}, ${"zh-CN"}, ${row.requestedNetworkMode}, 1, ${"complete"}, ${"complete"},
          null, null, null, ${row.capturedAt}, ${row.targetRegion}, ${row.observedRegion}, ${"unknown"},
          ${"unknown"}, ${"unknown"}
        )`;
      await sql`
        insert into answer_analysis_version (
          id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
          official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
        ) values (
          ${randomUUID()}, ${row.id}, ${input.brandId}, 1, 1, ${"s-m0-06-v1"}, ${"true"}, ${row.recommended},
          ${"false"}, null, ${"classified"}, null, null, null, ${row.capturedAt}
        )`;
    }
  } finally {
    await sql.end();
  }
}

async function seedVersions(ownerId: string, brandId: string, channelId: string) {
  const sql = postgres(localDatabaseURL(), { max: 1 });
  const questionId = randomUUID();
  const promptSetId = randomUUID();
  const firstModel = `fixture-frozen-${"a".repeat(65)}`;
  const models = [
    { requested: firstModel, receipt: { reportedModel: { state: "reported", value: firstModel } } },
    { requested: "fixture-frozen-v2", receipt: { reportedModel: { state: "not_provided" } } },
    { requested: "fixture-frozen-v3", receipt: { modelVersion: "fixture-frozen-v3" } },
  ];
  const samples = models.map((model, index) => ({
    ...model, version: index + 1, id: randomUUID(), slotId: randomUUID(), attemptId: randomUUID(),
  }));
  try {
    await sql`insert into capability_channel (id, vendor_id, kind, created_at)
      values (${channelId}, 'scope-fixture', 'model_api', ${day})`;
    for (const sample of samples) {
      await sql`
        insert into capability_version (
          channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name,
          product_entry, mode, model_version, availability, search_required, citation_capability,
          region_target, region_actual, limits_summary, sop_summary, public_visible, changed_at
        ) values (
          ${channelId}, ${sample.version}, ${randomUUID()}, ${sha(sample.requested)}, ${ownerId},
          'initial-record', 'candidate', 'Scope fixture API', 'official-responses', 'official-api',
          ${sample.requested}, 'isolated fixture', 0, 'complete', 'CN', 'unknown', '', '', 0, ${day}
        )`;
      const runId = randomUUID();
      await sql`
        insert into monitoring_run (
          id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
          repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
          requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
          status, sampling_complete, created_at
        ) values (
          ${runId}, ${brandId}, ${ownerId}, ${randomUUID()}, ${sha(runId)}, 'model_api', ${promptSetId},
          1, 1, 1, 1, 1, 1, 'CN', 'zh-CN', 'off', 'CNY', 10, 10, 0, 'succeeded', 1, ${day}
        )`;
      await sql`
        insert into monitoring_slot (
          id, run_id, brand_id, question_id, natural_question, channel_id, channel_version, repeat_index,
          status, created_at, adopted_attempt_id, late
        ) values (
          ${sample.slotId}, ${runId}, ${brandId}, ${questionId}, 1, ${channelId}, ${sample.version},
          1, 'succeeded', ${day}, ${sample.attemptId}, 0
        )`;
      await sql`
        insert into monitoring_attempt (
          id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, raw_text,
          cost_state, receipt, created_at
        ) values (
          ${sample.attemptId}, ${sample.slotId}, ${runId}, ${brandId}, 'sampling', 1, 'official_api', 0,
          'adopted', '隔离范围样本，不得用于真实营销。', 'none', ${JSON.stringify({
            ...sample.receipt, responseId: null, networkTrigger: "not_triggered", citationSetState: "complete", citations: [],
          })}, ${day}
        )`;
    }
  } finally {
    await sql.end();
  }
  await insertObservations({
    ownerId, brandId,
    rows: samples.map((sample) => ({
      ...sample, sourceMode: "model_api", captureMethod: "official_api", questionText: "同题版本样本",
      targetRegion: "CN", observedRegion: "US", requestedNetworkMode: "off", capturedAt: day,
      recommended: sample.version === 1 ? "true" : "false",
    })),
  });
  return samples;
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const width = window.innerWidth;
    if (document.documentElement.scrollWidth <= width) return null;
    return { scrollWidth: document.documentElement.scrollWidth, width };
  });
  expect(overflow).toBeNull();
}

test("evidence scope stays on overview, answers and detail in both locales", async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(20_000);
  const email = `scope-${randomBytes(8).toString("hex")}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  const channelId = randomUUID();
  let userId = "";
  const ids = {
    consumer: randomUUID(),
    officialOff: randomUUID(),
    officialOtherRegion: randomUUID(),
    officialOn: randomUUID(),
    officialUnknown: randomUUID(),
    officialLater: randomUUID(),
  };
  try {
    const policyVersion = publishedRetentionVersion();
    const registered = await registerTestAccount(context, { name: "范围验收", email, password });
    expect(registered.status()).toBe(200);
    userId = (await registered.json()).user.id as string;
    await verifyEmail(userId);
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/dashboard/brands/new");
    await page.getByLabel("品牌名称", { exact: true }).fill("范围样本品牌");
    await page.getByLabel("一句话业务", { exact: true }).fill("合成品牌，仅用于隔离验收。");
    await page.getByLabel("官网地址", { exact: true }).fill("https://scope-brand.example.com");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByLabel("竞品", { exact: true }).fill("对照品牌");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("checkbox", { name: `我接受保留策略版本 ${policyVersion}`, exact: true }).check();
    await page.getByRole("button", { name: "保存品牌", exact: true }).click();
    await expect(page.getByRole("heading", { name: "范围样本品牌", exact: true })).toBeVisible();
    const brandId = page.url().match(/\/brands\/([0-9a-f-]{36})/)?.[1];
    expect(brandId).toBeTruthy();
    await insertObservations({
      ownerId: userId,
      brandId: brandId!,
      rows: [
        { id: ids.consumer, sourceMode: "consumer_ui", captureMethod: "manual", questionText: "消费者样本", targetRegion: "CN", observedRegion: "SG", requestedNetworkMode: "off", capturedAt: day, recommended: "true" },
        { id: ids.officialOff, sourceMode: "model_api", captureMethod: "official_api", questionText: "官方关联网", targetRegion: "CN", observedRegion: "SG", requestedNetworkMode: "off", capturedAt: day, recommended: "true" },
        { id: ids.officialOtherRegion, sourceMode: "model_api", captureMethod: "official_api", questionText: "官方其他地区", targetRegion: "US", observedRegion: "SG", requestedNetworkMode: "off", capturedAt: day, recommended: "true" },
        { id: ids.officialOn, sourceMode: "model_api", captureMethod: "official_api", questionText: "官方开联网", targetRegion: "CN", observedRegion: "CN", requestedNetworkMode: "on", capturedAt: day, recommended: "false" },
        { id: ids.officialUnknown, sourceMode: "model_api", captureMethod: "official_api", questionText: "官方未知联网", targetRegion: "CN", observedRegion: "CN", requestedNetworkMode: "unknown", capturedAt: day, recommended: "true" },
        { id: ids.officialLater, sourceMode: "model_api", captureMethod: "official_api", questionText: "官方次日", targetRegion: "CN", observedRegion: "SG", requestedNetworkMode: "off", capturedAt: nextDay, recommended: "true" },
      ],
    });

    await page.goto(`/dashboard/monitoring/overview?brandId=${brandId}`);
    const overview = page.locator("#main-content");
    await expect(overview.getByRole("heading", { name: "可解释概览", exact: true })).toBeVisible();
    await overview.getByRole("combobox", { name: "轨道", exact: true }).selectOption("consumer_ui");
    await overview.getByRole("button", { name: "应用筛选", exact: true }).click();
    await expect(page).toHaveURL(/sourceMode=consumer_ui/);
    await expect(page.getByText("消费者样本", { exact: true })).toBeVisible();
    await expect(page.getByText("官方关联网", { exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "查看回答列表", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`sourceMode=consumer_ui`));
    await expect(page.getByText("当前范围 1 条回答", { exact: true })).toBeVisible();
    await expect(page.getByText("消费者样本", { exact: true })).toBeVisible();
    await expect(page.getByText("官方关联网", { exact: true })).toHaveCount(0);
    const consumerEvidence = page.getByRole("link", { name: "查看证据", exact: true });
    await expect(consumerEvidence).toHaveAttribute("href", new RegExp(ids.consumer));
    await page.getByRole("link", { name: "返回概览", exact: true }).click();
    await expect(page).toHaveURL(/sourceMode=consumer_ui/);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("#overview-source-mode")).toHaveValue("consumer_ui");

    await page.locator("#overview-region").fill("CN");
    await page.locator("#overview-network").selectOption("off");
    await page.locator("#overview-from").fill("2026-11-20T00:00:00.000Z");
    await page.locator("#overview-to").fill("2026-11-20T23:59:59.999Z");
    await page.locator("#overview-source-mode").selectOption("model_api");
    await expect(page.locator("#overview-region")).toHaveValue("CN");
    await expect(page.locator("#overview-source-mode")).toHaveValue("model_api");
    await page.getByRole("button", { name: "应用筛选", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/sourceMode=model_api/);
    await expect(page).toHaveURL(/region=CN/);
    await expect(page).toHaveURL(/requestedNetworkMode=off/);
    await expect(page.getByText("官方关联网", { exact: true })).toBeVisible();
    for (const excluded of ["消费者样本", "官方其他地区", "官方开联网", "官方未知联网", "官方次日"]) {
      await expect(page.getByText(excluded, { exact: true })).toHaveCount(0);
    }
    await page.getByRole("link", { name: "查看回答列表", exact: true }).click();
    await expect(page.getByText("当前范围 1 条回答", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "AI 回答列表", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "相关入口" })).toBeVisible();
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "查看证据", exact: true })).toHaveAttribute("href", new RegExp(`${ids.officialOff}.*region=CN`));
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page);
      if (width === 375) {
        const back = page.getByRole("link", { name: "返回概览", exact: true });
        await back.focus();
        await expect(back).toBeFocused();
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "查看证据", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/evidence/${ids.officialOff}`));
    await expect(page).toHaveURL(/requestedNetworkMode=off/);
    await page.getByRole("link", { name: "返回回答列表", exact: true }).click();
    await expect(page).toHaveURL(/region=CN/);
    await expect(page).toHaveURL(/requestedNetworkMode=off/);
    await expect(page.getByText("官方关联网", { exact: true })).toBeVisible();
    await expect(page.getByText("官方未知联网", { exact: true })).toHaveCount(0);

    await page.getByLabel("界面语言", { exact: true }).selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveURL(/track=model_api/);
    await expect(page).toHaveURL(/region=CN/);
    await expect(page.getByRole("heading", { name: "AI answer list", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Related entries" })).toBeVisible();
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByText("1 answer in this scope", { exact: true })).toBeVisible();
    await expect(page.getByText("官方关联网", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "View evidence", exact: true })).toHaveAttribute("href", new RegExp(ids.officialOff));
    await expect(page.locator("#overview-region")).toHaveValue("CN");
    await expect(page.locator("#overview-network")).toHaveValue("off");
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page);
      if (width === 375) {
        const back = page.getByRole("link", { name: "Back to overview", exact: true });
        await back.focus();
        await expect(back).toBeFocused();
      }
    }

    await page.locator("#overview-region").fill("JP");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page.getByText("0 answers in this scope", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "AI answer list", exact: true })).toBeVisible();
    await expect(page.getByText("This scope has no samples. Change the track, target region, requested network, or time above.", { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 375, height: 900 });
    await expectNoOverflow(page);
    await expect(page.locator("#overview-region")).toBeVisible();
    await expect(page.getByText("官方关联网", { exact: true })).toHaveCount(0);

    const [v1Sample, v2Sample, legacySample] = await seedVersions(userId, brandId!, channelId);
    const v1 = `${channelId}@1`;
    const v2 = `${channelId}@2`;
    const scope = new URLSearchParams({
      brandId: brandId!, sourceMode: "model_api", region: "CN", requestedNetworkMode: "off",
      from: "2026-11-20T00:00:00.000Z", to: "2026-11-20T23:59:59.999Z",
    });
    const requestScoped = (path: string, channel?: string) => context.request.get(
      `/api/monitoring/${path}?${scope}${channel ? `&channel=${encodeURIComponent(channel)}` : ""}`,
    );
    const auto = await requestScoped("overview");
    expect(auto.status()).toBe(200);
    expect(await auto.json()).toMatchObject({
      channelSelectionRequired: true, metrics: { recommended: { equalWeight: null } }, answers: [],
    });
    for (const [channel, id, recommendation] of [[v1, v1Sample.id, 1], [v2, v2Sample.id, 0]] as const) {
      const metricResponse = await requestScoped("overview", channel);
      const answerResponse = await requestScoped("answers", channel);
      expect(metricResponse.status()).toBe(200);
      expect(answerResponse.status()).toBe(200);
      expect(await metricResponse.json()).toMatchObject({
        scope: { channel, sourceMode: "model_api", region: "CN", requestedNetworkMode: "off" },
        channelSelectionRequired: false, sampleIds: [id],
        metrics: { recommended: { equalWeight: recommendation, pooled: { denominator: 1 } } },
      });
      expect((await answerResponse.json()).answers.map((answer: { observationId: string }) => answer.observationId)).toEqual([id]);
    }
    expect((await requestScoped("answers", "v1")).status()).toBe(400);
    const outsiderEmail = `scope-outsider-${randomBytes(8).toString("hex")}@example.invalid`;
    const outsider = await browser.newContext({ baseURL });
    let outsiderId: string | undefined;
    try {
      const response = await registerTestAccount(outsider, { name: "Outside scope", email: outsiderEmail, password });
      expect(response.status()).toBe(200);
      outsiderId = (await response.json()).user.id;
      for (const path of ["overview", "answers"]) {
        expect((await outsider.request.get(`/api/monitoring/${path}?${scope}&channel=${encodeURIComponent(v1)}`)).status()).toBe(404);
      }
      expect((await outsider.request.get(`/api/monitoring/answers/${v1Sample.id}`, {
        headers: { Origin: baseURL },
      })).status()).toBe(404);
    } finally {
      await outsider.close();
      if (outsiderId) cleanupAccount(outsiderId, outsiderEmail);
    }

    await page.goto(`/dashboard/monitoring/overview?${scope}`);
    await expect(page.getByRole("status").filter({ hasText: "Choose one version above" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recommendation rate", exact: true })).toHaveCount(0);
    const version = page.getByRole("combobox", { name: "Official channel version", exact: true });
    await version.focus();
    await page.keyboard.press("ArrowDown");
    await expect(version).toHaveValue(v1);
    await page.getByRole("button", { name: "Apply filters", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/channel=.*%401/);
    await expect(page.getByRole("rowheader", { name: "同题版本样本", exact: true })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Recommendation rate", exact: true }).locator(".."))
      .toContainText("100.0%");
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page);
      if (width === 375) await page.screenshot({ path: test.info().outputPath("en-official-version-overview-375.png") });
    }
    await page.getByRole("link", { name: "View answers", exact: true }).click();
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page);
    }
    await page.getByRole("link", { name: "View evidence", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/evidence/${v1Sample.id}.*channel=.*%401`));
    await page.reload();
    await expect(page.getByText("隔离范围样本，不得用于真实营销。", { exact: true })).toBeVisible();
    await page.getByLabel("Interface language", { exact: true }).selectOption("zh-CN");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await page.getByRole("link", { name: "返回回答列表", exact: true }).click();
    const chineseVersion = page.getByRole("combobox", { name: "官方通道版本", exact: true });
    await expect(chineseVersion).toHaveValue(v1);
    await expect(page.getByRole("link", { name: "查看证据", exact: true })).toHaveAttribute("href", new RegExp(v1Sample.id));
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page);
      if (width === 768) {
        await page.getByRole("heading", { name: "AI 回答列表", exact: true }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: test.info().outputPath("zh-CN-official-version-answers-768.png") });
      }
    }
    await page.getByRole("link", { name: "返回概览", exact: true }).click();
    await expect(chineseVersion).toHaveValue(v1);
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page);
    }
    await chineseVersion.selectOption(v2);
    await page.getByRole("button", { name: "应用筛选", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/channel=.*%402/);
    await expect(page.getByRole("heading", { name: "推荐率", exact: true }).locator("..")).toContainText("0.0%");
    await page.getByRole("link", { name: "查看回答列表", exact: true }).click();
    await expect(chineseVersion).toHaveValue(v2);
    await expect(page.getByRole("link", { name: "查看证据", exact: true })).toHaveAttribute("href", new RegExp(v2Sample.id));
    await chineseVersion.selectOption("unknown");
    await page.getByRole("button", { name: "应用筛选", exact: true }).click();
    await expect(page.getByRole("link", { name: "查看证据", exact: true })).toHaveAttribute("href", new RegExp(ids.officialOff));

    const modelValue = (label: string) => page.getByText(label, { exact: true }).locator("..").locator("dd");
    const locales = [
      { locale: "zh-CN", requested: "请求模型", reported: "回执实报模型", omitted: "供应商未提供模型", legacy: "历史记录未区分", back: "返回回答列表", conditions: "采样条件" },
      { locale: "en", requested: "Requested model", reported: "Provider-reported model", omitted: "Provider did not supply a model", legacy: "Legacy receipt did not distinguish", back: "Back to answers", conditions: "Sampling conditions" },
    ];
    for (const { locale, requested, reported, omitted, legacy, back, conditions } of locales) {
      for (const [sample, displayed] of [[v1Sample, v1Sample.requested], [v2Sample, omitted], [legacySample, legacy]] as const) {
        await page.goto(`/dashboard/monitoring/evidence/${sample.id}`);
        if (locale === "en" && sample === v1Sample) {
          await page.getByLabel("界面语言", { exact: true }).selectOption("en");
          await expect(page).toHaveURL(new RegExp(`/evidence/${sample.id}`));
        }
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(modelValue(requested)).toHaveText(sample.requested);
        await expect(modelValue(reported)).toHaveText(displayed);
        if (sample === v1Sample) {
          await page.reload();
          await expect(modelValue(reported)).toHaveText(displayed);
          for (const width of [375, 768, 1440]) {
            await page.setViewportSize({ width, height: 900 });
            await expectNoOverflow(page);
            if (width === 375) {
              const sampling = page.getByRole("heading", { name: conditions, exact: true }).locator("..");
              await sampling.screenshot({ path: test.info().outputPath(`${locale}-official-models-375.png`) });
            }
          }
          await page.getByRole("link", { name: back, exact: true }).focus();
          await page.keyboard.press("Enter");
          await expect(page).toHaveURL(/\/monitoring\/answers\?/);
        }
      }
      await page.goto(`/dashboard/monitoring/evidence/${ids.consumer}`);
      await expect(page.getByText("隔离范围样本，不得用于真实营销。", { exact: true })).toBeVisible();
      await expect(modelValue(requested)).toHaveCount(0);
      await expect(modelValue(reported)).toHaveCount(0);
    }

    await test.step("Observed region intersects target, track and window across locale and detail navigation", async () => {
      const actualCN = randomUUID();
      const actualUnknown = randomUUID();
      await insertObservations({
        ownerId: userId!,
        brandId: brandId!,
        rows: [
          { id: actualCN, sourceMode: "model_api", captureMethod: "official_api", questionText: "实际地区 CN", targetRegion: "CN", observedRegion: "CN", requestedNetworkMode: "off", capturedAt: day, recommended: "true" },
          { id: actualUnknown, sourceMode: "model_api", captureMethod: "official_api", questionText: "实际地区未知", targetRegion: "CN", observedRegion: "unknown", requestedNetworkMode: "off", capturedAt: day, recommended: "true" },
        ],
      });
      const observedScope = new URLSearchParams(scope);
      observedScope.set("channel", "unknown");
      const listURL = `/dashboard/monitoring/answers?${observedScope}`;
      const apiURL = `/api/monitoring/answers?${observedScope}`;
      const rows = page.locator("li[id^='answer-']");
      await page.goto(listURL);
      await expect(rows).toHaveCount(3);
      const actualEn = page.getByLabel("Observed sampling region", { exact: true });
      await expect(actualEn).toHaveAccessibleDescription(/planned-slot denominator/);
      await actualEn.fill("sg");
      await page.getByRole("button", { name: "Apply filters", exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(actualEn).toHaveValue("SG");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAttribute("id", `answer-${ids.officialOff}`);
      await page.reload();
      await expect(actualEn).toHaveValue("SG");
      await expect(rows.first()).toHaveAttribute("id", `answer-${ids.officialOff}`);
      await page.getByRole("link", { name: "View evidence", exact: true }).click();
      await expect(modelValue("Target region")).toHaveText("CN");
      await expect(modelValue("Observed region")).toHaveText("SG");
      await page.getByLabel("Interface language", { exact: true }).selectOption("zh-CN");
      await expect(modelValue("目标地区")).toHaveText("CN");
      await expect(modelValue("实际地区")).toHaveText("SG");
      await page.getByRole("link", { name: "返回回答列表", exact: true }).click();
      const actualZh = page.getByLabel("实际采样地区", { exact: true });
      await expect(actualZh).toHaveValue("SG");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAttribute("id", `answer-${ids.officialOff}`);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expectNoOverflow(page);
        if (width === 375) {
          await actualZh.scrollIntoViewIfNeeded();
          await page.screenshot({ path: test.info().outputPath("zh-CN-observed-region-375.png") });
        }
      }
      await actualZh.fill("unknown");
      await page.getByRole("button", { name: "应用筛选", exact: true }).click();
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAttribute("id", `answer-${actualUnknown}`);
      await page.getByLabel("界面语言", { exact: true }).selectOption("en");
      await expect(actualEn).toHaveValue("unknown");
      await expect(rows.first()).toHaveAttribute("id", `answer-${actualUnknown}`);
      await page.getByRole("link", { name: "Clear list filters", exact: true }).click();
      await expect(actualEn).toHaveValue("");
      await expect(page.locator("#overview-region")).toHaveValue("CN");
      await expect(rows).toHaveCount(3);
      await actualEn.fill("JP");
      await page.getByRole("button", { name: "Apply filters", exact: true }).click();
      await expect(page.getByText("0 matching answers", { exact: true })).toBeVisible();
      for (const [actual, id] of [["SG", ids.officialOff], ["unknown", actualUnknown], ["CN", actualCN]]) {
        const response = await context.request.get(`${apiURL}&observedRegion=${actual}`);
        expect(response.status()).toBe(200);
        const result = await response.json();
        expect(result.scope).toMatchObject({ region: "CN", observedRegion: actual });
        expect(result.answers.map((answer: { observationId: string }) => answer.observationId)).toEqual([id]);
      }
      expect((await context.request.get(`${apiURL}&observedRegion=SG&observedRegion=CN`)).status()).toBe(400);
      expect((await context.request.get(`${apiURL}&observedRegion=Singapore`)).status()).toBe(400);
    });

    await test.step("Multiple frozen search policies under one official channel stay separated across overview, answers, detail, and home", async () => {
      const condChannelId = randomUUID();
      const condChannel = `${condChannelId}@1`;
      const condSetId = randomUUID();
      const condClusterId = randomUUID();
      const condQ1 = randomUUID();
      const pAutoOpt = randomUUID();
      const pAutoReq = randomUUID();
      const pForcedReq = randomUUID();
      const autoOptObs = randomUUID();
      const autoReqObs = randomUUID();
      const forcedObs = randomUUID();
      const legacyObs = randomUUID();
      const nativeJson = JSON.stringify({ tool: "web_search", version: "1", forced: true, includeSources: true });
      const triggeredReceipt = JSON.stringify({
        responseId: "resp-trig",
        reportedModel: { state: "not_provided" },
        networkTrigger: "triggered",
        citationSetState: "complete",
        citations: [],
        searchEvidence: {
          reason: "completed",
          actions: [{ id: "ws1", type: "search", status: "completed", access: "web", error: false, queries: ["测试"], sources: [] }],
          truncated: false,
        },
      });
      const notTriggeredReceipt = JSON.stringify({
        responseId: "resp-notrig",
        reportedModel: { state: "not_provided" },
        networkTrigger: "not_triggered",
        citationSetState: "complete",
        citations: [],
        searchEvidence: {
          reason: "exhaustive",
          actions: [],
          truncated: false,
        },
      });

      const sql = postgres(localDatabaseURL(), { max: 1 });
      try {
        try {
          await sql`insert into capability_channel (id, vendor_id, kind, created_at)
            values (${condChannelId}, 'cond-fixture', 'model_api', ${day})`;
          await sql`insert into capability_version (
            channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name,
            product_entry, mode, model_version, availability, native_search, search_required, citation_capability,
            region_target, region_actual, limits_summary, sop_summary, verified_at, expires_at, public_visible, changed_at
          ) values (
            ${condChannelId}, 1, ${randomUUID()}, ${sha("cond-cap")}, ${userId}, 'verification', 'verified',
            'Condition Fixture API', 'official-responses', 'official-api', 'fixture-model', 'up',
            ${nativeJson}, 0, 'complete', 'CN', 'unknown', '', '', ${day}, '2027-12-01T00:00:00.000Z', 0, ${day}
          )`;
          await sql`insert into prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
            values (${brandId!}, ${condSetId}, ${condSetId}, 1, 1, 'CN', 'zh-CN', ${JSON.stringify({
              clusters: [{ id: condClusterId, audience: "买家", intent: "对比", primaryPage: "", conversionAction: "" }],
              questions: [{
                id: condQ1, clusterId: condClusterId, text: "策略分离验证题", source: "manual", sourceNote: "",
                type: "discovery", stage: "awareness", region: "CN", language: "zh-CN",
                status: "confirmed", acceptSimilar: false, primary: true,
              }],
            })}, ${day})`;

          for (const [protoId, policy, required] of [
            [pAutoOpt, "auto", 0], [pAutoReq, "auto", 1], [pForcedReq, "forced", 1],
          ] as const) {
            await sql`insert into sampling_protocol (
              id, protocol_id, brand_id, owner_id, version, new_session_required, search_policy, search_required,
              target_region, timezone, status, fingerprint, operation_id, created_at
            ) values (
              ${randomUUID()}, ${protoId}, ${brandId!}, ${userId}, 1, 0, ${policy}, ${required},
              'CN', 'UTC', 'frozen', ${sha(protoId)}, ${randomUUID()}, ${day}
            )`;
          }

          for (const [obsId, protoId, policy, receipt, trigger, rec] of [
            [autoOptObs, pAutoOpt, "auto", notTriggeredReceipt, "not_triggered", "true"],
            [autoReqObs, pAutoReq, "auto", triggeredReceipt, "triggered", "false"],
            [forcedObs, pForcedReq, "forced", triggeredReceipt, "triggered", "true"],
            [legacyObs, null, null, notTriggeredReceipt, "not_triggered", "true"],
          ] as const) {
            const runId = randomUUID();
            const slotId = randomUUID();
            const attemptId = randomUUID();
            await sql`insert into monitoring_run (
              id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
              repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
              search_policy, requested_network_mode, currency, upper_minor, estimate_high_minor,
              customer_payable_minor, status, sampling_complete, created_at
            ) values (
              ${runId}, ${brandId!}, ${userId}, ${randomUUID()}, ${sha(runId)}, 'model_api', ${condSetId}, 1,
              1, 1, 1, 1, 1, 'CN', 'zh-CN', ${policy}, 'on', 'CNY', 10, 10, 0, 'succeeded', 1, ${day}
            )`;
            if (protoId) {
              await sql`insert into run_protocol_pin (run_id, brand_id, owner_id, protocol_id, version, created_at)
                values (${runId}, ${brandId!}, ${userId}, ${protoId}, 1, ${day})`;
            }
            await sql`insert into monitoring_slot (
              id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
              repeat_index, status, created_at, adopted_attempt_id, late
            ) values (
              ${slotId}, ${runId}, ${brandId!}, ${condQ1}, 1, ${condChannelId}, 1, 1, 'succeeded', ${day}, ${attemptId}, 0
            )`;
            await sql`insert into monitoring_attempt (
              id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition,
              raw_text, cost_state, receipt, created_at
            ) values (
              ${attemptId}, ${slotId}, ${runId}, ${brandId!}, 'sampling', 1, 'official_api', 0,
              'adopted', '策略分离隔离回答。', 'none', ${receipt}, ${day}
            )`;
            await sql`insert into answer_observation (
              id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
              fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
              evidence_state, locator_ref, collector_id, missing_reason, created_at, target_region, observed_region,
              new_session, product_mode, network_trigger
            ) values (
              ${obsId}, ${brandId!}, ${userId}, ${slotId}, ${attemptId}, 'model_api', 'official_api',
              '策略分离验证题', '策略分离隔离回答。', ${sha(obsId)}, ${day}, 'CN', 'zh-CN', 'on', 1,
              'complete', 'complete', null, null, null, ${day}, 'CN', 'unknown', 'true', 'unknown', ${trigger}
            )`;
            await sql`insert into answer_analysis_version (
              id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
              official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
            ) values (
              ${randomUUID()}, ${obsId}, ${brandId!}, 1, 1, 's-m0-06-v2', 'true', ${rec}, 'false',
              null, 'classified', null, null, null, ${day}
            )`;
          }
        } finally {
          await sql.end();
        }

        const condScope = new URLSearchParams({
          brandId: brandId!, sourceMode: "model_api", channel: condChannel, region: "CN", requestedNetworkMode: "on",
        });
        const overviewRes = await context.request.get(`/api/monitoring/overview?${condScope}`);
        expect(overviewRes.status()).toBe(200);
        const overviewJson = await overviewRes.json();
        expect(overviewJson.conditionSelectionRequired).toBe(true);
        expect(overviewJson.conditionOptions).toHaveLength(4);
        expect(overviewJson.metrics.recommended.equalWeight).toBeNull();

        const autoOpt = overviewJson.conditionOptions.find((o: { protocolId: string | null }) => o.protocolId === pAutoOpt);
        const legacyOpt = overviewJson.conditionOptions.find((o: { protocolId: string | null }) => o.protocolId === null);
        expect(legacyOpt.incomplete).toBe(true);

        // Invalid & cross-brand condition checks
        expect((await context.request.get(`/api/monitoring/overview?${condScope}&condition=bad`)).status()).toBe(400);
        expect((await context.request.get(`/api/monitoring/answers?${condScope}&condition=bad`)).status()).toBe(400);
        expect((await context.request.get(`/api/monitoring/overview?${condScope}&condition=${autoOpt.value}&condition=${legacyOpt.value}`)).status()).toBe(400);
        const missingRes = await context.request.get(`/api/monitoring/overview?${condScope}&condition=cond_${"0".repeat(32)}`);
        expect(missingRes.status()).toBe(200);
        expect(await missingRes.json()).toMatchObject({ conditionNotFound: true, sampleCount: 0, answers: [] });

        // Workspace home hides merged KPIs
        await page.goto(`/dashboard?brandId=${brandId}`);
        await expect(page.getByRole("heading", { name: "Recommendation rate", exact: true })).toHaveCount(0);

        // Overview before selection hides merged KPIs and shows legacy incomplete badge
        await page.goto(`/dashboard/monitoring/overview?${condScope}`);
        await expect(page.getByRole("status").filter({ hasText: /multiple frozen search policies/i })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Recommendation rate", exact: true })).toHaveCount(0);
        await expect(page.getByText("Incomplete conditions", { exact: true }).first()).toBeVisible();

        // Select auto+optional via keyboard dropdown
        const condSelect = page.getByRole("combobox", { name: "Frozen sampling condition", exact: true });
        await condSelect.focus();
        await condSelect.selectOption(autoOpt.value);
        await page.getByRole("button", { name: "Apply filters", exact: true }).focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(new RegExp(`condition=${autoOpt.value}`));
        await expect(page.getByRole("heading", { name: "Recommendation rate", exact: true }).locator("..")).toContainText("100.0%");

        // Drill down to answers -> evidence -> back to answers -> back to overview preserving condition
        await page.getByRole("link", { name: "View answers for this condition", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`condition=${autoOpt.value}`));
        await expect(page.locator("li[id^='answer-']")).toHaveCount(1);
        await expect(page.locator("li[id^='answer-']").first()).toHaveAttribute("id", `answer-${autoOptObs}`);
        await page.getByRole("link", { name: "View evidence", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`/evidence/${autoOptObs}.*condition=${autoOpt.value}`));
        await page.getByLabel("Interface language", { exact: true }).selectOption("zh-CN");
        await page.getByRole("link", { name: "返回回答列表", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`condition=${autoOpt.value}`));
        await page.getByRole("link", { name: "返回概览", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`condition=${autoOpt.value}`));
        for (const width of [375, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await expectNoOverflow(page);
        }

        // Cross-brand/nonexistent condition renders status banner with 0 samples
        await page.goto(`/dashboard/monitoring/overview?${condScope}&condition=cond_${"0".repeat(32)}`);
        await expect(page.getByRole("status").filter({ hasText: "不会回退为全量统计" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "推荐率", exact: true })).toHaveCount(0);
      } finally {
        const cleanSql = postgres(localDatabaseURL(), { max: 1 });
        try {
          await cleanSql`delete from capability_version where channel_id = ${condChannelId}`;
          await cleanSql`delete from capability_channel where id = ${condChannelId}`;
        } finally {
          await cleanSql.end();
        }
      }
    });

    await test.step("Fixed-question coverage retains missing, failed, partial-citation and zero-eligible rows and keeps legacy unknown", async () => {
      const fxChannelId = randomUUID();
      const fxChannel = `${fxChannelId}@1`;
      const fxPartialChannelId = randomUUID();
      const fxPartialChannel = `${fxPartialChannelId}@1`;
      const fxZeroChannelId = randomUUID();
      const fxZeroChannel = `${fxZeroChannelId}@1`;
      const fxSetId = randomUUID();
      const fxClusterId = randomUUID();
      const q1 = randomUUID();
      const q2 = randomUUID();
      const q3 = randomUUID();
      const fxRunId = randomUUID();
      const fxFailedSlotId = randomUUID();
      const fxFailedSlotId2 = randomUUID();
      const sql = postgres(localDatabaseURL(), { max: 1 });
      try {
        try {
          for (const chId of [fxChannelId, fxPartialChannelId, fxZeroChannelId]) {
            await sql`insert into capability_channel (id, vendor_id, kind, created_at)
              values (${chId}, 'fx-cov-fixture', 'model_api', ${day})`;
            await sql`insert into capability_version (
              channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name,
              product_entry, mode, model_version, availability, search_required, citation_capability,
              region_target, region_actual, limits_summary, sop_summary, verified_at, expires_at, public_visible, changed_at
            ) values (
              ${chId}, 1, ${randomUUID()}, ${sha(`fx-${chId}`)}, ${userId}, 'verification', 'verified',
              'Fixed Coverage API', 'official-responses', 'official-api', 'fixture-model', 'up',
              0, 'complete', 'CN', 'unknown', '', '', ${day}, '2027-12-01T00:00:00.000Z', 0, ${day}
            )`;
          }
          await sql`insert into prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
            values (${brandId!}, ${fxSetId}, ${fxSetId}, 1, 1, 'CN', 'zh-CN', ${JSON.stringify({
              clusters: [{ id: fxClusterId, audience: "买家", intent: "选型", primaryPage: "", conversionAction: "" }],
              questions: [
                { id: q1, clusterId: fxClusterId, text: "固定覆盖题一", source: "manual", sourceNote: "", type: "discovery", stage: "awareness", region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: true },
                { id: q2, clusterId: fxClusterId, text: "固定覆盖题二", source: "manual", sourceNote: "", type: "discovery", stage: "awareness", region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: true },
                { id: q3, clusterId: fxClusterId, text: "固定覆盖题三", source: "manual", sourceNote: "", type: "discovery", stage: "awareness", region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: true },
              ],
            })}, ${day})`;

          // 1) AC-M0-07-2: Q1 1/2, Q2 3/3, Q3 failed -> 75.0%, pooled 4/5 (80.0%), coverage 2/3
          await sql`insert into monitoring_run (
            id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
            repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
            requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
            status, sampling_complete, created_at
          ) values (
            ${fxRunId}, ${brandId!}, ${userId}, ${randomUUID()}, ${sha(fxRunId)}, 'model_api', ${fxSetId}, 1,
            2, 3, 3, 1, 6, 'CN', 'zh-CN', 'off', 'CNY', 10, 60, 0, 'partial', 1, ${day}
          )`;
          const samples1: Array<[string, string, number, string, string]> = [
            [q1, "固定覆盖题一", 1, "true", "complete"],
            [q1, "固定覆盖题一", 2, "false", "complete"],
            [q2, "固定覆盖题二", 1, "true", "complete"],
            [q2, "固定覆盖题二", 2, "true", "complete"],
          ];
          for (const [qId, qText, repeatIndex, rec, citState] of samples1) {
            const slotId = randomUUID();
            const attemptId = randomUUID();
            const obsId = randomUUID();
            await sql`insert into monitoring_slot (
              id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
              repeat_index, status, created_at, adopted_attempt_id, late
            ) values (${slotId}, ${fxRunId}, ${brandId!}, ${qId}, 1, ${fxChannelId}, 1, ${repeatIndex}, 'succeeded', ${day}, ${attemptId}, 0)`;
            await sql`insert into monitoring_attempt (
              id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, raw_text, cost_state, receipt, created_at
            ) values (${attemptId}, ${slotId}, ${fxRunId}, ${brandId!}, 'sampling', 1, 'official_api', 0, 'adopted', '固定覆盖回答。', 'none', ${JSON.stringify({ responseId: "resp", reportedModel: { state: "not_provided" }, networkTrigger: "not_triggered", citationSetState: citState, citations: [] })}, ${day})`;
            await sql`insert into answer_observation (
              id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
              fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
              evidence_state, created_at, target_region, observed_region, new_session, product_mode, network_trigger
            ) values (${obsId}, ${brandId!}, ${userId}, ${slotId}, ${attemptId}, 'model_api', 'official_api', ${qText}, '固定覆盖回答。', ${sha(obsId)}, ${day}, 'CN', 'zh-CN', 'off', 1, ${citState}, 'complete', ${day}, 'CN', 'unknown', 'true', 'unknown', 'not_triggered')`;
            await sql`insert into answer_analysis_version (
              id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
              official_site_cited, status, created_at
            ) values (${randomUUID()}, ${obsId}, ${brandId!}, 1, 1, 's-m0-06-v2', 'true', ${rec}, 'false', 'classified', ${day})`;
          }
          await sql`insert into monitoring_slot (
            id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
            repeat_index, status, created_at, adopted_attempt_id, late
          ) values (${fxFailedSlotId}, ${fxRunId}, ${brandId!}, ${q3}, 1, ${fxChannelId}, 1, 1, 'failed', ${day}, null, 0)`;
          await sql`insert into monitoring_slot (
            id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
            repeat_index, status, created_at, adopted_attempt_id, late
          ) values (${fxFailedSlotId2}, ${fxRunId}, ${brandId!}, ${q3}, 1, ${fxChannelId}, 1, 2, 'failed', ${day}, null, 0)`;
          // Third sample for Q2 in a separate 1-question run so Q2 is 3/3 (AC-M0-07-2)
          const fxQ2RunId = randomUUID();
          const fxQ2SlotId = randomUUID();
          const fxQ2AttemptId = randomUUID();
          const fxQ2ObsId = randomUUID();
          await sql`insert into monitoring_run (
            id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
            repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
            requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
            status, sampling_complete, created_at
          ) values (
            ${fxQ2RunId}, ${brandId!}, ${userId}, ${randomUUID()}, ${sha(fxQ2RunId)}, 'model_api', ${fxSetId}, 1,
            1, 1, 1, 1, 1, 'CN', 'zh-CN', 'off', 'CNY', 10, 10, 0, 'succeeded', 1, ${day}
          )`;
          await sql`insert into monitoring_slot (
            id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
            repeat_index, status, created_at, adopted_attempt_id, late
          ) values (${fxQ2SlotId}, ${fxQ2RunId}, ${brandId!}, ${q2}, 1, ${fxChannelId}, 1, 1, 'succeeded', ${day}, ${fxQ2AttemptId}, 0)`;
          await sql`insert into monitoring_attempt (
            id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, raw_text, cost_state, receipt, created_at
          ) values (${fxQ2AttemptId}, ${fxQ2SlotId}, ${fxQ2RunId}, ${brandId!}, 'sampling', 1, 'official_api', 0, 'adopted', '固定覆盖回答。', 'none', ${JSON.stringify({ responseId: "resp", reportedModel: { state: "not_provided" }, networkTrigger: "not_triggered", citationSetState: "complete", citations: [] })}, ${day})`;
          await sql`insert into answer_observation (
            id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
            fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
            evidence_state, created_at, target_region, observed_region, new_session, product_mode, network_trigger
          ) values (${fxQ2ObsId}, ${brandId!}, ${userId}, ${fxQ2SlotId}, ${fxQ2AttemptId}, 'model_api', 'official_api', '固定覆盖题二', '固定覆盖回答。', ${sha(fxQ2ObsId)}, ${day}, 'CN', 'zh-CN', 'off', 1, 'complete', 'complete', ${day}, 'CN', 'unknown', 'true', 'unknown', 'not_triggered')`;
          await sql`insert into answer_analysis_version (
            id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
            official_site_cited, status, created_at
          ) values (${randomUUID()}, ${fxQ2ObsId}, ${brandId!}, 1, 1, 's-m0-06-v2', 'true', 'true', 'false', 'classified', ${day})`;

          // 2) Partial citation: mentioned 3/3, officialSiteCited 2/3
          const partialRunId = randomUUID();
          await sql`insert into monitoring_run (
            id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
            repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
            requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
            status, sampling_complete, created_at
          ) values (
            ${partialRunId}, ${brandId!}, ${userId}, ${randomUUID()}, ${sha(partialRunId)}, 'model_api', ${fxSetId}, 1,
            1, 3, 3, 1, 3, 'CN', 'zh-CN', 'off', 'CNY', 10, 30, 0, 'succeeded', 1, ${day}
          )`;
          for (const [qId, qText, citState, cited] of [
            [q1, "固定覆盖题一", "complete", "true"],
            [q2, "固定覆盖题二", "complete", "false"],
            [q3, "固定覆盖题三", "partial", "false"],
          ] as const) {
            const slotId = randomUUID();
            const attemptId = randomUUID();
            const obsId = randomUUID();
            await sql`insert into monitoring_slot (
              id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
              repeat_index, status, created_at, adopted_attempt_id, late
            ) values (${slotId}, ${partialRunId}, ${brandId!}, ${qId}, 1, ${fxPartialChannelId}, 1, 1, 'succeeded', ${day}, ${attemptId}, 0)`;
            await sql`insert into monitoring_attempt (
              id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, raw_text, cost_state, receipt, created_at
            ) values (${attemptId}, ${slotId}, ${partialRunId}, ${brandId!}, 'sampling', 1, 'official_api', 0, 'adopted', '引用覆盖回答。', 'none', ${JSON.stringify({ responseId: "resp", reportedModel: { state: "not_provided" }, networkTrigger: "not_triggered", citationSetState: citState, citations: [] })}, ${day})`;
            await sql`insert into answer_observation (
              id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
              fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
              evidence_state, created_at, target_region, observed_region, new_session, product_mode, network_trigger
            ) values (${obsId}, ${brandId!}, ${userId}, ${slotId}, ${attemptId}, 'model_api', 'official_api', ${qText}, '引用覆盖回答。', ${sha(obsId)}, ${day}, 'CN', 'zh-CN', 'off', 1, ${citState}, 'complete', ${day}, 'CN', 'unknown', 'true', 'unknown', 'not_triggered')`;
            await sql`insert into answer_analysis_version (
              id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
              official_site_cited, status, created_at
            ) values (${randomUUID()}, ${obsId}, ${brandId!}, 1, 1, 's-m0-06-v2', 'true', 'true', ${cited}, 'classified', ${day})`;
          }

          // 3) Zero eligible answers with known frozen roster (all 3 failed)
          const zeroRunId = randomUUID();
          await sql`insert into monitoring_run (
            id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
            repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
            requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
            status, sampling_complete, created_at
          ) values (
            ${zeroRunId}, ${brandId!}, ${userId}, ${randomUUID()}, ${sha(zeroRunId)}, 'model_api', ${fxSetId}, 1,
            1, 3, 3, 1, 3, 'CN', 'zh-CN', 'off', 'CNY', 10, 30, 0, 'failed', 1, ${day}
          )`;
          for (const qId of [q1, q2, q3]) {
            await sql`insert into monitoring_slot (
              id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
              repeat_index, status, created_at, adopted_attempt_id, late
            ) values (${randomUUID()}, ${zeroRunId}, ${brandId!}, ${qId}, 1, ${fxZeroChannelId}, 1, 1, 'failed', ${day}, null, 0)`;
          }
        } finally {
          await sql.end();
        }

        // zh-CN walkthrough for 2/3 failed-question coverage
        await page.goto(`/dashboard/monitoring/overview?brandId=${brandId}&sourceMode=model_api&channel=${encodeURIComponent(fxChannel)}&region=CN&requestedNetworkMode=off`);
        await expect(page.getByText(/冻结题集 v1 · 固定非品牌题 3 题/)).toBeVisible();
        const recCard = page.getByRole("heading", { name: "推荐率", exact: true }).locator("..");
        await expect(recCard).toContainText("75.0%");
        await expect(recCard).toContainText("2/3");
        await expect(recCard).toContainText("80.0%");
        await expect(recCard).toContainText("4/5");
        const q3Row = page.getByRole("rowheader", { name: "固定覆盖题三", exact: true }).locator("..");
        await expect(q3Row).toContainText("N/A");
        await expect(q3Row).toContainText("缺数 · 槽位失败");
        await expect(q3Row.getByRole("link", { name: "查看原运行", exact: true })).toHaveAttribute(
          "href",
          new RegExp(`/dashboard/monitoring/runs/${fxRunId}.*#slot-(?:${fxFailedSlotId}|${fxFailedSlotId2})`),
        );
        const qTable = page.locator("#overview-question-table");
        await qTable.focus();
        await expect(qTable).toBeFocused();
        for (const width of [375, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await expectNoOverflow(page);
        }

        // en walkthrough
        await page.getByLabel("界面语言", { exact: true }).selectOption("en");
        await expect(page.locator("html")).toHaveAttribute("lang", "en");
        await expect(page.getByText(/Frozen prompt set v1 · 3 fixed non-brand questions/)).toBeVisible();
        await expect(page.getByRole("rowheader", { name: "固定覆盖题三", exact: true }).locator("..")).toContainText("Missing · Slot failed");
        for (const width of [375, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 });
          await expectNoOverflow(page);
        }

        // Partial citation: mention 3/3, official-site citation 2/3
        await page.goto(`/dashboard/monitoring/overview?brandId=${brandId}&sourceMode=model_api&channel=${encodeURIComponent(fxPartialChannel)}&region=CN&requestedNetworkMode=off`);
        await expect(page.getByRole("heading", { name: "Mention rate", exact: true }).locator("..")).toContainText("3/3");
        await expect(page.getByRole("heading", { name: "Official-site citation rate", exact: true }).locator("..")).toContainText("2/3");
        await expect(page.getByRole("rowheader", { name: "固定覆盖题三", exact: true }).locator("..")).toContainText("Incomplete citations");

        // Zero eligible answers retains all 3 fixed rows
        await page.goto(`/dashboard/monitoring/overview?brandId=${brandId}&sourceMode=model_api&channel=${encodeURIComponent(fxZeroChannel)}&region=CN&requestedNetworkMode=off`);
        await expect(page.getByRole("heading", { name: "Recommendation rate", exact: true }).locator("..")).toContainText("0/3");
        await expect(page.locator("#overview-question-table tbody tr")).toHaveCount(3);

        // Legacy unlinked records show unknown coverage
        await page.goto(`/dashboard/monitoring/overview?brandId=${brandId}&sourceMode=model_api&channel=unknown&region=CN&requestedNetworkMode=off`);
        await expect(page.getByRole("status").filter({ hasText: /fixed-question coverage is unknown/i })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Recommendation rate", exact: true }).locator("..")).toContainText("fixed-question coverage unknown");
      } finally {
        const cleanSql = postgres(localDatabaseURL(), { max: 1 });
        try {
          for (const chId of [fxChannelId, fxPartialChannelId, fxZeroChannelId]) {
            await cleanSql`delete from capability_version where channel_id = ${chId}`;
            await cleanSql`delete from capability_channel where id = ${chId}`;
          }
        } finally {
          await cleanSql.end();
        }
      }
    });
  } finally {
    if (userId) cleanupAccount(userId, email, [channelId]);
  }
});
