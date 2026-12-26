import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { saveApprovalPolicy } from "../../src/features/approval-policy/commands.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import {
  approveContent,
  confirmBrief,
  exportConfirm,
  exportPreflight,
  generateBatch,
  readContentVersion,
  readDeliveryPackage,
  registerAsset,
  saveBriefDraft,
  submitReview,
  updateVariant,
} from "../../src/features/content/commands.ts";
import {
  buildBoundFactDetails,
  computeLineDiff,
  detectUnboundNumericClaims,
} from "../../src/features/content/version-review.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { changePlatformRole, ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const storageEnv = {
  S3_ENDPOINT: "http://127.0.0.1:9",
  S3_REGION: "us-east-1",
  S3_BUCKET: "app-files",
  S3_ACCESS_KEY_ID: "local-app",
  S3_SECRET_ACCESS_KEY: "s3-secret-not-for-logs",
  S3_FORCE_PATH_STYLE: "true",
};

function memoryStorage() {
  const objects = new Map();
  return {
    async putAndReadBack({ key, body, contentType }) {
      const sha256 = createHash("sha256").update(body).digest("hex");
      objects.set(key, body);
      return { ok: true, status: "ready", bucket: "app-files", key, byteSize: body.byteLength, sha256, contentType };
    },
    async getObject({ key }) {
      const body = objects.get(key);
      if (!body) return { ok: false, status: "failed", code: "unavailable" };
      return { ok: true, body, byteSize: body.byteLength, sha256: createHash("sha256").update(body).digest("hex") };
    },
    async deleteObject() {
      return { ok: true };
    },
    async presignGet() {
      return { ok: false, status: "failed", code: "unavailable" };
    },
  };
}

const time = "2026-11-20T11:00:00.000Z";
const later = "2026-11-20T12:00:00.000Z";
const clock = () => time;
const factClock = () => new Date(time);

const baseFact = {
  ...emptyFields,
  category: "price",
  title: "公开报价说明",
  claim: "标准版售价 100 CNY",
  sourceType: "internal",
  sourceReference: "PRIVATE-INTERNAL-ATTACHMENT.pdf",
  sourceLocator: "第 1 节",
  sourceExcerpt: "公开摘录：标准版报价 100 CNY",
  sourceDate: "2026-11-18",
  permission: "public",
  validity: "dated",
  validThrough: "2026-12-31",
};

function makeFactVersion(overrides = {}) {
  return {
    id: randomUUID(),
    factId: randomUUID(),
    version: 1,
    entityVersion: 1,
    revision: 2,
    state: "approved",
    createdAt: time,
    confirmedBy: "owner",
    confirmedAt: time,
    revokedAt: null,
    fields: { ...baseFact, ...overrides.fields },
    ...overrides,
  };
}

test("pure: computeLineDiff handles insertions, deletions, modifications, and CRLF", () => {
  const same = computeLineDiff("line 1\r\nline 2", "line 1\nline 2");
  assert.equal(same.addedCount, 0);
  assert.equal(same.removedCount, 0);
  assert.equal(same.lines.length, 2);

  const changed = computeLineDiff("alpha\nbeta\ngamma", "alpha\nbeta updated\ngamma\ndelta");
  assert.equal(changed.removedCount, 1);
  assert.equal(changed.addedCount, 2);
  assert.deepEqual(
    changed.lines.map((line) => [line.type, line.text]),
    [
      ["equal", "alpha"],
      ["removed", "beta"],
      ["added", "beta updated"],
      ["equal", "gamma"],
      ["added", "delta"],
    ],
  );
});

test("pure: detectUnboundNumericClaims catches unbound price/metric numbers and skips syntax tokens", () => {
  const validFact = makeFactVersion({
    fields: {
      ...baseFact,
      claim: "标准版售价 100 CNY，服务可用性目标 99.9%",
      sourceExcerpt: "公开报价 100 CNY",
    },
  });

  const clean = detectUnboundNumericClaims({
    title: "B2B 平台 v1 公开报价指南",
    bodyMarkdown: [
      "# Q1. 报价说明",
      "1. 标准版售价 100 CNY，可用性 99.9%。",
      "参考链接：https://example.com/pricing?tier=999",
      `_Bound fact: ${validFact.id}_`,
      '<img src="https://example.com/a.png" onerror="alert(777)">',
    ].join("\n"),
    usableFacts: [validFact],
  });
  assert.deepEqual(clean, []);

  const flagged = detectUnboundNumericClaims({
    title: "限时优惠 ¥299",
    bodyMarkdown: [
      "标准版售价 100 CNY。",
      "企业版支持 500 家门店，响应延迟低于 50ms，准确率 99.99%。",
    ].join("\n"),
    usableFacts: [validFact],
  });
  assert.ok(flagged.some((item) => item.location === "title" && item.value === "299" && item.kind === "price"));
  assert.ok(flagged.some((item) => item.location === "body" && item.line === 2 && item.value === "500"));
  assert.ok(flagged.some((item) => item.location === "body" && item.line === 2 && item.value === "50" && item.kind === "metric"));
  assert.ok(flagged.some((item) => item.location === "body" && item.line === 2 && item.value === "99.99" && item.kind === "metric"));

  // Once the supporting fact is no longer in usableFacts, 100 and 99.9 become unbound.
  const withoutFact = detectUnboundNumericClaims({
    title: "报价说明",
    bodyMarkdown: "标准版售价 100 CNY，可用性 99.9%。",
    usableFacts: [],
  });
  assert.deepEqual(withoutFact.map((item) => item.value).sort(), ["100", "99.9"]);
});

test("pure: buildBoundFactDetails redacts internal sourceReference, private excerpts, and fragment metadata", () => {
  const internalFact = makeFactVersion({
    fields: {
      ...baseFact,
      sourceType: "internal",
      sourceReference: "SECRET-INTERNAL-FILE.docx",
      sourceExcerpt: "公开摘录",
      permission: "public",
    },
    originalFragment: { id: randomUUID(), authorId: "u1" },
  });
  const privateFact = makeFactVersion({
    fields: {
      ...baseFact,
      sourceType: "url",
      sourceReference: "https://internal.example.com/private",
      sourceExcerpt: "PRIVATE-EXCERPT-MUST-NOT-LEAK",
      claim: "PRIVATE-CLAIM-MUST-NOT-LEAK",
      permission: "private",
    },
  });
  const expiredFact = makeFactVersion({
    fields: { ...baseFact, validThrough: "2026-11-01" },
  });
  const revokedFact = makeFactVersion({ state: "revoked", revokedAt: time });
  const missingId = randomUUID();

  const details = buildBoundFactDetails(
    [internalFact.id, privateFact.id, expiredFact.id, revokedFact.id, missingId],
    [internalFact, privateFact, expiredFact, revokedFact],
    new Set([internalFact.id]),
    "2026-11-20",
  );
  const byId = Object.fromEntries(details.map((item) => [item.factVersionId, item]));
  assert.equal(byId[internalFact.id].status, "valid");
  assert.equal(byId[internalFact.id].sourceReference, null);
  assert.equal(byId[internalFact.id].sourceExcerpt, "公开摘录");
  assert.equal("originalFragment" in byId[internalFact.id], false);
  assert.equal(byId[privateFact.id].status, "ineligible");
  assert.equal(byId[privateFact.id].sourceExcerpt, null);
  assert.equal(byId[privateFact.id].claim, null);
  assert.equal(byId[privateFact.id].sourceReference, null);
  assert.equal(byId[expiredFact.id].status, "expired");
  assert.equal(byId[revokedFact.id].status, "revoked");
  assert.equal(byId[missingId].status, "missing");
});

async function addUser(db, name) {
  const id = randomUUID();
  const email = `${id}@example.invalid`;
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, name, email, db.kind === "sqlite" ? 1 : true],
  );
  await ensurePersonalGroup(db, id, `${name}组`, time);
  return { id, email };
}

async function addBrand(db, ownerId, name) {
  const brandId = randomUUID();
  const groupId = await ensurePersonalGroup(db, ownerId, `${name}组`, time);
  const brands = new BrandDao(db);
  await brands.insertBrand(ownerId, brandId, time, groupId);
  await brands.insertVersion(brandId, 1, {
    name,
    description: "Synthetic brand for version diff verification",
    website: "https://diff.example.com",
    aliases: [],
    region: "CN",
    language: "zh-CN",
    competitors: [],
    questions: [],
  }, time);
  return brandId;
}

async function approveFact(db, ownerId, brandId, overrides = {}) {
  const id = randomUUID();
  const scope = { ownerId, brandId };
  const run = (command) => executeFactCommand(db, scope, command, factClock);
  assert.deepEqual(await run({ action: "create", id, previousId: null, fields: { ...baseFact, ...overrides } }), { id });
  assert.deepEqual(await run({ action: "submit", id, revision: 1 }), { id });
  assert.deepEqual(await run({ action: "approve", id, revision: 2, confirmed: true, conflictId: null, revokeConflict: false }), { id });
  return id;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: version diff, legacy backfill, unbound claim gate, fact revocation/expiry, and role isolation`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const [owner, reviewer, readonly, admin, outsider] = await Promise.all([
      addUser(db, "负责人"),
      addUser(db, "审核员"),
      addUser(db, "只读成员"),
      addUser(db, "跨组管理员"),
      addUser(db, "外部用户"),
    ]);
    const promoted = await changePlatformRole(db, {
      action: "grant",
      operatorId: admin.id,
      userId: admin.id,
      reason: "initial-setup",
    });
    assert.equal(promoted.status, "allowed");
    const brandId = await addBrand(db, owner.id, "差异校验品牌");
    assert.ok("grant" in await grantBrandMember(db, owner.id, { userId: reviewer.id, brandId, role: "member" }, time));
    assert.ok("grant" in await grantBrandMember(db, owner.id, { userId: readonly.id, brandId, role: "read_only" }, time));

    const factId = await approveFact(db, owner.id, brandId);
    const savedBrief = await saveBriefDraft(db, owner.id, {
      action: "save-brief-draft",
      brandId,
      operationId: randomUUID(),
      questionCluster: "diff-cluster",
      fields: {
        audience: "品牌负责人",
        targetGap: "缺少价格与差异说明",
        applicableBoundary: "仅公开报价页",
        primaryPage: "https://diff.example.com/pricing",
        conversionAction: "预约演示",
        templateKind: "fact_faq",
        titleCandidates: ["初始报价说明"],
        factVersionIds: [factId],
        competitorSource: null,
      },
    }, clock);
    assert.equal(savedBrief.error, undefined);
    assert.equal((await confirmBrief(db, owner.id, {
      action: "confirm-brief", brandId, briefId: savedBrief.briefId, operationId: randomUUID(),
    }, clock)).error, undefined);

    const batch = await generateBatch(db, owner.id, {
      action: "generate-batch", brandId, operationId: randomUUID(), briefIds: [savedBrief.briefId],
    }, clock);
    const versionId = batch.units[0].contentVersionId;
    assert.ok(versionId);

    // 1. First draft has no prior baseline and shows valid bound fact details without internal sourceReference.
    const initial = await readContentVersion(db, owner.id, versionId, clock);
    assert.equal(initial.versionDiff.primary.baselineKind, "none");
    assert.equal(initial.boundFacts.length, 1);
    assert.equal(initial.boundFacts[0].status, "valid");
    assert.equal(initial.boundFacts[0].sourceReference, null);
    assert.equal(initial.boundFacts[0].sourceExcerpt, baseFact.sourceExcerpt);
    assert.deepEqual(initial.unboundClaims, []);

    // 2. Register image, verify labeling, approve, and export formal package.
    const storage = memoryStorage();
    const pkgOpts = { env: storageEnv, storage, now: new Date(time) };
    const asset = (await registerAsset(db, owner.id, {
      action: "register-asset",
      brandId,
      operationId: randomUUID(),
      kind: "cover",
      source: "品牌图库",
      rightsStatement: "自有版权",
      visibility: "public",
      reviewStatus: "approved",
      contentRef: "ref://cover-1",
    }, clock, pkgOpts)).asset;
    assert.equal((await updateVariant(db, owner.id, {
      action: "update-variant",
      brandId,
      versionId,
      operationId: randomUUID(),
      labelingProfileVersion: "v1",
      labelingProfileStatus: "verified",
    }, clock)).error, undefined);
    const preApprovalEdited = await readContentVersion(db, owner.id, versionId, clock);
    assert.equal(preApprovalEdited.versionDiff.primary.baselineKind, "previous_saved");
    assert.equal(preApprovalEdited.versionDiff.primary.labelingProfile.changed, true);
    assert.equal((await submitReview(db, owner.id, {
      action: "submit-review", brandId, versionId, operationId: randomUUID(),
    }, clock)).status, "in_review");
    const firstApproval = await approveContent(db, owner.id, {
      action: "approve-content", brandId, versionId, operationId: randomUUID(),
    }, clock);
    assert.equal(firstApproval.status, "approved");

    // Simulate legacy approval without snapshot_json to verify backfill on next edit.
    await queryWithParameters(db, "UPDATE content_approval SET snapshot_json = NULL WHERE id = ?", [firstApproval.approvalId]);

    const preOk = await exportPreflight(db, owner.id, {
      action: "export-preflight", brandId, operationId: randomUUID(), versionIds: [versionId], mode: "formal",
    }, clock);
    assert.deepEqual(preOk.eligibleVersionIds, [versionId]);
    const expOk = await exportConfirm(db, owner.id, {
      action: "export-confirm", brandId, operationId: preOk.operationId, chosenVersionIds: [versionId],
    }, clock, pkgOpts);
    assert.equal(expOk.packages.length, 1);
    const firstPackageId = expOk.packages[0].id;
    assert.equal(expOk.packages[0].doNotReuse, false);

    // 3. Edit approved version with title/body/image/channel changes + unbound price & metric -> invalidated.
    const origBody = (await readContentVersion(db, owner.id, versionId, clock)).version.bodyMarkdown;
    const edited = await updateVariant(db, owner.id, {
      action: "update-variant",
      brandId,
      versionId,
      operationId: randomUUID(),
      title: "修改后标题 ¥299",
      bodyMarkdown: `${origBody}\n新增未绑定性能指标：响应 50ms，准确率 99.99%。`,
      imageAssetIds: [asset.id],
      targetChannel: "wechat_official",
    }, () => later);
    assert.equal(edited.invalidated, true);
    assert.equal(edited.status, "invalidated");

    // Legacy approval snapshot must have been backfilled by updateVariant.
    const [backfilledRow] = await queryWithParameters(
      db,
      "SELECT snapshot_json AS \"snapshotJson\" FROM content_approval WHERE id = ?",
      [firstApproval.approvalId],
    );
    assert.ok(backfilledRow.snapshotJson);

    const afterEdit = await readContentVersion(db, owner.id, versionId, () => later);
    assert.equal(afterEdit.versionDiff.primary.baselineKind, "last_approved");
    assert.equal(afterEdit.versionDiff.primary.fingerprintChanged, true);
    assert.equal(afterEdit.versionDiff.primary.title.changed, true);
    assert.equal(afterEdit.versionDiff.primary.body.changed, true);
    assert.ok(afterEdit.versionDiff.primary.body.addedCount >= 1);
    assert.equal(afterEdit.versionDiff.primary.images.changed, true);
    assert.equal(afterEdit.versionDiff.primary.images.afterCount, 1);
    assert.equal(afterEdit.versionDiff.primary.targetChannel.changed, true);
    assert.ok(afterEdit.versionDiff.primary.invalidationReasons.includes("title"));
    assert.ok(afterEdit.versionDiff.primary.invalidationReasons.includes("body"));
    assert.ok(afterEdit.versionDiff.primary.invalidationReasons.includes("images"));
    assert.ok(afterEdit.versionDiff.primary.invalidationReasons.includes("channel"));
    assert.ok(afterEdit.unboundClaims.some((item) => item.value === "299" && item.kind === "price"));
    assert.ok(afterEdit.unboundClaims.some((item) => item.value === "99.99" && item.kind === "metric"));
    assert.equal(afterEdit.packages[0].doNotReuse, true);

    // Formal preflight must block with APPROVAL_REQUIRED and UNGROUNDED_CLAIM.
    const preBlocked = await exportPreflight(db, owner.id, {
      action: "export-preflight", brandId, operationId: randomUUID(), versionIds: [versionId], mode: "formal",
    }, () => later);
    assert.deepEqual(preBlocked.eligibleVersionIds, []);
    assert.ok(preBlocked.items[0].blockers.includes("APPROVAL_REQUIRED"));
    assert.ok(preBlocked.items[0].blockers.includes("UNGROUNDED_CLAIM"));
    assert.ok(preBlocked.items[0].unboundClaims.length >= 2);

    // 4. Role isolation: read_only and cross-group admin can read diff & public excerpt, no internal IDs/assets/packages.
    for (const viewer of [readonly, admin]) {
      const view = await readContentVersion(db, viewer.id, versionId, () => later);
      assert.equal(view.readOnly, true);
      assert.equal(view.versionDiff.primary.baselineKind, "last_approved");
      assert.deepEqual(view.versionDiff.primary.images.addedIds, []);
      assert.equal(view.versionDiff.primary.images.addedCount, 1);
      assert.deepEqual(view.assets, []);
      assert.deepEqual(view.packages, []);
      assert.equal(view.boundFacts[0].sourceExcerpt, baseFact.sourceExcerpt);
      assert.equal(view.boundFacts[0].sourceReference, null);
      assert.equal(await submitReview(db, viewer.id, {
        action: "submit-review", brandId, versionId, operationId: randomUUID(),
      }, () => later).then((r) => r.error), "NOT_FOUND");
    }
    assert.equal((await readContentVersion(db, outsider.id, versionId, () => later)).error, "NOT_FOUND");

    // 5. Second edit keeps last_approved as primary and previous_saved as alternative.
    await updateVariant(db, owner.id, {
      action: "update-variant",
      brandId,
      versionId,
      operationId: randomUUID(),
      title: "初始报价说明",
      bodyMarkdown: origBody,
      targetChannel: "primary_page",
    }, () => later);
    const afterRestore = await readContentVersion(db, owner.id, versionId, () => later);
    assert.equal(afterRestore.versionDiff.primary.baselineKind, "last_approved");
    assert.ok(afterRestore.versionDiff.alternatives.some((alt) => alt.baselineKind === "previous_saved"));
    assert.deepEqual(afterRestore.unboundClaims, []);

    // 6. Expiry clock blocks submitReview & marks bound fact expired; old package stays readable with doNotReuse: true.
    const expiredTime = "2027-01-02T00:00:00.000Z";
    const expiredView = await readContentVersion(db, owner.id, versionId, () => expiredTime);
    assert.equal(expiredView.boundFacts[0].status, "expired");
    assert.equal(expiredView.packages[0].doNotReuse, true);
    assert.equal((await submitReview(db, owner.id, {
      action: "submit-review", brandId, versionId, operationId: randomUUID(),
    }, () => expiredTime)).error, "FACT_INVALID");

    // 7. Re-approve cleanly, export second package, then revoke fact -> immediate doNotReuse & blocked submit/export.
    assert.equal((await submitReview(db, owner.id, {
      action: "submit-review", brandId, versionId, operationId: randomUUID(),
    }, () => later)).status, "in_review");
    const policy = await saveApprovalPolicy(db, owner.id, {
      brandId,
      dualControl: true,
      duties: [{ userId: reviewer.id, factApprover: true, contentApprover: true }],
    }, time);
    assert.equal(policy.dualControl, true);
    const secondApproval = await approveContent(db, reviewer.id, {
      action: "approve-content", brandId, versionId, operationId: randomUUID(),
    }, () => later);
    assert.equal(secondApproval.status, "approved");
    const [secondSnap] = await queryWithParameters(
      db,
      "SELECT snapshot_json AS \"snapshotJson\" FROM content_approval WHERE id = ?",
      [secondApproval.approvalId],
    );
    assert.ok(secondSnap.snapshotJson);

    const pre2 = await exportPreflight(db, owner.id, {
      action: "export-preflight", brandId, operationId: randomUUID(), versionIds: [versionId], mode: "formal",
    }, () => later);
    assert.deepEqual(pre2.eligibleVersionIds, [versionId]);
    const exp2 = await exportConfirm(db, owner.id, {
      action: "export-confirm", brandId, operationId: pre2.operationId, chosenVersionIds: [versionId],
    }, () => later, pkgOpts);
    assert.equal(exp2.packages.length, 1);

    // 7b. A second draft from the same confirmed Brief compares against the prior Brief version.
    const siblingBatch = await generateBatch(db, owner.id, {
      action: "generate-batch", brandId, operationId: randomUUID(), briefIds: [savedBrief.briefId],
    }, () => later);
    const siblingVersionId = siblingBatch.units[0].contentVersionId;
    assert.ok(siblingVersionId && siblingVersionId !== versionId);
    const siblingView = await readContentVersion(db, owner.id, siblingVersionId, () => later);
    assert.equal(siblingView.versionDiff.primary.baselineKind, "prior_brief_version");
    assert.equal(siblingView.versionDiff.primary.baselineVersionId, versionId);

    assert.deepEqual(await executeFactCommand(db, { ownerId: owner.id, brandId }, {
      action: "revoke", id: factId, revision: 3, confirmed: true,
    }, factClock), { id: factId });

    const revokedView = await readContentVersion(db, owner.id, versionId, () => later);
    assert.equal(revokedView.boundFacts[0].status, "revoked");
    assert.ok(revokedView.packages.every((pkg) => pkg.doNotReuse === true));
    const readableOld = await readDeliveryPackage(db, owner.id, firstPackageId, pkgOpts);
    assert.equal(readableOld.error, undefined);
    assert.equal(readableOld.package.doNotReuse, true);
    const preRevoked = await exportPreflight(db, owner.id, {
      action: "export-preflight", brandId, operationId: randomUUID(), versionIds: [versionId], mode: "formal",
    }, () => later);
    assert.ok(preRevoked.items[0].blockers.includes("FACT_INVALID"));
    assert.deepEqual(preRevoked.eligibleVersionIds, []);
  });
}
