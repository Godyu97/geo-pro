import { z } from "zod";
import { formatDateTime, statisticsTimeZone } from "../../lib/i18n/format.ts";
import type { Locale } from "../../lib/i18n/locale.ts";
import { isTimeZone } from "../sampling-plans/due-window.ts";

const localDateTimePattern = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const isoWithOffsetSchema = z.iso.datetime({ offset: true });

type WallClockParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function parseLocalWallClock(value: string): WallClockParts | null {
  const match = localDateTimePattern.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    check.getUTCFullYear() !== year
    || check.getUTCMonth() !== month - 1
    || check.getUTCDate() !== day
    || check.getUTCHours() !== hour
    || check.getUTCMinutes() !== minute
    || check.getUTCSeconds() !== second
  ) {
    return null;
  }
  return { year, month, day, hour, minute, second };
}

function wallClockMs(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const hour = value("hour");
  const base = Date.UTC(
    value("year"),
    value("month") - 1,
    value("day"),
    hour === 24 ? 0 : hour,
    value("minute"),
    value("second"),
  );
  return hour === 24 ? base + 86_400_000 : base;
}

export function isValidPublicationTimestampInput(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isoWithOffsetSchema.safeParse(trimmed).success) {
    return Number.isFinite(Date.parse(trimmed));
  }
  return parseLocalWallClock(trimmed) !== null;
}

export const publicationTimestampInputSchema = z
  .string()
  .trim()
  .refine(isValidPublicationTimestampInput, "INVALID_PUBLICATION_TIMESTAMP");

/**
 * Convert an explicit ISO-8601 instant (with offset/Z) or a brand-local wall-clock
 * date-time string (`YYYY-MM-DDTHH:mm[:ss]` / `YYYY-MM-DD HH:mm[:ss]`) into canonical
 * UTC ISO-8601. Returns null for invalid dates or non-existent DST gap times.
 */
export function normalizePublicationTimestamp(raw: string, timeZone: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (isoWithOffsetSchema.safeParse(trimmed).success) {
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  const parts = parseLocalWallClock(trimmed);
  if (!parts || !isTimeZone(timeZone)) return null;
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  let utc = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const delta = target - wallClockMs(utc, timeZone);
    utc += delta;
    if (delta === 0) break;
  }
  if (wallClockMs(utc, timeZone) !== target) return null;
  return new Date(utc).toISOString();
}

export function formatPublicationDateTime(locale: Locale, iso: string, timeZone: string): string {
  const zone = isTimeZone(timeZone) ? timeZone : statisticsTimeZone;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${formatDateTime(locale, date, zone)} (${zone})`;
}
