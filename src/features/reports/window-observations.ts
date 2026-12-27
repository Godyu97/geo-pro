import { z } from "zod";
import type { PublicationStatus } from "../content/contracts.ts";
import { fullDayComparisonWindows } from "../formal-retest/rules.ts";
import { isTimeZone, localWindowId, windowBounds } from "../sampling-plans/due-window.ts";

const day = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });

const savedWindows = z.object({
  before: z.object({ start: day, endExclusive: day }),
  after: z.object({ start: day, endExclusive: day }),
});

const savedRecord = z.object({
  source: z.literal("saved-observations"),
  windows: savedWindows,
  grade: z.enum(["exploratory", "incomparable"]).optional(),
});

export type SavedWindows = z.infer<typeof savedWindows>;
export type SavedComparisonMeta = { windows: SavedWindows; grade: "exploratory" | "incomparable" | null };

export function suggestPublicationWindows(
  publication: { status: PublicationStatus; effectiveAt: string | null },
  timezone: string,
): SavedWindows | null {
  if (publication.status !== "verified_manual" && publication.status !== "verified_public") return null;
  const effective = timestamp.safeParse(publication.effectiveAt);
  if (!effective.success) return null;
  const effectiveDay = localWindowId(effective.data, timezone);
  return effectiveDay ? fullDayComparisonWindows(effectiveDay, "d7") : null;
}

export const windowSampleLimit = 500;
type WindowBounds = { start: number; endExclusive: number };
type WindowBoundsError = "INVALID_INPUT" | "WINDOWS_NOT_ORDERED";
type BeforeRangeError = "BEFORE_WINDOW_AFTER_EFFECTIVE";
type AfterRangeError = "AFTER_WINDOW_BEFORE_EFFECTIVE";
export type WindowRangeError = "INVALID_WINDOW_RANGE" | BeforeRangeError | AfterRangeError;

export function windowInstant(value: string, timezone: string) {
  if (day.safeParse(value).success) return Date.parse(windowBounds(value, timezone)?.start ?? "");
  return timestamp.safeParse(value).success ? Date.parse(value) : NaN;
}

function dateRange(window: SavedWindows["before"], timezone: string) {
  const start = windowInstant(window.start, timezone);
  const endExclusive = windowInstant(window.endExclusive, timezone);
  return start < endExclusive ? { start, endExclusive } : null;
}

export function inspectWindowBounds(windows: SavedWindows, timezone: string, effectiveAt?: string | null):
  | { error: WindowBoundsError }
  | { before: WindowBounds | { error: WindowRangeError }; after: WindowBounds | { error: WindowRangeError } } {
  if (!isTimeZone(timezone)) return { error: "INVALID_INPUT" as const };
  const before = dateRange(windows.before, timezone);
  const after = dateRange(windows.after, timezone);
  if (before && after && before.endExclusive > after.start) {
    return { error: "WINDOWS_NOT_ORDERED" as const };
  }
  const effective = effectiveAt ? Date.parse(effectiveAt) : NaN;
  return {
    before: !before ? { error: "INVALID_WINDOW_RANGE" as const }
      : before.endExclusive > effective ? { error: "BEFORE_WINDOW_AFTER_EFFECTIVE" as const } : before,
    after: !after ? { error: "INVALID_WINDOW_RANGE" as const }
      : after.start < effective ? { error: "AFTER_WINDOW_BEFORE_EFFECTIVE" as const } : after,
  };
}

export function orderedWindowBounds(windows: SavedWindows, timezone: string, effectiveAt?: string | null):
  | { error: WindowBoundsError | BeforeRangeError | AfterRangeError }
  | { error?: undefined; before: WindowBounds; after: WindowBounds } {
  const bounds = inspectWindowBounds(windows, timezone, effectiveAt);
  if ("error" in bounds) return bounds;
  const { before, after } = bounds;
  if ("error" in before) {
    const error = "error" in after && after.error === "INVALID_WINDOW_RANGE" ? after.error : before.error;
    return { error: error === "INVALID_WINDOW_RANGE" ? "INVALID_INPUT" : error };
  }
  if ("error" in after) return { error: after.error === "INVALID_WINDOW_RANGE" ? "INVALID_INPUT" : after.error };
  return { before, after };
}

/** Brand-scoped observation ids. The caller supplies the window instants; ids are not taken from a form. */
export function windowObservationsQuery(
  ownerId: string,
  brandId: string,
  track: string,
  start: string,
  endExclusive: string,
) {
  return {
    sql: `SELECT o.id AS "id" FROM answer_observation o
      WHERE o.owner_id = ? AND o.brand_id = ? AND o.source_mode = ?
        AND o.captured_at >= ? AND o.captured_at < ?
      LIMIT ${windowSampleLimit + 1}`,
    values: [ownerId, brandId, track, start, endExclusive],
  };
}

export function readSavedComparison(comparisonJson: string | null): SavedComparisonMeta | null {
  if (!comparisonJson) return null;
  try {
    const parsed = savedRecord.safeParse(JSON.parse(comparisonJson));
    return parsed.success ? { windows: parsed.data.windows, grade: parsed.data.grade ?? null } : null;
  } catch {
    return null;
  }
}

export function readSavedWindows(comparisonJson: string | null): SavedWindows | null {
  return readSavedComparison(comparisonJson)?.windows ?? null;
}

const progressRecord = z.object({
  elapsedFullDays: z.number().int().nonnegative(),
  remainingFullDays: z.number().int().nonnegative(),
  autoCharge: z.literal(false),
  completedSnapshotId: z.string().uuid().optional(),
  completedAt: z.string().optional(),
});
export type TodoProgress = z.infer<typeof progressRecord>;

export function readTodoProgress(progressJson: string) {
  try {
    const parsed = progressRecord.safeParse(JSON.parse(progressJson));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
