import { z } from "zod";
import type { PublicationStatus } from "./contracts.ts";

export const pageAccessClasses = ["public", "login_wall", "draft_box", "removed"] as const;
export type PageAccessClass = (typeof pageAccessClasses)[number];

export type FixturePage = {
  accessClass: PageAccessClass;
  httpStatus: number;
  title: string;
  bodyText: string;
  pageMarker?: string;
};

export type ClaimMatch = {
  claim: string;
  matched: boolean;
};

const checkReason = z.enum([
  "public_match", "claim_mismatch", "manual_complete", "manual_claim_mismatch",
  "login_wall", "draft_box", "removed", "incomplete_evidence", "unclassified_access",
  "public_fetch_disabled", "unsupported_url", "blocked_non_public_address", "too_many_redirects",
  "response_too_large", "timeout", "fetch_error", "unsupported_content", "name_not_resolved",
]);
const savedClaimCheck = z.object({
  claim: z.string().min(1),
  matched: z.boolean(),
  note: z.string().max(500).nullable().optional(),
});
const savedEvidence = z.object({
  reason: checkReason.nullable().catch(null),
  matches: z.unknown().optional(),
  observedAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
  reviewerNote: z.string().trim().max(2000).nullable().optional().catch(null),
  claimChecks: z.array(savedClaimCheck).optional().catch(undefined),
  containsExecutableInstructions: z.literal(true).optional().catch(undefined),
});
const savedMatches = z.array(z.object({ claim: z.string().min(1), matched: z.boolean() }));

type CheckComparison =
  | { kind: "compared"; matches: ClaimMatch[] }
  | { kind: "not_run" | "no_claims" | "legacy_missing" | "unavailable" };

function readSavedEvidence(evidenceJson: string): unknown {
  try {
    return JSON.parse(evidenceJson);
  } catch {
    return null;
  }
}

function historicalComparison(
  resultStatus: PublicationStatus,
  matches: unknown,
  approvedClaims: ReadonlySet<string> | null,
): CheckComparison {
  if (resultStatus !== "verified_public" && resultStatus !== "verified_manual" && resultStatus !== "mismatch") {
    return { kind: "not_run" };
  }
  if (matches === undefined) return { kind: "legacy_missing" };
  const parsed = savedMatches.safeParse(matches);
  if (!parsed.success) return { kind: "unavailable" };
  if (parsed.data.length === 0) return { kind: "no_claims" };
  if (!approvedClaims || parsed.data.length !== approvedClaims.size
    || new Set(parsed.data.map(({ claim }) => claim)).size !== approvedClaims.size
    || parsed.data.some(({ claim }) => !approvedClaims.has(claim))
    || parsed.data.every(({ matched }) => matched) !== (resultStatus !== "mismatch")) {
    return { kind: "unavailable" };
  }
  return { kind: "compared", matches: parsed.data };
}

export function publicationCheckEvidence(
  evidenceJson: string,
  resultStatus: PublicationStatus,
  approvedClaims: ReadonlySet<string> | null,
) {
  const parsed = savedEvidence.safeParse(readSavedEvidence(evidenceJson));
  const evidence = parsed.success ? parsed.data : null;
  const comparison = historicalComparison(resultStatus, evidence ? evidence.matches : null, approvedClaims);
  const reason = evidence?.reason ?? null;
  return {
    reason: comparison.kind !== "compared" && (reason === "public_match" || reason === "manual_complete") ? null : reason,
    instructionMarked: evidence?.containsExecutableInstructions === true,
    observedAt: evidence?.observedAt ?? null,
    reviewerNote: evidence?.reviewerNote?.trim() ? evidence.reviewerNote.trim() : null,
    claimChecks: (evidence?.claimChecks ?? []).map((item) => ({
      claim: item.claim,
      matched: item.matched,
      note: item.note?.trim() ? item.note.trim() : null,
    })),
    comparison,
  };
}

export type PublicCheckResult = {
  status: Extract<
    PublicationStatus,
    "draft_only" | "access_limited" | "verified_public" | "mismatch" | "removed" | "pending_check"
  >;
  matches: ClaimMatch[];
  setsEffectiveAt: boolean;
  evidenceGrade: "public" | null;
  reason: string;
};

export type ManualClaimCheck = {
  claim: string;
  matched: boolean;
  note?: string;
};

export type SavedManualClaimCheck = {
  claim: string;
  matched: boolean;
  note: string | null;
};

export type ManualEvidenceInput = {
  screenshotRef: string;
  pageMarker: string;
  observedAt: string;
  bodyExcerpt: string;
  reviewerNote?: string;
  claimChecks?: ManualClaimCheck[];
};

export type ManualCheckResult = {
  status: "verified_manual" | "mismatch" | "access_limited";
  matches: ClaimMatch[];
  setsEffectiveAt: boolean;
  evidenceGrade: "manual";
  reason: string;
};

/** Normalize whitespace for claim comparison against page body. */
export function normalizeText(input: string) {
  return input.replace(/\s+/g, " ").trim().toLowerCase();
}

export function matchClaims(bodyText: string, claims: string[]): ClaimMatch[] {
  const haystack = normalizeText(bodyText);
  return claims.map((claim) => ({
    claim,
    matched: claim.trim().length > 0 && haystack.includes(normalizeText(claim)),
  }));
}

/**
 * Classify an isolated/fixture page observation into a publication check result.
 * HTTP 200 alone never counts as public verification.
 */
export function evaluatePublicCheck(input: {
  fixture: FixturePage;
  claims: string[];
  alreadyHasEffectiveAt: boolean;
}): PublicCheckResult {
  const { fixture, claims, alreadyHasEffectiveAt } = input;

  if (fixture.accessClass === "draft_box") {
    return {
      status: "draft_only",
      matches: matchClaims(fixture.bodyText, claims),
      setsEffectiveAt: false,
      evidenceGrade: null,
      reason: "draft_box",
    };
  }
  if (fixture.accessClass === "login_wall") {
    return {
      status: "access_limited",
      matches: matchClaims(fixture.bodyText, claims),
      setsEffectiveAt: false,
      evidenceGrade: null,
      reason: "login_wall",
    };
  }
  if (fixture.accessClass === "removed" || fixture.httpStatus === 404) {
    return {
      status: "removed",
      matches: matchClaims(fixture.bodyText, claims),
      setsEffectiveAt: false,
      evidenceGrade: null,
      reason: "removed",
    };
  }

  // Public access class still requires claim consistency; HTTP success is insufficient.
  if (fixture.accessClass !== "public" || fixture.httpStatus < 200 || fixture.httpStatus >= 400) {
    return {
      status: "pending_check",
      matches: matchClaims(fixture.bodyText, claims),
      setsEffectiveAt: false,
      evidenceGrade: null,
      reason: "unclassified_access",
    };
  }

  const matches = matchClaims(fixture.bodyText, claims);
  const allMatched = claims.length > 0 && matches.every((item) => item.matched);
  if (!allMatched) {
    return {
      status: "mismatch",
      matches,
      setsEffectiveAt: false,
      evidenceGrade: null,
      reason: "claim_mismatch",
    };
  }

  return {
    status: "verified_public",
    matches,
    setsEffectiveAt: !alreadyHasEffectiveAt,
    evidenceGrade: "public",
    reason: "public_match",
  };
}

/** Manual evidence for access-limited pages; never upgrades to verified_public. */
export function evaluateManualEvidence(input: {
  evidence: ManualEvidenceInput;
  claims: string[];
  alreadyHasEffectiveAt: boolean;
}): ManualCheckResult {
  const { evidence, claims, alreadyHasEffectiveAt } = input;
  if (!evidence.screenshotRef.trim() || !evidence.pageMarker.trim() || !evidence.observedAt.trim()) {
    return {
      status: "access_limited",
      matches: matchClaims(evidence.bodyExcerpt, claims),
      setsEffectiveAt: false,
      evidenceGrade: "manual",
      reason: "incomplete_evidence",
    };
  }

  const excerptMatches = matchClaims(evidence.bodyExcerpt, claims);
  const checkedByClaim = new Map(
    (evidence.claimChecks ?? []).map((item) => [normalizeText(item.claim), item.matched]),
  );
  // Both excerpt presence and explicit reviewer confirmation must pass.
  const matches = excerptMatches.map((item) => ({
    claim: item.claim,
    matched: item.matched && (checkedByClaim.get(normalizeText(item.claim)) ?? true),
  }));
  const allMatched = claims.length > 0 && matches.every((item) => item.matched);
  if (!allMatched) {
    return {
      status: "mismatch",
      matches,
      setsEffectiveAt: false,
      evidenceGrade: "manual",
      reason: "manual_claim_mismatch",
    };
  }

  return {
    status: "verified_manual",
    matches,
    setsEffectiveAt: !alreadyHasEffectiveAt,
    evidenceGrade: "manual",
    reason: "manual_complete",
  };
}

const screenshotObjectIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const screenshotTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Object summary stored with a manual check. Storage keys and URLs are not part of this view. */
export function manualScreenshotSummary(evidenceJson: string) {
  const parsed = readSavedEvidence(evidenceJson);
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  const objectId = record.screenshotObjectId;
  const fileName = record.fileName;
  const contentType = record.contentType;
  const byteSize = record.byteSize;
  const sha256 = record.sha256;
  if (typeof objectId !== "string" || !screenshotObjectIdPattern.test(objectId)) return null;
  if (typeof fileName !== "string" || fileName.length < 1 || fileName.length > 120) return null;
  if (fileName.includes("/") || fileName.includes("\\") || fileName.includes("..")) return null;
  if (typeof contentType !== "string" || !screenshotTypes.has(contentType)) return null;
  if (typeof byteSize !== "number" || !Number.isInteger(byteSize) || byteSize < 1 || byteSize > 10 * 1024 * 1024) {
    return null;
  }
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) return null;
  return { objectId, fileName, contentType, byteSize, sha256 };
}

/** First successful verification wins; later checks must not rewrite effective_at. */
export function nextEffectiveAt(
  current: string | null,
  checkSetsEffectiveAt: boolean,
  checkedAt: string,
): string | null {
  if (current) return current;
  return checkSetsEffectiveAt ? checkedAt : null;
}
