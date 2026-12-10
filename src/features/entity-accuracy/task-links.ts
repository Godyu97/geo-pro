import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { isOpenTaskStatus } from "../optimization/filters.ts";
import { taskStatusSchema } from "../optimization/contracts.ts";
import { entityTaskResultSchema } from "./contracts.ts";

const receiptRow = z.object({ fingerprint: z.string(), result: z.string() });
const taskLinkRow = z.object({ key: z.string(), taskId: brandIdSchema, status: taskStatusSchema });

export type EntityTaskLink = { taskId: string; open: boolean };

export class EntityTaskLinks {
  private readonly db: QueryConnection;
  private readonly ownerId: string;
  private readonly brandId: string;

  constructor(db: QueryConnection, ownerId: string, brandId: string) {
    this.db = db;
    this.ownerId = ownerId;
    this.brandId = brandId;
  }

  async links(keys: readonly string[]) {
    if (!keys.length) return {};
    const taskId = this.db.kind === "postgresql"
      ? "CAST(o.result AS jsonb) ->> 'taskId'"
      : "json_extract(o.result, '$.taskId')";
    const results: Record<string, EntityTaskLink> = {};
    // Chunk legacy review histories to fit both drivers' parameter limits.
    for (let offset = 0; offset < keys.length; offset += 200) {
      const chunk = keys.slice(offset, offset + 200);
      const rows = await queryWithParameters(this.db,
        `SELECT o.operation_id AS "key", t.id AS "taskId", t.status
         FROM brand_operation o
         JOIN optimization_task t ON t.owner_id = o.owner_id AND t.brand_id = o.scope AND t.id = (${taskId})
         WHERE o.owner_id = ? AND o.scope = ? AND o.fingerprint <> ''
           AND o.operation_id IN (${chunk.map(() => "?").join(", ")})`,
        [this.ownerId, this.brandId, ...chunk],
      );
      for (const row of z.array(taskLinkRow).parse(rows)) {
        results[row.key] = { taskId: row.taskId, open: isOpenTaskStatus(row.status) };
      }
    }
    return results;
  }

  async replay(operationId: string) {
    const [row] = await queryWithParameters(this.db,
      `SELECT fingerprint, result FROM brand_operation
       WHERE owner_id = ? AND scope = ? AND operation_id = ?`,
      [this.ownerId, this.brandId, this.operationKey(operationId)],
    );
    if (!row) return null;
    const { fingerprint, result } = receiptRow.parse(row);
    return { fingerprint, result: entityTaskResultSchema.parse(JSON.parse(result)) };
  }

  async saveReplay(operationId: string, fingerprint: string, taskId: string, now: string) {
    await queryWithParameters(this.db,
      `INSERT INTO brand_operation (owner_id, operation_id, scope, fingerprint, result, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [this.ownerId, this.operationKey(operationId), this.brandId, fingerprint, JSON.stringify({ taskId }), now],
    );
  }

  async saveLink(key: string, taskId: string, now: string) {
    await queryWithParameters(this.db,
      `INSERT INTO brand_operation (owner_id, operation_id, scope, fingerprint, result, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (owner_id, operation_id) DO UPDATE SET
         result = excluded.result, created_at = excluded.created_at
       WHERE brand_operation.scope = excluded.scope AND brand_operation.fingerprint <> ''`,
      [this.ownerId, key, this.brandId, key, JSON.stringify({ taskId }), now],
    );
  }

  private operationKey(operationId: string) {
    return `entity-task:${this.brandId}:${operationId}`;
  }
}
