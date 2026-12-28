import "server-only";

import { z } from "zod";
import { searchPolicySchema } from "../../lib/ai/native-search.ts";
import { parseOfficialReceipt } from "../../lib/ai/official-sampling.ts";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { matchingAssetSchema } from "../brands/owned-assets-contracts.ts";
import { networkModes } from "../capabilities/contracts.ts";
import { functionalMockMarker } from "../functional-mock/mode.ts";
import {
  analysisDraftStatuses, analysisStatuses, captureMethods, citationOrigins, citationSetStates, citationUpdateResultSchema, evidenceStates,
  nativeCitationOrigins,
  networkTriggers, ownershipStates, pageStatuses, referenceLinkOrigins, sourceModes, triStateSchema,
} from "./contracts.ts";
import { officialChannelKey, unknownOfficialChannel, type OverviewUrlScope } from "./overview-contracts.ts";

const observationRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  slotId: brandIdSchema.nullable(),
  attemptId: brandIdSchema.nullable(),
  sourceMode: z.enum(sourceModes),
  captureMethod: z.enum(captureMethods),
  questionText: z.string(),
  answerText: z.string(),
  fingerprint: z.string().length(64),
  capturedAt: z.iso.datetime({ precision: 3 }),
  region: z.string(),
  language: z.string(),
  requestedNetworkMode: z.enum(networkModes),
  targetRegion: z.string().length(2),
  observedRegion: z.union([z.literal("unknown"), z.string().length(2)]),
  newSession: triStateSchema,
  productMode: triStateSchema,
  networkTrigger: z.enum(networkTriggers),
  consumerSearchEvidence: z.string().nullable(),
  entityVersion: z.int().positive(),
  citationSetState: z.enum(citationSetStates),
  evidenceState: z.enum(evidenceStates),
  locatorRef: z.string().nullable(),
  collectorId: z.string().nullable(),
  missingReason: z.string().nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
});

const citationRow = z.object({
  id: brandIdSchema,
  observationId: brandIdSchema,
  brandId: brandIdSchema,
  rawUrl: z.string(),
  normalizedUrl: z.string(),
  citationOrigin: z.enum(citationOrigins),
  positionLabel: z.string().nullable(),
  ownership: z.enum(ownershipStates),
  pageStatus: z.enum(pageStatuses),
  createdAt: z.iso.datetime({ precision: 3 }),
});

const analysisRow = z.object({
  id: brandIdSchema,
  observationId: brandIdSchema,
  brandId: brandIdSchema,
  version: z.int().positive(),
  entityVersion: z.int().positive(),
  ruleVersion: z.string(),
  mentioned: triStateSchema,
  recommended: triStateSchema,
  officialSiteCited: triStateSchema,
  evidenceSpan: z.string().nullable(),
  status: z.enum(analysisStatuses),
  revisedFrom: brandIdSchema.nullable(),
  reason: z.string().nullable(),
  reviewerId: z.string().nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
});

const analysisDraftRow = z.object({
  id: brandIdSchema,
  observationId: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1).max(128),
  mentioned: triStateSchema,
  recommended: triStateSchema,
  officialSiteCited: triStateSchema,
  status: z.enum(analysisDraftStatuses),
  modelName: z.string().min(1).max(128),
  createdAt: z.iso.datetime({ precision: 3 }),
});

export type ObservationRow = z.infer<typeof observationRow>;
export type CitationRow = z.infer<typeof citationRow>;
export type AnalysisRow = z.infer<typeof analysisRow>;
export type AnalysisDraftRow = z.infer<typeof analysisDraftRow>;

const observationColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", slot_id AS "slotId", attempt_id AS "attemptId",
  source_mode AS "sourceMode", capture_method AS "captureMethod", question_text AS "questionText", answer_text AS "answerText",
  fingerprint, captured_at AS "capturedAt", region, language, requested_network_mode AS "requestedNetworkMode",
  entity_version AS "entityVersion", citation_set_state AS "citationSetState", evidence_state AS "evidenceState",
  locator_ref AS "locatorRef", collector_id AS "collectorId", missing_reason AS "missingReason", created_at AS "createdAt",
  target_region AS "targetRegion", observed_region AS "observedRegion", new_session AS "newSession",
  product_mode AS "productMode", network_trigger AS "networkTrigger",
  consumer_search_evidence AS "consumerSearchEvidence"`;

const qualifiedObservationColumns = `o.id, o.brand_id AS "brandId", o.owner_id AS "ownerId", o.slot_id AS "slotId", o.attempt_id AS "attemptId",
  o.source_mode AS "sourceMode", o.capture_method AS "captureMethod", o.question_text AS "questionText", o.answer_text AS "answerText",
  o.fingerprint, o.captured_at AS "capturedAt", o.region, o.language, o.requested_network_mode AS "requestedNetworkMode",
  o.entity_version AS "entityVersion", o.citation_set_state AS "citationSetState", o.evidence_state AS "evidenceState",
  o.locator_ref AS "locatorRef", o.collector_id AS "collectorId", o.missing_reason AS "missingReason", o.created_at AS "createdAt",
  o.target_region AS "targetRegion", o.observed_region AS "observedRegion", o.new_session AS "newSession",
  o.product_mode AS "productMode", o.network_trigger AS "networkTrigger",
  o.consumer_search_evidence AS "consumerSearchEvidence"`;

const citationColumns = `id, observation_id AS "observationId", brand_id AS "brandId", raw_url AS "rawUrl",
  normalized_url AS "normalizedUrl", citation_origin AS "citationOrigin", position_label AS "positionLabel",
  ownership, page_status AS "pageStatus", created_at AS "createdAt"`;

const analysisDraftColumns = `id, observation_id AS "observationId", brand_id AS "brandId", owner_id AS "ownerId",
  mentioned, recommended, official_site_cited AS "officialSiteCited", status,
  model_name AS "modelName", created_at AS "createdAt"`;

const analysisColumns = `id, observation_id AS "observationId", brand_id AS "brandId", version,
  entity_version AS "entityVersion", rule_version AS "ruleVersion", mentioned, recommended,
  official_site_cited AS "officialSiteCited", evidence_span AS "evidenceSpan", status,
  revised_from AS "revisedFrom", reason, reviewer_id AS "reviewerId", created_at AS "createdAt"`;

const sqlCount = z.preprocess((value) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}, z.number().int().nonnegative());

const sqlText = z.preprocess((value) => typeof value === "string" ? value : "", z.string());

// Internal keys cannot collide with the UUIDs accepted by write APIs.
const citationRevisionPrefix = "evidence-citation-revision:";

const overviewContextSchema = z.object({
  name: z.string().nullable(),
  content: z.string().nullable(),
  entityVersion: z.coerce.number().int().positive(),
  revision: z.coerce.number().int().positive(),
  observations: sqlCount,
  observationAt: sqlText,
  analyses: sqlCount,
  analysisAt: sqlText,
  tasks: sqlCount,
  taskAt: sqlText,
  taskStamp: sqlCount,
  slots: sqlCount,
  slotAt: sqlText,
  slotStamp: sqlCount,
  linkedRuns: sqlCount,
  citations: sqlCount,
  citationAt: sqlText,
  citationRevision: sqlText,
  capabilityAt: sqlText,
  latestPromptSetId: sqlText,
  protocolPins: sqlCount,
  protocolPinAt: sqlText,
  trendTimezone: sqlText,
  monitoringSlots: sqlCount,
  monitoringSlotStamp: sqlCount,
  dueRuns: sqlCount,
});

const nullableMinor = z.preprocess(
  (value) => value == null ? null : value,
  z.int().nonnegative().nullable(),
);

const adoptedAttemptRow = z.object({
  attemptId: brandIdSchema,
  slotId: brandIdSchema,
  rawText: z.string().nullable(),
  transport: z.enum(["isolated", "official_api"]),
  receipt: z.string().nullable(),
  costState: z.enum(["none", "pending", "known", "unknown"]),
  actualMinor: nullableMinor,
  currency: z.string().length(3).nullable(),
  synthetic: z.coerce.number().int().min(0).max(1),
  questionId: brandIdSchema,
  runId: brandIdSchema,
  track: z.enum(["model_api", "consumer_ui"]),
  region: z.string(),
  language: z.string(),
  requestedNetworkMode: z.enum(networkModes),
  promptSetId: brandIdSchema,
  entityVersion: z.coerce.number().int().positive(),
});

const attemptCostRow = z.object({
  costState: z.enum(["none", "pending", "known", "unknown"]),
  actualMinor: nullableMinor,
  currency: z.string().length(3).nullable(),
});

const observationSourceRow = z.object({
  runId: brandIdSchema,
  slotId: brandIdSchema,
  attemptId: brandIdSchema,
  channelId: z.string().min(1).max(64),
  channelVersion: z.coerce.number().int().positive(),
  channelDisplayName: z.string().min(1).nullable(),
  requestedModel: z.string().nullable(),
  officialReceipt: z.string().nullable(),
  officialRawText: z.string().nullable(),
});

const adoptedPromptSchema = z.object({
  slotId: brandIdSchema,
  questionId: brandIdSchema,
  promptSetId: brandIdSchema,
});

export const evidenceIdChunk = 100;

export type ScopedObservationInput = OverviewUrlScope & {
  ownerId: string;
  observedRegion?: string;
};

const scopedColumns = `o.id, o.brand_id AS "brandId", o.owner_id AS "ownerId", o.slot_id AS "slotId", o.attempt_id AS "attemptId",
  o.source_mode AS "sourceMode", o.capture_method AS "captureMethod", o.question_text AS "questionText", o.answer_text AS "answerText",
  o.fingerprint, o.captured_at AS "capturedAt", o.region, o.language, o.requested_network_mode AS "requestedNetworkMode",
  o.entity_version AS "entityVersion", o.citation_set_state AS "citationSetState", o.evidence_state AS "evidenceState",
  o.locator_ref AS "locatorRef", o.collector_id AS "collectorId", o.missing_reason AS "missingReason", o.created_at AS "createdAt",
  o.target_region AS "targetRegion", o.observed_region AS "observedRegion", o.new_session AS "newSession",
  o.product_mode AS "productMode", o.network_trigger AS "networkTrigger",
  o.consumer_search_evidence AS "consumerSearchEvidence",
  r.id AS "runId",
  CASE WHEN r.id IS NOT NULL THEN s.channel_id END AS "channelId",
  CASE WHEN r.id IS NOT NULL THEN s.channel_version END AS "channelVersion"`;

function chunkIds(ids: string[]) {
  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += evidenceIdChunk) {
    chunks.push(unique.slice(index, index + evidenceIdChunk));
  }
  return chunks;
}

export const observationChannelJoins = `LEFT JOIN monitoring_slot s ON s.id = o.slot_id AND s.brand_id = o.brand_id
       LEFT JOIN monitoring_run r ON r.id = s.run_id AND r.brand_id = o.brand_id
         AND r.owner_id = o.owner_id AND r.track = o.source_mode`;

export function observationScope(input: ScopedObservationInput) {
  const values: QueryValue[] = [input.ownerId, input.brandId, input.sourceMode, functionalMockMarker];
  const filters = [
    `o.owner_id = ?`,
    `o.brand_id = ?`,
    `o.source_mode = ?`,
    `o.evidence_state IN ('complete', 'incomplete', 'contested', 'draft_evidence')`,
    `REPLACE(o.answer_text, ?, '') = o.answer_text`,
  ];
  if (input.region) {
    filters.push(`o.target_region = ?`);
    values.push(input.region);
  }
  if (input.observedRegion) {
    filters.push("o.observed_region = ?");
    values.push(input.observedRegion);
  }
  if (input.requestedNetworkMode) {
    filters.push(`o.requested_network_mode = ?`);
    values.push(input.requestedNetworkMode);
  }
  if (input.channel === unknownOfficialChannel) {
    filters.push("r.id IS NULL");
  } else if (input.channel) {
    const [channelId, version] = input.channel.split("@");
    filters.push("s.channel_id = ?", "s.channel_version = ?", "r.id IS NOT NULL");
    values.push(channelId, Number(version));
  }
  if (input.channelId) {
    filters.push("s.channel_id = ?", "r.id IS NOT NULL");
    values.push(input.channelId);
  }
  if (input.from) {
    filters.push(`o.captured_at >= ?`);
    values.push(input.from);
  }
  if (input.to) {
    filters.push(`o.captured_at <= ?`);
    values.push(input.to);
  }
  return {
    sql: `FROM answer_observation o ${observationChannelJoins}`,
    filters,
    values,
  };
}

export function scopedObservationIdsQuery(input: ScopedObservationInput & { observedRegion: string }) {
  const { sql, filters, values } = observationScope(input);
  return { sql: `SELECT o.id ${sql} WHERE ${filters.join(" AND ")}`, values };
}

export function scopedObservationQuery(input: ScopedObservationInput) {
  const { sql, filters, values } = observationScope(input);
  return {
    sql: `SELECT ${scopedColumns}
         , CASE WHEN adopted.raw_text = o.answer_text THEN adopted.receipt END AS "officialReceipt"
         , CASE WHEN r.id IS NOT NULL THEN s.question_id END AS "questionId"
         , r.prompt_set_id AS "promptSetId"
         , r.prompt_set_version AS "promptSetVersion"
         , CASE WHEN r.id IS NOT NULL THEN s.natural_question END AS "naturalQuestion"
         , CASE WHEN pin.created_at <= adopted.created_at AND p.created_at <= adopted.created_at
             THEN s.id END AS "adoptedProtocolSlotId"
         , r.search_policy AS "runSearchPolicy"
         , p.protocol_id AS "protocolId"
         , p.version AS "protocolVersion"
         , p.target_region AS "protocolRegion"
         , p.timezone AS "protocolTimezone"
         , p.search_required AS "searchRequired"
         , p.search_policy AS "protocolSearchPolicy"
         , p.new_session_required AS "newSessionRequired"
         , cv.native_search AS "channelNativeSearch"
         , cv.model_version AS "channelModelVersion"
         , a.mentioned AS "mentioned"
         , a.recommended AS "recommended"
         , a.official_site_cited AS "officialSiteCited"
         , a.version AS "analysisVersion"
         , a.rule_version AS "analysisRuleVersion"
         , a.entity_version AS "analysisEntityVersion"
         , a.status AS "analysisStatus"
       ${sql}
       LEFT JOIN monitoring_attempt adopted ON adopted.id = s.adopted_attempt_id AND adopted.id = o.attempt_id
         AND adopted.slot_id = s.id AND adopted.run_id = r.id AND adopted.brand_id = o.brand_id
         AND s.status = 'succeeded' AND adopted.kind = 'sampling' AND adopted.disposition = 'adopted'
         AND adopted.transport = 'official_api' AND adopted.synthetic = 0
       LEFT JOIN capability_version cv ON cv.channel_id = s.channel_id AND cv.version = s.channel_version
       LEFT JOIN run_protocol_pin pin ON pin.run_id = r.id AND pin.brand_id = o.brand_id AND pin.owner_id = o.owner_id
       LEFT JOIN sampling_protocol p ON p.protocol_id = pin.protocol_id AND p.version = pin.version
         AND p.brand_id = o.brand_id AND p.owner_id = o.owner_id AND p.status = 'frozen'
       LEFT JOIN answer_analysis_version a ON a.observation_id = o.id AND a.brand_id = o.brand_id
         AND a.version = (
           SELECT MAX(a2.version) FROM answer_analysis_version a2
           WHERE a2.observation_id = o.id AND a2.brand_id = o.brand_id
         )
       WHERE ${filters.join(" AND ")}
       ORDER BY o.captured_at DESC, o.id DESC`,
    values,
  };
}

export function scopedOfficialChannelsQuery(input: ScopedObservationInput) {
  const { sql, filters, values } = observationScope({ ...input, channel: undefined });
  return {
    sql: `SELECT DISTINCT CASE WHEN r.id IS NOT NULL THEN s.channel_id END AS "channelId",
              CASE WHEN r.id IS NOT NULL THEN s.channel_version END AS "channelVersion"
       ${sql}
       WHERE ${filters.join(" AND ")}
       ORDER BY "channelId", "channelVersion"`,
    values,
  };
}

export function adoptedPromptQuery(brandId: string, ownerId: string, slotIds: string[]) {
  return {
    sql: `SELECT a.slot_id AS "slotId", s.question_id AS "questionId", r.prompt_set_id AS "promptSetId"
       FROM monitoring_attempt a
       JOIN monitoring_slot s ON s.id = a.slot_id AND s.adopted_attempt_id = a.id
       JOIN monitoring_run r ON r.id = a.run_id
       WHERE a.brand_id = ? AND a.disposition = 'adopted' AND r.owner_id = ?
         AND a.slot_id IN (${slotIds.map(() => "?").join(", ")})`,
    values: [brandId, ownerId, ...slotIds],
  };
}

const answerListContextRow = z.object({
  observationId: brandIdSchema,
  answerText: z.string(),
  citationSetState: z.enum(citationSetStates),
  questionId: brandIdSchema.nullable(),
  promptSetId: brandIdSchema.nullable(),
});

export function answerListContextQuery(ownerId: string, brandId: string, observationIds: readonly string[], includeOriginal = true) {
  return {
    sql: `SELECT o.id AS "observationId", ${includeOriginal ? "o.answer_text" : "''"} AS "answerText",
            o.citation_set_state AS "citationSetState",
            CASE WHEN s.brand_id = o.brand_id THEN s.question_id ELSE NULL END AS "questionId",
            CASE WHEN s.brand_id = o.brand_id AND r.brand_id = o.brand_id AND r.owner_id = o.owner_id
              THEN r.prompt_set_id ELSE NULL END AS "promptSetId"
          FROM answer_observation o
          LEFT JOIN monitoring_slot s ON s.id = o.slot_id
          LEFT JOIN monitoring_run r ON r.id = s.run_id
          WHERE o.owner_id = ? AND o.brand_id = ? AND o.id IN (${observationIds.map(() => "?").join(", ")})
          ORDER BY o.id ASC`,
    values: [ownerId, brandId, ...observationIds] as QueryValue[],
  };
}

export const overviewPublicationsSql = `SELECT DISTINCT effective_at AS "effectiveAt", status
       FROM content_publication
       WHERE owner_id = ? AND brand_id = ? AND superseded_by IS NULL
         AND effective_at IS NOT NULL AND status IN ('verified_public', 'verified_manual')
       ORDER BY "effectiveAt", status`;

export function overviewPlanLinkQuery(ownerId: string, brandId: string) {
  return {
    sql: `SELECT d.slot_id AS "planSlotId", d.plan_id AS "planId", d.window_id AS "windowId",
            d.kind AS "kind", d.status AS "dueStatus",
            d.prompt_set_id AS "sheetPromptSetId", d.prompt_set_version AS "sheetPromptSetVersion",
            d.prompt_ids_json AS "promptIdsJson",
            r.id AS "runId", d.channel_id AS "channelId",
            r.prompt_set_id AS "runPromptSetId", r.prompt_set_version AS "runPromptSetVersion",
            r.region AS "region", r.requested_network_mode AS "requestedNetworkMode",
            r.search_policy AS "runSearchPolicy",
            p.protocol_id AS "protocolId",
            p.version AS "protocolVersion",
            p.search_policy AS "protocolSearchPolicy",
            p.search_required AS "searchRequired",
            (SELECT CASE WHEN MIN(s.channel_version) = MAX(s.channel_version) THEN MIN(s.channel_version) END
             FROM monitoring_slot s
             WHERE s.run_id = r.id AND s.brand_id = d.brand_id AND s.channel_id = d.channel_id
               AND r.track = 'model_api') AS "channelVersion"
          FROM sampling_due_run d
          LEFT JOIN monitoring_run r ON r.id = d.monitoring_run_id
            AND r.owner_id = d.owner_id AND r.brand_id = d.brand_id
          LEFT JOIN run_protocol_pin pin ON pin.run_id = r.id
            AND pin.brand_id = d.brand_id AND pin.owner_id = d.owner_id
          LEFT JOIN sampling_protocol p ON p.protocol_id = pin.protocol_id AND p.version = pin.version
            AND p.brand_id = d.brand_id AND p.owner_id = d.owner_id AND p.status = 'frozen'
          WHERE d.owner_id = ? AND d.brand_id = ?
          ORDER BY d.slot_id ASC, d.id ASC`,
    values: [ownerId, brandId] as QueryValue[],
  };
}

export function scopedMonitoringSlotsQuery(input: ScopedObservationInput) {
  const values: QueryValue[] = [input.ownerId, input.brandId, input.sourceMode];
  const filters = [
    "r.owner_id = ?",
    "r.brand_id = ?",
    "r.track = ?",
  ];
  if (input.region) {
    filters.push("r.region = ?");
    values.push(input.region);
  }
  if (input.requestedNetworkMode) {
    filters.push("r.requested_network_mode = ?");
    values.push(input.requestedNetworkMode);
  }
  if (input.channel && input.channel !== unknownOfficialChannel) {
    const [channelId, version] = input.channel.split("@");
    filters.push("s.channel_id = ?", "s.channel_version = ?");
    values.push(channelId, Number(version));
  }
  if (input.channelId) {
    filters.push("s.channel_id = ?");
    values.push(input.channelId);
  }
  return {
    sql: `SELECT s.id AS "slotId", r.id AS "runId", r.status AS "runStatus", r.created_at AS "runCreatedAt",
            s.question_id AS "questionId", s.natural_question AS "naturalQuestion",
            s.channel_id AS "channelId", s.channel_version AS "channelVersion",
            s.status AS "slotStatus", s.adopted_attempt_id AS "adoptedAttemptId",
            r.prompt_set_id AS "promptSetId", r.prompt_set_version AS "promptSetVersion",
            r.requested_network_mode AS "requestedNetworkMode", r.search_policy AS "runSearchPolicy",
            p.protocol_id AS "protocolId", p.version AS "protocolVersion",
            p.search_policy AS "protocolSearchPolicy", p.search_required AS "searchRequired",
            cv.native_search AS "channelNativeSearch"
          FROM monitoring_slot s
          JOIN monitoring_run r ON r.id = s.run_id AND r.brand_id = s.brand_id
          LEFT JOIN capability_version cv ON cv.channel_id = s.channel_id AND cv.version = s.channel_version
          LEFT JOIN run_protocol_pin pin ON pin.run_id = r.id AND pin.brand_id = r.brand_id AND pin.owner_id = r.owner_id
          LEFT JOIN sampling_protocol p ON p.protocol_id = pin.protocol_id AND p.version = pin.version
            AND p.brand_id = r.brand_id AND p.owner_id = r.owner_id AND p.status = 'frozen'
          WHERE ${filters.join(" AND ")}
          ORDER BY r.created_at DESC, s.id ASC`,
    values,
  };
}

export function citationOwnershipQuery(brandId: string, observationIds: readonly string[]) {
  const origins = nativeCitationOrigins.map((origin) => `'${origin}'`).join(", ");
  return {
    sql: `SELECT observation_id AS "observationId", ownership
          FROM answer_citation
          WHERE brand_id = ? AND observation_id IN (${observationIds.map(() => "?").join(", ")})
            AND citation_origin IN (${origins})
          ORDER BY observation_id ASC, id ASC`,
    values: [brandId, ...observationIds] as QueryValue[],
  };
}

export function channelKindQuery(channelIds: readonly string[]) {
  return {
    sql: `SELECT id, kind FROM capability_channel
          WHERE id IN (${channelIds.map(() => "?").join(", ")})
          ORDER BY id ASC`,
    values: [...channelIds] as QueryValue[],
  };
}

export function capabilityExpiryQuery(channelIds: readonly string[]) {
  return {
    sql: `SELECT channel_id AS "channelId", version, expires_at AS "expiresAt", display_name AS "displayName",
            native_search AS "nativeSearch"
          FROM capability_version
          WHERE channel_id IN (${channelIds.map(() => "?").join(", ")})
          ORDER BY channel_id ASC, version ASC`,
    values: [...channelIds] as QueryValue[],
  };
}

export class EvidenceDao {
  private readonly connection: QueryConnection;

  constructor(connection: QueryConnection) {
    this.connection = connection;
  }

  private query(sql: string, values: QueryValue[]) {
    return queryWithParameters(this.connection, sql, values);
  }

  async lockBrand(brandId: string, ownerId: string) {
    const [row] = await this.query(
      `SELECT id, status, CASE WHEN frozen_at IS NULL THEN 0 ELSE 1 END AS frozen
       FROM brand WHERE id = ? AND owner_id = ?`,
      [brandId, ownerId],
    );
    if (!row) return null;
    return z.object({
      id: brandIdSchema,
      status: z.enum(["active", "archived"]),
      frozen: z.coerce.number().int().min(0).max(1),
    }).parse(row);
  }

  async operation(ownerId: string, operationId: string) {
    return (await this.operationRecord(ownerId, operationId))?.result ?? null;
  }

  async operationRecord(ownerId: string, operationId: string) {
    const [row] = await this.query(
      `SELECT fingerprint, result FROM brand_operation WHERE owner_id = ? AND operation_id = ?`,
      [ownerId, operationId],
    );
    return row ? z.object({ fingerprint: z.string(), result: z.string() }).parse(row) : null;
  }

  async recordOperation(ownerId: string, operationId: string, fingerprint: string, result: unknown, time: string, scope: string) {
    await this.query(
      `INSERT INTO brand_operation (owner_id, operation_id, fingerprint, result, created_at, scope)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [ownerId, operationId, fingerprint, JSON.stringify(result), time, scope],
    );
  }

  async recordCitationRevision(ownerId: string, brandId: string, revision: string, time: string) {
    await this.query(
      `INSERT INTO brand_operation (owner_id, operation_id, fingerprint, result, created_at, scope)
       VALUES (?, ?, ?, '{}', ?, ?)
       ON CONFLICT (owner_id, operation_id) DO UPDATE
       SET fingerprint = excluded.fingerprint, created_at = excluded.created_at`,
      [ownerId, citationRevisionPrefix + brandId, revision, time, brandId],
    );
  }

  async hasConsumerSlot(ownerId: string, brandId: string, slotId: string) {
    const [slot] = await this.query(
      `SELECT s.id FROM monitoring_slot s
       JOIN monitoring_run r ON r.id = s.run_id AND r.brand_id = s.brand_id
       WHERE s.id = ? AND s.brand_id = ? AND r.owner_id = ? AND r.track = 'consumer_ui'`,
      [slotId, brandId, ownerId],
    );
    return Boolean(slot);
  }

  async adoptedAttempt(ownerId: string, brandId: string, slotId: string) {
    const [row] = await this.query(
      `SELECT a.id AS "attemptId", a.slot_id AS "slotId", a.raw_text AS "rawText", a.transport,
              a.receipt, a.cost_state AS "costState", a.actual_minor AS "actualMinor", a.currency,
              a.synthetic, s.question_id AS "questionId", r.id AS "runId", r.track, r.region, r.language,
              r.requested_network_mode AS "requestedNetworkMode", r.prompt_set_id AS "promptSetId",
              b.entity_version AS "entityVersion"
       FROM monitoring_attempt a
       JOIN monitoring_slot s ON s.id = a.slot_id AND s.adopted_attempt_id = a.id
       JOIN monitoring_run r ON r.id = a.run_id
       JOIN brand b ON b.id = a.brand_id
       WHERE a.brand_id = ? AND a.slot_id = ? AND a.disposition = 'adopted' AND r.owner_id = ?`,
      [brandId, slotId, ownerId],
    );
    if (!row) return null;
    return adoptedAttemptRow.parse(row);
  }

  async attemptCost(ownerId: string, attemptId: string) {
    const [row] = await this.query(
      `SELECT a.cost_state AS "costState", a.actual_minor AS "actualMinor", a.currency
       FROM monitoring_attempt a
       JOIN monitoring_run r ON r.id = a.run_id AND r.owner_id = ?
       WHERE a.id = ?`,
      [ownerId, attemptId],
    );
    return row ? attemptCostRow.parse(row) : null;
  }

  async observationSource(
    ownerId: string,
    brandId: string,
    slotId: string,
    attemptId: string,
    sourceMode: ObservationRow["sourceMode"],
  ) {
    const [row] = await this.query(
      `SELECT r.id AS "runId",
              s.id AS "slotId",
              a.id AS "attemptId",
              s.channel_id AS "channelId",
              s.channel_version AS "channelVersion",
              cv.display_name AS "channelDisplayName",
              CASE WHEN a.transport = 'official_api' AND a.synthetic = 0
                THEN NULLIF(cv.model_version, 'unknown') END AS "requestedModel",
              CASE WHEN a.transport = 'official_api' AND a.synthetic = 0
                THEN a.receipt END AS "officialReceipt",
              CASE WHEN a.transport = 'official_api' AND a.synthetic = 0
                THEN a.raw_text END AS "officialRawText"
       FROM monitoring_slot s
       JOIN monitoring_attempt a
         ON a.id = s.adopted_attempt_id
        AND a.slot_id = s.id
        AND a.run_id = s.run_id
        AND a.brand_id = s.brand_id
       JOIN monitoring_run r
         ON r.id = s.run_id
        AND r.brand_id = s.brand_id
        AND r.owner_id = ?
        AND r.track = ?
       LEFT JOIN capability_version cv
         ON cv.channel_id = s.channel_id
        AND cv.version = s.channel_version
       WHERE s.id = ?
         AND s.brand_id = ?
         AND s.status = 'succeeded'
         AND a.id = ?
         AND a.disposition = 'adopted'`,
      [ownerId, sourceMode, slotId, brandId, attemptId],
    );
    if (!row) return null;
    const { requestedModel, officialReceipt, officialRawText, ...source } = observationSourceRow.parse(row);
    return { source, requestedModel, officialReceipt, officialRawText };
  }

  async updateDraftObservation(row: ObservationRow) {
    const rows = await this.query(
      `UPDATE answer_observation SET
        question_text = ?, answer_text = ?, fingerprint = ?, region = ?, language = ?,
        requested_network_mode = ?, entity_version = ?, citation_set_state = ?, evidence_state = ?,
        locator_ref = ?, collector_id = ?, missing_reason = ?,
        target_region = ?, observed_region = ?, new_session = ?, product_mode = ?,
        network_trigger = ?, consumer_search_evidence = ?
       WHERE id = ? AND owner_id = ? AND brand_id = ? AND evidence_state = 'draft_evidence'
       RETURNING id`,
      [
        row.questionText, row.answerText, row.fingerprint, row.region, row.language,
        row.requestedNetworkMode, row.entityVersion, row.citationSetState, row.evidenceState,
        row.locatorRef, row.collectorId, row.missingReason,
        row.targetRegion, row.observedRegion, row.newSession, row.productMode,
        row.networkTrigger, row.consumerSearchEvidence,
        row.id, row.ownerId, row.brandId,
      ],
    );
    return rows.length === 1;
  }

  async replaceDraftCitations(observationId: string, brandId: string, rows: CitationRow[]) {
    const placeholders = referenceLinkOrigins.map(() => "?").join(", ");
    await this.query(
      `DELETE FROM answer_citation
       WHERE observation_id = ? AND brand_id = ? AND citation_origin NOT IN (${placeholders})`,
      [observationId, brandId, ...referenceLinkOrigins],
    );
    await this.insertCitations(rows);
  }

  async insertObservation(row: ObservationRow) {
    await this.query(
      `INSERT INTO answer_observation (
        id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text,
        fingerprint, captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
        evidence_state, locator_ref, collector_id, missing_reason, created_at,
        target_region, observed_region, new_session, product_mode, network_trigger, consumer_search_evidence
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.slotId, row.attemptId, row.sourceMode, row.captureMethod,
        row.questionText, row.answerText, row.fingerprint, row.capturedAt, row.region, row.language,
        row.requestedNetworkMode, row.entityVersion, row.citationSetState, row.evidenceState,
        row.locatorRef, row.collectorId, row.missingReason, row.createdAt,
        row.targetRegion, row.observedRegion, row.newSession, row.productMode, row.networkTrigger,
        row.consumerSearchEvidence,
      ],
    );
  }

  async insertCitations(rows: CitationRow[]) {
    for (const row of rows) {
      await this.query(
        `INSERT INTO answer_citation (
          id, observation_id, brand_id, raw_url, normalized_url, citation_origin, position_label, ownership, page_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.id, row.observationId, row.brandId, row.rawUrl, row.normalizedUrl, row.citationOrigin,
          row.positionLabel, row.ownership, row.pageStatus, row.createdAt,
        ],
      );
    }
  }

  async insertAnalysis(row: AnalysisRow) {
    await this.query(
      `INSERT INTO answer_analysis_version (
        id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
        official_site_cited, evidence_span, status, revised_from, reason, reviewer_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.observationId, row.brandId, row.version, row.entityVersion, row.ruleVersion,
        row.mentioned, row.recommended, row.officialSiteCited, row.evidenceSpan, row.status,
        row.revisedFrom, row.reason, row.reviewerId, row.createdAt,
      ],
    );
  }

  async markAnalysisRevised(id: string, brandId: string) {
    await this.query(
      `UPDATE answer_analysis_version SET status = 'revised' WHERE id = ? AND brand_id = ? AND status <> 'revised'`,
      [id, brandId],
    );
  }

  async observationIdentity(observationId: string) {
    const [row] = await this.query(
      `SELECT brand_id AS "brandId", owner_id AS "ownerId" FROM answer_observation WHERE id = ?`,
      [observationId],
    );
    return row ? z.object({ brandId: brandIdSchema, ownerId: z.string().min(1) }).parse(row) : null;
  }

  async observationForOwner(ownerId: string, observationId: string) {
    const [row] = await this.query(
      `SELECT ${observationColumns} FROM answer_observation WHERE id = ? AND owner_id = ?`,
      [observationId, ownerId],
    );
    return row ? observationRow.parse(row) : null;
  }

  async observationWithBrandForOwner(ownerId: string, observationId: string) {
    // Fetch only matching fields in the same scoped read, independent of citation count.
    const fields = `'id', a.id, 'recordType', a.record_type, 'normalizedTarget', a.normalized_target,
      'platformName', a.platform_name, 'proofNote', a.proof_note, 'status', a.status, 'createdAt', a.created_at`;
    const aggregate = this.connection.kind === "postgresql"
      ? `COALESCE(json_agg(json_build_object(${fields})), '[]'::json)::text`
      : `json_group_array(json_object(${fields}))`;
    const activeOwnedAssetsSql = `(SELECT ${aggregate} FROM brand_owned_asset a
      WHERE a.brand_id = o.brand_id AND a.status = 'active') AS "activeOwnedAssetsJson"`;
    const [row] = await this.query(
      `SELECT ${qualifiedObservationColumns}, bv.content AS "brandContent", ${activeOwnedAssetsSql}
       FROM answer_observation o
       LEFT JOIN brand_version bv ON bv.brand_id = o.brand_id AND bv.version = o.entity_version
       WHERE o.id = ? AND o.owner_id = ?`,
      [observationId, ownerId],
    );
    if (!row) return null;
    const activeOwnedAssets = z.array(matchingAssetSchema).parse(JSON.parse(z.string().parse(row.activeOwnedAssetsJson)));
    return {
      observation: observationRow.parse(row),
      brandContent: typeof row.brandContent === "string" ? row.brandContent : null,
      activeOwnedAssets,
    };
  }

  async lockObservation(ownerId: string, observationId: string) {
    const lock = this.connection.kind === "postgresql" ? " FOR UPDATE" : "";
    const [row] = await this.query(
      `SELECT ${observationColumns} FROM answer_observation WHERE id = ? AND owner_id = ?${lock}`,
      [observationId, ownerId],
    );
    return row ? observationRow.parse(row) : null;
  }

  async observationBySlot(ownerId: string, brandId: string, slotId: string) {
    const [row] = await this.query(
      `SELECT ${observationColumns} FROM answer_observation
       WHERE owner_id = ? AND brand_id = ? AND slot_id = ?
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      [ownerId, brandId, slotId],
    );
    return row ? observationRow.parse(row) : null;
  }

  async observationsBySlots(ownerId: string, brandId: string, slotIds: readonly string[]) {
    const found = new Map<string, ObservationRow>();
    for (const ids of chunkIds([...slotIds])) {
      const rows = await this.query(
        `SELECT ${observationColumns} FROM answer_observation
         WHERE owner_id = ? AND brand_id = ? AND slot_id IN (${ids.map(() => "?").join(", ")})
           AND evidence_state <> 'draft_evidence'
         ORDER BY created_at DESC, id DESC`,
        [ownerId, brandId, ...ids],
      );
      for (const row of rows) {
        const parsed = observationRow.parse(row);
        if (parsed.slotId && !found.has(parsed.slotId)) found.set(parsed.slotId, parsed);
      }
    }
    return found;
  }

  async citationsFor(observationId: string) {
    const rows = await this.query(
      `SELECT ${citationColumns} FROM answer_citation WHERE observation_id = ? ORDER BY id`,
      [observationId],
    );
    return rows.map((row) => citationRow.parse(row));
  }

  async citationExists(observationId: string, brandId: string, citationId: string) {
    const [row] = await this.query(
      `SELECT id FROM answer_citation
       WHERE id = ? AND observation_id = ? AND brand_id = ?`,
      [citationId, observationId, brandId],
    );
    return Boolean(row);
  }

  async updateNativeCitationStatus(input: {
    id: string;
    observationId: string;
    brandId: string;
    ownership: CitationRow["ownership"];
    pageStatus: CitationRow["pageStatus"];
  }) {
    const origins = nativeCitationOrigins.map((origin) => `'${origin}'`).join(", ");
    const [row] = await this.query(
      `UPDATE answer_citation
       SET ownership = ?, page_status = ?
       WHERE id = ? AND observation_id = ? AND brand_id = ?
         AND citation_origin IN (${origins})
       RETURNING id, ownership, page_status AS "pageStatus"`,
      [input.ownership, input.pageStatus, input.id, input.observationId, input.brandId],
    );
    return row ? citationUpdateResultSchema.parse(row) : null;
  }

  async analysesFor(observationId: string) {
    const rows = await this.query(
      `SELECT ${analysisColumns} FROM answer_analysis_version WHERE observation_id = ? ORDER BY version`,
      [observationId],
    );
    return rows.map((row) => analysisRow.parse(row));
  }

  async insertAnalysisDraft(row: AnalysisDraftRow) {
    await this.query(
      `INSERT INTO answer_analysis_draft (
        id, observation_id, brand_id, owner_id, mentioned, recommended, official_site_cited,
        status, model_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.observationId, row.brandId, row.ownerId, row.mentioned, row.recommended,
        row.officialSiteCited, row.status, row.modelName, row.createdAt,
      ],
    );
  }

  async openAnalysisDrafts(ownerId: string, observationId: string) {
    const rows = await this.query(
      `SELECT ${analysisDraftColumns} FROM answer_analysis_draft
       WHERE observation_id = ? AND owner_id = ? AND status = 'draft'
       ORDER BY created_at DESC, id DESC LIMIT 20`,
      [observationId, ownerId],
    );
    return rows.map((row) => analysisDraftRow.parse(row));
  }

  async analysisDraftForOwner(ownerId: string, observationId: string, draftId: string) {
    const [row] = await this.query(
      `SELECT ${analysisDraftColumns} FROM answer_analysis_draft
       WHERE id = ? AND observation_id = ? AND owner_id = ?`,
      [draftId, observationId, ownerId],
    );
    return row ? analysisDraftRow.parse(row) : null;
  }

  async markAnalysisDraft(id: string, ownerId: string, observationId: string, status: "applied" | "dismissed") {
    const rows = await this.query(
      `UPDATE answer_analysis_draft SET status = ?
       WHERE id = ? AND owner_id = ? AND observation_id = ? AND status = 'draft'
       RETURNING id`,
      [status, id, ownerId, observationId],
    );
    return rows.length === 1;
  }

  async latestAnalysis(observationId: string) {
    const [row] = await this.query(
      `SELECT ${analysisColumns} FROM answer_analysis_version
       WHERE observation_id = ? ORDER BY version DESC LIMIT 1`,
      [observationId],
    );
    return row ? analysisRow.parse(row) : null;
  }

  async clearBrandEvidence(brandId: string) {
    await this.query(`DELETE FROM answer_citation WHERE brand_id = ?`, [brandId]);
    await this.query(`DELETE FROM answer_analysis_version WHERE brand_id = ?`, [brandId]);
    await this.query(`DELETE FROM answer_observation WHERE brand_id = ?`, [brandId]);
  }

  async overviewPublications(ownerId: string, brandId: string) {
    const rows = await this.query(
      overviewPublicationsSql,
      [ownerId, brandId],
    );
    return z.array(z.object({
      effectiveAt: z.iso.datetime(),
      status: z.enum(["verified_public", "verified_manual"]),
    })).parse(rows);
  }

  async overviewReadContext(ownerId: string, brandId: string) {
    const [row] = await this.query(
      `SELECT v.name AS "name", v.content AS "content",
              b.entity_version AS "entityVersion", b.revision AS "revision",
              (SELECT COUNT(*) FROM answer_observation o WHERE o.brand_id = b.id AND o.owner_id = b.owner_id) AS "observations",
              (SELECT COALESCE(MAX(o.created_at), '') FROM answer_observation o WHERE o.brand_id = b.id AND o.owner_id = b.owner_id) AS "observationAt",
              (SELECT COUNT(*) FROM answer_analysis_version a WHERE a.brand_id = b.id) AS "analyses",
              (SELECT COALESCE(MAX(a.created_at), '') FROM answer_analysis_version a WHERE a.brand_id = b.id) AS "analysisAt",
              (SELECT COUNT(*) FROM optimization_task t WHERE t.brand_id = b.id AND t.owner_id = b.owner_id) AS "tasks",
              (SELECT COALESCE(MAX(t.updated_at), '') FROM optimization_task t WHERE t.brand_id = b.id AND t.owner_id = b.owner_id) AS "taskAt",
              (SELECT COALESCE(SUM(length(t.status) * 1000 + COALESCE(t.manual_rank, 0)), 0)
                 FROM optimization_task t WHERE t.brand_id = b.id AND t.owner_id = b.owner_id) AS "taskStamp",
              (SELECT COUNT(*) FROM sampling_slot s WHERE s.brand_id = b.id AND s.owner_id = b.owner_id) AS "slots",
              (SELECT COALESCE(MAX(s.at), '') FROM sampling_slot s WHERE s.brand_id = b.id AND s.owner_id = b.owner_id) AS "slotAt",
              (SELECT COALESCE(SUM(CASE s.status
                 WHEN 'scheduled' THEN 1 WHEN 'completed' THEN 2 WHEN 'failed' THEN 4 WHEN 'paused' THEN 8 ELSE 16 END), 0)
                 FROM sampling_slot s WHERE s.brand_id = b.id AND s.owner_id = b.owner_id) AS "slotStamp",
              (SELECT COUNT(*) FROM sampling_due_run d WHERE d.brand_id = b.id AND d.owner_id = b.owner_id
                 AND d.status = 'accepted') AS "linkedRuns",
              (SELECT COUNT(*) FROM answer_citation c WHERE c.brand_id = b.id) AS "citations",
              (SELECT COALESCE(MAX(c.created_at), '') FROM answer_citation c WHERE c.brand_id = b.id) AS "citationAt",
              COALESCE((SELECT op.fingerprint FROM brand_operation op
                WHERE op.owner_id = b.owner_id AND op.operation_id = '${citationRevisionPrefix}' || b.id
              ), '') AS "citationRevision",
              (SELECT COALESCE(MAX(v.changed_at), '') FROM capability_version v) AS "capabilityAt",
              (SELECT p.id FROM prompt_set p WHERE p.brand_id = b.id
                 ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS "latestPromptSetId",
              (SELECT COUNT(*) FROM run_protocol_pin pin WHERE pin.brand_id = b.id AND pin.owner_id = b.owner_id) AS "protocolPins",
              (SELECT COALESCE(MAX(pin.created_at), '') FROM run_protocol_pin pin WHERE pin.brand_id = b.id AND pin.owner_id = b.owner_id) AS "protocolPinAt",
              COALESCE(
                (SELECT sp.timezone FROM sampling_protocol sp
                 WHERE sp.brand_id = b.id AND sp.owner_id = b.owner_id AND sp.status = 'frozen'
                 ORDER BY sp.created_at DESC, sp.id DESC LIMIT 1),
                (SELECT rt.timezone FROM report_retest rt
                 WHERE rt.brand_id = b.id AND rt.owner_id = b.owner_id
                 ORDER BY rt.updated_at DESC, rt.id DESC LIMIT 1), ''
              ) AS "trendTimezone",
              (SELECT COUNT(*) FROM monitoring_slot ms WHERE ms.brand_id = b.id) AS "monitoringSlots",
              (SELECT COALESCE(SUM(CASE ms.status
                 WHEN 'queued' THEN 1 WHEN 'running' THEN 2 WHEN 'paused' THEN 4 WHEN 'succeeded' THEN 8
                 WHEN 'failed' THEN 16 WHEN 'cancelled' THEN 32 WHEN 'reconciliation_required' THEN 64 ELSE 128 END), 0)
                 FROM monitoring_slot ms WHERE ms.brand_id = b.id) AS "monitoringSlotStamp",
              (SELECT COUNT(*) FROM sampling_due_run d WHERE d.brand_id = b.id AND d.owner_id = b.owner_id) AS "dueRuns"
       FROM brand b
       LEFT JOIN brand_version v ON v.brand_id = b.id AND v.version = b.entity_version
       WHERE b.owner_id = ? AND b.id = ? AND b.frozen_at IS NULL`,
      [ownerId, brandId],
    );
    if (!row) return null;
    const parsed = overviewContextSchema.parse(row);
    let hasOfficialWebsite = false;
    if (parsed.content) {
      try {
        const raw = z.looseObject({ website: z.string().optional() }).safeParse(JSON.parse(parsed.content));
        hasOfficialWebsite = Boolean(raw.success && raw.data.website?.trim());
      } catch {
        hasOfficialWebsite = false;
      }
    }
    const token = [
      parsed.entityVersion,
      parsed.revision,
      parsed.observations,
      parsed.observationAt,
      parsed.analyses,
      parsed.analysisAt,
      parsed.tasks,
      parsed.taskAt,
      parsed.taskStamp,
      parsed.slots,
      parsed.slotAt,
      parsed.slotStamp,
      parsed.linkedRuns,
      parsed.citations,
      parsed.citationAt,
      parsed.citationRevision,
      parsed.capabilityAt,
      parsed.latestPromptSetId,
      parsed.protocolPins,
      parsed.protocolPinAt,
      parsed.trendTimezone,
      parsed.monitoringSlots,
      parsed.monitoringSlotStamp,
      parsed.dueRuns,
    ].join("|");
    return {
      name: parsed.name ?? brandId,
      trendTimezone: parsed.trendTimezone,
      hasOfficialWebsite,
      entityVersion: parsed.entityVersion,
      revision: parsed.revision,
      token,
    };
  }

  async overviewPlanLinks(ownerId: string, brandId: string) {
    const built = overviewPlanLinkQuery(ownerId, brandId);
    const rows = await this.query(built.sql, built.values);
    return z.array(z.object({
      planSlotId: brandIdSchema,
      planId: brandIdSchema,
      windowId: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      kind: z.enum(["official", "manual"]),
      dueStatus: z.enum(["reserved", "registered", "accepted", "sheet"]),
      sheetPromptSetId: brandIdSchema.nullable(),
      sheetPromptSetVersion: z.coerce.number().int().positive().nullable(),
      promptIdsJson: z.string().nullable(),
      runId: brandIdSchema.nullable(),
      channelId: z.string(),
      channelVersion: z.coerce.number().int().positive().nullable(),
      runPromptSetId: brandIdSchema.nullable(),
      runPromptSetVersion: z.coerce.number().int().positive().nullable(),
      region: z.string().nullable(),
      requestedNetworkMode: z.enum(networkModes).nullable(),
      runSearchPolicy: searchPolicySchema.nullable().catch(null),
      protocolId: brandIdSchema.nullable(),
      protocolVersion: z.coerce.number().int().positive().nullable(),
      protocolSearchPolicy: searchPolicySchema.nullable().catch(null),
      searchRequired: z.preprocess((value) => Number(value) === 1, z.boolean()),
    })).parse(rows);
  }

  async listScopedMonitoringSlots(input: ScopedObservationInput) {
    if (input.channel === unknownOfficialChannel) return [];
    const built = scopedMonitoringSlotsQuery(input);
    const rows = await this.query(built.sql, built.values);
    return z.array(z.object({
      slotId: brandIdSchema,
      runId: brandIdSchema,
      runStatus: z.enum(["queued", "running", "paused", "succeeded", "partial", "failed", "cancelled"]),
      runCreatedAt: z.iso.datetime({ precision: 3 }),
      questionId: brandIdSchema,
      naturalQuestion: z.coerce.number().int().min(0).max(1),
      channelId: z.string().min(1).max(64),
      channelVersion: z.coerce.number().int().positive(),
      slotStatus: z.enum(["queued", "running", "paused", "succeeded", "failed", "cancelled", "reconciliation_required"]),
      adoptedAttemptId: brandIdSchema.nullable(),
      promptSetId: brandIdSchema,
      promptSetVersion: z.coerce.number().int().positive(),
      requestedNetworkMode: z.enum(networkModes),
      runSearchPolicy: searchPolicySchema.nullable().catch(null),
      protocolId: brandIdSchema.nullable(),
      protocolVersion: z.coerce.number().int().positive().nullable(),
      protocolSearchPolicy: searchPolicySchema.nullable().catch(null),
      searchRequired: z.preprocess((value) => Number(value) === 1, z.boolean()),
      channelNativeSearch: z.string().nullable(),
    })).parse(rows);
  }

  async citationOwnership(brandId: string, observationIds: readonly string[]) {
    const owned = new Map<string, string[]>();
    for (const ids of chunkIds([...observationIds])) {
      const built = citationOwnershipQuery(brandId, ids);
      const rows = await this.query(built.sql, built.values);
      for (const row of z.array(z.object({
        observationId: brandIdSchema,
        ownership: z.enum(ownershipStates),
      })).parse(rows)) {
        const list = owned.get(row.observationId) ?? [];
        list.push(row.ownership);
        owned.set(row.observationId, list);
      }
    }
    return owned;
  }

  async channelKinds(channelIds: readonly string[]) {
    if (channelIds.length === 0) return new Map<string, string>();
    const built = channelKindQuery(channelIds);
    const rows = await this.query(built.sql, built.values);
    const kinds = new Map<string, string>();
    for (const row of z.array(z.object({
      id: z.string().min(1).max(64),
      kind: z.enum(["consumer_ui", "model_api", "custom_pipeline"]),
    })).parse(rows)) {
      kinds.set(row.id, row.kind);
    }
    return kinds;
  }

  async overviewCapabilities(channelIds: readonly string[]) {
    const capabilities = new Map<string, { expiresAt: string | null; displayName: string; nativeSearch: string | null }>();
    if (channelIds.length === 0) return capabilities;
    const built = capabilityExpiryQuery(channelIds);
    const rows = await this.query(built.sql, built.values);
    for (const row of z.array(z.object({
      channelId: z.string().min(1).max(64),
      version: z.coerce.number().int().positive(),
      expiresAt: z.string().nullable(),
      displayName: z.string(),
      nativeSearch: z.string().nullable(),
    })).parse(rows)) {
      const metadata = { expiresAt: row.expiresAt, displayName: row.displayName, nativeSearch: row.nativeSearch };
      capabilities.set(row.channelId, metadata);
      capabilities.set(officialChannelKey(row.channelId, row.version), metadata);
    }
    return capabilities;
  }

  async adoptedPromptRefs(ownerId: string, brandId: string, slotIds: string[]) {
    const refs = new Map<string, { promptSetId: string; questionId: string }>();
    for (const ids of chunkIds(slotIds)) {
      const built = adoptedPromptQuery(brandId, ownerId, ids);
      const rows = await this.query(built.sql, built.values);
      for (const row of z.array(adoptedPromptSchema).parse(rows)) {
        refs.set(row.slotId, { promptSetId: row.promptSetId, questionId: row.questionId });
      }
    }
    return refs;
  }

  async listScopedObservationIds(input: ScopedObservationInput & { observedRegion: string }) {
    const { sql, values } = scopedObservationIdsQuery(input);
    const rows = z.array(z.object({ id: brandIdSchema })).parse(await this.query(sql, values));
    return new Set(rows.map((row) => row.id));
  }

  async listScopedObservations(input: ScopedObservationInput) {
    const built = scopedObservationQuery(input);
    const rows = await this.query(built.sql, built.values);

    return rows.map((row) => ({
      observation: observationRow.parse(row.captureMethod === "official_api" && row.sourceMode === "model_api"
        ? { ...row, networkTrigger: parseOfficialReceipt(typeof row.officialReceipt === "string" ? row.officialReceipt : null)?.networkTrigger ?? "unknown" }
        : row),
      questionId: row.questionId == null ? null : brandIdSchema.parse(row.questionId),
      promptSetId: row.promptSetId == null ? null : brandIdSchema.parse(row.promptSetId),
      promptSetVersion: row.promptSetVersion == null ? null : z.int().positive().parse(row.promptSetVersion),
      naturalQuestion: row.naturalQuestion == null ? null : z.coerce.number().int().min(0).max(1).parse(row.naturalQuestion),
      adoptedProtocolSlotId: row.adoptedProtocolSlotId == null ? null : brandIdSchema.parse(row.adoptedProtocolSlotId),
      protocol: row.protocolId == null ? null : {
        id: brandIdSchema.parse(row.protocolId),
        version: z.int().positive().parse(row.protocolVersion),
        targetRegion: z.string().parse(row.protocolRegion),
        timezone: z.string().parse(row.protocolTimezone),
        searchPolicy: row.protocolSearchPolicy == null ? null : searchPolicySchema.nullable().catch(null).parse(row.protocolSearchPolicy),
      },
      runSearchPolicy: row.runSearchPolicy == null ? null : searchPolicySchema.nullable().catch(null).parse(row.runSearchPolicy),
      protocolSearchPolicy: row.protocolSearchPolicy == null ? null : searchPolicySchema.nullable().catch(null).parse(row.protocolSearchPolicy),
      channelNativeSearch: typeof row.channelNativeSearch === "string" ? row.channelNativeSearch : null,
      channelModelVersion: typeof row.channelModelVersion === "string" ? row.channelModelVersion : null,
      officialReceipt: typeof row.officialReceipt === "string" ? row.officialReceipt : null,
      mentioned: row.mentioned == null ? null : triStateSchema.parse(row.mentioned),
      recommended: row.recommended == null ? null : triStateSchema.parse(row.recommended),
      officialSiteCited: row.officialSiteCited == null ? null : triStateSchema.parse(row.officialSiteCited),
      analysisVersion: row.analysisVersion == null ? null : z.coerce.number().int().positive().parse(row.analysisVersion),
      analysisRuleVersion: row.analysisRuleVersion == null ? null : z.string().parse(row.analysisRuleVersion),
      analysisEntityVersion: row.analysisEntityVersion == null ? null : z.int().positive().parse(row.analysisEntityVersion),
      analysisStatus: row.analysisStatus,
      runId: row.runId == null ? null : brandIdSchema.parse(row.runId),
      searchRequired: Number(row.searchRequired) === 1,
      newSessionRequired: Number(row.newSessionRequired) === 1,
      channelId: typeof row.channelId === "string" && row.channelId.length > 0 ? row.channelId : null,
      channelVersion: row.channelVersion == null ? null : z.coerce.number().int().positive().parse(row.channelVersion),
    }));
  }

  async listScopedOfficialChannels(input: ScopedObservationInput) {
    const built = scopedOfficialChannelsQuery(input);
    return z.array(z.object({
      channelId: z.string().nullable(),
      channelVersion: z.coerce.number().int().positive().nullable(),
    })).parse(await this.query(built.sql, built.values));
  }

  async listAnswerContexts(ownerId: string, brandId: string, observationIds: readonly string[], includeOriginal: boolean) {
    const found = new Map<string, z.infer<typeof answerListContextRow>>();
    for (const ids of chunkIds([...observationIds])) {
      const built = answerListContextQuery(ownerId, brandId, ids, includeOriginal);
      const rows = await this.query(built.sql, built.values);
      for (const row of z.array(answerListContextRow).parse(rows)) found.set(row.observationId, row);
    }
    return found;
  }
}
