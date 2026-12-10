import assert from "node:assert/strict";
import { test } from "node:test";
import { supportsConfirmedError } from "../../src/features/entity-accuracy/claims.ts";
import { correctionNeedsFollowUp } from "../../src/features/entity-accuracy/rules.ts";

test("a review can use only the reviewed analysis and a fact already approved at review time", () => {
  const reviewedAt = "2026-12-09T10:00:00.000Z";
  const approvedAt = "2026-12-09T09:00:00.000Z";
  const review = { analysisVersionId: "reviewed", createdAt: reviewedAt, fact: "active" };
  const claim = { analysisVersionId: "reviewed", confirmable: true };

  assert.equal(supportsConfirmedError(review, claim, approvedAt), true);
  assert.equal(supportsConfirmedError(review, undefined, approvedAt), false);
  assert.equal(supportsConfirmedError(review, { ...claim, confirmable: false }, approvedAt), false);
  assert.equal(supportsConfirmedError(review, { ...claim, analysisVersionId: "revised" }, approvedAt), false);
  assert.equal(supportsConfirmedError(review, claim, "2026-12-09T11:00:00.000Z"), false);
  assert.equal(supportsConfirmedError({ ...review, fact: "expired" }, claim, approvedAt), false);
  assert.equal(supportsConfirmedError({ ...review, fact: "conflict" }, claim, approvedAt), false);
});

test("a correction pending retest becomes eligible for follow-up only if still unresolved", () => {
  assert.equal(correctionNeedsFollowUp({ action: "actioned", effect: "pending_retest" }), false);
  assert.equal(correctionNeedsFollowUp({ action: "actioned", effect: "unresolved" }), true);
  assert.equal(correctionNeedsFollowUp({ action: "open", effect: "open" }), true);
});
