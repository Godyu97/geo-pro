import type { SearchPolicy } from "../../lib/ai/native-search.ts";
import { minimumNaturalQuestions } from "../monitoring/readiness.ts";
import { isTimeZone, localWindowId, windowBounds } from "../sampling-plans/due-window.ts";
import {
  answerProtocolQuality,
  answerQuality,
  type CoverageAnswer,
  type OverviewIneligibleReason,
} from "./metrics.ts";
import { consumerSearchFacts } from "./rules.ts";

export const defaultLoopTimezone = "Asia/Shanghai";
export const rollingLoopDays = 28;

export type LoopStageKey =
  | "sampling_ready"
  | "qualified_evidence"
  | "evidence_linked_content"
  | "verified_publication"
  | "comparable_retest_snapshot";

export type LoopStageStatus = "completed" | "in_progress" | "missing";
export type VerificationGrade = "public" | "manual";

export type LoopStageDetailCode =
  | "ready"
  | "prompt_set_incomplete"
  | "waiting_for_sampling"
  | "missing"
  | "qualified"
  | "valid_not_qualified"
  | "approved_linked"
  | "approved_unlinked_only"
  | "task_only_in_progress"
  | "verified_public"
  | "verified_manual"
  | "missing_verified_publication"
  | "pending_verification"
  | "completed"
  | "diagnostic_only"
  | "incomparable_only";

export type LoopBlockerKey =
  | "reconciliation_required_cost"
  | "unverified_publications"
  | "approved_without_verified_publication"
  | "due_d7_todos"
  | "expired_facts"
  | "open_maintenance_tasks"
  | "open_quality_alerts"
  | "missing_prompt_set";

export type OperatingLoopStage = {
  key: LoopStageKey;
  order: 1 | 2 | 3 | 4 | 5;
  status: LoopStageStatus;
  count: number;
  latestAt: string | null;
  recordRef: string | null;
  href: string;
  detailCode: LoopStageDetailCode;
  verificationGrade?: VerificationGrade | null;
  extraCount?: number;
};

export type OperatingLoopBlocker = {
  key: LoopBlockerKey;
  count: number;
  href: string;
  severity: "high" | "medium";
};

export type OperatingLoopProgress = {
  brandId: string;
  window: {
    timezone: string;
    startDay: string;
    endDay: string;
    days: number;
  };
  trace: "matched" | "missingApproval" | "missingEvidence" | "missingSnapshot" | null;
  completed: boolean;
  completedStages: number;
  totalStages: 5;
  missingVerifiedPublication: boolean;
  verificationGrade: VerificationGrade | null;
  readOnly: boolean;
  stages: OperatingLoopStage[];
  blockers: OperatingLoopBlocker[];
};

export type OperatingLoopRawData = {
  promptSet: {
    id: string;
    version: number;
    naturalCount: number;
    confirmedCount: number;
  } | null;
  runsIn28d: Array<{
    id: string;
    status: string;
    track: string;
    createdAt: string;
  }>;
  observationsIn28d: Array<{
    runId: string | null;
    id: string;
    sourceMode: "model_api" | "consumer_ui";
    capturedAt: string;
    evidenceState: "draft_evidence" | "complete" | "incomplete" | "contested";
    citationSetState: "complete" | "partial" | "unsupported" | "missing";
    requestedNetworkMode: "on" | "off" | "unknown";
    newSession: "true" | "false" | "unknown";
    networkTrigger: "triggered" | "not_triggered" | "unknown";
    consumerSearchEvidence: string | null;
    naturalQuestion: number | null;
    channelVersion: number | null;
    runSearchPolicy: SearchPolicy | null;
    protocolSearchPolicy: SearchPolicy | null;
    protocolSearchRequired: number | null;
    protocolNewSessionRequired: number | null;
    officialReceipt: string | null;
    channelNativeSearch: string | null;
    channelModelVersion: string | null;
  }>;
  contentVersions: Array<{
    versionId: string;
    briefId: string;
    versionStatus: string;
    versionCreatedAt: string;
    versionUpdatedAt: string;
    taskId: string | null;
    approvedAt: string | null;
  }>;
  evidenceLinkedTasks: Array<{
    observationId: string;
    publicationId: string | null;
    id: string;
    status: string;
    updatedAt: string;
  }>;
  publications: Array<{
    approvedAt: string | null;
    id: string;
    contentVersionId: string;
    status: string;
    evidenceGrade: string | null;
    effectiveAt: string | null;
    supersededBy: string | null;
    updatedAt: string;
  }>;
  snapshotsIn28d: Array<{
    id: string;
    retestId: string;
    status: string;
    grade: string;
    intent: string;
    loopCompleted: number;
    createdAt: string;
    publicationId: string | null;
    effectiveAt: string | null;
  }>;
  counts: {
    reconciliationSlotCount: number;
    dueD7TodoCount: number;
    expiredFactCount: number;
    openMaintenanceTaskCount: number;
    openQualityAlertCount: number;
  };
};

const conflictReasons = new Set<OverviewIneligibleReason>([
  "off_triggered_conflict",
  "search_evidence_conflict",
  "unknown_mode_disallowed",
  "policy_mismatch",
  "tool_unsupported",
  "tool_ignored",
  "tool_execution_failed",
  "cache_substituted",
]);

const unverifiedActivePublicationStatuses = new Set([
  "prepared",
  "submitted",
  "draft_only",
  "pending_check",
  "mismatch",
  "access_limited",
]);

export function rollingLoopWindow(nowIso: string, timezone: string, days = rollingLoopDays) {
  const resolvedTz = isTimeZone(timezone) ? timezone : defaultLoopTimezone;
  const parsedNow = Date.parse(nowIso);
  const safeNowIso = Number.isFinite(parsedNow) ? new Date(parsedNow).toISOString() : new Date().toISOString();
  const endDay = localWindowId(safeNowIso, resolvedTz) ?? safeNowIso.slice(0, 10);
  const [y, m, d] = endDay.split("-").map(Number);
  const startDate = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) - (days - 1)));
  const startDay = startDate.toISOString().slice(0, 10);
  const startBounds = windowBounds(startDay, resolvedTz);
  const endBounds = windowBounds(endDay, resolvedTz);
  return {
    timezone: resolvedTz,
    days,
    startDay,
    endDay,
    startAt: startBounds?.start ?? `${startDay}T00:00:00.000Z`,
    endExclusiveAt: endBounds?.end ?? safeNowIso,
    nowIso: safeNowIso,
  };
}

function inWindow(ts: string | null | undefined, startAt: string, nowIso: string): boolean {
  if (!ts) return false;
  const value = Date.parse(ts);
  const start = Date.parse(startAt);
  const end = Date.parse(nowIso);
  if (!Number.isFinite(value) || !Number.isFinite(start) || !Number.isFinite(end)) return false;
  return value >= start && value <= end;
}

function shortRef(id: string | null | undefined): string | null {
  return id && id.length > 0 ? id.slice(0, 8) : null;
}

function isVerifiedPublicationStatus(status: string | null | undefined): boolean {
  return status === "verified_public" || status === "verified_manual";
}

function gradeOfPublicationStatus(status: string | null | undefined): VerificationGrade {
  return status === "verified_public" ? "public" : "manual";
}

function observationQualifies(row: OperatingLoopRawData["observationsIn28d"][number]): boolean {
  if (row.evidenceState !== "complete" && row.evidenceState !== "contested") return false;
  const frozenOfficial = row.sourceMode === "model_api" && row.channelVersion !== null;
  const consumer = row.sourceMode === "consumer_ui";
  const hasProtocol = row.protocolSearchRequired !== null || row.protocolNewSessionRequired !== null || row.protocolSearchPolicy !== null;
  const coverageAnswer: CoverageAnswer = {
    planSlotId: null,
    evidenceState: row.evidenceState,
    citationSetState: row.citationSetState,
    requestedNetworkMode: row.requestedNetworkMode,
    newSession: row.newSession,
    searchRequired: (consumer || frozenOfficial) && row.protocolSearchRequired === 1,
    newSessionRequired: (consumer || frozenOfficial) && row.protocolNewSessionRequired === 1,
    frozenOfficial,
    consumerSearch: consumer && Boolean(row.consumerSearchEvidence),
    searchPolicy: row.runSearchPolicy,
    protocolSearchPolicy: row.protocolSearchPolicy,
    hasProtocol,
    ...(consumer
      ? consumerSearchFacts(row.requestedNetworkMode, row.consumerSearchEvidence)
      : { networkTrigger: row.networkTrigger }),
    ...(frozenOfficial
      ? {
        nativeSearch: row.channelNativeSearch,
        channelModelVersion: row.channelModelVersion,
        officialReceipt: row.officialReceipt,
      }
      : {}),
  };
  if (frozenOfficial) {
    return answerQuality(coverageAnswer).qualified;
  }
  const nonOfficial = answerProtocolQuality(coverageAnswer);
  if (consumer && (coverageAnswer.searchRequired || coverageAnswer.newSessionRequired)) {
    return nonOfficial.qualified;
  }
  return !nonOfficial.ineligibleReasons.some((reason) => conflictReasons.has(reason));
}

function latestBy<T>(items: readonly T[], timestamp: (item: T) => string): T | null {
  let best: T | null = null;
  let bestTime = -Infinity;
  for (const item of items) {
    const ms = Date.parse(timestamp(item));
    const safeMs = Number.isFinite(ms) ? ms : 0;
    if (!best || safeMs > bestTime) {
      best = item;
      bestTime = safeMs;
    }
  }
  return best;
}

export function evaluateOperatingLoop(
  raw: OperatingLoopRawData,
  context: {
    brandId: string;
    timezone: string;
    nowIso: string;
    canWrite: boolean;
  },
): OperatingLoopProgress {
  const window = rollingLoopWindow(context.nowIso, context.timezone);
  const q = encodeURIComponent(context.brandId);
  const canWrite = context.canWrite;

  // Stage 2: Qualified natural evidence observations in 28d.
  const validObservations = raw.observationsIn28d.filter(
    (row) => row.naturalQuestion !== 0
      && (row.evidenceState === "complete" || row.evidenceState === "contested")
      && inWindow(row.capturedAt, window.startAt, window.nowIso),
  );
  const qualifiedObservations = validObservations.filter(observationQualifies);

  const latestValidObs = latestBy(validObservations, (row) => row.capturedAt);

  // Stage 1: Prompt set and sampling readiness.
  const naturalCount = raw.promptSet?.naturalCount ?? 0;
  const promptSetReady = naturalCount >= minimumNaturalQuestions;
  const runsInWindow = raw.runsIn28d.filter((run) => inWindow(run.createdAt, window.startAt, window.nowIso));

  const hasRecentSampling = runsInWindow.length > 0 || qualifiedObservations.length > 0;
  const stage1Status: LoopStageStatus = promptSetReady && hasRecentSampling
    ? "completed"
    : (promptSetReady || runsInWindow.length > 0)
      ? "in_progress"
      : "missing";
  const stage1Detail: LoopStageDetailCode = stage1Status === "completed"
    ? "ready"
    : !promptSetReady
      ? "prompt_set_incomplete"
      : "waiting_for_sampling";

  // Stage 3: Evidence-linked approved content actions (manual task clicks alone never close the loop).
  const actionTime = (version: OperatingLoopRawData["contentVersions"][number]) =>
    version.approvedAt ?? version.versionUpdatedAt ?? version.versionCreatedAt;
  const qualifiedById = new Map(qualifiedObservations.map(o => [o.id, o]));
  type Evidence = typeof qualifiedObservations[number];
  const byTask = new Map<string, Evidence>();
  const byPublication = new Map<string, Evidence>();
  const linkedTasks = new Set<string>();
  const directPublications = new Set<string>();
  for (const task of raw.evidenceLinkedTasks) {
    if (task.status === "dismissed") continue;
    linkedTasks.add(task.id);
    if (task.publicationId) directPublications.add(task.publicationId);
    const observation = qualifiedById.get(task.observationId);
    if (!observation) continue;
    // An earlier qualifying answer still counts when a later finding is added.
    const previous = byTask.get(task.id);
    if (!previous || observation.capturedAt < previous.capturedAt) byTask.set(task.id, observation);
    if (task.publicationId) {
      const direct = byPublication.get(task.publicationId);
      if (!direct || observation.capturedAt < direct.capturedAt) byPublication.set(task.publicationId, observation);
    }
  }
  const directVersions = new Set(raw.publications.filter(p => directPublications.has(p.id)).map(p => p.contentVersionId));
  const approved = raw.contentVersions.filter(v => v.versionStatus === "approved");
  const approvedById = new Map(approved.map(v => [v.versionId, v]));
  const approvedInWindow = approved.filter(v => inWindow(actionTime(v), window.startAt, window.nowIso));
  const linked = (v: typeof approved[number]) =>
    Boolean(v.taskId && linkedTasks.has(v.taskId)) || directVersions.has(v.versionId);
  const approvedLinkedIn28d = approvedInWindow.filter(linked);
  const approvedUnlinkedIn28d = approvedInWindow.filter(v => !linked(v));
  const evidenceLinkedTasksIn28d = raw.evidenceLinkedTasks.filter(
    (t) => inWindow(t.updatedAt, window.startAt, window.nowIso),
  );

  const stage3Status: LoopStageStatus = approvedLinkedIn28d.length > 0
    ? "completed"
    : (evidenceLinkedTasksIn28d.length > 0 || approvedUnlinkedIn28d.length > 0 || raw.evidenceLinkedTasks.length > 0)
      ? "in_progress"
      : "missing";
  const stage3Detail: LoopStageDetailCode = approvedLinkedIn28d.length > 0
    ? "approved_linked"
    : approvedUnlinkedIn28d.length > 0
      ? "approved_unlinked_only"
      : (evidenceLinkedTasksIn28d.length > 0 || raw.evidenceLinkedTasks.length > 0)
        ? "task_only_in_progress"
        : "missing";

  // Stage 4: Verified publications in 28d (distinguish public vs manual verification grade).
  const verifiedVersionIds = new Set(
    raw.publications
      .filter((p) => !p.supersededBy && isVerifiedPublicationStatus(p.status))
      .map((p) => p.contentVersionId),
  );
  const approvedWithoutVerifiedPubCount = raw.contentVersions.filter(
    (v) => v.versionStatus === "approved" && !verifiedVersionIds.has(v.versionId),
  ).length;
  const verifiedPubsIn28d = raw.publications.filter(
    (p) => !p.supersededBy && isVerifiedPublicationStatus(p.status) && p.effectiveAt !== null && inWindow(p.effectiveAt, window.startAt, window.nowIso),
  );
  // Index snapshots by the actual publication and frozen effective time.
  const activeSnapshotsIn28d = raw.snapshotsIn28d.filter(
    s => s.status === "created" && inWindow(s.createdAt, window.startAt, window.nowIso),
  );
  const comparableBusinessSnapshots = activeSnapshotsIn28d.filter(s =>
    s.intent === "business_loop" && s.loopCompleted === 1 && s.grade === "exploratory"
    && s.publicationId && s.effectiveAt && Date.parse(s.createdAt) >= Date.parse(s.effectiveAt));
  const snapshotKey = (id: string | null, at: string | null) => JSON.stringify([id, at && Date.parse(at)]);
  const snapshots = new Map<string, typeof activeSnapshotsIn28d[number]>();
  for (const snapshot of comparableBusinessSnapshots) {
    const key = snapshotKey(snapshot.publicationId, snapshot.effectiveAt);
    const previous = snapshots.get(key);
    if (!previous || previous.createdAt < snapshot.createdAt) snapshots.set(key, snapshot);
  }
  const paths = verifiedPubsIn28d.map(publication => {
    const version = approvedById.get(publication.contentVersionId);
    const observation = [
      version?.taskId ? byTask.get(version.taskId) : undefined,
      byPublication.get(publication.id),
    ].find(o => o && publication.approvedAt && Date.parse(o.capturedAt) <= Date.parse(publication.approvedAt));
    const snapshot = snapshots.get(snapshotKey(publication.id, publication.effectiveAt));
    const trace = !version || !inWindow(publication.approvedAt, window.startAt, publication.effectiveAt ?? window.nowIso)
      ? "missingApproval" : !observation ? "missingEvidence" : !snapshot ? "missingSnapshot" : "matched";
    return { publication, version, observation, snapshot, trace } as const;
  });
  // Prefer a complete path, then the nearest actionable gap. SQL orders ties by ID.
  const selected = (["matched", "missingSnapshot", "missingEvidence", "missingApproval"] as const)
    .map(reason => latestBy(paths.filter(p => p.trace === reason), p => p.publication.effectiveAt ?? p.publication.updatedAt))
    .find(Boolean);
  const latestLinkedTask = selected ? null : latestBy(
    evidenceLinkedTasksIn28d.length > 0 ? evidenceLinkedTasksIn28d : raw.evidenceLinkedTasks,
    (t) => t.updatedAt,
  );
  const latestVerifiedPub = selected?.publication;
  const latestLinkedVersion = selected ? selected.version : latestBy(approvedLinkedIn28d, actionTime);
  const latestQualifiedObs = selected ? selected.observation : latestBy(qualifiedObservations, row => row.capturedAt);
  const latestRun = selected ? runsInWindow.find(r => r.id === latestQualifiedObs?.runId) : latestBy(runsInWindow, run => run.createdAt);
  const runHref = latestRun
    ? `/dashboard/monitoring/runs/${encodeURIComponent(latestRun.id)}?brandId=${q}`
    : `/dashboard/monitoring/new?brandId=${q}`;
  const stage4Grade = latestVerifiedPub ? gradeOfPublicationStatus(latestVerifiedPub.status) : null;
  const unverifiedActivePubs = raw.publications.filter(
    (p) => p.supersededBy === null && unverifiedActivePublicationStatuses.has(p.status),
  );
  const stage4Status: LoopStageStatus = verifiedPubsIn28d.length > 0
    ? "completed"
    : unverifiedActivePubs.length > 0
      ? "in_progress"
      : "missing";
  const missingVerifiedPublication = stage4Status !== "completed" && (
    approvedLinkedIn28d.length > 0
    || approvedUnlinkedIn28d.length > 0
    || approvedWithoutVerifiedPubCount > 0
  );
  const stage4Detail: LoopStageDetailCode = verifiedPubsIn28d.length > 0
    ? (stage4Grade === "public" ? "verified_public" : "verified_manual")
    : missingVerifiedPublication
      ? "missing_verified_publication"
      : unverifiedActivePubs.length > 0
        ? "pending_verification"
        : "missing";

  // Stage 5: Frozen comparable business-loop retest snapshot in 28d.
  const latestComparableSnapshot = selected?.snapshot;
  const incomparableBusinessSnapshots = activeSnapshotsIn28d.filter(
    (s) => s.intent === "business_loop"
      && s.grade === "incomparable"
      && s.publicationId !== null
      && s.effectiveAt !== null,
  );
  const diagnosticOnlySnapshots = activeSnapshotsIn28d.filter(
    (s) => s.intent === "diagnostic" || !s.publicationId || !s.effectiveAt
      || (s.loopCompleted === 0 && s.grade !== "incomparable"),
  );
  const activitySnapshot = selected ? selected.snapshot : latestBy(activeSnapshotsIn28d, s => s.createdAt);
  const stage5Status: LoopStageStatus = comparableBusinessSnapshots.length > 0
    ? "completed"
    : (diagnosticOnlySnapshots.length > 0 || incomparableBusinessSnapshots.length > 0)
      ? "in_progress"
      : "missing";
  const stage5Detail: LoopStageDetailCode = comparableBusinessSnapshots.length > 0
    ? "completed"
    : diagnosticOnlySnapshots.length > 0
      ? "diagnostic_only"
      : incomparableBusinessSnapshots.length > 0
        ? "incomparable_only"
        : "missing";

  const stage2Status: LoopStageStatus = qualifiedObservations.length > 0
    ? "completed"
    : validObservations.length > 0
      ? "in_progress"
      : "missing";

  const stages: OperatingLoopStage[] = [
    {
      key: "sampling_ready",
      order: 1,
      status: stage1Status,
      count: runsInWindow.length,
      latestAt: latestRun?.createdAt ?? null,
      recordRef: canWrite ? shortRef(latestRun?.id ?? (selected ? null : raw.promptSet?.id)) : null,
      href: !promptSetReady
        ? `/dashboard/brands/${q}/questions`
        : canWrite && (!selected || latestRun)
          ? runHref
          : `/dashboard/monitoring/runs?brandId=${q}`,
      detailCode: stage1Detail,
      extraCount: naturalCount,
    },
    {
      key: "qualified_evidence",
      order: 2,
      status: stage2Status,
      count: qualifiedObservations.length,
      latestAt: (latestQualifiedObs ?? (selected ? null : latestValidObs))?.capturedAt ?? null,
      recordRef: canWrite ? shortRef(latestQualifiedObs?.id ?? (selected ? null : latestValidObs?.id)) : null,
      href: canWrite && latestQualifiedObs
        ? `/dashboard/monitoring/evidence/${encodeURIComponent(latestQualifiedObs.id)}`
        : `/dashboard/monitoring/answers?brandId=${q}`,
      detailCode: stage2Status === "completed"
        ? "qualified"
        : stage2Status === "in_progress"
          ? "valid_not_qualified"
          : "missing",
      extraCount: validObservations.length,
    },
    {
      key: "evidence_linked_content",
      order: 3,
      status: stage3Status,
      count: approvedLinkedIn28d.length > 0 ? approvedLinkedIn28d.length : approvedUnlinkedIn28d.length,
      latestAt: latestLinkedVersion
        ? latestVerifiedPub?.approvedAt ?? actionTime(latestLinkedVersion)
        : (latestLinkedTask?.updatedAt ?? null),
      recordRef: canWrite ? shortRef(latestLinkedVersion?.versionId ?? latestLinkedTask?.id) : null,
      href: canWrite
        ? (latestLinkedVersion
          ? `/dashboard/content/versions/${encodeURIComponent(latestLinkedVersion.versionId)}`
          : latestLinkedTask
            ? `/dashboard/optimization/${encodeURIComponent(latestLinkedTask.id)}`
            : `/dashboard/optimization?brandId=${q}`)
        : (raw.contentVersions.length > 0
          ? `/dashboard/content?brandId=${q}`
          : `/dashboard/optimization?brandId=${q}`),
      detailCode: stage3Detail,
      extraCount: approvedUnlinkedIn28d.length,
    },
    {
      key: "verified_publication",
      order: 4,
      status: stage4Status,
      count: verifiedPubsIn28d.length,
      latestAt: latestVerifiedPub?.effectiveAt ?? null,
      recordRef: canWrite ? shortRef(latestVerifiedPub?.id) : null,
      href: canWrite && latestVerifiedPub
        ? `/dashboard/content/publications/${encodeURIComponent(latestVerifiedPub.id)}`
        : `/dashboard/content?brandId=${q}`,
      detailCode: stage4Detail,
      verificationGrade: stage4Grade,
    },
    {
      key: "comparable_retest_snapshot",
      order: 5,
      status: stage5Status,
      count: comparableBusinessSnapshots.length,
      latestAt: activitySnapshot?.createdAt ?? null,
      recordRef: canWrite ? shortRef(activitySnapshot?.id) : null,
      href: canWrite && latestComparableSnapshot
        ? `/dashboard/reports?brandId=${q}&snapshotId=${encodeURIComponent(latestComparableSnapshot.id)}`
        : canWrite && latestVerifiedPub
          ? `/dashboard/reports?brandId=${q}&publicationId=${encodeURIComponent(latestVerifiedPub.id)}`
          : `/dashboard/reports?brandId=${q}`,
      detailCode: stage5Detail,
      verificationGrade: latestComparableSnapshot ? stage4Grade : null,
      extraCount: diagnosticOnlySnapshots.length,
    },
  ];

  const completedStages = stages.filter((stage) => stage.status === "completed").length;
  const completed = selected?.trace === "matched";
  const verificationGrade = stage4Grade;

  const blockers: OperatingLoopBlocker[] = [];
  if (raw.counts.reconciliationSlotCount > 0) {
    blockers.push({
      key: "reconciliation_required_cost",
      count: raw.counts.reconciliationSlotCount,
      href: `/dashboard/settings/usage?brandId=${q}`,
      severity: "high",
    });
  }
  if (unverifiedActivePubs.length > 0) {
    blockers.push({
      key: "unverified_publications",
      count: unverifiedActivePubs.length,
      href: `/dashboard/content?brandId=${q}`,
      severity: "high",
    });
  }
  if (approvedWithoutVerifiedPubCount > 0) {
    blockers.push({
      key: "approved_without_verified_publication",
      count: approvedWithoutVerifiedPubCount,
      href: `/dashboard/content?brandId=${q}`,
      severity: "high",
    });
  }
  if (raw.counts.dueD7TodoCount > 0) {
    blockers.push({
      key: "due_d7_todos",
      count: raw.counts.dueD7TodoCount,
      href: `/dashboard/reports?brandId=${q}`,
      severity: "high",
    });
  }
  if (raw.counts.expiredFactCount > 0) {
    // BrandFactsPage uses z.strictObject() for searchParams — never append ?brandId=.
    blockers.push({
      key: "expired_facts",
      count: raw.counts.expiredFactCount,
      href: `/dashboard/brands/${q}/facts?status=expired`,
      severity: "medium",
    });
  }
  if (raw.counts.openMaintenanceTaskCount > 0) {
    blockers.push({
      key: "open_maintenance_tasks",
      count: raw.counts.openMaintenanceTaskCount,
      href: `/dashboard/content/calendar?brandId=${q}`,
      severity: "medium",
    });
  }
  if (raw.counts.openQualityAlertCount > 0) {
    blockers.push({
      key: "open_quality_alerts",
      count: raw.counts.openQualityAlertCount,
      href: `/dashboard/monitoring/alerts?brandId=${q}`,
      severity: "medium",
    });
  }
  if (!promptSetReady) {
    blockers.push({
      key: "missing_prompt_set",
      count: minimumNaturalQuestions - naturalCount,
      href: `/dashboard/brands/${q}/questions`,
      severity: "medium",
    });
  }

  return {
    brandId: context.brandId,
    window: {
      timezone: window.timezone,
      startDay: window.startDay,
      endDay: window.endDay,
      days: window.days,
    },
    trace: selected?.trace ?? null,
    completed,
    completedStages,
    totalStages: 5,
    missingVerifiedPublication,
    verificationGrade,
    readOnly: !canWrite,
    stages,
    blockers,
  };
}
