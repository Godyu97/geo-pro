import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { saveApprovalPolicy } from "../../src/features/approval-policy/commands.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { publishChannelProfile } from "../../src/features/channel-variants/commands.ts";
import {
  approveChannelVariant,
  approveContent,
  blockChannelVariant,
  confirmBrief,
  exportChannelVariant,
  generateBatch,
  readChannelVariant,
  readChannelVariants,
  readPublication,
  saveBriefDraft,
  saveChannelVariant,
  submitManualEvidence,
  submitPublication,
  submitReview,
  verifyPublication,
} from "../../src/features/content/commands.ts";
import { openContentMaintenance, readContentCalendar } from "../../src/features/content/maintenance.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { changePlatformRole, ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { migrateSqlite } from "../../src/lib/db/migrate-sqlite.ts";
import { migrateThrough, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-26T12:00:00.000Z";
const later = "2026-11-26T13:00:00.000Z";
const later2 = "2026-11-26T14:00:00.000Z";
const clock = () => time;
const laterClock = () => later;
const later2Clock = () => later2;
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
      const copy = Uint8Array.from(input.body);
      const sha256 = createHash("sha256").update(copy).digest("hex");
      objects.set(input.key, { body: copy, byteSize: copy.byteLength, sha256, contentType: input.contentType });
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
const claim = "标准版售价 100 CNY";

const usableFact = {
  ...emptyFields,
  category: "price",
  title: "标准版公开报价",
  claim,
  sourceType: "url",
  sourceReference: "https://variant-pub.example.com/pricing",
  sourceLocator: "第 1 节",
  sourceExcerpt: "标准版售价 100 CNY",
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
    description: "Synthetic variant publication brand",
    website: "https://variant-pub.example.com",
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

async function createApprovedMaster(db, actorId, brandId, factId) {
  const brief = await saveBriefDraft(db, actorId, {
    action: "save-brief-draft",
    brandId,
    operationId: randomUUID(),
    questionCluster: `cluster-${randomUUID()}`,
    fields: {
      audience: "运营负责人",
      targetGap: "缺少多渠道对比说明",
      applicableBoundary: "仅用于隔离测试",
      primaryPage: "https://variant-pub.example.com/faq",
      conversionAction: "查看说明",
      templateKind: "fact_faq",
      titleCandidates: ["渠道变体发布验收主稿"],
      factVersionIds: [factId],
      competitorSource: null,
    },
  }, clock);
  assert.ok(!("error" in brief));
  assert.ok(!("error" in await confirmBrief(db, actorId, {
    action: "confirm-brief",
    brandId,
    briefId: brief.briefId,
    operationId: randomUUID(),
  }, clock)));
  const generated = await generateBatch(db, actorId, {
    action: "generate-batch",
    brandId,
    operationId: randomUUID(),
    briefIds: [brief.briefId],
  }, clock);
  const versionId = generated.units.find((unit) => unit.contentVersionId)?.contentVersionId;
  assert.ok(versionId);
  assert.ok(!("error" in await submitReview(db, actorId, {
    action: "submit-review",
    brandId,
    versionId,
    operationId: randomUUID(),
  }, clock)));
  assert.ok(!("error" in await approveContent(db, actorId, {
    action: "approve-content",
    brandId,
    versionId,
    operationId: randomUUID(),
  }, clock)));
  return versionId;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: channel variant master diff, gated backfill, verification, predecessor, calendar, and isolation`, async (t) => {
    const fixture = await testDatabase(kind, { migrateNow: kind !== "sqlite" });
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    if (kind === "sqlite") await migrateThrough(db, "0122_first_gorgon");
    const storage = memoryStorage();
      const objOptions = { storage, env: storageEnv };
      const owner = await addUser(db, "owner");
      const readonly = await addUser(db, "readonly");
      const admin = await addUser(db, "cross-admin");
      const outsider = await addUser(db, "outsider");
      const promoted = await changePlatformRole(db, {
        action: "grant",
        operatorId: admin.id,
        userId: admin.id,
        reason: "initial-setup",
      });
      assert.equal(promoted.status, "allowed");
      const { brandId, factId } = await addBrand(db, owner.id, "渠道变体发布测试品牌");
      await grantBrandMember(db, owner.id, { brandId, userId: readonly.id, role: "read_only" }, time);

      const versionId = await createApprovedMaster(db, owner.id, brandId, factId);
      const zhihuProfile = await publishChannelProfile(db, owner.id, {
        brandId, channelKey: "zhihu", maxCharacters: null, note: "知乎测试画像",
      }, clock);
      const wechatProfile = await publishChannelProfile(db, owner.id, {
        brandId, channelKey: "wechat", maxCharacters: null, note: "公众号测试画像",
      }, clock);
      assert.ok(!("error" in zhihuProfile));
      assert.ok(!("error" in wechatProfile));

      const masterView = await readChannelVariants(db, owner.id, versionId);
      assert.equal(masterView.version.status, "approved");
      const masterBody = masterView.version.bodyMarkdown;
      assert.ok(masterBody.includes("100"));
      const divergedBody = masterBody.replace("100", "199");

      // AC-1: Diverged draft shows body_diverged and line-level masterDiff.
      const savedZhihu = await saveChannelVariant(db, owner.id, {
        action: "save-channel-variant",
        brandId,
        versionId,
        channel: "zhihu",
        bodyMarkdown: divergedBody,
        profileVersionId: zhihuProfile.version.id,
        operationId: randomUUID(),
      }, clock);
      assert.equal(savedZhihu.variant.rejection, "body_diverged");
      assert.equal(savedZhihu.variant.masterDiff.changed, true);
      assert.ok(savedZhihu.variant.masterDiff.removedCount >= 1);
      assert.ok(savedZhihu.variant.masterDiff.addedCount >= 1);
      assert.ok(savedZhihu.variant.masterDiff.lines.some((line) => line.type === "removed" && line.text.includes("100")));
      assert.ok(savedZhihu.variant.masterDiff.lines.some((line) => line.type === "added" && line.text.includes("199")));

      // Unapproved diverged variant cannot export or backfill publication.
      assert.equal((await exportChannelVariant(db, owner.id, {
        action: "export-channel-variant", brandId, versionId, channel: "zhihu", operationId: randomUUID(),
      }, clock, objOptions)).error, "VARIANT_REAPPROVAL_REQUIRED");
      assert.equal((await submitPublication(db, owner.id, {
        action: "submit-publication",
        brandId,
        versionId,
        channelVariantId: savedZhihu.variant.id,
        channel: "zhihu",
        operationId: randomUUID(),
        targetAccount: "zhihu-official",
        pageUrl: "https://zhuanlan.zhihu.com/p/10001",
        publisherId: owner.id,
        claimedPublishedAt: "2026-11-26T10:00",
        channelDeclaration: "zhihu",
      }, clock)).error, "VARIANT_REAPPROVAL_REQUIRED");

      // Approve zhihu variant independently.
      const approvedZhihu = await approveChannelVariant(db, owner.id, {
        action: "approve-channel-variant",
        brandId,
        versionId,
        channel: "zhihu",
        expectedFingerprint: savedZhihu.variant.reviewFingerprint,
        operationId: randomUUID(),
      }, clock);
      assert.ok(!("error" in approvedZhihu));
      assert.equal(approvedZhihu.variant.approvalStatus, "approved");

      // Mismatched channel or channelDeclaration is rejected (400 INVALID_INPUT).
      assert.equal((await submitPublication(db, owner.id, {
        action: "submit-publication",
        brandId,
        versionId,
        channelVariantId: savedZhihu.variant.id,
        channel: "wechat",
        operationId: randomUUID(),
        targetAccount: "zhihu-official",
        pageUrl: "https://zhuanlan.zhihu.com/p/10001",
        publisherId: owner.id,
        claimedPublishedAt: "2026-11-26T10:00",
        channelDeclaration: "zhihu",
      }, clock)).error, "INVALID_INPUT");
      assert.equal((await submitPublication(db, owner.id, {
        action: "submit-publication",
        brandId,
        versionId,
        channelVariantId: savedZhihu.variant.id,
        channel: "zhihu",
        operationId: randomUUID(),
        targetAccount: "zhihu-official",
        pageUrl: "https://zhuanlan.zhihu.com/p/10001",
        publisherId: owner.id,
        claimedPublishedAt: "2026-11-26T10:00",
        channelDeclaration: "wechat",
      }, clock)).error, "INVALID_INPUT");

      // Backfill zhihu publication bound precisely to variant & its approval.
      const pubOp = randomUUID();
      const zhihuPub = await submitPublication(db, owner.id, {
        action: "submit-publication",
        brandId,
        versionId,
        channelVariantId: savedZhihu.variant.id,
        channel: "zhihu",
        operationId: pubOp,
        targetAccount: "zhihu-official",
        pageUrl: "https://zhuanlan.zhihu.com/p/10001",
        publisherId: owner.id,
        claimedPublishedAt: "2026-11-26T10:00",
        channelDeclaration: "zhihu",
        fixturePage: {
          accessClass: "public",
          httpStatus: 200,
          title: "知乎文章",
          bodyText: `正文：${claim}`,
        },
      }, clock);
      assert.ok(!("error" in zhihuPub));
      assert.equal(zhihuPub.channelVariantId, savedZhihu.variant.id);
      assert.equal(zhihuPub.approvalId, approvedZhihu.approvalId);
      assert.equal(zhihuPub.status, "verified_public");
      assert.equal(zhihuPub.effectiveAt, time);

      if (kind === "sqlite") {
        await t.test("upgrading the variant FK preserves the publication and its checks", async () => {
          const variantKey = async () => (await db.query("PRAGMA foreign_key_list(content_publication)"))
            .find((key) => key.from === "channel_variant_id");
          const checks = () => db.query("SELECT * FROM content_publication_check WHERE publication_id = ? ORDER BY id", [zhihuPub.publicationId]);
          const before = await checks();
          assert.ok(before.length > 0);
          assert.equal((await variantKey()).on_delete, "NO ACTION");
          await migrateSqlite(db);
          assert.equal((await variantKey()).on_delete, "RESTRICT");
          assert.deepEqual(await db.query("PRAGMA foreign_key_check"), []);
          assert.deepEqual(await checks(), before);
          await assert.rejects(db.query("DELETE FROM content_channel_variant WHERE id = ?", [savedZhihu.variant.id]), /FOREIGN KEY constraint failed/);
        });
      }

      // Idempotent replay rejects conflicting channelVariantId.
      assert.equal((await submitPublication(db, owner.id, {
        action: "submit-publication",
        brandId,
        versionId,
        operationId: pubOp,
        targetAccount: "zhihu-official",
        pageUrl: "https://zhuanlan.zhihu.com/p/10001",
        publisherId: owner.id,
        claimedPublishedAt: "2026-11-26T10:00",
        channelDeclaration: "zhihu",
      }, clock)).error, "OPERATION_CONFLICT");

      // readPublication returns linked channelVariant and exact variant approvalId.
      const pubDetail = await readPublication(db, owner.id, zhihuPub.publicationId);
      assert.equal(pubDetail.channelVariant.id, savedZhihu.variant.id);
      assert.equal(pubDetail.channelVariant.channel, "zhihu");
      assert.equal(pubDetail.publication.approvalId, approvedZhihu.approvalId);

      // Predecessor replacement on the same targetAccount + normalized pageUrl works cleanly.
      const zhihuPubV2 = await submitPublication(db, owner.id, {
        action: "submit-publication",
        brandId,
        versionId,
        channelVariantId: savedZhihu.variant.id,
        channel: "zhihu",
        predecessorId: zhihuPub.publicationId,
        operationId: randomUUID(),
        targetAccount: "zhihu-official",
        pageUrl: "https://zhuanlan.zhihu.com/p/10001/",
        publisherId: owner.id,
        claimedPublishedAt: "2026-11-26T11:00",
        channelDeclaration: "zhihu",
        fixturePage: {
          accessClass: "public",
          httpStatus: 200,
          title: "知乎文章 v2",
          bodyText: `正文：${claim}`,
        },
      }, laterClock);
      assert.ok(!("error" in zhihuPubV2));
      assert.equal(zhihuPubV2.status, "verified_public");
      const oldRead = await readPublication(db, owner.id, zhihuPub.publicationId);
      assert.equal(oldRead.publication.supersededBy, zhihuPubV2.publicationId);

      // Manual verification also works for variant-bound publications.
      const wechatVariant = await saveChannelVariant(db, owner.id, {
        action: "save-channel-variant",
        brandId,
        versionId,
        channel: "wechat",
        bodyMarkdown: masterBody,
        profileVersionId: wechatProfile.version.id,
        operationId: randomUUID(),
      }, clock);
      assert.equal(wechatVariant.variant.masterDiff.changed, false);
      const approvedWechat = await approveChannelVariant(db, owner.id, {
        action: "approve-channel-variant",
        brandId,
        versionId,
        channel: "wechat",
        expectedFingerprint: wechatVariant.variant.reviewFingerprint,
        operationId: randomUUID(),
      }, clock);
      assert.ok(!("error" in approvedWechat));
      const wechatPub = await submitPublication(db, owner.id, {
        action: "submit-publication",
        brandId,
        versionId,
        channelVariantId: wechatVariant.variant.id,
        channel: "wechat",
        operationId: randomUUID(),
        targetAccount: "wechat-official",
        pageUrl: "https://mp.weixin.qq.com/s/test-article",
        publisherId: owner.id,
        claimedPublishedAt: "2026-11-26T10:30",
        channelDeclaration: "wechat",
        fixturePage: {
          accessClass: "login_wall",
          httpStatus: 403,
          title: "登录查看",
          bodyText: "请登录后查看",
        },
      }, clock);
      assert.equal(wechatPub.status, "access_limited");
      assert.equal(wechatPub.effectiveAt, null);
      const manual = await submitManualEvidence(db, owner.id, {
        action: "submit-manual-evidence",
        brandId,
        operationId: randomUUID(),
        publicationId: wechatPub.publicationId,
        screenshotRef: "wechat.jpg",
        pageMarker: "公众号文章标题",
        observedAt: "2026-11-26T11:30",
        bodyExcerpt: `人工核对：${claim}`,
        claimChecks: [{ claim, matched: true, note: "一致" }],
      }, laterClock, {
        ...objOptions,
        file: { fileName: "wechat.jpg", contentType: "image/jpeg", body: jpeg },
      });
      assert.ok(!("error" in manual));
      assert.equal(manual.status, "verified_manual");
      assert.equal(manual.effectiveAt, later);

      // Master publication stays untouched even if zhihu channel is later blocked.
      const masterPub = await submitPublication(db, owner.id, {
        action: "submit-publication",
        brandId,
        versionId,
        operationId: randomUUID(),
        targetAccount: "official-site",
        pageUrl: "https://variant-pub.example.com/faq",
        publisherId: owner.id,
        claimedPublishedAt: "2026-11-26T09:00",
        channelDeclaration: "primary_page",
        fixturePage: {
          accessClass: "public",
          httpStatus: 200,
          title: "官网 FAQ",
          bodyText: `官网：${claim}`,
        },
      }, clock);
      assert.equal(masterPub.status, "verified_public");

      // Calendar maps variant publications to their exact variant channel and variantId.
      const maintenance = await openContentMaintenance(db, owner.id, {
        action: "open-maintenance",
        brandId,
        factVersionId: factId,
        reason: "mismatch",
        schedules: [],
      }, laterClock);
      assert.ok(!("error" in maintenance));
      const calendar = await readContentCalendar(db, owner.id, { brandId, factVersionId: factId });
      const zhihuCalendarRow = calendar.tasks[0].pages.find((page) => page.pageId === zhihuPubV2.publicationId);
      assert.ok(zhihuCalendarRow);
      assert.equal(zhihuCalendarRow.channel, "zhihu");
      assert.equal(zhihuCalendarRow.variantId, savedZhihu.variant.id);

      // Blocking zhihu prevents re-verification of zhihuPubV2 (APPROVAL_INVALID) without affecting master or wechat.
      await blockChannelVariant(db, owner.id, {
        action: "block-channel-variant", brandId, versionId, channel: "zhihu", operationId: randomUUID(),
      }, later2Clock);
      assert.equal((await verifyPublication(db, owner.id, {
        action: "verify-publication",
        brandId,
        publicationId: zhihuPubV2.publicationId,
        operationId: randomUUID(),
        fixturePage: { accessClass: "public", httpStatus: 200, title: "知乎文章 v2", bodyText: `正文：${claim}` },
      }, later2Clock)).error, "APPROVAL_INVALID");
      assert.equal((await readPublication(db, owner.id, masterPub.publicationId)).publication.status, "verified_public");
      assert.equal((await readPublication(db, owner.id, wechatPub.publicationId)).publication.status, "verified_manual");

      // Editing wechat body invalidates its pinned publication approval on subsequent verification.
      await saveChannelVariant(db, owner.id, {
        action: "save-channel-variant",
        brandId,
        versionId,
        channel: "wechat",
        bodyMarkdown: masterBody.replace("100", "120"),
        operationId: randomUUID(),
      }, later2Clock);
      assert.equal((await verifyPublication(db, owner.id, {
        action: "verify-publication",
        brandId,
        publicationId: wechatPub.publicationId,
        operationId: randomUUID(),
        fixturePage: { accessClass: "public", httpStatus: 200, title: "公众号", bodyText: `公众号：${claim}` },
      }, later2Clock)).error, "APPROVAL_INVALID");

      // AC-3: Permissions for read_only, cross-group admin, and outsider.
      for (const viewer of [readonly, admin]) {
        const list = await readChannelVariants(db, viewer.id, versionId);
        assert.equal(list.canEdit, false);
        assert.equal(list.readOnly, true);
        const zhihuRow = list.variants.find((item) => item.channel === "zhihu");
        assert.ok(zhihuRow);
        assert.equal(zhihuRow.masterDiff.changed, true);
        assert.equal(zhihuRow.publications.length, 2);
        const one = await readChannelVariant(db, viewer.id, zhihuRow.id);
        assert.equal(one.readOnly, true);
        assert.equal(one.variant.publications.length, 2);
        const pub = await readPublication(db, viewer.id, zhihuPubV2.publicationId);
        assert.equal(pub.readOnly, true);
        assert.equal(pub.channelVariant.id, savedZhihu.variant.id);
        assert.equal((await submitPublication(db, viewer.id, {
          action: "submit-publication",
          brandId,
          versionId,
          channelVariantId: wechatVariant.variant.id,
          channel: "wechat",
          operationId: randomUUID(),
          targetAccount: "blocked-account",
          pageUrl: "https://mp.weixin.qq.com/s/forbidden",
          publisherId: viewer.id,
          claimedPublishedAt: "2026-11-26T12:00",
          channelDeclaration: "wechat",
        }, later2Clock)).error, viewer === admin ? "NOT_FOUND" : "FORBIDDEN");
      }

      assert.equal((await readChannelVariants(db, outsider.id, versionId)).error, "NOT_FOUND");
      assert.equal((await readChannelVariant(db, outsider.id, savedZhihu.variant.id)).error, "NOT_FOUND");
      assert.equal((await readPublication(db, outsider.id, zhihuPubV2.publicationId)).error, "NOT_FOUND");
      assert.equal((await submitPublication(db, outsider.id, {
        action: "submit-publication",
        brandId,
        versionId,
        channelVariantId: wechatVariant.variant.id,
        channel: "wechat",
        operationId: randomUUID(),
        targetAccount: "outsider",
        pageUrl: "https://mp.weixin.qq.com/s/outsider",
        publisherId: outsider.id,
        claimedPublishedAt: "2026-11-26T12:00",
        channelDeclaration: "wechat",
      }, later2Clock)).error, "NOT_FOUND");
  });

  test(`${kind}: dual-control separation and duty checks apply to channel variant approval and backfill`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const owner = await addUser(db, "owner");
      const editor = await addUser(db, "editor");
      const factOnly = await addUser(db, "fact-only");
      const approver = await addUser(db, "approver");
      const { brandId, factId } = await addBrand(db, owner.id, "双人审批变体发布品牌");
      await grantBrandMember(db, owner.id, { brandId, userId: editor.id, role: "member" }, time);
      await grantBrandMember(db, owner.id, { brandId, userId: factOnly.id, role: "member" }, time);
      await grantBrandMember(db, owner.id, { brandId, userId: approver.id, role: "member" }, time);
      const versionId = await createApprovedMaster(db, owner.id, brandId, factId);
      const policy = await saveApprovalPolicy(db, owner.id, {
        brandId,
        dualControl: true,
        duties: [
          { userId: editor.id, factApprover: false, contentApprover: true },
          { userId: factOnly.id, factApprover: true, contentApprover: false },
          { userId: approver.id, factApprover: false, contentApprover: true },
        ],
      }, time);
      assert.ok(!("error" in policy));
      const profile = await publishChannelProfile(db, owner.id, {
        brandId, channelKey: "baijiahao", maxCharacters: null, note: "百家号",
      }, clock);
      const saved = await saveChannelVariant(db, editor.id, {
        action: "save-channel-variant",
        brandId,
        versionId,
        channel: "baijiahao",
        bodyMarkdown: "百家号独立正文\n售价 100 CNY",
        profileVersionId: profile.version.id,
        operationId: randomUUID(),
      }, clock);
      assert.ok(!("error" in saved));

      // Author cannot self-approve; fact-only reviewer lacks contentApprover duty.
      assert.equal((await approveChannelVariant(db, editor.id, {
        action: "approve-channel-variant", brandId, versionId, channel: "baijiahao", operationId: randomUUID(),
      }, clock)).error, "SEPARATION");
      assert.equal((await approveChannelVariant(db, factOnly.id, {
        action: "approve-channel-variant", brandId, versionId, channel: "baijiahao", operationId: randomUUID(),
      }, clock)).error, "DUTY");

      // Approver with contentApprover duty approves cleanly.
      const approved = await approveChannelVariant(db, approver.id, {
        action: "approve-channel-variant",
        brandId,
        versionId,
        channel: "baijiahao",
        expectedFingerprint: saved.variant.reviewFingerprint,
        operationId: randomUUID(),
      }, laterClock);
      assert.ok(!("error" in approved));

      // Editor can backfill publication using the independent approval.
      const pub = await submitPublication(db, editor.id, {
        action: "submit-publication",
        brandId,
        versionId,
        channelVariantId: saved.variant.id,
        channel: "baijiahao",
        operationId: randomUUID(),
        targetAccount: "baijiahao-official",
        pageUrl: "https://baijiahao.baidu.com/s?id=123456",
        publisherId: editor.id,
        claimedPublishedAt: "2026-11-26T12:00",
        channelDeclaration: "baijiahao",
      }, laterClock);
      assert.ok(!("error" in pub));
      assert.equal(pub.channelVariantId, saved.variant.id);
      assert.equal(pub.approvalId, approved.approvalId);
  });
}

test("sqlite: migrating legacy content_publication rows adds channel_variant_id without data loss", async (t) => {
  const fixture = await testDatabase("sqlite", { migrateNow: false });
  t.after(() => fixture.cleanup());
  const db = fixture.connection;
  // Start before 0121 added channel_variant_id, even as new migrations are appended.
  await migrateThrough(db, "0120_omniscient_pandemic");

  const owner = await addUser(db, "legacy-owner");
  const { brandId, factId } = await addBrand(db, owner.id, "历史发布迁移品牌");
  const versionId = await createApprovedMaster(db, owner.id, brandId, factId);
  const [approval] = await queryWithParameters(
    db,
    "SELECT id, content_fingerprint AS contentFingerprint FROM content_approval WHERE brand_id = ? AND content_version_id = ? AND decision = 'approved' LIMIT 1",
    [brandId, versionId],
  );
  const publicationId = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO content_publication (
      id, brand_id, owner_id, content_version_id, approval_id, content_fingerprint,
      target_account, page_url, publisher_id, claimed_published_at, channel_declaration,
      status, operation_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      publicationId, brandId, owner.id, versionId, approval.id, approval.contentFingerprint,
      "legacy-acc", "https://example.com/legacy", owner.id, time, "primary_page",
      "submitted", randomUUID(), time, time,
    ],
  );

  await migrateSqlite(db);
  const [row] = await queryWithParameters(
    db,
    'SELECT id, channel_variant_id AS "channelVariantId", page_url AS "pageUrl" FROM content_publication WHERE id = ?',
    [publicationId],
  );
  assert.equal(row.id, publicationId);
  assert.equal(row.channelVariantId, null);
  assert.equal(row.pageUrl, "https://example.com/legacy");
  const read = await readPublication(db, owner.id, publicationId);
  assert.equal(read.channelVariant, null);
  assert.equal(read.publication.pageUrl, "https://example.com/legacy");
});
