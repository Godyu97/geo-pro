import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const origin = "http://localhost:3100";
const headers = { Origin: origin };
const locales = ["zh-CN", "en"] as const;
const widths = [375, 768, 1440] as const;

function cleanupAccount(userId: string, email: string) {
  execFileSync(process.execPath, [
    "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
    JSON.stringify({ userId, email, channelIds: [] }),
  ], { stdio: "inherit" });
}

async function provision(browser: Browser, prefix: string, name: string) {
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1280, height: 900 } });
  await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: origin }]);
  const email = `${prefix}-${randomUUID()}@example.invalid`;
  const response = await registerTestAccount(context, {
    name,
    email,
    password: randomBytes(24).toString("base64url"),
  });
  expect(response.status()).toBe(200);
  const body = await response.json() as { user: { id: string } };
  return { context, userId: String(body.user.id), email, name };
}

async function createBrand(context: BrowserContext, userId: string, name: string) {
  const response = await context.request.post("/api/brands", {
    headers,
    data: {
      action: "submit",
      actorId: userId,
      operationId: randomUUID(),
      target: null,
      expectedDraft: null,
      acceptedPolicyVersion: publishedRetentionVersion(),
      fields: {
        name,
        description: "探索观察与演示空间组内授权端到端验收品牌",
        website: "https://obs-auth-e2e.example.com",
        aliases: [],
        region: "CN",
        language: "zh-CN",
        competitors: [],
        questions: [],
      },
    },
  });
  expect(response.status()).toBe(200);
  const body = await response.json() as { id: string };
  return String(body.id);
}

test("group member saves explorations and demo observations from overview, read_only gets 403, outsider gets 404", async ({ browser }) => {
  test.setTimeout(180_000);
  const token = randomUUID().slice(0, 8);
  const brandName = `观察协同品牌-${token}`;
  const memberOwnBrandName = `成员自有品牌-${token}`;
  const expQuestion = `探索问题-${token}`;
  const expAnswer = `探索回答-${token}`;
  const demoQuestion = `演示问题-${token}`;
  const demoAnswer = `演示回答-${token}`;
  const accounts: Array<Awaited<ReturnType<typeof provision>>> = [];

  try {
    const owner = await provision(browser, `obs-owner-${token}`, `Owner ${token}`);
    const member = await provision(browser, `obs-member-${token}`, `Member ${token}`);
    const readOnly = await provision(browser, `obs-ro-${token}`, `ReadOnly ${token}`);
    const outsider = await provision(browser, `obs-out-${token}`, `Outsider ${token}`);
    accounts.push(owner, member, readOnly, outsider);

    const brandId = await createBrand(owner.context, owner.userId, brandName);
    await createBrand(member.context, member.userId, memberOwnBrandName);

    expect((await owner.context.request.post("/api/settings/team/grants", {
      headers,
      data: { userId: member.userId, brandId, role: "member", expiresAt: null },
    })).status()).toBe(200);
    expect((await owner.context.request.post("/api/settings/team/grants", {
      headers,
      data: { userId: readOnly.userId, brandId, role: "read_only", expiresAt: null },
    })).status()).toBe(200);

    // Member opens monitoring overview for the granted brand and enters explorations.
    const memberPage = await member.context.newPage();
    await memberPage.goto(`/dashboard/monitoring/overview?brandId=${brandId}`);
    await memberPage.getByRole("link", { name: "查看诊断实验", exact: true }).click();
    await expect(memberPage).toHaveURL(`${origin}/dashboard/monitoring/explorations?brandId=${brandId}`);

    const memberMain = memberPage.getByRole("main");
    await expect(memberMain.getByRole("combobox", { name: "品牌" })).toHaveValue(brandId);
    await memberMain.getByLabel("问题").fill(expQuestion);
    await memberMain.getByLabel("回答").fill(expAnswer);
    await memberMain.getByRole("button", { name: "保存探索观察", exact: true }).click();
    await expect(memberMain.getByText(expQuestion, { exact: true })).toBeVisible();
    await memberPage.reload();
    await expect(memberMain.getByText(expQuestion, { exact: true })).toBeVisible();
    await expect(memberMain.locator("#exploration-observations").getByText(brandName, { exact: true })).toBeVisible();

    // Member returns to overview and enters demo space for the granted brand.
    await memberMain.getByRole("link", { name: "返回监测", exact: true }).click();
    await expect(memberPage).toHaveURL(`${origin}/dashboard/monitoring/overview?brandId=${brandId}`);
    await memberPage.getByRole("link", { name: "打开演示空间", exact: true }).click();
    await expect(memberPage).toHaveURL(`${origin}/dashboard/monitoring/demo?brandId=${brandId}`);

    await expect(memberMain.getByText(brandName, { exact: true }).first()).toBeVisible();
    await memberMain.getByLabel("问题").fill(demoQuestion);
    await memberMain.getByLabel("回答").fill(demoAnswer);
    await memberMain.getByRole("button", { name: "保存演示观察", exact: true }).click();
    await expect(memberMain.getByText(demoQuestion, { exact: true })).toBeVisible();
    await memberPage.reload();
    await expect(memberMain.getByText(demoQuestion, { exact: true })).toBeVisible();

    // Owner reads back both observations saved by member.
    const ownerPage = await owner.context.newPage();
    await ownerPage.goto(`/dashboard/monitoring/explorations?brandId=${brandId}`);
    await expect(ownerPage.getByRole("main").getByText(expQuestion, { exact: true })).toBeVisible();
    await ownerPage.goto(`/dashboard/monitoring/demo?brandId=${brandId}`);
    await expect(ownerPage.getByRole("main").getByText(demoQuestion, { exact: true })).toBeVisible();

    // Read-only member can view both pages in zh-CN/en across 375/768/1440 without write controls, and write APIs return 403.
    const readOnlyPage = await readOnly.context.newPage();
    for (const locale of locales) {
      await readOnly.context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      for (const width of widths) {
        await readOnlyPage.setViewportSize({ width, height: 850 });
        await readOnlyPage.goto(`/dashboard/monitoring/explorations?brandId=${brandId}`);
        const expMain = readOnlyPage.getByRole("main");
        await expect(expMain.getByText(expQuestion, { exact: true })).toBeVisible();
        await expect(expMain.getByRole("button", { name: /保存探索观察|Save exploration/ })).toHaveCount(0);
        expect(await readOnlyPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

        await readOnlyPage.goto(`/dashboard/monitoring/demo?brandId=${brandId}`);
        const demoMain = readOnlyPage.getByRole("main");
        await expect(demoMain.getByText(demoQuestion, { exact: true })).toBeVisible();
        await expect(demoMain.getByRole("button", { name: /保存演示观察|Save demo observation/ })).toHaveCount(0);
        expect(await readOnlyPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }

    expect((await readOnly.context.request.get(`/api/monitoring/explorations?brandId=${brandId}`, { headers })).status()).toBe(200);
    expect((await readOnly.context.request.get(`/api/monitoring/demo-observations?brandId=${brandId}`, { headers })).status()).toBe(200);
    expect((await readOnly.context.request.get(`/api/monitoring/demo?brandId=${brandId}`, { headers })).status()).toBe(200);

    expect((await readOnly.context.request.post("/api/monitoring/explorations", {
      headers,
      data: {
        operationId: randomUUID(),
        brandId,
        questionText: "readonly write",
        answerText: "readonly answer",
        exclusionReason: "custom_pipeline",
      },
    })).status()).toBe(403);
    for (const demoEndpoint of ["/api/monitoring/demo-observations", "/api/monitoring/demo"]) {
      expect((await readOnly.context.request.post(demoEndpoint, {
        headers,
        data: { operationId: randomUUID(), brandId, questionText: "readonly demo", answerText: "readonly answer" },
      })).status()).toBe(403);
    }

    // Outsider cannot view pages or call GET/POST APIs (404).
    const outsiderPage = await outsider.context.newPage();
    await outsiderPage.goto(`/dashboard/monitoring/explorations?brandId=${brandId}`);
    const outExpMain = outsiderPage.getByRole("main");
    await expect(outExpMain.getByRole("alert")).toBeVisible();
    await expect(outExpMain).not.toContainText(expQuestion);
    await expect(outExpMain).not.toContainText(brandName);

    await outsiderPage.goto(`/dashboard/monitoring/demo?brandId=${brandId}`);
    const outDemoMain = outsiderPage.getByRole("main");
    await expect(outDemoMain.getByRole("alert")).toBeVisible();
    await expect(outDemoMain).not.toContainText(demoQuestion);
    await expect(outDemoMain).not.toContainText(brandName);

    expect((await outsider.context.request.get(`/api/monitoring/explorations?brandId=${brandId}`, { headers })).status()).toBe(404);
    expect((await outsider.context.request.post("/api/monitoring/explorations", {
      headers,
      data: {
        operationId: randomUUID(),
        brandId,
        questionText: "outsider write",
        answerText: "outsider answer",
        exclusionReason: "custom_pipeline",
      },
    })).status()).toBe(404);
    for (const demoEndpoint of ["/api/monitoring/demo-observations", "/api/monitoring/demo"]) {
      expect((await outsider.context.request.get(`${demoEndpoint}?brandId=${brandId}`, { headers })).status()).toBe(404);
      expect((await outsider.context.request.post(demoEndpoint, {
        headers,
        data: { operationId: randomUUID(), brandId, questionText: "outsider demo", answerText: "outsider answer" },
      })).status()).toBe(404);
    }
  } finally {
    for (const account of accounts) {
      await account.context.close();
      cleanupAccount(account.userId, account.email);
    }
  }
});
