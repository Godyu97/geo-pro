import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import {
  approveContent,
  confirmBrief,
  generateBatch,
  saveBriefDraft,
  submitManualEvidence,
  submitPublication,
  submitReview,
} from "../../src/features/content/commands.ts";

const time = "2026-11-20T12:00:00.000Z";
const clock = () => time;

export async function seedVerifiedPublication(db, ownerId, brandId, effectiveAt = "2026-11-08T12:00:00.000Z", method = "public") {
  const claimText = "Synthetic 100 CNY";
  const factId = randomUUID();
  const factClock = () => new Date(time);
  const fact = (command) => executeFactCommand(db, { ownerId, brandId }, command, factClock);
  assert.deepEqual(await fact({
    action: "create",
    id: factId,
    previousId: null,
    fields: {
      ...emptyFields,
      category: "price",
      title: "Synthetic plan price",
      claim: claimText,
      sourceType: "url",
      sourceReference: "https://reports-auth.example.com/pricing",
      sourceLocator: "Section 1",
      sourceExcerpt: "Public price excerpt",
      sourceDate: "2026-11-01",
      permission: "public",
      validity: "dated",
      validThrough: "2026-12-31",
    },
  }), { id: factId });
  assert.deepEqual(await fact({ action: "submit", id: factId, revision: 1 }), { id: factId });
  assert.deepEqual(await fact({
    action: "approve",
    id: factId,
    revision: 2,
    confirmed: true,
    conflictId: null,
    revokeConflict: false,
  }), { id: factId });

  const brief = await saveBriefDraft(db, ownerId, {
    action: "save-brief-draft",
    brandId,
    operationId: randomUUID(),
    questionCluster: `cluster-${randomUUID()}`,
    fields: {
      audience: "Procurement",
      targetGap: "Price clarity",
      applicableBoundary: "Public quote only",
      primaryPage: "https://reports-auth.example.com/pricing",
      conversionAction: "Book demo",
      templateKind: "fact_faq",
      titleCandidates: ["Authorized Report Guide"],
      factVersionIds: [factId],
      competitorSource: null,
    },
  }, clock);
  assert.equal(brief.error, undefined);
  assert.equal((await confirmBrief(db, ownerId, {
    action: "confirm-brief",
    brandId,
    briefId: brief.briefId,
    operationId: randomUUID(),
  }, clock)).error, undefined);
  const batch = await generateBatch(db, ownerId, {
    action: "generate-batch",
    brandId,
    operationId: randomUUID(),
    briefIds: [brief.briefId],
  }, clock);
  assert.equal(batch.error, undefined);
  const versionId = batch.units[0].contentVersionId;
  assert.ok(versionId);
  assert.equal((await submitReview(db, ownerId, {
    action: "submit-review",
    brandId,
    versionId,
    operationId: randomUUID(),
  }, clock)).error, undefined);
  const approved = await approveContent(db, ownerId, {
    action: "approve-content",
    brandId,
    versionId,
    operationId: randomUUID(),
  }, clock);
  assert.equal(approved.error, undefined);
  const pub = await submitPublication(db, ownerId, {
    action: "submit-publication",
    brandId,
    versionId,
    targetAccount: "official",
    pageUrl: "https://reports-auth.example.com/guide",
    publisherId: ownerId,
    claimedPublishedAt: "2026-11-08T12:00:00.000Z",
    channelDeclaration: "Synthetic authorized publication",
    operationId: randomUUID(),
    fixturePage: {
      accessClass: method === "manual" ? "login_wall" : "public",
      httpStatus: 200,
      title: "Authorized Report Guide",
      bodyText: `Price is ${claimText}`,
    },
  }, () => effectiveAt);
  assert.equal(pub.error, undefined);
  if (method === "manual") {
    assert.equal(pub.status, "access_limited");
    const manual = await submitManualEvidence(db, ownerId, {
      action: "submit-manual-evidence", brandId, publicationId: pub.publicationId, operationId: randomUUID(),
      screenshotRef: "private-report-screen", pageMarker: "https://reports-auth.example.com/guide",
      observedAt: effectiveAt, bodyExcerpt: claimText, reviewerNote: "private-reviewer-note",
    }, () => effectiveAt);
    assert.equal(manual.status, "verified_manual");
  } else {
    assert.equal(pub.status, "verified_public");
  }
  return pub.publicationId;
}
