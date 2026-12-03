import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection } from "../../lib/db/connection.ts";
import { snapshotMetrics } from "./snapshot-comparisons.ts";
import { orderedWindowBounds, type SavedWindows } from "./window-observations.ts";

const sides = ["before", "after"] as const;
const observationId = z.string().min(1).max(200);
const windowIds = z.array(observationId).min(1).max(500);
export const snapshotMembershipSchema = z.object({ before: windowIds, after: windowIds });
const windowDates = z.object({ start: z.string(), endExclusive: z.string() });
const snapshotWindowsSchema = z.object({ before: windowDates, after: windowDates });
const snapshotSchema = z.object({
  windows: snapshotWindowsSchema,
  window_observation_ids: snapshotMembershipSchema.optional(),
});
const excludedSamples = z.array(z.object({ observation_id: observationId }));
const metricSchema = z.object({
  queries: z.array(z.object({
    before: z.object({ observation_ids: windowIds }),
    after: z.object({ observation_ids: windowIds }),
  })),
  excluded_samples: z.object({ before: excludedSamples, after: excludedSamples }),
  unavailable_observation_count: z.object({ before: z.literal(0), after: z.literal(0) }),
});
const historicalSnapshotSchema = z.object({
  schema_version: z.literal("report-v4"),
  evidence: z.record(observationId, z.object({})),
  comparisons: z.object({
    mention_rate: metricSchema,
    recommendation_rate: metricSchema,
    official_site_citation_rate: metricSchema,
  }),
});

export type SnapshotMembership = z.infer<typeof snapshotMembershipSchema>;

async function historicalMembership(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  document: unknown,
  bounds: Extract<ReturnType<typeof orderedWindowBounds>, { before: unknown }>,
): Promise<SnapshotMembership | null> {
  const parsed = historicalSnapshotSchema.safeParse(document);
  if (!parsed.success) return null;
  const catalog = new Set(Object.keys(parsed.data.evidence));
  if (catalog.size > 1000) return null;

  const assigned = { before: new Set<string>(), after: new Set<string>() };
  for (const metric of snapshotMetrics) {
    const block = parsed.data.comparisons[metric];
    for (const side of sides) {
      for (const query of block.queries) {
        for (const id of query[side].observation_ids) assigned[side].add(id);
      }
      for (const item of block.excluded_samples[side]) assigned[side].add(item.observation_id);
    }
  }
  if (sides.some((side) => [...assigned[side]].some((id) => !catalog.has(id)))) return null;

  // Question-level exclusions can omit member IDs from both lists. Only look up IDs in the frozen catalog.
  const unassigned = [...catalog].filter((id) => !assigned.before.has(id) && !assigned.after.has(id));
  if (unassigned.length > 0) {
    const rows = await queryWithParameters(db,
      `SELECT id, captured_at AS "capturedAt" FROM answer_observation WHERE owner_id = ? AND brand_id = ?
       AND id IN (${unassigned.map(() => "?").join(", ")})`, [ownerId, brandId, ...unassigned]);
    if (rows.length !== unassigned.length) return null;
    for (const row of z.array(z.object({ id: observationId, capturedAt: z.string() })).parse(rows)) {
      const captured = Date.parse(row.capturedAt);
      const side = sides.find((side) => captured >= bounds[side].start && captured < bounds[side].endExclusive);
      if (!side) return null;
      assigned[side].add(row.id);
    }
  }
  const ids = snapshotMembershipSchema.safeParse({ before: [...assigned.before], after: [...assigned.after] });
  return ids.success ? ids.data : null;
}

export async function readFrozenSnapshotWindows(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  json: string,
  timezone: string,
): Promise<{ windows: SavedWindows; ids: SnapshotMembership } | null> {
  let document: unknown;
  try {
    document = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = snapshotSchema.safeParse(document);
  if (!parsed.success) return null;
  const { windows, window_observation_ids: manifest } = parsed.data;
  const bounds = orderedWindowBounds(windows, timezone);
  if (bounds.error) return null;
  const ids = manifest ?? await historicalMembership(db, ownerId, brandId, document, bounds);
  return ids ? { windows, ids } : null;
}
