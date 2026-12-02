import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import {
  listSamplingPlans,
  readSamplingPlan,
  reviseSamplingPlanBudget,
  saveSamplingPlan,
} from "../../src/features/sampling-plans/commands.ts";
import { assessPlanDueWindow } from "../../src/features/sampling-plans/due-window.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-12-02T00:45:00.000Z"; // 2026-12-02 08:45:00 Asia/Shanghai

test("assessPlanDueWindow classifies due, upcoming, and none in Asia/Shanghai", () => {
  // 2026-12-01T17:00:00.000Z is 2026-12-02 01:00:00 in Asia/Shanghai (and due at 08:45)
  const dueCrossUtcDay = assessPlanDueWindow(
    [
      { id: "s1", at: "2026-12-01T17:00:00.000Z", status: "scheduled" },
      { id: "s2", at: "2026-12-03T01:00:00.000Z", status: "scheduled" },
    ],
    "Asia/Shanghai",
    now,
  );
  assert.deepEqual(dueCrossUtcDay, {
    status: "due",
    timezone: "Asia/Shanghai",
    nextWindowId: "2026-12-02",
    nextSlotAt: "2026-12-01T17:00:00.000Z",
    dueSlotCount: 1,
    upcomingSlotCount: 1,
  });

  const upcoming = assessPlanDueWindow(
    [
      { id: "s0", at: "2026-11-30T01:00:00.000Z", status: "completed" },
      { id: "s1", at: "2026-12-02T03:00:00.000Z", status: "scheduled" },
    ],
    "Asia/Shanghai",
    now,
  );
  assert.deepEqual(upcoming, {
    status: "upcoming",
    timezone: "Asia/Shanghai",
    nextWindowId: "2026-12-02",
    nextSlotAt: "2026-12-02T03:00:00.000Z",
    dueSlotCount: 0,
    upcomingSlotCount: 1,
  });

  const none = assessPlanDueWindow(
    [{ id: "s0", at: "2026-11-30T01:00:00.000Z", status: "completed" }],
    "Asia/Shanghai",
    now,
  );
  assert.equal(none.status, "none");
  assert.equal(none.nextWindowId, null);
  assert.equal(none.nextSlotAt, null);
});

async function seedUser(db) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, "Plan Bind Owner", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: sampling plan binds promptSetId and repeatCount and rejects cross-brand promptSetId`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const ownerA = await seedUser(db);
    const ownerB = await seedUser(db);
    const brandA = randomUUID();
    const brandB = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(ownerA, brandA, now);
    await brands.insertBrand(ownerB, brandB, now);
    const brandFields = (name) => ({
      name,
      description: "Test brand",
      website: "https://example.com",
      aliases: [],
      region: "CN",
      language: "zh-CN",
      competitors: [],
      questions: [],
    });
    await brands.insertVersion(brandA, 1, brandFields("Brand A"), now);
    await brands.insertVersion(brandB, 1, brandFields("Brand B"), now);

    const setAId = randomUUID();
    const setBId = randomUUID();
    const clusterId = randomUUID();
    const q = (text) => ({
      id: randomUUID(),
      clusterId,
      text,
      source: "manual",
      sourceNote: "",
      type: "discovery",
      stage: "consider",
      region: "CN",
      language: "zh-CN",
      status: "confirmed",
      acceptSimilar: false,
      primary: true,
    });
    await new PromptDao(db, brandA).insertSet({
      id: setAId,
      setId: randomUUID(),
      version: 1,
      entityVersion: 1,
      region: "CN",
      language: "zh-CN",
      content: {
        clusters: [{ id: clusterId, audience: "Ops", intent: "Compare", primaryPage: "", conversionAction: "" }],
        questions: [q("品牌A测试问题")],
      },
      createdAt: now,
    });
    await new PromptDao(db, brandB).insertSet({
      id: setBId,
      setId: randomUUID(),
      version: 1,
      entityVersion: 1,
      region: "CN",
      language: "zh-CN",
      content: {
        clusters: [{ id: clusterId, audience: "Ops", intent: "Compare", primaryPage: "", conversionAction: "" }],
        questions: [q("品牌B测试问题")],
      },
      createdAt: now,
    });

    const crossBrand = await saveSamplingPlan(db, ownerA, {
      action: "create",
      brandId: brandA,
      phase: "active",
      currency: "CNY",
      budgetMinor: 500,
      spentMinor: 0,
      pendingMinor: 0,
      nextAt: "2026-12-10T00:00:00.000Z",
      promptSetId: setBId,
      repeatCount: 2,
      slots: [{
        id: randomUUID(),
        channelId: "official-api",
        at: "2026-12-01T17:00:00.000Z",
        status: "scheduled",
        manual: false,
        costMinor: 10,
      }],
    }, () => now);
    assert.deepEqual(crossBrand, { error: "INVALID_INPUT" });

    const saved = await saveSamplingPlan(db, ownerA, {
      action: "create",
      brandId: brandA,
      phase: "active",
      currency: "CNY",
      budgetMinor: 500,
      spentMinor: 0,
      pendingMinor: 0,
      nextAt: "2026-12-10T00:00:00.000Z",
      promptSetId: setAId,
      repeatCount: 3,
      slots: [{
        id: randomUUID(),
        channelId: "official-api",
        at: "2026-12-01T17:00:00.000Z",
        status: "scheduled",
        manual: false,
        costMinor: 10,
      }],
    }, () => now);
    assert.equal(saved.error, undefined);
    assert.equal(saved.plan.promptSetId, setAId);
    assert.equal(saved.plan.repeatCount, 3);

    const listed = await listSamplingPlans(db, ownerA, brandA);
    assert.equal(listed.plans[0].promptSetId, setAId);
    assert.equal(listed.plans[0].repeatCount, 3);

    const revised = await reviseSamplingPlanBudget(db, ownerA, saved.plan.id, { budgetMinor: 800 }, () => now);
    assert.equal(revised.plan.promptSetId, setAId);
    assert.equal(revised.plan.repeatCount, 3);

    const reread = await readSamplingPlan(db, ownerA, saved.plan.id);
    assert.equal(reread.plan.promptSetId, setAId);
    assert.equal(reread.plan.repeatCount, 3);
  });
}
