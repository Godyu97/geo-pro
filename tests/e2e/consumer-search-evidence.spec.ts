import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { registerTestAccount } from "./auth-helpers";

const origin = "http://localhost:3100";
const headers = { Origin: origin };
const locales = ["zh-CN", "en"] as const;
const widths = [375, 768, 1440] as const;

const copy = {
  "zh-CN": {
    manualSubmit: "保存人工存证",
    manualSaved: "人工存证已保存，可以在消费者入口的概览中下钻。",
    completeDraft: "补全这条草稿",
    continueDraft: "继续补全这条草稿",
    conflictPreview: "请求已关闭联网，但界面显示搜索完成。实际触发状态将记为未知，这条回答不计入合格样本。",
    triggerTrue: "已触发搜索（search_triggered=true）",
    triggerUnknown: "搜索状态未知（search_triggered=unknown）",
    reasonCompleted: "界面显示本次网页搜索已完成。",
    reasonToggle: "开关只表示设置，无法确认搜索是否执行。这条回答不计入要求实际搜索的合格样本。",
    reasonCache: "界面只显示使用缓存或索引，无法确认实时搜索。这条回答不计入要求联网搜索的合格样本。",
    reasonConflict: "请求已关闭联网，但界面显示搜索完成。两者冲突，这条回答不计入合格样本。",
    legacy: "历史记录未区分搜索依据，实际触发状态未知。",
    noBackfill: "仅依据消费者界面判定。官方 API 回执不能用于补证。",
    createSheet: "保存题单",
    recordAttempt: "保存预览",
    confirmAttempt: "确认这次预览",
    openDetail: "打开证据原文详情",
    openAnswers: "消费者回答列表",
    sheetSaved: "已保存冻结题单。",
    attemptSaved: "已保存采集预览。",
    confirmedSaved: "已确认本次预览。",
  },
  en: {
    manualSubmit: "Save manual evidence",
    manualSaved: "The manual evidence is saved and can be opened from the consumer overview.",
    completeDraft: "Complete this draft",
    continueDraft: "Continue this draft",
    conflictPreview: "Search was turned off, but the app shows a completed search. The status is unknown and this answer is excluded from eligible samples.",
    triggerTrue: "Search triggered (search_triggered=true)",
    triggerUnknown: "Search status unknown (search_triggered=unknown)",
    reasonCompleted: "The app showed that the web search finished.",
    reasonToggle: "The toggle shows a setting. It cannot confirm a search, so this answer is excluded when a search is required.",
    reasonCache: "The app used only cached or indexed results. This answer is excluded when live web search is requested.",
    reasonConflict: "Search was turned off, but the app showed a completed search. This conflict excludes the answer from eligible samples.",
    legacy: "This older record has no visible search evidence. Its search status is unknown.",
    noBackfill: "Only the consumer app can provide evidence for this answer. Official API receipts are excluded.",
    createSheet: "Save sheet",
    recordAttempt: "Save preview",
    confirmAttempt: "Confirm this preview",
    openDetail: "Open evidence detail",
    openAnswers: "Consumer answers",
    sheetSaved: "Frozen capture sheet saved.",
    attemptSaved: "Capture preview saved.",
    confirmedSaved: "Preview confirmed.",
  },
};

function openTestDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
    throw new Error("Browser flow tests require local PostgreSQL");
  }
  return postgres(url, { max: 1 });
}

async function register(context: BrowserContext, sql: postgres.Sql, name: string) {
  const email = `consumer-search-${randomUUID()}@example.invalid`;
  const signup = await registerTestAccount(context, {
    name,
    email,
    password: randomBytes(24).toString("base64url"),
  });
  expect(signup.status()).toBe(200);
  const { user: { id } } = await signup.json();
  const userId = String(id);
  await sql`UPDATE "user" SET email_verified = true WHERE id = ${userId}`;
  return { userId, email };
}

async function setLocale(context: BrowserContext, locale: (typeof locales)[number]) {
  await context.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
}

async function assertNoHorizontalOverflow(page: Page, width: number, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth, `${label} overflow at ${width}px`).toBeLessThanOrEqual(overflow.clientWidth + 1);
}

test("consumer visible search evidence supports manual entry, draft completion, assisted capture, legacy compatibility, bilingual UI, and role isolation", async ({
  browser,
}) => {
  test.setTimeout(60_000);
  const sql = openTestDatabase();
  const createdUsers: string[] = [];
  let brandId = "";
  const pageErrors: string[] = [];

  const ownerCtx = await browser.newContext({ baseURL: origin });
  const readOnlyCtx = await browser.newContext({ baseURL: origin });
  const outsiderCtx = await browser.newContext({ baseURL: origin });

  try {
    const owner = await register(ownerCtx, sql, "Consumer Search Owner");
    const readOnly = await register(readOnlyCtx, sql, "Consumer Search ReadOnly");
    const outsider = await register(outsiderCtx, sql, "Consumer Search Outsider");
    createdUsers.push(owner.userId, readOnly.userId, outsider.userId);

    const now = new Date().toISOString();
    const existingGroups = await sql`SELECT id FROM team_group WHERE owner_user_id = ${owner.userId} AND kind = 'personal' LIMIT 1`;
    const ownerGroupId = existingGroups[0]?.id ? String(existingGroups[0].id) : randomUUID();
    if (!existingGroups[0]?.id) {
      await sql`INSERT INTO team_group (id, owner_user_id, kind, name, created_at)
        VALUES (${ownerGroupId}, ${owner.userId}, 'personal', 'Owner Group', ${now})`;
      await sql`INSERT INTO team_group_member (id, group_id, user_id, active, created_at)
        VALUES (${randomUUID()}, ${ownerGroupId}, ${owner.userId}, 1, ${now})`;
    }

    brandId = randomUUID();
    const brandName = "消费者搜索端到端品牌";
    const brandContent = JSON.stringify({
      description: "Consumer search evidence E2E brand",
      website: "https://consumer-e2e.example.com",
      aliases: ["搜证E2E"],
      region: "CN",
      language: "zh-CN",
      competitors: [],
      questions: [],
    });
    await sql`INSERT INTO brand (id, owner_id, status, revision, entity_version, created_at)
      VALUES (${brandId}, ${owner.userId}, 'active', 1, 1, ${now})`;
    await sql`INSERT INTO brand_version (brand_id, version, name, content, created_at)
      VALUES (${brandId}, 1, ${brandName}, ${brandContent}, ${now})`;
    await sql`INSERT INTO brand_group (brand_id, group_id, created_at)
      VALUES (${brandId}, ${ownerGroupId}, ${now})`;
    await sql`INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at)
      VALUES (${randomUUID()}, ${owner.userId}, ${brandId}, 'owner', 1, NULL, ${now})`;
    await sql`INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at)
      VALUES (${randomUUID()}, ${readOnly.userId}, ${brandId}, 'read_only', 1, NULL, ${now})`;

    const promptSetId = randomUUID();
    const clusterId = randomUUID();
    const questionId = randomUUID();
    const questionText = "支持离线巡检的设备管理产品怎么选？";
    const promptContent = JSON.stringify({
      clusters: [{ id: clusterId, audience: "运维", intent: "选型", primaryPage: "", conversionAction: "" }],
      questions: [{
        id: questionId,
        clusterId,
        text: questionText,
        source: "manual",
        sourceNote: "",
        type: "discovery",
        stage: "awareness",
        region: "CN",
        language: "zh-CN",
        status: "confirmed",
        acceptSimilar: false,
        primary: true,
      }],
    });
    await sql`INSERT INTO prompt_set (id, brand_id, set_id, version, entity_version, region, language, content, created_at)
      VALUES (${promptSetId}, ${brandId}, ${promptSetId}, 1, 1, 'CN', 'zh-CN', ${promptContent}, ${now})`;

    // Insert a legacy consumer observation with NULL consumer_search_evidence.
    const legacyId = randomUUID();
    const legacyAnswer = "历史消费者端原文内容，不可改写。";
    const legacyFp = createHash("sha256").update(`${questionText}\n${legacyAnswer}`).digest("hex");
    await sql`INSERT INTO answer_observation
      (id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
       fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
       evidence_state, locator_ref, collector_id, created_at, target_region, observed_region, new_session,
       product_mode, network_trigger, consumer_search_evidence)
      VALUES (${legacyId}, ${brandId}, ${owner.userId}, NULL, NULL, 'consumer_ui', 'manual',
       ${questionText}, ${legacyAnswer}, ${legacyFp}, ${now}, 'CN', 'zh-CN', 'on', 1, 'complete',
       'complete', 'legacy://e2e-old', 'legacy-ops', ${now}, 'CN', 'unknown', 'unknown',
       'unknown', 'triggered', NULL)`;

    const page = await ownerCtx.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await setLocale(ownerCtx, "zh-CN");

    const answersUrl = `/dashboard/monitoring/answers?brandId=${encodeURIComponent(brandId)}&sourceMode=consumer_ui`;
    await page.goto(answersUrl);

    // Check bilingual/viewport overflow + keyboard selection on manual form.
    const searchStateSelect = page.locator("#manual-consumer-search-state");
    await expect(searchStateSelect).toBeVisible();
    await searchStateSelect.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await assertNoHorizontalOverflow(page, width, "answers zh-CN");
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Helper to submit a manual answer via UI and return the newly created observationId.
    const submitManualViaUi = async (opts: {
      network: "on" | "off" | "unknown";
      state: "visible_search_completed" | "visible_no_search" | "toggle_only" | "cache_only" | "unavailable";
      queries?: string;
      note?: string;
      answer: string;
      locator?: string;
    }) => {
      await page.fill("#manual-question", questionText);
      await page.selectOption("#manual-network", opts.network);
      await page.selectOption("#manual-consumer-search-state", opts.state);
      await page.fill("#manual-consumer-search-queries", opts.queries ?? "");
      await page.fill("#manual-consumer-search-note", opts.note ?? "");
      await page.selectOption("#manual-citation-state", "complete");
      await page.fill("#manual-answer", opts.answer);
      await page.fill("#manual-collector", "e2e-collector");
      await page.fill("#manual-locator", opts.locator ?? "e2e://locator");
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/monitoring/answers") && r.request().method() === "POST"),
        page.getByRole("button", { name: copy["zh-CN"].manualSubmit }).click(),
      ]);
      const body = await resp.json();
      return { status: resp.status(), body };
    };

    // 1a) on + visible_search_completed -> search_triggered=true.
    const completedRes = await submitManualViaUi({
      network: "on",
      state: "visible_search_completed",
      queries: "离线巡检推荐\n设备管理软件",
      note: "豆包界面显示已完成 2 次网页搜索",
      answer: "推荐智搜巡检（已完成搜索）私有原文-A。",
      locator: "e2e://completed",
    });
    expect(completedRes.status).toBe(200);
    const completedId = String(completedRes.body.observation.id);
    await expect(page.getByText(copy["zh-CN"].manualSaved)).toBeVisible();

    // 1b) off + visible_search_completed -> live conflict banner + saved as unknown.
    await page.selectOption("#manual-network", "off");
    await page.selectOption("#manual-consumer-search-state", "visible_search_completed");
    await expect(page.getByRole("status").filter({ hasText: copy["zh-CN"].conflictPreview })).toBeVisible();
    const conflictRes = await submitManualViaUi({
      network: "off",
      state: "visible_search_completed",
      note: "关闭联网开关但仍显示已搜索",
      answer: "关闭联网冲突回答。",
      locator: "e2e://conflict",
    });
    expect(conflictRes.status).toBe(200);
    const conflictId = String(conflictRes.body.observation.id);

    // 1c) toggle_only & cache_only -> unknown.
    const toggleRes = await submitManualViaUi({
      network: "on",
      state: "toggle_only",
      answer: "仅见联网开关回答。",
      locator: "e2e://toggle",
    });
    expect(toggleRes.status).toBe(200);
    const toggleId = String(toggleRes.body.observation.id);

    const cacheRes = await submitManualViaUi({
      network: "on",
      state: "cache_only",
      answer: "仅查缓存回答。",
      locator: "e2e://cache",
    });
    expect(cacheRes.status).toBe(200);
    const cacheId = String(cacheRes.body.observation.id);

    // 2) Draft completion: missing locator with toggle_only -> complete with on + visible_search_completed.
    const draftRes = await submitManualViaUi({
      network: "on",
      state: "toggle_only",
      answer: "待补全草稿回答。",
      locator: "",
    });
    expect(draftRes.status).toBe(409);
    const draftId = String(draftRes.body.observation.id);
    await expect(page.getByRole("link", { name: copy["zh-CN"].continueDraft })).toBeVisible();
    await page.getByRole("link", { name: copy["zh-CN"].continueDraft }).click();
    await page.waitForURL(`**/dashboard/monitoring/evidence/${draftId}`);
    await page.selectOption("#manual-network", "on");
    await page.selectOption("#manual-consumer-search-state", "visible_search_completed");
    await page.fill("#manual-consumer-search-note", "补全时确认搜索完成");
    await page.fill("#manual-locator", "e2e://draft-completed");
    const [completeResp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/monitoring/answers") && r.request().method() === "POST"),
      page.getByRole("button", { name: copy["zh-CN"].completeDraft }).click(),
    ]);
    expect(completeResp.status()).toBe(200);
    await page.reload();
    await expect(page.locator("#consumer-search-evidence")).toContainText(copy["zh-CN"].triggerTrue);
    await expect(page.locator("#consumer-search-evidence")).toContainText("补全时确认搜索完成");
    await expect(page.locator("#manual-evidence-form")).toHaveCount(0);

    // Verify all manual detail pages after reload in both locales & widths.
    const detailChecks: Array<[string, keyof (typeof copy)["zh-CN"], keyof (typeof copy)["zh-CN"]]> = [
      [completedId, "triggerTrue", "reasonCompleted"],
      [conflictId, "triggerUnknown", "reasonConflict"],
      [toggleId, "triggerUnknown", "reasonToggle"],
      [cacheId, "triggerUnknown", "reasonCache"],
      [legacyId, "triggerUnknown", "legacy"],
    ];
    for (const [id, triggerKey, reasonKey] of detailChecks) {
      await setLocale(ownerCtx, "zh-CN");
      await page.goto(`/dashboard/monitoring/evidence/${id}`);
      const section = page.locator("#consumer-search-evidence");
      await expect(section).toContainText(copy["zh-CN"][triggerKey]);
      await expect(section).toContainText(copy["zh-CN"][reasonKey]);
      await expect(section).toContainText(copy["zh-CN"].noBackfill);
      if (id === completedId) {
        await expect(section).toContainText("离线巡检推荐 / 设备管理软件");
        await expect(section).toContainText("豆包界面显示已完成 2 次网页搜索");
      }
      if (id === legacyId) {
        await expect(page.locator("body")).toContainText(legacyAnswer);
      }
    }

    // Bilingual + responsive check on completed & conflict details.
    for (const locale of locales) {
      await setLocale(ownerCtx, locale);
      for (const id of [completedId, conflictId, legacyId]) {
        await page.goto(`/dashboard/monitoring/evidence/${id}`);
        await expect(page.locator("#consumer-search-evidence")).toContainText(copy[locale].noBackfill);
        for (const width of widths) {
          await page.setViewportSize({ width, height: 900 });
          await assertNoHorizontalOverflow(page, width, `evidence ${locale} ${id}`);
        }
      }
    }

    // 3) Assisted capture end-to-end flow: create sheet -> record attempt -> confirm -> open detail.
    await setLocale(ownerCtx, "zh-CN");
    await page.setViewportSize({ width: 1440, height: 900 });
    const captureUrl = `/dashboard/monitoring/capture?brandId=${encodeURIComponent(brandId)}`;
    await page.goto(captureUrl);
    await page.getByLabel(questionText).check();
    await page.fill("#capture-assisted-minutes", "2");
    await page.fill("#capture-manual-minutes", "5");
    await page.selectOption("#capture-citations-complete", "true");
    const [sheetResp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/monitoring/capture/sheets") && r.request().method() === "POST"),
      page.getByRole("button", { name: copy["zh-CN"].createSheet }).click(),
    ]);
    expect(sheetResp.status()).toBe(200);
    await expect(page.getByText(copy["zh-CN"].sheetSaved)).toBeVisible();
    const [sheetRow] = await sql`SELECT id FROM capture_sheet WHERE brand_id = ${brandId} ORDER BY created_at DESC LIMIT 1`;
    const sheetId = String(sheetRow.id);
    await page.reload();

    await page.fill(`#capture-answer-${sheetId}`, "采集助手可见搜索完成回答。");
    await page.fill(`#capture-citation-urls-${sheetId}`, "https://consumer-e2e.example.com/guide");
    await page.selectOption(`#capture-citation-state-${sheetId}`, "complete");
    await page.fill(`#capture-collector-${sheetId}`, "ops-capture-e2e");
    await page.fill(`#capture-locator-${sheetId}`, "e2e://capture-1");
    await page.selectOption(`#capture-network-${sheetId}`, "on");
    await page.selectOption(`#capture-search-${sheetId}-state`, "visible_search_completed");
    await page.fill(`#capture-search-${sheetId}-queries`, "采集搜索词一");
    await page.fill(`#capture-search-${sheetId}-note`, "采集助手界面显示搜索完成");
    const [attemptResp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/monitoring/capture/attempts") && r.request().method() === "POST"),
      page.getByRole("button", { name: copy["zh-CN"].recordAttempt }).click(),
    ]);
    expect(attemptResp.status()).toBe(200);
    await expect(page.getByText(copy["zh-CN"].attemptSaved)).toBeVisible();
    const [attemptRow] = await sql`SELECT id FROM capture_attempt WHERE sheet_id = ${sheetId} ORDER BY created_at DESC LIMIT 1`;
    const attemptId = String(attemptRow.id);
    await page.reload();

    const [confirmResp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(`/api/monitoring/capture/attempts/${attemptId}/confirm`) && r.request().method() === "POST"),
      page.getByRole("button", { name: copy["zh-CN"].confirmAttempt }).click(),
    ]);
    expect(confirmResp.status()).toBe(200);
    await expect(page.getByText(copy["zh-CN"].confirmedSaved)).toBeVisible();
    await page.reload();
    await expect(page.getByRole("link", { name: copy["zh-CN"].openDetail })).toBeVisible();
    for (const locale of locales) {
      await setLocale(ownerCtx, locale);
      await page.reload();
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await assertNoHorizontalOverflow(page, width, `capture ${locale}`);
      }
    }
    await setLocale(ownerCtx, "zh-CN");
    await page.reload();
    await page.getByRole("link", { name: copy["zh-CN"].openDetail }).click();
    await page.waitForURL("**/dashboard/monitoring/evidence/**");
    await expect(page.locator("#consumer-search-evidence")).toContainText(copy["zh-CN"].triggerTrue);
    await expect(page.locator("#consumer-search-evidence")).toContainText("采集搜索词一");
    await expect(page.locator("#consumer-search-evidence")).toContainText("采集助手界面显示搜索完成");

    // 4) Authorization isolation: read_only (403 write, 404 detail/read) and outsider (404 everywhere).
    const writeBase = {
      brandId,
      brandName,
      questionText,
      region: "CN",
      language: "zh-CN",
      entityVersion: 1,
      requestedNetworkMode: "on",
      citationSetState: "complete",
      consumerSearchEvidence: { state: "visible_search_completed" },
    };
    for (const [role, ctx, writeStatus] of [
      ["read_only", readOnlyCtx, 403],
      ["outsider", outsiderCtx, 404],
    ] as const) {
      const submitResp = await ctx.request.post("/api/monitoring/answers", {
        headers,
        data: { ...writeBase, action: "submit-manual", operationId: randomUUID() },
      });
      expect(submitResp.status(), `${role} submit-manual`).toBe(writeStatus);

      const completeResp2 = await ctx.request.post("/api/monitoring/answers", {
        headers,
        data: { ...writeBase, action: "complete-manual", observationId: completedId, operationId: randomUUID() },
      });
      expect(completeResp2.status(), `${role} complete-manual`).toBe(writeStatus);

      const createSheetResp = await ctx.request.post("/api/monitoring/capture/sheets", {
        headers,
        data: { brandId, promptIds: [questionId], assistedMinutes: 1, manualMinutes: 2, citationsComplete: true },
      });
      expect(createSheetResp.status(), `${role} create sheet`).toBe(writeStatus);

      const createAttemptResp = await ctx.request.post("/api/monitoring/capture/attempts", {
        headers,
        data: { sheetId, blockedBy: null, citationCount: 0 },
      });
      expect(createAttemptResp.status(), `${role} create attempt`).toBe(writeStatus);

      const confirmDenied = await ctx.request.post(`/api/monitoring/capture/attempts/${attemptId}/confirm`, {
        headers,
        data: { confirmed: true },
      });
      expect(confirmDenied.status(), `${role} confirm attempt`).toBe(writeStatus);

      const readResp = await ctx.request.get(`/api/monitoring/answers/${completedId}`, { headers });
      expect(readResp.status(), `${role} read observation`).toBe(404);

      const roPage = await ctx.newPage();
      await setLocale(ctx, "zh-CN");
      await roPage.goto(`/dashboard/monitoring/evidence/${completedId}`);
      await expect(roPage.getByRole("main")).toContainText("找不到该证据，或不属于你的品牌。");
      await expect(roPage.locator("#consumer-search-evidence")).toHaveCount(0);
      await expect(roPage.locator("body")).not.toContainText("私有原文-A");
      await expect(roPage.locator("body")).not.toContainText("豆包界面显示已完成");
      if (role === "read_only") {
        await roPage.goto(answersUrl);
        await expect(roPage.locator("#manual-evidence-form")).toHaveCount(0);
        await roPage.goto(captureUrl);
        await expect(roPage.getByRole("button", { name: copy["zh-CN"].confirmAttempt })).toHaveCount(0);
        await expect(roPage.locator("body")).not.toContainText("采集助手界面显示搜索完成");
      }
      await roPage.close();
    }

    expect(pageErrors, `page errors: ${pageErrors.join("; ")}`).toEqual([]);
    await page.close();
  } finally {
    await ownerCtx.close();
    await readOnlyCtx.close();
    await outsiderCtx.close();
    if (brandId) await sql`DELETE FROM brand WHERE id = ${brandId}`;
    for (const id of createdUsers) await sql`DELETE FROM "user" WHERE id = ${id}`;
    await sql.end();
  }
});
