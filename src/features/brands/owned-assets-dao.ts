import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { matchingAssetSchema, ownedAssetRecordSchema, type OwnedAssetRecord } from "./owned-assets-contracts.ts";

const columns = `id, brand_id AS "brandId", owner_id AS "ownerId", record_type AS "recordType",
  raw_url AS "rawUrl", normalized_target AS "normalizedTarget", platform_name AS "platformName",
  proof_note AS "proofNote", status, created_by AS "createdBy", created_at AS "createdAt",
  revoked_by AS "revokedBy", revoked_at AS "revokedAt", revoke_reason AS "revokeReason"`;

const operationPrefix = "owned-asset:";

export class BrandOwnedAssetDao {
  private readonly connection: QueryConnection;

  constructor(connection: QueryConnection) {
    this.connection = connection;
  }

  private query(sql: string, values: QueryValue[]) {
    return queryWithParameters(this.connection, sql, values);
  }

  async listByBrand(brandId: string): Promise<OwnedAssetRecord[]> {
    const rows = await this.query(
      `SELECT ${columns} FROM brand_owned_asset
       WHERE brand_id = ?
       ORDER BY status ASC, created_at DESC, id ASC`,
      [brandId],
    );
    return z.array(ownedAssetRecordSchema).parse(rows);
  }

  async listActiveByBrand(brandId: string) {
    const rows = await this.query(
      `SELECT id, record_type AS "recordType", normalized_target AS "normalizedTarget", platform_name AS "platformName",
              proof_note AS "proofNote", status, created_at AS "createdAt" FROM brand_owned_asset
       WHERE brand_id = ? AND status = 'active'`,
      [brandId],
    );
    return z.array(matchingAssetSchema).parse(rows);
  }

  async findById(brandId: string, assetId: string, lock = false): Promise<OwnedAssetRecord | null> {
    const [row] = await this.query(
      `SELECT ${columns} FROM brand_owned_asset WHERE id = ? AND brand_id = ?${lock && this.connection.kind === "postgresql" ? " FOR UPDATE" : ""}`,
      [assetId, brandId],
    );
    return row ? ownedAssetRecordSchema.parse(row) : null;
  }

  async insert(record: OwnedAssetRecord) {
    const rows = await this.query(
      `INSERT INTO brand_owned_asset (
        id, brand_id, owner_id, record_type, raw_url, normalized_target, platform_name,
        proof_note, status, created_by, created_at, revoked_by, revoked_at, revoke_reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (brand_id, record_type, normalized_target) WHERE status = 'active' DO NOTHING RETURNING id`,
      [
        record.id,
        record.brandId,
        record.ownerId,
        record.recordType,
        record.rawUrl,
        record.normalizedTarget,
        record.platformName,
        record.proofNote,
        record.status,
        record.createdBy,
        record.createdAt,
        record.revokedBy,
        record.revokedAt,
        record.revokeReason,
      ],
    );
    return rows.length === 1;
  }

  async revoke(input: {
    brandId: string;
    assetId: string;
    revokedBy: string;
    revokedAt: string;
    revokeReason: string | null;
  }): Promise<OwnedAssetRecord | null> {
    const [row] = await this.query(
      `UPDATE brand_owned_asset
       SET status = 'revoked', revoked_by = ?, revoked_at = ?, revoke_reason = ?
       WHERE id = ? AND brand_id = ? AND status = 'active'
       RETURNING ${columns}`,
      [input.revokedBy, input.revokedAt, input.revokeReason, input.assetId, input.brandId],
    );
    return row ? ownedAssetRecordSchema.parse(row) : null;
  }

  async operationRecord(actorId: string, operationId: string) {
    const [row] = await this.query(
      `SELECT fingerprint, result FROM brand_operation WHERE owner_id = ? AND operation_id = ?`,
      [actorId, operationPrefix + operationId],
    );
    if (!row) return null;
    const { fingerprint, result } = z.object({ fingerprint: z.string(), result: z.string() }).parse(row);
    return { fingerprint, ...z.object({ assetId: z.uuidv4() }).parse(JSON.parse(result)) };
  }

  async recordOperation(actorId: string, operationId: string, fingerprint: string, assetId: string, time: string, brandId: string) {
    await this.query(
      `INSERT INTO brand_operation (owner_id, operation_id, fingerprint, result, created_at, scope)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [actorId, operationPrefix + operationId, fingerprint, JSON.stringify({ assetId }), time, brandId],
    );
  }
}
