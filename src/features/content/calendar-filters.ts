import { brandIdSchema } from "../brands/contracts.ts";
import { targetChannelSchema } from "./contracts.ts";

export const calendarTrackFilters = ["all", "planned", "effective", "retest"] as const;
export type CalendarTrackFilter = (typeof calendarTrackFilters)[number];

export const calendarStatusFilters = [
  "all",
  "planned",
  "verified",
  "blocked",
  "upcoming",
  "due",
  "completed",
  "stopped",
] as const;
export type CalendarStatusFilter = (typeof calendarStatusFilters)[number];

export type CalendarFilter = {
  track: CalendarTrackFilter;
  channel: string;
  status: CalendarStatusFilter;
  from: string;
  to: string;
};

export type CalendarScope = {
  factVersionId?: string;
  taskId?: string;
};

const trackFilterSet = new Set<string>(calendarTrackFilters);
const statusFilterSet = new Set<string>(calendarStatusFilters);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

function firstString(value: string | string[] | undefined): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

export function isCalendarDate(value: string): boolean {
  if (!datePattern.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseCalendarFilter(
  params: Record<string, string | string[] | undefined>,
): CalendarFilter {
  const rawTrack = firstString(params.track).trim();
  const track: CalendarTrackFilter = trackFilterSet.has(rawTrack)
    ? (rawTrack as CalendarTrackFilter)
    : "all";

  const rawChannel = firstString(params.channel).trim();
  const parsedChannel = targetChannelSchema.safeParse(rawChannel);
  const channel = parsedChannel.success ? parsedChannel.data : "";

  const rawStatus = firstString(params.status).trim();
  const status: CalendarStatusFilter = statusFilterSet.has(rawStatus)
    ? (rawStatus as CalendarStatusFilter)
    : "all";

  const rawFrom = firstString(params.from).trim();
  const rawTo = firstString(params.to).trim();
  let from = isCalendarDate(rawFrom) ? rawFrom : "";
  let to = isCalendarDate(rawTo) ? rawTo : "";
  if (from && to && from > to) {
    const swap = from;
    from = to;
    to = swap;
  }

  return { track, channel, status, from, to };
}

export function hasActiveCalendarFilter(filter: Partial<CalendarFilter>): boolean {
  return Boolean(
    (filter.track && filter.track !== "all")
    || (filter.channel && filter.channel.trim())
    || (filter.status && filter.status !== "all")
    || (filter.from && isCalendarDate(filter.from))
    || (filter.to && isCalendarDate(filter.to)),
  );
}

export function calendarHref(
  brandId: string,
  filter: Partial<CalendarFilter> = {},
  scope: CalendarScope = {},
): string {
  const search = new URLSearchParams();
  if (brandId) search.set("brandId", brandId);
  if (scope.factVersionId && brandIdSchema.safeParse(scope.factVersionId).success) {
    search.set("factVersionId", scope.factVersionId);
  }
  if (scope.taskId && brandIdSchema.safeParse(scope.taskId).success) {
    search.set("taskId", scope.taskId);
  }
  if (filter.track && filter.track !== "all" && trackFilterSet.has(filter.track)) {
    search.set("track", filter.track);
  }
  if (filter.channel && targetChannelSchema.safeParse(filter.channel).success) {
    search.set("channel", filter.channel);
  }
  if (filter.status && filter.status !== "all" && statusFilterSet.has(filter.status)) {
    search.set("status", filter.status);
  }
  const from = filter.from && isCalendarDate(filter.from) ? filter.from : "";
  const to = filter.to && isCalendarDate(filter.to) ? filter.to : "";
  if (from && to && from > to) {
    search.set("from", to);
    search.set("to", from);
  } else {
    if (from) search.set("from", from);
    if (to) search.set("to", to);
  }
  const query = search.toString();
  return query ? `/dashboard/content/calendar?${query}` : "/dashboard/content/calendar";
}
