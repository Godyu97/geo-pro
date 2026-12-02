import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection } from "../../lib/db/connection.ts";
import type { AssistantWriteScope } from "./brand-access.ts";
import { planSourceSchema, weeklyPlanItemLimit } from "./contracts.ts";

export function assistantBacklogQueries({ ownerId, brandId }: AssistantWriteScope, today: string) {
  return [
    {
      sql: `SELECT 'optimization' AS kind, id, title, status FROM optimization_task
        WHERE owner_id = ? AND brand_id = ? AND status NOT IN ('closed', 'dismissed')
        ORDER BY CASE priority_bucket WHEN 'urgent' THEN 0 ELSE 1 END, created_at ASC, id ASC
        LIMIT ?`,
      values: [ownerId, brandId, weeklyPlanItemLimit],
    },
    {
      sql: `SELECT 'qualityAlert' AS kind, id, window_id AS "windowId", reason FROM quality_alert
        WHERE owner_id = ? AND brand_id = ? AND kind = 'data_quality' AND status = 'open'
        ORDER BY updated_at DESC, id ASC LIMIT ?`,
      values: [ownerId, brandId, weeklyPlanItemLimit],
    },
    {
      sql: `SELECT 'maintenance' AS kind, t.id, t.fact_version_id AS "factVersionId",
               t.reason, MIN(p.planned_on) AS "dueOn"
        FROM content_maintenance_task t
        JOIN content_maintenance_page p
          ON p.task_id = t.id AND p.owner_id = t.owner_id AND p.brand_id = t.brand_id
        WHERE t.owner_id = ? AND t.brand_id = ? AND t.status = 'open'
          AND p.status IN ('planned', 'blocked') AND p.planned_on <= ?
        GROUP BY t.id, t.fact_version_id, t.reason
        ORDER BY MIN(p.planned_on) ASC, t.id ASC LIMIT ?`,
      values: [ownerId, brandId, today, weeklyPlanItemLimit],
    },
  ];
}

export async function readAssistantBacklog(db: QueryConnection, scope: AssistantWriteScope, today: string) {
  const rows = z.array(planSourceSchema);
  const groups = await Promise.all(assistantBacklogQueries(scope, today).map(async ({ sql, values }) => (
    rows.parse(await queryWithParameters(db, sql, values))
  )));
  // Take one per category before adding further items, so absent categories really are empty.
  return Array.from({ length: weeklyPlanItemLimit }, (_, index) => (
    groups.flatMap((group) => group.slice(index, index + 1))
  )).flat().slice(0, weeklyPlanItemLimit);
}
