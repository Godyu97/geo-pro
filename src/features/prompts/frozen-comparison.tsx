"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { FrozenQuestionComparison } from "./comparison";
import { promptControlClass, type PromptTranslator } from "./question-filters";
import type { PromptWorkspace } from "./service";

type Change = FrozenQuestionComparison["changed"][number];
type Field = Change["fields"][number];

const fieldLabels = {
  text: "comparisonText", type: "type", status: "filterStatus", primary: "filterPrimary",
  region: "region", language: "language", cluster: "cluster",
} as const satisfies Record<Field, Parameters<PromptTranslator>[0]>;

function fieldValue(t: PromptTranslator, question: Change["after"], field: Field) {
  switch (field) {
    case "primary": return t(question.primary ? "primaryQuestion" : "nonPrimaryQuestion");
    case "type": return t(question.type);
    case "status": return t(question.status);
    case "cluster": {
      const cluster = question.cluster;
      if (!cluster) return "—";
      return (
        <>
          <p>{[cluster.audience, cluster.intent, cluster.id.slice(0, 8)].filter(Boolean).join(" · ")}</p>
          {cluster.primaryPage && <p>{cluster.primaryPage}</p>}
          {cluster.conversionAction && <p>{cluster.conversionAction}</p>}
        </>
      );
    }
    default: return question[field];
  }
}

function DifferenceResults({ differences, t, locale }: {
  differences: FrozenQuestionComparison;
  t: PromptTranslator;
  locale: Locale;
}) {
  const groupTitles = {
    added: "comparisonAdded", removed: "comparisonRemoved", changed: "comparisonChanged",
  } as const;

  return (
    <div className="space-y-4">
      <p role="status" className="text-sm font-medium">{t("comparisonCounts", {
        added: formatNumber(locale, differences.added.length),
        removed: formatNumber(locale, differences.removed.length),
        changed: formatNumber(locale, differences.changed.length),
      })}</p>
      {(["added", "removed", "changed"] as const).map((group) => differences[group].length > 0 && (
        <section key={group} className="min-w-0 space-y-2">
          <h4 className="text-sm font-semibold">{t(groupTitles[group])}</h4>
          {group === "changed" ? (
            <ul className="space-y-2">
              {differences.changed.map(({ before, after, fields }) => (
                <li key={after.id} className="min-w-0 space-y-2 rounded-lg border bg-background p-3 text-sm [overflow-wrap:anywhere]">
                  {!fields.includes("text") && <p className="font-medium whitespace-pre-wrap">{after.text}</p>}
                  <dl className="space-y-2">
                    {fields.map((field) => (
                      <div key={field} className="grid min-w-0 gap-2 border-b pb-2 last:border-b-0 last:pb-0 sm:grid-cols-2">
                        <dt className="font-medium sm:col-span-2">{t(fieldLabels[field])}</dt>
                        <dd className="min-w-0 whitespace-pre-wrap"><span className="block text-xs text-muted-foreground">{t("baselineVersion")}</span>{fieldValue(t, before, field)}</dd>
                        <dd className="min-w-0 whitespace-pre-wrap"><span className="block text-xs text-muted-foreground">{t("comparisonVersion")}</span>{fieldValue(t, after, field)}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="space-y-2">
              {differences[group].map(({ id, text }) => (
                <li key={id} className="rounded-lg border bg-background px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

export function FrozenComparison({ brandId, versions, t, locale }: {
  brandId: string;
  versions: PromptWorkspace["versionOptions"];
  t: PromptTranslator;
  locale: Locale;
}) {
  const [baseline, setBaseline] = useState(versions[1]?.id ?? "");
  const [comparison, setComparison] = useState(versions[0]?.id ?? "");
  const [differences, setDifferences] = useState<FrozenQuestionComparison | null>(null);
  const [error, setError] = useState<"notFound" | "signIn" | "comparisonUnavailable" | null>(null);
  const [pending, startTransition] = useTransition();

  function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !baseline || !comparison || baseline === comparison) return;
    setError(null);
    setDifferences(null);
    startTransition(async () => {
      try {
        const query = new URLSearchParams({ baselineVersion: baseline, comparisonVersion: comparison });
        const response = await fetch(`/api/brands/${brandId}/questions?${query}`);
        if (!response.ok) {
          setError(response.status === 404 ? "notFound" : response.status === 401 ? "signIn" : "comparisonUnavailable");
          return;
        }
        setDifferences(await response.json() as FrozenQuestionComparison);
      } catch {
        setError("comparisonUnavailable");
      }
    });
  }

  const options = versions.map((item) => (
    <option key={item.id} value={item.id}>
      {t("versionOption", {
        version: formatNumber(locale, item.version),
        date: formatDateTime(locale, new Date(item.createdAt)),
      })}
    </option>
  ));

  return (
    <section aria-labelledby="prompt-comparison" className="min-w-0 space-y-3 border-b pb-4">
      <h3 id="prompt-comparison" className="font-semibold">{t("frozenComparison")}</h3>
      {versions.length < 2 ? (
        <p className="text-sm text-muted-foreground">{t("comparisonNeedsVersions")}</p>
      ) : (
        <>
          <p className="text-sm leading-6 text-muted-foreground">{t("comparisonScope")}</p>
          <form className="grid min-w-0 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]" onSubmit={compare}>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="prompt-comparison-baseline">{t("baselineVersion")}</Label>
              <select id="prompt-comparison-baseline" className={promptControlClass} value={baseline} disabled={pending} onChange={(event) => {
                setBaseline(event.target.value);
                setDifferences(null);
                setError(null);
              }}>{options}</select>
            </div>
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="prompt-comparison-target">{t("comparisonVersion")}</Label>
              <select id="prompt-comparison-target" className={promptControlClass} value={comparison} disabled={pending} onChange={(event) => {
                setComparison(event.target.value);
                setDifferences(null);
                setError(null);
              }}>{options}</select>
            </div>
            <Button type="submit" variant="outline" className="h-auto min-h-9 justify-self-start whitespace-normal" disabled={pending || baseline === comparison}>
              {pending ? t("comparingVersions") : t("compareVersions")}
            </Button>
          </form>
          {baseline === comparison && <p role="status" className="text-sm text-muted-foreground">{t("comparisonDistinct")}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{t(error)}</p>}
          {differences && <DifferenceResults differences={differences} t={t} locale={locale} />}
        </>
      )}
    </section>
  );
}
