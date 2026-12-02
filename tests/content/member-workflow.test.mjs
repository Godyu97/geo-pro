import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { saveApprovalPolicy } from "../../src/features/approval-policy/commands.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  approveChannelVariant,
  approveContent,
  confirmBrief,
  exportChannelVariant,
  generateBatch,
  markPublicationRemoved,
  readChannelVariant,
  readChannelVariants,
  readContentVersion,
  readPublication,
  readPublicationEvidence,
  rejectContent,
  saveChannelVariant,
  saveBriefDraft,
  submitManualEvidence,
  submitPublication,
  submitReview,
  updateVariant,
  verifyPublication,
} from "../../src/features/content/commands.ts";
import { publishChannelProfile } from "../../src/features/channel-variants/commands.ts";
import { grantBrandMember, revokeBrandGrant } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-26T12:00:00.000Z";
const later = "2026-11-26T13:00:00.000Z";
const clock = () => time;
const laterClock = () => later;
const factClock = () => new Date(time);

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
    async putAndReadBack(input) {
      const { createHash } = await import("node:crypto");
      const copy = Uint8Array.from(input.body);
      const sha256 = createHash("sha256").update(copy).digest("hex");
      objects.set(input.key, {
        body: copy,
        byteSize: copy.byteLength,
        sha256,
        contentType: input.contentType,
      });
      return {
        ok: true,
        status: "ready",
        bucket: storageEnv.S3_BUCKET,
        key: input.key,
        byteSize: copy.byteLength,
        sha256,
        contentType: input.contentType,
      };
    },
    async getObject(input) {
      const item = objects.get(input.key);
      return item
        ? { ok: true, body: item.body, byteSize: item.byteSize, sha256: item.sha256 }
        : { ok: false, status: "failed", code: "unavailable" };
    },
    async deleteObject(input) {
      objects.delete(input.key);
      return { ok: true };
    },
    async presignGet() {
      return { ok: false, code: "failed" };
    },
  };
}

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const claim = "Synthetic 100 CNY";

const usableFact = {
  ...emptyFields,
  category: "price",
  title: "Synthetic plan price",
  claim,
  sourceType: "url",
  sourceReference: "https://collab.example.com/pricing",
  sourceLocator: "Section 1",
  sourceExcerpt: "Public price excerpt",
  sourceDate: "2026-11-18",
  permission: "public",
  validity: "dated",
  validThrough: "2027-12-31",
};

async function addUser(db, name) {
  const id = randomUUID();
  const email = `${id}@example.invalid`;
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, name, email, db.kind === "sqlite" ? 1 : true],
  );
  return { id, name, email };
}

async function addBrand(db, ownerId, name) {
  const id = randomUUID();
  const groupId = await ensurePersonalGroup(db, ownerId, `${name}组`, time);
  const brands = new BrandDao(db);
  await brands.insertBrand(ownerId, id, time, groupId);
  await brands.insertVersion(id, 1, {
    name,
    description: "Synthetic collaborative brand",
    website: "https://collab.example.com",
    aliases: [],
    region: "CN",
    language: "zh-CN",
    competitors: [],
    questions: [],
  }, time);
  const factId = randomUUID();
  const run = (command) => executeFactCommand(db, { ownerId, brandId: id }, command, factClock);
  assert.deepEqual(await run({ action: "create", id: factId, previousId: null, fields: usableFact }), { id: factId });
  assert.deepEqual(await run({ action: "submit", id: factId, revision: 1 }), { id: factId });
  assert.deepEqual(await run({
    action: "approve", id: factId, revision: 2, confirmed: true, conflictId: null, revokeConflict: false,
  }), { id: factId });
  return { brandId: id, factId };
}

async function draftVersion(db, actorId, brandId, factId, title = "协同测试稿件") {
  const saved = await saveBriefDraft(db, actorId, {
    action: "save-brief-draft",
    brandId,
    operationId: randomUUID(),
    questionCluster: `cluster-${randomUUID()}`,
    fields: {
      audience: "运维团队",
      targetGap: "缺少价格说明",
      applicableBoundary: "仅合成测试",
      primaryPage: "https://collab.example.com/pricing",
      conversionAction: "预约演示",
      templateKind: "fact_faq",
      titleCandidates: [title],
      factVersionIds: [factId],
      competitorSource: null,
    },
  }, clock);
  assert.equal(saved.error, undefined);
  assert.equal((await confirmBrief(db, actorId, {
    action: "confirm-brief", brandId, briefId: saved.briefId, operationId: randomUUID(),
  }, clock)).error, undefined);
  const batch = await generateBatch(db, actorId, {
    action: "generate-batch", brandId, operationId: randomUUID(), briefIds: [saved.briefId],
  }, clock);
  assert.equal(batch.error, undefined);
  const versionId = batch.units[0].contentVersionId;
  assert.ok(versionId);
  return versionId;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: independent channel approval checks the latest author, review fingerprint, facts and brand access`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const [owner, editor, reviewer, readonly, outsider] = await Promise.all([
      addUser(db, "Owner"), addUser(db, "Editor"), addUser(db, "Reviewer"),
      addUser(db, "Read-only"), addUser(db, "Outsider"),
    ]);
    const { brandId, factId } = await addBrand(db, owner.id, "Channel workflow");
    const otherBrand = await addBrand(db, outsider.id, "Unrelated brand");
    const editorGrant = await grantBrandMember(db, owner.id, { userId: editor.id, brandId, role: "member" }, time);
    await grantBrandMember(db, owner.id, { userId: reviewer.id, brandId, role: "member" }, time);
    await grantBrandMember(db, owner.id, { userId: readonly.id, brandId, role: "read_only" }, time);
    const policy = await saveApprovalPolicy(db, owner.id, {
      brandId,
      dualControl: true,
      duties: [editor, reviewer].map(({ id }) => ({ userId: id, factApprover: false, contentApprover: true })),
    }, time);
    assert.equal(policy.dualControl, true);

    const versionId = await draftVersion(db, editor.id, brandId, factId);
    const command = { brandId, versionId, operationId: randomUUID() };
    await updateVariant(db, editor.id, {
      ...command, action: "update-variant", labelingProfileStatus: "verified", labelingProfileVersion: "v1",
    }, clock);
    await submitReview(db, editor.id, { ...command, action: "submit-review" }, clock);
    const master = await approveContent(db, reviewer.id, { ...command, action: "approve-content" }, clock);
    assert.equal(master.status, "approved");
    const { version } = await readContentVersion(db, editor.id, versionId);
    const channel = version.targetChannel;
    const profile = await publishChannelProfile(db, owner.id, { brandId, channelKey: channel, maxCharacters: null, note: "Channel profile" }, clock);
    const save = { ...command, channel, action: "save-channel-variant", profileVersionId: profile.version.id };
    const approval = { ...command, channel, action: "approve-channel-variant" };
    const delivery = { ...command, channel, action: "export-channel-variant" };
    const options = { env: storageEnv, storage: memoryStorage(), now: new Date(time) };

    const draft = await saveChannelVariant(db, editor.id, { ...save, bodyMarkdown: version.bodyMarkdown.replace("100", "101") }, clock);
    assert.equal(draft.variant.rejection, "body_diverged");
    assert.equal((await exportChannelVariant(db, editor.id, delivery, clock, options)).error, "VARIANT_REAPPROVAL_REQUIRED");
    assert.equal((await approveChannelVariant(db, editor.id, approval, clock)).error, "SEPARATION");
    const noChange = await saveChannelVariant(db, reviewer.id, { ...save, bodyMarkdown: draft.variant.bodyMarkdown.replaceAll("\n", "\r\n") }, clock);
    assert.equal(noChange.replayed, true);
    assert.equal((await approveChannelVariant(db, editor.id, approval, clock)).error, "SEPARATION");

    const saved = await saveChannelVariant(db, editor.id, { ...save, bodyMarkdown: version.bodyMarkdown.replaceAll("\n", "\r\n") }, laterClock);
    assert.equal(saved.variant.bodyMarkdown, version.bodyMarkdown);
    assert.equal((await approveChannelVariant(db, reviewer.id, { ...approval, expectedFingerprint: draft.variant.reviewFingerprint }, laterClock)).error, "OPERATION_CONFLICT");
    const approved = await approveChannelVariant(db, reviewer.id, { ...approval, expectedFingerprint: saved.variant.reviewFingerprint }, laterClock);
    assert.notEqual(approved.approvalId, master.approvalId);
    assert.equal((await approveContent(db, reviewer.id, { ...command, action: "approve-content" }, laterClock)).approvalId, master.approvalId);
    const detail = await readContentVersion(db, editor.id, versionId);
    assert.equal(detail.approvals.find(({ id }) => id === approved.approvalId)?.actorId, reviewer.id);
    const attempts = await queryWithParameters(db, "SELECT actor_id, reason FROM approval_attempt WHERE brand_id = ? AND version_id = ?", [brandId, draft.variant.id]);
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every((row) => row.actor_id === editor.id && row.reason === "separation"));

    assert.equal((await readChannelVariants(db, readonly.id, versionId)).readOnly, true);
    assert.equal((await readChannelVariant(db, outsider.id, draft.variant.id)).error, "NOT_FOUND");
    assert.equal((await readChannelVariants(db, outsider.id, versionId)).error, "NOT_FOUND");
    assert.equal((await exportChannelVariant(db, outsider.id, { ...delivery, brandId: otherBrand.brandId }, clock, options)).error, "NOT_FOUND");
    assert.equal((await approveChannelVariant(db, readonly.id, approval, clock)).error, "FORBIDDEN");
    assert.equal((await exportChannelVariant(db, readonly.id, delivery, clock, options)).error, "FORBIDDEN");
    const exported = await exportChannelVariant(db, editor.id, delivery, laterClock, options);
    assert.equal(exported.package.approvalId, approved.approvalId);

    const adapted = await saveChannelVariant(db, editor.id, { ...save, bodyMarkdown: version.bodyMarkdown.replace("100", "102") }, laterClock);
    assert.equal(adapted.variant.rejection, "body_diverged");
    assert.equal((await exportChannelVariant(db, editor.id, delivery, laterClock, options)).error, "VARIANT_REAPPROVAL_REQUIRED");
    const adaptedApproved = await approveChannelVariant(db, reviewer.id, { ...approval, expectedFingerprint: adapted.variant.reviewFingerprint }, laterClock);
    const adaptedExport = await exportChannelVariant(db, editor.id, delivery, laterClock, options);
    assert.equal(adaptedExport.package.approvalId, adaptedApproved.approvalId);

    const expiredClock = () => "2028-01-02T12:00:00.000Z";
    assert.equal((await approveChannelVariant(db, reviewer.id, approval, expiredClock)).error, "FACT_INVALID");
    assert.equal((await exportChannelVariant(db, editor.id, delivery, expiredClock, options)).error, "FACT_INVALID");
    assert.equal((await readContentVersion(db, editor.id, versionId)).packages.length, 2);
    assert.ok("grant" in await revokeBrandGrant(db, owner.id, editorGrant.grant.id, later));
    assert.equal((await readChannelVariant(db, editor.id, draft.variant.id)).error, "NOT_FOUND");
    assert.equal((await exportChannelVariant(db, editor.id, delivery, laterClock, options)).error, "NOT_FOUND");
  });

  test(`${kind}: single-control group members complete edit, review, reject/approve, backfill, verify, and respect read_only/revocation`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const storage = memoryStorage();
    const options = { env: storageEnv, storage, now: new Date(time) };

    const [owner, editor, peerMember, readOnly, outsider] = await Promise.all([
      addUser(db, "负责人"),
      addUser(db, "编辑成员"),
      addUser(db, "协作审核员"),
      addUser(db, "只读成员"),
      addUser(db, "外部用户"),
    ]);
    const { brandId, factId } = await addBrand(db, owner.id, "单人协作测试品牌");
    const otherBrand = await addBrand(db, outsider.id, "外部私密品牌");

    const editorGrant = await grantBrandMember(db, owner.id, { userId: editor.id, brandId, role: "member" }, time);
    assert.equal("grant" in editorGrant, true);
    assert.equal("grant" in await grantBrandMember(db, owner.id, { userId: peerMember.id, brandId, role: "member" }, time), true);
    assert.equal("grant" in await grantBrandMember(db, owner.id, { userId: readOnly.id, brandId, role: "read_only" }, time), true);

    const versionId = await draftVersion(db, editor.id, brandId, factId);
    const edited = await updateVariant(db, editor.id, {
      action: "update-variant",
      brandId,
      versionId,
      operationId: randomUUID(),
      title: "成员编辑后的标题",
      labelingProfileStatus: "verified",
      labelingProfileVersion: "v1",
    }, clock);
    assert.equal(edited.error, undefined);

    const submitted = await submitReview(db, editor.id, {
      action: "submit-review", brandId, versionId, operationId: randomUUID(),
    }, clock);
    assert.equal(submitted.status, "in_review");

    // Read-only member cannot write or approve/reject.
    assert.equal((await rejectContent(db, readOnly.id, {
      action: "reject-content", brandId, versionId, operationId: randomUUID(),
    }, clock)).error, "FORBIDDEN");
    assert.equal((await approveContent(db, readOnly.id, {
      action: "approve-content", brandId, versionId, operationId: randomUUID(),
    }, clock)).error, "FORBIDDEN");

    // Peer member rejects, records actual actorId, editor edits & resubmits, peer approves.
    const rejected = await rejectContent(db, peerMember.id, {
      action: "reject-content", brandId, versionId, operationId: randomUUID(),
    }, clock);
    assert.equal(rejected.status, "rejected");

    const updated = await updateVariant(db, editor.id, {
      action: "update-variant",
      brandId,
      versionId,
      operationId: randomUUID(),
      title: "成员修订后标题",
    }, laterClock);
    assert.equal(updated.error, undefined);

    assert.equal((await submitReview(db, editor.id, {
      action: "submit-review", brandId, versionId, operationId: randomUUID(),
    }, laterClock)).status, "in_review");

    const approved = await approveContent(db, peerMember.id, {
      action: "approve-content", brandId, versionId, operationId: randomUUID(),
    }, laterClock);
    assert.equal(approved.status, "approved");

    const detail = await readContentVersion(db, editor.id, versionId);
    assert.equal(detail.error, undefined);
    assert.equal(detail.version.authorId, editor.id);
    assert.equal(detail.version.submittedBy, editor.id);
    assert.equal(detail.approvals[0].actorId, peerMember.id);
    assert.equal(detail.approvals[1].actorId, peerMember.id);
    assert.equal(detail.actors[editor.id].email, editor.email);
    assert.equal(detail.actors[peerMember.id].email, peerMember.email);

    // Member backfills publication and runs public check; records show actual actor.
    const pub = await submitPublication(db, editor.id, {
      action: "submit-publication",
      brandId,
      versionId,
      operationId: randomUUID(),
      targetAccount: "官网专栏",
      pageUrl: "https://collab.example.com/pricing",
      publisherId: editor.id,
      claimedPublishedAt: time,
      channelDeclaration: "official_site",
    }, laterClock);
    assert.equal(pub.status, "submitted");

    // Read-only cannot submit, verify, or submit manual evidence.
    assert.equal((await submitPublication(db, readOnly.id, {
      action: "submit-publication",
      brandId,
      versionId,
      operationId: randomUUID(),
      targetAccount: "只读越权",
      pageUrl: "https://collab.example.com/ro",
      publisherId: readOnly.id,
      claimedPublishedAt: time,
      channelDeclaration: "ro",
    }, laterClock)).error, "FORBIDDEN");
    assert.equal((await verifyPublication(db, readOnly.id, {
      action: "verify-publication", brandId, publicationId: pub.publicationId, operationId: randomUUID(),
    }, laterClock)).error, "FORBIDDEN");

    const limited = await verifyPublication(db, peerMember.id, {
      action: "verify-publication",
      brandId,
      publicationId: pub.publicationId,
      operationId: randomUUID(),
      fixturePage: { accessClass: "login_wall", httpStatus: 401, title: "Sign in", bodyText: "Login" },
    }, laterClock);
    assert.equal(limited.status, "access_limited");

    const manual = await submitManualEvidence(db, editor.id, {
      action: "submit-manual-evidence",
      brandId,
      publicationId: pub.publicationId,
      operationId: randomUUID(),
      screenshotRef: "shot.jpg",
      pageMarker: "pricing-1",
      observedAt: later,
      bodyExcerpt: claim,
    }, laterClock, { ...options, file: { fileName: "shot.jpg", contentType: "image/jpeg", body: jpeg } });
    assert.equal(manual.error, undefined);
    assert.equal(manual.status, "verified_manual");

    const pubDetail = await readPublication(db, editor.id, pub.publicationId);
    assert.equal(pubDetail.publication.publisherId, editor.id);
    assert.equal(pubDetail.checks.find((item) => item.method === "public_fetch")?.actorId, peerMember.id);
    assert.equal(pubDetail.checks.find((item) => item.method === "manual_evidence")?.actorId, editor.id);
    assert.equal(pubDetail.actors[editor.id].email, editor.email);
    assert.equal(pubDetail.actors[peerMember.id].email, peerMember.email);

    // Member with download access can read screenshot; read_only and outsider cannot.
    const shotRead = await readPublicationEvidence(db, peerMember.id, pub.publicationId, manual.screenshot.objectId, options);
    assert.deepEqual(shotRead.body, jpeg);
    assert.equal((await readPublicationEvidence(db, readOnly.id, pub.publicationId, manual.screenshot.objectId, options)).error, "FORBIDDEN");
    assert.equal((await readPublicationEvidence(db, outsider.id, pub.publicationId, manual.screenshot.objectId, options)).error, "NOT_FOUND");

    // Predecessors are listed for authorized members too.
    const nextVersion = await draftVersion(db, editor.id, brandId, factId, "第二版协同稿件");
    await updateVariant(db, editor.id, {
      action: "update-variant", brandId, versionId: nextVersion, operationId: randomUUID(),
      labelingProfileStatus: "verified", labelingProfileVersion: "v1",
    }, laterClock);
    await submitReview(db, editor.id, { action: "submit-review", brandId, versionId: nextVersion, operationId: randomUUID() }, laterClock);
    await approveContent(db, peerMember.id, { action: "approve-content", brandId, versionId: nextVersion, operationId: randomUUID() }, laterClock);
    const nextDetail = await readContentVersion(db, editor.id, nextVersion);
    assert.deepEqual(nextDetail.publicationPredecessors.map((item) => item.id), [pub.publicationId]);

    // Cross-brand isolation (AC-M1-08-3).
    assert.equal((await readContentVersion(db, editor.id, await draftVersion(db, outsider.id, otherBrand.brandId, otherBrand.factId))).error, "NOT_FOUND");

    // Revoking member grant immediately blocks reads, writes, and downloads (AC-M1-08-2).
    assert.equal("grant" in await revokeBrandGrant(db, owner.id, editorGrant.grant.id, later), true);
    assert.equal((await readContentVersion(db, editor.id, versionId)).error, "NOT_FOUND");
    assert.equal((await readPublication(db, editor.id, pub.publicationId)).error, "NOT_FOUND");
    assert.equal((await readPublicationEvidence(db, editor.id, pub.publicationId, manual.screenshot.objectId, options)).error, "NOT_FOUND");
    assert.equal((await verifyPublication(db, editor.id, {
      action: "verify-publication", brandId, publicationId: pub.publicationId, operationId: randomUUID(),
    }, laterClock)).error, "NOT_FOUND");
    assert.equal((await markPublicationRemoved(db, editor.id, {
      action: "mark-publication-removed", brandId, publicationId: pub.publicationId, operationId: randomUUID(), reason: "revoked",
    }, laterClock)).error, "NOT_FOUND");
  });

  test(`${kind}: dual-control enforces author/submitter separation and contentApprover duty across members`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;

    const [owner, editor, reviewer, factOnly] = await Promise.all([
      addUser(db, "双人负责人"),
      addUser(db, "双人编辑"),
      addUser(db, "双人内容审核"),
      addUser(db, "双人事实审核"),
    ]);
    const { brandId, factId } = await addBrand(db, owner.id, "双人协作测试品牌");

    for (const user of [editor, reviewer, factOnly]) {
      assert.equal("grant" in await grantBrandMember(db, owner.id, { userId: user.id, brandId, role: "member" }, time), true);
    }
    const savedPolicy = await saveApprovalPolicy(db, owner.id, {
      brandId,
      dualControl: true,
      duties: [
        { userId: reviewer.id, factApprover: false, contentApprover: true },
        { userId: factOnly.id, factApprover: true, contentApprover: false },
      ],
    }, time);
    assert.equal(savedPolicy.dualControl, true);

    // 1. Editor (without duty) drafts and submits -> cannot approve/reject (DUTY), and factOnly cannot approve/reject (DUTY).
    const editorVersion = await draftVersion(db, editor.id, brandId, factId, "编辑提交稿件");
    await submitReview(db, editor.id, { action: "submit-review", brandId, versionId: editorVersion, operationId: randomUUID() }, clock);

    assert.equal((await approveContent(db, editor.id, {
      action: "approve-content", brandId, versionId: editorVersion, operationId: randomUUID(),
    }, clock)).error, "DUTY");
    assert.equal((await rejectContent(db, editor.id, {
      action: "reject-content", brandId, versionId: editorVersion, operationId: randomUUID(),
    }, clock)).error, "DUTY");
    assert.equal((await approveContent(db, factOnly.id, {
      action: "approve-content", brandId, versionId: editorVersion, operationId: randomUUID(),
    }, clock)).error, "DUTY");
    assert.equal((await rejectContent(db, factOnly.id, {
      action: "reject-content", brandId, versionId: editorVersion, operationId: randomUUID(),
    }, clock)).error, "DUTY");

    // Authorized reviewer rejects -> records reviewer, editor resubmits, reviewer approves.
    const rej = await rejectContent(db, reviewer.id, {
      action: "reject-content", brandId, versionId: editorVersion, operationId: randomUUID(),
    }, clock);
    assert.equal(rej.status, "rejected");
    await submitReview(db, editor.id, { action: "submit-review", brandId, versionId: editorVersion, operationId: randomUUID() }, laterClock);
    const app = await approveContent(db, reviewer.id, {
      action: "approve-content", brandId, versionId: editorVersion, operationId: randomUUID(),
    }, laterClock);
    assert.equal(app.status, "approved");

    // 2. Reviewer (with contentApprover duty!) drafts/submits -> CANNOT approve own version (SEPARATION), but owner CAN approve!
    const reviewerVersion = await draftVersion(db, reviewer.id, brandId, factId, "审核员自拟稿件");
    await submitReview(db, reviewer.id, { action: "submit-review", brandId, versionId: reviewerVersion, operationId: randomUUID() }, clock);
    assert.equal((await approveContent(db, reviewer.id, {
      action: "approve-content", brandId, versionId: reviewerVersion, operationId: randomUUID(),
    }, clock)).error, "SEPARATION");
    assert.equal((await approveContent(db, editor.id, {
      action: "approve-content", brandId, versionId: reviewerVersion, operationId: randomUUID(),
    }, clock)).error, "DUTY");
    const ownerApproved = await approveContent(db, owner.id, {
      action: "approve-content", brandId, versionId: reviewerVersion, operationId: randomUUID(),
    }, clock);
    assert.equal(ownerApproved.status, "approved");

    // 3. Editor publishes & verifies restricted page; manual evidence enforces separation against publisherId.
    const pub = await submitPublication(db, editor.id, {
      action: "submit-publication",
      brandId,
      versionId: editorVersion,
      operationId: randomUUID(),
      targetAccount: "受限渠道",
      pageUrl: "https://collab.example.com/private",
      publisherId: editor.id,
      claimedPublishedAt: time,
      channelDeclaration: "portal",
      fixturePage: { accessClass: "login_wall", httpStatus: 401, title: "Login", bodyText: "Sign in" },
    }, laterClock);
    assert.equal(pub.status, "access_limited");
    assert.equal((await submitManualEvidence(db, editor.id, {
      action: "submit-manual-evidence",
      brandId,
      publicationId: pub.publicationId,
      operationId: randomUUID(),
      screenshotRef: "shot.png",
      pageMarker: "p-1",
      observedAt: later,
      bodyExcerpt: claim,
    }, laterClock)).error, "DUTY");
    // Reviewer who submitted a publication under dual control cannot manually verify their own publication (SEPARATION).
    const reviewerPub = await submitPublication(db, reviewer.id, {
      action: "submit-publication",
      brandId,
      versionId: reviewerVersion,
      operationId: randomUUID(),
      targetAccount: "审核员渠道",
      pageUrl: "https://collab.example.com/reviewer-private",
      publisherId: reviewer.id,
      claimedPublishedAt: time,
      channelDeclaration: "portal",
      fixturePage: { accessClass: "login_wall", httpStatus: 401, title: "Login", bodyText: "Sign in" },
    }, laterClock);
    assert.equal(reviewerPub.status, "access_limited");
    assert.equal((await submitManualEvidence(db, reviewer.id, {
      action: "submit-manual-evidence",
      brandId,
      publicationId: reviewerPub.publicationId,
      operationId: randomUUID(),
      screenshotRef: "shot.png",
      pageMarker: "p-2",
      observedAt: later,
      bodyExcerpt: claim,
    }, laterClock)).error, "SEPARATION");
    assert.equal((await submitManualEvidence(db, factOnly.id, {
      action: "submit-manual-evidence",
      brandId,
      publicationId: pub.publicationId,
      operationId: randomUUID(),
      screenshotRef: "shot.png",
      pageMarker: "p-1",
      observedAt: later,
      bodyExcerpt: claim,
    }, laterClock)).error, "DUTY");
    const verified = await submitManualEvidence(db, reviewer.id, {
      action: "submit-manual-evidence",
      brandId,
      publicationId: pub.publicationId,
      operationId: randomUUID(),
      screenshotRef: "shot.png",
      pageMarker: "p-1",
      observedAt: later,
      bodyExcerpt: claim,
    }, laterClock);
    assert.equal(verified.status, "verified_manual");
    const pubRead = await readPublication(db, editor.id, pub.publicationId);
    assert.equal(pubRead.publication.publisherId, editor.id);
    assert.equal(pubRead.checks.find((item) => item.method === "manual_evidence")?.actorId, reviewer.id);
  });
}
