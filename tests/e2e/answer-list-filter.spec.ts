import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import postgres from "postgres";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const baseURL = "http://localhost:3100";
const day = "2026-11-20T08:00:00.000Z";
const from = "2026-11-20T00:00:00.000Z";
const to = "2026-11-20T23:59:59.999Z";
const installAnswer = `按说明书固定\n${"fixture-installation-reference-".repeat(16)}`;

function localDatabaseURL() {
  const databaseURL = process.env.DATABASE_URL;
  if (!databaseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseURL).hostname)) {
    throw new Error("Browser flow tests require a local development database");
  }
  return databaseURL;
}

function cleanupAccount(userId: string, email: string) {
  execFileSync(process.execPath, [
    "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
    JSON.stringify({ userId, email, channelIds: [] }),
  ], { stdio: "inherit" });
}

function sha(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function question(clusterId: string, text: string, primary = false) {
  return {
    id: randomUUID(), clusterId, text, source: "manual", sourceNote: "", type: "discovery", stage: "consider",
    region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary,
  };
}

async function insertListFixture(input: {
  ownerId: string;
  brandId: string;
  installCluster: string;
  budgetCluster: string;
  ids: { install: string; maintain: string; budget: string; parts: string; unassigned: string; consumer: string };
}) {
  const sql = postgres(localDatabaseURL(), { max: 1 });
  try {
    const [brand] = await sql`
      select entity_version from brand where id = ${input.brandId} and owner_id = ${input.ownerId}`;
    const content = {
      clusters: [
        { id: input.installCluster, audience: "安装用户", intent: "完成安装", primaryPage: "", conversionAction: "" },
        { id: input.budgetCluster, audience: "预算用户", intent: "比较价格", primaryPage: "", conversionAction: "" },
      ],
      questions: [
        question(input.installCluster, "如何安装这个设备", true),
        question(input.installCluster, "日常维护怎么做"),
        question(input.budgetCluster, "预算大概多少"),
        question(input.budgetCluster, "配件是否通用"),
      ],
    };
    await sql`
      insert into prompt_set (
        brand_id, id, set_id, version, entity_version, region, language, content, created_at
      ) values (
        ${input.brandId}, ${randomUUID()}, ${randomUUID()}, 1, ${brand.entity_version}, ${"CN"}, ${"zh-CN"},
        ${JSON.stringify(content)}, ${day}
      )`;
    const rows = [
      { id: input.ids.install, questionText: "如何安装这个设备", answerText: installAnswer, mentioned: "true", recommended: "true", officialSiteCited: "false", citationSetState: "complete" },
      { id: input.ids.maintain, questionText: "日常维护怎么做", answerText: "定期清洁", mentioned: "true", recommended: "false", officialSiteCited: "true", citationSetState: "partial" },
      { id: input.ids.budget, questionText: "预算大概多少", answerText: "暂无明确报价", mentioned: "true", recommended: "unknown", officialSiteCited: "false", citationSetState: "missing" },
      { id: input.ids.parts, questionText: "配件是否通用", answerText: "需要核对密封圈型号", mentioned: "unknown", recommended: "true", officialSiteCited: "unknown", citationSetState: "unsupported" },
      { id: input.ids.unassigned, questionText: "是否支持户外使用", answerText: "可选户外型号", mentioned: "unknown", recommended: "false", officialSiteCited: "true", citationSetState: "complete" },
      { id: input.ids.consumer, questionText: "消费者轨道的回答", answerText: "浏览器回归使用原文", mentioned: "unknown", recommended: "unknown", officialSiteCited: "unknown", citationSetState: "partial" },
    ];
    for (const row of rows) {
      const consumer = row.id === input.ids.consumer;
      await sql`
        insert into answer_observation (
          id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
          fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
          evidence_state, locator_ref, collector_id, missing_reason, created_at,
          target_region, observed_region, new_session, product_mode, network_trigger
        ) values (
          ${row.id}, ${input.brandId}, ${input.ownerId}, null, null, ${consumer ? "consumer_ui" : "model_api"}, ${consumer ? "manual" : "official_api"},
          ${row.questionText}, ${row.answerText}, ${sha(row.id)}, ${day}, ${"CN"}, ${"zh-CN"}, ${"off"},
          ${brand.entity_version}, ${row.citationSetState}, ${"complete"}, null, null, null, ${day},
          ${"CN"}, ${"CN"}, ${"unknown"}, ${"unknown"}, ${"unknown"}
        )`;
      await sql`
        insert into answer_analysis_version (
          id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
          official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
        ) values (
          ${randomUUID()}, ${row.id}, ${input.brandId}, 1, ${brand.entity_version}, ${"s-m0-06-v1"},
          ${row.mentioned}, ${row.recommended}, ${row.officialSiteCited}, null, ${"classified"}, null, null, null, ${day}
        )`;
    }
  } finally {
    await sql.end();
  }
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const width = window.innerWidth;
    if (document.documentElement.scrollWidth <= width) return null;
    return { scrollWidth: document.documentElement.scrollWidth, width };
  });
  expect(overflow).toBeNull();
}

async function captureState(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

test("answer list filters and evidence detail recovery work in both locales", async ({ page, context, browser }, testInfo) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(20_000);
  const email = `answers-${randomBytes(8).toString("hex")}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  let userId = "";
  const installCluster = randomUUID();
  const budgetCluster = randomUUID();
  const ids = {
    install: randomUUID(),
    maintain: randomUUID(),
    budget: randomUUID(),
    parts: randomUUID(),
    unassigned: randomUUID(),
    consumer: randomUUID(),
  };
  try {
    const policyVersion = publishedRetentionVersion();
    const registered = await registerTestAccount(context, { name: "列表筛选", email, password });
    expect(registered.status()).toBe(200);
    userId = (await registered.json()).user.id as string;
    const sql = postgres(localDatabaseURL(), { max: 1 });
    try {
      await sql`update "user" set email_verified = true where id = ${userId}`;
    } finally {
      await sql.end();
    }
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/dashboard/brands/new");
    await page.getByLabel("品牌名称", { exact: true }).fill("列表筛选品牌");
    await page.getByLabel("一句话业务", { exact: true }).fill("合成品牌，仅用于隔离验收。");
    await page.getByLabel("官网地址", { exact: true }).fill("https://answer-list.example.com");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByLabel("竞品", { exact: true }).fill("对照品牌");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("checkbox", { name: `我接受保留策略版本 ${policyVersion}`, exact: true }).check();
    await page.getByRole("button", { name: "保存品牌", exact: true }).click();
    await expect(page.getByRole("heading", { name: "列表筛选品牌", exact: true })).toBeVisible();
    const brandId = page.url().match(/\/brands\/([0-9a-f-]{36})/)?.[1];
    expect(brandId).toBeTruthy();
    await insertListFixture({ ownerId: userId, brandId: brandId!, installCluster, budgetCluster, ids });

    const scope = new URLSearchParams({
      brandId: brandId!,
      sourceMode: "model_api",
      region: "CN",
      requestedNetworkMode: "off",
      from,
      to,
    });
    await page.goto(`/dashboard/monitoring/answers?${scope.toString()}`);
    const answerRows = page.locator("li[id^='answer-']");
    await expect(page.getByRole("heading", { name: "AI 回答列表", exact: true })).toBeVisible();
    await expect(page.getByText("当前范围 5 条回答", { exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "题目或原文", exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "问题簇", exact: true })).toBeVisible();

    await page.getByRole("textbox", { name: "题目或原文", exact: true }).fill("安装");
    await page.getByRole("button", { name: "应用筛选", exact: true }).click();
    await expect(page).toHaveURL(/q=/);
    await expect(page).toHaveURL(/region=CN/);
    await expect(page).toHaveURL(/requestedNetworkMode=off/);
    await expect(page).toHaveURL(/from=/);
    await expect(page.getByText("当前结果 1 条回答", { exact: true })).toBeVisible();
    await expect(answerRows.getByText("如何安装这个设备", { exact: true })).toBeVisible();
    for (const hidden of ["日常维护怎么做", "预算大概多少", "配件是否通用", "是否支持户外使用"]) {
      await expect(answerRows.getByText(hidden, { exact: true })).toHaveCount(0);
    }
    const overviewHref = await page.getByRole("link", { name: "返回概览", exact: true }).getAttribute("href");
    expect(overviewHref).toContain("region=CN");
    expect(overviewHref).not.toContain("q=");
    await page.getByRole("link", { name: "返回概览", exact: true }).click();
    const overviewURL = `${baseURL}/dashboard/monitoring/overview?${scope}`;
    await expect(page).toHaveURL(overviewURL);
    const overviewQuestions = page.locator("#overview-question-table");
    await expect(overviewQuestions.getByText("如何安装这个设备", { exact: true })).toBeVisible();
    await expect(overviewQuestions.getByText("日常维护怎么做", { exact: true })).toBeVisible();
    await expect(overviewQuestions.getByText("预算大概多少", { exact: true })).toBeVisible();

    for (const view of [
      { locale: "zh-CN", title: "按问题簇", missing: "缺少问题簇", open: "查看「安装用户 · 完成安装」的回答",
        covered: "已覆盖 1/2 题", recommendation: "推荐率", clear: "清除列表筛选", back: "返回概览", count: "当前结果 2 条回答" },
      { locale: "en", title: "By question cluster", missing: "Missing cluster", open: "View answers for 安装用户 · 完成安装",
        covered: "Questions covered 1/2", recommendation: "Recommendation rate", clear: "Clear list filters", back: "Back to overview", count: "2 matching answers" },
    ]) {
      if (view.locale === "en") await page.getByLabel("界面语言", { exact: true }).selectOption("en");
      await expect(page.locator("html")).toHaveAttribute("lang", view.locale);
      await expect(page).toHaveURL(overviewURL);
      const table = page.getByRole("table", { name: view.title, exact: true });
      await expect(table.getByRole("row")).toHaveCount(4);
      const openCluster = table.getByRole("link", { name: view.open, exact: true });
      const installRow = table.getByRole("row").filter({ has: page.getByRole("link", { name: view.open, exact: true }) });
      for (const [index, rate] of ["100.0%", "50.0%", "0.0%"].entries()) {
        await expect(installRow.getByRole("cell").nth(index)).toContainText(rate);
      }
      const budgetRow = table.getByRole("row").filter({ hasText: "预算用户 · 比较价格" });
      for (const [index, rate] of ["100.0%", "100.0%", "N/A"].entries()) {
        await expect(budgetRow.getByRole("cell").nth(index)).toContainText(rate);
        if (index < 2) await expect(budgetRow.getByRole("cell").nth(index)).toContainText(view.covered);
      }
      const missingRow = table.getByRole("row").filter({ hasText: view.missing });
      for (const [index, rate] of ["N/A", "0.0%", "100.0%"].entries()) {
        await expect(missingRow.getByRole("cell").nth(index)).toContainText(rate);
      }
      await expect(page.locator("section").filter({
        has: page.getByRole("heading", { name: view.recommendation, exact: true }),
      })).toContainText("50.0%");
      const budgetQuestion = page.locator("#overview-question-table tr").filter({ hasText: "预算大概多少" });
      await expect(budgetQuestion.getByRole("cell").nth(1)).toContainText("N/A");
      await expect(budgetQuestion.getByRole("cell", { name: "预算用户 · 比较价格", exact: true })).toBeVisible();

      for (const width of [1440, 768, 375]) {
        await page.setViewportSize({ width, height: 900 });
        await openCluster.scrollIntoViewIfNeeded();
        await expectNoOverflow(page);
        if (width === 375) {
          const region = table.locator("..");
          expect(await region.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
          await captureState(page, testInfo, `cluster-overview-${view.locale}-375`);
        }
      }
      await openCluster.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(openCluster).toBeFocused();
      expect(await openCluster.evaluate((link) => link.matches(":focus-visible"))).toBe(true);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL((url) => url.pathname === "/dashboard/monitoring/answers"
        && url.searchParams.get("brandId") === brandId
        && url.searchParams.get("track") === "model_api"
        && url.searchParams.get("clusterId") === installCluster
        && url.searchParams.get("requestedNetworkMode") === "off");
      await expect(page.getByText(view.count, { exact: true })).toBeVisible();
      for (const hidden of ["预算大概多少", "配件是否通用", "是否支持户外使用"]) {
        await expect(answerRows.getByText(hidden, { exact: true })).toHaveCount(0);
      }
      await page.getByRole("link", { name: view.clear, exact: true }).click();
      await expect(page).toHaveURL(`${baseURL}/dashboard/monitoring/answers?${scope}`);
      await expect(answerRows.getByText("是否支持户外使用", { exact: true })).toBeVisible();
      await page.getByRole("link", { name: view.back, exact: true }).click();
      await expect(table).toBeVisible();
    }
    console.log(JSON.stringify({
      event: "question-cluster-browser-evidence",
      clusters: [installCluster, budgetCluster, null],
      observations: ids,
      questionKeys: ["如何安装这个设备", "日常维护怎么做", "预算大概多少", "配件是否通用", "是否支持户外使用"]
        .map((text) => sha(text).slice(0, 32)),
    }));
    await page.getByLabel("Interface language", { exact: true }).selectOption("zh-CN");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto(`/dashboard/monitoring/answers?${scope.toString()}&q=${encodeURIComponent("安装")}&citationSetState=complete`);
    await expect(page.getByRole("link", { name: "查看证据", exact: true })).toHaveAttribute("href", new RegExp(ids.install));
    await page.getByRole("link", { name: "查看证据", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/evidence/${ids.install}`));
    await expect(page).toHaveURL(/q=/);
    await expect(page).toHaveURL(/citationSetState=complete/);
    await expect(page).toHaveURL(/region=CN/);
    const detailURL = page.url();
    const main = page.locator("main#main-content");
    for (const view of [
      {
        locale: "zh-CN", title: "回答证据", related: "相关入口", back: "返回回答列表", raw: "回答原文",
        conditions: "采样条件", requested: "不要求联网", citations: "完整空引用（未引用）",
        loading: "正在加载回答证据…", failure: "暂时无法读写证据，请稍后重试。", retry: "重新加载",
      },
      {
        locale: "en", title: "Answer evidence", related: "Related entries", back: "Back to answers", raw: "Answer text",
        conditions: "Sampling conditions", requested: "Network not requested", citations: "Complete empty citation set (not cited)",
        loading: "Loading answer evidence…", failure: "Evidence is temporarily unavailable. Try again later.",
        retry: "Reload",
      },
    ]) {
      if (view.locale === "en") {
        await page.getByLabel("界面语言", { exact: true }).selectOption("en");
      }
      await expect(page.locator("html")).toHaveAttribute("lang", view.locale);
      await expect(page).toHaveURL(detailURL);
      await expect(page.locator("main")).toHaveCount(1);
      await expect(main.getByRole("heading", { name: view.title, exact: true })).toBeVisible();
      await expect(main.getByRole("heading", { name: view.conditions, exact: true })).toBeVisible();
      await expect(main.getByText(view.requested, { exact: true })).toBeVisible();
      await expect(main.getByText(view.citations, { exact: true })).toBeVisible();
      const back = main.getByRole("link", { name: view.back, exact: true });
      const title = main.getByRole("heading", { level: 1, name: view.title, exact: true });
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => window.scrollTo(0, 0));
        await expect(back).toBeInViewport();
        await expectNoOverflow(page);
        if ((view.locale === "zh-CN" && width === 375) || (view.locale === "en" && width === 1440)) {
          await captureState(page, testInfo, `evidence-${view.locale}-${width}`);
        }

        await context.addCookies([{ name: "geo-evidence-read", value: "slow-unavailable", url: baseURL }]);
        await page.reload({ waitUntil: "commit" });
        const loading = main.getByRole("status").filter({ hasText: view.loading });
        await expect(loading).toBeInViewport();
        await expect(title).toBeVisible();
        await expectNoOverflow(page);
        if (width === 375) await captureState(page, testInfo, `evidence-loading-${view.locale}-${width}`);

        await expect(main.getByRole("alert")).toHaveText(view.failure);
        await expect(title).toBeVisible();
        await expect(main).not.toContainText("Private evidence fixture failure");
        await expect(main.getByRole("region", { name: view.raw, exact: true })).toHaveCount(0);
        const retry = main.getByRole("button", { name: view.retry, exact: true });
        await expect(retry).toBeInViewport();
        await expect(back).toHaveAttribute("href", "/dashboard/monitoring/answers");
        await expectNoOverflow(page);
        await context.clearCookies({ name: "geo-evidence-read" });
        await back.focus();
        await page.keyboard.press("Shift+Tab");
        await expect(retry).toBeFocused();
        expect(await retry.evaluate((button) => button.matches(":focus-visible"))).toBe(true);
        if (width === 375) await captureState(page, testInfo, `evidence-failure-${view.locale}-${width}`);
        await page.keyboard.press("Enter");
        await expect(main.getByRole("heading", { name: view.conditions, exact: true })).toBeVisible();
        await expect(page).toHaveURL(detailURL);
      }
      const raw = main.getByRole("region", { name: view.raw, exact: true }).locator("p");
      await expect.poll(() => raw.textContent()).toBe(installAnswer);
      await expect(main.getByRole("navigation", { name: view.related, exact: true }).getByRole("link").first()).toHaveText(view.back);
      await back.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      await expect(back).toBeFocused();
      expect(await back.evaluate((link) => link.matches(":focus-visible"))).toBe(true);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`#answer-${ids.install}$`));
      await expect(page).toHaveURL(/citationSetState=complete/);
      if (view.locale === "zh-CN") {
        await main.getByRole("link", { name: "查看证据", exact: true }).click();
      }
    }

    const outsider = await browser.newContext({ baseURL });
    const outsiderEmail = `evidence-outsider-${randomUUID()}@example.invalid`;
    let outsiderId = "";
    try {
      const registered = await registerTestAccount(outsider, {
        name: "Evidence outsider", email: outsiderEmail, password: randomBytes(24).toString("base64url"),
      });
      expect(registered.status()).toBe(200);
      outsiderId = (await registered.json()).user.id as string;
      const foreign = await outsider.newPage();
      const missingURL = detailURL.replace(ids.install, randomUUID());
      for (const [locale, title, unavailable, back] of [
        ["zh-CN", "回答证据", "找不到该证据，或不属于你的品牌。", "返回回答列表"],
        ["en", "Answer evidence", "Evidence was not found or does not belong to your brand.", "Back to answers"],
      ]) {
        await outsider.addCookies([{ name: "geo-locale", value: locale, url: baseURL }]);
        const content = foreign.locator("main#main-content");
        await foreign.goto(missingURL);
        await expect(content.getByText(unavailable, { exact: true })).toBeVisible();
        await foreign.goto(detailURL);
        await expect(foreign.locator("html")).toHaveAttribute("lang", locale);
        await expect(foreign.locator("main")).toHaveCount(1);
        await expect(content.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
        await expect(content.getByText(unavailable, { exact: true })).toBeVisible();
        await expect(content).not.toContainText("如何安装这个设备");
        await expect(content).not.toContainText(sha(ids.install));
        const returnLink = content.getByRole("link", { name: back, exact: true });
        for (const width of [1440, 768, 375]) {
          await foreign.setViewportSize({ width, height: 900 });
          await expect(returnLink).toBeInViewport();
          await expectNoOverflow(foreign);
        }
        await returnLink.focus();
        await foreign.keyboard.press("Tab");
        await foreign.keyboard.press("Shift+Tab");
        await expect(returnLink).toBeFocused();
        expect(await returnLink.evaluate((link) => link.matches(":focus-visible"))).toBe(true);
        await captureState(foreign, testInfo, `evidence-unavailable-${locale}-375`);
        await foreign.keyboard.press("Enter");
        await expect(foreign).toHaveURL(`${baseURL}/dashboard/monitoring/answers`);
      }
    } finally {
      await outsider.close();
      if (outsiderId) cleanupAccount(outsiderId, outsiderEmail);
    }

    await page.getByLabel("Interface language", { exact: true }).selectOption("zh-CN");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    await expect(page).toHaveURL(new RegExp(`q=`));
    await expect(page).toHaveURL(/region=CN/);
    await expect(page).toHaveURL(/requestedNetworkMode=off/);
    await expect(page).toHaveURL(/from=/);
    await expect(page).toHaveURL(new RegExp(`#answer-${ids.install}`));
    await expect(page.getByText("当前结果 1 条回答", { exact: true })).toBeVisible();
    await expect(answerRows.getByText("如何安装这个设备", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "清除列表筛选", exact: true }).click();
    await expect(page.getByText("当前范围 5 条回答", { exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/q=/);
    await expect(page).toHaveURL(/region=CN/);
    await page.getByRole("combobox", { name: "问题簇", exact: true }).selectOption(installCluster);
    await page.getByRole("button", { name: "应用筛选", exact: true }).click();
    await expect(page.getByText("当前结果 2 条回答", { exact: true })).toBeVisible();
    await expect(answerRows.getByText("如何安装这个设备", { exact: true })).toBeVisible();
    await expect(answerRows.getByText("日常维护怎么做", { exact: true })).toBeVisible();
    await expect(answerRows.getByText("预算大概多少", { exact: true })).toHaveCount(0);

    await page.getByRole("link", { name: "清除列表筛选", exact: true }).click();
    await page.getByRole("combobox", { name: "推荐", exact: true }).selectOption("unknown");
    await page.getByRole("button", { name: "应用筛选", exact: true }).click();
    await expect(page.getByText("当前结果 1 条回答", { exact: true })).toBeVisible();
    await expect(answerRows.getByText("预算大概多少", { exact: true })).toBeVisible();
    await expect(answerRows.getByText("日常维护怎么做", { exact: true })).toHaveCount(0);
    await page.getByRole("combobox", { name: "推荐", exact: true }).selectOption("false");
    await page.getByRole("button", { name: "应用筛选", exact: true }).click();
    await expect(answerRows.getByText("日常维护怎么做", { exact: true })).toBeVisible();
    await expect(answerRows.getByText("预算大概多少", { exact: true })).toHaveCount(0);

    await page.getByRole("combobox", { name: "推荐", exact: true }).selectOption("unknown");
    await page.getByRole("button", { name: "应用筛选", exact: true }).click();
    await page.getByLabel("界面语言", { exact: true }).selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page).toHaveURL(/recommended=unknown/);
    await expect(page).toHaveURL(/region=CN/);
    await expect(page.getByRole("heading", { name: "AI answer list", exact: true })).toBeVisible();
    await expect(page.getByText("1 matching answer", { exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Question or answer text", exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Question cluster", exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Recommended", exact: true })).toHaveValue("unknown");
    await expect(answerRows.getByText("预算大概多少", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "View evidence", exact: true })).toHaveAttribute("href", new RegExp(ids.budget));
    await expect(page.getByRole("link", { name: "Clear list filters", exact: true })).toBeVisible();
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page);
      if (width === 375) {
        const keyword = page.getByRole("textbox", { name: "Question or answer text", exact: true });
        await keyword.focus();
        await expect(keyword).toBeFocused();
      }
    }

    const channelScope = new URLSearchParams(scope);
    channelScope.set("channel", "unknown");
    const channelList = `/dashboard/monitoring/answers?${channelScope}`;
    const clearedChannelList = (url: URL) => [...channelScope].every(([key, value]) => url.searchParams.get(key) === value)
      && !url.searchParams.has("citationSetState");
    await page.goto(channelList);
    for (const view of [
      {
        locale: "en", label: "Native citation completeness", partial: "Partial", apply: "Apply filters",
        count: "1 matching answer", zero: "0 matching answers", clear: "Clear list filters", keyword: "Question or answer text",
        invalid: "These list filters are invalid.", empty: "No answers match these conditions.",
      },
      {
        locale: "zh-CN", label: "原生引用完整性", partial: "部分可见", apply: "应用筛选",
        count: "当前结果 1 条回答", zero: "当前结果 0 条回答", clear: "清除列表筛选", keyword: "题目或原文",
        invalid: "列表筛选无效。", empty: "没有符合这些条件的回答。",
      },
    ]) {
      const citation = page.getByRole("combobox", { name: view.label, exact: true });
      const apply = page.getByRole("button", { name: view.apply, exact: true });
      if (view.locale === "zh-CN") {
        await page.getByLabel("Interface language", { exact: true }).selectOption("zh-CN");
        await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
        await expect(page).toHaveURL(/citationSetState=partial/);
      } else {
        await citation.selectOption("partial");
        await citation.focus();
        await page.keyboard.press("Tab");
        await expect(apply).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await expect(page).toHaveURL(/channel=unknown.*citationSetState=partial/);
      await expect(citation).toHaveValue("partial");
      await expect(page.getByText(view.count, { exact: true })).toBeVisible();
      await expect(answerRows).toHaveCount(1);
      await expect(answerRows.first()).toHaveAttribute("id", `answer-${ids.maintain}`);
      await expect(answerRows.getByText(view.partial, { exact: true })).toBeVisible();
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(citation).toBeVisible();
        await expectNoOverflow(page);
      }

      await page.getByRole("textbox", { name: view.keyword, exact: true }).fill("无法匹配的关键词");
      await apply.click();
      await expect(page.getByText(view.zero, { exact: true })).toBeVisible();
      await expect(page.getByText(view.empty, { exact: false })).toBeVisible();
      await expect(answerRows).toHaveCount(0);

      await page.goto(`${channelList}&citationSetState=invalid`);
      await expect(main.getByRole("alert")).toContainText(view.invalid);
      await expect(answerRows).toHaveCount(0);
      await page.getByRole("link", { name: view.clear, exact: true }).click();
      await expect(page).toHaveURL(clearedChannelList);
      await expect(citation).toHaveValue("");
      await expect(answerRows).toHaveCount(5);
      await citation.selectOption("partial");
      await apply.click();
      await expect(answerRows).toHaveCount(1);
      if (view.locale === "zh-CN") {
        await page.getByRole("link", { name: view.clear, exact: true }).click();
        await expect(page).toHaveURL(clearedChannelList);
        await expect(answerRows).toHaveCount(5);
      }
    }

    const consumerScope = new URLSearchParams(scope);
    consumerScope.set("sourceMode", "consumer_ui");
    consumerScope.set("citationSetState", "partial");
    await page.goto(`/dashboard/monitoring/answers?${consumerScope}`);
    await expect(answerRows).toHaveCount(1);
    await expect(answerRows.first()).toHaveAttribute("id", `answer-${ids.consumer}`);
    await page.getByRole("link", { name: "清除列表筛选", exact: true }).click();
    await expect(page).toHaveURL((url) => url.searchParams.get("sourceMode") === "consumer_ui"
      && !url.searchParams.has("citationSetState"));
    await expect(answerRows).toHaveCount(1);
  } finally {
    if (userId) cleanupAccount(userId, email);
  }
});
