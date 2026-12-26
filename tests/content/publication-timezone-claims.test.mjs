import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { saveApprovalPolicy } from "../../src/features/approval-policy/commands.ts";
import {
  approveContent,
  confirmBrief,
  generateBatch,
  readContentVersion,
  readPublication,
  saveBriefDraft,
  submitManualEvidence,
  submitPublication,
  submitReview,
  updateVariant,
} from "../../src/features/content/commands.ts";
import { submitManualEvidenceSchema, submitPublicationSchema } from "../../src/features/content/contracts.ts";
import { formatPublicationDateTime, normalizePublicationTimestamp } from "../../src/features/content/publication-time.ts";
import { SamplingProtocolDao } from "../../src/features/monitoring/protocol-dao.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const baseTime = "2026-12-10T08:00:00.000Z";
const firstCheckTime = "2026-12-15T08:15:00.000Z";
const laterCheckTime = "2026-12-16T09:00:00.000Z";
const claimA = "Synthetic price is 199 CNY";
const claimB = "Synthetic warranty covers 24 months";
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const storageEnv = {
  S3_ENDPOINT: "http://127.0.0.1:9",
  S3_REGION: "us-east-1",
  S3_BUCKET: "app-files",
  S3_ACCESS_KEY_ID: "local-app",
  S3_SECRET_ACCESS_KEY: "s3-secret-not-for-logs",
  S3_FORCE_PATH_STYLE: "true",
};
const brandFields = {
  name: "时区与主张核对品牌",
  description: "Synthetic brand for timezone and claim checklist regression",
  website: "https://tz-claims.example.com",
  aliases: ["TZBrand"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

function memoryStorage() {
  const objects = new Map();
  return {
    async putAndReadBack({ key, body, contentType }) {
      const copy = Uint8Array.from(body);
      objects.set(key, copy);
      return {
        ok: true,
        status: "ready",
        bucket: storageEnv.S3_BUCKET,
        key,
        byteSize: copy.byteLength,
        sha256: createHash("sha256").update(copy).digest("hex"),
        contentType,
      };
    },
    async getObject({ key }) {
      const body = objects.get(key);
      if (!body) return { ok: false, status: "failed", code: "unavailable" };
      return {
        ok: true,
        body,
        byteSize: body.byteLength,
        sha256: createHash("sha256").update(body).digest("hex"),
      };
    },
    async deleteObject({ key }) {
      objects.delete(key);
      return { ok: true };
    },
    async presignGet() {
      return { ok: false, status: "failed", code: "unavailable" };
    },
  };
}

async function createAccount(db, name) {
  const id = randomUUID();
  const email = `${id}@example.invalid`;
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, name, email, db.kind === "sqlite" ? 1 : true],
  );
  return { id, email };
}

async function approveFact(db, ownerId, brandId, title, claim) {
  const id = randomUUID();
  const run = (command) => executeFactCommand(db, { ownerId, brandId }, command, () => new Date(baseTime));
  assert.deepEqual(await run({
    action: "create",
    id,
    previousId: null,
    fields: {
      ...emptyFields,
      category: "price",
      title,
      claim,
      sourceType: "url",
      sourceReference: "https://tz-claims.example.com/pricing",
      sourceLocator: "Section 1",
      sourceExcerpt: claim,
      sourceDate: "2026-12-01",
      permission: "public",
      validity: "dated",
      validThrough: "2027-06-30",
    },
  }), { id });
  assert.deepEqual(await run({ action: "submit", id, revision: 1 }), { id });
  assert.deepEqual(await run({
    action: "approve",
    id,
    revision: 2,
    confirmed: true,
    conflictId: null,
    revokeConflict: false,
  }), { id });
  return id;
}

async function freezeProtocolTimezone(db, ownerId, brandId, timezone) {
  const protocolId = randomUUID();
  await new SamplingProtocolDao(db).insert({
    id: protocolId,
    protocolId,
    brandId,
    ownerId,
    version: 1,
    newSessionRequired: 1,
    searchRequired: 0,
    searchPolicy: "auto",
    targetRegion: "CN",
    timezone,
    status: "frozen",
    fingerprint: createHash("sha256").update(`${protocolId}:${timezone}`).digest("hex"),
    operationId: randomUUID(),
    createdAt: baseTime,
  });
}

async function setupBrandAndVersion(t, kind, { timezone } = {}) {
  const fixture = await testDatabase(kind);
  t.after(() => fixture.cleanup());
  const db = fixture.connection;
  const [owner, member, reviewer, readonly, outsider] = await Promise.all([
    createAccount(db, "Owner"),
    createAccount(db, "Member"),
    createAccount(db, "Reviewer"),
    createAccount(db, "ReadOnly"),
    createAccount(db, "Outsider"),
  ]);
  const brandId = randomUUID();
  const brands = new BrandDao(db);
  await brands.insertBrand(owner.id, brandId, baseTime);
  await brands.insertVersion(brandId, 1, brandFields, baseTime);
  if (timezone) await freezeProtocolTimezone(db, owner.id, brandId, timezone);

  for (const [account, role] of [
    [member, "member"],
    [reviewer, "member"],
    [readonly, "read_only"],
  ]) {
    const granted = await grantBrandMember(db, owner.id, {
      brandId,
      email: account.email,
      role,
      operationId: randomUUID(),
    }, baseTime);
    assert.equal(granted.error, undefined);
  }

  const factA = await approveFact(db, owner.id, brandId, "Price claim", claimA);
  const factB = await approveFact(db, owner.id, brandId, "Warranty claim", claimB);

  const brief = await saveBriefDraft(db, owner.id, {
    action: "save-brief-draft",
    brandId,
    operationId: randomUUID(),
    questionCluster: "timezone-claims",
    fields: {
      audience: "Operations leads",
      targetGap: "Missing verified price and warranty claims",
      applicableBoundary: "Synthetic verification only",
      primaryPage: "https://tz-claims.example.com/offer",
      conversionAction: "Open offer details",
      templateKind: "fact_faq",
      titleCandidates: ["TZ Verification Draft"],
      factVersionIds: [factA, factB],
      competitorSource: null,
    },
  }, () => baseTime);
  assert.equal(brief.error, undefined);
  assert.equal((await confirmBrief(db, owner.id, {
    action: "confirm-brief",
    brandId,
    briefId: brief.briefId,
    operationId: randomUUID(),
  }, () => baseTime)).error, undefined);
  const batch = await generateBatch(db, owner.id, {
    action: "generate-batch",
    brandId,
    operationId: randomUUID(),
    briefIds: [brief.briefId],
  }, () => baseTime);
  assert.equal(batch.error, undefined);
  const versionId = batch.units[0].contentVersionId;
  assert.ok(versionId);

  await updateVariant(db, owner.id, {
    action: "update-variant",
    brandId,
    versionId,
    operationId: randomUUID(),
    labelingProfileStatus: "verified",
    labelingProfileVersion: "tz-v1",
  }, () => baseTime);
  assert.equal((await submitReview(db, owner.id, {
    action: "submit-review",
    brandId,
    versionId,
    operationId: randomUUID(),
  }, () => baseTime)).error, undefined);
  const approved = await approveContent(db, owner.id, {
    action: "approve-content",
    brandId,
    versionId,
    operationId: randomUUID(),
  }, () => baseTime);
  assert.equal(approved.error, undefined);

  return { db, owner, member, reviewer, readonly, outsider, brandId, versionId, factA, factB };
}

test("pure timestamp normalization and schema validation", () => {
  assert.equal(normalizePublicationTimestamp("2026-12-15 15:30", "Asia/Shanghai"), "2026-12-15T07:30:00.000Z");
  assert.equal(normalizePublicationTimestamp("2026-12-15T15:30", "Asia/Shanghai"), "2026-12-15T07:30:00.000Z");
  // Cross-midnight in Asia/Shanghai (UTC+8) lands on previous UTC date.
  assert.equal(normalizePublicationTimestamp("2026-12-15 00:30", "Asia/Shanghai"), "2026-12-14T16:30:00.000Z");
  // Cross-midnight in America/New_York (UTC-5 in Dec) lands on next UTC date.
  assert.equal(normalizePublicationTimestamp("2026-12-15 22:30", "America/New_York"), "2026-12-16T03:30:00.000Z");
  // DST spring-forward non-existent local wall-clock time is rejected.
  assert.equal(normalizePublicationTimestamp("2026-03-08T02:30", "America/New_York"), null);
  // Explicit ISO-8601 inputs remain backwards-compatible.
  assert.equal(normalizePublicationTimestamp("2026-12-15T07:30:00.000Z", "Asia/Shanghai"), "2026-12-15T07:30:00.000Z");
  assert.equal(normalizePublicationTimestamp("2026-12-15T15:30:00+08:00", "America/New_York"), "2026-12-15T07:30:00.000Z");
  assert.match(formatPublicationDateTime("zh-CN", "2026-12-15T07:30:00.000Z", "Asia/Shanghai"), /2026\/12\/15 15:30 \(Asia\/Shanghai\)/);

  const basePub = {
    action: "submit-publication",
    brandId: randomUUID(),
    operationId: randomUUID(),
    versionId: randomUUID(),
    targetAccount: "site",
    pageUrl: "https://tz-claims.example.com/offer",
    publisherId: randomUUID(),
    channelDeclaration: "primary_page",
  };
  for (const invalid of ["not-a-date", "2026-12-15", "2026-02-30T10:00", "2026-12-15T25:00"]) {
    assert.equal(submitPublicationSchema.safeParse({ ...basePub, claimedPublishedAt: invalid }).success, false, invalid);
    assert.equal(submitManualEvidenceSchema.safeParse({
      action: "submit-manual-evidence",
      brandId: basePub.brandId,
      operationId: randomUUID(),
      publicationId: randomUUID(),
      screenshotRef: "shot.png",
      pageMarker: "offer-page",
      observedAt: invalid,
      bodyExcerpt: claimA,
    }).success, false, invalid);
  }
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`publication timezone conversion, claims checklist, and auth boundaries (${kind})`, async (t) => {
    const ctx = await setupBrandAndVersion(t, kind);
    const storage = memoryStorage();
    const evidenceOpts = {
      file: { fileName: "proof.png", contentType: "image/png", body: png },
      env: storageEnv,
      storage,
    };

    const versionDetail = await readContentVersion(ctx.db, ctx.member.id, ctx.versionId);
    assert.equal(versionDetail.brandTimeZone, "Asia/Shanghai");

    // Local Asia/Shanghai 2026-12-15 15:30 -> UTC 2026-12-15T07:30:00.000Z
    const pub = await submitPublication(ctx.db, ctx.member.id, {
      action: "submit-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      versionId: ctx.versionId,
      targetAccount: "official-site",
      pageUrl: "https://tz-claims.example.com/offer",
      publisherId: ctx.member.id,
      claimedPublishedAt: "2026-12-15 15:30",
      channelDeclaration: "official_site",
    }, () => baseTime);
    assert.equal(pub.error, undefined);
    assert.equal(pub.claimedPublishedAt, "2026-12-15T07:30:00.000Z");

    // Cross-midnight local Asia/Shanghai 2026-12-15 00:30 -> previous UTC day 2026-12-14T16:30:00.000Z
    const midnightPub = await submitPublication(ctx.db, ctx.member.id, {
      action: "submit-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      versionId: ctx.versionId,
      targetAccount: "official-site",
      pageUrl: "https://tz-claims.example.com/midnight",
      publisherId: ctx.member.id,
      claimedPublishedAt: "2026-12-15T00:30",
      channelDeclaration: "official_site",
    }, () => baseTime);
    assert.equal(midnightPub.claimedPublishedAt, "2026-12-14T16:30:00.000Z");

    // read_only and outsider are rejected on writes; outsider gets NOT_FOUND on reads.
    assert.equal((await submitPublication(ctx.db, ctx.readonly.id, {
      action: "submit-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      versionId: ctx.versionId,
      targetAccount: "official-site",
      pageUrl: "https://tz-claims.example.com/blocked",
      publisherId: ctx.readonly.id,
      claimedPublishedAt: "2026-12-15T15:30",
      channelDeclaration: "official_site",
    }, () => baseTime)).error, "FORBIDDEN");
    assert.equal((await readContentVersion(ctx.db, ctx.outsider.id, ctx.versionId)).error, "NOT_FOUND");
    assert.equal((await readPublication(ctx.db, ctx.outsider.id, pub.publicationId)).error, "NOT_FOUND");

    // Approved claims checklist is exposed in readPublication.
    const initial = await readPublication(ctx.db, ctx.member.id, pub.publicationId);
    assert.equal(initial.brandTimeZone, "Asia/Shanghai");
    assert.equal(initial.approvedClaims.length, 2);
    assert.deepEqual(
      new Set(initial.approvedClaims.map((item) => item.claim)),
      new Set([claimA, claimB]),
    );

    // Conflicting excerpt STILL blocks verified_manual even if all checklist items are marked matched.
    const mismatchExcerpt = await submitManualEvidence(ctx.db, ctx.member.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "offer-v1",
      observedAt: "2026-12-15 00:30",
      bodyExcerpt: claimA,
      claimChecks: [
        { claim: claimA, matched: true, note: "Visible in header" },
        { claim: claimB, matched: true, note: "Reviewer mistakenly checked" },
      ],
    }, () => firstCheckTime, evidenceOpts);
    assert.equal(mismatchExcerpt.status, "mismatch");
    assert.equal(mismatchExcerpt.effectiveAt, null);
    assert.equal(mismatchExcerpt.observedAt, "2026-12-14T16:30:00.000Z");

    // Matching excerpt with an unchecked claim ALSO blocks verified_manual.
    const mismatchUnchecked = await submitManualEvidence(ctx.db, ctx.member.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "offer-v1",
      observedAt: "2026-12-15T15:30",
      bodyExcerpt: `${claimA}\n${claimB}`,
      claimChecks: [
        { claim: claimA, matched: true },
        { claim: claimB, matched: false, note: "Awaiting final screenshot confirmation" },
      ],
    }, () => firstCheckTime, evidenceOpts);
    assert.equal(mismatchUnchecked.status, "mismatch");
    assert.equal(mismatchUnchecked.effectiveAt, null);

    // Missing page marker is blocked by existing hard gate.
    assert.equal((await submitManualEvidence(ctx.db, ctx.member.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "   ",
      observedAt: "2026-12-15T15:30",
      bodyExcerpt: `${claimA}\n${claimB}`,
    }, () => firstCheckTime, evidenceOpts)).error, "EVIDENCE_REQUIRED");

    // Complete manual verification succeeds, stores UTC observedAt, sets first effectiveAt from check clock.
    const verified = await submitManualEvidence(ctx.db, ctx.member.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "offer-v1",
      observedAt: "2026-12-15T15:30",
      bodyExcerpt: `${claimA}\n${claimB}`,
      reviewerNote: "Verified behind partner login",
      claimChecks: [
        { claim: claimA, matched: true, note: "Matches pricing table" },
        { claim: claimB, matched: true, note: "Matches warranty FAQ" },
      ],
    }, () => firstCheckTime, evidenceOpts);
    assert.equal(verified.status, "verified_manual");
    assert.equal(verified.evidenceGrade, "manual");
    assert.equal(verified.observedAt, "2026-12-15T07:30:00.000Z");
    assert.equal(verified.effectiveAt, firstCheckTime);

    // Subsequent manual check preserves first effectiveAt and converts explicit +08:00 ISO string.
    const reverified = await submitManualEvidence(ctx.db, ctx.member.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "offer-v1-recheck",
      observedAt: "2026-12-16T08:00:00+08:00",
      bodyExcerpt: `${claimA}\n${claimB}`,
    }, () => laterCheckTime, evidenceOpts);
    assert.equal(reverified.status, "verified_manual");
    assert.equal(reverified.effectiveAt, firstCheckTime);
    assert.equal(reverified.observedAt, "2026-12-16T00:00:00.000Z");

    // Owner sees claim check notes and reviewer note; read_only has private notes stripped.
    const ownerRead = await readPublication(ctx.db, ctx.owner.id, pub.publicationId);
    const verifiedCheck = ownerRead.checks.find((item) => item.id === verified.checkId);
    assert.equal(verifiedCheck.observedAt, "2026-12-15T07:30:00.000Z");
    assert.equal(verifiedCheck.reviewerNote, "Verified behind partner login");
    assert.equal(verifiedCheck.claimChecks.length, 2);
    assert.equal(verifiedCheck.claimChecks[0].note, "Matches pricing table");

    const readonlyRead = await readPublication(ctx.db, ctx.readonly.id, pub.publicationId);
    assert.equal(readonlyRead.readOnly, true);
    const readonlyCheck = readonlyRead.checks.find((item) => item.id === verified.checkId);
    assert.deepEqual(readonlyCheck.claimChecks, []);
    assert.equal(readonlyCheck.reviewerNote, null);
    assert.equal((await submitManualEvidence(ctx.db, ctx.readonly.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "offer-v1",
      observedAt: "2026-12-15T15:30",
      bodyExcerpt: `${claimA}\n${claimB}`,
    }, () => laterCheckTime, evidenceOpts)).error, "FORBIDDEN");
    assert.equal((await submitManualEvidence(ctx.db, ctx.outsider.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "offer-v1",
      observedAt: "2026-12-15T15:30",
      bodyExcerpt: `${claimA}\n${claimB}`,
    }, () => laterCheckTime, evidenceOpts)).error, "NOT_FOUND");
  });

  test(`non-Shanghai brand timezone and dual-control separation (${kind})`, async (t) => {
    const ctx = await setupBrandAndVersion(t, kind, { timezone: "America/New_York" });
    const policy = await saveApprovalPolicy(ctx.db, ctx.owner.id, {
      brandId: ctx.brandId,
      dualControl: true,
      duties: [{ userId: ctx.reviewer.id, factApprover: false, contentApprover: true }],
    }, baseTime);
    assert.equal(policy.dualControl, true);

    const pub = await submitPublication(ctx.db, ctx.member.id, {
      action: "submit-publication",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      versionId: ctx.versionId,
      targetAccount: "us-site",
      pageUrl: "https://tz-claims.example.com/us-offer",
      publisherId: ctx.member.id,
      claimedPublishedAt: "2026-12-15 22:30",
      channelDeclaration: "us_site",
    }, () => baseTime);
    assert.equal(pub.claimedPublishedAt, "2026-12-16T03:30:00.000Z");

    // DST spring-forward non-existent local time rejected.
    const dstBad = await submitManualEvidence(ctx.db, ctx.reviewer.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "us-offer",
      observedAt: "2026-03-08T02:30",
      bodyExcerpt: `${claimA}\n${claimB}`,
    }, () => firstCheckTime);
    assert.equal(dstBad.error, "INVALID_INPUT");

    // Publisher cannot self-verify manual evidence when dualControl is enabled.
    const selfVerify = await submitManualEvidence(ctx.db, ctx.member.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "us-offer",
      observedAt: "2026-12-15T22:30",
      bodyExcerpt: `${claimA}\n${claimB}`,
    }, () => firstCheckTime);
    assert.ok(selfVerify.error === "SEPARATION" || selfVerify.error === "DUTY");

    // Designated contentApprover succeeds and converts America/New_York time.
    const approvedManual = await submitManualEvidence(ctx.db, ctx.reviewer.id, {
      action: "submit-manual-evidence",
      brandId: ctx.brandId,
      operationId: randomUUID(),
      publicationId: pub.publicationId,
      screenshotRef: "proof.png",
      pageMarker: "us-offer",
      observedAt: "2026-12-15T22:30",
      bodyExcerpt: `${claimA}\n${claimB}`,
    }, () => firstCheckTime);
    assert.equal(approvedManual.status, "verified_manual");
    assert.equal(approvedManual.observedAt, "2026-12-16T03:30:00.000Z");
  });
}
