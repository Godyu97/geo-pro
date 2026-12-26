import { z } from "zod";
import type { FactVersion } from "../brand-facts/contracts.ts";
import { factStatus } from "../brand-facts/rules.ts";
import type { LabelingStatus, VersionStatus } from "./contracts.ts";

export const versionDiffSnapshotSchema = z.object({
  title: z.string(),
  bodyMarkdown: z.string(),
  targetChannel: z.string(),
  labelingProfileVersion: z.string(),
  labelingProfileStatus: z.enum(["verified", "unverified"]),
  imageAssetIds: z.array(z.string()),
  factVersionIds: z.array(z.string()),
  fingerprint: z.string(),
  status: z.enum(["draft", "in_review", "approved", "rejected", "invalidated"]).optional(),
  capturedAt: z.string().optional(),
  approvalId: z.string().nullable().optional(),
});

export type VersionDiffSnapshot = z.infer<typeof versionDiffSnapshotSchema>;

export type VersionInvalidationReason =
  | "title"
  | "body"
  | "images"
  | "channel"
  | "labeling_version"
  | "labeling_status"
  | "facts";

export type DiffLine = {
  type: "equal" | "removed" | "added";
  oldLine: number | null;
  newLine: number | null;
  text: string;
};

export type VersionDiffBaselineKind =
  | "last_approved"
  | "previous_saved"
  | "prior_brief_version"
  | "legacy_approval_only"
  | "none";

export type VersionDiffView = {
  baselineKind: VersionDiffBaselineKind;
  baselineVersionId: string | null;
  baselineApprovalId: string | null;
  baselineActorId: string | null;
  baselineCapturedAt: string | null;
  baselineFingerprint: string | null;
  currentFingerprint: string;
  fingerprintChanged: boolean;
  invalidationReasons: VersionInvalidationReason[];
  title: { changed: boolean; before: string | null; after: string };
  body: { changed: boolean; lines: DiffLine[]; addedCount: number; removedCount: number };
  images: {
    changed: boolean;
    beforeCount: number;
    afterCount: number;
    addedCount: number;
    removedCount: number;
    addedIds: string[];
    removedIds: string[];
  };
  targetChannel: { changed: boolean; before: string | null; after: string };
  labelingProfile: {
    changed: boolean;
    versionBefore: string | null;
    versionAfter: string;
    statusBefore: LabelingStatus | null;
    statusAfter: LabelingStatus;
  };
  facts: {
    changed: boolean;
    addedIds: string[];
    removedIds: string[];
  };
};

export type VersionDiffComparisons = {
  primary: VersionDiffView;
  alternatives: VersionDiffView[];
};

export type BoundFactDetailStatus = "valid" | "expired" | "revoked" | "ineligible" | "missing";

export type BoundFactDetail = {
  factVersionId: string;
  factId: string | null;
  version: number | null;
  title: string | null;
  category: FactVersion["fields"]["category"] | null;
  claim: string | null;
  sourceType: FactVersion["fields"]["sourceType"] | null;
  sourceReference: string | null;
  sourceLocator: string | null;
  sourceExcerpt: string | null;
  sourceDate: string | null;
  validity: FactVersion["fields"]["validity"] | null;
  validThrough: string | null;
  permission: FactVersion["fields"]["permission"] | null;
  usable: boolean;
  status: BoundFactDetailStatus;
};

export type UnboundClaimKind = "price" | "metric" | "number";

export type UnboundClaimFinding = {
  id: string;
  location: "title" | "body";
  line: number;
  token: string;
  value: string;
  kind: UnboundClaimKind;
  excerpt: string;
};

function parseStringIds(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.filter((item): item is string => typeof item === "string" && item.length > 0))].sort();
  } catch {
    return [];
  }
}

export function parseVersionDiffSnapshot(raw: string | null | undefined): VersionDiffSnapshot | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const validated = versionDiffSnapshotSchema.safeParse(parsed);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

export function buildVersionSnapshot(
  version: {
    title: string;
    bodyMarkdown: string;
    targetChannel: string;
    labelingProfileVersion: string;
    labelingProfileStatus: LabelingStatus;
    factVersionIdsJson: string;
    status?: VersionStatus;
  },
  imageAssetIds: readonly string[],
  fingerprint: string,
  capturedAt: string,
  approvalId?: string | null,
): VersionDiffSnapshot {
  return {
    title: version.title,
    bodyMarkdown: version.bodyMarkdown,
    targetChannel: version.targetChannel,
    labelingProfileVersion: version.labelingProfileVersion,
    labelingProfileStatus: version.labelingProfileStatus,
    imageAssetIds: [...new Set(imageAssetIds.filter(Boolean))].sort(),
    factVersionIds: parseStringIds(version.factVersionIdsJson),
    fingerprint,
    ...(version.status ? { status: version.status } : {}),
    capturedAt,
    ...(approvalId !== undefined ? { approvalId } : {}),
  };
}

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return normalized.length === 0 ? [] : normalized.split("\n");
}

function fallbackLineDiff(
  oldLines: string[],
  newLines: string[],
): { lines: DiffLine[]; addedCount: number; removedCount: number } {
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix
    && suffix < newLines.length - prefix
    && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) {
    lines.push({ type: "equal", oldLine: i + 1, newLine: i + 1, text: oldLines[i] });
  }
  const removedEnd = oldLines.length - suffix;
  const addedEnd = newLines.length - suffix;
  for (let i = prefix; i < removedEnd; i += 1) {
    lines.push({ type: "removed", oldLine: i + 1, newLine: null, text: oldLines[i] });
  }
  for (let i = prefix; i < addedEnd; i += 1) {
    lines.push({ type: "added", oldLine: null, newLine: i + 1, text: newLines[i] });
  }
  for (let i = 0; i < suffix; i += 1) {
    lines.push({
      type: "equal",
      oldLine: removedEnd + i + 1,
      newLine: addedEnd + i + 1,
      text: oldLines[removedEnd + i],
    });
  }
  return {
    lines,
    removedCount: Math.max(0, removedEnd - prefix),
    addedCount: Math.max(0, addedEnd - prefix),
  };
}

/** Deterministic LCS line diff with prefix/suffix fallback for very large bodies. */
export function computeLineDiff(
  before: string,
  after: string,
): { lines: DiffLine[]; addedCount: number; removedCount: number } {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);
  if (oldLines.length === newLines.length && oldLines.every((line, i) => line === newLines[i])) {
    return {
      lines: oldLines.map((text, index) => ({
        type: "equal" as const,
        oldLine: index + 1,
        newLine: index + 1,
        text,
      })),
      addedCount: 0,
      removedCount: 0,
    };
  }
  if (oldLines.length * newLines.length > 400_000) {
    return fallbackLineDiff(oldLines, newLines);
  }
  const m = oldLines.length;
  const n = newLines.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = oldLines[i] === newLines[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      lines.push({ type: "equal", oldLine: i + 1, newLine: j + 1, text: oldLines[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: "removed", oldLine: i + 1, newLine: null, text: oldLines[i] });
      removedCount += 1;
      i += 1;
    } else {
      lines.push({ type: "added", oldLine: null, newLine: j + 1, text: newLines[j] });
      addedCount += 1;
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ type: "removed", oldLine: i + 1, newLine: null, text: oldLines[i] });
    removedCount += 1;
    i += 1;
  }
  while (j < n) {
    lines.push({ type: "added", oldLine: null, newLine: j + 1, text: newLines[j] });
    addedCount += 1;
    j += 1;
  }
  return { lines, addedCount, removedCount };
}

function sameStringSet(a: readonly string[], b: readonly string[]) {
  const sa = [...new Set(a)].sort();
  const sb = [...new Set(b)].sort();
  return sa.length === sb.length && sa.every((value, idx) => value === sb[idx]);
}

function diffSets(before: readonly string[], after: readonly string[]) {
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  return {
    added: [...afterSet].filter((id) => !beforeSet.has(id)).sort(),
    removed: [...beforeSet].filter((id) => !afterSet.has(id)).sort(),
  };
}

type DiffVersionInput = {
  id: string;
  title: string;
  bodyMarkdown: string;
  targetChannel: string;
  labelingProfileVersion: string;
  labelingProfileStatus: LabelingStatus;
  factVersionIdsJson: string;
  previousSnapshotJson?: string | null;
  status: VersionStatus;
  createdAt: string;
};

type DiffApprovalInput = {
  id: string;
  decision: "approved" | "rejected";
  contentFingerprint: string;
  actorId: string;
  createdAt: string;
  snapshotJson?: string | null;
};

type DiffSiblingInput = {
  id: string;
  title: string;
  bodyMarkdown: string;
  targetChannel: string;
  labelingProfileVersion: string;
  labelingProfileStatus: LabelingStatus;
  factVersionIdsJson: string;
  fingerprint: string;
  status: VersionStatus;
  createdAt: string;
  imageAssetIds: string[];
};

function makeEmptyDiffView(
  current: DiffVersionInput,
  currentFingerprint: string,
  currentImageIds: readonly string[],
): VersionDiffView {
  return {
    baselineKind: "none",
    baselineVersionId: null,
    baselineApprovalId: null,
    baselineActorId: null,
    baselineCapturedAt: null,
    baselineFingerprint: null,
    currentFingerprint,
    fingerprintChanged: false,
    invalidationReasons: [],
    title: { changed: false, before: null, after: current.title },
    body: { changed: false, lines: [], addedCount: 0, removedCount: 0 },
    images: {
      changed: false,
      beforeCount: currentImageIds.length,
      afterCount: currentImageIds.length,
      addedCount: 0,
      removedCount: 0,
      addedIds: [],
      removedIds: [],
    },
    targetChannel: { changed: false, before: null, after: current.targetChannel },
    labelingProfile: {
      changed: false,
      versionBefore: null,
      versionAfter: current.labelingProfileVersion,
      statusBefore: null,
      statusAfter: current.labelingProfileStatus,
    },
    facts: { changed: false, addedIds: [], removedIds: [] },
  };
}

function compareAgainstSnapshot(params: {
  baselineKind: Exclude<VersionDiffBaselineKind, "none" | "legacy_approval_only">;
  snapshot: VersionDiffSnapshot;
  baselineVersionId?: string | null;
  baselineApprovalId?: string | null;
  baselineActorId?: string | null;
  baselineCapturedAt?: string | null;
  current: DiffVersionInput;
  currentFingerprint: string;
  currentImageIds: readonly string[];
  currentFactIds: readonly string[];
  redactImageIds: boolean;
}): VersionDiffView {
  const {
    baselineKind,
    snapshot,
    baselineVersionId = null,
    baselineApprovalId = null,
    baselineActorId = null,
    baselineCapturedAt = null,
    current,
    currentFingerprint,
    currentImageIds,
    currentFactIds,
    redactImageIds,
  } = params;
  const titleChanged = snapshot.title !== current.title;
  const bodyDiff = computeLineDiff(snapshot.bodyMarkdown, current.bodyMarkdown);
  const bodyChanged = bodyDiff.addedCount > 0 || bodyDiff.removedCount > 0;
  const imageDiff = diffSets(snapshot.imageAssetIds, currentImageIds);
  const imagesChanged = imageDiff.added.length > 0 || imageDiff.removed.length > 0;
  const channelChanged = snapshot.targetChannel !== current.targetChannel;
  const labelingVersionChanged = snapshot.labelingProfileVersion !== current.labelingProfileVersion;
  const labelingStatusChanged = snapshot.labelingProfileStatus !== current.labelingProfileStatus;
  const factDiff = diffSets(snapshot.factVersionIds, currentFactIds);
  const factsChanged = factDiff.added.length > 0 || factDiff.removed.length > 0;

  const invalidationReasons: VersionInvalidationReason[] = [];
  if (titleChanged) invalidationReasons.push("title");
  if (bodyChanged) invalidationReasons.push("body");
  if (imagesChanged) invalidationReasons.push("images");
  if (channelChanged) invalidationReasons.push("channel");
  if (labelingVersionChanged) invalidationReasons.push("labeling_version");
  if (labelingStatusChanged) invalidationReasons.push("labeling_status");
  if (factsChanged) invalidationReasons.push("facts");

  return {
    baselineKind,
    baselineVersionId,
    baselineApprovalId: baselineApprovalId ?? snapshot.approvalId ?? null,
    baselineActorId,
    baselineCapturedAt: baselineCapturedAt ?? snapshot.capturedAt ?? null,
    baselineFingerprint: snapshot.fingerprint,
    currentFingerprint,
    fingerprintChanged: snapshot.fingerprint !== currentFingerprint,
    invalidationReasons,
    title: { changed: titleChanged, before: snapshot.title, after: current.title },
    body: {
      changed: bodyChanged,
      lines: bodyDiff.lines,
      addedCount: bodyDiff.addedCount,
      removedCount: bodyDiff.removedCount,
    },
    images: {
      changed: imagesChanged,
      beforeCount: [...new Set(snapshot.imageAssetIds)].length,
      afterCount: [...new Set(currentImageIds)].length,
      addedCount: imageDiff.added.length,
      removedCount: imageDiff.removed.length,
      addedIds: redactImageIds ? [] : imageDiff.added,
      removedIds: redactImageIds ? [] : imageDiff.removed,
    },
    targetChannel: { changed: channelChanged, before: snapshot.targetChannel, after: current.targetChannel },
    labelingProfile: {
      changed: labelingVersionChanged || labelingStatusChanged,
      versionBefore: snapshot.labelingProfileVersion,
      versionAfter: current.labelingProfileVersion,
      statusBefore: snapshot.labelingProfileStatus,
      statusAfter: current.labelingProfileStatus,
    },
    facts: {
      changed: factsChanged,
      addedIds: factDiff.added,
      removedIds: factDiff.removed,
    },
  };
}

export function buildVersionDiffComparisons(params: {
  version: DiffVersionInput;
  currentFingerprint: string;
  currentImageIds: readonly string[];
  approvals: readonly DiffApprovalInput[];
  siblingVersions: readonly DiffSiblingInput[];
  redactImageIds: boolean;
}): VersionDiffComparisons {
  const { version, currentFingerprint, approvals, siblingVersions, redactImageIds } = params;
  const currentImageIds = [...new Set(params.currentImageIds.filter(Boolean))].sort();
  const currentFactIds = parseStringIds(version.factVersionIdsJson);
  const previousSnapshot = parseVersionDiffSnapshot(version.previousSnapshotJson);
  const approvedList = approvals.filter((item) => item.decision === "approved");

  const candidates: Array<{ key: string; view: VersionDiffView }> = [];
  const pushUnique = (key: string, view: VersionDiffView) => {
    if (candidates.some((entry) => entry.key === key)) return;
    candidates.push({ key, view });
  };

  // 1. Most recent approved version differing from current fingerprint.
  const differingApproval = approvedList.find((item) => item.contentFingerprint !== currentFingerprint);
  if (differingApproval) {
    const snap = parseVersionDiffSnapshot(differingApproval.snapshotJson)
      ?? (previousSnapshot?.fingerprint === differingApproval.contentFingerprint ? previousSnapshot : null);
    if (snap) {
      pushUnique(
        `approval:${differingApproval.id}:${snap.fingerprint}`,
        compareAgainstSnapshot({
          baselineKind: "last_approved",
          snapshot: snap,
          baselineApprovalId: differingApproval.id,
          baselineActorId: differingApproval.actorId,
          baselineCapturedAt: differingApproval.createdAt,
          current: version,
          currentFingerprint,
          currentImageIds,
          currentFactIds,
          redactImageIds,
        }),
      );
    } else {
      pushUnique(
        `legacy:${differingApproval.id}:${differingApproval.contentFingerprint}`,
        {
          ...makeEmptyDiffView(version, currentFingerprint, currentImageIds),
          baselineKind: "legacy_approval_only",
          baselineApprovalId: differingApproval.id,
          baselineActorId: differingApproval.actorId,
          baselineCapturedAt: differingApproval.createdAt,
          baselineFingerprint: differingApproval.contentFingerprint,
          fingerprintChanged: true,
        },
      );
    }
  }

  // 2. Last saved snapshot when it differs in fingerprint or attached image set.
  if (
    previousSnapshot
    && (
      previousSnapshot.fingerprint !== currentFingerprint
      || !sameStringSet(previousSnapshot.imageAssetIds, currentImageIds)
    )
  ) {
    const matchesExistingApproved = candidates.some(
      (entry) =>
        entry.view.baselineKind === "last_approved"
        && entry.view.baselineFingerprint === previousSnapshot.fingerprint
        && entry.view.images.beforeCount === new Set(previousSnapshot.imageAssetIds).size
        && !entry.view.title.changed === (previousSnapshot.title === version.title),
    );
    const sameAsPrimaryLastApproved = differingApproval
      && previousSnapshot.fingerprint === differingApproval.contentFingerprint
      && candidates.some((entry) => entry.view.baselineKind === "last_approved");
    if (!sameAsPrimaryLastApproved && !matchesExistingApproved) {
      pushUnique(
        `previous:${previousSnapshot.fingerprint}:${previousSnapshot.imageAssetIds.join(",")}`,
        compareAgainstSnapshot({
          baselineKind: "previous_saved",
          snapshot: previousSnapshot,
          baselineApprovalId: previousSnapshot.approvalId ?? null,
          baselineCapturedAt: previousSnapshot.capturedAt ?? null,
          current: version,
          currentFingerprint,
          currentImageIds,
          currentFactIds,
          redactImageIds,
        }),
      );
    }
  }

  // 3. Earlier approved record with snapshot when current approval matches current fingerprint.
  if (!differingApproval && approvedList.length > 1) {
    const priorApproved = approvedList.slice(1).find((item) => parseVersionDiffSnapshot(item.snapshotJson) !== null);
    const snap = priorApproved ? parseVersionDiffSnapshot(priorApproved.snapshotJson) : null;
    if (priorApproved && snap) {
      pushUnique(
        `approval:${priorApproved.id}:${snap.fingerprint}`,
        compareAgainstSnapshot({
          baselineKind: "last_approved",
          snapshot: snap,
          baselineApprovalId: priorApproved.id,
          baselineActorId: priorApproved.actorId,
          baselineCapturedAt: priorApproved.createdAt,
          current: version,
          currentFingerprint,
          currentImageIds,
          currentFactIds,
          redactImageIds,
        }),
      );
    }
  }

  // 4. Sibling version under the same Brief (prefer latest approved sibling, then latest earlier sibling).
  const siblings = siblingVersions.filter((item) => item.id !== version.id);
  const approvedSibling = siblings.find((item) => item.status === "approved");
  const earlierSibling = siblings.find(
    (item) => item.createdAt < version.createdAt || (item.createdAt === version.createdAt && item.id < version.id),
  );
  const chosenSibling = approvedSibling ?? earlierSibling ?? null;
  if (chosenSibling) {
    const siblingSnapshot = buildVersionSnapshot(
      chosenSibling,
      chosenSibling.imageAssetIds,
      chosenSibling.fingerprint,
      chosenSibling.createdAt,
    );
    pushUnique(
      `sibling:${chosenSibling.id}:${chosenSibling.fingerprint}`,
      compareAgainstSnapshot({
        baselineKind: "prior_brief_version",
        snapshot: siblingSnapshot,
        baselineVersionId: chosenSibling.id,
        baselineCapturedAt: chosenSibling.createdAt,
        current: version,
        currentFingerprint,
        currentImageIds,
        currentFactIds,
        redactImageIds,
      }),
    );
  }

  if (candidates.length === 0) {
    return { primary: makeEmptyDiffView(version, currentFingerprint, currentImageIds), alternatives: [] };
  }
  return {
    primary: candidates[0].view,
    alternatives: candidates.slice(1).map((entry) => entry.view),
  };
}

/**
 * Project bound fact versions into safe display records.
 * Private excerpts, internal source references, and raw fragment metadata are never exposed.
 */
export function buildBoundFactDetails(
  factVersionIds: readonly string[],
  loadedFacts: readonly FactVersion[],
  usableIds: ReadonlySet<string>,
  today: string,
): BoundFactDetail[] {
  const byId = new Map(loadedFacts.map((fact) => [fact.id, fact]));
  const uniqueIds = [...new Set(factVersionIds.filter(Boolean))];
  return uniqueIds.map((factVersionId): BoundFactDetail => {
    const fact = byId.get(factVersionId);
    if (!fact) {
      return {
        factVersionId,
        factId: null,
        version: null,
        title: null,
        category: null,
        claim: null,
        sourceType: null,
        sourceReference: null,
        sourceLocator: null,
        sourceExcerpt: null,
        sourceDate: null,
        validity: null,
        validThrough: null,
        permission: null,
        usable: false,
        status: "missing",
      };
    }
    const rawStatus = factStatus(fact, today);
    const usable = usableIds.has(fact.id);
    const status: BoundFactDetailStatus = rawStatus === "revoked"
      ? "revoked"
      : rawStatus === "expired"
        ? "expired"
        : usable
          ? "valid"
          : "ineligible";
    const isPublic = fact.fields.permission === "public";
    return {
      factVersionId: fact.id,
      factId: fact.factId,
      version: fact.version,
      title: fact.fields.title || null,
      category: fact.fields.category,
      claim: isPublic ? (fact.fields.claim || null) : null,
      sourceType: fact.fields.sourceType,
      sourceReference: isPublic && fact.fields.sourceType !== "internal"
        ? (fact.fields.sourceReference || null)
        : null,
      sourceLocator: fact.fields.sourceLocator || null,
      sourceExcerpt: isPublic ? (fact.fields.sourceExcerpt || null) : null,
      sourceDate: fact.fields.sourceDate || null,
      validity: fact.fields.validity,
      validThrough: fact.fields.validThrough || null,
      permission: fact.fields.permission,
      usable,
      status,
    };
  });
}

// ---------------------------------------------------------------------------
// Unbound numeric / price / performance claim detection
// ---------------------------------------------------------------------------

const uuidRegex = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const urlRegex = /https?:\/\/[^\s)>"']+/gi;
const dangerousHtmlBlockRegex = /<(script|style|iframe|object|embed|noscript|template|svg|math)\b[\s\S]*?<\/\1\s*>/gi;
const htmlTagRegex = /<[^>]+>/g;
const boundFactMarkerRegex = /_(?:Bound fact|fact)[\s:][^_]+_/gi;
const rawNumberRegex = /\d{1,3}(?:[,，]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
const faqHeadingPrefixRegex = /^#{1,6}\s+Q\d+[.:、]?\s*/i;
const orderedListPrefixRegex = /^\s*\d+[.)、]\s+/;
const numericClaimRegex =
  /(¥|￥|\$|€|£|RMB|CNY|USD|EUR|JPY)?\s*(\d{1,3}(?:[,，]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(%|‰|元(?:\/(?:月|年|次|套|件|人|店))?|块|万元|亿元|万|亿|千|百|折|倍|天|日|小时|分钟|秒|个月|月|年|次|条|个|家|座|台|件|套|人|名|分|帧|核|款|项|CNY|RMB|USD|EUR|JPY|ms|s|Hz|GHz|MHz|KB|MB|GB|TB|Mbps|Gbps|W|kW|mAh|mm|cm|m|km|kg|g|ml|L|℃|°C|x|\+)?/gi;

const priceTokenRegex = /^(?:¥|￥|\$|€|£|RMB|CNY|USD|EUR|JPY)|(?:元|块|万元|亿元|折|CNY|RMB|USD|EUR|JPY)$/i;
const metricTokenRegex = /(?:%|‰|倍|ms|s|Hz|GHz|MHz|KB|MB|GB|TB|Mbps|Gbps|W|kW|mAh|mm|cm|m|km|kg|g|ml|L|℃|°C|小时|分钟|秒|核|帧|x|\+)$/i;

function normalizeNumericValue(raw: string): string {
  const [wholeRaw, fractionRaw = ""] = raw.replace(/[,，]/g, "").split(".");
  const whole = wholeRaw.replace(/^0+(?=\d)/, "") || "0";
  const fraction = fractionRaw.replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

function stripNonClaimSyntax(value: string): string {
  return value
    .replace(dangerousHtmlBlockRegex, " ")
    .replace(htmlTagRegex, " ")
    .replace(urlRegex, " ")
    .replace(uuidRegex, " ")
    .replace(boundFactMarkerRegex, " ");
}

function buildGroundedNumberSet(
  usableFacts: readonly FactVersion[],
  store?: { name: string; serviceArea: string } | null,
): Set<string> {
  const corpusParts: string[] = [];
  for (const fact of usableFacts) {
    corpusParts.push(
      fact.fields.title,
      fact.fields.claim,
      fact.fields.sourceExcerpt,
      fact.fields.sourceLocator,
      fact.fields.sourceDate,
    );
    if (fact.fields.sourceType !== "internal") {
      corpusParts.push(fact.fields.sourceReference);
    }
  }
  if (store) {
    corpusParts.push(store.name, store.serviceArea);
  }
  const stripped = stripNonClaimSyntax(corpusParts.join("\n"));
  const tokens = stripped.match(rawNumberRegex) ?? [];
  return new Set(tokens.map(normalizeNumericValue));
}

function classifyNumericClaim(prefix: string, suffix: string): UnboundClaimKind {
  if (priceTokenRegex.test(prefix) || priceTokenRegex.test(suffix)) return "price";
  if (metricTokenRegex.test(suffix)) return "metric";
  return "number";
}

function makeExcerpt(line: string, index: number, length: number): string {
  const start = Math.max(0, index - 24);
  const end = Math.min(line.length, index + length + 24);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < line.length ? "…" : "";
  return `${prefix}${line.slice(start, end).trim()}${suffix}`;
}

/**
 * Scan title and body markdown for numeric, price, or performance claims not present
 * in any currently valid (usable) bound fact or pinned store context.
 */
export function detectUnboundNumericClaims(params: {
  title: string;
  bodyMarkdown: string;
  usableFacts: readonly FactVersion[];
  store?: { name: string; serviceArea: string } | null;
}): UnboundClaimFinding[] {
  const allowed = buildGroundedNumberSet(params.usableFacts, params.store);
  const findings: UnboundClaimFinding[] = [];
  const seen = new Set<string>();

  const scanText = (location: "title" | "body", rawText: string) => {
    const cleanedBlock = rawText.replace(dangerousHtmlBlockRegex, " ");
    const lines = location === "title" ? [cleanedBlock] : splitLines(cleanedBlock);
    lines.forEach((rawLine, idx) => {
      const lineNo = idx + 1;
      let line = stripNonClaimSyntax(rawLine);
      if (location === "body") {
        line = line.replace(faqHeadingPrefixRegex, (m) => " ".repeat(m.length));
        line = line.replace(orderedListPrefixRegex, (m) => " ".repeat(m.length));
      }
      numericClaimRegex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = numericClaimRegex.exec(line)) !== null) {
        const prefix = match[1] ?? "";
        const numRaw = match[2] ?? "";
        const suffix = match[3] ?? "";
        if (!numRaw) continue;
        const fullStart = match.index;
        const numOffsetInMatch = match[0].indexOf(numRaw);
        const numStart = fullStart + numOffsetInMatch;
        const numEnd = numStart + numRaw.length;
        const matchEnd = fullStart + match[0].length;
        const charBefore = numStart > 0 ? line[numStart - 1] : "";
        const charAfterNum = numEnd < line.length ? line[numEnd] : "";
        const charAfterMatch = matchEnd < line.length ? line[matchEnd] : "";

        // Skip alphanumeric code identifiers such as B2B, B2C, O2O.
        if (/[a-zA-Z]/.test(charBefore) && /[a-zA-Z]/.test(charAfterNum)) continue;
        // Skip letter-prefixed versions/codes such as v1, M0, Q1, H5, SKU12 when no currency or unit is attached.
        if (!prefix && !suffix && /[a-zA-Z]/.test(charBefore)) continue;
        // Skip unit suffixes glued directly into a longer ASCII word (e.g. "2sfoo", "10mbar").
        const effectiveSuffix =
          suffix && /^[a-zA-Z]+$/.test(suffix) && /[a-zA-Z]/.test(charAfterMatch)
            ? ""
            : suffix;

        const value = normalizeNumericValue(numRaw);
        if (allowed.has(value)) continue;
        const key = `${location}:${lineNo}:${value}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const token = `${prefix}${numRaw}${effectiveSuffix}`.trim();
        findings.push({
          id: `${location}-${lineNo}-${value}`,
          location,
          line: lineNo,
          token,
          value,
          kind: classifyNumericClaim(prefix, effectiveSuffix),
          excerpt: makeExcerpt(rawLine.trim(), Math.min(rawLine.length, fullStart), Math.max(1, token.length)),
        });
      }
    });
  };

  scanText("title", params.title);
  scanText("body", params.bodyMarkdown);
  return findings;
}
