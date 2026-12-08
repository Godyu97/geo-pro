import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { triStateSchema } from "../evidence/contracts.ts";
import { snapshotMetrics, type SnapshotMetric } from "./snapshot-comparisons.ts";

const id = z.string().min(1).max(200);
export const snapshotSampleWindows = ["before", "after"] as const;
export const snapshotSampleSelection = z.object({
  brandId: brandIdSchema,
  snapshotId: brandIdSchema,
  metric: z.enum(snapshotMetrics),
  question: id,
  window: z.enum(snapshotSampleWindows),
});
export type SnapshotSampleSelection = z.infer<typeof snapshotSampleSelection>;

const denominator = z.object({
  numerator: z.number().int().nonnegative(),
  denominator: z.number().int().nonnegative(),
  observation_ids: z.unknown().optional(),
});
const question = z.object({ query_id: id, before: denominator, after: denominator });
const block = z.object({ queries: z.array(question) });
const documentSchema = z.object({
  metric: z.enum(snapshotMetrics).optional(),
  queries: z.unknown().optional(),
  comparisons: z.record(z.string(), z.unknown()).optional(),
  evidence: z.record(id, z.unknown()).optional(),
});
const analysisReference = z.object({ analysis_id: id, analysis_version: z.number().int().positive().nullish() });

function metricQuestions(doc: z.infer<typeof documentSchema>, metric: SnapshotMetric) {
  const saved = doc.comparisons ? doc.comparisons[metric] : doc.metric === metric ? doc : undefined;
  return block.safeParse(saved).data?.queries ?? [];
}

export function snapshotQuestionCounts(document: unknown) {
  const parsed = documentSchema.safeParse(document);
  if (!parsed.success) return [];
  return snapshotMetrics.flatMap((metric) => {
    const questions = metricQuestions(parsed.data, metric).map(({ query_id, before, after }) => ({
      id: query_id,
      before: { numerator: before.numerator, denominator: before.denominator },
      after: { numerator: after.numerator, denominator: after.denominator },
    }));
    return questions.length ? [{ metric, questions }] : [];
  });
}

const sampleRow = z.object({
  id,
  questionText: z.string(),
  answerText: z.string(),
  language: z.string(),
  capturedAt: z.string(),
  version: z.number().int().positive().nullable(),
  ruleVersion: z.string().nullable(),
  mentioned: triStateSchema.nullable(),
  recommended: triStateSchema.nullable(),
  officialSiteCited: triStateSchema.nullable(),
  evidenceSpan: z.string().nullable(),
});

type FrozenSample = { observationId: string; analysis: z.infer<typeof analysisReference> | undefined };

export function frozenSampleRowsQuery(ownerId: string, brandId: string, samples: readonly FrozenSample[]) {
  return {
    sql: `WITH frozen(observation_id, analysis_id) AS (VALUES ${samples.map(() => "(?, ?)").join(", ")})
      SELECT o.id, o.question_text AS "questionText", o.answer_text AS "answerText", o.language,
        o.captured_at AS "capturedAt", a.version, a.rule_version AS "ruleVersion", a.mentioned, a.recommended,
        a.official_site_cited AS "officialSiteCited", a.evidence_span AS "evidenceSpan"
      FROM frozen f
      JOIN answer_observation o ON o.id = f.observation_id AND o.owner_id = ? AND o.brand_id = ?
      LEFT JOIN answer_analysis_version a ON a.id = f.analysis_id AND a.observation_id = o.id AND a.brand_id = o.brand_id`,
    values: [...samples.flatMap(({ observationId, analysis }) => [observationId, analysis?.analysis_id ?? null]), ownerId, brandId],
  };
}

export async function resolveSnapshotSamples(
  db: QueryConnection,
  ownerId: string,
  selection: SnapshotSampleSelection,
  document: unknown,
) {
  const parsed = documentSchema.safeParse(document);
  if (!parsed.success) return null;
  const matches = metricQuestions(parsed.data, selection.metric).filter((item) => item.query_id === selection.question);
  if (matches.length !== 1) return null;
  const side = matches[0][selection.window];
  const counts = { numerator: side.numerator, denominator: side.denominator };
  const ids = z.array(id).max(500).safeParse(side.observation_ids);
  if (!ids.success || ids.data.length !== counts.denominator || new Set(ids.data).size !== ids.data.length) {
    return { ...counts, state: "membership_unavailable" as const };
  }
  const samples = ids.data.map((observationId) => ({
    observationId,
    analysis: analysisReference.safeParse(Object.hasOwn(parsed.data.evidence ?? {}, observationId)
      ? parsed.data.evidence?.[observationId] : undefined).data,
  }));
  const query = samples.length ? frozenSampleRowsQuery(ownerId, selection.brandId, samples) : null;
  const rows = query ? await queryWithParameters(db, query.sql, query.values) : [];
  const byId = new Map(rows.map((row) => {
    const parsedRow = sampleRow.parse(row);
    return [parsedRow.id, parsedRow];
  }));
  return {
    ...counts,
    state: "ready" as const,
    samples: samples.map(({ observationId, analysis }) => {
      const row = byId.get(observationId);
      if (!row) return { observationId, state: "source_missing" as const };
      const { id, questionText, answerText, language, capturedAt, version, ...labels } = row;
      return {
        observationId: id, questionText, answerText, language, capturedAt,
        ...(version === null || (analysis?.analysis_version != null && analysis.analysis_version !== version)
          ? { state: "analysis_unavailable" as const }
          : { state: "readable" as const, analysis: { version, ...labels } }),
      };
    }),
  };
}

export type SnapshotSamples = NonNullable<Awaited<ReturnType<typeof resolveSnapshotSamples>>>;
