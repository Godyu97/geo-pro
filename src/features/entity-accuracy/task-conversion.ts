import "server-only";

import { openCache } from "../../lib/cache/store.ts";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { createTranslator } from "../../lib/i18n/translate.ts";
import type { Messages } from "../../lib/i18n/server.ts";
import type { Locale } from "../../lib/i18n/locale.ts";
import { BrandDao } from "../brands/dao.ts";
import { EvidenceDao } from "../evidence/dao.ts";
import { invalidateEvidenceOverview } from "../evidence/overview-cache.ts";
import { functionalMockMarker } from "../functional-mock/mode.ts";
import { insertDraftTasks } from "../optimization/commands.ts";
import { OptimizationDao } from "../optimization/dao.ts";
import { isOpenTaskStatus } from "../optimization/filters.ts";
import { normalizeQuestionCluster, normalizeTargetPage, type FindingDraft } from "../optimization/rules.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { authorizeEntityWrite } from "./access.ts";
import { confirmedReviewFact, loadBrandFactClaim } from "./claim-read.ts";
import { excerptText } from "./claims.ts";
import { entityTaskSourceKey, type EntityTaskInput } from "./contracts.ts";
import { EntityReviewDao, EntityRevisionDao } from "./dao.ts";
import { correctionNeedsFollowUp } from "./rules.ts";
import { EntityTaskLinks } from "./task-links.ts";

type Copy = Messages["entityOptimization"];

async function readTaskDraft(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  input: EntityTaskInput,
  t: ReturnType<typeof createTranslator<Copy>>,
  now: string,
): Promise<FindingDraft | { error: "NOT_FOUND" | "INVALID_INPUT" }> {
  const revisions = new EntityRevisionDao(db);
  const review = input.source === "review"
    ? await new EntityReviewDao(db).currentReview(ownerId, brandId, input.sourceId) : null;
  const disambiguation = input.source === "disambiguation"
    ? await revisions.disambiguation(ownerId, brandId, input.sourceId) : null;
  const correction = input.source === "correction"
    ? await revisions.currentCorrection(ownerId, brandId, input.sourceId) : null;
  const source = review ?? disambiguation ?? correction;
  if (!source) return { error: "NOT_FOUND" };

  const evidence = new EvidenceDao(db);
  const observation = await evidence.observationForOwner(ownerId, source.observationId);
  if (!observation || observation.brandId !== brandId) return { error: "NOT_FOUND" };
  if (observation.evidenceState === "draft_evidence" || !observation.answerText.trim()
    || observation.answerText.includes(functionalMockMarker)) return { error: "INVALID_INPUT" };

  const analyses = (await evidence.analysesFor(observation.id)).filter((item) => item.brandId === brandId);
  const analysis = review || disambiguation
    ? analyses.find((item) => item.id === (review?.analysisVersionId ?? disambiguation?.priorAnalysisId))
    : analyses.findLast((item) => item.createdAt <= source.createdAt);
  if (!analysis) return { error: "INVALID_INPUT" };

  const base = {
    observationId: observation.id,
    analysisVersionId: analysis.id,
    questionCluster: normalizeQuestionCluster(observation.questionText),
    targetPage: normalizeTargetPage(null),
    businessImportance: 2,
    estimatedEffort: 2,
    privacyRisk: 0,
    retestMethod: t("retest"),
  } as const;
  const locator = t("locator", { observationId: observation.id, analysisId: analysis.id });

  if (review) {
    const loaded = await loadBrandFactClaim(db, ownerId, brandId, observation.id, () => now);
    const fact = confirmedReviewFact(review, loaded ?? undefined);
    if (!fact || !loaded) return { error: "INVALID_INPUT" };
    return {
      ...base,
      gapType: "fact_error",
      title: t("factTitle", { title: fact.title }),
      problemStatement: t("factProblem"),
      evidenceSummary: `${t("factEvidence", {
        claim: excerptText(loaded.view.claim, 240), title: fact.title, id: fact.id,
      })} ${locator}`,
      hypothesis: t("factDirection"),
      assumptionLevel: "verified",
      verifiedEvidence: 1,
      steps: [t("factStep", { claim: excerptText(fact.claim, 240) }), t("recordChange")],
      completionCriteria: t("factCompletion"),
    };
  }

  if (disambiguation) {
    const next = analyses.find((item) => item.id === disambiguation.nextAnalysisId);
    if (disambiguation.countAsTargetMention !== 0 || next?.revisedFrom !== analysis.id
      || next.reason !== "same_name_different_entity" || next.mentioned !== "false") {
      return { error: "INVALID_INPUT" };
    }
    return {
      ...base,
      gapType: "name_confusion",
      title: t("nameTitle"),
      problemStatement: t("nameProblem"),
      evidenceSummary: `${t("nameEvidence", { id: next.id })} ${locator}`,
      hypothesis: t("nameDirection"),
      assumptionLevel: "verified",
      verifiedEvidence: 1,
      steps: [t("nameStep"), t("recordChange")],
      completionCriteria: t("nameCompletion"),
    };
  }

  if (!correction || !correctionNeedsFollowUp(correction)) return { error: "INVALID_INPUT" };
  const related = await loadBrandFactClaim(db, ownerId, brandId, observation.id, () => now);
  const fact = related?.facts.find((item) => item.id === related.view.factId
    && item.status === "approved" && item.confirmedAt && item.confirmedAt <= correction.createdAt);
  const factReference = fact ? ` ${t("correctionFact", { title: fact.title, id: fact.id })}` : "";
  return {
    ...base,
    gapType: "needs_evidence",
    title: t("correctionTitle"),
    problemStatement: t("correctionProblem"),
    evidenceSummary: `${t("correctionEvidence", { id: correction.id, question: excerptText(observation.questionText, 240) })} ${locator}${factReference}`,
    hypothesis: t("correctionDirection"),
    assumptionLevel: "pending",
    verifiedEvidence: 0,
    steps: [t("correctionStep")],
    completionCriteria: t("correctionCompletion"),
  };
}

export async function convertEntityTask(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
  input: EntityTaskInput,
  locale: Locale,
  messages: Copy,
  clock = () => new Date().toISOString(),
) {
  const preflight = await authorizeEntityWrite(db, actorId, brandId);
  if ("error" in preflight) return preflight;
  const t = createTranslator(locale, messages);
  const result = await db.transaction(async (tx) => {
    // Fact lifecycle writes take the owner lock before the brand lock.
    if (!await new BrandDao(tx).lockOwner(preflight.ownerId)) return { error: "NOT_FOUND" as const };
    const optimization = new OptimizationDao(tx);
    const brand = await optimization.lockBrandForTaskWrite(brandId);
    if (!brand || brand.ownerId !== preflight.ownerId) return { error: "NOT_FOUND" as const };
    await new TeamAccessDao(tx).lockBrandActor(actorId, brandId);
    const now = clock();
    const scope = await authorizeEntityWrite(tx, actorId, brandId, now);
    if ("error" in scope) return scope;
    const { ownerId } = scope;
    if (ownerId !== brand.ownerId) return { error: "NOT_FOUND" as const };

    const key = entityTaskSourceKey(input.source, input.sourceId);
    const fingerprint = JSON.stringify([actorId, key]);
    const links = new EntityTaskLinks(tx, ownerId, brandId);
    const replay = await links.replay(input.operationId);
    if (replay) {
      return replay.fingerprint === fingerprint
        ? { ...replay.result, changed: false as const }
        : { error: "OPERATION_CONFLICT" as const };
    }

    const draft = await readTaskDraft(tx, ownerId, brandId, input, t, now);
    if ("error" in draft) return draft;
    const link = (await links.links([key]))[key];
    if (link?.open) {
      const [task] = await optimization.lockTasksByIds(ownerId, brandId, [link.taskId]);
      if (task && isOpenTaskStatus(task.status)) {
        await links.saveReplay(input.operationId, fingerprint, task.id, now);
        return { taskId: task.id, changed: false as const };
      }
    }

    const [task] = await insertDraftTasks(tx, ownerId, brandId, [draft], now);
    await links.saveLink(key, task.taskId, now);
    await links.saveReplay(input.operationId, fingerprint, task.taskId, now);
    return { taskId: task.taskId, changed: true as const };
  });
  if ("changed" in result && result.changed) {
    await invalidateEvidenceOverview(preflight.ownerId, brandId, openCache());
  }
  return result;
}
