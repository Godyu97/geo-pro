import type { DraftContent, PromptQuestion } from "./contracts.ts";

type ComparedQuestion = Pick<PromptQuestion, "id" | "text" | "type" | "status" | "primary" | "region" | "language"> & {
  cluster: DraftContent["clusters"][number] | null;
};

function snapshotQuestions(content: DraftContent): ComparedQuestion[] {
  const clusters = new Map(content.clusters.map((cluster) => [cluster.id, cluster]));
  return content.questions.map(({ id, text, type, status, primary, region, language, clusterId }) => ({
    id, text, type, status, primary, region, language, cluster: clusters.get(clusterId) ?? null,
  }));
}

function sameCluster(before: ComparedQuestion["cluster"], after: ComparedQuestion["cluster"]) {
  return before?.id === after?.id && before?.audience === after?.audience && before?.intent === after?.intent &&
    before?.primaryPage === after?.primaryPage && before?.conversionAction === after?.conversionAction;
}

const questionFields = ["text", "type", "status", "primary", "region", "language"] as const;

export function compareFrozenQuestions(baseline: DraftContent, comparison: DraftContent) {
  const before = snapshotQuestions(baseline);
  const after = snapshotQuestions(comparison);
  const previous = new Map(before.map((question) => [question.id, question]));
  const currentIds = new Set(after.map(({ id }) => id));
  const added: ComparedQuestion[] = [];
  const changed = [];
  for (const question of after) {
    const original = previous.get(question.id);
    if (!original) {
      added.push(question);
      continue;
    }
    const fields: Array<typeof questionFields[number] | "cluster"> = questionFields.filter((key) => original[key] !== question[key]);
    if (!sameCluster(original.cluster, question.cluster)) fields.push("cluster");
    if (fields.length) changed.push({ before: original, after: question, fields });
  }
  return { added, removed: before.filter(({ id }) => !currentIds.has(id)), changed };
}

export type FrozenQuestionComparison = ReturnType<typeof compareFrozenQuestions>;
