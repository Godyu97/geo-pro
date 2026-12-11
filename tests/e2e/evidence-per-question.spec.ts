import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";
import { frozenQuestionText, otherQuestionText, seedFrozenQuestions } from "../evidence/frozen-question-fixture.mjs";

const baseURL = "http://localhost:3100";
const day = "2026-11-20T08:00:00.000Z";
const from = "2026-11-20T00:00:00.000Z";
const to = "2026-11-20T23:59:59.999Z";

function localDatabaseURL() {
  const databaseURL = process.env.DATABASE_URL;
  if (!databaseURL || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseURL).hostname)) {
    throw new Error("Browser flow tests require a local development database");
  }
  return databaseURL;
}

function cleanupAccount(userId: string, email: string, channelIds: string[]) {
  execFileSync(process.execPath, [
    "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
    JSON.stringify({ userId, email, channelIds }),
  ], { stdio: "inherit" });
}

function sha(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function insertQuestionFixture(input: { ownerId: string; brandId: string }) {
  const sql = postgres(localDatabaseURL(), { max: 1 });
  const rows = [
    { questionText: "购买怎么选", answerText: "选购金样甲", mentioned: "true", recommended: "true", officialSiteCited: "unknown", ownership: "owned_domain" },
    { questionText: "购买怎么选", answerText: "选购金样乙", mentioned: "true", recommended: "false", officialSiteCited: "unknown", ownership: "unknown" },
    { questionText: "售后怎么保", answerText: "保修说明甲", mentioned: "true", recommended: "true", officialSiteCited: "true", ownership: "competitor" },
    { questionText: "售后怎么保", answerText: "保修说明乙", mentioned: "false", recommended: "true", officialSiteCited: "true", ownership: "competitor" },
    { questionText: "售后怎么保", answerText: "保修说明丙", mentioned: "false", recommended: "true", officialSiteCited: "false", ownership: "competitor" },
    { questionText: "安装是否复杂", answerText: "安装步骤单独记录", mentioned: "true", recommended: "unknown", officialSiteCited: "false", ownership: "competitor" },
  ];
  try {
    const [brand] = await sql`
      select entity_version from brand where id = ${input.brandId} and owner_id = ${input.ownerId}`;
    for (const row of rows) {
      const id = randomUUID();
      await sql`
        insert into answer_observation (
          id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
          fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
          evidence_state, locator_ref, collector_id, missing_reason, created_at,
          target_region, observed_region, new_session, product_mode, network_trigger
        ) values (
          ${id}, ${input.brandId}, ${input.ownerId}, null, null, ${"model_api"}, ${"official_api"},
          ${row.questionText}, ${row.answerText}, ${sha(id)}, ${day}, ${"CN"}, ${"zh-CN"}, ${"off"},
          ${brand.entity_version}, ${"complete"}, ${"complete"}, null, null, null, ${day},
          ${"CN"}, ${"CN"}, ${"unknown"}, ${"unknown"}, ${"unknown"}
        )`;
      await sql`
        insert into answer_analysis_version (
          id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
          official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
        ) values (
          ${randomUUID()}, ${id}, ${input.brandId}, 1, ${brand.entity_version}, ${"s-m0-06-v1"},
          ${row.mentioned}, ${row.recommended}, ${row.officialSiteCited}, null, ${"classified"}, null, null, null, ${day}
        )`;
      await sql`
        insert into answer_citation (
          id, observation_id, brand_id, raw_url, normalized_url, citation_origin, position_label, ownership, page_status, created_at
        ) values (
          ${randomUUID()}, ${id}, ${input.brandId}, ${"https://owned.example.com/page"}, ${"https://owned.example.com/page"},
          ${"provider_native"}, null, ${row.ownership}, ${"unknown"}, ${day}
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

async function attemptTotals(brandId: string) {
  const sql = postgres(localDatabaseURL(), { max: 1 });
  try {
    const [row] = await sql`select count(*) as attempts, sum(actual_minor) as cost
      from monitoring_attempt where brand_id = ${brandId}`;
    return { attempts: Number(row.attempts), cost: Number(row.cost) };
  } finally {
    await sql.end();
  }
}

function questionRow(page: Page, question: string) {
  return page.locator("#overview-question-table").getByRole("row").filter({
    has: page.getByRole("rowheader", { name: question, exact: true }),
  });
}

test("overview lists four per-question fractions without following answer filters", async ({ page, context }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(20_000);
  const email = `questions-${randomBytes(8).toString("hex")}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  let userId = "";
  const channelIds: string[] = [];
  try {
    const policyVersion = publishedRetentionVersion();
    const registered = await registerTestAccount(context, { name: "逐题验收", email, password });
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
    await page.getByLabel("品牌名称", { exact: true }).fill("逐题样本品牌");
    await page.getByLabel("一句话业务", { exact: true }).fill("合成品牌，仅用于隔离验收。");
    await page.getByLabel("官网地址", { exact: true }).fill("https://per-question.example.com");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByLabel("竞品", { exact: true }).fill("对照品牌");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("checkbox", { name: `我接受保留策略版本 ${policyVersion}`, exact: true }).check();
    await page.getByRole("button", { name: "保存品牌", exact: true }).click();
    await expect(page.getByRole("heading", { name: "逐题样本品牌", exact: true })).toBeVisible();
    const brandId = page.url().match(/\/brands\/([0-9a-f-]{36})/)?.[1];
    expect(brandId).toBeTruthy();
    await insertQuestionFixture({ ownerId: userId, brandId: brandId! });

    const scope = new URLSearchParams({
      brandId: brandId!,
      sourceMode: "model_api",
      region: "CN",
      requestedNetworkMode: "off",
      from,
      to,
    });
    await page.goto(`/dashboard/monitoring/overview?${scope.toString()}`);
    const overview = page.locator("#main-content");
    await expect(overview.getByRole("heading", { name: "可解释概览", exact: true })).toBeVisible();
    const recommend = overview.locator("section").filter({ has: page.getByRole("heading", { name: "推荐率", exact: true }) });
    await expect(recommend).toContainText("75.0%");
    await expect(recommend).toContainText("4/5");
    const table = page.locator("#overview-question-table");
    await expect(table.getByRole("columnheader", { name: "提及率", exact: true })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "推荐率", exact: true })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "官网引用率", exact: true })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "自有页引用率", exact: true })).toBeVisible();
    await expect(overview.getByText("分母为 0 时该格显示 N/A", { exact: false })).toBeVisible();

    const choose = questionRow(page, "购买怎么选");
    await expect(choose).toContainText("缺少可核对的冻结题身份");
    await expect(choose.getByRole("link")).toHaveCount(0);
    await expect(choose.getByRole("cell").nth(0)).toHaveText("2/2 (100.0%)");
    await expect(choose.getByRole("cell").nth(1)).toHaveText("1/2 (50.0%)");
    await expect(choose.getByRole("cell").nth(2)).toContainText("N/A");
    await expect(choose.getByRole("cell").nth(2)).toContainText("未知 2");
    await expect(choose.getByRole("cell").nth(2)).not.toContainText("0.0%");
    await expect(choose.getByRole("cell").nth(3)).toContainText("1/1 (100.0%)");
    await expect(choose.getByRole("cell").nth(3)).toContainText("未知 1");

    const support = questionRow(page, "售后怎么保");
    await expect(support.getByRole("cell").nth(0)).toHaveText("1/3 (33.3%)");
    await expect(support.getByRole("cell").nth(1)).toHaveText("3/3 (100.0%)");
    await expect(support.getByRole("cell").nth(2)).toHaveText("2/3 (66.7%)");
    await expect(support.getByRole("cell").nth(3)).toHaveText("0/3 (0.0%)");

    const install = questionRow(page, "安装是否复杂");
    await expect(install.getByRole("cell").nth(0)).toHaveText("1/1 (100.0%)");
    await expect(install.getByRole("cell").nth(1)).toContainText("N/A");
    await expect(install.getByRole("cell").nth(1)).toContainText("未知 1");
    await expect(install.getByRole("cell").nth(1)).not.toContainText("0/1");
    await expect(install.getByRole("cell").nth(1)).not.toContainText("0.0%");

    await overview.getByRole("link", { name: "查看回答列表", exact: true }).click();
    await expect(page.getByText("当前范围 6 条回答", { exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "题目或原文", exact: true }).fill("选购金样");
    await page.getByRole("button", { name: "应用筛选", exact: true }).click();
    await expect(page).toHaveURL(/q=/);
    await expect(page.getByText("当前结果 2 条回答", { exact: true })).toBeVisible();
    const overviewHref = await page.getByRole("link", { name: "返回概览", exact: true }).getAttribute("href");
    expect(overviewHref).toContain("region=CN");
    expect(overviewHref).toContain("requestedNetworkMode=off");
    expect(overviewHref).not.toContain("q=");
    await page.getByRole("link", { name: "返回概览", exact: true }).click();
    await expect(questionRow(page, "购买怎么选").getByRole("cell").nth(1)).toHaveText("1/2 (50.0%)");
    await expect(questionRow(page, "售后怎么保").getByRole("cell").nth(1)).toHaveText("3/3 (100.0%)");
    await expect(questionRow(page, "安装是否复杂").getByRole("cell").nth(1)).toContainText("N/A");
    await expect(recommend).toContainText("4/5");

    await page.goto(`/dashboard/monitoring/answers?${scope.toString()}`);
    await page.getByRole("combobox", { name: "推荐", exact: true }).selectOption("unknown");
    await page.getByRole("button", { name: "应用筛选", exact: true }).click();
    await expect(page.getByText("当前结果 1 条回答", { exact: true })).toBeVisible();
    await expect(page.getByText("安装是否复杂", { exact: true })).toBeVisible();
    await expect(page.getByText("购买怎么选", { exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "返回概览", exact: true }).click();
    await expect(page).not.toHaveURL(/recommended=/);
    await expect(questionRow(page, "安装是否复杂").getByRole("cell").nth(0)).toHaveText("1/1 (100.0%)");
    await expect(questionRow(page, "安装是否复杂").getByRole("cell").nth(1)).toContainText("未知 1");
    await expect(questionRow(page, "购买怎么选").getByRole("cell").nth(1)).toHaveText("1/2 (50.0%)");

    await page.getByLabel("界面语言", { exact: true }).selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(table.getByRole("columnheader", { name: "Mention rate", exact: true })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Recommendation rate", exact: true })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Official-site citation rate", exact: true })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Owned-page citation rate", exact: true })).toBeVisible();
    await expect(overview.getByText("A cell shows N/A when its denominator is 0", { exact: false })).toBeVisible();
    const englishRecommend = overview.locator("section").filter({ has: page.getByRole("heading", { name: "Recommendation rate", exact: true }) });
    await expect(englishRecommend).toContainText("75.0%");
    await expect(englishRecommend).toContainText("4/5");
    await expect(questionRow(page, "购买怎么选").getByRole("cell").nth(1)).toHaveText("1/2 (50.0%)");
    await expect(questionRow(page, "购买怎么选").getByRole("cell").nth(2)).toContainText("Unknown 2");
    await expect(questionRow(page, "售后怎么保").getByRole("cell").nth(1)).toHaveText("3/3 (100.0%)");
    await expect(questionRow(page, "安装是否复杂").getByRole("cell").nth(1)).toContainText("N/A");
    await expect(questionRow(page, "安装是否复杂").getByRole("cell").nth(1)).toContainText("Unknown 1");

    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page);
      if (width === 375) {
        const scrolls = await table.evaluate((element) => element.scrollWidth > element.clientWidth);
        expect(scrolls).toBe(true);
        await expect(table.getByRole("columnheader", { name: "Owned-page citation rate", exact: true })).toHaveText("Owned-page citation rate");
      }
    }

    await page.getByRole("link", { name: "View answers", exact: true }).click();
    const installationAnswer = page.locator("li[id^='answer-']").filter({ hasText: "安装是否复杂" });
    await installationAnswer.getByRole("link", { name: "View evidence", exact: true }).click();
    const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "Correct labels", exact: true }) });
    await expect(form.getByRole("combobox", { name: "Recommended", exact: true })).toHaveValue("unknown");
    // LAN HTTP origins expose getRandomValues but omit randomUUID in Chrome.
    await page.evaluate(() => Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true }));
    await form.getByRole("combobox", { name: "Recommended", exact: true }).selectOption("false");
    await form.getByRole("textbox", { name: "Revision reason", exact: true }).fill("The saved answer lists installation steps without a recommendation.");
    const save = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/monitoring/answers" && response.request().method() === "POST");
    await form.getByRole("button", { name: "Save revision", exact: true }).press("Enter");
    const saved = await save;
    expect(saved.status()).toBe(200);
    expect(saved.request().postDataJSON().operationId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    await expect(page.getByText("Version 2 · classified", { exact: true })).toBeVisible();
    await expect(page.getByText("安装步骤单独记录", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Back to overview", exact: true }).click();
    await expect(questionRow(page, "安装是否复杂").getByRole("cell").nth(1)).toHaveText("0/1 (0.0%)");

    const fixtureSql = postgres(localDatabaseURL(), { max: 1 });
    const seeded = await (async () => {
      try {
        const [brand] = await fixtureSql`select entity_version from brand where id = ${brandId!}`;
        return await seedFrozenQuestions((query, values) => {
          let index = 0;
          return fixtureSql.unsafe(query.replaceAll("?", () => `$${++index}`), values);
        }, { brandId: brandId!, ownerId: userId, entityVersion: brand.entity_version, repeatSamples: true });
      } finally {
        await fixtureSql.end();
      }
    })();
    channelIds.push(seeded.channel.split("@")[0]);
    scope.set("channel", seeded.channel);
    const overviewPath = `/dashboard/monitoring/overview?${scope}`;
    const beforeRepeatView = await attemptTotals(brandId!);
    expect(beforeRepeatView.attempts).toBeGreaterThan(0);
    expect(beforeRepeatView.cost).toBeGreaterThan(0);
    const answers = page.locator("li[id^='answer-']");
    const expectAnswers = async (ids: string[], text = frozenQuestionText) => {
      await expect(answers).toHaveCount(ids.length);
      const actual = await answers.evaluateAll((rows) => rows.map((row) => row.id));
      expect(actual.sort()).toEqual(ids.map((id) => `answer-${id}`).sort());
      await expect(answers.locator("p")).toHaveText(ids.map(() => text));
    };

    await page.goto(overviewPath);
    const cases = [
      { locale: "en", width: 375, first: "View version 1 answers", second: "View version 2 answers",
        version: "Frozen question set version: 1", evidence: "View evidence", back: "Back to answers",
        missing: "The frozen question cannot be verified", apply: "Apply filters",
        repeat: "Same-channel repeat samples", disagreement: "Disagreement observed",
        counts: "4 slots · Recommended 2 · Not recommended 1 · Unknown 1 · Judged 3",
        insufficientCounts: "2 slots · Recommended 1 · Not recommended 0 · Unknown 1 · Judged 1",
        insufficient: "Insufficient samples: fewer than two judgments", repeatUnavailable: "No eligible adopted slots" },
      { locale: "zh-CN", width: 768, first: "查看版本 1 的回答", second: "查看版本 2 的回答",
        version: "冻结题集版本：1", evidence: "查看证据", back: "返回回答列表",
        missing: "缺少可核对的冻结题身份", apply: "应用筛选",
        repeat: "同通道重复采样详情", disagreement: "观察到分歧",
        counts: "4 个槽位 · 推荐 2 · 不推荐 1 · 未知 1 · 可判断 3",
        insufficientCounts: "2 个槽位 · 推荐 1 · 不推荐 0 · 未知 1 · 可判断 1",
        insufficient: "样本不足，可判断样本少于两条", repeatUnavailable: "没有可核对冻结题与协议的合格已采纳槽位" },
    ];
    for (const labels of cases) {
      if (labels.locale === "zh-CN") await page.getByLabel("Interface language", { exact: true }).selectOption("zh-CN");
      await expect(page.locator("html")).toHaveAttribute("lang", labels.locale);
      const row = questionRow(page, frozenQuestionText);
      await expect(row.getByRole("link")).toHaveCount(2);
      const legacyRow = questionRow(page, "旧记录缺少冻结题编号");
      await expect(legacyRow).toContainText(labels.missing);
      await expect(legacyRow.getByRole("link")).toHaveCount(0);
      const details = row.locator("details");
      const summary = details.locator("summary");
      await expect(summary).toContainText(labels.repeat);
      await expect(summary).toContainText(labels.disagreement);
      await summary.press("Enter");
      await expect(details.getByText(labels.counts, { exact: true })).toBeVisible();
      const group = details.locator(":scope > ul > li").filter({ hasText: labels.counts });
      const evidenceLinks = group.getByRole("link");
      await expect(evidenceLinks).toHaveCount(4);
      const samplePaths = await evidenceLinks.evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
      expect(samplePaths.map((href) => new URL(href).pathname.split("/").at(-1)).sort()).toEqual([...seeded.first].sort());
      for (const href of samplePaths) {
        const params = new URL(href).searchParams;
        for (const key of ["brandId", "channel", "from", "to", "region", "requestedNetworkMode"]) {
          expect(params.get(key)).toBe(scope.get(key));
        }
        expect(params.get("promptSetId")).toBe(seeded.firstSet);
      }
      const sparseDetails = questionRow(page, otherQuestionText).locator("details");
      await sparseDetails.locator("summary").press("Enter");
      await expect(sparseDetails.getByText(labels.insufficient, { exact: true })).toBeVisible();
      await expect(sparseDetails.getByText(labels.insufficientCounts, { exact: true })).toBeVisible();
      await expect(sparseDetails.getByRole("link")).toHaveCount(2);
      await legacyRow.locator("summary").press("Enter");
      await expect(legacyRow.locator("details")).toContainText(labels.repeatUnavailable);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expectNoOverflow(page);
      }
      await page.setViewportSize({ width: labels.width, height: 900 });
      await evidenceLinks.first().press("Enter");
      await expect(page.getByText("隔离验收专用原文", { exact: true })).toBeVisible();
      await expect(page).toHaveURL(samplePaths[0]);
      await page.goto(overviewPath);
      await summary.press("Enter");
      await expect(details.getByText(labels.counts, { exact: true })).toBeVisible();

      await row.getByRole("link", { name: labels.first, exact: true }).press("Enter");
      await expect(page).toHaveURL(/\/monitoring\/answers\?/);
      const listUrl = new URL(page.url());
      for (const key of ["brandId", "region", "requestedNetworkMode", "channel", "from", "to"]) {
        expect(listUrl.searchParams.get(key)).toBe(scope.get(key));
      }
      expect(listUrl.searchParams.get("track")).toBe("model_api");
      expect(listUrl.searchParams.get("promptSetId")).toBe(seeded.firstSet);
      expect(listUrl.searchParams.get("questionId")).toBe(seeded.questionId);
      await expect(page.getByText(labels.version, { exact: true })).toBeVisible();
      const firstVersionAnswers = [...seeded.first, seeded.otherProtocol!];
      await expectAnswers(firstVersionAnswers);
      await expectNoOverflow(page);

      await answers.first().getByRole("link", { name: labels.evidence, exact: true }).click();
      await expect(page.getByText("隔离验收专用原文", { exact: true })).toBeVisible();
      await page.getByRole("link", { name: labels.back, exact: true }).click();
      await expect(page).toHaveURL((returned) =>
        returned.search === listUrl.search && firstVersionAnswers.some((id) => returned.hash === `#answer-${id}`));
      await expectAnswers(firstVersionAnswers);
      await page.reload();
      await expectAnswers(firstVersionAnswers);
      await page.getByRole("button", { name: labels.apply, exact: true }).click();
      await expect(page).toHaveURL(/promptSetId=/);
      await expectAnswers(firstVersionAnswers);

      await page.goto(overviewPath);
      await row.getByRole("link", { name: labels.second, exact: true }).click();
      await expectAnswers([seeded.second]);
      await page.goto(overviewPath);
      await questionRow(page, otherQuestionText).getByRole("link", { name: labels.first, exact: true }).click();
      await expectAnswers([seeded.other, seeded.otherUnknown!, seeded.unadopted!, seeded.latePin!], otherQuestionText);
      const incompleteSelection = new URL(listUrl);
      incompleteSelection.searchParams.delete("questionId");
      await page.goto(incompleteSelection.href);
      await expect(page.locator("main [role='alert']")).toBeVisible();
      await expect(answers).toHaveCount(0);
      listUrl.searchParams.delete("channel");
      listUrl.searchParams.delete("channelId");
      listUrl.searchParams.set("track", "consumer_ui");
      await page.goto(listUrl.href);
      await expect(answers).toHaveCount(0);
      await page.goto(overviewPath);
    }
    expect(await attemptTotals(brandId!)).toEqual(beforeRepeatView);
  } finally {
    if (userId) cleanupAccount(userId, email, channelIds);
  }
});
