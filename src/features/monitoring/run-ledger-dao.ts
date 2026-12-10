import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import type { BrandReadScope } from "../team-access/brand-scope.ts";
import { monitoringTrackSchema, runStatuses } from "./contracts.ts";
import { runLedgerPageSize, type RunLedgerFilters } from "./run-ledger.ts";

const runRow = z.object({
  id: brandIdSchema,
  status: z.enum(runStatuses),
  track: monitoringTrackSchema,
  promptSetId: brandIdSchema,
  promptSetVersion: z.int().positive(),
  createdAt: z.iso.datetime({ precision: 3 }),
});
const channelRow = z.object({
  channelId: brandIdSchema,
  channelVersion: z.int().positive(),
  displayName: z.string().nullable(),
});
const count = z.coerce.number().int().nonnegative();
const slotSummaryRow = channelRow.extend({
  runId: brandIdSchema,
  succeeded: count,
  failed: count,
  pending: count,
  waiting: count,
  cancelled: count,
});
const costRow = z.object({
  runId: brandIdSchema,
  known: z.literal(0).or(z.literal(1)),
  pending: z.literal(0).or(z.literal(1)),
  unknown: z.literal(0).or(z.literal(1)),
});

export class RunLedgerDao {
  private readonly connection: QueryConnection;

  constructor(connection: QueryConnection) {
    this.connection = connection;
  }

  async list(scope: BrandReadScope, filters: RunLedgerFilters) {
    const conditions = ["r.brand_id = ?", "r.owner_id = ?"];
    const values: QueryValue[] = [scope.brandId, scope.ownerId];
    if (filters.status) {
      conditions.push("r.status = ?");
      values.push(filters.status);
    }
    if (filters.track) {
      conditions.push("r.track = ?");
      values.push(filters.track);
    }
    if (filters.channelId) {
      conditions.push(`EXISTS (SELECT 1 FROM monitoring_slot s
        WHERE s.brand_id = r.brand_id AND s.run_id = r.id AND s.channel_id = ?)`);
      values.push(filters.channelId);
    }
    if (filters.attention) {
      conditions.push(`EXISTS (SELECT 1 FROM monitoring_slot s
        WHERE s.brand_id = r.brand_id AND s.run_id = r.id AND s.status IN ('failed', 'reconciliation_required'))`);
    }
    const offset = ((filters.page ?? 1) - 1) * runLedgerPageSize;
    const rows = z.array(runRow).parse(await queryWithParameters(this.connection,
      `SELECT r.id, r.status, r.track, r.prompt_set_id AS "promptSetId",
        r.prompt_set_version AS "promptSetVersion", r.created_at AS "createdAt"
       FROM monitoring_run r WHERE ${conditions.join(" AND ")}
       ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`,
      [...values, runLedgerPageSize + 1, offset]));
    const page = rows.slice(0, runLedgerPageSize);
    if (!page.length) return { items: [], hasNext: false };

    const inPage = page.map(() => "?").join(", ");
    const pageValues = [scope.brandId, ...page.map(({ id }) => id)];
    const [slotSummaries, costSummaries] = await Promise.all([
      queryWithParameters(this.connection,
        `SELECT s.run_id AS "runId", s.channel_id AS "channelId", s.channel_version AS "channelVersion",
          v.display_name AS "displayName",
          SUM(CASE WHEN s.status = 'succeeded' THEN 1 ELSE 0 END) AS succeeded,
          SUM(CASE WHEN s.status = 'failed' THEN 1 ELSE 0 END) AS failed,
          SUM(CASE WHEN s.status = 'reconciliation_required' THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN s.status IN ('queued', 'paused', 'running') THEN 1 ELSE 0 END) AS waiting,
          SUM(CASE WHEN s.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
         FROM monitoring_slot s
         LEFT JOIN capability_version v ON v.channel_id = s.channel_id AND v.version = s.channel_version
         WHERE s.brand_id = ? AND s.run_id IN (${inPage})
         GROUP BY s.run_id, s.channel_id, s.channel_version, v.display_name
         ORDER BY s.run_id, s.channel_id, s.channel_version`, pageValues),
      queryWithParameters(this.connection,
        `SELECT run_id AS "runId",
          MAX(CASE WHEN cost_state = 'known' AND actual_minor IS NOT NULL THEN 1 ELSE 0 END) AS known,
          MAX(CASE WHEN cost_state = 'pending' THEN 1 ELSE 0 END) AS pending,
          MAX(CASE WHEN cost_state = 'unknown' OR (cost_state = 'known' AND actual_minor IS NULL) THEN 1 ELSE 0 END) AS unknown
         FROM monitoring_attempt
         WHERE brand_id = ? AND run_id IN (${inPage}) AND kind = 'sampling'
         GROUP BY run_id`, pageValues),
    ]);
    const slotGroups = new Map<string, z.infer<typeof slotSummaryRow>[]>();
    for (const row of z.array(slotSummaryRow).parse(slotSummaries)) {
      const group = slotGroups.get(row.runId) ?? [];
      group.push(row);
      slotGroups.set(row.runId, group);
    }
    const costs = new Map(z.array(costRow).parse(costSummaries).map((row) => [row.runId, row]));
    const items = page.map((run) => {
      const channels = slotGroups.get(run.id) ?? [];
      const slots = { succeeded: 0, failed: 0, pending: 0, waiting: 0, cancelled: 0 };
      for (const group of channels) {
        slots.succeeded += group.succeeded;
        slots.failed += group.failed;
        slots.pending += group.pending;
        slots.waiting += group.waiting;
        slots.cancelled += group.cancelled;
      }
      return { ...run, channels, slots, cost: costs.get(run.id) };
    });
    return { items, hasNext: rows.length > runLedgerPageSize };
  }

  async channels(scope: BrandReadScope) {
    return z.array(channelRow).parse(await queryWithParameters(this.connection,
      `SELECT c.channel_id AS "channelId", c.version AS "channelVersion", v.display_name AS "displayName"
       FROM (
         SELECT s.channel_id, MAX(s.channel_version) AS version
         FROM monitoring_slot s
         JOIN monitoring_run r ON r.id = s.run_id AND r.brand_id = s.brand_id
         WHERE s.brand_id = ? AND r.owner_id = ?
         GROUP BY s.channel_id
       ) c
       LEFT JOIN capability_version v ON v.channel_id = c.channel_id AND v.version = c.version
       ORDER BY c.channel_id`, [scope.brandId, scope.ownerId]));
  }
}
