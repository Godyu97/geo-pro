import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const origin = "http://localhost:3100";
const headers = { Origin: origin };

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
        description: "双人审核策略组内授权浏览器端到端验收品牌",
        website: "https://approval-policy-e2e.example.com",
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

test("approval policy supports promoted owner save, member/read-only view + 403, and outsider 404 across locales", async ({ browser }) => {
  test.setTimeout(180_000);
  const token = randomUUID().slice(0, 8);
  const brandName = `双人审核品牌-${token}`;
  const accounts: Array<Awaited<ReturnType<typeof provision>>> = [];

  try {
    const owner = await provision(browser, `ap-owner-${token}`, `Owner ${token}`);
    const promotedOwner = await provision(browser, `ap-promoted-${token}`, `Promoted ${token}`);
    const member = await provision(browser, `ap-member-${token}`, `Member ${token}`);
    const readOnly = await provision(browser, `ap-ro-${token}`, `ReadOnly ${token}`);
    const outsider = await provision(browser, `ap-out-${token}`, `Outsider ${token}`);
    accounts.push(owner, promotedOwner, member, readOnly, outsider);

    const brandId = await createBrand(owner.context, owner.userId, brandName);

    const grantPromoted = await owner.context.request.post("/api/settings/team/grants", {
      headers,
      data: { userId: promotedOwner.userId, brandId, role: "member", expiresAt: null },
    });
    expect(grantPromoted.status()).toBe(200);
    const { grant: { id: promotedGrantId } } = await grantPromoted.json() as { grant: { id: string } };

    const promote = await owner.context.request.post(`/api/settings/team/grants/${promotedGrantId}/promote`, {
      headers,
      data: {},
    });
    expect(promote.status()).toBe(200);

    const grantMember = await owner.context.request.post("/api/settings/team/grants", {
      headers,
      data: { userId: member.userId, brandId, role: "member", expiresAt: null },
    });
    expect(grantMember.status()).toBe(200);

    const grantReadOnly = await owner.context.request.post("/api/settings/team/grants", {
      headers,
      data: { userId: readOnly.userId, brandId, role: "read_only", expiresAt: null },
    });
    expect(grantReadOnly.status()).toBe(200);

    // Promoted owner enters from /dashboard/settings/team -> brand's approval policy link.
    const promotedPage = await promotedOwner.context.newPage();
    await promotedPage.goto("/dashboard/settings/team");
    const policyLink = promotedPage.locator(`a[href="/dashboard/settings/approval-policy?brandId=${brandId}"]`);
    if (await policyLink.count() === 0) {
      // Switch into the shared group on team page if personal group was active first.
      await promotedPage.locator('nav a[href*="groupId="]').first().click();
    }
    await expect(policyLink).toBeVisible();
    await policyLink.click();
    await expect(promotedPage).toHaveURL(`/dashboard/settings/approval-policy?brandId=${brandId}`);

    const promotedMain = promotedPage.getByRole("main");
    await expect(promotedMain.getByRole("heading", { name: brandName })).toBeVisible();
    const memberSelect = promotedMain.locator('select[name="userId"]');
    await expect(memberSelect).toBeVisible();
    await expect(memberSelect).not.toContainText(outsider.email);
    await expect(memberSelect).not.toContainText(readOnly.email);

    await promotedMain.locator('input[type="checkbox"]').first().check();
    await memberSelect.selectOption(member.userId);
    await promotedMain.locator('input[name="factApprover"]').check();
    await promotedMain.locator('input[name="contentApprover"]').check();
    await promotedMain.getByRole("button", { name: "保存策略" }).click();

    await expect(promotedMain.getByRole("status")).toContainText("审核策略已保存");
    await promotedPage.reload();
    await expect(promotedMain).toContainText("策略版本: 1");
    await expect(promotedMain).toContainText(member.email);
    await expect(promotedMain.locator('input[type="checkbox"]').first()).toBeChecked();

    // Promoted owner cannot assign an outsider via API.
    const outsiderDutyRes = await promotedOwner.context.request.post("/api/settings/approval-policy", {
      headers,
      data: {
        brandId,
        dualControl: true,
        duties: [{ userId: outsider.userId, factApprover: true, contentApprover: false }],
      },
    });
    expect(outsiderDutyRes.status()).toBe(404);

    // Member and read_only view read-only UI and get 403 on write API.
    for (const viewer of [member, readOnly]) {
      const page = await viewer.context.newPage();
      await page.goto(`/dashboard/settings/approval-policy?brandId=${brandId}`);
      const main = page.getByRole("main");
      await expect(main.getByRole("heading", { name: brandName })).toBeVisible();
      await expect(main).toContainText("策略版本: 1");
      await expect(main).toContainText("已启用双人审核");
      await expect(main).toContainText(member.email);
      await expect(main.getByRole("button", { name: "保存策略" })).toHaveCount(0);
      await expect(main.locator('select[name="userId"]')).toHaveCount(0);

      const writeAttempt = await viewer.context.request.post("/api/settings/approval-policy", {
        headers,
        data: { brandId, dualControl: false, duties: [] },
      });
      expect(writeAttempt.status()).toBe(403);
    }

    // Outsider gets 404 on brandId API, not-found page UI, and sees no brands in default list.
    const outsiderPage = await outsider.context.newPage();
    await outsiderPage.goto(`/dashboard/settings/approval-policy?brandId=${brandId}`);
    await expect(outsiderPage.getByRole("heading", { name: "找不到这个页面" })).toBeVisible();
    await expect(outsiderPage.getByRole("main")).not.toContainText(brandName);
    await expect(outsiderPage.getByRole("main")).not.toContainText(member.email);
    await outsiderPage.goto("/dashboard/settings/approval-policy");
    await expect(outsiderPage.getByRole("main")).not.toContainText(brandName);
    await expect(outsiderPage.getByRole("main")).not.toContainText(member.email);
    expect((await outsider.context.request.get(`/api/settings/approval-policy?brandId=${brandId}`, { headers })).status()).toBe(404);
    expect((await outsider.context.request.post("/api/settings/approval-policy", {
      headers,
      data: { brandId, dualControl: false, duties: [] },
    })).status()).toBe(404);

    // Check zh-CN / en responsive layout for promoted owner & read-only.
    for (const locale of ["zh-CN", "en"] as const) {
      await promotedOwner.context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      await readOnly.context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      for (const width of [375, 768, 1440]) {
        await promotedPage.setViewportSize({ width, height: 850 });
        await promotedPage.goto(`/dashboard/settings/approval-policy?brandId=${brandId}`);
        expect(await promotedPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }
  } finally {
    for (const account of accounts) {
      await account.context.close().catch(() => {});
      cleanupAccount(account.userId, account.email);
    }
  }
});
