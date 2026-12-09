import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { initialBrandFields } from "../../src/features/brands/contracts";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const baseURL = "http://localhost:3100";
const locales = ["zh-CN", "en"] as const;
const widths = [375, 768, 1440] as const;

const copy = {
  "zh-CN": {
    title: "内容计划与草稿",
    keyword: "关键词",
    briefStatus: "Brief 状态",
    versionStatus: "稿件版本状态",
    channel: "目标渠道",
    apply: "筛选",
    reset: "重置筛选",
    briefsHeading: "Brief 列表",
    versionsHeading: "稿件版本",
    backToList: "返回内容列表",
    briefCountTwo: "当前结果 2 份 Brief",
    briefCountOne: "当前结果 1 份 Brief",
    versionCountTwo: "当前结果 2 篇稿件",
    versionCountOne: "当前结果 1 篇稿件",
    runGenerate: "生成草稿",
    batchDetail: "批次详情",
    runPreflight: "运行批量预检",
    preflightResult: "批量预检结果",
    notFound: "未找到资源或无权访问。",
    missing: "找不到这个页面",
  },
  en: {
    title: "Content plans and drafts",
    keyword: "Keyword",
    briefStatus: "Brief status",
    versionStatus: "Version status",
    channel: "Target channel",
    apply: "Apply filters",
    reset: "Reset filters",
    briefsHeading: "Briefs",
    versionsHeading: "Content versions",
    backToList: "Back to content",
    briefCountTwo: "2 matching briefs",
    briefCountOne: "1 matching brief",
    versionCountTwo: "2 matching versions",
    versionCountOne: "1 matching version",
    runGenerate: "Generate drafts",
    batchDetail: "Batch detail",
    runPreflight: "Run batch preflight",
    preflightResult: "Batch preflight result",
    notFound: "Resource not found or not accessible.",
  },
} as const;

async function postJson(context: BrowserContext, path: string, data: unknown) {
  const response = await context.request.post(path, {
    headers: { Origin: baseURL },
    data,
  });
  expect(response.ok(), response.ok() ? "" : await response.text()).toBeTruthy();
  return response.json();
}

test("content workspace filtering, safe returnTo preservation, batch visibility scope, and authorization", async ({
  context,
  browser,
}) => {
  test.setTimeout(180_000);

  const ownerEmail = `content-flt-owner-${randomUUID()}@example.invalid`;
  const memberEmail = `content-flt-member-${randomUUID()}@example.invalid`;
  const roEmail = `content-flt-ro-${randomUUID()}@example.invalid`;
  const outsiderEmail = `content-flt-out-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");

  const expectNoOverflow = async (targetPage: Page) => {
    expect(await targetPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(targetPage.getByRole("main")).toHaveCount(1);
  };

  const ownerRes = await registerTestAccount(context, { name: "Content Filter Owner", email: ownerEmail, password });
  expect(ownerRes.status()).toBe(200);
  const { user: owner } = await ownerRes.json();

  const accounts: Array<{ userId: string; email: string }> = [
    { userId: owner.id as string, email: ownerEmail },
  ];

  const memberCtx = await browser.newContext({ baseURL });
  const roCtx = await browser.newContext({ baseURL });
  const outsiderCtx = await browser.newContext({ baseURL });

  try {
    const [memberRes, roRes, outsiderRes] = await Promise.all([
      registerTestAccount(memberCtx, { name: "Content Filter Member", email: memberEmail, password }),
      registerTestAccount(roCtx, { name: "Content Filter ReadOnly", email: roEmail, password }),
      registerTestAccount(outsiderCtx, { name: "Content Filter Outsider", email: outsiderEmail, password }),
    ]);
    expect(memberRes.status()).toBe(200);
    expect(roRes.status()).toBe(200);
    expect(outsiderRes.status()).toBe(200);
    const [{ user: member }, { user: readOnly }, { user: outsider }] = await Promise.all([
      memberRes.json(),
      roRes.json(),
      outsiderRes.json(),
    ]);
    accounts.push(
      { userId: member.id as string, email: memberEmail },
      { userId: readOnly.id as string, email: roEmail },
      { userId: outsider.id as string, email: outsiderEmail },
    );

    const savedBrand = await postJson(context, "/api/brands", {
      action: "submit",
      actorId: owner.id,
      operationId: randomUUID(),
      target: null,
      expectedDraft: null,
      acceptedPolicyVersion: publishedRetentionVersion(),
      fields: {
        ...initialBrandFields,
        name: "内容筛选E2E品牌",
        description: "用于内容筛选与返回保留条件验收",
      },
    });
    const brandId = savedBrand.id as string;

    for (const grant of [
      { userId: member.id, role: "member" },
      { userId: readOnly.id, role: "read_only" },
    ]) {
      await postJson(context, "/api/settings/team/grants", {
        brandId,
        userId: grant.userId,
        role: grant.role,
        expiresAt: null,
      });
    }

    const factId = randomUUID();
    const factFields = {
      category: "specification",
      title: "公开核验口径说明",
      claim: "仅经核验公开或人工证据的页面计入发布生效。",
      sourceType: "url",
      sourceReference: "https://content-flt.example.com/spec",
      sourceLocator: "第1节",
      sourceExcerpt: "口径说明",
      sourceDate: "2026-12-01",
      permission: "public",
      validity: "dated",
      validThrough: "2027-12-31",
      pasteId: null,
      pasteSpan: null,
    };
    for (const cmd of [
      { action: "create", id: factId, previousId: null, fields: factFields },
      { action: "submit", id: factId, revision: 1 },
      { action: "approve", id: factId, revision: 2, confirmed: true, conflictId: null, revokeConflict: false },
    ]) {
      await postJson(context, `/api/brands/${brandId}/facts`, cmd);
    }

    const briefAlphaTitle = "Alpha 官网采购指南";
    const briefBetaTitle = "Beta 微信渠道解答";
    const briefAlpha = await postJson(context, "/api/content", {
      action: "save-brief-draft",
      brandId,
      operationId: randomUUID(),
      questionCluster: "官网指南集群",
      fields: {
        audience: "B2B 采购",
        targetGap: "缺少官网指南",
        applicableBoundary: "中国大陆",
        primaryPage: "https://content-flt.example.com/alpha",
        conversionAction: "预约演示",
        templateKind: "fact_faq",
        titleCandidates: [briefAlphaTitle],
        factVersionIds: [factId],
        competitorSource: null,
      },
    });
    const briefBeta = await postJson(context, "/api/content", {
      action: "save-brief-draft",
      brandId,
      operationId: randomUUID(),
      questionCluster: "微信渠道集群",
      fields: {
        audience: "B2B 运营",
        targetGap: "缺少微信渠道说明",
        applicableBoundary: "中国大陆",
        primaryPage: "https://content-flt.example.com/beta",
        conversionAction: "关注公众号",
        templateKind: "fact_faq",
        titleCandidates: [briefBetaTitle],
        factVersionIds: [factId],
        competitorSource: null,
      },
    });
    for (const briefId of [briefAlpha.briefId, briefBeta.briefId]) {
      await postJson(context, "/api/content", {
        action: "confirm-brief",
        brandId,
        briefId,
        operationId: randomUUID(),
      });
    }

    const generated = await postJson(context, "/api/content", {
      action: "generate-batch",
      brandId,
      operationId: randomUUID(),
      briefIds: [briefAlpha.briefId, briefBeta.briefId],
    });
    const versionAlphaId = generated.units.find((u: { briefId: string }) => u.briefId === briefAlpha.briefId).contentVersionId as string;
    const versionBetaId = generated.units.find((u: { briefId: string }) => u.briefId === briefBeta.briefId).contentVersionId as string;

    // versionAlpha: approved + published (manual) on primary_page
    await postJson(context, "/api/content", {
      action: "update-variant",
      brandId,
      versionId: versionAlphaId,
      operationId: randomUUID(),
      labelingProfileVersion: "v1",
      labelingProfileStatus: "verified",
    });
    await postJson(context, "/api/content", {
      action: "submit-review",
      brandId,
      versionId: versionAlphaId,
      operationId: randomUUID(),
    });
    await postJson(context, "/api/content", {
      action: "approve-content",
      brandId,
      versionId: versionAlphaId,
      operationId: randomUUID(),
    });
    const pubAlpha = await postJson(context, "/api/content", {
      action: "submit-publication",
      brandId,
      versionId: versionAlphaId,
      operationId: randomUUID(),
      targetAccount: "官网",
      pageUrl: "https://content-flt.example.com/alpha",
      publisherId: owner.id,
      claimedPublishedAt: "2026-12-09T09:00:00.000Z",
      channelDeclaration: "primary_page",
    });
    await postJson(context, "/api/content", {
      action: "submit-manual-evidence",
      brandId,
      publicationId: pubAlpha.publicationId,
      operationId: randomUUID(),
      screenshotRef: "manual://alpha-shot",
      pageMarker: briefAlphaTitle,
      observedAt: "2026-12-09T09:05:00.000Z",
      bodyExcerpt: "仅经核验公开或人工证据的页面计入发布生效。",
    });

    // versionBeta: in_review on wechat_official
    await postJson(context, "/api/content", {
      action: "update-variant",
      brandId,
      versionId: versionBetaId,
      operationId: randomUUID(),
      targetChannel: "wechat_official",
    });
    await postJson(context, "/api/content", {
      action: "submit-review",
      brandId,
      versionId: versionBetaId,
      operationId: randomUUID(),
    });

    // Member checks zh-CN & en across 375/768/1440 with zero overflow
    const memberPage = await memberCtx.newPage();
    const memberMain = memberPage.getByRole("main");

    for (const locale of locales) {
      await memberCtx.addCookies([{ name: "geo-locale", value: locale, url: baseURL }]);
      for (const width of widths) {
        await memberPage.setViewportSize({ width, height: 900 });
        await memberPage.goto(`/dashboard/content?brandId=${brandId}`);
        await expect(memberMain.getByText(copy[locale].briefCountTwo, { exact: true })).toBeVisible();
        await expect(memberMain.getByText(copy[locale].versionCountTwo, { exact: true })).toBeVisible();
        await expectNoOverflow(memberPage);
      }
    }

    // Multi-dimensional filtering + returnTo preservation
    await memberCtx.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
    await memberPage.setViewportSize({ width: 1440, height: 900 });
    await memberPage.goto(`/dashboard/content?brandId=${brandId}`);

    await memberMain.getByLabel(copy["zh-CN"].briefStatus, { exact: true }).selectOption("confirmed");
    await memberPage.waitForURL(/briefStatus=confirmed/);
    await memberMain.getByLabel(copy["zh-CN"].versionStatus, { exact: true }).selectOption("published");
    await memberPage.waitForURL(/versionStatus=published/);
    await memberMain.getByLabel(copy["zh-CN"].channel, { exact: true }).selectOption("primary_page");
    await memberPage.waitForURL(/channel=primary_page/);
    await memberMain.getByLabel(copy["zh-CN"].keyword, { exact: true }).fill("Alpha");
    await memberMain.getByRole("button", { name: copy["zh-CN"].apply, exact: true }).click();
    await memberPage.waitForURL(/q=Alpha/);

    await expect(memberMain.getByText(copy["zh-CN"].briefCountOne, { exact: true })).toBeVisible();
    await expect(memberMain.getByText(copy["zh-CN"].versionCountOne, { exact: true })).toBeVisible();

    // Open Brief detail and return preserving all filters & brandId
    const briefsSection = memberMain.locator("section", {
      has: memberPage.getByRole("heading", { name: copy["zh-CN"].briefsHeading, exact: true }),
    });
    await briefsSection.getByRole("link", { name: briefAlphaTitle, exact: true }).click();
    await memberPage.waitForURL(new RegExp(`/dashboard/content/briefs/${briefAlpha.briefId}\\?returnTo=`));
    await memberMain.getByRole("link", { name: copy["zh-CN"].backToList, exact: true }).click();
    await memberPage.waitForURL(/\/dashboard\/content\?/);

    let currentUrl = new URL(memberPage.url());
    expect(currentUrl.searchParams.get("brandId")).toBe(brandId);
    expect(currentUrl.searchParams.get("q")).toBe("Alpha");
    expect(currentUrl.searchParams.get("briefStatus")).toBe("confirmed");
    expect(currentUrl.searchParams.get("versionStatus")).toBe("published");
    expect(currentUrl.searchParams.get("channel")).toBe("primary_page");

    // Open Version detail and return preserving all filters & brandId
    const versionsSection = memberMain.locator("section", {
      has: memberPage.getByRole("heading", { name: copy["zh-CN"].versionsHeading, exact: true }),
    });
    await versionsSection.getByRole("link", { name: briefAlphaTitle, exact: true }).click();
    await memberPage.waitForURL(new RegExp(`/dashboard/content/versions/${versionAlphaId}\\?returnTo=`));
    await memberMain.getByRole("link", { name: copy["zh-CN"].backToList, exact: true }).click();
    await memberPage.waitForURL(/\/dashboard\/content\?/);

    currentUrl = new URL(memberPage.url());
    expect(currentUrl.searchParams.get("brandId")).toBe(brandId);
    expect(currentUrl.searchParams.get("q")).toBe("Alpha");
    expect(currentUrl.searchParams.get("briefStatus")).toBe("confirmed");
    expect(currentUrl.searchParams.get("versionStatus")).toBe("published");
    expect(currentUrl.searchParams.get("channel")).toBe("primary_page");

    // Batch export preflight only operates on visible checked version (Alpha, not hidden Beta)
    await versionsSection.getByRole("checkbox").first().check();
    await versionsSection.getByRole("button", { name: copy["zh-CN"].runPreflight, exact: true }).click();
    await memberPage.waitForURL(/op=/);
    const preflightSection = memberMain.locator("section", {
      has: memberPage.getByRole("heading", { name: copy["zh-CN"].preflightResult, exact: true }),
    });
    await expect(preflightSection.getByText(briefAlphaTitle, { exact: true })).toBeVisible();
    await expect(preflightSection.getByText(briefBetaTitle, { exact: true })).toHaveCount(0);

    // Batch generate only renders visible confirmed brief (Alpha) and does not include Beta
    const generateSection = memberMain.locator("section", {
      has: memberPage.getByRole("button", { name: copy["zh-CN"].runGenerate, exact: true }),
    });
    await expect(generateSection.getByRole("checkbox")).toHaveCount(1);
    await generateSection.getByRole("button", { name: copy["zh-CN"].runGenerate, exact: true }).click();
    await memberPage.waitForURL(/\/dashboard\/content\/batches\//);
    await expect(memberMain.getByRole("heading", { name: copy["zh-CN"].batchDetail, exact: true })).toBeVisible();
    await expect(memberMain.getByText(briefAlphaTitle, { exact: true })).toBeVisible();
    await expect(memberMain.getByText(briefBetaTitle, { exact: true })).toHaveCount(0);

    // Reset filters restores full counts while keeping brandId
    await memberPage.goto(currentUrl.toString());
    await memberMain.getByRole("link", { name: copy["zh-CN"].reset, exact: true }).click();
    await memberPage.waitForURL(new RegExp(`/dashboard/content\\?brandId=${brandId}$`));
    await expect(memberMain.getByText(copy["zh-CN"].briefCountTwo, { exact: true })).toBeVisible();

    // read_only can filter/view, sees zero write controls, and write API returns 403
    const roPage = await roCtx.newPage();
    await roCtx.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
    await roPage.goto(`/dashboard/content?brandId=${brandId}&q=Beta&channel=wechat_official`);
    const roMain = roPage.getByRole("main");
    await expect(roMain.getByText(copy["zh-CN"].briefCountOne, { exact: true })).toBeVisible();
    await expect(roMain.getByText(copy["zh-CN"].versionCountOne, { exact: true })).toBeVisible();
    await expect(roMain.locator('input[type="checkbox"]')).toHaveCount(0);
    await expect(roMain.getByRole("button", { name: copy["zh-CN"].runPreflight, exact: true })).toHaveCount(0);
    await expect(roMain.getByRole("button", { name: copy["zh-CN"].runGenerate, exact: true })).toHaveCount(0);

    const roWriteRes = await roCtx.request.post("/api/content", {
      headers: { Origin: baseURL },
      data: {
        action: "draft-from-facts",
        brandId,
        briefId: briefAlpha.briefId,
        operationId: randomUUID(),
      },
    });
    expect(roWriteRes.status()).toBe(403);
    const roApproveRes = await roCtx.request.post("/api/content", {
      headers: { Origin: baseURL },
      data: {
        action: "approve-content",
        brandId,
        versionId: versionBetaId,
        operationId: randomUUID(),
      },
    });
    expect(roApproveRes.status()).toBe(403);

    // outsider gets NOT_FOUND on page and 404 on API & detail pages
    const outPage = await outsiderCtx.newPage();
    await outsiderCtx.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
    await outPage.goto(`/dashboard/content?brandId=${brandId}`);
    await expect(outPage.getByRole("main").getByText(copy["zh-CN"].notFound, { exact: true })).toBeVisible();
    expect((await outsiderCtx.request.get(`/api/content?brandId=${brandId}`)).status()).toBe(404);
    expect((await outsiderCtx.request.get(`/api/content/briefs/${briefAlpha.briefId}`)).status()).toBe(404);
    expect((await outsiderCtx.request.get(`/api/content/versions/${versionAlphaId}`)).status()).toBe(404);
    await outPage.goto(`/dashboard/content/briefs/${briefAlpha.briefId}`);
    await expect(outPage.getByRole("heading", { name: copy["zh-CN"].missing, exact: true })).toBeVisible();
    await expect(outPage.getByText(briefAlphaTitle)).toHaveCount(0);
    await outPage.goto(`/dashboard/content/versions/${versionAlphaId}`);
    await expect(outPage.getByRole("heading", { name: copy["zh-CN"].missing, exact: true })).toBeVisible();
    await expect(outPage.getByText(briefAlphaTitle)).toHaveCount(0);
  } finally {
    await Promise.all([memberCtx.close(), roCtx.close(), outsiderCtx.close()]);
    for (const account of accounts) {
      execFileSync(process.execPath, [
        "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
        JSON.stringify(account),
      ], { stdio: "inherit" });
    }
  }
});
