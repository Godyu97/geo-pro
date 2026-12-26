"use client";

import { useId } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import {
  calendarHref,
  hasActiveCalendarFilter,
  type CalendarFilter,
  type CalendarScope,
  type CalendarStatusFilter,
  type CalendarTrackFilter,
} from "./calendar-filters";

const selectClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const inputClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const actionClass = "h-auto min-h-9 max-w-full whitespace-normal text-left";

export function CalendarFilterBar({
  locale,
  brandId,
  filter,
  scope,
  channels,
  timeZone,
  counts,
  messages,
}: {
  locale: Locale;
  brandId: string;
  filter: CalendarFilter;
  scope: CalendarScope;
  channels: readonly string[];
  timeZone: string;
  counts: {
    total: number;
    planned: number;
    effective: number;
    effectiveVerified: number;
    effectiveBlocked: number;
    retest: number;
  };
  messages: Messages["content"];
}) {
  const router = useRouter();
  const baseId = useId();
  const hasFilter = hasActiveCalendarFilter(filter);
  const hasSelectedChannel = !filter.channel || channels.includes(filter.channel);

  const navigateWithFilter = (next: CalendarFilter) => {
    router.replace(calendarHref(brandId, next, scope), { scroll: false });
  };

  const summaryText = messages.calendarFilterSummary
    .replace("{total}", formatNumber(locale, counts.total))
    .replace("{planned}", formatNumber(locale, counts.planned))
    .replace("{verified}", formatNumber(locale, counts.effectiveVerified))
    .replace("{blocked}", formatNumber(locale, counts.effectiveBlocked))
    .replace("{retest}", formatNumber(locale, counts.retest))
    .replace("{timeZone}", timeZone);

  return (
    <section
      aria-label={messages.calendarFilterRegion}
      className="min-w-0 space-y-3 rounded-2xl border bg-card p-4"
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-track`} className="block text-muted-foreground">
            {messages.calendarFilterTrack}
          </label>
          <select
            id={`${baseId}-track`}
            value={filter.track}
            onChange={(event) =>
              navigateWithFilter({
                ...filter,
                track: event.target.value as CalendarTrackFilter,
              })
            }
            className={selectClass}
          >
            <option value="all">{messages.calendarFilterTrackAll}</option>
            <option value="planned">{messages.calendarTrackPlannedTitle}</option>
            <option value="effective">{messages.calendarTrackEffectiveTitle}</option>
            <option value="retest">{messages.calendarTrackRetestTitle}</option>
          </select>
        </div>

        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-channel`} className="block text-muted-foreground">
            {messages.calendarFilterChannel}
          </label>
          <select
            id={`${baseId}-channel`}
            value={filter.channel}
            onChange={(event) =>
              navigateWithFilter({ ...filter, channel: event.target.value })
            }
            className={selectClass}
          >
            <option value="">{messages.calendarFilterChannelAll}</option>
            {channels.map((channel) => (
              <option key={channel} value={channel}>
                {messages.calendarChannelOption.replace("{channel}", channel)}
              </option>
            ))}
            {!hasSelectedChannel ? (
              <option value={filter.channel}>
                {messages.calendarChannelOption.replace("{channel}", filter.channel)}
              </option>
            ) : null}
          </select>
        </div>

        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-status`} className="block text-muted-foreground">
            {messages.calendarFilterStatus}
          </label>
          <select
            id={`${baseId}-status`}
            value={filter.status}
            onChange={(event) =>
              navigateWithFilter({
                ...filter,
                status: event.target.value as CalendarStatusFilter,
              })
            }
            className={selectClass}
          >
            <option value="all">{messages.calendarFilterStatusAll}</option>
            <option value="planned">{messages.calendarFilterStatusPlanned}</option>
            <option value="verified">{messages.calendarFilterStatusVerified}</option>
            <option value="blocked">{messages.calendarFilterStatusBlocked}</option>
            <option value="upcoming">{messages.calendarFilterStatusUpcoming}</option>
            <option value="due">{messages.calendarFilterStatusDue}</option>
            <option value="completed">{messages.calendarFilterStatusCompleted}</option>
            <option value="stopped">{messages.calendarFilterStatusStopped}</option>
          </select>
        </div>

        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-from`} className="block text-muted-foreground">
            {messages.calendarFilterFrom}
          </label>
          <input
            id={`${baseId}-from`}
            type="date"
            value={filter.from}
            onChange={(event) =>
              navigateWithFilter({ ...filter, from: event.target.value })
            }
            className={inputClass}
          />
        </div>

        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-to`} className="block text-muted-foreground">
            {messages.calendarFilterTo}
          </label>
          <input
            id={`${baseId}-to`}
            type="date"
            value={filter.to}
            onChange={(event) =>
              navigateWithFilter({ ...filter, to: event.target.value })
            }
            className={inputClass}
          />
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {hasFilter ? (
            <Button asChild variant="ghost" className={actionClass}>
              <Link href={calendarHref(brandId, {}, scope)} prefetch={false}>
                {messages.calendarFilterReset}
              </Link>
            </Button>
          ) : null}
        </div>
        <p aria-live="polite" className="min-w-0 text-sm text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
          {summaryText}
        </p>
      </div>
    </section>
  );
}
