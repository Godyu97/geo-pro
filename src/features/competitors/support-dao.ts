import "server-only";

import { z } from "zod";
import { searchPolicySchema } from "../../lib/ai/native-search.ts";
import { queryWithParameters, type QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { networkModes } from "../capabilities/contracts.ts";
import { citationSetStates, nativeCitationOrigins, networkTriggers, triStateSchema } from "../evidence/contracts.ts";
import { evidenceIdChunk, observationScope, type ScopedObservationInput } from "../evidence/dao.ts";

export const supportAnswerLimit = 1_000;

const answerRow = z.object({
  id: brandIdSchema,
  questionId: brandIdSchema,
  questionText: z.string(),
  promptSetId: brandIdSchema,
  promptSetVersion: z.int().positive(),
  channelId: z.string(),
  channelVersion: z.int().positive(),
  protocolId: brandIdSchema.nullable(),
  protocolVersion: z.int().positive().nullable(),
  timezone: z.string().nullable(),
  language: z.string(),
  entityVersion: z.int().positive(),
  targetRegion: z.string(),
  observedRegion: z.string(),
  requestedNetworkMode: z.enum(networkModes),
  networkTrigger: z.enum(networkTriggers),
  newSession: triStateSchema,
  productMode: triStateSchema,
  searchRequired: z.coerce.number().transform((value) => value === 1),
  newSessionRequired: z.coerce.number().transform((value) => value === 1),
  searchPolicy: searchPolicySchema.nullable().optional().catch(null),
  protocolSearchPolicy: searchPolicySchema.nullable().optional().catch(null),
  hasProtocol: z.coerce.number().transform((value) => value === 1).optional(),
  nativeSearch: z.string().nullable().optional(),
  channelModelVersion: z.string().nullable().optional(),
  officialReceipt: z.string().nullable().optional(),
  evidenceState: z.enum(["complete", "contested"]),
  citationSetState: z.enum(citationSetStates),
  analysisRuleVersion: z.string().nullable(),
});

const citationFlags = z.object({
  observationId: brandIdSchema,
  supports: z.coerce.number(),
  unknownOwnership: z.coerce.number(),
  limited: z.coerce.number(),
  unjudged: z.coerce.number(),
});

export function supportPopulationQuery(scope: ScopedObservationInput) {
  const { sql, filters, values } = observationScope(scope);
  return {
    sql: `SELECT o.id, o.question_text AS "questionText", o.citation_set_state AS "citationSetState",
      o.evidence_state AS "evidenceState", o.language, o.entity_version AS "entityVersion",
      o.target_region AS "targetRegion", o.observed_region AS "observedRegion",
      o.requested_network_mode AS "requestedNetworkMode", o.network_trigger AS "networkTrigger",
      o.new_session AS "newSession", o.product_mode AS "productMode",
      s.question_id AS "questionId", s.channel_id AS "channelId", s.channel_version AS "channelVersion",
      r.prompt_set_id AS "promptSetId", r.prompt_set_version AS "promptSetVersion",
      p.protocol_id AS "protocolId", p.version AS "protocolVersion", p.timezone,
      p.search_required AS "searchRequired", p.new_session_required AS "newSessionRequired",
      r.search_policy AS "searchPolicy", p.search_policy AS "protocolSearchPolicy",
      CASE WHEN pin.run_id IS NOT NULL AND p.protocol_id IS NOT NULL THEN 1 ELSE 0 END AS "hasProtocol",
      cv.native_search AS "nativeSearch", cv.model_version AS "channelModelVersion",
      CASE WHEN adopted.raw_text = o.answer_text AND o.capture_method = 'official_api' THEN adopted.receipt END AS "officialReceipt",
      (SELECT a.rule_version FROM answer_analysis_version a
        WHERE a.observation_id = o.id AND a.brand_id = o.brand_id
        ORDER BY a.version DESC LIMIT 1) AS "analysisRuleVersion"
    ${sql}
    JOIN monitoring_attempt adopted ON adopted.id = s.adopted_attempt_id AND adopted.id = o.attempt_id
      AND adopted.slot_id = s.id AND adopted.run_id = r.id AND adopted.brand_id = o.brand_id
      AND adopted.disposition = 'adopted' AND adopted.synthetic = 0
    LEFT JOIN capability_version cv ON cv.channel_id = s.channel_id AND cv.version = s.channel_version
    LEFT JOIN run_protocol_pin pin ON pin.run_id = r.id
    LEFT JOIN sampling_protocol p ON p.protocol_id = pin.protocol_id AND p.version = pin.version
      AND pin.brand_id = o.brand_id AND pin.owner_id = o.owner_id
      AND p.brand_id = o.brand_id AND p.owner_id = o.owner_id AND p.status = 'frozen'
    WHERE ${filters.join(" AND ")}
      AND s.natural_question = 1 AND o.evidence_state IN ('complete', 'contested')
      AND o.capture_method <> 'isolated' AND TRIM(o.answer_text) <> ''
      AND r.region = o.target_region AND (pin.run_id IS NULL OR p.target_region = o.target_region)
      AND (o.observed_region = 'unknown' OR o.observed_region = o.target_region)
      AND r.language = o.language AND r.requested_network_mode = o.requested_network_mode
    ORDER BY o.captured_at DESC, o.id DESC LIMIT ?`,
    values: [...values, supportAnswerLimit + 1],
  };
}

export function supportCitationFlagsQuery(ownerId: string, brandId: string, observationIds: readonly string[]) {
  const judged = "i.state = 'resolved' AND i.support IN ('supports', 'does_not_support')";
  const limited = "i.state = 'limited' OR i.page_live = 0 OR c.page_status = 'restricted'";
  return {
    sql: `SELECT c.observation_id AS "observationId",
      MAX(CASE WHEN c.ownership = 'third_party' AND ${judged} AND i.support = 'supports' THEN 1 ELSE 0 END) AS supports,
      MAX(CASE WHEN c.ownership = 'unknown' THEN 1 ELSE 0 END) AS "unknownOwnership",
      MAX(CASE WHEN c.ownership = 'third_party' AND (${limited}) AND NOT COALESCE(${judged}, FALSE)
        THEN 1 ELSE 0 END) AS limited,
      MAX(CASE WHEN c.ownership = 'third_party' AND NOT COALESCE(${limited}, FALSE)
        AND NOT COALESCE(${judged}, FALSE) THEN 1 ELSE 0 END) AS unjudged
    FROM answer_citation c
    LEFT JOIN source_inspection i ON i.citation_id = c.id AND i.brand_id = c.brand_id AND i.owner_id = ?
    WHERE c.brand_id = ? AND c.citation_origin IN (${nativeCitationOrigins.map(() => "?").join(", ")})
      AND c.observation_id IN (${observationIds.map(() => "?").join(", ")})
    GROUP BY c.observation_id`,
    values: [ownerId, brandId, ...nativeCitationOrigins, ...observationIds],
  };
}

export type SupportAnswerRow = z.infer<typeof answerRow>;
export type SupportCitationFlags = z.infer<typeof citationFlags>;

export class SupportDao {
  private readonly db: QueryConnection;

  constructor(db: QueryConnection) {
    this.db = db;
  }

  async population(scope: ScopedObservationInput) {
    const query = supportPopulationQuery(scope);
    return z.array(answerRow).parse(await queryWithParameters(this.db, query.sql, query.values));
  }

  async citationFlags(ownerId: string, brandId: string, ids: readonly string[]) {
    const flags = new Map<string, SupportCitationFlags>();
    for (let index = 0; index < ids.length; index += evidenceIdChunk) {
      const query = supportCitationFlagsQuery(ownerId, brandId, ids.slice(index, index + evidenceIdChunk));
      const rows = await queryWithParameters(this.db, query.sql, query.values);
      for (const row of z.array(citationFlags).parse(rows)) flags.set(row.observationId, row);
    }
    return flags;
  }
}
