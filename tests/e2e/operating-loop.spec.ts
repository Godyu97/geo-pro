import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import postgres from "postgres";
import { registerTestAccount } from "./auth-helpers";
import { publishedRetentionVersion } from "./retention-version";

const origin = "http://localhost:3100";
const headers = { Origin: origin };
const locales = ["zh-CN", "en"] as const;
const widths = [375, 768, 1440] as const;

const RAW_ANSWER_SECRET = "E2E_RAW_ANSWER_SECRET_336";
const RAW_CONTENT_SECRET = "E2E_RAW_CONTENT_SECRET_336";

const copy = {
  "zh-CN": {
    title: "28 天经营闭环进度",
    completed: "28 天闭环已完成",
    incomplete: "28 天闭环未完成",
    missingPub: "尚缺已核验发布",
    gradePublic: "公开核验",
    readOnly: "只读视图",
    blockersTitle: "当前阻塞项清单",
    reconciliation: "待核对费用槽位：1 个",
    unverifiedPub: "待核验或异常发布记录：1 条",
    approvedNoPub: "已批准但尚缺已核验发布的稿件：1 版",
    dueD7: "到期未复测 D+7 待办：1 项",
    expiredFact: "已过期事实：1 条",
    notFound: "找不到这个页面",
  },
  en: {
    title: "28-Day Operating Loop Progress",
    completed: "28-day loop completed",
    incomplete: "28-day loop incomplete",
    missingPub: "Missing verified publication",
    gradePublic: "Public verification",
    readOnly: "Read-only",
    blockersTitle: "Active Blockers",
    reconciliation: "Pending cost reconciliation slots: 1",
    unverifiedPub: "Unverified or anomalous publications: 1",
    approvedNoPub: "Approved drafts missing verified publication: 1",
    dueD7: "Due D+7 retest to-dos: 1",
    expiredFact: "Expired facts: 1",
    notFound: "Page not found",
  },
} as const;

function openTestDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
    throw new Error("Browser flow tests require local PostgreSQL");
  }
  return postgres(url, { max: 1 });
}

function fp(seed: string = randomUUID()) {
  return createHash("sha256").update(seed).digest("hex");
}

async function register(context: BrowserContext, sql: postgres.Sql, name: string, platformRole: "user" | "admin" = "user") {
  const email = `operating-loop-${randomUUID()}@example.invalid`;
  const signup = await registerTestAccount(context, {
    name,
    email,
    password: randomBytes(24).toString("base64url"),
  });
  expect(signup.status()).toBe(200);
  const { user: { id } } = await signup.json();
  const userId = String(id);
  await sql`UPDATE "user" SET email_verified = true WHERE id = ${userId}`;
  if (platformRole === "admin") {
    await sql`INSERT INTO platform_account_role (user_id, role, updated_at)
              VALUES (${userId}, 'admin', ${new Date().toISOString()})
              ON CONFLICT (user_id) DO UPDATE SET role = 'admin'`;
  }
  return { userId, email };
}

async function createBrand(context: BrowserContext, actorId: string, name: string) {
  const res = await context.request.post("/api/brands", {
    headers,
    data: {
      action: "submit",
      actorId,
      operationId: randomUUID(),
      target: null,
      expectedDraft: null,
      acceptedPolicyVersion: publishedRetentionVersion(),
      fields: {
        name,
        description: "隔离 E2E 验收品牌，用于 28 天经营闭环进度卡测试。",
        website: "https://loop-e2e.example.com",
        aliases: [],
        region: "CN",
        language: "zh-CN",
        competitors: [],
        questions: [],
      },
    },
  });
  expect(res.status()).toBe(200);
  const { id } = await res.json();
  return String(id);
}

async function seedBrandChain(sql: postgres.Sql, ownerId: string, brandId: string, mode: "incomplete_with_blockers" | "complete_public") {
  const nowMs = Date.now();
  const earlier = new Date(nowMs - 4 * 24 * 60 * 60 * 1000).toISOString();
  const later = new Date(nowMs - 1 * 24 * 60 * 60 * 1000).toISOString();

  const promptSetId = randomUUID();
  const clusterId = randomUUID();
  const content = JSON.stringify({
    clusters: [{
      id: clusterId,
      audience: "企业采购负责人",
      intent: "品牌选型",
      primaryPage: "https://loop-e2e.example.com/guide",
      conversionAction: "预约演示",
    }],
    questions: [1, 2, 3].map((idx) => ({
      id: randomUUID(),
      clusterId,
      text: `购买问题 ${idx} 应该如何选择？`,
      source: "manual",
      sourceNote: "",
      type: "discovery",
      stage: "consider",
      region: "CN",
      language: "zh-CN",
      status: "confirmed",
      acceptSimilar: false,
      primary: true,
    })),
  });
  await sql`INSERT INTO prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
            VALUES (${brandId}, ${promptSetId}, ${randomUUID()}, 1, 1, 'CN', 'zh-CN', ${content}, ${earlier})`;

  await sql`INSERT INTO sampling_protocol (
              id, protocol_id, brand_id, owner_id, version, new_session_required, search_policy,
              search_required, target_region, timezone, status, fingerprint, operation_id, created_at
            ) VALUES (
              ${randomUUID()}, ${randomUUID()}, ${brandId}, ${ownerId}, 1, 0, 'off',
              0, 'CN', 'Asia/Shanghai', 'frozen', ${fp()}, ${randomUUID()}, ${earlier}
            )`;

  const runId = randomUUID();
  const slotId = randomUUID();
  const attemptId = randomUUID();
  await sql`INSERT INTO monitoring_run (
              id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
              repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
              search_policy, requested_network_mode, currency, upper_minor, estimate_high_minor,
              customer_payable_minor, status, sampling_complete, created_at
            ) VALUES (
              ${runId}, ${brandId}, ${ownerId}, ${randomUUID()}, ${fp()}, 'model_api', ${promptSetId}, 1,
              1, 1, 1, 1, 1, 'CN', 'zh-CN',
              'off', 'off', 'CNY', 10, 10, 0, 'succeeded', 1, ${earlier}
            )`;
  await sql`INSERT INTO monitoring_slot (
              id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
              repeat_index, reservation_id, status, created_at, adopted_attempt_id, late
            ) VALUES (
              ${slotId}, ${runId}, ${brandId}, ${randomUUID()}, 1, 'chan-e2e', 1, 1, NULL, 'succeeded', ${earlier}, ${attemptId}, 0
            )`;
  await sql`INSERT INTO monitoring_attempt (
              id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition,
              raw_text, currency, upper_minor, actual_minor, cost_state, late, created_at
            ) VALUES (
              ${attemptId}, ${slotId}, ${runId}, ${brandId}, 'sampling', 1, 'official_api', 0, 'adopted',
              ${RAW_ANSWER_SECRET}, 'CNY', 10, 1, 'known', 0, ${earlier}
            )`;

  const obsId = randomUUID();
  await sql`INSERT INTO answer_observation (
              id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
              fingerprint, captured_at, region, language, requested_network_mode, entity_version,
              citation_set_state, evidence_state, created_at, target_region, observed_region, new_session,
              product_mode, network_trigger
            ) VALUES (
              ${obsId}, ${brandId}, ${ownerId}, ${slotId}, ${attemptId}, 'model_api', 'official_api', '购买问题测试', ${RAW_ANSWER_SECRET},
              ${fp()}, ${earlier}, 'CN', 'zh-CN', 'off', 1,
              'complete', 'complete', ${earlier}, 'CN', 'unknown', 'true', 'true', 'not_triggered'
            )`;

  const findingId = randomUUID();
  const taskId = randomUUID();
  const briefId = randomUUID();
  const briefVersionId = randomUUID();
  const batchId = randomUUID();
  const unitId = randomUUID();
  const versionId = randomUUID();
  const approvalId = randomUUID();

  await sql`INSERT INTO optimization_finding (
              id, brand_id, owner_id, gap_type, question_cluster, target_page, observation_id,
              evidence_summary, problem_statement, hypothesis, assumption_level, steps_json,
              completion_criteria, retest_method, business_importance, estimated_effort,
              verified_evidence, privacy_risk, created_at
            ) VALUES (
              ${findingId}, ${brandId}, ${ownerId}, 'key_content_missing', 'buying', 'https://loop-e2e.example.com/guide', ${obsId},
              'summary', 'problem', 'hypothesis', 'verified', '[]', 'criteria', 'retest', 2, 2, 1, 0, ${earlier}
            )`;
  await sql`INSERT INTO optimization_task (
              id, brand_id, owner_id, primary_finding_id, gap_type, question_cluster, target_page,
              title, status, priority_bucket, created_at, updated_at
            ) VALUES (
              ${taskId}, ${brandId}, ${ownerId}, ${findingId}, 'key_content_missing', 'buying', 'https://loop-e2e.example.com/guide',
              '补全购买指南', 'doing', 'urgent', ${earlier}, ${earlier}
            )`;
  await sql`INSERT INTO content_brief (id, brand_id, owner_id, optimization_task_id, status, created_at, updated_at)
            VALUES (${briefId}, ${brandId}, ${ownerId}, ${taskId}, 'confirmed', ${earlier}, ${earlier})`;
  await sql`INSERT INTO content_brief_version (
              id, brief_id, brand_id, revision, audience, target_gap, applicable_boundary, primary_page,
              conversion_action, template_kind, title_candidates_json, fact_version_ids_json, confirmed_at, created_at
            ) VALUES (
              ${briefVersionId}, ${briefId}, ${brandId}, 1, 'buyer', 'gap', 'boundary', 'https://loop-e2e.example.com/guide',
              'contact', 'fact_faq', '["Title"]', '[]', ${earlier}, ${earlier}
            )`;
  await sql`INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at)
            VALUES (${batchId}, ${brandId}, ${ownerId}, 'completed', ${randomUUID()}, '{}', ${earlier}, ${earlier})`;
  await sql`INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, content_version_id, created_at, updated_at)
            VALUES (${unitId}, ${batchId}, ${briefId}, ${brandId}, 'succeeded', 1, ${versionId}, ${earlier}, ${earlier})`;
  await sql`INSERT INTO content_version (
              id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id, template_kind, title,
              body_markdown, claims_json, status, fingerprint, created_at, updated_at
            ) VALUES (
              ${versionId}, ${brandId}, ${ownerId}, ${briefId}, ${briefVersionId}, ${unitId}, 'fact_faq', '购买指南',
              ${RAW_CONTENT_SECRET}, '[]', 'approved', ${fp(versionId)}, ${earlier}, ${earlier}
            )`;
  await sql`INSERT INTO content_approval (
              id, brand_id, owner_id, content_version_id, content_fingerprint, fact_version_ids_json,
              decision, actor_id, created_at
            ) VALUES (
              ${approvalId}, ${brandId}, ${ownerId}, ${versionId}, ${fp(versionId)}, '[]', 'approved', ${ownerId}, ${earlier}
            )`;

  if (mode === "incomplete_with_blockers") {
    // Add 1 reconciliation_required slot.
    const recRunId = randomUUID();
    await sql`INSERT INTO monitoring_run (
                id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
                repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
                search_policy, requested_network_mode, currency, upper_minor, estimate_high_minor,
                customer_payable_minor, status, sampling_complete, created_at
              ) VALUES (
                ${recRunId}, ${brandId}, ${ownerId}, ${randomUUID()}, ${fp()}, 'model_api', ${promptSetId}, 1,
                1, 1, 1, 1, 1, 'CN', 'zh-CN',
                'off', 'off', 'CNY', 10, 10, 0, 'partial', 1, ${earlier}
              )`;
    await sql`INSERT INTO monitoring_slot (
                id, run_id, brand_id, question_id, natural_question, channel_id, channel_version,
                repeat_index, reservation_id, status, created_at, adopted_attempt_id, late
              ) VALUES (
                ${randomUUID()}, ${recRunId}, ${brandId}, ${randomUUID()}, 1, 'chan-e2e', 1, 1, NULL, 'reconciliation_required', ${earlier}, NULL, 0
              )`;

    // Submitted (unverified) publication.
    await sql`INSERT INTO content_publication (
                id, brand_id, owner_id, content_version_id, approval_id, content_fingerprint, target_account,
                page_url, publisher_id, claimed_published_at, channel_declaration, status, effective_at,
                evidence_grade, operation_id, created_at, updated_at
              ) VALUES (
                ${randomUUID()}, ${brandId}, ${ownerId}, ${versionId}, ${approvalId}, ${fp(versionId)}, 'official',
                'https://loop-e2e.example.com/guide', ${ownerId}, ${earlier}, 'self', 'submitted', NULL,
                NULL, ${randomUUID()}, ${earlier}, ${earlier}
              )`;

    // Due D+7 todo.
    const retestId = randomUUID();
    await sql`INSERT INTO report_retest (
                id, brand_id, owner_id, kind, status, intent, track, timezone, entity_version,
                operation_id, created_at, updated_at
              ) VALUES (
                ${retestId}, ${brandId}, ${ownerId}, 'diagnostic', 'due', 'diagnostic', 'model_api',
                'Asia/Shanghai', 1, ${randomUUID()}, ${earlier}, ${earlier}
              )`;
    await sql`INSERT INTO report_todo (
                id, brand_id, owner_id, retest_id, kind, status, due_at, progress_json, auto_charge, created_at, updated_at
              ) VALUES (
                ${randomUUID()}, ${brandId}, ${ownerId}, ${retestId}, 'd7_reminder', 'due', ${earlier}, '{}', 0, ${earlier}, ${earlier}
              )`;

    // Expired approved fact.
    const expiredContent = JSON.stringify({
      category: "price",
      title: "过期价格说明",
      claim: "历史报价已过期",
      sourceType: "material",
      sourceReference: "doc",
      sourceLocator: "p1",
      sourceExcerpt: "excerpt",
      sourceDate: "2026-01-01",
      permission: "public",
      validity: "dated",
      validThrough: "2026-02-01",
      pasteId: null,
      pasteSpan: null,
    });
    await sql`INSERT INTO brand_fact_version (
                brand_id, id, fact_id, version, entity_version, revision, state, content, created_at, confirmed_by, confirmed_at
              ) VALUES (
                ${brandId}, ${randomUUID()}, ${randomUUID()}, 1, 1, 1, 'approved', ${expiredContent}, ${earlier}, ${ownerId}, ${earlier}
              )`;
    return;
  }

  // complete_public: add verified_public publication + comparable business_loop snapshot + ignored demo observation.
  const pubId = randomUUID();
  await sql`INSERT INTO content_publication (
              id, brand_id, owner_id, content_version_id, approval_id, content_fingerprint, target_account,
              page_url, publisher_id, claimed_published_at, channel_declaration, status, effective_at,
              evidence_grade, operation_id, created_at, updated_at
            ) VALUES (
              ${pubId}, ${brandId}, ${ownerId}, ${versionId}, ${approvalId}, ${fp(versionId)}, 'official',
              'https://loop-e2e.example.com/guide', ${ownerId}, ${earlier}, 'self', 'verified_public', ${earlier},
              'public', ${randomUUID()}, ${earlier}, ${earlier}
            )`;
  const retestId = randomUUID();
  await sql`INSERT INTO report_retest (
              id, brand_id, owner_id, kind, status, intent, track, timezone, entity_version,
              publication_id, effective_at, operation_id, created_at, updated_at
            ) VALUES (
              ${retestId}, ${brandId}, ${ownerId}, 'exploratory', 'completed', 'business_loop', 'model_api',
              'Asia/Shanghai', 1, ${pubId}, ${earlier}, ${randomUUID()}, ${later}, ${later}
            )`;
  await sql`INSERT INTO report_snapshot (
              id, brand_id, owner_id, retest_id, status, grade, intent, loop_completed, entity_version,
              timezone, locale, source_missing, json_bytes, html_bytes, json_sha256, html_sha256,
              operation_id, created_at
            ) VALUES (
              ${randomUUID()}, ${brandId}, ${ownerId}, ${retestId}, 'created', 'exploratory', 'business_loop',
              1, 1, 'Asia/Shanghai', 'zh-CN', 0, '{}', '<html></html>', ${fp("json")}, ${fp("html")}, ${randomUUID()}, ${later}
            )`;
  await sql`INSERT INTO demo_observation (
              id, brand_id, owner_id, question_text, answer_text, is_demo, operation_id, created_at
            ) VALUES (
              ${randomUUID()}, ${brandId}, ${ownerId}, '演示问题', '演示回答', 1, ${randomUUID()}, ${later}
            )`;
}

async function assertNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth, `${label} horizontal overflow`).toBeLessThanOrEqual(overflow.clientWidth);
}

test("operating loop card renders real progress, blockers, grades, and role isolation across viewports and locales", async ({ browser }) => {
  test.setTimeout(180_000);
  const sql = openTestDatabase();
  const contexts: BrowserContext[] = [];
  const users: Array<{ userId: string; email: string }> = [];
  const pageErrors: string[] = [];

  try {
    const newCtx = async () => {
      const ctx = await browser.newContext({ baseURL: origin });
      contexts.push(ctx);
      return ctx;
    };

    const [owner1Ctx, owner2Ctx, readonlyCtx, adminCtx, outsiderCtx] = await Promise.all([
      newCtx(), newCtx(), newCtx(), newCtx(), newCtx(),
    ]);

    const owner1 = await register(owner1Ctx, sql, "Loop Owner Incomplete");
    const owner2 = await register(owner2Ctx, sql, "Loop Owner Complete");
    const readonlyUser = await register(readonlyCtx, sql, "Loop ReadOnly");
    const adminUser = await register(adminCtx, sql, "Loop Cross Admin", "admin");
    const outsiderUser = await register(outsiderCtx, sql, "Loop Outsider");
    users.push(owner1, owner2, readonlyUser, adminUser, outsiderUser);

    const incompleteBrandId = await createBrand(owner1Ctx, owner1.userId, "闭环未完成品牌");
    const completeBrandId = await createBrand(owner2Ctx, owner2.userId, "闭环已完成品牌");
    (owner1 as { userId: string; email: string; brandId?: string }).brandId = incompleteBrandId;
    (owner2 as { userId: string; email: string; brandId?: string }).brandId = completeBrandId;

    await seedBrandChain(sql, owner1.userId, incompleteBrandId, "incomplete_with_blockers");
    await seedBrandChain(sql, owner2.userId, completeBrandId, "complete_public");

    // Grant owner (matches grantBrandMember invariant) + readonly access to completeBrandId.
    const nowIso = new Date().toISOString();
    await sql`INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at, revoked_at)
              VALUES
                (${randomUUID()}, ${owner2.userId}, ${completeBrandId}, 'owner', 1, NULL, ${nowIso}, NULL),
                (${randomUUID()}, ${readonlyUser.userId}, ${completeBrandId}, 'read_only', 1, NULL, ${nowIso}, NULL)`;

    // 1. Incomplete brand with approved draft + no verified pub + real blockers.
    const p1 = await owner1Ctx.newPage();
    p1.on("pageerror", (err) => pageErrors.push(err.message));

    for (const locale of locales) {
      await owner1Ctx.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      const c = copy[locale];
      for (const path of [`/dashboard?brandId=${incompleteBrandId}`, `/dashboard/brands/${incompleteBrandId}`]) {
        for (const width of widths) {
          await p1.setViewportSize({ width, height: 800 });
          const res = await p1.goto(path, { waitUntil: "networkidle" });
          expect(res?.status()).toBe(200);
          const card = p1.getByRole("main").getByTestId("operating-loop-card");
          await expect(card).toBeVisible();
          await expect(card).toHaveAttribute("data-loop-completed", "false");
          await expect(card.getByRole("heading", { name: c.title })).toBeVisible();
          await expect(card.getByText(c.incomplete, { exact: true })).toBeVisible();
          await expect(card.getByText(c.missingPub, { exact: true })).toBeVisible();
          await expect(card.locator('[data-loop-stage="sampling_ready"]')).toHaveAttribute("data-loop-status", "completed");
          await expect(card.locator('[data-loop-stage="qualified_evidence"]')).toHaveAttribute("data-loop-status", "completed");
          await expect(card.locator('[data-loop-stage="evidence_linked_content"]')).toHaveAttribute("data-loop-status", "completed");
          await expect(card.locator('[data-loop-stage="verified_publication"]')).toHaveAttribute("data-loop-status", "in_progress");

          const blockers = card.getByTestId("operating-loop-blockers");
          await expect(blockers.getByText(c.reconciliation)).toBeVisible();
          await expect(blockers.getByText(c.unverifiedPub)).toBeVisible();
          await expect(blockers.getByText(c.approvedNoPub)).toBeVisible();
          await expect(blockers.getByText(c.dueD7)).toBeVisible();
          await expect(blockers.getByText(c.expiredFact)).toBeVisible();
          await assertNoOverflow(p1, `${locale} ${width} ${path}`);
        }
      }
    }

    // Verify clicking blocker links carries brandId and keyboard focus works.
    await owner1Ctx.addCookies([{ name: "geo-locale", value: "zh-CN", url: origin }]);
    await p1.setViewportSize({ width: 1280, height: 800 });
    await p1.goto(`/dashboard/brands/${incompleteBrandId}`, { waitUntil: "networkidle" });
    const recLink = p1.getByRole("main").getByTestId("operating-loop-blockers").locator('[data-loop-blocker="reconciliation_required_cost"]');
    await recLink.focus();
    await p1.keyboard.press("Tab");
    await p1.keyboard.press("Shift+Tab");
    await expect(recLink).toBeFocused();
    await expect(recLink).toHaveAttribute("href", `/dashboard/settings/usage?brandId=${incompleteBrandId}`);
    const expiredFactLink = p1.getByRole("main").getByTestId("operating-loop-blockers").locator('[data-loop-blocker="expired_facts"]');
    await expect(expiredFactLink).toHaveAttribute("href", `/dashboard/brands/${incompleteBrandId}/facts?status=expired`);
    await expiredFactLink.click();
    await expect(p1).toHaveURL(new RegExp(`/dashboard/brands/${incompleteBrandId}/facts\\?status=expired`));

    // 2. Complete brand with public verification.
    const p2 = await owner2Ctx.newPage();
    p2.on("pageerror", (err) => pageErrors.push(err.message));
    for (const locale of locales) {
      await owner2Ctx.addCookies([{ name: "geo-locale", value: locale, url: origin }]);
      const c = copy[locale];
      for (const path of [`/dashboard?brandId=${completeBrandId}`, `/dashboard/brands/${completeBrandId}`]) {
        await p2.setViewportSize({ width: 1440, height: 900 });
        const res = await p2.goto(path, { waitUntil: "networkidle" });
        expect(res?.status()).toBe(200);
        const card = p2.getByRole("main").getByTestId("operating-loop-card");
        await expect(card).toHaveAttribute("data-loop-completed", "true");
        await expect(card.getByText(c.completed, { exact: true })).toBeVisible();
        await expect(card.getByText(c.gradePublic).first()).toBeVisible();
        await assertNoOverflow(p2, `complete ${locale} ${path}`);
      }
    }

    // 3. Read-only & cross-group admin see aggregate loop card without private links or raw text.
    for (const [label, ctx] of [["read-only", readonlyCtx], ["admin", adminCtx]] as const) {
      await ctx.addCookies([{ name: "geo-locale", value: "zh-CN", url: origin }]);
      const p = await ctx.newPage();
      p.on("pageerror", (err) => pageErrors.push(err.message));
      for (const path of [`/dashboard?brandId=${completeBrandId}`, `/dashboard/brands/${completeBrandId}`]) {
        const res = await p.goto(path, { waitUntil: "networkidle" });
        expect(res?.status(), `${label} status on ${path}`).toBe(200);
        const card = p.getByRole("main").getByTestId("operating-loop-card");
        await expect(card).toBeVisible();
        await expect(card.getByText(copy["zh-CN"].readOnly, { exact: true })).toBeVisible();
        const html = await card.innerHTML();
        expect(html).not.toContain("/dashboard/monitoring/evidence/");
        expect(html).not.toContain("/dashboard/monitoring/new");
        expect(html).not.toContain("/api/reports/snapshots/");
        expect(html).not.toContain(RAW_ANSWER_SECRET);
        expect(html).not.toContain(RAW_CONTENT_SECRET);
      }
    }

    // 4. Outsider gets 404.
    await outsiderCtx.addCookies([{ name: "geo-locale", value: "en", url: origin }]);
    const outsiderPage = await outsiderCtx.newPage();
    for (const path of [`/dashboard?brandId=${completeBrandId}`, `/dashboard/brands/${completeBrandId}`]) {
      const res = await outsiderPage.goto(path);
      expect(res?.status(), `outsider status on ${path}`).toBe(404);
      await expect(outsiderPage.getByRole("heading", { name: copy.en.notFound })).toBeVisible();
    }

    expect(pageErrors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((ctx) => ctx.close()));
    for (const user of users) {
      await sql`DELETE FROM platform_account_role WHERE user_id = ${user.userId}`;
      execFileSync(process.execPath, [
        "--conditions=react-server", "scripts/e2e-m0-fixture.mjs", "cleanup",
        JSON.stringify(user),
      ], { stdio: "inherit" });
    }
    await sql.end();
  }
});
