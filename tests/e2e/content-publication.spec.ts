import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";
import zhCN from "../../src/lib/i18n/messages/zh-CN.json" with { type: "json" };
import en from "../../src/lib/i18n/messages/en.json" with { type: "json" };

const origin = "http://localhost:3100";
const versionTitle = `合成发布标题${"w".repeat(160)}`;
const updatedUrl = `https://content-publication.example.com/${"w".repeat(180)}?sku=1`;
const longUrl = `${updatedUrl}&utm_source=x#intro`;
const claimedAt = "2026-11-20T10:00:00.000Z";
const claimA = "合成说明售价 100 CNY";
const claimB = `合成支持范围 ${"W".repeat(110)}`;
const privateExcerpt = "Unapproved private fixture excerpt";
const pngBytes = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

const copy = {
  "zh-CN": {
    title: "发布核验详情",
    checkTask: "已登记发布，等待核验页面是否公开且与批准内容一致。",
    limitedTask: "页面受限，不能按公开发布成功处理，也没有生效时间。下一步是提交人工证据。",
    check: "运行公开核验",
    manual: "提交人工证据",
    url: "公开 URL",
    version: "关联稿件",
    none: "无（草稿/受限不计生效）",
    related: "相关入口",
    backToList: "返回内容列表",
    unavailable: "暂时无法读取这条发布记录。请稍后重试。",
    reload: "重新载入",
    missing: "找不到这个页面",
    predecessorField: "前一条发布记录（选填）",
    predecessorEmpty: "最近的已核验发布中没有匹配的前版。",
    targetAccount: "目标账号 / 页面归属",
    predecessorPending: "查看选定的前版发布（待核验后替代）",
    predecessor: "查看已核验的前版发布",
    successor: "查看已登记的替代记录",
    submitBackfill: "提交发布回填",
    partialCounts: "主张命中 1 项，未命中 1 项",
    successCounts: "主张命中 2 项，未命中 0 项",
    mismatchReason: "公开页面未能核对全部批准主张。",
    unmatched: "未命中",
    restrictedReason: "页面访问受限，需要登录或额外权限。",
    notRun: "这条记录没有完成主张比对。",
    legacy: "这条历史记录未保存逐条主张结果。",
    noClaims: "这次核验没有可比较的主张。",
    claimedAtLocal: "2026/11/20 18:00 (Asia/Shanghai)",
    claimedInputLabel: "用户申报发布时间（Asia/Shanghai）",
    observedInputLabel: "观察时间（Asia/Shanghai）",
    backfillLocalDisplay: "2026/12/15 15:30 (Asia/Shanghai)",
    midnightLocalDisplay: "2026/12/15 00:30 (Asia/Shanghai)",
    claimsLegend: "批准主张核对清单（共 2 条）",
    mismatchError: "摘录或主张核对未通过全部批准主张，已阻断为 mismatch，请补齐证据后重试。",
  },
  en: {
    title: "Publication verification",
    checkTask: "Publication recorded. Verify that the page is public and matches the approved content.",
    limitedTask: "This page is restricted. It is not a successful public release and has no effective time. Submit manual evidence next.",
    check: "Run public check",
    manual: "Submit manual evidence",
    url: "Public URL",
    version: "Content version",
    none: "None (draft/restricted pages never set it)",
    related: "Related entries",
    backToList: "Back to content",
    unavailable: "This publication record could not be loaded. Try again shortly.",
    reload: "Reload",
    missing: "Page not found",
    predecessorField: "Previous publication (optional)",
    predecessorEmpty: "No matching previous version among recent verified publications.",
    targetAccount: "Target account / page ownership",
    predecessorPending: "View the selected previous publication (replacement pending)",
    predecessor: "View the previous verified publication",
    successor: "View the recorded replacement",
    submitBackfill: "Submit publication backfill",
    partialCounts: "Claims matched: 1 · Unmatched: 1",
    successCounts: "Claims matched: 2 · Unmatched: 0",
    mismatchReason: "The public page could not confirm all approved claims.",
    unmatched: "Unmatched",
    restrictedReason: "Page access was restricted by a sign-in or permission requirement.",
    notRun: "This record has no completed claim comparison.",
    legacy: "This historical check did not save individual claim results.",
    noClaims: "There were no comparable claims for this check.",
    claimedAtLocal: "11/20/2026, 18:00 (Asia/Shanghai)",
    claimedInputLabel: "User-claimed publish time (Asia/Shanghai)",
    observedInputLabel: "Observed at (Asia/Shanghai)",
    backfillLocalDisplay: "12/15/2026, 15:30 (Asia/Shanghai)",
    midnightLocalDisplay: "12/15/2026, 00:30 (Asia/Shanghai)",
    claimsLegend: "Approved claims checklist (2)",
    mismatchError: "The excerpt or claim checklist did not confirm all approved claims. Blocked as mismatch; fix the flagged evidence and resubmit.",
  },
} as const;

async function register(context: BrowserContext, email: string) {
  const response = await registerTestAccount(context, {
    name: "Content publication visual test", email, password: randomBytes(24).toString("base64url"),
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

test("publication backfill keeps the next check readable and recoverable", async ({ page, context, browser }) => {
  test.setTimeout(180_000);
  const shots = ".cache/issue-135/content-publication";
  const replacementShots = `.cache/issue-171/content-publication/${process.env.DATABASE_PROVIDER ?? "postgresql"}`;
  mkdirSync(shots, { recursive: true });
  mkdirSync(replacementShots, { recursive: true });
  const ownerEmail = `content-publication-${randomUUID()}@example.invalid`;
  const outsiderEmail = `content-publication-other-${randomUUID()}@example.invalid`;
  const outsider = await browser.newContext({ baseURL: origin, viewport: { width: 375, height: 800 } });
  const member = await browser.newContext({ baseURL: origin, viewport: { width: 375, height: 800 } });
  const accounts: Array<{ userId: string; email: string; brandId?: string }> = [];
  const observedPages: string[] = [];
  const publicPages = createServer((request, response) => {
    const url = request.url ?? "";
    observedPages.push(url);
    const body = `<title>合成报价</title><p>${claimA}</p><p>${privateExcerpt}</p>${url === "/full" ? `<p>${claimB}</p>` : ""}`;
    response.writeHead(url === "/restricted" ? 401 : 200, { "Content-Type": "text/html" }).end(body);
  });
  await new Promise<void>((resolve) => publicPages.listen(0, "127.0.0.1", resolve));
  try {
    const address = publicPages.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture listener");
    const ownerAccount: typeof accounts[number] = { userId: await register(context, ownerEmail), email: ownerEmail };
    accounts.push(ownerAccount);
    accounts.push({ userId: await register(outsider, outsiderEmail), email: outsiderEmail });
    await context.addCookies([
      { name: "geo-locale", value: "zh-CN", url: origin },
      { name: "geo-publication-fixture-port", value: String(address.port), url: origin },
    ]);
    const savedBrand = await context.request.post("/api/brands", {
      headers: { Origin: origin },
      data: {
        action: "submit", actorId: accounts[0]?.userId, operationId: randomUUID(), target: null, expectedDraft: null,
        acceptedPolicyVersion: publishedRetentionVersion(),
        fields: {
          name: "合成发布品牌", description: "仅用于发布回填隔离验收的合成品牌。",
          website: "https://content-publication.example.com", aliases: [],
          region: "CN", language: "zh-CN", competitors: [], questions: [],
        },
      },
    });
    expect(savedBrand.ok(), savedBrand.ok() ? "" : await savedBrand.text()).toBeTruthy();
    const brandId = (await savedBrand.json()).id as string;
    ownerAccount.brandId = brandId;
    const factId = randomUUID();
    const secondFactId = randomUUID();
    const factFields = {
      category: "price", title: "合成报价", claim: claimA,
      sourceType: "internal", sourceReference: "合成附件说明", sourceLocator: "第 1 节",
      sourceExcerpt: "仅用于隔离验收的报价摘录", sourceDate: "2026-11-20",
      permission: "public", validity: "dated", validThrough: "2027-06-30",
      pasteId: null, pasteSpan: null,
    };
    for (const [id, fields] of [
      [factId, factFields],
      [secondFactId, { ...factFields, category: "boundary", title: "合成支持范围", claim: claimB }],
    ] as const) {
      for (const command of [
        { action: "create", id, previousId: null, fields },
        { action: "submit", id, revision: 1 },
        { action: "approve", id, revision: 2, confirmed: true, conflictId: null, revokeConflict: false },
      ]) {
        const saved = await context.request.post(`/api/brands/${brandId}/facts`, {
          headers: { Origin: origin }, data: command,
        });
        expect(saved.ok(), saved.ok() ? "" : await saved.text()).toBeTruthy();
      }
    }
    const brief = await context.request.post("/api/content", {
      headers: { Origin: origin },
      data: {
        action: "save-brief-draft", brandId, operationId: randomUUID(), questionCluster: "发布回填",
        fields: {
          audience: "连锁门店设备负责人", targetGap: "FAQ 缺少可核验说明",
          applicableBoundary: "仅合成验收，不用于真实营销", primaryPage: "https://content-publication.example.com/faq",
          conversionAction: "阅读合成说明", templateKind: "fact_faq",
          titleCandidates: [versionTitle], factVersionIds: [factId, secondFactId], competitorSource: null,
        },
      },
    });
    expect(brief.ok(), brief.ok() ? "" : await brief.text()).toBeTruthy();
    const briefId = (await brief.json()).briefId as string;
    const confirmed = await context.request.post("/api/content", {
      headers: { Origin: origin },
      data: { action: "confirm-brief", brandId, briefId, operationId: randomUUID() },
    });
    expect(confirmed.ok(), confirmed.ok() ? "" : await confirmed.text()).toBeTruthy();
    const generated = await context.request.post("/api/content", {
      headers: { Origin: origin },
      data: { action: "generate-batch", brandId, operationId: randomUUID(), briefIds: [briefId] },
    });
    expect(generated.ok(), generated.ok() ? "" : await generated.text()).toBeTruthy();
    const generatedBody = await generated.json();
    const versionId = (generatedBody.units as Array<{ contentVersionId: string | null }>)
      .find((unit) => unit.contentVersionId)?.contentVersionId ?? "";
    expect(versionId).toMatch(/^[0-9a-f-]{36}$/);
    const reviewed = await context.request.post("/api/content", {
      headers: { Origin: origin },
      data: { action: "submit-review", brandId, versionId, operationId: randomUUID() },
    });
    expect(reviewed.ok(), reviewed.ok() ? "" : await reviewed.text()).toBeTruthy();
    const approved = await context.request.post("/api/content", {
      headers: { Origin: origin },
      data: { action: "approve-content", brandId, versionId, operationId: randomUUID() },
    });
    expect(approved.ok(), approved.ok() ? "" : await approved.text()).toBeTruthy();
    const ownerId = accounts[0]?.userId ?? "";
    const contentCommand = (data: object) => context.request.post("/api/content", { headers: { Origin: origin }, data });
    const backfillInput = {
      action: "submit-publication", brandId, operationId: randomUUID(), versionId,
      targetAccount: "合成账号", pageUrl: longUrl, publisherId: ownerId,
      claimedPublishedAt: claimedAt, channelDeclaration: "合成渠道，仅隔离验收",
    };
    const clientObservation = { accessClass: "public", httpStatus: 200, title: "合成报价", bodyText: factFields.claim };
    const rejectedBackfill = await contentCommand({ ...backfillInput, fixturePage: clientObservation });
    expect(rejectedBackfill.status()).toBe(400);
    const invalidTimeBackfill = await contentCommand({ ...backfillInput, claimedPublishedAt: "2026-02-30T10:00" });
    expect(invalidTimeBackfill.status()).toBe(400);
    const published = await contentCommand(backfillInput);
    expect(published.ok(), published.ok() ? "" : await published.text()).toBeTruthy();
    const publishedBody = await published.json();
    expect(publishedBody).toMatchObject({ status: "submitted", effectiveAt: null, replayed: false });
    const publicationId = publishedBody.publicationId as string;
    const verifyInput = (id: string) => ({
      action: "verify-publication", brandId, publicationId: id, operationId: randomUUID(),
    });
    const rejectedCheck = await contentCommand({ ...verifyInput(publicationId), fixturePage: clientObservation });
    expect(rejectedCheck.status()).toBe(400);
    const pending = await context.request.get(`/api/content/publications/${publicationId}`);
    expect((await pending.json()).checks).toEqual([]);
    expect(publicationId).toMatch(/^[0-9a-f-]{36}$/);
    const href = `/dashboard/content/publications/${publicationId}`;

    for (const locale of ["zh-CN", "en"] as const) {
      const current = copy[locale];
      await context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(href);
        await page.evaluate(() => window.scrollTo(0, 0));
        const main = page.getByRole("main");
        await expect(main).toHaveCount(1);
        await expect(main.getByRole("heading", { name: current.title, exact: true })).toBeVisible();
        await expect(main.getByText(current.checkTask, { exact: true })).toBeVisible();
        const check = main.getByRole("button", { name: current.check, exact: true });
        await expect(check).toHaveCount(1);
        await expect(main.locator('[name="useLiveFetch"], [name="fixtureBody"], [name="accessClass"]')).toHaveCount(0);
        await expect(main.getByRole("button", { name: current.manual, exact: true })).toHaveCount(0);
        await expect(main.getByText("submitted", { exact: true })).toBeVisible();
        await expect(main.getByText(current.none, { exact: true })).toBeVisible();
        await expect(main.locator(`time[datetime="${claimedAt}"]`)).toContainText(current.claimedAtLocal);
        await expect(main.getByRole("navigation", { name: current.related })).toBeVisible();
        await expect(main.getByRole("link", { name: current.backToList, exact: true })).toHaveAttribute(
          "href",
          `/dashboard/content?brandId=${encodeURIComponent(brandId)}`,
        );
        await expect(main.locator("section").filter({ hasText: current.url }).getByText(longUrl, { exact: true })).toBeVisible();
        await expect(main.locator("section").filter({ hasText: current.version }).getByText(versionTitle, { exact: true })).toBeVisible();
        if (width === 375) {
          await expect(check).toBeInViewport();
          await page.screenshot({ path: `${shots}/content-publication-submitted-${locale}-375.png`, fullPage: false });
        }
        await expectNoOverflow(page);
      }
    }

    await page.setViewportSize({ width: 375, height: 800 });
    await context.addCookies([
      { name: "geo-locale", value: "zh-CN", url: origin },
      { name: "geo-publication-restricted", value: "1", url: origin },
    ]);
    await page.goto(href);
    await page.evaluate(() => window.scrollTo(0, 0));
    await activateFromKeyboard(page, page.getByRole("main").getByRole("button", { name: copy["zh-CN"].check, exact: true }));
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByRole("main").getByText("access_limited", { exact: true })).toBeVisible();

    for (const locale of ["zh-CN", "en"] as const) {
      const current = copy[locale];
      await context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(href);
        await page.evaluate(() => window.scrollTo(0, 0));
        const main = page.getByRole("main");
        await expect(main).toHaveCount(1);
        await expect(main.getByRole("heading", { name: current.title, exact: true })).toBeVisible();
        await expect(main.getByText(current.limitedTask, { exact: true })).toBeVisible();
        const manual = main.getByRole("button", { name: current.manual, exact: true });
        await expect(manual).toHaveCount(1);
        await expect(main.getByRole("button", { name: current.check, exact: true })).toHaveCount(1);
        await expect(main.getByText("access_limited", { exact: true })).toBeVisible();
        await expect(main.getByText(current.none, { exact: true })).toBeVisible();
        await expect(main.locator(`time[datetime="${claimedAt}"]`)).toContainText(current.claimedAtLocal);
        await expect(main.getByText(current.claimsLegend, { exact: true })).toBeVisible();
        await expect(main.locator("#manual-evidence-claims").getByText(claimA)).toBeVisible();
        await expect(main.locator("#manual-evidence-claims").getByText(claimB)).toBeVisible();
        await expect(main.locator("section").filter({ hasText: current.url }).getByText(longUrl, { exact: true })).toBeVisible();
        if (width === 375) {
          await expect(manual).toBeInViewport();
          await page.screenshot({ path: `${shots}/content-publication-limited-${locale}-375.png`, fullPage: false });
        }
        await expectNoOverflow(page);
      }
    }

    await context.addCookies([
      { name: "geo-locale", value: "en", url: origin },
      { name: "geo-content-publication-unavailable", value: "1", url: origin },
    ]);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto(href);
    await page.evaluate(() => window.scrollTo(0, 0));
    const failed = page.getByRole("main");
    await expect(failed.getByRole("heading", { name: copy.en.title, exact: true })).toBeVisible();
    await expect(failed.getByRole("alert")).toContainText(copy.en.unavailable);
    await expect(failed.getByText(longUrl)).toHaveCount(0);
    await expect(failed.getByText(versionTitle)).toHaveCount(0);
    await expect(failed.getByText(publicationId)).toHaveCount(0);
    await expect(failed.getByText(claimedAt)).toHaveCount(0);
    const reload = failed.getByRole("link", { name: copy.en.reload, exact: true });
    await expect(reload).toBeInViewport();
    await expectNoOverflow(page);
    await page.screenshot({ path: `${shots}/content-publication-failure-en-375.png`, fullPage: false });
    await context.clearCookies({ name: "geo-content-publication-unavailable" });
    await activateFromKeyboard(page, reload);
    await expect(page.getByText("access_limited", { exact: true })).toBeVisible();
    await expect(page.locator("section").filter({ hasText: copy.en.url }).getByText(longUrl, { exact: true })).toBeVisible();

    const stranger = await outsider.newPage();
    await outsider.addCookies([{ name: "geo-locale", value: "en", url: origin }]);
    await stranger.setViewportSize({ width: 375, height: 800 });
    await stranger.goto(href);
    await expect(stranger.getByRole("heading", { name: copy.en.missing, exact: true })).toBeVisible();
    await expect(stranger.getByText(longUrl)).toHaveCount(0);
    await expect(stranger.getByText(versionTitle)).toHaveCount(0);
    await expect(stranger.getByText(publicationId)).toHaveCount(0);
    await expectNoOverflow(stranger);
    await stranger.screenshot({ path: `${shots}/content-publication-hidden-en-375.png`, fullPage: false });
    expect((await stranger.goto(`${href}/citations`))?.status()).toBe(404);

    const readRecord = async (id: string) => {
      const result = await context.request.get(`/api/content/publications/${id}`);
      expect(result.ok(), result.ok() ? "" : await result.text()).toBeTruthy();
      return (await result.json()).publication;
    };
    await context.clearCookies({ name: "geo-publication-restricted" });
    await context.addCookies([{ name: "geo-publication-partial", value: "1", url: origin }]);
    const partial = await contentCommand(verifyInput(publicationId));
    expect(partial.ok(), partial.ok() ? "" : await partial.text()).toBeTruthy();
    const partialResult = await partial.json();
    expect(partialResult.status).toBe("mismatch");
    await context.clearCookies({ name: "geo-publication-partial" });
    const verified = await contentCommand(verifyInput(publicationId));
    expect(verified.ok(), verified.ok() ? "" : await verified.text()).toBeTruthy();
    const verifiedResult = await verified.json();
    expect(verifiedResult.status).toBe("verified_public");
    expect(observedPages).toEqual(["/restricted", "/partial", "/full"]);
    const fixtures = JSON.parse(execFileSync(process.execPath, [
      "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "publication-history",
      JSON.stringify({ ownerId, brandId, publicationId }),
    ], { encoding: "utf8" }));
    const api = `/api/content/publications/${publicationId}`;
    const checked = await context.request.get(api);
    const beforeHistory = await checked.json();
    const restrictedCheck = beforeHistory.checks.find((check: { resultStatus: string }) => check.resultStatus === "access_limited");
    expect(restrictedCheck.comparison).toEqual({ kind: "not_run" });
    const historyGrant = await context.request.post("/api/settings/team/grants", {
      headers: { Origin: origin }, data: { brandId, email: outsiderEmail, role: "read_only" },
    });
    expect(historyGrant.ok(), historyGrant.ok() ? "" : await historyGrant.text()).toBeTruthy();
    const readonlyResponse = await outsider.request.get(api);
    expect(readonlyResponse.status()).toBe(200);
    const readonlyText = await readonlyResponse.text();
    expect(JSON.parse(readonlyText)).toMatchObject({ readOnly: true });
    for (const privateValue of [fixtures.screenshot, "private-history.png", privateExcerpt, "evidenceJson", "screenshotRef"]) {
      expect(readonlyText).not.toContain(privateValue);
    }
    expect((await outsider.request.get(`${api}?evidence=${fixtures.screenshot}`)).status()).toBe(403);

    for (const locale of ["zh-CN", "en"] as const) {
      const labels = copy[locale];
      await outsider.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await stranger.setViewportSize({ width, height: 800 });
        const pageResponse = await stranger.goto(href);
        expect(pageResponse?.status()).toBe(200);
        const html = await pageResponse?.text();
        for (const privateValue of [fixtures.screenshot, privateExcerpt, "private-history.png"]) {
          expect(html).not.toContain(privateValue);
        }
        await expect(stranger.locator("html")).toHaveAttribute("lang", locale);
        const main = stranger.getByRole("main");
        const check = (id: string) => main.locator(`#publication-check-${id}`);
        const partialRow = check(partialResult.checkId);
        const matchedRow = check(verifiedResult.checkId);
        await expect(partialRow.locator("summary")).toHaveText(labels.partialCounts);
        await expect(matchedRow.locator("summary")).toHaveText(labels.successCounts);
        await expect(partialRow.getByText(claimB, { exact: true })).toBeHidden();
        await activateFromKeyboard(stranger, partialRow.locator("summary"));
        const omitted = partialRow.locator("details li").filter({ hasText: claimB });
        await expect(omitted.getByText(labels.unmatched, { exact: true })).toBeVisible();
        await expect(partialRow.getByText(labels.mismatchReason, { exact: true })).toBeVisible();
        await expect(matchedRow.getByText(claimB, { exact: true })).toBeHidden();
        await expectNoOverflow(stranger);
        if (width === 375) {
          await partialRow.screenshot({ path: `${replacementShots}/history-partial-${locale}-375.png` });
          await matchedRow.locator("summary").click();
          await expect(matchedRow.getByText(claimB, { exact: true })).toBeVisible();
          for (const [id, messages] of [
            [restrictedCheck.id, [labels.restrictedReason, labels.notRun]],
            [fixtures.legacy, [labels.legacy]],
            [fixtures.empty, [labels.noClaims]],
          ] as const) {
            const row = check(id);
            await row.locator("summary").click();
            for (const message of messages) await expect(row.getByText(message, { exact: true })).toBeVisible();
            await expect(row.locator("details li")).toHaveCount(0);
          }
          await stranger.reload();
          await expect(partialRow.getByText(claimB, { exact: true })).toBeHidden();
        }
      }
    }
    const afterHistory = await context.request.get(api);
    expect(await afterHistory.json()).toEqual(beforeHistory);
    expect(observedPages).toEqual(["/restricted", "/partial", "/full"]);
    const original = await readRecord(publicationId);
    expect(original).toMatchObject({ status: "verified_public", evidenceGrade: "public", supersededBy: null });
    expect(original.effectiveAt).toEqual(expect.any(String));
    const versionHref = `/dashboard/content/versions/${versionId}`;
    for (const locale of ["zh-CN", "en"] as const) {
      await context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(versionHref);
        const predecessor = page.getByRole("combobox", { name: copy[locale].predecessorField });
        await expect(predecessor).toBeVisible();
        await expect(predecessor).toHaveValue("");
        const previousOption = page.getByRole("main").locator(`#publication-predecessors option[value="${publicationId}"]`);
        await expect(previousOption).toHaveCount(1);
        await expect(previousOption).toHaveAttribute("label", `合成账号 · ${longUrl} · ${original.effectiveAt}`);
        const form = page.getByRole("main").locator("#publication-backfill");
        const url = form.getByRole("textbox", { name: copy[locale].url, exact: true });
        const account = form.getByRole("textbox", { name: copy[locale].targetAccount, exact: true });
        await url.fill(updatedUrl);
        await account.fill("合成账号");
        await expect(previousOption).toHaveCount(1);
        await url.fill(updatedUrl.replace("sku=1", "sku=2"));
        await expect(previousOption).toHaveCount(0);
        await expect(form.getByText(copy[locale].predecessorEmpty)).toBeVisible();
        await url.fill(updatedUrl);
        await account.fill("different-account");
        await expect(previousOption).toHaveCount(0);
        await account.fill("合成账号");
        await expect(previousOption).toHaveCount(1);
        await expectNoOverflow(page);
      }
    }
    await page.setViewportSize({ width: 375, height: 800 });
    const backfill = page.getByRole("main").locator("#publication-backfill");
    await expect(backfill.locator('[name="fixtureBody"], [name="accessClass"]')).toHaveCount(0);
    await backfill.getByRole("textbox", { name: copy.en.url, exact: true }).fill(updatedUrl);
    await backfill.getByRole("textbox", { name: copy.en.targetAccount, exact: true }).fill("合成账号");
    await backfill.getByLabel(copy.en.claimedInputLabel).fill("2026-12-15T15:30");
    await backfill.getByLabel("Channel declaration").fill("合成渠道，仅隔离验收");
    const predecessor = backfill.getByRole("combobox", { name: copy.en.predecessorField });
    await predecessor.focus();
    await page.keyboard.insertText(publicationId);
    await expect(predecessor).toHaveValue(publicationId);
    await activateFromKeyboard(page, backfill.getByRole("button", { name: copy.en.submitBackfill, exact: true }));
    await expect(page).toHaveURL(/\/dashboard\/content\/publications\/[0-9a-f-]{36}$/);
    const updateId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    expect(updateId).not.toBe(publicationId);
    const updateHref = `/dashboard/content/publications/${updateId}`;
    await expect(page.getByRole("link", { name: copy.en.predecessorPending })).toHaveAttribute("href", href);
    expect(await readRecord(updateId)).toMatchObject({
      predecessorId: publicationId,
      status: "submitted",
      effectiveAt: null,
      claimedPublishedAt: "2026-12-15T07:30:00.000Z",
    });
    await expect(page.locator('time[datetime="2026-12-15T07:30:00.000Z"]')).toContainText(copy.en.backfillLocalDisplay);
    expect(await readRecord(publicationId)).toMatchObject({ supersededBy: null, effectiveAt: original.effectiveAt });

    await context.addCookies([{ name: "geo-publication-restricted", value: "1", url: origin }]);
    const restricted = await contentCommand(verifyInput(updateId));
    expect(restricted.ok(), restricted.ok() ? "" : await restricted.text()).toBeTruthy();
    expect(await readRecord(updateId)).toMatchObject({ status: "access_limited", effectiveAt: null });
    expect(await readRecord(publicationId)).toMatchObject({ supersededBy: null, effectiveAt: original.effectiveAt });
    const badManualTime = await contentCommand({
      action: "submit-manual-evidence", brandId, publicationId: updateId, operationId: randomUUID(),
      screenshotRef: "isolated-evidence", pageMarker: updatedUrl, observedAt: "not-a-date", bodyExcerpt: `${claimA}\n${claimB}`,
    });
    expect(badManualTime.status()).toBe(400);

    // Exercise the browser manual verification form: conflicting excerpt must stay blocked as mismatch.
    await page.goto(updateHref);
    const manualForm = page.locator("#manual-evidence-form");
    await manualForm.locator("#manual-evidence-screenshot").setInputFiles({
      name: "manual-proof.png", mimeType: "image/png", buffer: pngBytes,
    });
    await manualForm.locator("#manual-evidence-page-marker").fill(updatedUrl);
    await manualForm.locator("#manual-evidence-observed-at").fill("2026-12-15T00:30");
    await manualForm.locator("#manual-evidence-body-excerpt").fill(claimA);
    await manualForm.locator("#manual-evidence-claim-0").check();
    await manualForm.locator("#manual-evidence-claim-1").check();
    await activateFromKeyboard(page, manualForm.getByRole("button", { name: copy.en.manual, exact: true }));
    await expect(page).toHaveURL(/evidenceError=MANUAL_CLAIM_MISMATCH&evidenceField=bodyExcerpt/);
    await expect(page.getByRole("main").getByText(copy.en.mismatchError, { exact: true })).toBeVisible();
    await expect(page.locator("#manual-evidence-body-excerpt")).toHaveAttribute("aria-invalid", "true");
    expect(await readRecord(updateId)).toMatchObject({ status: "mismatch", effectiveAt: null });
    const mismatchApi = await (await context.request.get(`/api/content/publications/${updateId}`)).json();
    expect(mismatchApi.checks.some((check: { observedAt?: string | null }) => check.observedAt === "2026-12-14T16:30:00.000Z")).toBe(true);

    // Resubmit complete evidence with local Asia/Shanghai time and claim checklist notes.
    const retryForm = page.locator("#manual-evidence-form");
    await retryForm.locator("#manual-evidence-screenshot").setInputFiles({
      name: "manual-proof-complete.png", mimeType: "image/png", buffer: pngBytes,
    });
    await retryForm.locator("#manual-evidence-page-marker").fill(updatedUrl);
    await retryForm.locator("#manual-evidence-observed-at").fill("2026-12-15T15:30");
    await retryForm.locator("#manual-evidence-body-excerpt").fill(`${claimA}\n${claimB}`);
    await retryForm.locator("#manual-evidence-claim-0").check();
    await retryForm.locator("#manual-evidence-claim-note-0").fill("Checked price row");
    await retryForm.locator("#manual-evidence-claim-1").check();
    await retryForm.locator("#manual-evidence-claim-note-1").fill("Checked warranty row");
    await activateFromKeyboard(page, retryForm.getByRole("button", { name: copy.en.manual, exact: true }));
    await expect(page).toHaveURL(new RegExp(`${updateHref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
    const replacement = await readRecord(updateId);
    expect(replacement).toMatchObject({ predecessorId: publicationId, status: "verified_manual", evidenceGrade: "manual", pageUrl: updatedUrl });
    expect(replacement.effectiveAt).toEqual(expect.any(String));
    expect(replacement.effectiveAt).not.toBe("2026-12-15T07:30:00.000Z");
    expect(replacement.approvalId).toBe(original.approvalId);
    const verifiedApi = await (await context.request.get(`/api/content/publications/${updateId}`)).json();
    expect(verifiedApi.checks.some((check: { resultStatus: string; observedAt?: string | null }) => (
      check.resultStatus === "verified_manual" && check.observedAt === "2026-12-15T07:30:00.000Z"
    ))).toBe(true);
    expect(await readRecord(publicationId)).toMatchObject({ supersededBy: updateId, effectiveAt: original.effectiveAt, evidenceGrade: "public", pageUrl: longUrl });
    for (const locale of ["zh-CN", "en"] as const) {
      await context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(updateHref);
        await expect(page.getByText("verified_manual", { exact: true })).toBeVisible();
        await expect(page.locator(`time[datetime="${replacement.effectiveAt}"]`).first()).toBeVisible();
        await expect(page.locator('time[datetime="2026-12-15T07:30:00.000Z"]').first()).toContainText(
          locale === "zh-CN" ? copy["zh-CN"].backfillLocalDisplay : copy.en.backfillLocalDisplay,
        );
        await expect(page.getByText(replacement.approvalId, { exact: true })).toBeVisible();
        const previous = page.getByRole("link", { name: copy[locale].predecessor, exact: true });
        await expect(previous).toHaveAttribute("href", href);
        await expectNoOverflow(page);
        if (width === 375) {
          await expect(previous).toBeInViewport();
          await page.screenshot({ path: `${replacementShots}/successor-${locale}-375.png` });
          await activateFromKeyboard(page, previous);
          await expect(page).toHaveURL(href);
          const next = page.getByRole("link", { name: copy[locale].successor, exact: true });
          await expect(next).toHaveAttribute("href", updateHref);
          await expect(next).toBeInViewport();
          await expect(page.locator(`time[datetime="${original.effectiveAt}"]`).first()).toBeVisible();
          await page.screenshot({ path: `${replacementShots}/predecessor-${locale}-375.png` });
        }
      }
    }
    console.log("#279 browser/API fixture", JSON.stringify({
      previous: publicationId.slice(0, 8), successor: updateId.slice(0, 8), approval: original.approvalId.slice(0, 8),
      before: { supersededBy: null, successorStatus: "submitted", successorEffectiveAt: null },
      after: { previousEffectiveAt: original.effectiveAt, successorEffectiveAt: replacement.effectiveAt, grades: ["public", "manual"] },
    }));

    const memberEmail = `content-publication-member-${randomUUID()}@example.invalid`;
    accounts.push({ userId: await register(member, memberEmail), email: memberEmail });
    const memberGrant = await context.request.post("/api/settings/team/grants", {
      headers: { Origin: origin }, data: { brandId, email: memberEmail, role: "member" },
    });
    expect(memberGrant.ok(), memberGrant.ok() ? "" : await memberGrant.text()).toBeTruthy();
    const question = `隔离测试采购问题 ${"W".repeat(170)}`;
    const answer = "Synthetic consumer answer used in the isolated publication fixture.";
    const sampled = await context.request.post("/api/monitoring/answers", {
      headers: { Origin: origin },
      data: {
        action: "submit-manual", brandId, operationId: randomUUID(), questionText: question, answerText: answer,
        region: "CN", language: "zh-CN", requestedNetworkMode: "off", entityVersion: 1,
        citationSetState: "partial", citations: [{ rawUrl: longUrl, citationOrigin: "consumer_visible" }],
        locatorRef: "fixture:content-publication", collectorId: ownerId, brandName: "合成发布品牌",
      },
    });
    expect(sampled.ok(), sampled.ok() ? "" : await sampled.text()).toBeTruthy();
    const observationId = (await sampled.json()).observation.id as string;
    const citationsPage = await member.newPage();
    for (const [locale, messages] of [["zh-CN", zhCN], ["en", en]] as const) {
      await member.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      const t = messages.publicationCitations;
      for (const width of [375, 768, 1440]) {
        await citationsPage.setViewportSize({ width, height: 800 });
        await citationsPage.goto(updateHref);
        await activateFromKeyboard(citationsPage, citationsPage.getByRole("link", { name: t.title, exact: true }));
        await expect(citationsPage.locator("html")).toHaveAttribute("lang", locale);
        await expect(citationsPage.getByRole("heading", { name: t.title, exact: true })).toBeVisible();
        const main = citationsPage.getByRole("main");
        await expect(main.getByText(t.manual, { exact: true })).toBeVisible();
        await expect(main.getByText(t.partial, { exact: true })).toBeVisible();
        await expect(main.getByRole("heading", { name: question })).toBeVisible();
        await expect(main.getByText(answer)).toHaveCount(0);
        await expectNoOverflow(citationsPage);
        if (width !== 375) continue;
        const evidenceLink = main.getByRole("link", { name: messages.evidence.openEvidence, exact: true });
        const detailUrl = new URL((await evidenceLink.getAttribute("href")) ?? "", origin);
        const asOf = detailUrl.searchParams.get("asOf");
        expect(asOf).toBeTruthy();
        await activateFromKeyboard(citationsPage, evidenceLink);
        await expect(main.getByText(answer, { exact: true })).toBeVisible();
        await activateFromKeyboard(citationsPage, main.getByRole("link", { name: t.backToMatches, exact: true }));
        await expect(citationsPage).toHaveURL(`${updateHref}/citations?group=consumer_ui%3Aunknown&asOf=${encodeURIComponent(asOf ?? "")}#answer-${observationId}`);
        await expect(main.getByRole("heading", { name: question })).toBeVisible();
        await citationsPage.reload();
        await expect(main.getByRole("heading", { name: question })).toBeVisible();
      }
    }
    const readonlyCitations = await outsider.request.get(`${updateHref}/citations`);
    expect(readonlyCitations.status()).toBe(200);
    const readonlyHtml = await readonlyCitations.text();
    expect(readonlyHtml).toContain(en.publicationCitations.summaryOnly);
    for (const privateValue of [updatedUrl, observationId, question, answer]) expect(readonlyHtml).not.toContain(privateValue);
    expect((await outsider.request.get(`/api/monitoring/answers/${observationId}`)).status()).toBe(404);
  } finally {
    await new Promise<void>((resolve) => publicPages.close(() => resolve()));
    await outsider.close();
    await member.close();
    for (const account of accounts) {
      execFileSync(process.execPath, [
        "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
        JSON.stringify(account),
      ], { stdio: "inherit" });
    }
  }
});
