"use client";

import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatNumber } from "@/lib/i18n/format";
import type { createTranslator } from "@/lib/i18n/translate";
import type { Messages } from "@/lib/i18n/server";
import type { Locale } from "@/lib/i18n/locale";
import { questionStatus, type DraftContent, type PromptQuestion } from "./contracts";

export type PromptTranslator = ReturnType<typeof createTranslator<Messages["promptSets"]>>;

export const promptControlClass = "w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function clusterLabel(t: PromptTranslator, locale: Locale, cluster: DraftContent["clusters"][number], index: number) {
  const description = [cluster.audience, cluster.intent].filter(Boolean).join(" · ");
  const number = t("clusterNumber", { index: formatNumber(locale, index + 1) });
  return description ? `${number} · ${description}` : number;
}

const emptyFilters = { cluster: "", status: "", primary: "", keyword: "" };

export function QuestionFilters<Q extends PromptQuestion>({ questions, clusters, locale, t, children }: {
  questions: Q[];
  clusters: DraftContent["clusters"];
  locale: Locale;
  t: PromptTranslator;
  children: (matches: Array<{ question: Q; index: number }>) => ReactNode;
}) {
  const id = useId();
  const [filters, setFilters] = useState(emptyFilters);
  const search = filters.keyword.trim().toLocaleLowerCase(locale);
  const matching = questions.map((question, index) => ({ question, index })).filter(({ question }) => (
    (!filters.cluster || question.clusterId === filters.cluster) &&
    (!filters.status || question.status === filters.status) &&
    (!filters.primary || question.primary === (filters.primary === "yes")) &&
    (!search || question.text.toLocaleLowerCase(locale).includes(search))
  ));

  return (
    <>
      <fieldset className="min-w-0 space-y-3 rounded-lg border bg-muted/30 p-3">
        <legend className="px-1 text-sm font-medium">{t("questionFilters")}</legend>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id + "-cluster"}>{t("cluster")}</Label>
            <select id={id + "-cluster"} className={promptControlClass} value={filters.cluster} onChange={(event) => setFilters({ ...filters, cluster: event.target.value })}>
              <option value="">{t("allClusters")}</option>
              {clusters.map((cluster, index) => <option key={cluster.id} value={cluster.id}>{clusterLabel(t, locale, cluster, index)}</option>)}
            </select>
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id + "-status"}>{t("filterStatus")}</Label>
            <select id={id + "-status"} className={promptControlClass} value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
              <option value="">{t("allStatuses")}</option>
              {questionStatus.options.map((status) => <option key={status} value={status}>{t(status)}</option>)}
            </select>
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id + "-primary"}>{t("filterPrimary")}</Label>
            <select id={id + "-primary"} className={promptControlClass} value={filters.primary} onChange={(event) => setFilters({ ...filters, primary: event.target.value })}>
              <option value="">{t("allQuestions")}</option>
              <option value="yes">{t("primaryQuestion")}</option>
              <option value="no">{t("nonPrimaryQuestion")}</option>
            </select>
          </div>
          <div className="grid min-w-0 gap-2">
            <Label htmlFor={id + "-keyword"}>{t("filterKeyword")}</Label>
            <Input id={id + "-keyword"} type="search" className="min-w-0 bg-background" value={filters.keyword}
              onChange={(event) => setFilters({ ...filters, keyword: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
              }} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-sm text-muted-foreground">{t("matchingQuestions", {
            matched: formatNumber(locale, matching.length), total: formatNumber(locale, questions.length),
          })}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setFilters(emptyFilters)}>
            {t("clearQuestionFilters")}
          </Button>
        </div>
      </fieldset>
      {matching.length === 0 && questions.length > 0
        ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t("noMatchingQuestions")}</p>
        : children(matching)}
    </>
  );
}

export function QuestionList({ questions, clusters, locale, t }: {
  questions: Array<{ question: PromptQuestion }>;
  clusters: DraftContent["clusters"];
  locale: Locale;
  t: PromptTranslator;
}) {
  return (
    <ul className="space-y-2 text-sm leading-6 [overflow-wrap:anywhere]">
      {questions.map(({ question }) => {
        const index = clusters.findIndex(({ id }) => id === question.clusterId);
        const cluster = clusters[index];
        return (
          <li key={question.id} className="rounded-lg border bg-background px-3 py-2">
            <p className="whitespace-pre-wrap">{question.text}</p>
            <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              {cluster && <span>{clusterLabel(t, locale, cluster, index)}</span>}
              <span>{t(question.status)}</span>
              <span>{t(question.primary ? "primaryQuestion" : "nonPrimaryQuestion")}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
