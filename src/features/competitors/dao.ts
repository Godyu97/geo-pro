import "server-only";

import { z } from "zod";
import { searchPolicySchema } from "../../lib/ai/native-search.ts";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { networkModes } from "../capabilities/contracts.ts";
import { citationOrigins, networkTriggers, pageStatuses, sourceModes, triStateSchema } from "../evidence/contracts.ts";
import { observationScope, type ScopedObservationInput } from "../evidence/dao.ts";

type SourceMode = (typeof sourceModes)[number];

export const gapAnswerLimit = 1_000;

const gapCandidateRow = z.object({
  observationId: brandIdSchema,
  questionText: z.string(),
  targetMention: triStateSchema.nullable(),
  competitorLabel: z.string(),
  competitorMention: triStateSchema.nullable(),
  evidenceState: z.enum(["complete", "contested"]),
  requestedNetworkMode: z.enum(networkModes),
  networkTrigger: z.enum(networkTriggers),
  newSession: triStateSchema,
  searchRequired: z.coerce.number().transform((value) => value === 1),
  newSessionRequired: z.coerce.number().transform((value) => value === 1),
  searchPolicy: searchPolicySchema.nullable().optional().catch(null),
  protocolSearchPolicy: searchPolicySchema.nullable().optional().catch(null),
  hasProtocol: z.coerce.number().transform((value) => value === 1).optional(),
  nativeSearch: z.string().nullable().optional(),
  channelModelVersion: z.string().nullable().optional(),
  officialReceipt: z.string().nullable().optional(),
});

export function gapCandidatesQuery(scope: ScopedObservationInput, setId: string, labels: readonly string[]) {
  const { sql, filters, values } = observationScope(scope);
  return {
    sql: `WITH candidates AS (
      SELECT o.id, o.brand_id, o.owner_id, o.captured_at, o.question_text, o.evidence_state,
        o.requested_network_mode, o.network_trigger, o.new_session, p.search_required, p.new_session_required,
        r.search_policy AS search_policy, p.search_policy AS protocol_search_policy,
        CASE WHEN pin.run_id IS NOT NULL AND p.protocol_id IS NOT NULL THEN 1 ELSE 0 END AS has_protocol,
        cv.native_search AS native_search, cv.model_version AS channel_model_version,
        CASE WHEN adopted.raw_text = o.answer_text AND o.capture_method = 'official_api' THEN adopted.receipt END AS official_receipt,
        (SELECT CASE WHEN a.status = 'classified' THEN a.mentioned END
          FROM answer_analysis_version a
          WHERE a.observation_id = o.id AND a.brand_id = o.brand_id AND a.entity_version = o.entity_version
          ORDER BY a.version DESC LIMIT 1) AS target_mention
      ${sql}
      LEFT JOIN monitoring_attempt adopted ON adopted.id = o.attempt_id AND adopted.id = s.adopted_attempt_id
        AND adopted.slot_id = s.id AND adopted.run_id = r.id AND adopted.brand_id = o.brand_id
        AND adopted.disposition = 'adopted' AND adopted.synthetic = 0
      LEFT JOIN capability_version cv ON cv.channel_id = s.channel_id AND cv.version = s.channel_version
      LEFT JOIN run_protocol_pin pin ON pin.run_id = r.id
      LEFT JOIN sampling_protocol p ON p.protocol_id = pin.protocol_id AND p.version = pin.version
        AND p.brand_id = o.brand_id AND p.owner_id = o.owner_id AND p.status = 'frozen'
      WHERE ${filters.join(" AND ")}
        AND o.evidence_state IN ('complete', 'contested') AND TRIM(o.answer_text) <> ''
        AND ((o.capture_method IN ('manual', 'assisted') AND o.attempt_id IS NULL) OR adopted.id IS NOT NULL)
        AND o.capture_method <> 'isolated'
        AND (o.observed_region = 'unknown' OR o.observed_region = o.target_region)
        AND (r.id IS NULL OR (r.region = o.target_region AND r.language = o.language
          AND r.requested_network_mode = o.requested_network_mode))
        AND (pin.run_id IS NULL OR (pin.brand_id = o.brand_id AND pin.owner_id = o.owner_id
          AND p.target_region = o.target_region))
      ORDER BY o.captured_at DESC, o.id DESC LIMIT ?
    ), selected_labels(label) AS (VALUES ${labels.map(() => "(?)").join(", ")})
    SELECT c.id AS "observationId", c.question_text AS "questionText", c.target_mention AS "targetMention",
      c.evidence_state AS "evidenceState", c.requested_network_mode AS "requestedNetworkMode",
      c.network_trigger AS "networkTrigger", c.new_session AS "newSession",
      c.search_required AS "searchRequired", c.new_session_required AS "newSessionRequired",
      c.search_policy AS "searchPolicy", c.protocol_search_policy AS "protocolSearchPolicy",
      c.has_protocol AS "hasProtocol", c.native_search AS "nativeSearch",
      c.channel_model_version AS "channelModelVersion", c.official_receipt AS "officialReceipt",
      selected.label AS "competitorLabel",
      (SELECT m.mention_state FROM competitor_mention m
       WHERE m.set_id = ? AND m.observation_id = c.id AND m.competitor_label = selected.label
         AND m.brand_id = c.brand_id AND m.owner_id = c.owner_id) AS "competitorMention"
    FROM candidates c
    CROSS JOIN selected_labels selected
    ORDER BY c.captured_at DESC, c.id DESC`,
    values: [...values, gapAnswerLimit + 1, ...labels, setId],
  };
}

const researchBriefSourceRow = z.object({
  citationId: brandIdSchema,
  observationId: brandIdSchema,
  citationOrigin: z.enum(citationOrigins),
  rawUrl: z.string(),
  pageStatus: z.enum(pageStatuses),
  hasAnswer: z.coerce.number().transform((value) => value === 1),
});

export function researchBriefSourcesQuery(ownerId: string, brandId: string, citationIds: readonly string[]) {
  return {
    sql: `SELECT c.id AS "citationId", o.id AS "observationId", c.citation_origin AS "citationOrigin",
      c.raw_url AS "rawUrl", c.page_status AS "pageStatus",
      CASE WHEN TRIM(o.answer_text) <> '' THEN 1 ELSE 0 END AS "hasAnswer"
      FROM answer_citation c
      JOIN answer_observation o ON o.id = c.observation_id AND o.brand_id = c.brand_id
      WHERE c.brand_id = ? AND o.owner_id = ? AND c.id IN (${citationIds.map(() => "?").join(", ")})`,
    values: [brandId, ownerId, ...citationIds],
  };
}

const setRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  version: z.number().int().positive(),
  labelsJson: z.string(),
  createdAt: z.iso.datetime({ precision: 3 }),
});

const mentionRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  setId: brandIdSchema,
  observationId: brandIdSchema,
  competitorLabel: z.string().min(1),
  mentionState: z.enum(["true", "false", "unknown"]),
  ordered: z.union([z.literal(0), z.literal(1)]),
  position: z.number().int().positive().nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
});

const mentionDetailRow = mentionRow.extend({
  questionId: z.string().min(1).nullable(),
  questionText: z.string(),
});

export type CompetitorSetRow = z.infer<typeof setRow>;
export type CompetitorMentionRow = z.infer<typeof mentionRow>;
export type CompetitorMentionDetailRow = z.infer<typeof mentionDetailRow>;

const flag = z.union([z.literal(0), z.literal(1)]);
const inspectionRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  citationId: brandIdSchema,
  state: z.enum(["observed", "resolved", "limited", "unknown"]),
  support: z.enum(["supports", "does_not_support", "unknown"]),
  pageLive: flag,
  readable: flag,
  authorKnown: flag,
  supportsBrand: flag,
  supportedClaim: z.string().nullable(),
  factVersionId: brandIdSchema.nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});
const citationViewRow = z.object({
  citationId: brandIdSchema,
  observationId: brandIdSchema,
  rawUrl: z.string(),
  normalizedUrl: z.string(),
  citationOrigin: z.enum(citationOrigins),
  ownership: z.string(),
  pageStatus: z.string(),
  state: z.enum(["observed", "resolved", "limited", "unknown"]).nullable(),
  support: z.enum(["supports", "does_not_support", "unknown"]).nullable(),
  pageLive: flag.nullable(),
  readable: flag.nullable(),
  authorKnown: flag.nullable(),
  supportsBrand: flag.nullable(),
  supportedClaim: z.string().nullable(),
  factVersionId: brandIdSchema.nullable(),
});
const citationWorkspaceRow = citationViewRow.extend({
  questionText: z.string(),
  questionId: brandIdSchema.nullable(),
  promptSetId: brandIdSchema.nullable(),
  channelId: z.string().nullable(),
  channelVersion: z.coerce.number().int().positive().nullable(),
  channelDisplayName: z.string().nullable(),
});

const citationColumns = `c.id AS "citationId", c.observation_id AS "observationId", c.raw_url AS "rawUrl",
  c.normalized_url AS "normalizedUrl", c.citation_origin AS "citationOrigin", c.ownership, c.page_status AS "pageStatus",
  i.state, i.support, i.page_live AS "pageLive", i.readable,
  i.author_known AS "authorKnown", i.supports_brand AS "supportsBrand",
  i.supported_claim AS "supportedClaim", i.fact_version_id AS "factVersionId",
  o.question_text AS "questionText", r.prompt_set_id AS "promptSetId",
  CASE WHEN r.id IS NOT NULL THEN s.question_id END AS "questionId",
  CASE WHEN r.id IS NOT NULL THEN s.channel_id END AS "channelId",
  CASE WHEN r.id IS NOT NULL THEN s.channel_version END AS "channelVersion",
  cv.display_name AS "channelDisplayName"`;
const citationInspectionJoin = `LEFT JOIN source_inspection i
  ON i.citation_id = c.id AND i.brand_id = c.brand_id AND i.owner_id = o.owner_id`;
const citationChannelJoin = `LEFT JOIN capability_version cv ON r.id IS NOT NULL
  AND cv.channel_id = s.channel_id AND cv.version = s.channel_version`;
const citationPageSize = 50;
const citationSummaryLimit = 200;
const citationSummaryRow = citationViewRow.pick({
  observationId: true, normalizedUrl: true, citationOrigin: true, state: true, support: true,
});

function citationScope(scope: ScopedObservationInput) {
  const { sql, filters, values } = observationScope(scope);
  return {
    from: `${sql} JOIN answer_citation c ON c.observation_id = o.id AND c.brand_id = o.brand_id`,
    where: `c.brand_id = ? AND ${filters.join(" AND ")}`,
    values: [scope.brandId, ...values],
  };
}

export type SourceInspectionRow = z.infer<typeof inspectionRow>;
export type CitationSourceRow = z.infer<typeof citationViewRow>;

const setColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", version, labels_json AS "labelsJson", created_at AS "createdAt"`;
const inspectionColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", citation_id AS "citationId",
  state, support, page_live AS "pageLive", readable, author_known AS "authorKnown",
  supports_brand AS "supportsBrand", supported_claim AS "supportedClaim", fact_version_id AS "factVersionId",
  created_at AS "createdAt", updated_at AS "updatedAt"`;
const briefColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", question_cluster AS "questionCluster",
  gap, facts_json AS "factsJson", source_ids_json AS "sourceIdsJson", status,
  content_brief_id AS "contentBriefId", optimization_task_id AS "optimizationTaskId",
  created_at AS "createdAt", updated_at AS "updatedAt"`;
const briefRow = z.object({
  id: brandIdSchema,
  brandId: brandIdSchema,
  ownerId: z.string().min(1),
  questionCluster: z.string(),
  gap: z.string(),
  factsJson: z.string(),
  sourceIdsJson: z.string(),
  status: z.enum(["proposed", "accepted", "dismissed"]),
  contentBriefId: brandIdSchema.nullable(),
  optimizationTaskId: brandIdSchema.nullable(),
  createdAt: z.iso.datetime({ precision: 3 }),
  updatedAt: z.iso.datetime({ precision: 3 }),
});
export type ResearchBriefRow = z.infer<typeof briefRow>;
const mentionColumns = `id, brand_id AS "brandId", owner_id AS "ownerId", set_id AS "setId",
  observation_id AS "observationId", competitor_label AS "competitorLabel", mention_state AS "mentionState", "ordered", position, created_at AS "createdAt"`;

export class CompetitorDao {
  private readonly db: QueryConnection;

  constructor(db: QueryConnection) {
    this.db = db;
  }

  async ownedBrand(ownerId: string, brandId: string) {
    const [row] = await queryWithParameters(
      this.db,
      "SELECT id FROM brand WHERE id = ? AND owner_id = ? AND frozen_at IS NULL",
      [brandId, ownerId],
    );
    return Boolean(row);
  }

  async observationOwned(ownerId: string, brandId: string, observationId: string) {
    const [row] = await queryWithParameters(
      this.db,
      "SELECT id FROM answer_observation WHERE id = ? AND brand_id = ? AND owner_id = ?",
      [observationId, brandId, ownerId],
    );
    return Boolean(row);
  }

  async listSets(ownerId: string, brandId: string) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT ${setColumns} FROM competitor_set WHERE owner_id = ? AND brand_id = ? ORDER BY version ASC, id ASC`,
      [ownerId, brandId],
    );
    return rows.map((row) => setRow.parse(row));
  }

  async insertSet(row: CompetitorSetRow) {
    await queryWithParameters(
      this.db,
      `INSERT INTO competitor_set (id, brand_id, owner_id, version, labels_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.id, row.brandId, row.ownerId, row.version, row.labelsJson, row.createdAt],
    );
  }

  async findMention(setId: string, observationId: string, label: string) {
    const [row] = await queryWithParameters(
      this.db,
      `SELECT ${mentionColumns} FROM competitor_mention
       WHERE set_id = ? AND observation_id = ? AND competitor_label = ?`,
      [setId, observationId, label],
    );
    return row ? mentionRow.parse(row) : null;
  }

  async listObservationMentions(setId: string, observationId: string) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT ${mentionColumns} FROM competitor_mention
       WHERE set_id = ? AND observation_id = ?`,
      [setId, observationId],
    );
    return rows.map((row) => mentionRow.parse(row));
  }

  async insertMention(row: CompetitorMentionRow) {
    await queryWithParameters(
      this.db,
      `INSERT INTO competitor_mention (
        id, brand_id, owner_id, set_id, observation_id, competitor_label, mention_state, "ordered", position, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.setId, row.observationId, row.competitorLabel,
        row.mentionState, row.ordered, row.position, row.createdAt,
      ],
    );
  }

  async defaultTrack(ownerId: string, brandId: string): Promise<SourceMode> {
    const [row] = await queryWithParameters(
      this.db,
      `SELECT source_mode AS "sourceMode" FROM answer_observation
       WHERE brand_id = ? AND owner_id = ? ORDER BY source_mode DESC LIMIT 1`,
      [brandId, ownerId],
    );
    return z.enum(sourceModes).parse(row?.sourceMode ?? "model_api");
  }

  async listMentions(ownerId: string, brandId: string, setId: string, track?: SourceMode) {
    const from = `FROM competitor_mention m
       JOIN answer_observation o ON o.id = m.observation_id AND o.brand_id = m.brand_id AND o.owner_id = m.owner_id`;
    const where = `WHERE m.owner_id = ? AND m.brand_id = ? AND m.set_id = ?${track ? " AND o.source_mode = ?" : ""}`;
    const values = track ? [ownerId, brandId, setId, track] : [ownerId, brandId, setId];
    const countRows = await queryWithParameters(
      this.db,
      `SELECT COUNT(*) AS "count" ${from} ${where}`,
      values,
    );
    const count = z.object({ count: z.coerce.number().int().nonnegative() }).parse(countRows[0]).count;
    if (count > 5000) return { truncated: true as const, rows: [] as CompetitorMentionDetailRow[] };
    const rows = await queryWithParameters(
      this.db,
      `SELECT m.id, m.brand_id AS "brandId", m.owner_id AS "ownerId", m.set_id AS "setId",
              m.observation_id AS "observationId", m.competitor_label AS "competitorLabel",
              m.mention_state AS "mentionState", m."ordered", m.position, m.created_at AS "createdAt",
              CASE WHEN s.brand_id = o.brand_id THEN s.question_id ELSE NULL END AS "questionId",
              o.question_text AS "questionText"
       ${from}
       LEFT JOIN monitoring_slot s ON s.id = o.slot_id
       ${where}
       ORDER BY m.created_at ASC, m.id ASC`,
      values,
    );
    return { truncated: false as const, rows: rows.map((row) => mentionDetailRow.parse(row)) };
  }

  async listGapCandidates(scope: ScopedObservationInput, setId: string, labels: readonly string[]) {
    const { sql, values } = gapCandidatesQuery(scope, setId, labels);
    return z.array(gapCandidateRow).parse(await queryWithParameters(this.db, sql, values));
  }

  async citationOwned(ownerId: string, brandId: string, citationId: string) {
    const [row] = await queryWithParameters(
      this.db,
      `SELECT c.id FROM answer_citation c
       JOIN answer_observation o ON o.id = c.observation_id
       WHERE c.id = ? AND c.brand_id = ? AND o.brand_id = ? AND o.owner_id = ?`,
      [citationId, brandId, brandId, ownerId],
    );
    return Boolean(row);
  }

  async findInspection(citationId: string) {
    const [row] = await queryWithParameters(
      this.db,
      `SELECT ${inspectionColumns} FROM source_inspection WHERE citation_id = ?`,
      [citationId],
    );
    return row ? inspectionRow.parse(row) : null;
  }

  async insertInspection(row: SourceInspectionRow) {
    await queryWithParameters(
      this.db,
      `INSERT INTO source_inspection (
        id, brand_id, owner_id, citation_id, state, support, page_live, readable,
        author_known, supports_brand, supported_claim, fact_version_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.citationId, row.state, row.support, row.pageLive,
        row.readable, row.authorKnown, row.supportsBrand, row.supportedClaim, row.factVersionId,
        row.createdAt, row.updatedAt,
      ],
    );
  }

  async updateInspection(row: SourceInspectionRow) {
    await queryWithParameters(
      this.db,
      `UPDATE source_inspection SET
        state = ?, support = ?, page_live = ?, readable = ?, author_known = ?, supports_brand = ?,
        supported_claim = ?, fact_version_id = ?, updated_at = ?
       WHERE id = ? AND brand_id = ? AND owner_id = ? AND citation_id = ?`,
      [
        row.state, row.support, row.pageLive, row.readable, row.authorKnown, row.supportsBrand,
        row.supportedClaim, row.factVersionId, row.updatedAt,
        row.id, row.brandId, row.ownerId, row.citationId,
      ],
    );
  }

  async approvedFact(ownerId: string, brandId: string, factVersionId: string) {
    const [row] = await queryWithParameters(
      this.db,
      `SELECT f.id, f.content
       FROM brand_fact_version f
       JOIN brand b ON b.id = f.brand_id
       WHERE f.brand_id = ? AND f.id = ? AND b.owner_id = ? AND b.frozen_at IS NULL
         AND f.state = 'approved' AND f.revoked_at IS NULL`,
      [brandId, factVersionId, ownerId],
    );
    return row ? z.object({ id: brandIdSchema, content: z.string() }).parse(row) : null;
  }

  async listApprovedFacts(ownerId: string, brandId: string) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT f.id, f.content
       FROM brand_fact_version f
       JOIN brand b ON b.id = f.brand_id
       WHERE f.brand_id = ? AND b.owner_id = ? AND b.frozen_at IS NULL
         AND f.state = 'approved' AND f.revoked_at IS NULL
         AND f.version = (
           SELECT MAX(v.version) FROM brand_fact_version v
           WHERE v.brand_id = f.brand_id AND v.fact_id = f.fact_id
         )
       ORDER BY f.created_at DESC, f.id DESC
       LIMIT 20`,
      [brandId, ownerId],
    );
    return rows.map((row) => z.object({ id: brandIdSchema, content: z.string() }).parse(row));
  }

  async listCitationSources(scope: ScopedObservationInput, after?: string) {
    const { from, where, values } = citationScope(scope);
    let boundary = "";
    const boundaryValues: QueryValue[] = [];
    if (after) {
      const [anchor] = await queryWithParameters(
        this.db, `SELECT c.created_at ${from} WHERE ${where} AND c.id = ?`, [...values, after],
      );
      if (!anchor) return null;
      boundary = " AND (c.created_at, c.id) > (?, ?)";
      boundaryValues.push(z.string().parse(anchor.created_at), after);
    }
    const rows = await queryWithParameters(
      this.db,
      `SELECT ${citationColumns}
       ${from} ${citationInspectionJoin} ${citationChannelJoin}
       WHERE ${where}${boundary}
       ORDER BY c.created_at ASC, c.id ASC LIMIT ${citationPageSize + 1}`,
      [...values, ...boundaryValues],
    );
    const page = rows.slice(0, citationPageSize).map((row) => citationWorkspaceRow.parse(row));
    return { rows: page, nextCursor: rows.length > citationPageSize ? page.at(-1)?.citationId ?? null : null };
  }

  async findCitationSource(scope: ScopedObservationInput, citationId: string) {
    const { from, where, values } = citationScope(scope);
    const [row] = await queryWithParameters(
      this.db,
      `SELECT ${citationColumns}
       ${from} ${citationInspectionJoin} ${citationChannelJoin}
       WHERE ${where} AND c.id = ?`,
      [...values, citationId],
    );
    return row ? citationWorkspaceRow.parse(row) : null;
  }

  async listCitationSummary(scope: ScopedObservationInput) {
    const { from, where, values } = citationScope(scope);
    const rows = await queryWithParameters(
      this.db,
      `SELECT c.observation_id AS "observationId", c.normalized_url AS "normalizedUrl",
              c.citation_origin AS "citationOrigin", i.state, i.support
       ${from} ${citationInspectionJoin}
       WHERE ${where} LIMIT ${citationSummaryLimit + 1}`,
      values,
    );
    if (rows.length > citationSummaryLimit) return { truncated: true, rows: [] };
    return { truncated: false, rows: rows.map((row) => citationSummaryRow.parse(row)) };
  }

  async listRecentObservations(ownerId: string, brandId: string, track: SourceMode) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT o.id, o.question_text AS "questionText",
              CASE WHEN s.brand_id = o.brand_id THEN s.question_id ELSE NULL END AS "questionId"
       FROM answer_observation o
       LEFT JOIN monitoring_slot s ON s.id = o.slot_id
       WHERE o.owner_id = ? AND o.brand_id = ? AND o.source_mode = ?
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT 20`,
      [ownerId, brandId, track],
    );
    return rows.map((row) => z.object({
      id: brandIdSchema,
      questionText: z.string(),
      questionId: z.string().min(1).nullable(),
    }).parse(row));
  }

  async citationIdsOwned(ownerId: string, brandId: string, citationIds: readonly string[]) {
    if (citationIds.length === 0) return [];
    const rows = await queryWithParameters(
      this.db,
      `SELECT c.id FROM answer_citation c
       JOIN answer_observation o ON o.id = c.observation_id
       WHERE c.brand_id = ? AND o.brand_id = ? AND o.owner_id = ?
         AND c.id IN (${citationIds.map(() => "?").join(", ")})`,
      [brandId, brandId, ownerId, ...citationIds],
    );
    return rows.map((row) => z.object({ id: brandIdSchema }).parse(row).id);
  }

  async insertBrief(row: {
    id: string;
    brandId: string;
    ownerId: string;
    questionCluster: string;
    gap: string;
    factsJson: string;
    sourceIdsJson: string;
    status: "proposed" | "accepted" | "dismissed";
    createdAt: string;
    updatedAt: string;
  }) {
    await queryWithParameters(
      this.db,
      `INSERT INTO research_brief (
        id, brand_id, owner_id, question_cluster, gap, facts_json, source_ids_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id, row.brandId, row.ownerId, row.questionCluster, row.gap, row.factsJson,
        row.sourceIdsJson, row.status, row.createdAt, row.updatedAt,
      ],
    );
  }

  async listBriefs(ownerId: string, brandId: string) {
    const rows = await queryWithParameters(
      this.db,
      `SELECT ${briefColumns}
       FROM research_brief
       WHERE owner_id = ? AND brand_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 50`,
      [ownerId, brandId],
    );
    return rows.map((row) => briefRow.parse(row));
  }

  async listBriefSources(ownerId: string, brandId: string, citationIds: readonly string[]) {
    if (citationIds.length === 0) return [];
    const { sql, values } = researchBriefSourcesQuery(ownerId, brandId, citationIds);
    return z.array(researchBriefSourceRow).parse(await queryWithParameters(this.db, sql, values));
  }

  async lockBrief(ownerId: string, brandId: string, briefId: string) {
    const lock = this.db.kind === "postgresql" ? " FOR UPDATE" : "";
    const [row] = await queryWithParameters(
      this.db,
      `SELECT ${briefColumns} FROM research_brief
       WHERE id = ? AND brand_id = ? AND owner_id = ?${lock}`,
      [briefId, brandId, ownerId],
    );
    return row ? briefRow.parse(row) : null;
  }

  async attachHandoff(
    ownerId: string,
    brandId: string,
    briefId: string,
    column: "content_brief_id" | "optimization_task_id",
    targetId: string,
    updatedAt: string,
  ) {
    const rows = await queryWithParameters(
      this.db,
      `UPDATE research_brief SET ${column} = ?, updated_at = ?
       WHERE id = ? AND brand_id = ? AND owner_id = ? AND status = 'accepted' AND ${column} IS NULL
       RETURNING id`,
      [targetId, updatedAt, briefId, brandId, ownerId],
    );
    return rows.length === 1;
  }

  async citationUrls(ownerId: string, brandId: string, citationIds: readonly string[]) {
    if (citationIds.length === 0) return [];
    const rows = await queryWithParameters(
      this.db,
      `SELECT c.id, c.normalized_url AS "normalizedUrl"
       FROM answer_citation c
       JOIN answer_observation o ON o.id = c.observation_id
       WHERE c.brand_id = ? AND o.brand_id = ? AND o.owner_id = ?
         AND c.id IN (${citationIds.map(() => "?").join(", ")})`,
      [brandId, brandId, ownerId, ...citationIds],
    );
    const byId = new Map(rows.map((row) => {
      const parsed = z.object({ id: brandIdSchema, normalizedUrl: z.string() }).parse(row);
      return [parsed.id, parsed.normalizedUrl] as const;
    }));
    return citationIds.flatMap((id) => {
      const url = byId.get(id);
      return url ? [url] : [];
    });
  }

  async updateBriefStatus(ownerId: string, brandId: string, briefId: string, status: "accepted" | "dismissed", updatedAt: string) {
    const rows = await queryWithParameters(
      this.db,
      `UPDATE research_brief SET status = ?, updated_at = ?
       WHERE id = ? AND brand_id = ? AND owner_id = ? AND status = 'proposed'
       RETURNING id`,
      [status, updatedAt, briefId, brandId, ownerId],
    );
    return rows.length === 1;
  }
}
