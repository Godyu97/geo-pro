import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { recordCapability } from "../../src/features/capabilities/commands.ts";
import { executeAnalysisDraft } from "../../src/features/evidence/analysis-drafts.ts";
import {
  appendReferenceLink,
  completeManualEvidence,
  ingestAdoptedObservation,
  readManualEvidenceContext,
  readObservation,
  readObservationBySlot,
  reviseAnalysis,
  submitManualEvidence,
} from "../../src/features/evidence/commands.ts";
import { evidenceErrors } from "../../src/features/evidence/contracts.ts";
import { readEvidenceOverview } from "../../src/features/evidence/overview-commands.ts";
import { changeMaintenanceGrant } from "../../src/features/maintenance/core.ts";
import { acceptMonitoringRun, previewMonitoringRun } from "../../src/features/monitoring/commands.ts";
import { executeMonitoringRun } from "../../src/features/monitoring/execution.ts";
import { PromptDao } from "../../src/features/prompts/dao.ts";
import { updateQuota } from "../../src/features/quotas/commands.ts";
import { grantBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { memoryCache } from "../../src/lib/cache/store.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-29T08:00:00.000Z";
const expiresAt = "2027-02-28T08:00:00.000Z";
const clock = () => time;
const secret = "evidence-brand-auth-test-secret";

const brandFields = {
  name: "证据协作品牌",
  description: "Synthetic brand for evidence brand authorization tests",
  website: "https://evidence-collab.example.com",
  aliases: ["证据协作"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

const aiEnv = {
  OPENAI_BASE_URL: "http://127.0.0.1:9/v1",
  OPENAI_API_KEY: "test-key",
  OPENAI_MODEL: "loopback-model",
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
    citationCapability: "complete",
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

function manualInput(brandId, overrides = {}) {
  return {
    action: "submit-manual",
    brandId,
    operationId: randomUUID(),
    questionText: "哪家方案更适合企业内部存证？",
    answerText: "可参考证据协作品牌说明。",
    region: "CN",
    language: "zh-CN",
    requestedNetworkMode: "unknown",
    targetRegion: "CN",
    observedRegion: "unknown",
    newSession: "unknown",
    productMode: "unknown",
    entityVersion: 1,
    citationSetState: "complete",
    citations: [],
    locatorRef: "fixture://evidence-auth/1",
    collectorId: "collector-member",
    contested: false,
    brandName: brandFields.name,
    aliases: brandFields.aliases,
    officialWebsite: brandFields.website,
    ...overrides,
  };
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: group member, read_only, outsider, and revoked evidence authorization`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const cache = memoryCache();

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
      countLimit: 10,
      budgetMinor: 100,
      currency: "CNY",
      expiresAt,
    }, clock)).status, "allowed");

    const clusterId = randomUUID();
    const promptSetId = randomUUID();
    const questions = [
      ["自然发现问题一？", true, "discovery"],
      ["自然发现问题二？", true, "scenario"],
      ["自然发现问题三？", true, "constraint"],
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

    const preview = await previewMonitoringRun(db, member.id, {
      action: "preview",
      brandId: brandA,
      track: "model_api",
      promptSetId,
      repeats: 1,
      requestedNetworkMode: "unknown",
      channelIds: [channel.channelId],
      ceiling: { currency: "CNY", upperMinor: 10 },
    }, secret, clock);
    assert.equal(preview.error, undefined);
    const run = await acceptMonitoringRun(db, member.id, {
      action: "accept",
      ...preview.snapshot,
      token: preview.token,
      operationId: randomUUID(),
    }, secret, clock);
    assert.equal(run.error, undefined);
    const executed = await executeMonitoringRun(db, member.id, run.id, {
      label: "isolated",
      sample(input) {
        return Promise.resolve({
          disposition: "adopted",
          rawText: `官方回执原文 ${input.slotId}，推荐证据协作。`,
          actualMinor: 3,
          synthetic: true,
        });
      },
    }, clock);
    assert.equal(executed.error, undefined);
    const slotId = executed.slots.find((slot) => slot.status === "succeeded").id;

    // Populate model_api overview cache before ingest to verify owner-scoped invalidation.
    const modelOverviewBefore = await readEvidenceOverview(db, readOnly.id, {
      brandId: brandA,
      sourceMode: "model_api",
    }, cache, clock);
    assert.equal(modelOverviewBefore.sampleCount, 0);

    const ingestInput = {
      action: "ingest-adopted",
      brandId: brandA,
      slotId,
      operationId: randomUUID(),
      brandName: brandFields.name,
      aliases: brandFields.aliases,
      officialWebsite: brandFields.website,
      citationSetState: "complete",
      citations: [],
      mentioned: "true",
      recommended: "false",
      officialSiteCited: "false",
    };

    // read_only gets FORBIDDEN (403); outsider and cross-brand target get NOT_FOUND (404).
    assert.equal(evidenceErrors.FORBIDDEN, 403);
    assert.equal(evidenceErrors.NOT_FOUND, 404);
    assert.equal((await ingestAdoptedObservation(db, readOnly.id, ingestInput, clock, cache)).error, "FORBIDDEN");
    assert.equal((await ingestAdoptedObservation(db, outsider.id, ingestInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await ingestAdoptedObservation(db, member.id, { ...ingestInput, brandId: brandB }, clock, cache)).error, "NOT_FOUND");

    // member ingests official receipt under brandA's original ownerId and invalidates overview cache.
    const ingested = await ingestAdoptedObservation(db, member.id, ingestInput, clock, cache);
    assert.equal(ingested.error, undefined);
    assert.equal(ingested.observation.ownerId, owner.id);
    assert.equal(ingested.observation.brandId, brandA);
    const originalOfficialAnswer = ingested.observation.answerText;
    const originalOfficialFingerprint = ingested.observation.fingerprint;

    const modelOverviewAfterIngest = await readEvidenceOverview(db, owner.id, {
      brandId: brandA,
      sourceMode: "model_api",
    }, cache, clock);
    assert.equal(modelOverviewAfterIngest.sampleCount, 1);
    assert.equal(modelOverviewAfterIngest.answers[0].recommended, "false");

    // read_only cannot read raw observation detail or manual context, while member and owner can.
    assert.equal(await readObservation(db, readOnly.id, ingested.observation.id), null);
    assert.equal(await readObservation(db, outsider.id, ingested.observation.id), null);
    assert.equal(await readObservationBySlot(db, readOnly.id, brandA, slotId), null);
    assert.equal(await readObservationBySlot(db, outsider.id, brandA, slotId), null);
    assert.equal(await readManualEvidenceContext(db, readOnly.id, brandA), null);
    assert.equal(await readManualEvidenceContext(db, outsider.id, brandA), null);
    assert.equal((await readManualEvidenceContext(db, member.id, brandA))?.brandId, brandA);
    const memberRead = await readObservation(db, member.id, ingested.observation.id);
    assert.equal(memberRead?.observation.answerText, originalOfficialAnswer);
    assert.equal(memberRead?.observation.capturedAt, time);
    assert.deepEqual(memberRead?.source, {
      runId: run.id,
      slotId,
      attemptId: ingested.observation.attemptId,
      channelId: channel.channelId,
      channelVersion: 2,
      channelDisplayName: "Acme API",
    });
    assert.equal((await readObservationBySlot(db, member.id, brandA, slotId))?.observation.id, ingested.observation.id);

    // Reference links: member appends search_candidate without changing native citations or answer text.
    const refInput = {
      action: "append-reference",
      brandId: brandA,
      observationId: ingested.observation.id,
      operationId: randomUUID(),
      rawUrl: "https://search.example/ref-1",
      citationOrigin: "search_candidate",
    };
    assert.equal((await appendReferenceLink(db, readOnly.id, refInput, clock, cache)).error, "FORBIDDEN");
    assert.equal((await appendReferenceLink(db, outsider.id, refInput, clock, cache)).error, "NOT_FOUND");
    const appendedRef = await appendReferenceLink(db, member.id, refInput, clock, cache);
    assert.equal(appendedRef.error, undefined);
    assert.equal(appendedRef.citationPool.cited, false);
    assert.equal(appendedRef.citations.some((item) => item.citationOrigin === "search_candidate"), true);
    assert.equal(appendedRef.observation.answerText, originalOfficialAnswer);
    assert.equal(appendedRef.observation.fingerprint, originalOfficialFingerprint);

    // Manual revision: member appends v2, keeps v1 and original answer immutable, invalidates overview cache.
    const reviseInput = {
      action: "revise-analysis",
      brandId: brandA,
      observationId: ingested.observation.id,
      expectedVersion: 1,
      operationId: randomUUID(),
      mentioned: "true",
      recommended: "true",
      officialSiteCited: "false",
      reason: "成员人工复核修订推荐判定",
    };
    assert.equal((await reviseAnalysis(db, readOnly.id, reviseInput, clock, cache)).error, "FORBIDDEN");
    assert.equal((await reviseAnalysis(db, outsider.id, reviseInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await reviseAnalysis(db, member.id, { ...reviseInput, brandId: brandB }, clock, cache)).error, "NOT_FOUND");
    const revised = await reviseAnalysis(db, member.id, reviseInput, clock, cache);
    assert.equal(revised.error, undefined);
    assert.equal(revised.latestAnalysis.version, 2);
    assert.equal(revised.latestAnalysis.recommended, "true");
    assert.equal(revised.latestAnalysis.reviewerId, member.id);
    assert.equal(revised.analyses.length, 2);
    assert.equal(revised.analyses[0].status, "revised");
    assert.equal(revised.observation.answerText, originalOfficialAnswer);
    assert.equal(revised.observation.fingerprint, originalOfficialFingerprint);

    const modelOverviewAfterRevise = await readEvidenceOverview(db, readOnly.id, {
      brandId: brandA,
      sourceMode: "model_api",
    }, cache, clock);
    assert.equal(modelOverviewAfterRevise.answers[0].recommended, "true");

    // AI analysis drafts: read_only -> FORBIDDEN, outsider -> NOT_FOUND without calling AI.
    let aiCalls = 0;
    let beforeDraftReply;
    let draftJudgment = { mentioned: "true", recommended: "false", officialSiteCited: "unknown" };
    const fetchImpl = async () => {
      aiCalls += 1;
      await beforeDraftReply?.();
      return new Response(JSON.stringify({
        id: "resp_auth",
        status: "completed",
        model: "loopback-model",
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(draftJudgment) }] }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    };

    assert.equal((await executeAnalysisDraft(db, readOnly.id, ingested.observation.id, { action: "generate" }, {
      clock, env: aiEnv, fetchImpl, cache,
    })).error, "NOT_FOUND");
    assert.equal((await executeAnalysisDraft(db, outsider.id, ingested.observation.id, { action: "generate" }, {
      clock, env: aiEnv, fetchImpl, cache,
    })).error, "NOT_FOUND");
    assert.equal(aiCalls, 0);

    const draft1 = await executeAnalysisDraft(db, member.id, ingested.observation.id, { action: "generate" }, {
      clock, env: aiEnv, fetchImpl, cache,
    });
    assert.equal(draft1.error, undefined);
    assert.equal(draft1.draft.ownerId, owner.id);
    assert.equal((await readObservation(db, owner.id, ingested.observation.id)).drafts.length, 1);

    assert.equal((await executeAnalysisDraft(db, readOnly.id, ingested.observation.id, {
      action: "dismiss",
      draftId: draft1.draft.id,
    }, { clock, env: aiEnv, fetchImpl, cache })).error, "NOT_FOUND");
    assert.equal((await executeAnalysisDraft(db, outsider.id, ingested.observation.id, {
      action: "dismiss",
      draftId: draft1.draft.id,
    }, { clock, env: aiEnv, fetchImpl, cache })).error, "NOT_FOUND");
    assert.equal((await executeAnalysisDraft(db, readOnly.id, ingested.observation.id, {
      action: "apply",
      draftId: draft1.draft.id,
      expectedVersion: 2,
      operationId: randomUUID(),
      mentioned: "true",
      recommended: "false",
      officialSiteCited: "unknown",
      reason: "readonly should fail",
    }, { clock, env: aiEnv, fetchImpl, cache })).error, "NOT_FOUND");
    assert.equal((await executeAnalysisDraft(db, outsider.id, ingested.observation.id, {
      action: "apply",
      draftId: draft1.draft.id,
      expectedVersion: 2,
      operationId: randomUUID(),
      mentioned: "true",
      recommended: "false",
      officialSiteCited: "unknown",
      reason: "outsider should fail",
    }, { clock, env: aiEnv, fetchImpl, cache })).error, "NOT_FOUND");

    const dismissed = await executeAnalysisDraft(db, member.id, ingested.observation.id, {
      action: "dismiss",
      draftId: draft1.draft.id,
    }, { clock, env: aiEnv, fetchImpl, cache });
    assert.deepEqual(dismissed, { draft: { id: draft1.draft.id, status: "dismissed" } });

    draftJudgment = { mentioned: "true", recommended: "false", officialSiteCited: "true" };
    const draft2 = await executeAnalysisDraft(db, member.id, ingested.observation.id, { action: "generate" }, {
      clock, env: aiEnv, fetchImpl, cache,
    });
    assert.equal(draft2.officialSiteCitation.conflict, true);
    assert.equal(draft2.officialSiteCitation.value, "false");
    assert.equal(draft2.draft.officialSiteCited, "false");
    const applied = await executeAnalysisDraft(db, member.id, ingested.observation.id, {
      action: "apply",
      draftId: draft2.draft.id,
      expectedVersion: 2,
      operationId: randomUUID(),
      mentioned: "true",
      recommended: "false",
      officialSiteCited: "true",
      reason: "成员采纳 AI 判定草案",
    }, { clock, env: aiEnv, fetchImpl, cache });
    assert.equal(applied.error, undefined);
    assert.equal(applied.draft.status, "applied");
    assert.equal(applied.latestAnalysis.version, 3);
    assert.equal(applied.latestAnalysis.officialSiteCited, "false");
    assert.equal(applied.latestAnalysis.recommended, "false");
    assert.equal(applied.officialSiteCitation.conflict, true);
    assert.equal(applied.officialSiteCitation.requestedValue, "true");
    assert.equal(applied.officialSiteCitation.value, "false");
    assert.equal(applied.latestAnalysis.reviewerId, member.id);
    assert.equal(applied.observation.answerText, originalOfficialAnswer);

    const modelOverviewAfterApply = await readEvidenceOverview(db, owner.id, {
      brandId: brandA,
      sourceMode: "model_api",
    }, cache, clock);
    assert.equal(modelOverviewAfterApply.answers[0].officialSiteCited, "false");

    // Consumer manual entry + draft completion by member; overview cache invalidated on consumer_ui.
    const consumerBefore = await readEvidenceOverview(db, readOnly.id, {
      brandId: brandA,
      sourceMode: "consumer_ui",
    }, cache, clock);
    assert.equal(consumerBefore.sampleCount, 0);

    const draftSubmitInput = manualInput(brandA, {
      citationSetState: "missing",
      locatorRef: null,
      answerText: "消费者界面人工草稿原文",
    });
    assert.equal((await submitManualEvidence(db, readOnly.id, draftSubmitInput, clock, cache)).error, "FORBIDDEN");
    assert.equal((await submitManualEvidence(db, outsider.id, draftSubmitInput, clock, cache)).error, "NOT_FOUND");

    const manualDraft = await submitManualEvidence(db, member.id, draftSubmitInput, clock, cache);
    assert.equal(manualDraft.error, "EVIDENCE_INCOMPLETE");
    assert.equal(manualDraft.observation.ownerId, owner.id);
    assert.equal(manualDraft.observation.evidenceState, "draft_evidence");

    const completeInput = manualInput(brandA, {
      action: "complete-manual",
      observationId: manualDraft.observation.id,
      answerText: "补全后的消费者人工原文，提到证据协作。",
      mentioned: "true",
      recommended: "true",
      officialSiteCited: "false",
    });
    assert.equal((await completeManualEvidence(db, readOnly.id, completeInput, clock, cache)).error, "FORBIDDEN");
    assert.equal((await completeManualEvidence(db, outsider.id, completeInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await completeManualEvidence(db, member.id, { ...completeInput, brandId: brandB }, clock, cache)).error, "NOT_FOUND");

    const completed = await completeManualEvidence(db, member.id, completeInput, clock, cache);
    assert.equal(completed.error, undefined);
    assert.equal(completed.observation.evidenceState, "complete");
    assert.equal(completed.observation.ownerId, owner.id);
    assert.equal((await readObservation(db, owner.id, completed.observation.id))?.observation.evidenceState, "complete");

    const consumerAfter = await readEvidenceOverview(db, owner.id, {
      brandId: brandA,
      sourceMode: "consumer_ui",
    }, cache, clock);
    assert.equal(consumerAfter.sampleCount, 1);

    // Freezing brandA returns NOT_ENTITLED to authorized member/owner, NOT_FOUND to outsider.
    const freeze = () => queryWithParameters(db, "UPDATE brand SET frozen_at = ?, restore_until = ? WHERE id = ?",
      [time, "2026-12-29T08:00:00.000Z", brandA]);
    const unfreeze = () => queryWithParameters(db, "UPDATE brand SET frozen_at = NULL, restore_until = NULL WHERE id = ?", [brandA]);
    await freeze();
    assert.equal((await appendReferenceLink(db, member.id, {
      ...refInput,
      operationId: randomUUID(),
      rawUrl: "https://search.example/frozen",
    }, clock, cache)).error, "NOT_ENTITLED");
    assert.equal((await appendReferenceLink(db, outsider.id, {
      ...refInput,
      operationId: randomUUID(),
      rawUrl: "https://search.example/frozen-outsider",
    }, clock, cache)).error, "NOT_FOUND");
    const generateForMember = () => executeAnalysisDraft(db, member.id, ingested.observation.id, { action: "generate" }, {
      clock, env: aiEnv, fetchImpl, cache,
    });
    const draftRows = () => queryWithParameters(db, "SELECT id, status FROM answer_analysis_draft WHERE observation_id = ? ORDER BY id",
      [ingested.observation.id]);
    const originalDrafts = await draftRows();
    const previousCalls = aiCalls;
    assert.equal((await generateForMember()).error, "NOT_ENTITLED");
    assert.equal(aiCalls, previousCalls);
    await unfreeze();

    beforeDraftReply = freeze;
    assert.equal((await generateForMember()).error, "NOT_ENTITLED");
    assert.equal(aiCalls, previousCalls + 1);
    assert.deepEqual(await draftRows(), originalDrafts);
    await unfreeze();

    // Revoking member grant immediately revokes both read and write (even replaying prior operationId).
    beforeDraftReply = async () => {
      const revoked = await revokeBrandGrant(db, owner.id, memberGrant.grant.id, time);
      assert.ok(revoked.grant);
    };
    assert.equal((await generateForMember()).error, "NOT_FOUND");
    assert.equal(aiCalls, previousCalls + 2);
    assert.deepEqual(await draftRows(), originalDrafts);
    beforeDraftReply = undefined;
    assert.equal(await readObservation(db, member.id, ingested.observation.id), null);
    assert.equal(await readManualEvidenceContext(db, member.id, brandA), null);
    assert.equal((await ingestAdoptedObservation(db, member.id, ingestInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await submitManualEvidence(db, member.id, manualInput(brandA), clock, cache)).error, "NOT_FOUND");
    assert.equal((await completeManualEvidence(db, member.id, completeInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await appendReferenceLink(db, member.id, refInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await reviseAnalysis(db, member.id, reviseInput, clock, cache)).error, "NOT_FOUND");
    assert.equal((await generateForMember()).error, "NOT_FOUND");
    assert.equal(aiCalls, previousCalls + 2);
  });
}
