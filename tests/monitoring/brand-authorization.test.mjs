import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { recordCapability } from "../../src/features/capabilities/commands.ts";
import { executeFunctionalMockRun } from "../../src/features/functional-mock/apply-run.ts";
import { changeMaintenanceGrant } from "../../src/features/maintenance/core.ts";
import { readOwnerUsage } from "../../src/features/monitoring/activity.ts";
import { acceptMonitoringRun, previewMonitoringRun, readMonitoringRun } from "../../src/features/monitoring/commands.ts";
import {
  cancelMonitoringRun,
  continueMonitoringRun,
  executeMonitoringRun,
  pauseMonitoringRun,
  reconcileMonitoringCost,
  redoMonitoringAnalysis,
} from "../../src/features/monitoring/execution.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { updateQuota } from "../../src/features/quotas/commands.ts";
import { grantBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-28T08:00:00.000Z";
const expiresAt = "2027-02-28T08:00:00.000Z";
const clock = () => time;
const secret = "monitoring-brand-auth-test-secret";

const brandFields = {
  name: "监测协作品牌",
  description: "Synthetic brand for monitoring authorization tests",
  website: "https://monitoring-collab.example.com",
  aliases: ["监测协作"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

async function createUser(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  const groupId = await ensurePersonalGroup(db, id, time);
  return { id, groupId };
}

function capabilityInput(actorId, overrides = {}) {
  return {
    action: "record",
    actorId,
    operationId: randomUUID(),
    expectedVersion: null,
    channelId: null,
    vendorId: "acme-ai",
    kind: "model_api",
    reason: "initial-record",
    status: "candidate",
    displayName: "Acme API",
    productEntry: "chat.completions",
    mode: "official-api",
    modelVersion: "unknown",
    availability: "synthetic fixture",
    searchRequired: 0,
    citationCapability: "partial",
    regionTarget: "CN",
    regionActual: "unknown",
    limitsSummary: "No production traffic",
    sopSummary: "Human SOP without secrets",
    verifiedAt: null,
    expiresAt: null,
    publicVisible: 0,
    ...overrides,
  };
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: group member, read_only, outsider, and revoked monitoring run & usage authorization`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;

    const [owner, member, readOnly, outsider, operator] = await Promise.all([
      createUser(db, "Owner"),
      createUser(db, "Member"),
      createUser(db, "ReadOnly"),
      createUser(db, "Outsider"),
      createUser(db, "Operator"),
    ]);

    for (const permission of ["capabilities.manage", "quotas.manage"]) {
      assert.equal((await changeMaintenanceGrant(db, {
        action: "grant",
        operatorId: operator.id,
        userId: operator.id,
        permission,
        reason: "initial-setup",
      })).status, "allowed");
    }

    const brands = new BrandDao(db);
    const brandA = randomUUID();
    const brandB = randomUUID();
    await brands.insertBrand(owner.id, brandA, time, owner.groupId);
    await brands.insertVersion(brandA, 1, brandFields, time);
    await brands.insertBrand(member.id, brandB, time, member.groupId);
    await brands.insertVersion(brandB, 1, { ...brandFields, name: "成员自有品牌" }, time);

    const memberGrant = await grantBrandMember(db, owner.id, {
      userId: member.id,
      brandId: brandA,
      role: "member",
      expiresAt: null,
    }, time);
    assert.equal(memberGrant.error, undefined);

    const readOnlyGrant = await grantBrandMember(db, owner.id, {
      userId: readOnly.id,
      brandId: brandA,
      role: "read_only",
      expiresAt: null,
    }, time);
    assert.equal(readOnlyGrant.error, undefined);

    const recorded = await recordCapability(db, operator.id, capabilityInput(operator.id), clock);
    const channel = (await recordCapability(db, operator.id, capabilityInput(operator.id, {
      expectedVersion: 1,
      channelId: recorded.data.after.channelId,
      reason: "verification",
      status: "verified",
      verifiedAt: time,
      expiresAt,
      publicVisible: 0,
    }), clock)).data.after;

    assert.equal((await updateQuota(db, operator.id, {
      action: "set",
      actorId: operator.id,
      brandId: brandA,
      kind: "sampling",
      operationId: randomUUID(),
      expectedVersion: null,
      reason: "pilot-approval",
      countLimit: 6,
      budgetMinor: 100,
      currency: "CNY",
      expiresAt,
    }, clock)).status, "allowed");

    assert.equal((await updateQuota(db, operator.id, {
      action: "set",
      actorId: operator.id,
      brandId: brandB,
      kind: "sampling",
      operationId: randomUUID(),
      expectedVersion: null,
      reason: "pilot-approval",
      countLimit: 50,
      budgetMinor: 5000,
      currency: "CNY",
      expiresAt,
    }, clock)).status, "allowed");

    const clusterId = randomUUID();
    const promptSetId = randomUUID();
    const questions = [
      ["自然发现问题一？", true, "discovery"],
      ["自然发现问题二？", true, "scenario"],
      ["自然发现问题三？", true, "constraint"],
      ["竞品对比问题四？", false, "comparison"],
    ].map(([text, primary, type]) => ({
      id: randomUUID(),
      clusterId,
      text,
      source: "manual",
      sourceNote: "",
      type,
      stage: "awareness",
      region: "CN",
      language: "zh-CN",
      status: "confirmed",
      acceptSimilar: false,
      primary,
    }));
    await new PromptDao(db, brandA).insertSet({
      id: promptSetId,
      setId: promptSetId,
      version: 1,
      entityVersion: 1,
      region: "CN",
      language: "zh-CN",
      createdAt: time,
      content: {
        clusters: [{ id: clusterId, audience: "采购", intent: "比较", primaryPage: "", conversionAction: "" }],
        questions,
      },
    });

    const previewInput = {
      action: "preview",
      brandId: brandA,
      track: "model_api",
      promptSetId,
      repeats: 1,
      requestedNetworkMode: "unknown",
      channelIds: [channel.channelId],
      ceiling: { currency: "CNY", upperMinor: 10 },
    };

    // read_only gets FORBIDDEN on preview; outsider gets NOT_FOUND.
    assert.equal((await previewMonitoringRun(db, readOnly.id, previewInput, secret, clock)).error, "FORBIDDEN");
    assert.equal((await previewMonitoringRun(db, outsider.id, previewInput, secret, clock)).error, "NOT_FOUND");

    // member previews and registers a run on brandA; run keeps brandA's ownerId and quota.
    const preview = await previewMonitoringRun(db, member.id, previewInput, secret, clock);
    assert.equal(preview.error, undefined);
    const acceptBody = {
      action: "accept",
      ...preview.snapshot,
      token: preview.token,
      operationId: randomUUID(),
    };
    assert.equal((await acceptMonitoringRun(db, readOnly.id, acceptBody, secret, clock)).error, "FORBIDDEN");
    assert.equal((await acceptMonitoringRun(db, outsider.id, acceptBody, secret, clock)).error, "NOT_FOUND");

    const run = await acceptMonitoringRun(db, member.id, acceptBody, secret, clock);
    assert.equal(run.error, undefined);
    assert.equal(run.ownerId, owner.id);
    assert.equal(run.brandId, brandA);
    assert.equal(run.slotCount, 4);

    // Budget/count ceiling on brandA cannot be bypassed by member (even though brandB has 50 slots).
    const overPreview = await previewMonitoringRun(db, member.id, { ...previewInput, repeats: 2 }, secret, clock);
    assert.equal(overPreview.error, undefined);
    const overAccept = await acceptMonitoringRun(db, member.id, {
      action: "accept",
      ...overPreview.snapshot,
      token: overPreview.token,
      operationId: randomUUID(),
    }, secret, clock);
    assert.equal(overAccept.error, "QUOTA_INSUFFICIENT");

    // Owner, member, and readOnly can read the run; outsider gets NOT_FOUND.
    assert.equal((await readMonitoringRun(db, owner.id, run.id)).id, run.id);
    assert.equal((await readMonitoringRun(db, member.id, run.id)).id, run.id);
    assert.equal((await readMonitoringRun(db, readOnly.id, run.id)).id, run.id);
    assert.equal((await readMonitoringRun(db, outsider.id, run.id)).error, "NOT_FOUND");

    // read_only gets FORBIDDEN on all run control actions; outsider gets NOT_FOUND.
    const unknownSlot = [...run.slots].sort((a, b) => a.id.localeCompare(b.id))[3];
    const sampler = {
      label: "isolated",
      sample(input) {
        return Promise.resolve(
          input.slotId === unknownSlot.id
            ? { disposition: "unknown", synthetic: true }
            : { disposition: "adopted", rawText: `isolated ${input.slotId}`, actualMinor: 5, synthetic: true },
        );
      },
    };
    assert.equal((await pauseMonitoringRun(db, readOnly.id, run.id)).error, "FORBIDDEN");
    assert.equal((await continueMonitoringRun(db, readOnly.id, run.id)).error, "FORBIDDEN");
    assert.equal((await cancelMonitoringRun(db, readOnly.id, run.id, clock)).error, "FORBIDDEN");
    assert.equal((await executeMonitoringRun(db, readOnly.id, run.id, sampler, clock)).error, "FORBIDDEN");
    assert.equal((await executeFunctionalMockRun(db, readOnly.id, run.id)).error, "FORBIDDEN");
    assert.equal((await redoMonitoringAnalysis(db, readOnly.id, run.id, run.slots[0].id, clock)).error, "FORBIDDEN");
    assert.equal((await reconcileMonitoringCost(db, readOnly.id, run.id, randomUUID(), 5, clock)).error, "FORBIDDEN");

    assert.equal((await pauseMonitoringRun(db, outsider.id, run.id)).error, "NOT_FOUND");
    assert.equal((await continueMonitoringRun(db, outsider.id, run.id)).error, "NOT_FOUND");
    assert.equal((await cancelMonitoringRun(db, outsider.id, run.id, clock)).error, "NOT_FOUND");
    assert.equal((await executeMonitoringRun(db, outsider.id, run.id, sampler, clock)).error, "NOT_FOUND");
    assert.equal((await executeFunctionalMockRun(db, outsider.id, run.id)).error, "NOT_FOUND");
    assert.equal((await redoMonitoringAnalysis(db, outsider.id, run.id, run.slots[0].id, clock)).error, "NOT_FOUND");
    assert.equal((await reconcileMonitoringCost(db, outsider.id, run.id, randomUUID(), 5, clock)).error, "NOT_FOUND");

    // member pauses, continues, executes, redoes analysis, and reconciles unknown attempt cost.
    const paused = await pauseMonitoringRun(db, member.id, run.id);
    assert.equal(paused.status, "paused");
    const continued = await continueMonitoringRun(db, member.id, run.id);
    assert.equal(continued.status, "queued");
    const executed = await executeMonitoringRun(db, member.id, run.id, sampler, clock);
    assert.equal(executed.error, undefined);
    assert.equal(executed.slots.filter((slot) => slot.status === "succeeded").length, 3);
    assert.equal(executed.slots.filter((slot) => slot.status === "reconciliation_required").length, 1);

    const succeededSlot = executed.slots.find((slot) => slot.status === "succeeded");
    const redone = await redoMonitoringAnalysis(db, member.id, run.id, succeededSlot.id, clock);
    assert.equal(redone.error, undefined);
    assert.equal(redone.attempts.some((attempt) => attempt.kind === "analysis" && attempt.slotId === succeededSlot.id), true);

    const beforeReconcileUsage = await readOwnerUsage(db, member.id, { brandId: brandA });
    assert.equal(beforeReconcileUsage.grants.find((item) => item.kind === "sampling")?.ledger.settled, 3);
    assert.equal(beforeReconcileUsage.grants.find((item) => item.kind === "sampling")?.ledger.reserved, 1);

    const unknownAttempt = executed.attempts.find((attempt) => attempt.slotId === unknownSlot.id && attempt.kind === "sampling");
    const reconciled = await reconcileMonitoringCost(db, member.id, run.id, unknownAttempt.id, 7, clock);
    assert.equal(reconciled.error, undefined);
    assert.equal(reconciled.attempts.find((attempt) => attempt.id === unknownAttempt.id).actualMinor, 7);

    // member and readOnly can read brandA usage & quota; outsider gets notFound on brandId.
    const memberBrandAUsage = await readOwnerUsage(db, member.id, { brandId: brandA });
    assert.equal(memberBrandAUsage.brandId, brandA);
    assert.equal(memberBrandAUsage.role, "member");
    assert.equal(memberBrandAUsage.items.length, 4);
    assert.equal(memberBrandAUsage.grants.find((item) => item.kind === "sampling")?.grant?.countLimit, 6);
    assert.equal(memberBrandAUsage.grants.find((item) => item.kind === "sampling")?.ledger.settled, 4);
    assert.equal(memberBrandAUsage.grants.find((item) => item.kind === "sampling")?.ledger.reserved, 0);
    assert.equal(memberBrandAUsage.brands.length, 2);

    const memberDefaultUsage = await readOwnerUsage(db, member.id, {});
    assert.equal(memberDefaultUsage.brandId, brandB);
    assert.equal(memberDefaultUsage.grants.find((item) => item.kind === "sampling")?.grant?.countLimit, 50);

    const readOnlyUsage = await readOwnerUsage(db, readOnly.id, { brandId: brandA });
    assert.equal(readOnlyUsage.brandId, brandA);
    assert.equal(readOnlyUsage.role, "read_only");
    assert.equal(readOnlyUsage.items.length, 4);

    assert.deepEqual(await readOwnerUsage(db, outsider.id, { brandId: brandA }), { notFound: true });
    assert.equal((await readOwnerUsage(db, outsider.id, {})).items.length, 0);

    // Cancel flow on a new consumer_ui run by member.
    const manualPreview = await previewMonitoringRun(db, member.id, {
      action: "preview",
      brandId: brandA,
      track: "consumer_ui",
      promptSetId,
      repeats: 1,
      requestedNetworkMode: "unknown",
      channelIds: [
        (await recordCapability(db, operator.id, capabilityInput(operator.id, {
          kind: "consumer_ui",
          mode: "consumer-ui",
          displayName: "Manual UI",
          reason: "verification",
          status: "verified",
          verifiedAt: time,
          expiresAt,
        }), clock)).data.after.channelId,
      ],
      ceiling: null,
    }, secret, clock);
    assert.equal(manualPreview.error, undefined);
    const manualRun = await acceptMonitoringRun(db, member.id, {
      action: "accept",
      ...manualPreview.snapshot,
      token: manualPreview.token,
      operationId: randomUUID(),
    }, secret, clock);
    assert.equal(manualRun.error, undefined);
    const cancelled = await cancelMonitoringRun(db, member.id, manualRun.id, clock);
    assert.equal(cancelled.status, "cancelled");

    // Revoking member grant removes both read and write access to brandA.
    await revokeBrandGrant(db, owner.id, memberGrant.grant.id, time);
    assert.equal((await readMonitoringRun(db, member.id, run.id)).error, "NOT_FOUND");
    assert.equal((await previewMonitoringRun(db, member.id, previewInput, secret, clock)).error, "NOT_FOUND");
    assert.equal((await pauseMonitoringRun(db, member.id, run.id)).error, "NOT_FOUND");
    assert.deepEqual(await readOwnerUsage(db, member.id, { brandId: brandA }), { notFound: true });
  });
}
