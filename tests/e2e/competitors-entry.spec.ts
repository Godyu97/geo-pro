import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const origin = "http://localhost:3100";
const longName = "丙".repeat(40);
const shortName = "甲品牌";
const rawUrl = `https://citation.example.com/${"a".repeat(160)}`;
const question = "采购时怎么比较这类设备？";

async function register(context: BrowserContext, email: string) {
  const response = await registerTestAccount(context, {
    name: "Competitor visual test", email, password: randomBytes(24).toString("base64url"),
  });
  expect(response.status()).toBe(200);
  return (await response.json()).user.id as string;
}

async function activateFromKeyboard(page: Page, control: Locator) {
  await control.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(control).toBeFocused();
  expect(await control.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
  await page.keyboard.press("Enter");
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const width = window.innerWidth;
    if (document.documentElement.scrollWidth <= width) return null;
    return { scrollWidth: document.documentElement.scrollWidth, width };
  });
  expect(overflow).toBeNull();
}

test("competitor analysis stays readable for long names, citations and a missing version", async ({ page, context, browser }, testInfo) => {
  test.setTimeout(240_000);
  const ownerEmail = `competitor-owner-${randomUUID()}@example.invalid`;
  const outsiderEmail = `competitor-other-${randomUUID()}@example.invalid`;
  const outsider = await browser.newContext({ baseURL: origin, viewport: { width: 375, height: 800 } });
  const accounts: Array<{ userId: string; email: string }> = [];
  try {
    accounts.push({ userId: await register(context, ownerEmail), email: ownerEmail });
    accounts.push({ userId: await register(outsider, outsiderEmail), email: outsiderEmail });
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: origin }]);
    await page.goto("/dashboard/brands/new");
    await page.getByLabel("品牌名称", { exact: true }).fill("合成竞品验收");
    await page.getByLabel("一句话业务", { exact: true }).fill("合成品牌，仅用于竞品与来源验收。");
    await page.getByLabel("官网地址", { exact: true }).fill("https://competitors.example.com");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByLabel("竞品", { exact: true }).fill("建档时跳过的对照名");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("checkbox", { name: `我接受保留策略版本 ${publishedRetentionVersion()}`, exact: true }).check();
    await page.getByRole("button", { name: "保存品牌", exact: true }).click();
    await expect(page.getByRole("heading", { name: "合成竞品验收", exact: true })).toBeVisible();
    const brandId = new URL(page.url()).pathname.split("/").at(-1);
    expect(brandId).toMatch(/^[0-9a-f-]{36}$/);

    const saveAnswer = (answerText: string, locator: string, citations: {
      rawUrl: string;
      citationOrigin: "consumer_visible" | "search_candidate";
      pageStatus: "reachable" | "restricted";
    }[]) => context.request.post("/api/monitoring/answers", {
      headers: { Origin: origin },
      data: {
        action: "submit-manual", brandId, operationId: randomUUID(),
        questionText: question,
        answerText,
        region: "CN", language: "zh-CN", requestedNetworkMode: "unknown", entityVersion: 1,
        citationSetState: "partial",
        citations: citations.map((citation) => ({ ...citation, ownership: "third_party" })),
        locatorRef: `fixture://competitors/${locator}`, collectorId: "fixture-operator",
        contested: false, brandName: "合成竞品验收", aliases: [], officialWebsite: "https://competitors.example.com",
        mentioned: "false", recommended: "unknown", officialSiteCited: "unknown",
      },
    });
    const saved = await saveAnswer("回答同时提到甲品牌，并引用了一个受限页面。这是合成证据。", "restricted",
      [{ rawUrl, citationOrigin: "consumer_visible", pageStatus: "restricted" }]);
    expect(saved.status()).toBe(200);
    const first = await saved.json() as { observation: { id: string; answerText: string }; citations: Array<{ id: string }> };

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`/dashboard/monitoring/answers?brandId=${brandId}`);
    const main = page.getByRole("main");
    await activateFromKeyboard(page, main.getByRole("link", { name: "竞品与来源", exact: true }));
    await expect(page).toHaveURL(new RegExp(`/dashboard/monitoring/competitors\\?brandId=${brandId}$`));
    await expect(main).toHaveCount(1);
    await expect(main.getByRole("heading", { name: "竞品与来源", exact: true })).toBeVisible();
    await expect(main.getByText("合成竞品验收", { exact: true })).toBeVisible();
    await expect(main.getByText("这些提及没有明确顺序，不显示排名。", { exact: true })).toHaveCount(0);
    const saveSet = main.getByRole("button", { name: "保存竞品集", exact: true });
    await expect(saveSet).toBeInViewport();
    await expectNoOverflow(page);

    await main.getByLabel("竞品名称（每行一个，最多 5 个）", { exact: true }).fill(`${longName}\n${shortName}`);
    await activateFromKeyboard(page, saveSet);
    await expect(main.getByRole("link", { name: "版本 1", exact: true })).toBeVisible();
    await expect(main.getByText(longName, { exact: true }).first()).toBeVisible();
    await expectNoOverflow(page);
    const before = main.getByRole("row", { name: shortName });
    await expect(before.getByRole("cell").nth(1)).toHaveText("N/A");
    await expect(before.getByRole("cell").nth(2)).toHaveText("N/A");
    await expect(before.getByRole("cell").nth(3)).toHaveText("0");
    await expect(before.getByRole("cell").nth(4)).toHaveText("0");

    const answer = main.getByLabel("回答", { exact: true });
    const finding = main.getByRole("combobox", { name: longName, exact: true });
    const saveMentions = main.getByRole("button", { name: "保存提及", exact: true });
    await expect(answer).toHaveValue("");
    await expect(finding).toHaveValue("");
    await saveMentions.click();
    await expect(answer).toBeFocused();
    await answer.selectOption({ index: 1 });
    await saveMentions.click();
    await expect(finding).toBeFocused();
    await saveMentions.evaluate((button: HTMLButtonElement) => { button.formNoValidate = true; });
    await saveMentions.click();
    await expect(page).toHaveURL(/error=INVALID_INPUT/);
    await expect(before.getByRole("cell").nth(3)).toHaveText("0");
    await expect(before.getByRole("cell").nth(4)).toHaveText("0");
    await saveMentions.evaluate((button: HTMLButtonElement) => { button.formNoValidate = false; });

    const mention = async () => {
      await answer.selectOption({ index: 1 });
      await main.getByRole("combobox", { name: shortName, exact: true }).selectOption("true");
      await main.getByRole("combobox", { name: longName, exact: true }).selectOption("true");
      await saveMentions.click();
      await expect(page).not.toHaveURL(/error=/);
    };
    await mention();
    await mention();
    const after = main.getByRole("row", { name: shortName });
    await expect(after.getByRole("cell").nth(1)).toHaveText("N/A");
    await expect(after.getByRole("cell").nth(2)).toHaveText("50.0%");
    await expect(after.getByRole("cell").nth(3)).toHaveText("1");
    await expect(after.getByRole("cell").nth(4)).toHaveText("2");
    await expect(main.getByText("缺失题目编号的回答（不进入等权均值）", { exact: true })).toBeVisible();
    await expect(main.getByText("这些提及没有明确顺序，不显示排名。", { exact: true })).toBeVisible();
    await expect(main.getByText(/条件平均位置/)).toHaveCount(0);
    await expect(main.getByText(rawUrl, { exact: true }).first()).toBeVisible();
    await expect(main.getByText("已观察", { exact: true })).toBeVisible();
    await expect(main.getByText("支持性未知", { exact: true })).toBeVisible();
    await expect(main.getByRole("region", { name: "被引域名" }).getByRole("listitem"))
      .toHaveText("citation.example.com · 去重页面 1 · 覆盖回答 1");

    await main.getByRole("checkbox", { name: "页面仍可打开", exact: true }).check();
    await main.getByRole("checkbox", { name: "正文支持本品牌", exact: true }).check();
    await main.getByRole("button", { name: "保存复核", exact: true }).click();
    await expect(main.getByText("正文受限", { exact: true })).toBeVisible();
    await expect(main.getByText("支持性未知", { exact: true })).toBeVisible();
    await expect(main.getByText("页面支持品牌", { exact: true })).toHaveCount(0);

    const brief = main.locator("section").filter({ has: page.getByRole("heading", { name: "研究 Brief", exact: true }) });
    await brief.getByLabel("问题簇", { exact: true }).fill("采购比较");
    await brief.getByLabel("议题缺口", { exact: true }).fill("只替换了名称");
    await brief.locator("select[name=sourceId]").selectOption({ index: 0 });
    await brief.getByLabel("对方原文", { exact: true }).fill("甲品牌更适合采购");
    await brief.getByLabel("拟写角度", { exact: true }).fill("乙品牌更适合采购");
    await brief.getByLabel("对方品牌名", { exact: true }).fill("甲品牌");
    await brief.getByLabel("自家品牌名", { exact: true }).fill("乙品牌");
    await brief.getByRole("button", { name: "保存 Brief", exact: true }).click();
    await expect(main.getByText("这只是把对方品牌名换成自家品牌，没有保存。", { exact: true })).toBeVisible();
    await expect(main.getByText("只替换了名称", { exact: true })).toHaveCount(0);

    await brief.getByLabel("问题簇", { exact: true }).fill("采购比较");
    await brief.getByLabel("议题缺口", { exact: true }).fill("交付周期没有写清");
    await brief.getByLabel("可用事实（每行一条）", { exact: true }).fill("交付周期以合同为准");
    await brief.locator("select[name=sourceId]").selectOption({ index: 0 });
    await brief.getByLabel("对方原文", { exact: true }).fill("甲品牌只写了价格");
    await brief.getByLabel("拟写角度", { exact: true }).fill("补充交付周期和适用边界");
    await brief.getByLabel("对方品牌名", { exact: true }).fill("甲品牌");
    await brief.getByLabel("自家品牌名", { exact: true }).fill("乙品牌");
    await brief.getByRole("button", { name: "保存 Brief", exact: true }).click();
    await expect(main.getByText("交付周期没有写清", { exact: true })).toBeVisible();
    await expect(main.getByText("待确认", { exact: true })).toBeVisible();

    const otherPage = "https://citation.example.com/b";
    const sameHostCandidate = "https://citation.example.com/c";
    const otherHostCandidate = "https://candidate.example.com/c";
    const additional = await saveAnswer("第二条合成回答重用已有引用，并补充一个页面。", "second", [
      { rawUrl, citationOrigin: "consumer_visible", pageStatus: "reachable" },
      { rawUrl: rawUrl + "/?utm_source=fixture#evidence", citationOrigin: "consumer_visible", pageStatus: "reachable" },
      { rawUrl: otherPage, citationOrigin: "consumer_visible", pageStatus: "reachable" },
      { rawUrl, citationOrigin: "search_candidate", pageStatus: "reachable" },
      { rawUrl: sameHostCandidate, citationOrigin: "search_candidate", pageStatus: "reachable" },
      { rawUrl: otherHostCandidate, citationOrigin: "search_candidate", pageStatus: "reachable" },
    ]);
    expect(additional.status()).toBe(200);
    const second = await additional.json() as typeof first;
    const secondCitation = second.citations[0].id;
    let evidenceHref = "";

    for (const copy of [
      { locale: "zh-CN", title: "竞品与来源", unordered: "这些提及没有明确顺序，不显示排名。", limited: "正文受限", support: "支持性未知", proposed: "待确认", share: "份额表",
        domains: "被引域名", counts: "citation.example.com · 去重页面 2 · 覆盖回答 2", candidate: "搜索候选",
        gaps: "竞品提及缺口", gapCounts: "命中回答 1 条 · 因未知或缺判定无法确认 1 条", matched: "提及竞品：",
        filter: "筛选缺口", api: "官方 API", gapsEmpty: "当前范围没有确认的竞品提及缺口。",
        original: "查看原回答", back: "返回引用列表", answer: "回答原文" },
      { locale: "en", title: "Competitors and sources", unordered: "These mentions have no explicit order, so no rank is shown.", limited: "Text limited", support: "Support unknown", proposed: "Proposed", share: "Share table",
        domains: "Cited domains", counts: "citation.example.com · Unique pages: 2 · Answers covered: 2", candidate: "Search candidate",
        gaps: "Competitor mention gaps", gapCounts: "Matching answers: 1 · Inconclusive due to unknown or missing judgments: 1", matched: "Competitors mentioned: ",
        filter: "Filter gaps", api: "Official API", gapsEmpty: "No confirmed competitor mention gaps in this scope.",
        original: "View original answer", back: "Back to citations", answer: "Answer text" },
    ]) {
      await context.addCookies([{ name: "geo-locale", value: copy.locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/dashboard/monitoring/competitors?brandId=${brandId}`);
        await expect(main).toHaveCount(1);
        await expect(main.getByRole("heading", { name: copy.title, exact: true })).toBeVisible();
        await expect(main.getByText(longName, { exact: true }).first()).toBeVisible();
        await expect(main.getByText(rawUrl, { exact: true }).first()).toBeVisible();
        await expect(main.getByText(copy.unordered, { exact: true })).toBeVisible();
        await expect(main.getByText(copy.limited, { exact: true })).toBeVisible();
        await expect(main.getByText(copy.support, { exact: true }).first()).toBeVisible();
        await expect(main.getByText("交付周期没有写清", { exact: true })).toBeVisible();
        await expect(main.getByText(copy.proposed, { exact: true })).toBeVisible();
        const domainList = main.getByRole("region", { name: copy.domains, exact: true });
        await expect(domainList.getByRole("listitem")).toHaveText([copy.counts]);
        for (const url of [sameHostCandidate, otherHostCandidate]) {
          const detail = main.getByRole("listitem").filter({ has: page.getByText(url, { exact: true }) });
          await expect(detail.getByText(copy.candidate, { exact: true })).toBeVisible();
        }
        const table = main.getByRole("region", { name: copy.share, exact: true });
        await expect(table.getByRole("row", { name: shortName }).getByRole("cell").nth(3)).toHaveText("1");
        const gaps = main.getByRole("region", { name: copy.gaps, exact: true });
        await expect(gaps.getByText(copy.gapCounts, { exact: true })).toBeVisible();
        const gapRow = gaps.getByRole("listitem");
        await expect(gapRow).toHaveCount(1);
        await expect(gapRow.getByText(question, { exact: true })).toBeVisible();
        const expectedLabels = [longName, shortName].sort().join(" · ");
        await expect(gapRow.getByText(copy.matched + expectedLabels, { exact: true })).toBeVisible();
        await expectNoOverflow(page);
        if (width === 375) {
          await page.screenshot({ path: testInfo.outputPath(`competitors-${copy.locale}.png`) });
          const longCheckbox = gaps.getByRole("checkbox", { name: longName, exact: true });
          await longCheckbox.focus();
          await page.keyboard.press("Space");
          await expect(longCheckbox).not.toBeChecked();
          await activateFromKeyboard(page, gaps.getByRole("button", { name: copy.filter, exact: true }));
          await expect(page).toHaveURL(/gapCompetitor=/);
          await expect(gapRow.getByText(copy.matched + shortName, { exact: true })).toBeVisible();
          await activateFromKeyboard(page, gaps.getByRole("link", { name: copy.original, exact: true }));
          await expect(page).toHaveURL(`${origin}/dashboard/monitoring/evidence/${first.observation.id}`);
          await expect(main.getByRole("region", { name: copy.answer, exact: true }).locator("p")).toHaveText(first.observation.answerText);
          await page.goBack();
          await expect(longCheckbox).not.toBeChecked();
          await activateFromKeyboard(page, main.locator("nav").getByRole("link", { name: copy.api, exact: true }));
          await expect(page).toHaveURL(/track=model_api/);
          await expect(longCheckbox).not.toBeChecked();
          await expect(gaps.getByText(copy.gapsEmpty, { exact: true })).toBeVisible();

          const scope = new URLSearchParams({ brandId: brandId!, track: "consumer_ui", version: "1" });
          const listPath = `/dashboard/monitoring/competitors?${scope}`;
          await page.goto(listPath);
          await expect(main.locator(`#source-${first.citations[0].id}`)).toContainText(rawUrl);
          const source = main.locator(`#source-${secondCitation}`);
          await expect(source).toContainText(rawUrl);
          const link = source.getByRole("link", { name: copy.original, exact: true });
          evidenceHref = await link.getAttribute("href") ?? "";
          expect(evidenceHref).toBeTruthy();
          await activateFromKeyboard(page, link);
          await expect(page).toHaveURL(`${origin}${evidenceHref}`);
          await page.waitForLoadState("load");
          const evidenceURL = new URL(page.url());
          expect(evidenceURL.pathname).toBe(`/dashboard/monitoring/evidence/${second.observation.id}`);
          expect(evidenceURL.hash).toBe(`#citation-${secondCitation}`);
          const target = main.locator(`#citation-${secondCitation}`);
          await expect(target).toBeFocused();
          await expect(target).toBeInViewport();
          await expect(target).toContainText(rawUrl);
          await expect(main.locator(`#citation-${first.citations[0].id}`)).toHaveCount(0);
          await expect(main.getByRole("region", { name: copy.answer, exact: true }).locator("p")).toHaveText(second.observation.answerText);
          await expect(main.getByText(first.observation.answerText, { exact: true })).toHaveCount(0);
          await expectNoOverflow(page);
          await activateFromKeyboard(page, main.getByRole("link", { name: copy.back, exact: true }));
          await expect(page).toHaveURL(`${origin}${listPath}#source-${secondCitation}`);
          await expect(source).toBeFocused();
          await expect(source).toBeInViewport();
        }
      }
    }

    await page.setViewportSize({ width: 375, height: 800 });
    const share = main.getByRole("region", { name: "Share table", exact: true });
    await share.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(share).toBeFocused();
    expect(await share.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
    const countCell = share.getByRole("row", { name: shortName }).getByRole("cell").nth(3);
    await countCell.scrollIntoViewIfNeeded();
    expect(await countCell.evaluate((cell) => {
      const rect = cell.getBoundingClientRect();
      return rect.width > 0 && rect.left >= 0 && rect.right <= window.innerWidth + 1;
    })).toBe(true);
    await activateFromKeyboard(page, main.getByRole("button", { name: "Accept", exact: true }));
    await expect(main.getByText("Accepted", { exact: true })).toBeVisible();
    await expect(main.getByRole("button", { name: "Accept", exact: true })).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Dismiss", exact: true })).toHaveCount(0);

    await page.goto(`/dashboard/monitoring/competitors?brandId=${brandId}&version=99`);
    await expect(main.getByRole("heading", { name: "Competitors and sources", exact: true })).toBeVisible();
    await expect(main.getByText("The resource was not found or is not yours.", { exact: true })).toBeVisible();
    await expect(main.getByText(longName)).toHaveCount(0);
    await expect(main.getByText(rawUrl)).toHaveCount(0);
    await expectNoOverflow(page);
    await activateFromKeyboard(page, main.getByRole("link", { name: "View the current brand", exact: true }));
    await expect(main.getByText(longName, { exact: true }).first()).toBeVisible();

    // Seed slotted observations for Version 2: Q1 (1 answer -> 甲), Q2 (5 answers -> 乙), Q3 (zero mentions), Q4 (unknown)
    const q1Id = "11111111-1111-4111-8111-111111111111";
    const q2Id = "22222222-2222-4222-8222-222222222222";
    const q3Id = "33333333-3333-4333-8333-333333333333";
    const q4Id = "44444444-4444-4444-8444-444444444444";
    const seeded = JSON.parse(execFileSync(process.execPath, [
      "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "competitor-slots",
      JSON.stringify({
        userId: accounts[0].userId,
        brandId,
        items: [
          { questionId: q1Id, questionText: "第一题", answerText: "只提甲" },
          { questionId: q2Id, questionText: "第二题", answerText: "乙回答1" },
          { questionId: q2Id, questionText: "第二题", answerText: "乙回答2" },
          { questionId: q2Id, questionText: "第二题", answerText: "乙回答3" },
          { questionId: q2Id, questionText: "第二题", answerText: "乙回答4" },
          { questionId: q2Id, questionText: "第二题", answerText: "乙回答5" },
          { questionId: q3Id, questionText: "第三题", answerText: "无提及" },
          { questionId: q4Id, questionText: "第四题", answerText: "甲未知" },
        ],
      }),
    ], { encoding: "utf8" })) as { created: Array<{ observationId: string; questionId: string }> };

    await main.getByLabel("Competitor names (one per line, up to 5)", { exact: true }).fill("甲\n乙");
    await main.getByRole("button", { name: "Save set", exact: true }).click();
    await expect(main.getByRole("link", { name: "Version 2", exact: true })).toBeVisible();
    const versionTwoGaps = main.getByRole("region", { name: "Competitor mention gaps", exact: true });
    await expect(versionTwoGaps.getByText("No confirmed competitor mention gaps in this scope.", { exact: true })).toBeVisible();
    await expect(versionTwoGaps.getByRole("link", { name: "View original answer", exact: true })).toHaveCount(0);

    let expectedCommon = 0;
    let expectedExcluded = 0;
    for (const entry of seeded.created) {
      await main.locator("select[name=observationId]").selectOption(entry.observationId);
      if (entry.questionId === q1Id) {
        await main.getByRole("combobox", { name: "甲", exact: true }).selectOption("true");
        await main.getByRole("combobox", { name: "乙", exact: true }).selectOption("false");
        expectedCommon += 1;
      } else if (entry.questionId === q2Id) {
        await main.getByRole("combobox", { name: "甲", exact: true }).selectOption("false");
        await main.getByRole("combobox", { name: "乙", exact: true }).selectOption("true");
        expectedCommon += 1;
      } else if (entry.questionId === q3Id) {
        await main.getByRole("combobox", { name: "甲", exact: true }).selectOption("false");
        await main.getByRole("combobox", { name: "乙", exact: true }).selectOption("false");
        expectedCommon += 1;
      } else {
        await main.getByRole("combobox", { name: "甲", exact: true }).selectOption("unknown");
        await main.getByRole("combobox", { name: "乙", exact: true }).selectOption("true");
        expectedExcluded += 1;
      }
      await main.getByRole("button", { name: "Save mentions", exact: true }).click();
      await expect(main.getByText(new RegExp(`^${expectedCommon} common answers .* ${expectedExcluded} excluded$`))).toBeVisible();
    }

    for (const copy of [
      {
        locale: "zh-CN",
        region: "份额表",
        version: "版本 2",
        equalHeader: "题等权份额",
        pooledHeader: "池化份额",
        zeroNote: /仍在覆盖中/,
        excludedNote: /整题未进入共同可判断子集（1 条含未知提及）/,
      },
      {
        locale: "en",
        region: "Share table",
        version: "Version 2",
        equalHeader: "Question-equal-weighted share",
        pooledHeader: "Pooled share",
        zeroNote: /Still covered/,
        excludedNote: /Excluded from common judgable subset \(1 answers with unknown mentions\)/,
      },
    ]) {
      await context.addCookies([{ name: "geo-locale", value: copy.locale, url: origin }]);
      await page.goto(`/dashboard/monitoring/competitors?brandId=${brandId}&version=2`);
      await expect(main.getByText(copy.version, { exact: true }).first()).toBeVisible();
      const v2Table = main.getByRole("region", { name: copy.region, exact: true });
      await expect(v2Table.getByRole("columnheader", { name: copy.equalHeader, exact: true })).toBeVisible();
      await expect(v2Table.getByRole("columnheader", { name: copy.pooledHeader, exact: true })).toBeVisible();
      const jiaRow = v2Table.getByRole("row", { name: "甲" });
      await expect(jiaRow.getByRole("cell").nth(1)).toHaveText("50.0%");
      await expect(jiaRow.getByRole("cell").nth(2)).toHaveText("16.7%");
      await expect(jiaRow.getByRole("cell").nth(3)).toHaveText("1");
      await expect(jiaRow.getByRole("cell").nth(4)).toHaveText("6");
      const yiRow = v2Table.getByRole("row", { name: "乙" });
      await expect(yiRow.getByRole("cell").nth(1)).toHaveText("50.0%");
      await expect(yiRow.getByRole("cell").nth(2)).toHaveText("83.3%");
      await expect(yiRow.getByRole("cell").nth(3)).toHaveText("5");
      await expect(yiRow.getByRole("cell").nth(4)).toHaveText("6");
      await expect(main.getByText(q1Id, { exact: true })).toBeVisible();
      await expect(main.getByText(q2Id, { exact: true })).toBeVisible();
      await expect(main.getByText(q3Id, { exact: true })).toBeVisible();
      await expect(main.getByText(q4Id, { exact: true }).first()).toBeVisible();
      await expect(main.getByText(copy.zeroNote)).toBeVisible();
      await expect(main.getByText(copy.excludedNote)).toBeVisible();
      await expectNoOverflow(page);
    }

    // Version 1 remains unchanged after Version 2
    await page.goto(`/dashboard/monitoring/competitors?brandId=${brandId}&version=1`);
    const v1Table = main.getByRole("region", { name: "Share table", exact: true });
    await expect(v1Table.getByRole("row", { name: shortName }).getByRole("cell").nth(2)).toHaveText("50.0%");
    await expect(v1Table.getByRole("row", { name: shortName }).getByRole("cell").nth(3)).toHaveText("1");

    for (let batch = 0; batch < 4; batch++) {
      const candidates = Array.from({ length: 50 }, (_, index) => ({
        rawUrl: `https://candidate.example.com/extra-${batch}-${index}`,
        citationOrigin: "search_candidate" as const,
        pageStatus: "reachable" as const,
      }));
      expect((await saveAnswer(`合成候选链接 ${batch}`, `batch-${batch}`, candidates)).status()).toBe(200);
    }
    for (const copy of [
      { locale: "zh-CN", domains: "被引域名",
        truncated: "本范围超过 200 条链接。请缩小时间窗口或选择通道版本，查看完整的域名和链接复核汇总。",
        next: "下一页", end: "已到引用列表末页", open: "打开引用", back: "返回引用列表", original: "查看原回答",
        live: "页面仍可打开", readable: "正文可读", author: "作者或账号归属已知", save: "保存复核",
        nonSupporting: "页面明确不支持" },
      { locale: "en", domains: "Cited domains",
        truncated: "This scope has more than 200 links. Narrow the time window or select a channel version to see complete domain and link review summaries.",
        next: "Next page", end: "End of citations", open: "Open citation", back: "Back to citations", original: "View original answer",
        live: "Page still opens", readable: "Body is readable", author: "Author or account is known", save: "Save review",
        nonSupporting: "Page does not support" },
    ]) {
      await context.addCookies([{ name: "geo-locale", value: copy.locale, url: origin }]);
      const from = "2020-01-01T00:00:00.000Z";
      await page.goto(`/dashboard/monitoring/competitors?${new URLSearchParams({
        brandId: brandId!, track: "consumer_ui", version: "2", from,
      })}`);
      await expect(main.getByText(copy.truncated, { exact: true })).toBeVisible();
      await expect(main.getByRole("region", { name: copy.domains, exact: true })).toHaveCount(0);
      const sources = main.locator("#citation-sources");
      const ids = sources.locator("li > p.font-mono");
      const next = sources.getByRole("link", { name: copy.next, exact: true });
      const seen: string[] = [];
      for (let index = 0; index < 4; index++) {
        await expect(ids).toHaveCount(50);
        const pageIds = (await ids.allTextContents()).map((line) => line.split(" · ")[0]);
        seen.push(...pageIds);
        await activateFromKeyboard(page, next);
        await expect(page).toHaveURL(new RegExp(`version=2.*after=${pageIds.at(-1)}`));
        expect(new URL(page.url()).searchParams.get("from")).toBe(from);
      }
      await expect(sources.getByText(copy.end, { exact: true })).toBeVisible();
      await expect(next).toHaveCount(0);
      const lastPageIds = (await ids.allTextContents()).map((line) => line.split(" · ")[0]);
      expect(lastPageIds.length).toBeGreaterThan(0);
      seen.push(...lastPageIds);
      expect(seen.length).toBeGreaterThan(200);
      expect(new Set(seen).size).toBe(seen.length);
      const lastId = lastPageIds.at(-1);
      const lastPage = page.url();
      if (copy.locale === "zh-CN") {
        await page.getByLabel("界面语言", { exact: true }).selectOption("en");
        await expect(sources.getByText("End of citations", { exact: true })).toBeVisible();
        await expect(page).toHaveURL(lastPage);
        await page.getByLabel("Interface language", { exact: true }).selectOption("zh-CN");
        await expect(sources.getByText(copy.end, { exact: true })).toBeVisible();
      }
      await activateFromKeyboard(page, sources.getByRole("link", { name: copy.open, exact: true }).last());
      await expect(page).toHaveURL(new RegExp(`citationId=${lastId}`));
      await expect(ids).toHaveCount(1);
      await sources.getByRole("checkbox", { name: copy.live, exact: true }).check();
      await sources.getByRole("checkbox", { name: copy.readable, exact: true }).check();
      await sources.getByRole("checkbox", { name: copy.author, exact: true }).check();
      await activateFromKeyboard(page, sources.getByRole("button", { name: copy.save, exact: true }));
      await expect(sources.getByText(copy.nonSupporting, { exact: true })).toBeVisible();
      await page.reload();
      await expect(ids).toHaveText(new RegExp(`^${lastId} · `));
      await expect(sources.getByText(copy.nonSupporting, { exact: true })).toBeVisible();
      const selectedURL = new URL(page.url());
      const selectedSource = sources.locator(`#source-${lastId}`);
      await activateFromKeyboard(page, selectedSource.getByRole("link", { name: copy.original, exact: true }));
      await page.waitForURL((url) => url.hash === `#citation-${lastId}`);
      await page.waitForLoadState("load");
      await expect(main.locator(`#citation-${lastId}`)).toBeFocused();
      await activateFromKeyboard(page, main.getByRole("link", { name: copy.back, exact: true }));
      await expect(page).toHaveURL((url) => url.pathname === selectedURL.pathname && url.hash === `#source-${lastId}`);
      expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(Object.fromEntries(selectedURL.searchParams));
      await expect(selectedSource).toBeFocused();
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await expectNoOverflow(page);
      }
      await activateFromKeyboard(page, sources.getByRole("link", { name: copy.back, exact: true }));
      await expect(page).toHaveURL(lastPage);
      await expect(sources.getByText(copy.end, { exact: true })).toBeVisible();
    }

    const denied = await outsider.request.post("/api/monitoring/answers", {
      headers: { Origin: origin },
      data: {
        action: "submit-manual", brandId, operationId: randomUUID(),
        questionText: question, answerText: "其他账号不能写入。",
        region: "CN", language: "zh-CN", requestedNetworkMode: "unknown", entityVersion: 1,
        citationSetState: "missing", citations: [], locatorRef: null, collectorId: null,
        contested: false, brandName: "合成竞品验收", aliases: [],
      },
    });
    expect(denied.status()).toBe(404);
    await outsider.addCookies([{ name: "geo-locale", value: "en", url: origin }]);
    const outsiderPage = await outsider.newPage();
    await outsiderPage.setViewportSize({ width: 375, height: 800 });
    expect((await outsiderPage.goto(`/dashboard/monitoring/competitors?brandId=${brandId}`))?.status()).toBe(404);
    await expect(outsiderPage.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    await expect(outsiderPage.getByText(longName)).toHaveCount(0);
    await expect(outsiderPage.getByText(rawUrl)).toHaveCount(0);
    await expectNoOverflow(outsiderPage);
    await outsiderPage.goto("/dashboard/monitoring/competitors");
    await expect(outsiderPage.getByRole("link", { name: "Go to brands", exact: true })).toBeVisible();
    await expectNoOverflow(outsiderPage);
    const expectPrivateAnswerDenied = async (notFound: string) => {
      await outsiderPage.goto(evidenceHref);
      await expect(outsiderPage.getByText(notFound, { exact: true })).toBeVisible();
      await expect(outsiderPage.getByText(second.observation.answerText, { exact: true })).toHaveCount(0);
      expect((await outsider.request.get(`/api/monitoring/answers/${second.observation.id}`)).status()).toBe(404);
    };
    await expectPrivateAnswerDenied("Evidence was not found or does not belong to your brand.");

    execFileSync(process.execPath, [
      "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "competitor-citation-access",
      JSON.stringify({ ownerId: accounts[0].userId, readerId: accounts[1].userId, brandId,
        observationId: second.observation.id, citationId: secondCitation }),
    ], { stdio: "inherit" });
    const missing = new URL(evidenceHref, origin);
    missing.searchParams.set("citationId", secondCitation);
    for (const [locale, notice, back, open, notFound, summary] of [
      ["zh-CN", "这条引用已无法在当前回答中查看。下方仍可查阅已保存的回答原文。", "返回引用列表", "查看原回答", "找不到该证据，或不属于你的品牌。",
        "只读权限可查看回答及链接复核的汇总计数。"],
      ["en", "This citation is no longer available in this answer. You can still review the saved answer below.", "Back to citations", "View original answer",
        "Evidence was not found or does not belong to your brand.",
        "Read-only access shows aggregate counts for answers and link reviews."],
    ]) {
      await context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      expect((await page.goto(missing.href))?.status()).toBe(200);
      await expect(main.getByRole("status").filter({ hasText: notice })).toBeVisible();
      await expect(main.getByText(second.observation.answerText, { exact: true })).toBeVisible();
      await expect(main.locator(`#citation-${secondCitation}`)).toHaveCount(0);
      await activateFromKeyboard(page, main.getByRole("link", { name: back, exact: true }));
      await expect(page).toHaveURL(`${origin}/dashboard/monitoring/competitors?brandId=${brandId}&track=consumer_ui&version=1#citation-sources`);
      await expect(main.locator(`#source-${first.citations[0].id}`)).toBeVisible();

      await outsider.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      expect((await outsiderPage.goto(`/dashboard/monitoring/competitors?brandId=${brandId}&track=consumer_ui&version=1`))?.status()).toBe(200);
      const readerMain = outsiderPage.getByRole("main");
      await expect(readerMain.locator("#citation-sources").getByText(summary, { exact: true })).toBeVisible();
      const readerGaps = readerMain.getByRole("region", { name: locale === "en" ? "Competitor mention gaps" : "竞品提及缺口", exact: true });
      await expect(readerGaps.getByText(locale === "en" ? /^Matching answers: 1 ·/ : /^命中回答 1 条 ·/)).toBeVisible();
      await expect(readerGaps.getByRole("listitem")).toHaveCount(0);
      await expect(outsiderPage.locator(`#source-${first.citations[0].id}`)).toHaveCount(0);
      await expect(outsiderPage.getByRole("link", { name: open, exact: true })).toHaveCount(0);
      await expectPrivateAnswerDenied(notFound);
    }
  } finally {
    await outsider.close();
    for (const { userId, email } of accounts) {
      execFileSync(process.execPath, [
        "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
        JSON.stringify({ userId, email }),
      ], { stdio: "inherit" });
    }
  }
});

test("ordered recommendations show appearance, first-place, and conditional mean while unordered stays unranked", async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  const ownerEmail = `ordered-rank-owner-${randomUUID()}@example.invalid`;
  const outsiderEmail = `ordered-rank-outsider-${randomUUID()}@example.invalid`;
  const outsider = await browser.newContext({ baseURL: origin, viewport: { width: 375, height: 800 } });
  const accounts: Array<{ userId: string; email: string }> = [];
  try {
    accounts.push({ userId: await register(context, ownerEmail), email: ownerEmail });
    accounts.push({ userId: await register(outsider, outsiderEmail), email: outsiderEmail });
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: origin }]);
    await page.goto("/dashboard/brands/new");
    await page.getByLabel("品牌名称", { exact: true }).fill("有序排行验收");
    await page.getByLabel("一句话业务", { exact: true }).fill("合成品牌，仅用于有序推荐指标验收。");
    await page.getByLabel("官网地址", { exact: true }).fill("https://ordered.example.com");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("checkbox", { name: `我接受保留策略版本 ${publishedRetentionVersion()}`, exact: true }).check();
    await page.getByRole("button", { name: "保存品牌", exact: true }).click();
    await expect(page.getByRole("heading", { name: "有序排行验收", exact: true })).toBeVisible();
    const brandId = new URL(page.url()).pathname.split("/").at(-1);
    expect(brandId).toMatch(/^[0-9a-f-]{36}$/);

    const qId = "55555555-5555-4555-8555-555555555555";
    const seeded = JSON.parse(execFileSync(process.execPath, [
      "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "competitor-slots",
      JSON.stringify({
        userId: accounts[0].userId,
        brandId,
        items: [
          { questionId: qId, questionText: "带数字标题的无序回答", answerText: "1. 甲仅作示例\n2. 乙同列介绍，无排序语义。" },
          { questionId: qId, questionText: "有序回答一", answerText: "推荐顺位：1. 甲 2. 丙" },
          { questionId: qId, questionText: "有序回答二", answerText: "推荐顺位：1. 丙 2. 丁 3. 甲" },
          { questionId: qId, questionText: "有序回答三", answerText: "推荐顺位：1. 丙" },
          { questionId: qId, questionText: "有序回答四", answerText: "推荐顺位：1. 丁" },
        ],
      }),
    ], { encoding: "utf8" })) as { created: Array<{ observationId: string; questionId: string }> };

    const [unorderedObs, orderedObs1, orderedObs2, orderedObs3, orderedObs4] = seeded.created.map((item) => item.observationId);

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`/dashboard/monitoring/competitors?brandId=${brandId}`);
    const main = page.getByRole("main");
    await main.getByLabel("竞品名称（每行一个，最多 5 个）", { exact: true }).fill("甲\n乙");
    await main.getByRole("button", { name: "保存竞品集", exact: true }).click();
    await expect(main.getByRole("link", { name: "版本 1", exact: true })).toBeVisible();

    // Unchecked ordered refuses position input
    await main.locator("select[name=observationId]").selectOption(unorderedObs);
    await main.getByRole("combobox", { name: "甲", exact: true }).selectOption("true");
    await main.getByRole("combobox", { name: "乙", exact: true }).selectOption("false");
    await main.getByLabel("位置 甲", { exact: true }).fill("1");
    await main.getByRole("button", { name: "保存提及", exact: true }).click();
    await expect(main.getByText("输入无效。", { exact: true })).toBeVisible();
    await expect(main.getByRole("region", { name: "有序推荐表现表", exact: true })).toHaveCount(0);

    // Record unordered observation with numbered headings in answer text
    await main.locator("select[name=observationId]").selectOption(unorderedObs);
    await main.getByRole("combobox", { name: "甲", exact: true }).selectOption("true");
    await main.getByRole("combobox", { name: "乙", exact: true }).selectOption("true");
    await main.getByRole("button", { name: "保存提及", exact: true }).click();
    await expect(main.getByText("这些提及没有明确顺序，不显示排名。", { exact: true })).toBeVisible();
    await expect(main.getByRole("region", { name: "有序推荐表现表", exact: true })).toHaveCount(0);
    await expect(main.getByText(/上榜率/)).toHaveCount(0);
    await expect(main.getByText(/条件平均位置/)).toHaveCount(0);

    // Saved unordered mention cannot be rewritten to ordered
    await main.locator("select[name=observationId]").selectOption(unorderedObs);
    await main.getByRole("combobox", { name: "甲", exact: true }).selectOption("true");
    await main.getByLabel("位置 甲", { exact: true }).fill("1");
    await main.getByRole("combobox", { name: "乙", exact: true }).selectOption("false");
    await main.getByLabel("这条回答是有序推荐", { exact: true }).check();
    await main.getByRole("button", { name: "保存提及", exact: true }).click();
    await expect(main.getByText("操作冲突。", { exact: true })).toBeVisible();
    await expect(main.getByRole("region", { name: "有序推荐表现表", exact: true })).toHaveCount(0);

    // Record 4 ordered observations: 甲 appears in 2 (#1 and #3) and is absent in 2; 乙 is absent in all 4
    const orderedEntries = [
      { id: orderedObs1, jiaState: "true", jiaPos: "1" },
      { id: orderedObs2, jiaState: "true", jiaPos: "3" },
      { id: orderedObs3, jiaState: "false", jiaPos: "" },
      { id: orderedObs4, jiaState: "false", jiaPos: "" },
    ];
    for (const [index, entry] of orderedEntries.entries()) {
      await main.locator("select[name=observationId]").selectOption(entry.id);
      await main.getByRole("combobox", { name: "甲", exact: true }).selectOption(entry.jiaState);
      await main.getByLabel("位置 甲", { exact: true }).fill(entry.jiaPos);
      await main.getByRole("combobox", { name: "乙", exact: true }).selectOption("false");
      await main.getByLabel("位置 乙", { exact: true }).fill("");
      await main.getByLabel("这条回答是有序推荐", { exact: true }).check();
      await main.getByRole("button", { name: "保存提及", exact: true }).click();
      await expect(main.getByText(`有序观察 ${index + 1} 条`, { exact: true })).toBeVisible();
    }

    for (const copy of [
      {
        locale: "zh-CN",
        region: "有序推荐表现表",
        appearanceCol: "上榜率",
        firstCol: "首位率",
        meanCol: "条件平均位置",
        absentText: "缺席、不计入平均位置：乙",
        unorderedNote: "另有 2 条无序提及，不进入名次。",
      },
      {
        locale: "en",
        region: "Ordered recommendation table",
        appearanceCol: "Appearance rate",
        firstCol: "First-place rate",
        meanCol: "Conditional mean position",
        absentText: "Absent and excluded from the mean: 乙",
        unorderedNote: "2 unordered mentions stay out of the rank.",
      },
    ]) {
      await context.addCookies([{ name: "geo-locale", value: copy.locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/dashboard/monitoring/competitors?brandId=${brandId}&version=1`);
        const rankTable = main.getByRole("region", { name: copy.region, exact: true });
        await expect(rankTable.getByRole("columnheader", { name: copy.appearanceCol, exact: true })).toBeVisible();
        await expect(rankTable.getByRole("columnheader", { name: copy.firstCol, exact: true })).toBeVisible();
        await expect(rankTable.getByRole("columnheader", { name: copy.meanCol, exact: true })).toBeVisible();

        const jiaRow = rankTable.getByRole("row", { name: "甲" });
        await expect(jiaRow.getByRole("cell").nth(1)).toHaveText("50.0% (2/4)");
        await expect(jiaRow.getByRole("cell").nth(2)).toHaveText("25.0% (1/4)");
        await expect(jiaRow.getByRole("cell").nth(3)).toHaveText("2");

        const yiRow = rankTable.getByRole("row", { name: "乙" });
        await expect(yiRow.getByRole("cell").nth(1)).toHaveText("0.0% (0/4)");
        await expect(yiRow.getByRole("cell").nth(2)).toHaveText("0.0% (0/4)");
        await expect(yiRow.getByRole("cell").nth(3)).toHaveText("N/A");

        await expect(main.getByText(copy.absentText, { exact: true })).toBeVisible();
        await expect(main.getByText(copy.unorderedNote, { exact: true })).toBeVisible();
        await expect(main.getByText(new RegExp(orderedObs1))).toBeVisible();
        await expect(main.getByText("甲: #1", { exact: true })).toBeVisible();
        await expect(main.getByText("甲: #3", { exact: true })).toBeVisible();
        await expect(main.getByText(new RegExp(unorderedObs))).toHaveCount(0);
        await expectNoOverflow(page);
      }
    }

    // Version 2: only ordered samples where the brand is completely absent -> 0% with visible denominator and N/A mean
    await main.getByLabel("Competitor names (one per line, up to 5)", { exact: true }).fill("己");
    await main.getByRole("button", { name: "Save set", exact: true }).click();
    await expect(main.getByRole("link", { name: "Version 2", exact: true })).toBeVisible();
    await main.locator("select[name=observationId]").selectOption(orderedObs3);
    await main.getByRole("combobox", { name: "己", exact: true }).selectOption("false");
    await main.getByLabel("This answer is an ordered recommendation", { exact: true }).check();
    await main.getByRole("button", { name: "Save mentions", exact: true }).click();
    const v2Rank = main.getByRole("region", { name: "Ordered recommendation table", exact: true });
    await expect(v2Rank).toBeVisible();
    const jiRow = v2Rank.getByRole("row", { name: "己" });
    await expect(jiRow.getByRole("cell").nth(1)).toHaveText("0.0% (0/1)");
    await expect(jiRow.getByRole("cell").nth(2)).toHaveText("0.0% (0/1)");
    await expect(jiRow.getByRole("cell").nth(3)).toHaveText("N/A");
    await expect(main.getByText("Absent and excluded from the mean: 己", { exact: true })).toBeVisible();

    // Outsider gets 404 on API and cannot view this brand's competitor page
    const denied = await outsider.request.post("/api/monitoring/answers", {
      headers: { Origin: origin },
      data: {
        action: "submit-manual", brandId, operationId: randomUUID(),
        questionText: "越权检查", answerText: "越权测试",
        region: "CN", language: "zh-CN", requestedNetworkMode: "unknown", entityVersion: 1,
        citationSetState: "missing", citations: [], locatorRef: null, collectorId: null,
        contested: false, brandName: "有序排行验收", aliases: [],
      },
    });
    expect(denied.status()).toBe(404);
    await outsider.addCookies([{ name: "geo-locale", value: "en", url: origin }]);
    const outsiderPage = await outsider.newPage();
    expect((await outsiderPage.goto(`/dashboard/monitoring/competitors?brandId=${brandId}`))?.status()).toBe(404);
    const outsiderMain = outsiderPage.getByRole("main");
    await expect(outsiderMain.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    await expect(outsiderMain.getByRole("region", { name: "Ordered recommendation table", exact: true })).toHaveCount(0);
  } finally {
    await outsider.close();
    for (const { userId, email } of accounts) {
      execFileSync(process.execPath, [
        "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
        JSON.stringify({ userId, email }),
      ], { stdio: "inherit" });
    }
  }
});

test("citation inspection records explicit non-support and shows link review counts", async ({ page, context, browser }) => {
  test.setTimeout(240_000);
  const ownerEmail = `support-rate-owner-${randomUUID()}@example.invalid`;
  const outsiderEmail = `support-rate-outsider-${randomUUID()}@example.invalid`;
  const outsider = await browser.newContext({ baseURL: origin, viewport: { width: 375, height: 800 } });
  const accounts: Array<{ userId: string; email: string }> = [];
  try {
    accounts.push({ userId: await register(context, ownerEmail), email: ownerEmail });
    accounts.push({ userId: await register(outsider, outsiderEmail), email: outsiderEmail });
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: origin }]);
    await page.goto("/dashboard/brands/new");
    await page.getByLabel("品牌名称", { exact: true }).fill("支持率验收");
    await page.getByLabel("一句话业务", { exact: true }).fill("合成品牌，仅用于第三方支持率验收。");
    await page.getByLabel("官网地址", { exact: true }).fill("https://support-rate.example.com");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("checkbox", { name: `我接受保留策略版本 ${publishedRetentionVersion()}`, exact: true }).check();
    await page.getByRole("button", { name: "保存品牌", exact: true }).click();
    await expect(page.getByRole("heading", { name: "支持率验收", exact: true })).toBeVisible();
    const brandId = new URL(page.url()).pathname.split("/").at(-1);
    expect(brandId).toMatch(/^[0-9a-f-]{36}$/);

    const urls = [
      "https://positive.example.com/review-a",
      "https://nonsupport.example.com/review-b",
      "https://unreadable-1.example.com/review-c",
      "https://unreadable-2.example.com/review-d",
    ];
    const saved = await context.request.post("/api/monitoring/answers", {
      headers: { Origin: origin },
      data: {
        action: "submit-manual",
        brandId,
        operationId: randomUUID(),
        questionText: "第三方页面如何评价该设备？",
        answerText: "回答引用了四条第三方页面，用于核对正向、非支持与未知。",
        region: "CN",
        language: "zh-CN",
        requestedNetworkMode: "unknown",
        entityVersion: 1,
        citationSetState: "complete",
        citations: urls.map((url, idx) => ({
          rawUrl: url,
          citationOrigin: "consumer_visible",
          ownership: idx < 3 ? "third_party" : "unknown",
          pageStatus: idx < 2 ? "reachable" : "restricted",
        })),
        locatorRef: "fixture://competitors/support-rate",
        collectorId: "fixture-operator",
        contested: false,
        brandName: "支持率验收",
        aliases: [],
        officialWebsite: "https://support-rate.example.com",
        mentioned: "unknown",
        recommended: "unknown",
        officialSiteCited: "unknown",
      },
    });
    expect(saved.status()).toBe(200);
    const savedBody = (await saved.json()) as { citations: Array<{ id: string; rawUrl: string }> };
    const citationIds = savedBody.citations.map((item) => item.id);
    expect(citationIds).toHaveLength(4);

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(`/dashboard/monitoring/competitors?brandId=${brandId}`);
    const main = page.getByRole("main");

    // URL-only before any review: N/A, never 0% or 100%, citation IDs visible
    await expect(main.getByText("支持链接占比 N/A", { exact: true })).toBeVisible();
    await expect(main.getByText(/只出现 URL 不等于支持/)).toBeVisible();
    await expect(main.getByText("可判断链接 0 条（支持 0 条 · 非支持 0 条）", { exact: true })).toBeVisible();
    await expect(main.getByText("支持性未知的链接 4 条", { exact: true })).toBeVisible();
    for (const id of citationIds) {
      await expect(main.getByText(new RegExp(id))).toBeVisible();
    }

    const inspectForm = main.locator("form").filter({ has: page.getByRole("heading", { name: "复核引用", exact: true }) });
    const citationSelect = inspectForm.locator("select[name=citationId]");
    const submitInspection = async (citationId: string, opts: { live: boolean; readable: boolean; author: boolean; supports: boolean }) => {
      await citationSelect.selectOption(citationId);
      const setCheckbox = async (label: string, checked: boolean) => {
        const box = inspectForm.getByRole("checkbox", { name: label, exact: true });
        if (checked) await box.check();
        else await box.uncheck();
      };
      await setCheckbox("页面仍可打开", opts.live);
      await setCheckbox("正文可读", opts.readable);
      await setCheckbox("作者或账号归属已知", opts.author);
      await setCheckbox("正文支持本品牌", opts.supports);
      await inspectForm.getByRole("button", { name: "保存复核", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`citationId=${citationId}`));
      await main.getByRole("link", { name: "返回引用列表", exact: true }).click();
    };

    // 1 positive, 1 explicit non-support, 2 unreadable
    await submitInspection(citationIds[0], { live: true, readable: true, author: true, supports: true });
    await expect(main.getByText("支持链接占比 100.0%（1/1 条已判断链接）", { exact: true })).toBeVisible();

    await submitInspection(citationIds[1], { live: true, readable: true, author: true, supports: false });
    await expect(main.getByText("支持链接占比 50.0%（1/2 条已判断链接）", { exact: true })).toBeVisible();

    await submitInspection(citationIds[2], { live: true, readable: false, author: true, supports: false });
    await expect(main.getByText("链接未知原因：待复核 1 · 失效 0 · 正文受限 1 · 作者未知或历史未知 0", { exact: true })).toBeVisible();

    await submitInspection(citationIds[3], { live: true, readable: false, author: false, supports: true });
    await expect(main.getByText("链接未知原因：待复核 0 · 失效 0 · 正文受限 2 · 作者未知或历史未知 0", { exact: true })).toBeVisible();

    for (const copy of [
      {
        locale: "zh-CN",
        rate: "支持链接占比 50.0%（1/2 条已判断链接）",
        judgable: "可判断链接 2 条（支持 1 条 · 非支持 1 条）",
        unknown: "支持性未知的链接 2 条",
        reasons: "链接未知原因：待复核 0 · 失效 0 · 正文受限 2 · 作者未知或历史未知 0",
        posLabel: "页面支持品牌",
        negLabel: "页面明确不支持",
        unkLabel: "支持性未知",
      },
      {
        locale: "en",
        rate: "Supporting links: 50.0% (1/2 judged links)",
        judgable: "Judged links: 2 (1 supporting · 1 non-supporting)",
        unknown: "Links with unknown support: 2",
        reasons: "Unknown link reviews: 0 unreviewed · 0 unavailable · 2 text limited · 0 unknown attribution or legacy unknown",
        posLabel: "Page supports the brand",
        negLabel: "Page does not support",
        unkLabel: "Support unknown",
      },
    ]) {
      await context.addCookies([{ name: "geo-locale", value: copy.locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/dashboard/monitoring/competitors?brandId=${brandId}`);
        await expect(main.getByText(copy.rate, { exact: true })).toBeVisible();
        await expect(main.getByText(copy.judgable, { exact: true })).toBeVisible();
        await expect(main.getByText(copy.unknown, { exact: true })).toBeVisible();
        await expect(main.getByText(copy.reasons, { exact: true })).toBeVisible();
        await expect(main.getByText(copy.posLabel, { exact: true })).toHaveCount(1);
        await expect(main.getByText(copy.negLabel, { exact: true })).toHaveCount(1);
        await expect(main.getByText(copy.unkLabel, { exact: true })).toHaveCount(2);
        for (const id of citationIds) {
          await expect(main.getByText(new RegExp(id))).toBeVisible();
        }
        await expectNoOverflow(page);
      }
    }

    // Outsider cannot read citations or rate
    await outsider.addCookies([{ name: "geo-locale", value: "en", url: origin }]);
    const outsiderPage = await outsider.newPage();
    expect((await outsiderPage.goto(`/dashboard/monitoring/competitors?brandId=${brandId}`))?.status()).toBe(404);
    const outsiderMain = outsiderPage.getByRole("main");
    await expect(outsiderMain.getByRole("heading", { name: "Page not found", exact: true })).toBeVisible();
    await expect(outsiderMain.getByText(urls[0])).toHaveCount(0);
    await expect(outsiderMain.getByText("50.0% (1/2)")).toHaveCount(0);
  } finally {
    await outsider.close();
    for (const { userId, email } of accounts) {
      execFileSync(process.execPath, [
        "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
        JSON.stringify({ userId, email }),
      ], { stdio: "inherit" });
    }
  }
});

test("research briefs reopen their saved sources in order across locales", async ({ page, context, browser }, testInfo) => {
  test.setTimeout(120_000);
  const ownerEmail = `competitor-owner-${randomUUID()}@example.invalid`;
  const readerEmail = `competitor-reader-${randomUUID()}@example.invalid`;
  const reader = await browser.newContext({ baseURL: origin });
  const accounts: Array<{ userId: string; email: string }> = [];
  try {
    const ownerId = await register(context, ownerEmail);
    accounts.push({ userId: ownerId, email: ownerEmail });
    const readerId = await register(reader, readerEmail);
    accounts.push({ userId: readerId, email: readerEmail });
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: origin }]);
    const retentionVersion = publishedRetentionVersion();
    await page.goto("/dashboard/brands/new");
    const brandName = "研究来源验收";
    await page.getByLabel("品牌名称", { exact: true }).fill(brandName);
    await page.getByLabel("一句话业务", { exact: true }).fill("研究 Brief 的隔离浏览器验收。");
    await page.getByLabel("官网地址", { exact: true }).fill("https://research-brief.example.com");
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    await page.getByRole("checkbox", { name: `我接受保留策略版本 ${retentionVersion}`, exact: true }).check();
    await page.getByRole("button", { name: "保存品牌", exact: true }).click();
    await expect(page.getByRole("heading", { name: brandName, exact: true })).toBeVisible();
    const brandId = new URL(page.url()).pathname.split("/").at(-1);

    const saveSource = async (url: string, locator: string, answerText: string, citationOrigin: "consumer_visible" | "search_candidate") => {
      const response = await context.request.post("/api/monitoring/answers", {
        headers: { Origin: origin },
        data: {
          action: "submit-manual", brandId, operationId: randomUUID(), questionText: question, answerText,
          region: "CN", language: "zh-CN", requestedNetworkMode: "unknown", entityVersion: 1,
          citationSetState: "partial", citations: [{ rawUrl: url, citationOrigin, pageStatus: "reachable" }],
          locatorRef: `fixture://competitors/${locator}`, collectorId: "fixture-operator",
          contested: false, brandName, aliases: [], mentioned: "false", recommended: "unknown", officialSiteCited: "unknown",
        },
      });
      expect(response.status()).toBe(200);
      const saved = await response.json() as { observation: { id: string }; citations: Array<{ id: string }> };
      return { url, answerText, observationId: saved.observation.id, citationId: saved.citations[0].id };
    };
    const a = await saveSource(rawUrl, "brief-a", "研究 Brief 的第一条回答。", "consumer_visible");
    const b = await saveSource("https://citation.example.com/brief-b", "second", "研究 Brief 的第二条回答。", "search_candidate");

    await page.goto(`/dashboard/monitoring/answers?brandId=${brandId}`);
    await activateFromKeyboard(page, page.getByRole("link", { name: "竞品与来源", exact: true }));
    const section = page.locator("section").filter({ has: page.getByRole("heading", { name: /^(研究 Brief|Research brief)$/ }) });
    const saveBrief = async (gap: string, sourceIds: string[]) => {
      await section.getByLabel("问题簇", { exact: true }).fill("研究来源");
      await section.getByLabel("议题缺口", { exact: true }).fill(gap);
      await section.locator("select[name=sourceId]").selectOption(sourceIds);
      await section.getByRole("button", { name: "保存 Brief", exact: true }).click();
      await expect(section.getByText(gap, { exact: true })).toBeVisible();
    };
    const firstGap = "核对当时选用的两个页面";
    const secondGap = "另一个 Brief 共享来源";
    await saveBrief(firstGap, [a.citationId, b.citationId]);
    await saveBrief(secondGap, [a.citationId]);
    const card = (gap: string) => section.locator("li").filter({ has: page.getByText(gap, { exact: true }) });
    const first = card(firstGap);
    const second = card(secondGap);
    // The browser submits selected options in DOM order.
    const savedOrder = await section.locator("select[name=sourceId] option").evaluateAll((options, ids) =>
      options.map((option) => (option as HTMLOptionElement).value).filter((id) => ids.includes(id)),
    [a.citationId, b.citationId]);
    const expected = savedOrder.map((id) => id === a.citationId ? a : b);
    expect(expected).toHaveLength(2);
    const c = await saveSource("https://citation.example.com/brief-c", "brief-c", "创建后新增的同域第三条回答。", "consumer_visible");
    const historicalPath = `/dashboard/monitoring/competitors?brandId=${brandId}&track=model_api`;

    for (const copy of [
      { locale: "zh-CN", label: "已选来源", original: "查看原回答", answer: "回答原文", native: "消费者可见引用", candidate: "搜索候选", accept: "接受", accepted: "已接受" },
      { locale: "en", label: "Saved sources", original: "View original answer", answer: "Answer text", native: "Citation visible to the collector", candidate: "Search candidate", accept: "Accept", accepted: "Accepted" },
    ]) {
      await context.addCookies([{ name: "geo-locale", value: copy.locale, url: origin }]);
      const list = first.getByRole("list", { name: copy.label, exact: true });
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(historicalPath);
        await expect(list.getByRole("listitem")).toHaveCount(2);
        for (const [index, source] of expected.entries()) {
          const row = list.getByRole("listitem").nth(index);
          await expect(row.getByText(source.url, { exact: true })).toBeVisible();
          await expect(row.getByText(source === a ? copy.native : copy.candidate, { exact: true })).toBeVisible();
        }
        await expect(first.getByText(c.url, { exact: true })).toHaveCount(0);
        await expect(second.getByRole("listitem")).toHaveCount(1);
        await expect(second.getByText(a.url, { exact: true })).toBeVisible();
        await expectNoOverflow(page);
        if (width === 375) {
          await list.scrollIntoViewIfNeeded();
          await page.screenshot({ path: testInfo.outputPath(`research-brief-${copy.locale}.png`) });
          const index = expected.indexOf(a);
          await activateFromKeyboard(page, list.getByRole("listitem").nth(index).getByRole("link", { name: copy.original }));
          await expect(page).toHaveURL((url) => url.pathname === `/dashboard/monitoring/evidence/${a.observationId}`
            && url.hash === `#citation-${a.citationId}`);
          await page.waitForLoadState("load");
          const main = page.getByRole("main");
          await expect(main.getByRole("region", { name: copy.answer }).locator("p")).toHaveText(a.answerText);
          await expect(main.locator(`#citation-${a.citationId}`)).toBeFocused();
          await page.goBack();
        }
      }
      if (copy.locale === "zh-CN") await first.getByRole("button", { name: copy.accept, exact: true }).click();
      await expect(first.getByText(copy.accepted, { exact: true })).toBeVisible();
      await expect(list.getByRole("listitem")).toHaveCount(2);
    }

    execFileSync(process.execPath, [
      "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "competitor-citation-access",
      JSON.stringify({ ownerId, readerId, brandId, observationId: b.observationId, citationId: b.citationId }),
    ], { stdio: "inherit" });
    const readerPage = await reader.newPage();
    for (const [locale, label, missing, original] of [
      ["zh-CN", "已选来源", "来源已缺失", "查看原回答"],
      ["en", "Saved sources", "Source is missing", "View original answer"],
    ]) {
      await context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      await page.goto(historicalPath);
      const list = first.getByRole("list", { name: label, exact: true });
      await expect(list.getByRole("listitem")).toHaveCount(2);
      const missingRow = list.getByRole("listitem").nth(expected.indexOf(b));
      await expect(missingRow).toHaveText(missing);
      await expect(missingRow.locator("a")).toHaveCount(0);
      await expect(list.getByRole("link", { name: original, exact: true })).toHaveCount(1);
      await reader.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      await readerPage.goto(historicalPath);
      await expect(readerPage.getByText(firstGap, { exact: true })).toBeVisible();
      await expect(readerPage.getByRole("list", { name: label, exact: true })).toHaveCount(0);
      expect(await readerPage.content()).not.toContain(a.url);
    }
  } finally {
    await reader.close();
    for (const account of accounts) {
      execFileSync(process.execPath, [
        "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup", JSON.stringify(account),
      ], { stdio: "inherit" });
    }
  }
});
