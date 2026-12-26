import { statisticsTimeZone } from "../../lib/i18n/format.ts";
import { fullDayComparisonWindows, checkpointDue, type Checkpoint } from "../formal-retest/rules.ts";
import type { FormalCheckpointRecord, FormalObservationRecord } from "../formal-retest/dao.ts";
import { computeD7DueAt } from "../reports/rules.ts";
import { isTimeZone, localWindowId } from "../sampling-plans/due-window.ts";
import type { CalendarFilter, CalendarStatusFilter } from "./calendar-filters.ts";
import { targetChannelSchema, type PublicationStatus } from "./contracts.ts";
import type {
  CalendarBlockedVariantRow,
  CalendarConfirmedBriefRow,
  CalendarPlannedVersionRow,
  CalendarPublicationRow,
  CalendarRetestTodoRow,
} from "./dao.ts";
import { briefDisplayTitle } from "./rules.ts";

export type CalendarMaintenancePageInput = {
  id: string;
  taskId: string;
  pageId: string;
  draftId: string;
  variantId: string | null;
  pageUrl: string;
  channel: string;
  plannedOn: string | null;
  verifiedOn: string | null;
  status: "planned" | "verified" | "blocked";
  published: boolean;
  blocked: boolean;
};

export type PlannedTrackItem = {
  id: string;
  track: "planned";
  kind:
    | "confirmed_brief"
    | "version_in_review"
    | "version_approved"
    | "publication_pending"
    | "maintenance_planned";
  title: string;
  pageUrl: string | null;
  channel: string | null;
  filterStatus: "planned";
  publicationStatus: PublicationStatus | null;
  date: string | null;
  dateKind: "planned" | "updated" | "confirmed" | "claimed";
  sortDate: string;
  detailHref: string;
  live: false;
};

export type EffectiveTrackItem = {
  id: string;
  track: "effective";
  kind:
    | "publication_verified"
    | "maintenance_verified"
    | "publication_blocked"
    | "maintenance_blocked"
    | "variant_blocked";
  title: string;
  pageUrl: string | null;
  channel: string;
  filterStatus: "verified" | "blocked";
  blocked: boolean;
  evidenceGrade: "public" | "manual" | null;
  publicationStatus: PublicationStatus | null;
  effectiveAt: string | null;
  effectiveDate: string | null;
  claimedPublishedAt: string | null;
  claimedDate: string | null;
  plannedOn: string | null;
  sortDate: string;
  detailHref: string;
};

export type RetestTrackItem = {
  id: string;
  track: "retest";
  kind: "d7_todo" | "formal_checkpoint";
  title: string;
  checkpoint: Checkpoint;
  channel: string | null;
  filterStatus: "upcoming" | "due" | "completed" | "stopped";
  checkpointMode: "progress" | "formal" | "exploratory" | null;
  dueDate: string;
  effectiveDate: string | null;
  evaluatedOn: string | null;
  elapsedDays: number | null;
  remainingDays: number | null;
  sortDate: string;
  detailHref: string;
  publicationHref: string | null;
};

export type CalendarTimeline = {
  timeZone: string;
  today: string;
  channels: string[];
  counts: {
    total: number;
    planned: number;
    effective: number;
    effectiveVerified: number;
    effectiveBlocked: number;
    retest: number;
  };
  planned: PlannedTrackItem[];
  effective: EffectiveTrackItem[];
  retest: RetestTrackItem[];
};

const checkpointDays: Record<Checkpoint, number> = { d7: 7, d14: 14, d28: 28 };
const checkpoints: readonly Checkpoint[] = ["d7", "d14", "d28"];

function normalizeChannel(
  channelDeclaration: string | null | undefined,
  targetChannel: string | null | undefined,
  variantChannel?: string | null,
): string | null {
  if (variantChannel && targetChannelSchema.safeParse(variantChannel).success) return variantChannel;
  if (channelDeclaration && targetChannelSchema.safeParse(channelDeclaration).success) return channelDeclaration;
  if (targetChannel && targetChannelSchema.safeParse(targetChannel).success) return targetChannel;
  return null;
}

function dayDate(instant: string | null | undefined, timeZone: string): string | null {
  if (!instant) return null;
  return localWindowId(instant, timeZone);
}

function matchesDateRange(sortDate: string, from: string, to: string): boolean {
  if (from && sortDate < from) return false;
  if (to && sortDate > to) return false;
  return true;
}

function matchesCommonFilter(
  item: { track: "planned" | "effective" | "retest"; channel: string | null; filterStatus: CalendarStatusFilter; sortDate: string },
  filter: CalendarFilter,
): boolean {
  if (filter.track !== "all" && item.track !== filter.track) return false;
  if (filter.channel && item.channel !== filter.channel) return false;
  if (filter.status !== "all" && item.filterStatus !== filter.status) return false;
  if (!matchesDateRange(item.sortDate, filter.from, filter.to)) return false;
  return true;
}

function checkpointDayProgress(effectiveOn: string, checkpoint: Checkpoint, today: string) {
  const afterStart = fullDayComparisonWindows(effectiveOn, checkpoint).after.start;
  const total = checkpointDays[checkpoint];
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const startMs = Date.parse(`${afterStart}T00:00:00Z`);
  if (!Number.isFinite(todayMs) || !Number.isFinite(startMs) || todayMs < startMs) {
    return { elapsedDays: 0, remainingDays: total };
  }
  const elapsed = Math.min(total, Math.max(0, Math.floor((todayMs - startMs) / 86_400_000)));
  return { elapsedDays: elapsed, remainingDays: Math.max(0, total - elapsed) };
}

export function buildCalendarTimeline(input: {
  brandId: string;
  brandTimeZone: string;
  nowIso: string;
  filter: CalendarFilter;
  briefs: readonly CalendarConfirmedBriefRow[];
  versions: readonly CalendarPlannedVersionRow[];
  publications: readonly CalendarPublicationRow[];
  blockedVariants: readonly CalendarBlockedVariantRow[];
  maintenancePages: readonly CalendarMaintenancePageInput[];
  retestTodos: readonly CalendarRetestTodoRow[];
  observations: readonly FormalObservationRecord[];
  checkpoints: readonly FormalCheckpointRecord[];
}): CalendarTimeline {
  const timeZone = isTimeZone(input.brandTimeZone) ? input.brandTimeZone : statisticsTimeZone;
  const today = localWindowId(input.nowIso, timeZone) ?? input.nowIso.slice(0, 10);
  const channelSet = new Set<string>();
  const addChannel = (channel: string | null) => {
    if (channel) channelSet.add(channel);
  };

  const planned: PlannedTrackItem[] = [];
  const effective: EffectiveTrackItem[] = [];
  const retest: RetestTrackItem[] = [];

  for (const brief of input.briefs) {
    const confirmedDate = dayDate(brief.confirmedAt, timeZone);
    const updatedDate = dayDate(brief.updatedAt, timeZone) ?? today;
    const date = confirmedDate ?? updatedDate;
    planned.push({
      id: `brief-${brief.id}`,
      track: "planned",
      kind: "confirmed_brief",
      title: briefDisplayTitle(brief.id, brief),
      pageUrl: brief.primaryPage.trim() || null,
      channel: null,
      filterStatus: "planned",
      publicationStatus: null,
      date,
      dateKind: confirmedDate ? "confirmed" : "updated",
      sortDate: date,
      detailHref: `/dashboard/content/briefs/${encodeURIComponent(brief.id)}`,
      live: false,
    });
  }

  for (const version of input.versions) {
    const channel = normalizeChannel(null, version.targetChannel, null);
    addChannel(channel);
    const date = dayDate(version.updatedAt, timeZone) ?? today;
    planned.push({
      id: `version-${version.id}`,
      track: "planned",
      kind: version.status === "in_review" ? "version_in_review" : "version_approved",
      title: version.title,
      pageUrl: null,
      channel,
      filterStatus: "planned",
      publicationStatus: null,
      date,
      dateKind: "updated",
      sortDate: date,
      detailHref: `/dashboard/content/versions/${encodeURIComponent(version.id)}`,
      live: false,
    });
  }

  const blockedKeys = new Set<string>();

  for (const pub of input.publications) {
    const channel = normalizeChannel(pub.channelDeclaration, pub.targetChannel, pub.variantChannel) ?? pub.targetChannel;
    addChannel(channel);
    const claimedDate = dayDate(pub.claimedPublishedAt, timeZone);
    const updatedDate = dayDate(pub.updatedAt, timeZone) ?? today;
    const detailHref = `/dashboard/content/publications/${encodeURIComponent(pub.id)}`;

    if ((pub.status === "verified_public" || pub.status === "verified_manual") && pub.effectiveAt !== null) {
      const effectiveDate = dayDate(pub.effectiveAt, timeZone) ?? pub.effectiveAt.slice(0, 10);
      effective.push({
        id: `pub-verified-${pub.id}`,
        track: "effective",
        kind: "publication_verified",
        title: pub.contentTitle,
        pageUrl: pub.pageUrl,
        channel,
        filterStatus: "verified",
        blocked: false,
        evidenceGrade: pub.evidenceGrade ?? (pub.status === "verified_public" ? "public" : "manual"),
        publicationStatus: pub.status,
        effectiveAt: pub.effectiveAt,
        effectiveDate,
        claimedPublishedAt: pub.claimedPublishedAt,
        claimedDate,
        plannedOn: null,
        sortDate: effectiveDate,
        detailHref,
      });
    } else if (pub.status === "access_limited" || pub.status === "mismatch" || pub.status === "removed") {
      blockedKeys.add(`${pub.contentVersionId}:${channel}`);
      effective.push({
        id: `pub-blocked-${pub.id}`,
        track: "effective",
        kind: "publication_blocked",
        title: pub.contentTitle,
        pageUrl: pub.pageUrl,
        channel,
        filterStatus: "blocked",
        blocked: true,
        evidenceGrade: null,
        publicationStatus: pub.status,
        effectiveAt: null,
        effectiveDate: null,
        claimedPublishedAt: pub.claimedPublishedAt,
        claimedDate,
        plannedOn: null,
        sortDate: claimedDate ?? updatedDate,
        detailHref,
      });
    } else {
      planned.push({
        id: `pub-pending-${pub.id}`,
        track: "planned",
        kind: "publication_pending",
        title: pub.contentTitle,
        pageUrl: pub.pageUrl,
        channel,
        filterStatus: "planned",
        publicationStatus: pub.status,
        date: claimedDate,
        dateKind: "claimed",
        sortDate: claimedDate ?? updatedDate,
        detailHref,
        live: false,
      });
    }
  }

  for (const page of input.maintenancePages) {
    addChannel(page.channel);
    const detailHref = `/dashboard/content/publications/${encodeURIComponent(page.pageId)}`;
    if (page.status === "planned") {
      planned.push({
        id: `maint-planned-${page.id}`,
        track: "planned",
        kind: "maintenance_planned",
        title: page.pageUrl,
        pageUrl: page.pageUrl,
        channel: page.channel,
        filterStatus: "planned",
        publicationStatus: null,
        date: page.plannedOn,
        dateKind: "planned",
        sortDate: page.plannedOn ?? today,
        detailHref,
        live: false,
      });
    } else if (page.status === "verified" && page.verifiedOn !== null) {
      effective.push({
        id: `maint-verified-${page.id}`,
        track: "effective",
        kind: "maintenance_verified",
        title: page.pageUrl,
        pageUrl: page.pageUrl,
        channel: page.channel,
        filterStatus: "verified",
        blocked: false,
        evidenceGrade: null,
        publicationStatus: null,
        effectiveAt: null,
        effectiveDate: page.verifiedOn,
        claimedPublishedAt: null,
        claimedDate: null,
        plannedOn: page.plannedOn,
        sortDate: page.verifiedOn,
        detailHref,
      });
    } else if (page.status === "blocked") {
      blockedKeys.add(`${page.draftId}:${page.channel}`);
      effective.push({
        id: `maint-blocked-${page.id}`,
        track: "effective",
        kind: "maintenance_blocked",
        title: page.pageUrl,
        pageUrl: page.pageUrl,
        channel: page.channel,
        filterStatus: "blocked",
        blocked: true,
        evidenceGrade: null,
        publicationStatus: null,
        effectiveAt: null,
        effectiveDate: null,
        claimedPublishedAt: null,
        claimedDate: null,
        plannedOn: page.plannedOn,
        sortDate: page.plannedOn ?? today,
        detailHref,
      });
    }
  }

  for (const variant of input.blockedVariants) {
    addChannel(variant.channel);
    const key = `${variant.contentVersionId}:${variant.channel}`;
    if (blockedKeys.has(key)) continue;
    blockedKeys.add(key);
    const updatedDate = dayDate(variant.updatedAt, timeZone) ?? today;
    effective.push({
      id: `variant-blocked-${variant.id}`,
      track: "effective",
      kind: "variant_blocked",
      title: variant.contentTitle,
      pageUrl: null,
      channel: variant.channel,
      filterStatus: "blocked",
      blocked: true,
      evidenceGrade: null,
      publicationStatus: null,
      effectiveAt: null,
      effectiveDate: null,
      claimedPublishedAt: null,
      claimedDate: null,
      plannedOn: null,
      sortDate: updatedDate,
      detailHref: `/dashboard/content/versions/${encodeURIComponent(variant.contentVersionId)}/variants`,
    });
  }

  const encodedBrandId = encodeURIComponent(input.brandId);
  for (const todo of input.retestTodos) {
    const channel = normalizeChannel(todo.channelDeclaration, todo.targetChannel, todo.variantChannel);
    addChannel(channel);
    const tz = isTimeZone(todo.timezone) ? todo.timezone : timeZone;
    const dueDate = dayDate(todo.dueAt, tz) ?? todo.dueAt.slice(0, 10);
    const effectiveDate = dayDate(todo.effectiveAt, tz);
    let filterStatus: RetestTrackItem["filterStatus"];
    let elapsedDays: number | null = null;
    let remainingDays: number | null = null;

    if (todo.status === "done") {
      filterStatus = "completed";
    } else if (todo.status === "cancelled") {
      filterStatus = "stopped";
    } else if (todo.effectiveAt) {
      const live = computeD7DueAt(todo.effectiveAt, tz, input.nowIso);
      filterStatus = live.due ? "due" : "upcoming";
      elapsedDays = live.elapsedFullDays;
      remainingDays = live.remainingFullDays;
    } else {
      filterStatus = todo.status === "due" || dueDate <= today ? "due" : "upcoming";
    }

    retest.push({
      id: `todo-${todo.id}`,
      track: "retest",
      kind: "d7_todo",
      title: todo.contentTitle ?? todo.pageUrl ?? todo.retestId,
      checkpoint: "d7",
      channel,
      filterStatus,
      checkpointMode: null,
      dueDate,
      effectiveDate,
      evaluatedOn: null,
      elapsedDays,
      remainingDays,
      sortDate: dueDate,
      detailHref: `/dashboard/reports?brandId=${encodedBrandId}`,
      publicationHref: todo.publicationId ? `/dashboard/content/publications/${encodeURIComponent(todo.publicationId)}` : null,
    });
  }

  const savedCheckpoints = new Map<string, FormalCheckpointRecord>();
  for (const cp of input.checkpoints) {
    savedCheckpoints.set(`${cp.observationId}:${cp.checkpoint}`, cp);
  }

  for (const obs of input.observations) {
    for (const cp of checkpoints) {
      const saved = savedCheckpoints.get(`${obs.id}:${cp}`);
      const dueDate = fullDayComparisonWindows(obs.effectiveOn, cp).after.endExclusive;
      let filterStatus: RetestTrackItem["filterStatus"];
      let checkpointMode: RetestTrackItem["checkpointMode"] = null;
      let evaluatedOn: string | null = null;
      let elapsedDays: number | null = null;
      let remainingDays: number | null = null;

      if (saved && (saved.mode === "formal" || saved.mode === "exploratory")) {
        filterStatus = "completed";
        checkpointMode = saved.mode;
        evaluatedOn = saved.evaluatedOn;
      } else if (obs.status === "stopped") {
        filterStatus = "stopped";
        checkpointMode = saved?.mode ?? null;
      } else if (checkpointDue({ effectiveOn: obs.effectiveOn, today, checkpoint: cp })) {
        filterStatus = "due";
        checkpointMode = saved?.mode ?? null;
      } else {
        filterStatus = "upcoming";
        checkpointMode = saved?.mode ?? null;
        const progress = checkpointDayProgress(obs.effectiveOn, cp, today);
        elapsedDays = progress.elapsedDays;
        remainingDays = progress.remainingDays;
      }

      retest.push({
        id: `obs-${obs.id}-${cp}`,
        track: "retest",
        kind: "formal_checkpoint",
        title: `${cp.toUpperCase()} · ${obs.effectiveOn}`,
        checkpoint: cp,
        channel: null,
        filterStatus,
        checkpointMode,
        dueDate,
        effectiveDate: obs.effectiveOn,
        evaluatedOn,
        elapsedDays,
        remainingDays,
        sortDate: dueDate,
        detailHref: `/dashboard/reports/observations?brandId=${encodedBrandId}`,
        publicationHref: null,
      });
    }
  }

  const filteredPlanned = planned
    .filter((item) => matchesCommonFilter(item, input.filter))
    .sort((left, right) => {
      if (left.date && !right.date) return -1;
      if (!left.date && right.date) return 1;
      return left.sortDate.localeCompare(right.sortDate) || left.id.localeCompare(right.id);
    });

  const filteredEffective = effective
    .filter((item) => matchesCommonFilter(item, input.filter))
    .sort((left, right) => {
      if (left.blocked !== right.blocked) return left.blocked ? 1 : -1;
      return right.sortDate.localeCompare(left.sortDate) || left.id.localeCompare(right.id);
    });

  const filteredRetest = retest
    .filter((item) => matchesCommonFilter(item, input.filter))
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.id.localeCompare(right.id));

  const effectiveVerified = filteredEffective.filter((item) => !item.blocked).length;
  const effectiveBlocked = filteredEffective.filter((item) => item.blocked).length;

  return {
    timeZone,
    today,
    channels: [...channelSet].sort((left, right) => left.localeCompare(right)),
    counts: {
      total: filteredPlanned.length + filteredEffective.length + filteredRetest.length,
      planned: filteredPlanned.length,
      effective: filteredEffective.length,
      effectiveVerified,
      effectiveBlocked,
      retest: filteredRetest.length,
    },
    planned: filteredPlanned,
    effective: filteredEffective,
    retest: filteredRetest,
  };
}
