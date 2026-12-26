import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import nextEnv from "@next/env";
import { chromium, expect } from "@playwright/test";
import postgres from "postgres";

// Run explicitly against the persistent development workspace. The optional write
// check registers the brand's saved public page, then revokes only its own entry.
test("owned pages, keyboard navigation, role isolation and saved citations", async (t) => {
  nextEnv.loadEnvConfig(process.cwd(), true);
  const dev = JSON.parse(await readFile("tmp/dev/accounts.json", "utf8"));
  const baseURL = new URL(dev.environment.baseUrl).origin;
  assert.ok(["http:", "https:"].includes(new URL(baseURL).protocol));
  assert.equal(new URL(process.env.BETTER_AUTH_URL).origin, baseURL);
  const local = Object.values(networkInterfaces()).flat().map((entry) => entry.address);
  const hosts = await lookup(new URL(baseURL).hostname, { all: true });
  assert.ok(hosts.length && hosts.every(({ address }) => local.includes(address)));
  assert.ok(process.env.GEO_BRANDS_FIXTURE !== "1" && process.env.GEO_FUNCTIONAL_MOCK !== "1");
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "chrome" });
  t.after(() => browser.close());
  const headers = { Origin: baseURL };
  const brandId = dev.brands.primary.id;
  const path = `/dashboard/brands/${brandId}`;
  const ledger = `/api/brands/${brandId}/owned-assets`;
  const contexts = [];
  const errors = [];
  async function login(role) {
    const { email, password, id } = dev.accounts[role];
    const context = await browser.newContext({ baseURL, locale: "zh-CN" });
    const signIn = () => context.request.post("/api/auth/sign-in/email", { headers, data: { email, password } });
    let response = await signIn();
    const retryAfter = Number(response.headers()["x-retry-after"]);
    if (response.status() === 429 && retryAfter > 0 && retryAfter <= 60) {
      await delay((retryAfter + 1) * 1000);
      response = await signIn();
    }
    assert.equal(response.status(), 200, role);
    contexts.push(context);
    assert.ok((await response.json()).user.id === id);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.name));
    return page;
  }
  async function get(page, url) {
    const response = await page.request.get(url, { headers });
    assert.equal(response.status(), 200);
    return response.json();
  }
  async function layout(page, url) {
    assert.equal((await page.goto(url)).status(), 200);
    const content = page.locator(url === path ? "#owned-assets:visible" : "main h1:visible");
    await expect(content).toHaveCount(1);
    await expect.poll(() => page.evaluate(async () => {
      await document.fonts.ready;
      return document.documentElement.scrollWidth <= innerWidth;
    }).catch(() => false), { message: "Horizontal overflow after page load" }).toBe(true);
  }
  try {
    const page = await login("owner");
    const brand = await get(page, `/api/brands?id=${brandId}`);
    const panel = page.locator("#owned-assets:visible");
    const invalid = {
      action: "create", operationId: randomUUID(), recordType: "owned_domain",
      rawUrl: "https://www.zhihu.com", platformName: "知乎", proofNote: "共享平台根域名校验",
    };
    const { answers } = await get(page, `/api/monitoring/answers?brandId=${brandId}`);
    let evidencePath;
    let natives = 0;
    let references = 0;
    for (const { observationId } of answers) {
      const detail = await get(page, `/api/monitoring/answers/${observationId}`);
      assert.ok(detail.observation.brandId === brandId);
      for (const item of detail.citations) {
        if (["provider_native", "consumer_visible"].includes(item.citationOrigin)) {
          natives++;
        } else {
          references++;
          assert.ok(!detail.citationSuggestions[item.id]);
        }
      }
      evidencePath ??= `/dashboard/monitoring/evidence/${observationId}`;
    }
    t.diagnostic(`Answers ${answers.length}, native citations ${natives}, reference links ${references}`);
    let member;
    for (const role of ["readonly", "admin", "outsider", "member"]) {
      const viewer = await login(role);
      if (role === "member") member = viewer;
      const result = await viewer.request.get(ledger);
      assert.equal(result.status(), role === "outsider" ? 404 : 200, role);
      if (role !== "outsider") {
        assert.equal((await result.json()).canWrite, role === "member");
        await layout(viewer, path);
        await expect(viewer.locator("#owned-assets")).toBeVisible();
        await expect(viewer.locator("#owned-asset-url")).toHaveCount(role === "member" ? 1 : 0);
      }
      if (role !== "member") {
        const denied = await viewer.request.post(ledger, { headers, data: invalid });
        assert.equal(denied.status(), role === "outsider" ? 404 : 403, role);
      }
      t.diagnostic(`${role} ledger access verified`);
    }

    for (const locale of ["en", "zh-CN"]) {
      await page.context().addCookies([{ name: "geo-locale", value: locale, url: baseURL }]);
      for (const width of [375, 768, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        if (evidencePath) await layout(page, evidencePath);
        await layout(page, path);
        await expect(panel).toHaveCount(1);
        await expect(panel.locator("h2")).toHaveText(locale === "en" ? "Owned Domains & Official Accounts Ledger" : "自有域名与官方账号台账");
        await panel.locator("select").focus();
        await page.keyboard.press("Tab");
        await expect(panel.locator("#owned-asset-platform")).toBeFocused();
      }
      t.diagnostic(`${locale} 375/768/1440 keyboard and layout verified`);
    }
    const fill = async (data) => {
      await panel.locator("select").selectOption(data.recordType);
      await panel.locator("#owned-asset-platform").fill(data.platformName);
      await panel.locator("#owned-asset-url").fill(data.rawUrl);
      await panel.locator("#owned-asset-proof").fill(data.proofNote);
      const response = page.waitForResponse((r) => r.url().endsWith(ledger) && r.request().method() === "POST");
      await panel.locator("button[type=submit]").press("Enter");
      return response;
    };
    const rejected = await fill(invalid);
    assert.equal(rejected.status(), 400);
    assert.equal((await rejected.json()).error.code, "SHARED_PLATFORM_DOMAIN_NOT_ALLOWED");
    await expect(panel.getByRole("alert")).toContainText("具体的官方账号主页");
    assert.deepEqual(errors, []);

    if (process.env.GEO_VERIFY_OWNED_PAGE !== "1") return;
    const website = new URL(brand.fields.website);
    assert.equal(website.hostname, "github.com", "This check needs the registered project page");
    assert.ok(website.pathname !== "/" && !website.username && !website.password);
    assert.ok(!(await get(page, ledger)).assets.some((row) => row.rawUrl === website.href && row.status === "active"));
    const database = new URL(process.env.DATABASE_URL);
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(database.hostname));
    assert.ok(database.pathname.slice(1) === dev.environment.databaseName);
    const sql = postgres(process.env.DATABASE_URL, { max: 1 });
    t.after(() => sql.end());
    const snapshots = () => sql`SELECT id, json_bytes, html_bytes FROM report_snapshot WHERE brand_id = ${brandId} ORDER BY id`;
    const before = await snapshots();
    assert.ok(before.length > 0, "A saved report is required for the byte comparison");
    const created = await fill({
      recordType: "owned_account", rawUrl: website.href, platformName: website.hostname,
      proofNote: `品牌档案第 ${brand.version} 版登记的项目主页，与项目仓库地址一致。`,
    });
    assert.equal(created.status(), 200);
    const { asset } = await created.json();
    const original = created.request().postDataJSON();
    const revoke = { action: "revoke", assetId: asset.id, operationId: randomUUID(), reason: "本次开发验收结束" };
    try {
      await page.reload();
      const row = panel.locator("li").filter({ hasText: asset.normalizedTarget }).filter({ hasText: "生效中" });
      await expect(row).toContainText(asset.proofNote);
      const replay = await page.request.post(ledger, { headers, data: original });
      assert.equal((await replay.json()).replayed, true);
      const duplicate = await page.request.post(ledger, { headers, data: { ...original, operationId: randomUUID() } });
      assert.equal((await duplicate.json()).error.code, "DUPLICATE_ACTIVE_ASSET");
      assert.ok(member);
      await member.goto(path);
      const active = member.locator("#owned-assets li").filter({ hasText: asset.normalizedTarget }).filter({ hasText: "生效中" });
      await active.getByRole("button", { name: "撤销", exact: true }).press("Enter");
      await active.locator("input").fill(revoke.reason);
      await active.getByRole("button", { name: "确认撤销" }).press("Enter");
      await expect(member.locator("#owned-assets [role=status]")).toContainText("已撤销");
    } finally {
      const current = (await get(page, ledger)).assets.find((entry) => entry.id === asset.id);
      if (current?.status === "active") {
        assert.equal((await page.request.post(ledger, { headers, data: revoke })).status(), 200);
      }
    }
    await page.reload();
    await expect(panel.locator("li").filter({ hasText: asset.normalizedTarget }).filter({ hasText: "生效中" })).toHaveCount(0);
    const saved = (await get(page, ledger)).assets.find((entry) => entry.id === asset.id);
    assert.equal(saved.status, "revoked");
    assert.ok(saved.revokedBy === dev.accounts.member.id);
    assert.equal((await get(page, `/api/brands?id=${brandId}`)).version, brand.version);
    assert.ok(JSON.stringify(before) === JSON.stringify(await snapshots()), "snapshot bytes changed");
    t.diagnostic(`Registration, replay, duplicate, member revocation and ${before.length} snapshot(s) checked`);
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all(contexts.map(async (context) => {
      const reply = await context.request.post("/api/auth/sign-out", { headers, data: {} });
      assert.equal(reply.status(), 200);
    }));
  }
});
