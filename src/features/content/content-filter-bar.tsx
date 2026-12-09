"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import {
  contentListHref,
  hasActiveContentFilter,
  type BriefStatusFilter,
  type ContentListFilter,
  type VersionStatusFilter,
} from "./filters";

const selectClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const actionClass = "h-auto min-h-9 max-w-full whitespace-normal text-left";

export function ContentFilterBar({
  locale,
  brandId,
  filter,
  channels,
  briefCount,
  versionCount,
  messages,
}: {
  locale: Locale;
  brandId: string;
  filter: ContentListFilter;
  channels: readonly string[];
  briefCount: number;
  versionCount: number;
  messages: Messages["content"];
}) {
  const router = useRouter();
  const baseId = useId();
  const [qInput, setQInput] = useState(filter.q);
  const [isComposing, setIsComposing] = useState(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasFilter = hasActiveContentFilter(filter);
  const hasSelectedChannel = !filter.channel || channels.includes(filter.channel);

  const navigateWithFilter = (next: ContentListFilter) => {
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
    router.replace(contentListHref(brandId, next), { scroll: false });
  };

  const handleKeywordChange = (value: string) => {
    setQInput(value);
    if (isComposing) return;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      navigateWithFilter({ ...filter, q: value.trim().slice(0, 200) });
    }, 300);
  };

  const summaryText = messages.filterSummaryCount
    .replace("{briefs}", formatNumber(locale, briefCount))
    .replace("{versions}", formatNumber(locale, versionCount));

  return (
    <form
      method="GET"
      action="/dashboard/content"
      onSubmit={(event) => {
        event.preventDefault();
        navigateWithFilter({ ...filter, q: qInput.trim().slice(0, 200) });
      }}
      className="min-w-0 space-y-3 rounded-2xl border bg-card p-4"
      aria-label={messages.filterRegionLabel}
    >
      <input type="hidden" name="brandId" value={brandId} />
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-q`} className="block text-muted-foreground">
            {messages.filterKeyword}
          </label>
          <Input
            id={`${baseId}-q`}
            type="search"
            name="q"
            value={qInput}
            maxLength={200}
            placeholder={messages.filterKeywordPlaceholder}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={(event) => {
              setIsComposing(false);
              const val = event.currentTarget.value;
              setQInput(val);
              if (debounceTimer.current) clearTimeout(debounceTimer.current);
              debounceTimer.current = setTimeout(() => {
                navigateWithFilter({ ...filter, q: val.trim().slice(0, 200) });
              }, 300);
            }}
            onChange={(event) => handleKeywordChange(event.target.value)}
            className="h-10 w-full min-w-0 bg-background"
          />
        </div>

        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-brief-status`} className="block text-muted-foreground">
            {messages.filterBriefStatus}
          </label>
          <select
            id={`${baseId}-brief-status`}
            name="briefStatus"
            value={filter.briefStatus}
            onChange={(event) =>
              navigateWithFilter({
                ...filter,
                briefStatus: event.target.value as BriefStatusFilter,
              })
            }
            className={selectClass}
          >
            <option value="">{messages.filterBriefStatusAll}</option>
            <option value="draft">{messages.briefStatusDraft}</option>
            <option value="confirmed">{messages.briefStatusConfirmed}</option>
            <option value="invalidated">{messages.briefStatusInvalidated}</option>
          </select>
        </div>

        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-version-status`} className="block text-muted-foreground">
            {messages.filterVersionStatus}
          </label>
          <select
            id={`${baseId}-version-status`}
            name="versionStatus"
            value={filter.versionStatus}
            onChange={(event) =>
              navigateWithFilter({
                ...filter,
                versionStatus: event.target.value as VersionStatusFilter,
              })
            }
            className={selectClass}
          >
            <option value="all">{messages.filterAll}</option>
            <option value="pending_review">{messages.filterPending}</option>
            <option value="deliverable">{messages.filterDeliverable}</option>
            <option value="published">{messages.filterVersionPublished}</option>
          </select>
        </div>

        <div className="min-w-0 space-y-1 text-sm">
          <label htmlFor={`${baseId}-channel`} className="block text-muted-foreground">
            {messages.filterChannel}
          </label>
          <select
            id={`${baseId}-channel`}
            name="channel"
            value={filter.channel}
            onChange={(event) =>
              navigateWithFilter({ ...filter, channel: event.target.value })
            }
            className={selectClass}
          >
            <option value="">{messages.filterChannelAll}</option>
            {channels.map((channel) => (
              <option key={channel} value={channel}>
                {channel}
              </option>
            ))}
            {!hasSelectedChannel ? (
              <option value={filter.channel}>{filter.channel}</option>
            ) : null}
          </select>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button type="submit" variant="outline" className={actionClass}>
            {messages.filterApply}
          </Button>
          {hasFilter ? (
            <Button asChild variant="ghost" className={actionClass}>
              <Link
                href={contentListHref(brandId, {})}
                prefetch={false}
                onClick={() => setQInput("")}
              >
                {messages.filterReset}
              </Link>
            </Button>
          ) : null}
        </div>
        <p aria-live="polite" className="min-w-0 text-sm text-muted-foreground tabular-nums">
          {summaryText}
        </p>
      </div>
    </form>
  );
}
