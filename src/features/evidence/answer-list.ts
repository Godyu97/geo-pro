import { z } from "zod";
import { brandIdSchema } from "../brands/contracts.ts";
import { citationSetStates, networkTriggers, observedRegionSchema, triStateSchema, type TriState } from "./contracts.ts";
import { overviewScopeQuery, type OverviewUrlScope } from "./overview-contracts.ts";

const keywordSchema = z.string().max(500).refine((value) => value.isWellFormed() && !value.includes("\0"));
export const observedRegionFilterSchema = z.preprocess((value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === "unknown") return "unknown";
  return trimmed || undefined;
}, observedRegionSchema
  .transform((value) => value === "unknown" ? value : value.toUpperCase())
  .optional());

export const frozenQuestionSchema = z.object({
  promptSetId: brandIdSchema,
  questionId: brandIdSchema,
});

export const evidenceFilterKeys = ["networkTrigger", "eligibility", "analysisRuleVersion"] as const;
export const eligibilitySchema = z.enum(["included", "excluded"]);

export const answerListFilterSchema = z.strictObject({
  q: keywordSchema.optional(),
  cluster: brandIdSchema.optional(),
  frozenQuestion: frozenQuestionSchema.optional(),
  mentioned: triStateSchema.optional(),
  recommended: triStateSchema.optional(),
  officialSiteCited: triStateSchema.optional(),
  citationSetState: z.enum(citationSetStates).optional(),
  observedRegion: observedRegionFilterSchema,
  networkTrigger: z.enum(networkTriggers).optional(),
  eligibility: eligibilitySchema.optional(),
  analysisRuleVersion: z.string().max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/).optional(),
});

export type AnswerListFilter = z.infer<typeof answerListFilterSchema>;

export type AnswerCluster = {
  id: string;
  audience: string;
  intent: string;
};

export type ClusterSource = {
  questions: ReadonlyArray<{ id: string; text: string; clusterId: string }>;
  clusters: ReadonlyArray<AnswerCluster>;
};

export type AnswerListMatch = {
  networkTrigger: (typeof networkTriggers)[number];
  eligibility: z.infer<typeof eligibilitySchema>;
  analysisRuleVersion: string | null;
  questionText: string;
  answerText: string;
  clusterId: string | null;
  frozenQuestion?: z.infer<typeof frozenQuestionSchema> | null;
  mentioned: TriState;
  recommended: TriState;
  officialSiteCited: TriState;
  citationSetState: (typeof citationSetStates)[number] | null;
};

const filterKeys = ["q", "cluster", "mentioned", "recommended", "officialSiteCited"] as const;

function searchValue(params: Record<string, string | string[] | undefined>, key: string) {
  const value = params[key];
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function fold(value: string) {
  return value.toLocaleLowerCase("en-US");
}

export function answerListFiltersFromSearch(params: Record<string, string | string[] | undefined>) {
  const input: Record<string, string | string[]> = {};
  for (const key of filterKeys) {
    const value = key === "cluster" ? searchValue(params, "clusterId") ?? searchValue(params, key) : searchValue(params, key);
    if (value !== undefined) input[key] = value;
  }
  for (const key of evidenceFilterKeys) {
    const value = params[key];
    if (Array.isArray(value)) input[key] = value;
    else if (value?.trim()) input[key] = value.trim();
  }
  const { promptSetId, questionId } = params;
  const frozenQuestion = promptSetId === undefined && questionId === undefined
    ? undefined
    : { promptSetId, questionId };
  const citationSetState = Array.isArray(params.citationSetState)
    ? params.citationSetState
    : searchValue(params, "citationSetState");
  return answerListFilterSchema.safeParse({
    ...input,
    ...(frozenQuestion && { frozenQuestion }),
    ...(citationSetState !== undefined && { citationSetState }),
    ...(params.observedRegion !== undefined && { observedRegion: params.observedRegion }),
  });
}

export function answerListFilterActive(filter: AnswerListFilter) {
  return evidenceFilterKeys.some((key) => filter[key]) || Boolean(filter.q || filter.cluster || filter.frozenQuestion || filter.mentioned || filter.recommended || filter.officialSiteCited || filter.citationSetState || filter.observedRegion);
}

export function matchesFrozenQuestion(item: Pick<AnswerListMatch, "frozenQuestion">, selected: NonNullable<AnswerListFilter["frozenQuestion"]>) {
  return item.frozenQuestion?.promptSetId === selected.promptSetId && item.frozenQuestion.questionId === selected.questionId;
}

export function filterAnswerList<T extends AnswerListMatch>(items: readonly T[], filter: AnswerListFilter) {
  const keyword = filter.q ? fold(filter.q) : "";
  return items.filter((item) => {
    if (evidenceFilterKeys.some((key) => filter[key] && filter[key] !== item[key])) return false;
    if (filter.frozenQuestion && !matchesFrozenQuestion(item, filter.frozenQuestion)) return false;
    if (filter.citationSetState && item.citationSetState !== filter.citationSetState) return false;
    if (keyword) {
      const inQuestion = fold(item.questionText).includes(keyword);
      const inAnswer = fold(item.answerText).includes(keyword);
      if (!inQuestion && !inAnswer) return false;
    }
    if (filter.cluster && item.clusterId !== filter.cluster) return false;
    if (filter.mentioned && item.mentioned !== filter.mentioned) return false;
    if (filter.recommended && item.recommended !== filter.recommended) return false;
    if (filter.officialSiteCited && item.officialSiteCited !== filter.officialSiteCited) return false;
    return true;
  });
}

export function clusterForAnswer(
  input: { questionText: string; questionId: string | null; promptSetId: string | null },
  linked: ReadonlyMap<string, ClusterSource>,
  latest: ClusterSource | null,
) {
  const source = input.promptSetId ? linked.get(input.promptSetId) ?? null : latest;
  if (!source) return null;
  const byId = input.questionId
    ? source.questions.find((question) => question.id === input.questionId)
    : undefined;
  const question = byId ?? source.questions.find((item) => item.text.trim() === input.questionText.trim());
  if (!question) return null;
  return source.clusters.find((cluster) => cluster.id === question.clusterId) ?? null;
}

export function clusterLabel(cluster: AnswerCluster, unnamed: string) {
  const parts = [cluster.audience, cluster.intent].map((part) => part.trim()).filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join(" · ") : unnamed;
}

export function listClusters(clusters: Iterable<AnswerCluster>) {
  const byId = new Map<string, AnswerCluster>();
  for (const cluster of clusters) {
    if (!byId.has(cluster.id)) byId.set(cluster.id, cluster);
  }
  return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export function clusterOptions(
  clusters: readonly AnswerCluster[],
  selected: string | undefined,
  unnamed: (index: number) => string,
) {
  const options = listClusters(clusters).map((cluster, index) => ({
    id: cluster.id,
    label: clusterLabel(cluster, unnamed(index + 1)),
  }));
  if (selected && !options.some((option) => option.id === selected)) {
    options.push({ id: selected, label: unnamed(options.length + 1) });
  }
  return options;
}

export function answerListPath(
  pathname: string,
  scope: OverviewUrlScope,
  filter: AnswerListFilter,
) {
  const params = new URLSearchParams(overviewScopeQuery(scope));
  params.delete("sourceMode");
  params.set("track", scope.sourceMode);
  if (scope.channel && scope.channel.includes("@")) params.set("channelId", scope.channel.split("@")[0]);
  for (const key of evidenceFilterKeys) {
    if (filter[key]) params.set(key, filter[key]);
  }
  if (filter.q) params.set("q", filter.q);
  if (filter.cluster) params.set("clusterId", filter.cluster);
  if (filter.frozenQuestion) {
    params.set("promptSetId", filter.frozenQuestion.promptSetId);
    params.set("questionId", filter.frozenQuestion.questionId);
  }
  if (filter.mentioned) params.set("mentioned", filter.mentioned);
  if (filter.recommended) params.set("recommended", filter.recommended);
  if (filter.officialSiteCited) params.set("officialSiteCited", filter.officialSiteCited);
  if (filter.citationSetState) params.set("citationSetState", filter.citationSetState);
  if (filter.observedRegion) params.set("observedRegion", filter.observedRegion);
  return `${pathname}?${params.toString()}`;
}
