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
    batchIngest: "批量入证全部已采纳槽位",
    confirmTitle: "确认批量入证全部已采纳槽位",
    confirmAction: "确认批量入证",
    openEvidence: "查看证据",
    summaryPrefix: "新入证 3 个 · 已入证复用 1 个 · 跳过 1 个 · 失败 0 个",
    reconReason: "槽位待费用核对，暂未采纳，已跳过。",
    reusedReason: "该槽位已有入证记录，已直接复用原证据。",
  },
  en: {
    batchIngest: "Batch ingest all adopted slots",
    confirmTitle: "Confirm batch ingest of all adopted slots",
    confirmAction: "Confirm batch ingest",
    openEvidence: "View evidence",
    summaryPrefix: "Newly ingested: 3 · Reused: 1 · Skipped: 1 · Failed: 0",
    reconReason: "Slot is pending cost reconciliation and not adopted; skipped.",
    reusedReason: "Slot was already ingested; reused existing evidence.",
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
  const email = `batch-ingest-${randomUUID()}@example.invalid`;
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

test("monitoring run batch ingest supports bilingual confirmation, keyboard flow, reload, and role isolation", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const sql = openTestDatabase();
  const createdUsers: string[] = [];
  const createdChannels: string[] = [];
  let brandId = "";

  const ownerCtx = await browser.newContext({ baseURL: origin });
  const readOnlyCtx = await browser.newContext({ baseURL: origin });
  const adminCtx = await browser.newContext({ baseURL: origin });
  const outsiderCtx = await browser.newContext({ baseURL: origin });

  try {
    const owner = await register(ownerCtx, sql, "Batch Owner");
    const readOnly = await register(readOnlyCtx, sql, "Batch ReadOnly");
    const crossAdmin = await register(adminCtx, sql, "Batch CrossAdmin");
    const outsider = await register(outsiderCtx, sql, "Batch Outsider");
    createdUsers.push(owner.userId, readOnly.userId, crossAdmin.userId, outsider.userId);

    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString();

    await sql`INSERT INTO platform_account_role (user_id, role, updated_at)
      VALUES (${crossAdmin.userId}, 'admin', ${now})
      ON CONFLICT (user_id) DO UPDATE SET role = 'admin', updated_at = EXCLUDED.updated_at`;

    const existingGroups = await sql`SELECT id FROM team_group WHERE owner_user_id = ${owner.userId} AND kind = 'personal' LIMIT 1`;
    const ownerGroupId = existingGroups[0]?.id ? String(existingGroups[0].id) : randomUUID();
    if (!existingGroups[0]?.id) {
      await sql`INSERT INTO team_group (id, owner_user_id, kind, name, created_at)
        VALUES (${ownerGroupId}, ${owner.userId}, 'personal', 'Owner Group', ${now})`;
      await sql`INSERT INTO team_group_member (id, group_id, user_id, active, created_at)
        VALUES (${randomUUID()}, ${ownerGroupId}, ${owner.userId}, 1, ${now})`;
    }

    brandId = randomUUID();
    const brandName = "批量入证端到端品牌";
    const brandContent = JSON.stringify({
      description: "Batch ingest E2E brand",
      website: "https://batch-e2e.example.com",
      aliases: ["批量E2E"],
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

    const channelId = randomUUID();
    createdChannels.push(channelId);
    const channelFp = createHash("sha256").update(channelId).digest("hex");
    await sql`INSERT INTO capability_channel (id, vendor_id, kind, created_at)
      VALUES (${channelId}, 'acme-ai', 'model_api', ${now})`;
    await sql`INSERT INTO capability_version
      (channel_id, version, operation_id, fingerprint, actor_id, reason, status, display_name, product_entry, mode,
       model_version, availability, search_required, citation_capability, region_target, region_actual,
       limits_summary, sop_summary, verified_at, expires_at, public_visible, changed_at)
      VALUES (${channelId}, 1, ${randomUUID()}, ${channelFp}, ${owner.userId}, 'verification', 'verified',
       'Batch E2E API', 'chat.completions', 'official-api', 'e2e-model', 'test', 0, 'complete', 'CN', 'unknown',
       'test limits', 'test sop', ${now}, ${expiresAt}, 0, ${now})`;

    const promptSetId = randomUUID();
    const clusterId = randomUUID();
    const questions = Array.from({ length: 5 }, (_, i) => ({
      id: randomUUID(),
      clusterId,
      text: `批量端到端购买问题 ${i + 1}？`,
      source: "manual",
      sourceNote: "",
      type: "discovery",
      stage: "awareness",
      region: "CN",
      language: "zh-CN",
      status: "confirmed",
      acceptSimilar: false,
      primary: true,
    }));
    const promptContent = JSON.stringify({
      clusters: [{ id: clusterId, audience: "采购", intent: "比较", primaryPage: "", conversionAction: "" }],
      questions,
    });
    await sql`INSERT INTO prompt_set (id, brand_id, set_id, version, entity_version, region, language, content, created_at)
      VALUES (${promptSetId}, ${brandId}, ${promptSetId}, 1, 1, 'CN', 'zh-CN', ${promptContent}, ${now})`;

    const runId = randomUUID();
    const fingerprint = createHash("sha256").update(runId).digest("hex");
    await sql`INSERT INTO monitoring_run
      (id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version, repeat_count,
       question_count, natural_count, channel_count, slot_count, region, language, requested_network_mode, currency,
       upper_minor, estimate_high_minor, customer_payable_minor, status, sampling_complete, created_at)
      VALUES (${runId}, ${brandId}, ${owner.userId}, ${randomUUID()}, ${fingerprint}, 'model_api', ${promptSetId}, 1, 1,
       5, 5, 1, 5, 'CN', 'zh-CN', 'unknown', 'CNY', 10, 50, 0, 'partial', 1, ${now})`;

    const slotIds: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const slotId = randomUUID();
      slotIds.push(slotId);
      const isRecon = i === 4;
      const attemptId = randomUUID();
      const rawText = isRecon ? null : `回答 ${i + 1}：推荐${brandName}。`;
      await sql`INSERT INTO monitoring_slot
        (id, run_id, brand_id, question_id, natural_question, channel_id, channel_version, repeat_index,
         reservation_id, status, adopted_attempt_id, late, created_at)
        VALUES (${slotId}, ${runId}, ${brandId}, ${questions[i].id}, 1, ${channelId}, 1, 1,
         NULL, ${isRecon ? "reconciliation_required" : "succeeded"}, ${isRecon ? null : attemptId}, 0, ${now})`;
      await sql`INSERT INTO monitoring_attempt
        (id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, raw_text,
         currency, upper_minor, actual_minor, cost_state, quota_attempt_id, late, created_at)
        VALUES (${attemptId}, ${slotId}, ${runId}, ${brandId}, 'sampling', 1, 'isolated', 1,
         ${isRecon ? "unknown" : "adopted"}, ${rawText}, 'CNY', 10, ${isRecon ? null : 2},
         ${isRecon ? "unknown" : "known"}, NULL, 0, ${now})`;
      if (i === 0) {
        // Pre-ingest slot 0.
        const obsId = randomUUID();
        const obsFp = createHash("sha256").update(`${questions[0].text}\n${rawText}`).digest("hex");
        await sql`INSERT INTO answer_observation
          (id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
           fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
           evidence_state, created_at, target_region, observed_region, new_session, product_mode, network_trigger)
          VALUES (${obsId}, ${brandId}, ${owner.userId}, ${slotId}, ${attemptId}, 'model_api', 'isolated',
           ${questions[0].text}, ${rawText}, ${obsFp}, ${now}, 'CN', 'zh-CN', 'unknown', 1, 'complete',
           'complete', ${now}, 'CN', 'unknown', 'unknown', 'unknown', 'unknown')`;
        await sql`INSERT INTO answer_analysis_version
          (id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
           official_site_cited, status, created_at)
          VALUES (${randomUUID()}, ${obsId}, ${brandId}, 1, 1, 'rules-v1', 'true', 'true', 'false', 'classified', ${now})`;
      }
    }

    const runUrl = `/dashboard/monitoring/runs/${runId}`;

    // Verify read_only, cross-group admin, and outsider authorization via UI & API.
    for (const [role, ctx, expectedStatus, expectPageVisible] of [
      ["read_only", readOnlyCtx, 403, true],
      ["cross_admin", adminCtx, 404, true],
      ["outsider", outsiderCtx, 404, false],
    ] as const) {
      const apiResp = await ctx.request.post("/api/monitoring/answers", {
        headers,
        data: { action: "ingest-run", brandId, runId, operationId: randomUUID() },
      });
      expect(apiResp.status(), `${role} POST ingest-run status`).toBe(expectedStatus);

      if (expectPageVisible) {
        const p = await ctx.newPage();
        await setLocale(ctx, "zh-CN");
        await p.goto(runUrl);
        await expect(p.getByRole("button", { name: copy["zh-CN"].batchIngest })).toHaveCount(0);
        await p.close();
      }
    }

    // Owner walkthrough in zh-CN across 375/768/1440px, including keyboard dialog open/Esc/confirm.
    const page = await ownerCtx.newPage();
    await setLocale(ownerCtx, "zh-CN");
    await page.goto(runUrl);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByRole("button", { name: copy["zh-CN"].batchIngest })).toBeVisible();
      await assertNoHorizontalOverflow(page, width, "zh-CN before batch");
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    const trigger = page.getByRole("button", { name: copy["zh-CN"].batchIngest });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("heading", { name: copy["zh-CN"].confirmTitle })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Re-open and confirm via keyboard.
    await trigger.focus();
    await page.keyboard.press("Enter");
    const confirmBtn = page.getByRole("button", { name: copy["zh-CN"].confirmAction });
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.focus();
    await page.keyboard.press("Enter");

    const resultBox = page.locator("#batch-ingest-result");
    await expect(resultBox).toBeVisible();
    await expect(resultBox).toContainText(copy["zh-CN"].summaryPrefix);
    await expect(resultBox).toContainText(copy["zh-CN"].reusedReason);
    await expect(resultBox).toContainText(copy["zh-CN"].reconReason);

    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await assertNoHorizontalOverflow(page, width, "zh-CN after batch");
    }

    // Reload and verify all 4 adopted slots show evidence links in both zh-CN and en.
    for (const locale of locales) {
      await setLocale(ownerCtx, locale);
      await page.reload();
      await expect(page.locator("#run-receipts").getByRole("link", { name: copy[locale].openEvidence, exact: true })).toHaveCount(4);
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await assertNoHorizontalOverflow(page, width, `${locale} after reload`);
      }
      await expect(page.getByRole("button", { name: copy[locale].batchIngest })).toBeDisabled();
    }

    await page.close();
  } finally {
    await ownerCtx.close();
    await readOnlyCtx.close();
    await adminCtx.close();
    await outsiderCtx.close();
    if (brandId) await sql`DELETE FROM brand WHERE id = ${brandId}`;
    for (const id of createdChannels) {
      await sql`DELETE FROM capability_version WHERE channel_id = ${id}`;
      await sql`DELETE FROM capability_channel WHERE id = ${id}`;
    }
    for (const id of createdUsers) await sql`DELETE FROM "user" WHERE id = ${id}`;
    await sql.end();
  }
});
