import "server-only";

import type { QueryConnection } from "../../lib/db/connection.ts";
import { statisticsTimeZone } from "../../lib/i18n/format.ts";
import { type ScopedObservationInput } from "../evidence/dao.ts";
import { answerProtocolQuality } from "../evidence/metrics.ts";
import { officialChannelKey } from "../evidence/overview-contracts.ts";
import { primaryTypes } from "../prompts/contracts.ts";
import { PromptDao } from "../prompts/dao.ts";
import { SupportDao, supportAnswerLimit, type SupportAnswerRow, type SupportCitationFlags } from "./support-dao.ts";

const unknownReasons = ["partial", "missing", "unsupported", "unknownOwnership", "limited", "unjudged"] as const;
type UnknownReason = (typeof unknownReasons)[number];
type Verdict = "supports" | "doesNotSupport" | "unknown";
type Counts = { eligible: number; judged: number; positive: number };
type Question = Counts & {
  id: string;
  text: string;
  reasons: Partial<Record<UnknownReason, number>>;
  answers: Array<{ id: string; verdict: Verdict; reasons: UnknownReason[] }>;
};

function supportConditions(row: SupportAnswerRow) {
  return {
    channel: officialChannelKey(row.channelId, row.channelVersion),
    promptSetId: row.promptSetId,
    promptSetVersion: row.promptSetVersion,
    protocolId: row.protocolId,
    protocolVersion: row.protocolVersion,
    timezone: row.timezone ?? statisticsTimeZone,
    language: row.language,
    entityVersion: row.entityVersion,
    targetRegion: row.targetRegion,
    observedRegion: row.observedRegion,
    requestedNetworkMode: row.requestedNetworkMode,
    networkTrigger: row.networkTrigger,
    newSession: row.newSession,
    productMode: row.productMode,
    analysisRuleVersion: row.analysisRuleVersion,
  };
}

function judgeAnswer(row: SupportAnswerRow, flags?: SupportCitationFlags): { verdict: Verdict; reasons: UnknownReason[] } {
  if (row.citationSetState !== "complete") return { verdict: "unknown", reasons: [row.citationSetState] };
  if (flags?.supports) return { verdict: "supports", reasons: [] };
  const reasons = (["unknownOwnership", "limited", "unjudged"] as const).filter((reason) => flags?.[reason]);
  return { verdict: reasons.length ? "unknown" : "doesNotSupport", reasons };
}

export async function readAnswerSupport(db: QueryConnection, scope: ScopedObservationInput, includeAnswers: boolean) {
  const dao = new SupportDao(db);
  const rows = await dao.population(scope);
  if (rows.length > supportAnswerLimit) return { insufficient: true as const, groups: [] };

  const frozenSets = await new PromptDao(db, scope.brandId).versionsByIds(rows.map((row) => row.promptSetId));
  const prompts = new Map(frozenSets.map((set) => [set.id, {
    ...set,
    questions: new Map(set.content.questions
      .filter((question) => question.primary && question.status === "confirmed" && primaryTypes.has(question.type))
      .map((question) => [question.id, question])),
  }]));
  const samples = rows.filter((row) => {
    const set = prompts.get(row.promptSetId);
    const question = set?.questions.get(row.questionId);
    return set?.version === row.promptSetVersion && set.entityVersion === row.entityVersion
      && question?.text === row.questionText && question.region === row.targetRegion && question.language === row.language
      && answerProtocolQuality(row).qualified;
  });
  const flags = await dao.citationFlags(scope.ownerId, scope.brandId, samples
    .filter((row) => row.citationSetState === "complete").map((row) => row.id));
  const groups = new Map<string, { conditions: ReturnType<typeof supportConditions>; questions: Map<string, Question> }>();
  for (const sample of samples) {
    const conditions = supportConditions(sample);
    const key = JSON.stringify(conditions);
    let group = groups.get(key);
    if (!group) {
      const questions = [...(prompts.get(sample.promptSetId)?.questions.values() ?? [])]
        .filter((question) => question.region === sample.targetRegion && question.language === sample.language)
        .map(({ id, text }): [string, Question] => [id, { id, text, eligible: 0, judged: 0, positive: 0, reasons: {}, answers: [] }]);
      group = { conditions, questions: new Map(questions) };
      groups.set(key, group);
    }
    const question = group.questions.get(sample.questionId);
    if (!question) continue;
    const result = judgeAnswer(sample, flags.get(sample.id));
    question.eligible += 1;
    if (result.verdict === "supports") question.positive += 1;
    if (result.verdict !== "unknown") question.judged += 1;
    for (const reason of result.reasons) question.reasons[reason] = (question.reasons[reason] ?? 0) + 1;
    if (includeAnswers) question.answers.push({ id: sample.id, ...result });
  }
  return {
    insufficient: false as const,
    groups: [...groups].map(([key, { conditions, questions: byId }]) => {
      const questions = [...byId.values()];
      const totals = questions.reduce((total, row) => ({
        eligible: total.eligible + row.eligible,
        judged: total.judged + row.judged,
        positive: total.positive + row.positive,
      }), { eligible: 0, judged: 0, positive: 0 });
      const covered = questions.filter((row) => row.judged > 0);
      return {
        key, conditions, totals, questions, coveredQuestions: covered.length,
        equalWeight: covered.length ? covered.reduce((sum, row) => sum + row.positive / row.judged, 0) / covered.length : null,
      };
    }),
  };
}

export { unknownReasons };
