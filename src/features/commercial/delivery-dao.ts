import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import {
  deliveryListLimit,
  type DeliveryExportJobOption,
  type DeliveryExportJobSummary,
  type DeliverySnapshotOption,
  type DeliverySnapshotSummary,
  type DeliveryView,
} from "./delivery-contracts.ts";
import { deliveryStatuses, type DeliveryState } from "./delivery.ts";

function boundedText(max: number) {
  return z.string().refine((value) => {
    const length = [...value].length;
    return length >= 1 && length <= max && value.isWellFormed() && !value.includes("\0");
  });
}

const stamp = z.string().min(20).max(40);
const snapshotStatuses = ["created", "superseded"] as const;
const snapshotGrades = ["exploratory", "incomparable"] as const;
const snapshotIntents = ["business_loop", "diagnostic"] as const;
const snapshotTracks = ["model_api", "consumer_ui"] as const;
const exportJobStatuses = ["queued", "ready", "failed"] as const;

function formalExportResultCondition(kind: QueryConnection["kind"]) {
  const ids = "ej.result_package_ids_json";
  const results = kind === "postgresql"
    ? `json_array_elements_text((CASE WHEN ${ids} IS JSON ARRAY THEN ${ids} ELSE '[]' END)::json) AS result(value)`
    : `json_each(CASE WHEN json_valid(${ids}) THEN
         CASE WHEN json_type(${ids}) = 'array' THEN ${ids} ELSE '[]' END
       ELSE '[]' END) AS result`;
  // A delivery links the entire export. Every recorded result must resolve to a formal package.
  return `ej.status = 'ready' AND EXISTS (
    SELECT COUNT(*)
    FROM ${results}
    LEFT JOIN content_delivery_package p
      ON p.id = result.value AND p.brand_id = ej.brand_id AND p.owner_id = ej.owner_id
      AND p.kind = 'formal' AND p.non_publishable = 0
    HAVING COUNT(*) > 0 AND COUNT(DISTINCT p.id) = COUNT(*)
  )`;
}

const ownerDeliveryRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  title: boundedText(120),
  snapshotId: brandIdSchema.nullable(),
  exportJobId: brandIdSchema.nullable(),
  status: z.enum(deliveryStatuses),
  disputeReason: boundedText(500).nullable(),
  createdAt: stamp,
}).strict();

const enrichedDeliveryRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1).max(128),
  title: boundedText(120),
  snapshotId: brandIdSchema.nullable(),
  exportJobId: brandIdSchema.nullable(),
  status: z.enum(deliveryStatuses),
  disputeReason: boundedText(500).nullable(),
  createdAt: stamp,
  snapshotStatus: z.enum(snapshotStatuses).nullable(),
  snapshotGrade: z.enum(snapshotGrades).nullable(),
  snapshotIntent: z.enum(snapshotIntents).nullable(),
  snapshotTrack: z.enum(snapshotTracks).nullable(),
  snapshotCreatedAt: stamp.nullable(),
  exportOperationId: z.string().min(1).max(128).nullable(),
  exportStatus: z.enum(exportJobStatuses).nullable(),
  exportPreflightJson: z.string().nullable(),
  exportChosenSubsetJson: z.string().nullable(),
  exportResultPackageIdsJson: z.string().nullable(),
  exportUpdatedAt: stamp.nullable(),
}).strict();

const brandOptionRow = z.object({
  brandId: brandIdSchema,
  name: z.string().min(1).nullable(),
});

const snapshotOptionRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  status: z.enum(snapshotStatuses),
  grade: z.enum(snapshotGrades),
  intent: z.enum(snapshotIntents),
  track: z.enum(snapshotTracks),
  createdAt: stamp,
});

const exportJobOptionRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  operationId: z.string().min(1).max(128),
  status: z.enum(exportJobStatuses),
  preflightJson: z.string().min(2),
  chosenSubsetJson: z.string().min(2),
  resultPackageIdsJson: z.string().min(2),
  updatedAt: stamp,
});

const preflightMetaSchema = z.object({
  items: z.array(z.object({
    versionId: z.string().optional(),
    title: z.string().min(1),
  })),
});

const ownerDeliveryColumns = `id, brand_id AS "brandId", title, snapshot_id AS "snapshotId",
  export_job_id AS "exportJobId", status, dispute_reason AS "disputeReason", created_at AS "createdAt"`;

const enrichedDeliveryColumns = `d.id, d.brand_id AS "brandId", d.owner_id AS "ownerId", d.title,
  d.snapshot_id AS "snapshotId", d.export_job_id AS "exportJobId",
  d.status, d.dispute_reason AS "disputeReason", d.created_at AS "createdAt",
  rs.status AS "snapshotStatus", rs.grade AS "snapshotGrade",
  rs.intent AS "snapshotIntent", rr.track AS "snapshotTrack",
  rs.created_at AS "snapshotCreatedAt",
  ej.operation_id AS "exportOperationId", ej.status AS "exportStatus",
  ej.preflight_json AS "exportPreflightJson",
  ej.chosen_subset_json AS "exportChosenSubsetJson",
  ej.result_package_ids_json AS "exportResultPackageIdsJson",
  ej.updated_at AS "exportUpdatedAt"`;

export type StoredDeliveryRecord = {
  ownerId: string;
  delivery: DeliveryView;
};

function parseExportMeta(
  preflightJson: string | null,
  chosenSubsetJson: string | null,
  resultPackageIdsJson: string | null,
): { packageCount: number; title: string | null } {
  let packageCount = 0;
  if (resultPackageIdsJson) {
    try {
      const parsedIds = z.array(z.string()).safeParse(JSON.parse(resultPackageIdsJson));
      if (parsedIds.success) packageCount = parsedIds.data.length;
    } catch {
      packageCount = 0;
    }
  }
  let chosenIds: Set<string> | null = null;
  if (chosenSubsetJson) {
    try {
      const parsedChosen = z.array(z.string()).safeParse(JSON.parse(chosenSubsetJson));
      if (parsedChosen.success && parsedChosen.data.length > 0) chosenIds = new Set(parsedChosen.data);
    } catch {
      chosenIds = null;
    }
  }
  let title: string | null = null;
  if (preflightJson) {
    try {
      const parsedPreflight = preflightMetaSchema.safeParse(JSON.parse(preflightJson));
      if (parsedPreflight.success) {
        const matched = chosenIds
          ? parsedPreflight.data.items.filter((item) => item.versionId && chosenIds.has(item.versionId))
          : parsedPreflight.data.items;
        const items = matched.length > 0 ? matched : parsedPreflight.data.items;
        if (items.length === 1) title = items[0].title;
        else if (items.length > 1) title = `${items[0].title} (+${items.length - 1})`;
      }
    } catch {
      title = null;
    }
  }
  return { packageCount, title };
}

function snapshotSummaryFrom(row: z.infer<typeof enrichedDeliveryRow>): DeliverySnapshotSummary | null {
  if (
    !row.snapshotId || !row.snapshotStatus || !row.snapshotGrade
    || !row.snapshotIntent || !row.snapshotTrack || !row.snapshotCreatedAt
  ) {
    return null;
  }
  return {
    id: row.snapshotId,
    status: row.snapshotStatus,
    grade: row.snapshotGrade,
    intent: row.snapshotIntent,
    track: row.snapshotTrack,
    createdAt: row.snapshotCreatedAt,
  };
}

function exportJobSummaryFrom(row: z.infer<typeof enrichedDeliveryRow>): DeliveryExportJobSummary | null {
  if (!row.exportJobId || !row.exportOperationId || !row.exportStatus || !row.exportUpdatedAt) {
    return null;
  }
  const meta = parseExportMeta(row.exportPreflightJson, row.exportChosenSubsetJson, row.exportResultPackageIdsJson);
  return {
    id: row.exportJobId,
    operationId: row.exportOperationId,
    status: row.exportStatus,
    packageCount: meta.packageCount,
    title: meta.title,
    updatedAt: row.exportUpdatedAt,
  };
}

function deliveryFromOwnerRow(row: z.infer<typeof ownerDeliveryRow>): DeliveryView {
  return {
    id: row.id,
    brandId: row.brandId,
    title: row.title,
    snapshotId: row.snapshotId,
    exportJobId: row.exportJobId,
    snapshot: null,
    exportJob: null,
    status: row.status,
    disputeReason: row.disputeReason,
    createdAt: row.createdAt,
  };
}

function deliveryFromEnrichedRow(row: z.infer<typeof enrichedDeliveryRow>): StoredDeliveryRecord {
  return {
    ownerId: row.ownerId,
    delivery: {
      id: row.id,
      brandId: row.brandId,
      title: row.title,
      snapshotId: row.snapshotId,
      exportJobId: row.exportJobId,
      snapshot: snapshotSummaryFrom(row),
      exportJob: exportJobSummaryFrom(row),
      status: row.status,
      disputeReason: row.disputeReason,
      createdAt: row.createdAt,
    },
  };
}

export function brandDeliveriesQuery(ownerId: string) {
  return {
    sql: `SELECT ${ownerDeliveryColumns}
      FROM brand_delivery
      WHERE owner_id = ?
      ORDER BY created_at, id
      LIMIT ?`,
    values: [ownerId, deliveryListLimit] as QueryValue[],
  };
}

export function brandDeliveryQuery(deliveryId: string, ownerId: string) {
  return {
    sql: `SELECT ${ownerDeliveryColumns}
      FROM brand_delivery
      WHERE id = ? AND owner_id = ?`,
    values: [deliveryId, ownerId] as QueryValue[],
  };
}

export function brandDeliveriesForBrandsQuery(brandIds: readonly string[]) {
  return {
    sql: `SELECT ${enrichedDeliveryColumns}
      FROM brand_delivery d
      LEFT JOIN report_snapshot rs ON rs.id = d.snapshot_id
      LEFT JOIN report_retest rr ON rr.id = rs.retest_id
      LEFT JOIN content_export_job ej ON ej.id = d.export_job_id
      WHERE d.brand_id IN (${brandIds.map(() => "?").join(", ")})
      ORDER BY d.created_at DESC, d.id DESC
      LIMIT ?`,
    values: [...brandIds, deliveryListLimit] as QueryValue[],
  };
}

export function brandDeliveryByIdQuery(deliveryId: string) {
  return {
    sql: `SELECT ${enrichedDeliveryColumns}
      FROM brand_delivery d
      LEFT JOIN report_snapshot rs ON rs.id = d.snapshot_id
      LEFT JOIN report_retest rr ON rr.id = rs.retest_id
      LEFT JOIN content_export_job ej ON ej.id = d.export_job_id
      WHERE d.id = ?`,
    values: [deliveryId] as QueryValue[],
  };
}

export class DeliveryDao {
  private readonly db: QueryConnection;

  constructor(db: QueryConnection) {
    this.db = db;
  }

  private query(sql: string, values: QueryValue[] = []) {
    return queryWithParameters(this.db, sql, values);
  }

  async deliveriesForOwner(ownerId: string) {
    const query = brandDeliveriesQuery(ownerId);
    const rows = await this.query(query.sql, query.values);
    return rows.map((row) => deliveryFromOwnerRow(ownerDeliveryRow.parse(row)));
  }

  async deliveryForOwner(deliveryId: string, ownerId: string) {
    const query = brandDeliveryQuery(deliveryId, ownerId);
    const [row] = await this.query(query.sql, query.values);
    return row ? deliveryFromOwnerRow(ownerDeliveryRow.parse(row)) : null;
  }

  async deliveriesForBrands(brandIds: readonly string[]): Promise<DeliveryView[]> {
    if (!brandIds.length) return [];
    const query = brandDeliveriesForBrandsQuery(brandIds);
    const rows = await this.query(query.sql, query.values);
    return rows.map((row) => deliveryFromEnrichedRow(enrichedDeliveryRow.parse(row)).delivery);
  }

  async deliveryById(deliveryId: string): Promise<StoredDeliveryRecord | null> {
    const query = brandDeliveryByIdQuery(deliveryId);
    const [row] = await this.query(query.sql, query.values);
    return row ? deliveryFromEnrichedRow(enrichedDeliveryRow.parse(row)) : null;
  }

  async archivedOwnedBrandIds(ownerId: string) {
    const rows = await this.query(
      `SELECT b.id AS "brandId", v.name AS "name"
       FROM brand b
       LEFT JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
       WHERE b.owner_id = ? AND b.status = 'archived' AND b.frozen_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM brand_member_grant g WHERE g.brand_id = b.id)
       ORDER BY b.id
       LIMIT ?`,
      [ownerId, deliveryListLimit],
    );
    return rows.map((row) => {
      const parsed = brandOptionRow.parse(row);
      return { id: parsed.brandId, name: parsed.name ?? parsed.brandId };
    });
  }

  async snapshotsForBrands(brandIds: readonly string[]): Promise<DeliverySnapshotOption[]> {
    if (!brandIds.length) return [];
    const rows = await this.query(
      `SELECT rs.id, rs.brand_id AS "brandId", rs.status, rs.grade, rs.intent,
          rr.track, rs.created_at AS "createdAt"
       FROM report_snapshot rs
       JOIN report_retest rr ON rr.id = rs.retest_id
       WHERE rs.brand_id IN (${brandIds.map(() => "?").join(", ")})
       ORDER BY CASE WHEN rs.status = 'created' THEN 0 ELSE 1 END, rs.created_at DESC, rs.id DESC
       LIMIT ?`,
      [...brandIds, deliveryListLimit],
    );
    return rows.map((row) => snapshotOptionRow.parse(row));
  }

  async exportJobsForBrands(brandIds: readonly string[]): Promise<DeliveryExportJobOption[]> {
    if (!brandIds.length) return [];
    const rows = await this.query(
      `SELECT ej.id, ej.brand_id AS "brandId", ej.operation_id AS "operationId", ej.status,
          ej.preflight_json AS "preflightJson", ej.chosen_subset_json AS "chosenSubsetJson",
          ej.result_package_ids_json AS "resultPackageIdsJson", ej.updated_at AS "updatedAt"
       FROM content_export_job ej
       JOIN brand b ON b.id = ej.brand_id AND b.owner_id = ej.owner_id
       WHERE ej.brand_id IN (${brandIds.map(() => "?").join(", ")})
         AND ${formalExportResultCondition(this.db.kind)}
       ORDER BY ej.updated_at DESC, ej.id DESC
       LIMIT ?`,
      [...brandIds, deliveryListLimit],
    );
    return rows.map((row) => {
      const parsed = exportJobOptionRow.parse(row);
      const meta = parseExportMeta(parsed.preflightJson, parsed.chosenSubsetJson, parsed.resultPackageIdsJson);
      return {
        id: parsed.id,
        brandId: parsed.brandId,
        operationId: parsed.operationId,
        status: parsed.status,
        packageCount: meta.packageCount,
        title: meta.title,
        updatedAt: parsed.updatedAt,
      };
    });
  }

  async insertForBrand(row: {
    id: string;
    brandId: string;
    ownerId: string;
    title: string;
    snapshotId: string | null;
    exportJobId: string | null;
    state: DeliveryState;
    createdAt: string;
  }) {
    if (row.state.status !== "pending" || row.state.disputeReason !== null) return false;
    const joins: string[] = [];
    const params: QueryValue[] = [
      row.id,
      row.title,
      row.snapshotId,
      row.exportJobId,
      row.state.status,
      row.state.disputeReason,
      row.createdAt,
    ];
    if (row.snapshotId !== null) {
      joins.push("JOIN report_snapshot rs ON rs.id = ? AND rs.brand_id = b.id");
      params.push(row.snapshotId);
    }
    if (row.exportJobId !== null) {
      joins.push(`JOIN content_export_job ej ON ej.id = ? AND ej.brand_id = b.id AND ej.owner_id = b.owner_id
        AND ${formalExportResultCondition(this.db.kind)}`);
      params.push(row.exportJobId);
    }
    params.push(row.brandId, row.ownerId);
    const rows = await this.query(
      `INSERT INTO brand_delivery
        (id, brand_id, owner_id, title, snapshot_id, export_job_id, status, dispute_reason, created_at)
       SELECT ?, b.id, b.owner_id, ?, ?, ?, ?, ?, ?
       FROM brand b
       ${joins.join("\n       ")}
       WHERE b.id = ? AND b.owner_id = ? AND b.status = 'active' AND b.frozen_at IS NULL
       RETURNING id`,
      params,
    );
    return rows.length === 1;
  }

  async applyAllowedTransition(deliveryId: string, brandId: string, ownerId: string, state: DeliveryState) {
    if (state.status === "pending") return null;
    const rows = await this.query(
      `UPDATE brand_delivery
       SET status = ?, dispute_reason = ?
       WHERE id = ? AND brand_id = ? AND owner_id = ? AND status = 'pending' AND dispute_reason IS NULL
       RETURNING id`,
      [state.status, state.disputeReason, deliveryId, brandId, ownerId],
    );
    if (rows.length !== 1) return null;
    const updated = await this.deliveryById(deliveryId);
    return updated?.delivery ?? null;
  }
}
