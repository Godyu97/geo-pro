import { randomBytes, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { initialBrandFields } from "../../src/features/brands/contracts";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const baseURL = "http://localhost:3100";
const copy = {
  "zh-CN": {
    detailTitle: "优化任务详情",
    status: "状态",
    completionNote: "完成说明 / 证据",
    linkedPubLabel: "关联已核验发布（可选）",
    linkedCheckLabel: "关联公开页检查依据（可选）",
    save: "保存",
    saved: "任务更新已保存。",
    completionRetestTitle: "完成依据与复测入口",
    badgeVerified: "已关联已核验发布（可计经营闭环）",
    badgeDiagnostic: "仅记录人工改稿说明（仅可诊断复跑，不计闭环）",
    warningNoPub: "缺少已核验发布，仅可做诊断复跑，不计经营闭环完成",
    launchRetest: "发起复测监测",
    openRetest: "打开同口径复测",
    launchDiag: "发起诊断复跑监测",
    openDiag: "打开诊断复测报告",
    gradePublic: "公开核验通过（公开访问证据）",
    missing: "未找到资源或无权访问。",
  },
  en: {
    detailTitle: "Optimization task detail",
    status: "Status",
    completionNote: "Completion note / evidence",
    linkedPubLabel: "Link verified publication (optional)",
    linkedCheckLabel: "Link public page check record (optional)",
    save: "Save",
    saved: "Task update saved.",
    completionRetestTitle: "Completion evidence & retest",
    badgeVerified: "Verified publication linked (eligible for business-loop completion)",
    badgeDiagnostic: "Manual edit note only (diagnostic retest only, not business-loop)",
    warningNoPub: "No verified publication linked. You can run a diagnostic retest only; this does not count as business-loop completion.",
    launchRetest: "Launch retest monitoring",
    openRetest: "Open same-scope retest",
    launchDiag: "Launch diagnostic retest monitoring",
    openDiag: "Open diagnostic retest report",
    gradePublic: "Verified public (public fetch evidence)",
    missing: "Resource not found or not accessible.",
  },
} as const;

test("optimization task detail links verified publication and page check with scoped retest entries", async ({ page, context, browser }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const url = URL.parse(process.env.DATABASE_URL ?? "");
  if (!url || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error("Optimization browser tests require local PostgreSQL");
  }
  const sql = postgres(url.href, { max: 1 });
  const now = "2026-12-26T08:00:00.000Z";
  const effectiveAt = "2026-12-26T09:00:00.000Z";
  const password = randomBytes(24).toString("base64url");
  const ownerEmail = `opt-retest-owner-${randomUUID()}@example.invalid`;
  const otherEmail = `opt-retest-other-${randomUUID()}@example.invalid`;
  const readOnlyEmail = `opt-retest-ro-${randomUUID()}@example.invalid`;
  const adminEmail = `opt-retest-admin-${randomUUID()}@example.invalid`;
  const outsiderEmail = `opt-retest-out-${randomUUID()}@example.invalid`;
  const pubTitle = "产品选型官方说明";
  const pubUrl = "https://official.example.com/product-guide";
  const checkUrl = "https://official.example.com/landing";
  const locales = ["zh-CN", "en"] as const;
  const widths = [375, 768, 1440];

  const expectNoOverflow = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  };

  async function seedPublication(ownerId: string, brandId: string, title: string, pageUrl: string) {
    const [briefId, briefVersionId, batchId, unitId, versionId, approvalId, pubId] = Array.from(
      { length: 7 },
      () => randomUUID(),
    );
    await sql`INSERT INTO content_brief (id, brand_id, owner_id, status, created_at, updated_at)
      VALUES (${briefId}, ${brandId}, ${ownerId}, 'confirmed', ${now}, ${now})`;
    await sql`INSERT INTO content_brief_version (id, brief_id, brand_id, revision, audience, target_gap,
      applicable_boundary, primary_page, conversion_action, template_kind, title_candidates_json,
      fact_version_ids_json, created_at)
      VALUES (${briefVersionId}, ${briefId}, ${brandId}, 1, 'buyer', 'gap', 'boundary', ${pageUrl},
        'contact', 'fact_faq', '["t"]', '[]', ${now})`;
    await sql`INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at)
      VALUES (${batchId}, ${brandId}, ${ownerId}, 'completed', ${randomUUID()}, '{}', ${now}, ${now})`;
    await sql`INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, created_at, updated_at)
      VALUES (${unitId}, ${batchId}, ${briefId}, ${brandId}, 'succeeded', 1, ${now}, ${now})`;
    await sql`INSERT INTO content_version (id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id,
      template_kind, title, body_markdown, claims_json, status, fingerprint, created_at, updated_at,
      target_channel, labeling_profile_version, labeling_profile_status, image_asset_ids_json, fact_version_ids_json)
      VALUES (${versionId}, ${brandId}, ${ownerId}, ${briefId}, ${briefVersionId}, ${unitId},
        'fact_faq', ${title}, 'body', '[]', 'approved', ${`fp-${versionId}`}, ${now}, ${now},
        'primary_page', 'verified', 'verified', '[]', '[]')`;
    await sql`INSERT INTO content_approval (id, brand_id, owner_id, content_version_id, content_fingerprint,
      fact_version_ids_json, decision, actor_id, created_at)
      VALUES (${approvalId}, ${brandId}, ${ownerId}, ${versionId}, ${`fp-${versionId}`}, '[]', 'approved', ${ownerId}, ${now})`;
    await sql`INSERT INTO content_publication (id, brand_id, owner_id, content_version_id, approval_id,
      content_fingerprint, target_account, page_url, publisher_id, claimed_published_at, channel_declaration,
      status, effective_at, evidence_grade, superseded_by, operation_id, created_at, updated_at)
      VALUES (${pubId}, ${brandId}, ${ownerId}, ${versionId}, ${approvalId}, ${`fp-${versionId}`}, 'site',
        ${pageUrl}, ${ownerId}, ${now}, 'primary_page', 'verified_public', ${effectiveAt}, 'public', NULL,
        ${randomUUID()}, ${now}, ${now})`;
    return pubId;
  }

  try {
    const ownerRes = await registerTestAccount(context, { name: "Owner", email: ownerEmail, password });
    expect(ownerRes.status()).toBe(200);
    const { user: owner } = await ownerRes.json();

    const createBrand = await context.request.post("/api/brands", {
      headers: { Origin: baseURL },
      data: {
        actorId: owner.id, operationId: randomUUID(), action: "submit", target: null, expectedDraft: null,
        fields: { ...initialBrandFields, name: "复测闭环品牌", description: "隔离验收品牌" },
        acceptedPolicyVersion: publishedRetentionVersion(),
      },
    });
    expect(createBrand.status()).toBe(200);
    const { id: brandId } = await createBrand.json();

    // Seed one page check (creates one task) and one verified publication for brand A.
    const checkRes = await context.request.post("/api/optimization/tasks", {
      headers: { Origin: baseURL },
      data: {
        action: "check-pages", brandId, operationId: randomUUID(), urls: [checkUrl],
        fixtures: [{ url: checkUrl, status: "restricted", accessCondition: "isolated-fixture", title: "官网落地页" }],
      },
    });
    expect(checkRes.status()).toBe(200);
    const checkPayload = await checkRes.json();
    const checkId = checkPayload.checks[0].id as string;
    const taskId = checkPayload.tasks[0].taskId as string;
    const pubId = await seedPublication(owner.id, brandId, pubTitle, pubUrl);

    // Seed second brand with a publication to verify cross-brand 404.
    const otherCtx = await browser.newContext({ baseURL });
    let crossBrandPubId: string;
    try {
      const otherRes = await registerTestAccount(otherCtx, { name: "Other Owner", email: otherEmail, password });
      expect(otherRes.status()).toBe(200);
      const { user: other } = await otherRes.json();
      const otherBrandRes = await otherCtx.request.post("/api/brands", {
        headers: { Origin: baseURL },
        data: {
          actorId: other.id, operationId: randomUUID(), action: "submit", target: null, expectedDraft: null,
          fields: { ...initialBrandFields, name: "跨品牌", description: "隔离验收他牌" },
          acceptedPolicyVersion: publishedRetentionVersion(),
        },
      });
      expect(otherBrandRes.status()).toBe(200);
      const { id: otherBrandId } = await otherBrandRes.json();
      crossBrandPubId = await seedPublication(other.id, otherBrandId, "他牌发布", "https://other.example.com/p");
    } finally {
      await otherCtx.close();
    }

    const detailPath = `/dashboard/optimization/${taskId}`;
    const main = page.getByRole("main");

    // 1. Diagnostic-only flow (note without verified publication).
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(detailPath);
    const pubSelect = main.getByRole("combobox", { name: copy["zh-CN"].linkedPubLabel, exact: true });
    await expect(pubSelect).toBeVisible();
    const pubOptions = await pubSelect.locator("option").allTextContents();
    expect(pubOptions.some((text) => text.includes(pubTitle))).toBe(true);
    expect(pubOptions.some((text) => text.includes(pubId))).toBe(false);

    await main.getByRole("combobox", { name: copy["zh-CN"].status, exact: true }).selectOption("implemented");
    await main.getByRole("textbox", { name: copy["zh-CN"].completionNote, exact: true }).fill("已修改官网文案，暂未核验。");
    await main.getByRole("button", { name: copy["zh-CN"].save, exact: true }).click();
    await expect(main.getByRole("status").filter({ hasText: copy["zh-CN"].saved })).toBeVisible();
    await page.reload();

    for (const locale of locales) {
      await context.addCookies([{ name: "geo-locale", value: locale, url: baseURL }]);
      await page.goto(detailPath);
      const section = main.getByRole("region", { name: copy[locale].completionRetestTitle, exact: true });
      await expect(section.getByText(copy[locale].badgeDiagnostic, { exact: true })).toBeVisible();
      await expect(section.getByRole("note").filter({ hasText: copy[locale].warningNoPub })).toBeVisible();
      const diagMonitor = section.getByRole("link", { name: copy[locale].launchDiag, exact: true });
      const diagReport = section.getByRole("link", { name: copy[locale].openDiag, exact: true });
      await expect(diagMonitor).toHaveAttribute("href", `/dashboard/monitoring/new?brandId=${brandId}`);
      await expect(diagReport).toHaveAttribute("href", `/dashboard/reports?brandId=${brandId}#comparison-heading`);
    }

    // 2. API rejects cross-brand and non-existent publicationId with HTTP 404 without mutating task.
    for (const badPubId of [crossBrandPubId!, randomUUID()]) {
      const badRes = await context.request.post("/api/optimization/tasks", {
        headers: { Origin: baseURL },
        data: {
          action: "update-task", brandId, taskId, operationId: randomUUID(), publicationId: badPubId,
        },
      });
      expect(badRes.status()).toBe(404);
    }
    const [unchanged] = await sql`SELECT publication_id FROM optimization_task WHERE id = ${taskId}`;
    expect(unchanged.publication_id).toBeNull();

    // 3. Link verified publication + page check via keyboard and verify readback across locales & widths.
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
    await page.goto(detailPath);
    await pubSelect.selectOption(pubId);
    const checkSelect = main.getByRole("combobox", { name: copy["zh-CN"].linkedCheckLabel, exact: true });
    await checkSelect.selectOption(checkId);
    const saveBtn = main.getByRole("button", { name: copy["zh-CN"].save, exact: true });
    await saveBtn.focus();
    await page.keyboard.press("Enter");
    await expect(main.getByRole("status").filter({ hasText: copy["zh-CN"].saved })).toBeVisible();
    await page.reload();

    for (const locale of locales) {
      await context.addCookies([{ name: "geo-locale", value: locale, url: baseURL }]);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(detailPath);
        const section = main.getByRole("region", { name: copy[locale].completionRetestTitle, exact: true });
        await expect(section.getByText(copy[locale].badgeVerified, { exact: true })).toBeVisible();
        await expect(section.getByText(pubUrl, { exact: true })).toBeVisible();
        await expect(section.getByText(copy[locale].gradePublic, { exact: true })).toBeVisible();
        await expect(section.locator(`time[dateTime="${effectiveAt}"]`)).toBeVisible();
        await expect(section.getByText(checkUrl, { exact: true })).toBeVisible();
        const monitorLink = section.getByRole("link", { name: copy[locale].launchRetest, exact: true });
        const reportLink = section.getByRole("link", { name: copy[locale].openRetest, exact: true });
        await expect(monitorLink).toHaveAttribute(
          "href",
          `/dashboard/monitoring/new?brandId=${brandId}&publicationId=${pubId}`,
        );
        await expect(reportLink).toHaveAttribute(
          "href",
          `/dashboard/reports?brandId=${brandId}&publicationId=${pubId}#comparison-heading`,
        );
        await expectNoOverflow();
      }
    }

    // 4. Follow both retest links with zh-CN to confirm target pages accept brandId + publicationId.
    await context.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
    await page.goto(detailPath);
    const retestSection = main.getByRole("region", { name: copy["zh-CN"].completionRetestTitle, exact: true });
    await retestSection.getByRole("link", { name: copy["zh-CN"].launchRetest, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/monitoring/new\\?brandId=${brandId}&publicationId=${pubId}`));
    await expect(page.getByRole("main")).toBeVisible();

    await page.goto(detailPath);
    await main.getByRole("link", { name: copy["zh-CN"].openRetest, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/reports\\?brandId=${brandId}&publicationId=${pubId}#comparison-heading`));
    await expect(page.getByRole("main")).toBeVisible();

    // 5. Role isolation: read_only, cross-group admin, outsider.
    const roCtx = await browser.newContext({ baseURL });
    const adminCtx = await browser.newContext({ baseURL });
    const outCtx = await browser.newContext({ baseURL });
    try {
      const roRes = await registerTestAccount(roCtx, { name: "RO", email: readOnlyEmail, password });
      const { user: roUser } = await roRes.json();
      await sql`INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at)
        VALUES (${randomUUID()}, ${owner.id}, ${brandId}, 'owner', 1, NULL, ${now})`;
      await sql`INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at)
        VALUES (${randomUUID()}, ${roUser.id}, ${brandId}, 'read_only', 1, NULL, ${now})`;

      const adminRes = await registerTestAccount(adminCtx, { name: "Admin", email: adminEmail, password });
      const { user: adminUser } = await adminRes.json();
      await sql`INSERT INTO platform_account_role (user_id, role, updated_at)
        VALUES (${adminUser.id}, 'admin', ${now})
        ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role, updated_at = EXCLUDED.updated_at`;

      await registerTestAccount(outCtx, { name: "Out", email: outsiderEmail, password });

      for (const viewerCtx of [roCtx, adminCtx]) {
        await viewerCtx.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
        const viewerPage = await viewerCtx.newPage();
        await viewerPage.setViewportSize({ width: 375, height: 900 });
        await viewerPage.goto(detailPath);
        const viewerMain = viewerPage.getByRole("main");
        const section = viewerMain.getByRole("region", { name: copy["zh-CN"].completionRetestTitle, exact: true });
        await expect(section.getByText(pubUrl, { exact: true })).toBeVisible();
        await expect(section.getByText(copy["zh-CN"].badgeVerified, { exact: true })).toBeVisible();
        await expect(viewerMain.locator('button[type="submit"]')).toHaveCount(0);
        await expect(section.getByRole("link", { name: copy["zh-CN"].launchRetest, exact: true })).toHaveCount(0);
        await viewerPage.close();
      }

      const outApi = await outCtx.request.get(`/api/optimization/tasks/${taskId}`);
      expect(outApi.status()).toBe(404);
      const outPage = await outCtx.newPage();
      await outCtx.addCookies([{ name: "geo-locale", value: "zh-CN", url: baseURL }]);
      await outPage.goto(detailPath);
      await expect(outPage.getByRole("alert").filter({ hasText: copy["zh-CN"].missing })).toBeVisible();
      await expect(outPage.getByText(pubUrl, { exact: false })).toHaveCount(0);
      await outPage.close();
    } finally {
      await Promise.all([roCtx.close(), adminCtx.close(), outCtx.close()]);
    }
  } finally {
    try {
      await sql`delete from "user" where email in (${ownerEmail}, ${otherEmail}, ${readOnlyEmail}, ${adminEmail}, ${outsiderEmail})`;
    } finally {
      await sql.end();
    }
  }
});
