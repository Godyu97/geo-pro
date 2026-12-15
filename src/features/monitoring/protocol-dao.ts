import "server-only";

import { searchPolicySchema } from "../../lib/ai/native-search.ts";
import { z } from "zod";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { networkModes } from "../capabilities/contracts.ts";
import type { BrandScope } from "../team-access/brand-scope.ts";
import { monitoringTracks, runStatuses } from "./contracts.ts";
import {
  samplingProtocolFamilyLimit,
  samplingProtocolListLimit,
  samplingProtocolPinListLimit,
  samplingProtocolRunListLimit,
  samplingRegionSchema,
  samplingTimezoneSchema,
  type SamplingProtocolRunOption,
} from "./protocol-contracts.ts";

const timestampSchema = z.iso.datetime({ precision: 3 });
const flag = z.union([z.literal(0), z.literal(1)]);

const protocolRow = z.object({
  id: brandIdSchema,
  protocolId: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1).max(128),
  version: z.number().int().positive(),
  newSessionRequired: flag,
  searchRequired: flag,
  searchPolicy: searchPolicySchema.nullable(),
  targetRegion: samplingRegionSchema,
  timezone: samplingTimezoneSchema,
  status: z.enum(["draft", "frozen"]),
  fingerprint: z.string().length(64),
  operationId: brandIdSchema,
  createdAt: timestampSchema,
});

const pinRow = z.object({
  runId: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1).max(128),
  protocolId: brandIdSchema,
  version: z.number().int().positive(),
  createdAt: timestampSchema,
});

const listedPinRow = pinRow.extend({ track: z.enum(monitoringTracks) });

const runRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  searchPolicy: searchPolicySchema.nullable(),
  requestedNetworkMode: z.enum(networkModes),
  customerPayableMinor: z.literal(0),
});

const runOptionRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  track: z.enum(monitoringTracks),
  status: z.enum(runStatuses),
  createdAt: timestampSchema,
});

export type SamplingProtocolRecord = z.infer<typeof protocolRow>;
export type SamplingProtocolPinRecord = z.infer<typeof pinRow>;
export type SamplingProtocolRunRecord = z.infer<typeof runRow>;

export type SamplingProtocolInsert = {
  id: string;
  protocolId: string;
  brandId: string;
  ownerId: string;
  version: number;
  newSessionRequired: 0 | 1;
  searchRequired: 0 | 1;
  searchPolicy: SamplingProtocolRecord["searchPolicy"];
  targetRegion: string;
  timezone: string;
  status: "draft" | "frozen";
  fingerprint: string;
  operationId: string;
  createdAt: string;
};

const protocolColumns = `id, protocol_id AS "protocolId", brand_id AS "brandId", owner_id AS "ownerId",
  version, new_session_required AS "newSessionRequired", search_required AS "searchRequired", search_policy AS "searchPolicy",
  target_region AS "targetRegion", timezone, status, fingerprint, operation_id AS "operationId",
  created_at AS "createdAt"`;

const pinColumns = `run_id AS "runId", brand_id AS "brandId", owner_id AS "ownerId",
  protocol_id AS "protocolId", version, created_at AS "createdAt"`;

type ProtocolScope = Pick<BrandScope, "ownerId" | "brandId">;

function scopeFilter(scopes: readonly ProtocolScope[], prefix: "" | "pin." = "") {
  const brandsByOwner = new Map<string, string[]>();
  for (const { ownerId, brandId } of scopes) {
    const brands = brandsByOwner.get(ownerId) ?? [];
    brands.push(brandId);
    brandsByOwner.set(ownerId, brands);
  }
  const values: QueryValue[] = [];
  const clauses = Array.from(brandsByOwner, ([ownerId, brands]) => {
    values.push(ownerId, ...brands);
    return `(${prefix}owner_id = ? AND ${prefix}brand_id IN (${brands.map(() => "?").join(", ")}))`;
  });
  return { predicate: clauses.join(" OR ") || "1 = 0", values };
}

export function samplingProtocolsQuery(scopes: readonly ProtocolScope[]) {
  const { predicate, values } = scopeFilter(scopes);
  return {
    sql: `SELECT ${protocolColumns} FROM sampling_protocol
      WHERE ${predicate}
      ORDER BY created_at DESC, id DESC
      LIMIT ?`,
    values: [...values, samplingProtocolListLimit],
  };
}

export function samplingProtocolFamilyQuery(ownerId: string, protocolId: string) {
  return {
    sql: `SELECT ${protocolColumns} FROM sampling_protocol
      WHERE owner_id = ? AND protocol_id = ?
      ORDER BY version ASC
      LIMIT ?`,
    values: [ownerId, protocolId, samplingProtocolFamilyLimit] as QueryValue[],
  };
}

export function samplingProtocolPinsQuery(scopes: readonly ProtocolScope[]) {
  const { predicate, values } = scopeFilter(scopes, "pin.");
  return {
    sql: `SELECT pin.run_id AS "runId", pin.brand_id AS "brandId", pin.owner_id AS "ownerId",
        pin.protocol_id AS "protocolId", pin.version, pin.created_at AS "createdAt", run.track
      FROM run_protocol_pin AS pin
      JOIN monitoring_run AS run ON run.id = pin.run_id
        AND run.brand_id = pin.brand_id AND run.owner_id = pin.owner_id
      WHERE ${predicate}
      ORDER BY pin.created_at ASC, pin.run_id ASC
      LIMIT ?`,
    values: [...values, samplingProtocolPinListLimit],
  };
}

export function samplingProtocolRunsQuery(ownerId: string, brandIds: readonly string[]) {
  const placeholders = brandIds.map(() => "?").join(", ");
  return {
    sql: `SELECT id, brand_id AS "brandId", track, status, created_at AS "createdAt"
      FROM monitoring_run
      WHERE owner_id = ? AND brand_id IN (${placeholders})
      ORDER BY created_at DESC, id DESC
      LIMIT ?`,
    values: [ownerId, ...brandIds, samplingProtocolRunListLimit] as QueryValue[],
  };
}

export class SamplingProtocolDao {
  private readonly db: QueryConnection;

  constructor(db: QueryConnection) {
    this.db = db;
  }

  async protocolsForBrands(scopes: readonly ProtocolScope[]) {
    const query = samplingProtocolsQuery(scopes);
    return z.array(protocolRow).parse(await queryWithParameters(this.db, query.sql, query.values));
  }

  async familyBrand(protocolId: string) {
    const [row] = await queryWithParameters(this.db,
      `SELECT brand_id AS "brandId" FROM sampling_protocol WHERE id = ? AND protocol_id = ?`,
      [protocolId, protocolId]);
    return row ? brandIdSchema.parse(row.brandId) : null;
  }

  async latestFrozenForBrand(ownerId: string, brandId: string) {
    const [row] = await this.frozenForBrand(ownerId, brandId, 1);
    return row ?? null;
  }

  async frozenForBrand(ownerId: string, brandId: string, limit = samplingProtocolListLimit) {
    const rows = await queryWithParameters(this.db,
      `SELECT ${protocolColumns} FROM sampling_protocol
        WHERE owner_id = ? AND brand_id = ? AND status = 'frozen'
        ORDER BY created_at DESC, id DESC LIMIT ?`,
      [ownerId, brandId, limit]);
    return z.array(protocolRow).parse(rows);
  }

  async family(ownerId: string, protocolId: string) {
    const query = samplingProtocolFamilyQuery(ownerId, protocolId);
    return z.array(protocolRow).parse(await queryWithParameters(this.db, query.sql, query.values));
  }

  async byOperation(ownerId: string, brandId: string, operationId: string) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT ${protocolColumns} FROM sampling_protocol
        WHERE owner_id = ? AND brand_id = ? AND operation_id = ?
        LIMIT 1`,
      [ownerId, brandId, operationId],
    );
    return z.array(protocolRow).parse(rows)[0] ?? null;
  }

  async rowForOwner(ownerId: string, id: string) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT ${protocolColumns} FROM sampling_protocol
        WHERE owner_id = ? AND id = ?
        LIMIT 1`,
      [ownerId, id],
    );
    return z.array(protocolRow).parse(rows)[0] ?? null;
  }

  async versionForOwner(ownerId: string, protocolId: string, version: number) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT ${protocolColumns} FROM sampling_protocol
        WHERE owner_id = ? AND protocol_id = ? AND version = ?
        LIMIT 1`,
      [ownerId, protocolId, version],
    );
    return z.array(protocolRow).parse(rows)[0] ?? null;
  }

  async insert(row: SamplingProtocolInsert) {
    await queryWithParameters(
      this.db,
      `INSERT INTO sampling_protocol (
        id, protocol_id, brand_id, owner_id, version, new_session_required, search_required, search_policy,
        target_region, timezone, status, fingerprint, operation_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.id, row.protocolId, row.brandId, row.ownerId, row.version, row.newSessionRequired, row.searchRequired, row.searchPolicy,
        row.targetRegion, row.timezone, row.status, row.fingerprint, row.operationId, row.createdAt],
    );
  }

  async markFrozen(row: SamplingProtocolRecord, operationId: string) {
    await queryWithParameters(
      this.db,
      `UPDATE sampling_protocol
        SET status = 'frozen', operation_id = ?
        WHERE id = ? AND owner_id = ? AND protocol_id = ? AND status = 'draft' AND version = ?
          AND fingerprint = ? AND new_session_required = ? AND search_required = ?
          AND target_region = ? AND timezone = ?`,
      [operationId, row.id, row.ownerId, row.protocolId, row.version, row.fingerprint, row.newSessionRequired,
        row.searchRequired, row.targetRegion, row.timezone],
    );
  }

  async runForOwner(ownerId: string, runId: string) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT id, brand_id AS "brandId", requested_network_mode AS "requestedNetworkMode", search_policy AS "searchPolicy",
        customer_payable_minor AS "customerPayableMinor"
        FROM monitoring_run WHERE id = ? AND owner_id = ? LIMIT 1`,
      [runId, ownerId],
    );
    return z.array(runRow).parse(rows)[0] ?? null;
  }

  async recentRunsForOwnerBrands(ownerId: string, brandIds: readonly string[]): Promise<SamplingProtocolRunOption[]> {
    if (brandIds.length === 0) return [];
    const query = samplingProtocolRunsQuery(ownerId, brandIds);
    return z.array(runOptionRow).parse(await queryWithParameters(this.db, query.sql, query.values));
  }

  async pinsForBrands(scopes: readonly ProtocolScope[]) {
    const query = samplingProtocolPinsQuery(scopes);
    return z.array(listedPinRow).parse(await queryWithParameters(this.db, query.sql, query.values));
  }

  async pinForRun(ownerId: string, runId: string) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT ${pinColumns} FROM run_protocol_pin WHERE owner_id = ? AND run_id = ? LIMIT 1`,
      [ownerId, runId],
    );
    return z.array(pinRow).parse(rows)[0] ?? null;
  }

  async insertPin(row: SamplingProtocolPinRecord) {
    await queryWithParameters(
      this.db,
      `INSERT INTO run_protocol_pin (run_id, brand_id, owner_id, protocol_id, version, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
      [row.runId, row.brandId, row.ownerId, row.protocolId, row.version, row.createdAt],
    );
  }
}
