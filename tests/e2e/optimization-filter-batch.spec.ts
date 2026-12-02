import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { initialBrandFields } from "../../src/features/brands/contracts";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const baseURL = "http://localhost:3100";
const locales = ["zh-CN", "en"] as const;
const widths = [375, 768, 1440] as const;

const copy = {
  "zh-CN": {
    keyword: "关键词",
    status: "任务状态",
    priority: "优先级",
    cluster: "问题簇",
    apply: "筛选",
    reset: "重置筛选",
    open: "开放任务",
    countOne: "当前结果 1 条任务",
    countTwo: "当前结果 2 条任务",
    backToTasks: "返回任务列表",
    createBrief: "从此任务创建内容 Brief",
    backFromBrief: "返回优化任务列表",
    batchForm: "批量更新任务状态",
    targetStatus: "目标状态",
    batchSubmit: "执行批量更新",
    scopeRegion: "本次批量更新影响范围",
    partialSummary: "批量更新完成：共 2 条，成功 1 条，失败 1 条。",
    implemented: "已记录修改",
    todo: "待处理",
    notFound: "未找到资源或无权访问。",
  },
  en: {
    keyword: "Keyword",
    status: "Task status",
    priority: "Priority",
    cluster: "Question cluster",
    apply: "Apply filters",
    reset: "Reset filters",
    open: "Open tasks",
    countOne: "1 matching task",
    countTwo: "2 matching tasks",
    backToTasks: "Back to tasks",
    createBrief: "Create content brief",
    backFromBrief: "Back to optimization tasks",
    batchForm: "Batch update task status",
    targetStatus: "Target status",
    batchSubmit: "Apply batch update",
    scopeRegion: "Batch update impact scope",
    partialSummary: "Batch update complete: 2 total, 1 succeeded, 1 failed.",
    implemented: "Changes recorded",
    todo: "To do",
    notFound: "Resource not found or not accessible.",
  },
} as const;

test("optimization list filtering, return preservation, batch partial update, and authorization", async ({
  context,
  browser,
}) => {
  test.setTimeout(120_000);

  const dbUrl = URL.parse(process.env.DATABASE_URL ?? "");
  if (!dbUrl || !["localhost", "127.0.0.1", "[::1]"].includes(dbUrl.hostname)) {
    throw new Error("Optimization browser tests require local PostgreSQL");
  }
  const sql = postgres(dbUrl.href, { max: 1 });
  const ownerEmail = `opt-fb-owner-${randomUUID()}@example.invalid`;
  const memberEmail = `opt-fb-member-${randomUUID()}@example.invalid`;
  const readOnlyEmail = `opt-fb-ro-${randomUUID()}@example.invalid`;
  const outsiderEmail = `opt-fb-out-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");

  const expectNoOverflow = async (targetPage: Page) => {
    expect(await targetPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(targetPage.getByRole("main")).toHaveCount(1);
  };

  try {
    const ownerRes = await registerTestAccount(context, { name: "Opt Owner", email: ownerEmail, password });
    expect(ownerRes.status()).toBe(200);
    const { user: owner } = await ownerRes.json();

    const memberCtx = await browser.newContext({ baseURL });
    const roCtx = await browser.newContext({ baseURL });
    const outsiderCtx = await browser.newContext({ baseURL });

    try {
      const [memberRes, roRes, outsiderRes] = await Promise.all([
        registerTestAccount(memberCtx, { name: "Opt Member", email: memberEmail, password }),
        registerTestAccount(roCtx, { name: "Opt ReadOnly", email: readOnlyEmail, password }),
        registerTestAccount(outsiderCtx, { name: "Opt Outsider", email: outsiderEmail, password }),
      ]);
      expect(memberRes.status()).toBe(200);
      expect(roRes.status()).toBe(200);
      expect(outsiderRes.status()).toBe(200);
      const [{ user: member }, { user: readOnly }] = await Promise.all([memberRes.json(), roRes.json()]);

      const brandRes = await context.request.post("/api/brands", {
        headers: { Origin: baseURL },
        data: {
          actorId: owner.id,
          operationId: randomUUID(),
          action: "submit",
          target: null,
          expectedDraft: null,
          fields: { ...initialBrandFields, name: "优化筛选批量品牌", description: "合成测试品牌" },
          acceptedPolicyVersion: publishedRetentionVersion(),
        },
      });
      expect(brandRes.status()).toBe(200);
      const { id: brandId } = await brandRes.json();

      // Grant member and read_only
      for (const grant of [
        { userId: member.id, role: "member" },
        { userId: readOnly.id, role: "read_only" },
      ]) {
        const grantRes = await context.request.post("/api/settings/team/grants", {
          headers: { Origin: baseURL },
          data: {
            brandId,
            userId: grant.userId,
            role: grant.role,
            expiresAt: null,
          },
        });
        expect(grantRes.status()).toBe(200);
      }

      // Create two restricted page-check tasks via API.
      const urlA = "https://example.invalid/alpha-page";
      const urlB = "https://example.invalid/beta-page";
      const checkRes = await context.request.post("/api/optimization/tasks", {
        headers: { Origin: baseURL },
        data: {
          action: "check-pages",
          brandId,
          operationId: randomUUID(),
          urls: [urlA, urlB],
          fixtures: [
            { url: urlA, status: "restricted", accessCondition: "login-wall", title: "Alpha", body: "Alpha" },
            { url: urlB, status: "restricted", accessCondition: "login-wall", title: "Beta", body: "Beta" },
          ],
        },
      });
      expect(checkRes.status()).toBe(200);
      const checkJson = await checkRes.json();
      const taskAId = checkJson.tasks[0].taskId;
      const taskBId = checkJson.tasks[1].taskId;

      // Give taskA urgent priority + completion_note and status doing; leave taskB todo without completion_note.
      await sql`
        update optimization_task
        set priority_bucket = 'urgent', status = 'doing', completion_note = 'Ready for verification'
        where id = ${taskAId}
      `;

      const [{ question_cluster: clusterA }] = await sql`
        select question_cluster from optimization_task where id = ${taskAId}
      `;

      // Use member session in browser
      const memberPage = await memberCtx.newPage();
      const memberMain = memberPage.getByRole("main");

      for (const locale of locales) {
        await memberCtx.addCookies([{ name: "geo-locale", value: locale, url: baseURL }]);
        for (const width of widths) {
          await memberPage.setViewportSize({ width, height: 900 });
          await memberPage.goto(`/dashboard/optimization?brandId=${brandId}`);
          await expect(memberMain.getByText(copy[locale].countTwo, { exact: true })).toBeVisible();
          expect(await memberPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        }
      }

      // Multi-dimensional filter & return preservation in zh-CN
      await memberCtx.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
      await memberPage.setViewportSize({ width: 1440, height: 900 });
      await memberPage.goto(`/dashboard/optimization?brandId=${brandId}`);

      await memberMain.getByLabel(copy["zh-CN"].status, { exact: true }).selectOption("doing");
      await memberPage.waitForURL(/status=doing/);
      await memberMain.getByLabel(copy["zh-CN"].priority, { exact: true }).selectOption("urgent");
      await memberPage.waitForURL(/priority=urgent/);
      await memberMain.getByLabel(copy["zh-CN"].cluster, { exact: true }).selectOption(clusterA);
      await memberPage.waitForURL(new RegExp(`cluster=${clusterA}`));
      await memberMain.getByLabel(copy["zh-CN"].keyword, { exact: true }).fill("alpha-page");
      await memberMain.getByRole("button", { name: copy["zh-CN"].apply, exact: true }).click();
      await memberPage.waitForURL(/q=alpha-page/);
      await expect(memberMain.getByText(copy["zh-CN"].countOne, { exact: true })).toBeVisible();

      const openRegion = memberMain.getByRole("region", { name: copy["zh-CN"].open, exact: true });
      await openRegion.getByRole("link").first().click();
      await memberPage.waitForURL(new RegExp(`/dashboard/optimization/${taskAId}\\?`));
      await memberMain.getByRole("link", { name: copy["zh-CN"].backToTasks, exact: true }).click();
      await memberPage.waitForURL(/\/dashboard\/optimization\?/);
      let currentUrl = new URL(memberPage.url());
      expect(currentUrl.searchParams.get("brandId")).toBe(brandId);
      expect(currentUrl.searchParams.get("status")).toBe("doing");
      expect(currentUrl.searchParams.get("priority")).toBe("urgent");
      expect(currentUrl.searchParams.get("cluster")).toBe(clusterA);
      expect(currentUrl.searchParams.get("q")).toBe("alpha-page");

      // Enter detail -> Create Brief -> return to optimization list preserving filters
      await openRegion.getByRole("link").first().click();
      await memberPage.waitForURL(new RegExp(`/dashboard/optimization/${taskAId}\\?`));
      await memberMain.getByRole("link", { name: copy["zh-CN"].createBrief, exact: true }).click();
      await memberPage.waitForURL(/\/dashboard\/content\?/);
      await memberMain.getByRole("link", { name: copy["zh-CN"].backFromBrief, exact: true }).first().click();
      await memberPage.waitForURL(/\/dashboard\/optimization\?/);
      currentUrl = new URL(memberPage.url());
      expect(currentUrl.searchParams.get("brandId")).toBe(brandId);
      expect(currentUrl.searchParams.get("status")).toBe("doing");
      expect(currentUrl.searchParams.get("priority")).toBe("urgent");
      expect(currentUrl.searchParams.get("cluster")).toBe(clusterA);
      expect(currentUrl.searchParams.get("q")).toBe("alpha-page");

      // Reset filters and run batch update with partial failure
      await memberMain.getByRole("link", { name: copy["zh-CN"].reset, exact: true }).click();
      await expect(memberMain.getByText(copy["zh-CN"].countTwo, { exact: true })).toBeVisible();
      const boxes = openRegion.locator('input[type="checkbox"]');
      await expect(boxes).toHaveCount(2);
      await boxes.nth(0).check();
      await boxes.nth(1).check();

      const batchForm = memberMain.getByRole("form", { name: copy["zh-CN"].batchForm, exact: true });
      await batchForm.getByLabel(copy["zh-CN"].targetStatus, { exact: true }).selectOption("implemented");
      await expect(batchForm.getByRole("region", { name: copy["zh-CN"].scopeRegion, exact: true })).toBeVisible();
      await batchForm.getByRole("button", { name: copy["zh-CN"].batchSubmit, exact: true }).click();
      await expect(batchForm.getByText(copy["zh-CN"].partialSummary)).toBeVisible();

      await memberPage.reload();
      await expect(openRegion.getByText(copy["zh-CN"].implemented, { exact: true })).toBeVisible();
      await expect(openRegion.getByText(copy["zh-CN"].todo, { exact: true })).toBeVisible();

      const [rowA] = await sql`select status, owner_id from optimization_task where id = ${taskAId}`;
      const [rowB] = await sql`select status, owner_id from optimization_task where id = ${taskBId}`;
      expect(rowA).toEqual({ status: "implemented", owner_id: owner.id });
      expect(rowB).toEqual({ status: "todo", owner_id: owner.id });

      // read_only hides batch controls and receives 403 on write API
      const roPage = await roCtx.newPage();
      await roCtx.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
      await roPage.goto(`/dashboard/optimization?brandId=${brandId}`);
      const roMain = roPage.getByRole("main");
      await expect(roMain.getByText(copy["zh-CN"].countTwo, { exact: true })).toBeVisible();
      await expect(roMain.locator('input[type="checkbox"]')).toHaveCount(0);
      await expect(roMain.getByRole("form", { name: copy["zh-CN"].batchForm, exact: true })).toHaveCount(0);
      const roApi = await roCtx.request.post("/api/optimization/tasks", {
        headers: { Origin: baseURL },
        data: {
          action: "batch-update-tasks",
          brandId,
          items: [{ taskId: taskAId, operationId: randomUUID() }],
          status: "doing",
        },
      });
      expect(roApi.status()).toBe(403);

      // outsider gets NOT_FOUND in UI and 404 from APIs
      const outPage = await outsiderCtx.newPage();
      await outsiderCtx.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
      await outPage.goto(`/dashboard/optimization?brandId=${brandId}`);
      await expect(outPage.getByRole("main").getByRole("alert").filter({ hasText: copy["zh-CN"].notFound })).toBeVisible();
      const outGet = await outsiderCtx.request.get(`/api/optimization/tasks?brandId=${brandId}`, {
        headers: { Origin: baseURL },
      });
      expect(outGet.status()).toBe(404);
      const outPost = await outsiderCtx.request.post("/api/optimization/tasks", {
        headers: { Origin: baseURL },
        data: {
          action: "batch-update-tasks",
          brandId,
          items: [{ taskId: taskAId, operationId: randomUUID() }],
          status: "doing",
        },
      });
      expect(outPost.status()).toBe(404);
      await expectNoOverflow(outPage);
      await expectNoOverflow(memberPage);
      await expectNoOverflow(roPage);
    } finally {
      await Promise.all([memberCtx.close(), roCtx.close(), outsiderCtx.close()]);
    }
  } finally {
    try {
      await sql`delete from "user" where email in (${ownerEmail}, ${memberEmail}, ${readOnlyEmail}, ${outsiderEmail})`;
    } finally {
      await sql.end();
    }
  }
});
