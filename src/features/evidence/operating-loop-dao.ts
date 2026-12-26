import "server-only";

import { z } from "zod";
import { searchPolicySchema } from "../../lib/ai/native-search.ts";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { functionalMockMarker } from "../functional-mock/mode.ts";
import { summarizePromptSet } from "../monitoring/readiness.ts";
import { draftContent } from "../prompts/contracts.ts";
import { isTimeZone } from "../sampling-plans/due-window.ts";
import { defaultLoopTimezone, type OperatingLoopRawData } from "./operating-loop.ts";

const countValue = z.coerce.number().int().nonnegative();
const intValue = z.coerce.number().int();
const nullableIntValue = z.union([z.null(), z.undefined(), z.coerce.number().int()]).transform((v) => v ?? null);

const timezoneRowSchema = z.object({
  timezone: z.string(),
});

const promptSetRowSchema = z.object({
  id: z.string(),
  version: intValue,
  content: z.string(),
});

const runRowSchema = z.object({
  id: z.string(),
  status: z.string(),
  track: z.string(),
  createdAt: z.string(),
});

const observationRowSchema = z.object({
  id: z.string(),
  sourceMode: z.enum(["model_api", "consumer_ui"]),
  capturedAt: z.string(),
  evidenceState: z.enum(["draft_evidence", "complete", "incomplete", "contested"]),
  citationSetState: z.enum(["complete", "partial", "unsupported", "missing"]),
  requestedNetworkMode: z.enum(["on", "off", "unknown"]),
  newSession: z.enum(["true", "false", "unknown"]),
  networkTrigger: z.enum(["triggered", "not_triggered", "unknown"]),
  consumerSearchEvidence: z.string().nullable(),
  naturalQuestion: nullableIntValue,
  channelVersion: nullableIntValue,
  runSearchPolicy: searchPolicySchema.nullable(),
  protocolSearchPolicy: searchPolicySchema.nullable(),
  protocolSearchRequired: nullableIntValue,
  protocolNewSessionRequired: nullableIntValue,
  officialReceipt: z.string().nullable(),
  channelNativeSearch: z.string().nullable(),
  channelModelVersion: z.string().nullable(),
});

const contentVersionRowSchema = z.object({
  versionId: z.string(),
  briefId: z.string(),
  versionStatus: z.string(),
  versionCreatedAt: z.string(),
  versionUpdatedAt: z.string(),
  taskId: z.string().nullable(),
  approvedAt: z.string().nullable(),
  hasFormalDelivery: z.coerce.number().int().transform((v) => v === 1),
  evidenceLinked: z.coerce.number().int().transform((v) => v === 1),
});

const evidenceLinkedTaskRowSchema = z.object({
  id: z.string(),
  status: z.string(),
  updatedAt: z.string(),
});

const publicationRowSchema = z.object({
  id: z.string(),
  contentVersionId: z.string(),
  status: z.string(),
  evidenceGrade: z.string().nullable(),
  effectiveAt: z.string().nullable(),
  supersededBy: z.string().nullable(),
  updatedAt: z.string(),
});

const snapshotRowSchema = z.object({
  id: z.string(),
  retestId: z.string(),
  status: z.string(),
  grade: z.string(),
  intent: z.string(),
  loopCompleted: intValue,
  createdAt: z.string(),
  publicationId: z.string().nullable(),
  effectiveAt: z.string().nullable(),
  publicationStatus: z.string().nullable(),
  publicationEvidenceGrade: z.string().nullable(),
  publicationEffectiveAt: z.string().nullable(),
  publicationContentVersionId: z.string().nullable(),
});

const countsRowSchema = z.object({
  reconciliationSlotCount: countValue,
  dueD7TodoCount: countValue,
  expiredFactCount: countValue,
  openMaintenanceTaskCount: countValue,
  openQualityAlertCount: countValue,
});

function evidenceLinkedTaskExistsSql(taskRef: string, brandRef: string, ownerRef: string) {
  return `(
    EXISTS (
      SELECT 1 FROM optimization_finding f
      JOIN answer_observation o ON o.id = f.observation_id
        AND o.brand_id = ${brandRef}
        AND o.owner_id = ${ownerRef}
        AND o.evidence_state IN ('complete', 'contested')
        AND REPLACE(o.answer_text, ?, '') = o.answer_text
      WHERE f.id = ${taskRef}.primary_finding_id AND f.brand_id = ${brandRef}
    )
    OR EXISTS (
      SELECT 1 FROM optimization_task_evidence te
      JOIN optimization_finding f ON f.id = te.finding_id AND f.brand_id = ${brandRef}
      JOIN answer_observation o ON o.id = f.observation_id
        AND o.brand_id = ${brandRef}
        AND o.owner_id = ${ownerRef}
        AND o.evidence_state IN ('complete', 'contested')
        AND REPLACE(o.answer_text, ?, '') = o.answer_text
      WHERE te.task_id = ${taskRef}.id AND te.brand_id = ${brandRef}
    )
  )`;
}

export class OperatingLoopDao {
  private readonly db: QueryConnection;

  constructor(db: QueryConnection) {
    this.db = db;
  }

  private query(sql: string, values: QueryValue[] = []) {
    return queryWithParameters(this.db, sql, values);
  }

  async resolveTimezone(ownerId: string, brandId: string): Promise<string> {
    const [row] = await this.query(
      `SELECT timezone FROM (
         SELECT timezone, 1 AS prio, created_at AS ts, id FROM sampling_protocol
         WHERE owner_id = ? AND brand_id = ? AND status = 'frozen'
         UNION ALL
         SELECT timezone, 2 AS prio, updated_at AS ts, id FROM report_retest
         WHERE owner_id = ? AND brand_id = ?
       ) tz_candidates
       ORDER BY prio ASC, ts DESC, id DESC
       LIMIT 1`,
      [ownerId, brandId, ownerId, brandId],
    );
    const parsed = row ? timezoneRowSchema.safeParse(row) : null;
    if (parsed?.success && isTimeZone(parsed.data.timezone)) return parsed.data.timezone;
    return defaultLoopTimezone;
  }

  /**
   * Constant-query batch read (8 parallel queries independent of record count).
   * Never selects raw answer text, content markdown, snapshot bytes, or object storage keys.
   * Never reads demo_observation or exploration_observation.
   */
  async loadRawData(
    ownerId: string,
    brandId: string,
    window: { startAt: string; nowIso: string; endDay: string },
  ): Promise<OperatingLoopRawData> {
    const postgres = this.db.kind === "postgresql";
    const factValiditySql = postgres
      ? `CAST(f.content AS jsonb) ->> 'validity'`
      : `json_extract(f.content, '$.validity')`;
    const factValidThroughSql = postgres
      ? `CAST(f.content AS jsonb) ->> 'validThrough'`
      : `json_extract(f.content, '$.validThrough')`;

    const [
      promptRows,
      runRows,
      observationRows,
      versionRows,
      taskRows,
      publicationRows,
      snapshotRows,
      countRows,
    ] = await Promise.all([
      this.query(
        `SELECT id, version, content FROM prompt_set
         WHERE brand_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [brandId],
      ),
      this.query(
        `SELECT id, status, track, created_at AS "createdAt"
         FROM monitoring_run
         WHERE owner_id = ? AND brand_id = ?
           AND status IN ('queued', 'running', 'paused', 'succeeded', 'partial')
           AND created_at >= ? AND created_at <= ?
         ORDER BY created_at DESC, id DESC`,
        [ownerId, brandId, window.startAt, window.nowIso],
      ),
      this.query(
        `SELECT o.id,
                o.source_mode AS "sourceMode",
                o.captured_at AS "capturedAt",
                o.evidence_state AS "evidenceState",
                o.citation_set_state AS "citationSetState",
                o.requested_network_mode AS "requestedNetworkMode",
                o.new_session AS "newSession",
                o.network_trigger AS "networkTrigger",
                o.consumer_search_evidence AS "consumerSearchEvidence",
                CASE WHEN r.id IS NOT NULL THEN s.natural_question END AS "naturalQuestion",
                CASE WHEN r.id IS NOT NULL THEN s.channel_version END AS "channelVersion",
                r.search_policy AS "runSearchPolicy",
                p.search_policy AS "protocolSearchPolicy",
                p.search_required AS "protocolSearchRequired",
                p.new_session_required AS "protocolNewSessionRequired",
                adopted.receipt AS "officialReceipt",
                cv.native_search AS "channelNativeSearch",
                cv.model_version AS "channelModelVersion"
         FROM answer_observation o
         LEFT JOIN monitoring_slot s ON s.id = o.slot_id AND s.brand_id = o.brand_id
         LEFT JOIN monitoring_run r ON r.id = s.run_id AND r.brand_id = o.brand_id
           AND r.owner_id = o.owner_id AND r.track = o.source_mode
         LEFT JOIN monitoring_attempt adopted ON adopted.id = s.adopted_attempt_id AND adopted.id = o.attempt_id
           AND adopted.slot_id = s.id AND adopted.run_id = r.id AND adopted.brand_id = o.brand_id
           AND s.status = 'succeeded' AND adopted.kind = 'sampling' AND adopted.disposition = 'adopted'
           AND adopted.transport = 'official_api' AND adopted.synthetic = 0
         LEFT JOIN capability_version cv ON cv.channel_id = s.channel_id AND cv.version = s.channel_version
         LEFT JOIN run_protocol_pin pin ON pin.run_id = r.id AND pin.brand_id = o.brand_id AND pin.owner_id = o.owner_id
         LEFT JOIN sampling_protocol p ON p.protocol_id = pin.protocol_id AND p.version = pin.version
           AND p.brand_id = o.brand_id AND p.owner_id = o.owner_id AND p.status = 'frozen'
         WHERE o.owner_id = ? AND o.brand_id = ?
           AND o.evidence_state IN ('complete', 'contested')
           AND o.captured_at >= ? AND o.captured_at <= ?
           AND REPLACE(o.answer_text, ?, '') = o.answer_text
         ORDER BY o.captured_at DESC, o.id DESC`,
        [ownerId, brandId, window.startAt, window.nowIso, functionalMockMarker],
      ),
      this.query(
        `SELECT cv.id AS "versionId",
                cv.brief_id AS "briefId",
                cv.status AS "versionStatus",
                cv.created_at AS "versionCreatedAt",
                cv.updated_at AS "versionUpdatedAt",
                cb.optimization_task_id AS "taskId",
                (SELECT MAX(ca.created_at) FROM content_approval ca
                   WHERE ca.content_version_id = cv.id AND ca.brand_id = cv.brand_id AND ca.decision = 'approved') AS "approvedAt",
                CASE WHEN EXISTS (
                  SELECT 1 FROM content_delivery_package dp
                  WHERE dp.content_version_id = cv.id AND dp.brand_id = cv.brand_id AND dp.kind = 'formal'
                ) THEN 1 ELSE 0 END AS "hasFormalDelivery",
                CASE WHEN cb.optimization_task_id IS NOT NULL AND EXISTS (
                  SELECT 1 FROM optimization_task ot
                  WHERE ot.id = cb.optimization_task_id
                    AND ot.brand_id = cv.brand_id
                    AND ot.owner_id = cv.owner_id
                    AND ${evidenceLinkedTaskExistsSql("ot", "cv.brand_id", "cv.owner_id")}
                ) THEN 1 ELSE 0 END AS "evidenceLinked"
         FROM content_version cv
         JOIN content_brief cb ON cb.id = cv.brief_id AND cb.brand_id = cv.brand_id AND cb.owner_id = cv.owner_id
         WHERE cv.owner_id = ? AND cv.brand_id = ?
         ORDER BY cv.updated_at DESC, cv.id DESC`,
        [functionalMockMarker, functionalMockMarker, ownerId, brandId],
      ),
      this.query(
        `SELECT ot.id, ot.status, ot.updated_at AS "updatedAt"
         FROM optimization_task ot
         WHERE ot.owner_id = ? AND ot.brand_id = ?
           AND ot.status <> 'dismissed'
           AND ${evidenceLinkedTaskExistsSql("ot", "ot.brand_id", "ot.owner_id")}
         ORDER BY ot.updated_at DESC, ot.id DESC`,
        [ownerId, brandId, functionalMockMarker, functionalMockMarker],
      ),
      this.query(
        `SELECT id,
                content_version_id AS "contentVersionId",
                status,
                evidence_grade AS "evidenceGrade",
                effective_at AS "effectiveAt",
                superseded_by AS "supersededBy",
                updated_at AS "updatedAt"
         FROM content_publication
         WHERE owner_id = ? AND brand_id = ?
         ORDER BY updated_at DESC, id DESC`,
        [ownerId, brandId],
      ),
      this.query(
        `SELECT rs.id,
                rs.retest_id AS "retestId",
                rs.status,
                rs.grade,
                rs.intent,
                rs.loop_completed AS "loopCompleted",
                rs.created_at AS "createdAt",
                rt.publication_id AS "publicationId",
                rt.effective_at AS "effectiveAt",
                cp.status AS "publicationStatus",
                cp.evidence_grade AS "publicationEvidenceGrade",
                cp.effective_at AS "publicationEffectiveAt",
                cp.content_version_id AS "publicationContentVersionId"
         FROM report_snapshot rs
         JOIN report_retest rt ON rt.id = rs.retest_id AND rt.owner_id = rs.owner_id AND rt.brand_id = rs.brand_id
         LEFT JOIN content_publication cp ON cp.id = rt.publication_id AND cp.owner_id = rs.owner_id AND cp.brand_id = rs.brand_id
         WHERE rs.owner_id = ? AND rs.brand_id = ?
           AND rs.created_at >= ? AND rs.created_at <= ?
         ORDER BY rs.created_at DESC, rs.id DESC`,
        [ownerId, brandId, window.startAt, window.nowIso],
      ),
      this.query(
        `SELECT
           (SELECT COUNT(*) FROM (
              SELECT ms.id AS slot_id FROM monitoring_slot ms
              WHERE ms.brand_id = ? AND ms.status = 'reconciliation_required'
              UNION
              SELECT ma.slot_id AS slot_id FROM monitoring_attempt ma
              WHERE ma.brand_id = ? AND ma.kind = 'sampling' AND ma.cost_state IN ('pending', 'unknown')
            ) rec_slots) AS "reconciliationSlotCount",
           (SELECT COUNT(*) FROM report_todo rt
              WHERE rt.owner_id = ? AND rt.brand_id = ? AND rt.kind = 'd7_reminder'
                AND (rt.status = 'due' OR (rt.status = 'scheduled' AND rt.due_at <= ?))) AS "dueD7TodoCount",
           (SELECT COUNT(*) FROM brand_fact_version f
              JOIN brand b ON b.id = f.brand_id
              WHERE f.brand_id = ? AND b.owner_id = ? AND b.frozen_at IS NULL
                AND f.state = 'approved'
                AND f.version = (SELECT MAX(v.version) FROM brand_fact_version v
                                 WHERE v.brand_id = f.brand_id AND v.fact_id = f.fact_id)
                AND ${factValiditySql} = 'dated'
                AND ${factValidThroughSql} < ?) AS "expiredFactCount",
           (SELECT COUNT(*) FROM content_maintenance_task mt
              WHERE mt.owner_id = ? AND mt.brand_id = ? AND mt.status = 'open') AS "openMaintenanceTaskCount",
           (SELECT COUNT(*) FROM quality_alert qa
              WHERE qa.owner_id = ? AND qa.brand_id = ? AND qa.status = 'open') AS "openQualityAlertCount"`,
        [
          brandId,
          brandId,
          ownerId,
          brandId,
          window.nowIso,
          brandId,
          ownerId,
          window.endDay,
          ownerId,
          brandId,
          ownerId,
          brandId,
        ],
      ),
    ]);

    let promptSet: OperatingLoopRawData["promptSet"] = null;
    if (promptRows[0]) {
      const parsed = promptSetRowSchema.safeParse(promptRows[0]);
      if (parsed.success) {
        try {
          const content = draftContent.safeParse(JSON.parse(parsed.data.content));
          if (content.success) {
            const summary = summarizePromptSet({
              id: parsed.data.id,
              version: parsed.data.version,
              region: "CN",
              language: "zh-CN",
              questions: content.data.questions,
            });
            if (summary) {
              promptSet = {
                id: summary.id,
                version: summary.version,
                naturalCount: summary.naturalCount,
                confirmedCount: summary.confirmedCount,
              };
            }
          }
        } catch {
          promptSet = null;
        }
      }
    }

    return {
      promptSet,
      runsIn28d: z.array(runRowSchema).parse(runRows),
      observationsIn28d: z.array(observationRowSchema).parse(observationRows),
      contentVersions: z.array(contentVersionRowSchema).parse(versionRows),
      evidenceLinkedTasks: z.array(evidenceLinkedTaskRowSchema).parse(taskRows),
      publications: z.array(publicationRowSchema).parse(publicationRows),
      snapshotsIn28d: z.array(snapshotRowSchema).parse(snapshotRows),
      counts: countRows[0]
        ? countsRowSchema.parse(countRows[0])
        : {
          reconciliationSlotCount: 0,
          dueD7TodoCount: 0,
          expiredFactCount: 0,
          openMaintenanceTaskCount: 0,
          openQualityAlertCount: 0,
        },
    };
  }
}
