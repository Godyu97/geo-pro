import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import postgres from "postgres";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const origin = "http://localhost:3100";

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

function recordId(value: unknown, label: string) {
  if (typeof value !== "object" || value === null) throw new Error(`${label} missing`);
  const id = (value as Record<string, unknown>)[label];
  if (typeof id !== "string" || id.length === 0) throw new Error(`${label} invalid`);
  return id;
}

async function provision(browser: Browser, email: string, name: string) {
  const context = await browser.newContext({
    baseURL: origin,
    locale: "zh-CN",
    viewport: { width: 1280, height: 900 },
  });
  await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: origin }]);
  const response = await registerTestAccount(context, {
    name,
    email,
    password: randomBytes(24).toString("base64url"),
  });
  expect(response.status()).toBe(200);
  const body = await response.json() as { user?: { id?: string } };
  return { context, userId: recordId(body.user, "id"), email };
}

async function createBrand(context: BrowserContext, userId: string, name: string) {
  const response = await context.request.post("/api/brands", {
    headers: { Origin: origin },
    data: {
      action: "submit",
      actorId: userId,
      operationId: randomUUID(),
      target: null,
      expectedDraft: null,
      acceptedPolicyVersion: publishedRetentionVersion(),
      fields: {
        name,
        description: "用于验证管理员跨组管理与报告查看的合成品牌",
        website: "https://admin-e2e.example.com",
        aliases: [],
        region: "CN",
        language: "zh-CN",
        competitors: [],
        questions: ["如何挑选合成测试品牌？"],
      },
    },
  });
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  return recordId(JSON.parse(text), "id");
}

test("admin searches two groups, opens report, updates brand profile with audit, while ordinary user is rejected", async ({ browser }) => {
  test.setTimeout(180_000);
  const token = randomUUID().slice(0, 8);
  const sql = postgres(localDatabaseURL(), { max: 1 });
  const accounts: Array<{ userId: string; email: string; context: BrowserContext }> = [];

  try {
    const admin = await provision(browser, `admin-e2e-${token}@example.invalid`, `平台管理员${token}`);
    accounts.push(admin);
    const userA = await provision(browser, `admin-u1-${token}@example.invalid`, `甲组用户${token}`);
    accounts.push(userA);
    const userB = await provision(browser, `admin-u2-${token}@example.invalid`, `乙组用户${token}`);
    accounts.push(userB);

    await sql`
      INSERT INTO platform_account_role (user_id, role, updated_at)
      VALUES (${admin.userId}, 'admin', ${new Date().toISOString()})
      ON CONFLICT (user_id) DO UPDATE SET role = 'admin', updated_at = EXCLUDED.updated_at
    `;

    const brandAName = `甲组品牌${token}`;
    const brandBName = `乙组品牌${token}`;
    const brandA = await createBrand(userA.context, userA.userId, brandAName);
    const brandB = await createBrand(userB.context, userB.userId, brandBName);

    const retestId = randomUUID();
    const snapshotId = randomUUID();
    const now = new Date().toISOString();
    const shaA = "a".repeat(64);
    const shaB = "b".repeat(64);
    await sql`
      INSERT INTO report_retest
        (id, brand_id, owner_id, kind, intent, track, status, timezone, entity_version, operation_id, created_at, updated_at)
      VALUES (${retestId}, ${brandA}, ${userA.userId}, 'exploratory', 'diagnostic', 'model_api', 'completed', 'Asia/Shanghai', 1, ${randomUUID()}, ${now}, ${now})
    `;
    const snapshotJson = JSON.stringify({ brandId: brandA, grade: "exploratory", intent: "diagnostic", metrics: [] });
    await sql`
      INSERT INTO report_snapshot
        (id, brand_id, owner_id, retest_id, grade, intent, status, loop_completed, entity_version, timezone, locale, source_missing,
         html_bytes, json_bytes, html_sha256, json_sha256, operation_id, created_at)
      VALUES (${snapshotId}, ${brandA}, ${userA.userId}, ${retestId}, 'exploratory', 'diagnostic', 'created', 0, 1, 'Asia/Shanghai', 'zh-CN', 0, '<html/>', ${snapshotJson}, ${shaA}, ${shaB}, ${randomUUID()}, ${now})
    `;

    // Ordinary user rejected by admin API and UI.
    const deniedApi = await userA.context.request.get("/api/admin/brands");
    expect(deniedApi.status()).toBe(403);
    const deniedUpdate = await userA.context.request.post(`/api/admin/brands/${brandA}`, {
      headers: { Origin: origin },
      data: {
        action: "updateProfile",
        operationId: randomUUID(),
        expectedBrandRevision: 1,
        fields: {
          name: "越权改名",
          description: "普通用户不可通过管理接口更新",
          website: "",
          aliases: [],
          region: "CN",
          language: "zh-CN",
          competitors: [],
          questions: [],
        },
      },
    });
    expect(deniedUpdate.status()).toBe(403);

    const userPage = await userA.context.newPage();
    await userPage.goto("/dashboard/admin");
    await expect(userPage.getByRole("heading", { name: "无权访问平台管理" })).toBeVisible();
    await expect(userPage.getByText(brandBName)).toHaveCount(0);

    // Admin finds both groups' brands, opens userA report, updates brandA profile, and reads back operator audit.
    const adminPage = await admin.context.newPage();
    await adminPage.goto(`/dashboard/admin?brandQuery=${encodeURIComponent(token)}`);
    await expect(adminPage.getByText(brandAName)).toBeVisible();
    await expect(adminPage.getByText(brandBName)).toBeVisible();
    await expect(adminPage.locator(`a[href="/dashboard/admin/brands/${brandB}"]`)).toBeVisible();

    await adminPage.goto(`/dashboard/reports?brandId=${brandA}`);
    await expect(adminPage.locator(`#report-snapshot-${snapshotId}`)).toBeVisible();

    await adminPage.goto(`/dashboard/admin/brands/${brandA}`);
    const updatedName = `甲组品牌已修订${token}`;
    await adminPage.getByLabel("品牌名称").fill(updatedName);
    await adminPage.getByRole("button", { name: "保存品牌资料" }).click();
    await expect(adminPage.getByText(/品牌资料已更新/)).toBeVisible();

    await adminPage.reload();
    await expect(adminPage.getByRole("heading", { name: `品牌管理 · ${updatedName}` })).toBeVisible();
    await expect(adminPage.getByText(new RegExp(`实际操作管理员：.*${admin.email}`))).toBeVisible();
    await expect(adminPage.getByText("跨组操作").first()).toBeVisible();

    // Grant userB member access on brandA via admin UI and verify audit + English locale + responsive widths.
    await adminPage.getByLabel("用户邮箱或 User ID").fill(userB.email);
    await adminPage.getByRole("button", { name: "授予或更新授权" }).click();
    await expect(adminPage.getByText("成员授权已更新。")).toBeVisible();

    await admin.context.addCookies([{ name: "geo-locale", value: "en", url: origin }]);
    await adminPage.reload();
    await expect(adminPage.getByRole("heading", { name: `Admin brand · ${updatedName}` })).toBeVisible();
    await expect(adminPage.getByText(new RegExp(`Actual operator: .*${admin.email}`))).toHaveCount(2);
    for (const width of [375, 768, 1440]) {
      await adminPage.setViewportSize({ width, height: 900 });
      const overflow = await adminPage.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      expect(overflow).toBe(false);
    }
  } finally {
    await sql.end();
    for (const account of accounts) {
      await account.context.close().catch(() => {});
      cleanupAccount(account.userId, account.email);
    }
  }
});
