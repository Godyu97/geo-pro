"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import type { DiffLine, VersionDiffBaselineKind, VersionDiffComparisons, VersionDiffView, VersionInvalidationReason } from "./version-review";

export type VersionDiffLabels = {
  heading: string;
  emptyBaseline: string;
  legacyApprovalOnly: string;
  baselineLabels: Record<VersionDiffBaselineKind, string>;
  fingerprintLabel: string;
  fingerprintChanged: string;
  fingerprintUnchanged: string;
  capturedAtLabel: string;
  actorLabel: string;
  invalidationReasonsLabel: string;
  reasonLabels: Record<VersionInvalidationReason, string>;
  titleLabel: string;
  bodyLabel: string;
  imagesLabel: string;
  channelLabel: string;
  labelingLabel: string;
  factsLabel: string;
  noChanges: string;
  addedLabel: string;
  removedLabel: string;
  beforeLabel: string;
  afterLabel: string;
  unchangedCount: string;
  imagesCountSummary: string;
  imagesDeltaSummary: string;
  collapsedLinesLabel: string;
};

type RenderChunk =
  | { kind: "line"; line: DiffLine; key: string }
  | { kind: "collapsed"; count: number; key: string };

function collapseEqualRuns(lines: ReadonlyArray<DiffLine>, threshold = 8, context = 2): RenderChunk[] {
  const chunks: RenderChunk[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type !== "equal") {
      chunks.push({ kind: "line", line: lines[i], key: `l-${i}` });
      i += 1;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j].type === "equal") j += 1;
    const runLength = j - i;
    if (runLength <= threshold) {
      for (let k = i; k < j; k += 1) {
        chunks.push({ kind: "line", line: lines[k], key: `l-${k}` });
      }
    } else {
      const keepStart = i === 0 ? 0 : context;
      const keepEnd = j === lines.length ? 0 : context;
      for (let k = i; k < i + keepStart; k += 1) {
        chunks.push({ kind: "line", line: lines[k], key: `l-${k}` });
      }
      const hidden = runLength - keepStart - keepEnd;
      if (hidden > 0) {
        chunks.push({ kind: "collapsed", count: hidden, key: `c-${i}-${j}` });
      }
      for (let k = j - keepEnd; k < j; k += 1) {
        chunks.push({ kind: "line", line: lines[k], key: `l-${k}` });
      }
    }
    i = j;
  }
  return chunks;
}

function formatText(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));
}

function DiffDetailBody({
  view,
  actorName,
  labels,
  statusLabels,
}: {
  view: VersionDiffView;
  actorName: string | null;
  labels: VersionDiffLabels;
  statusLabels: Record<"verified" | "unverified", string>;
}) {
  if (view.baselineKind === "none") {
    return (
      <div className="space-y-2 text-sm">
        <p className="break-words leading-6 text-muted-foreground">{labels.emptyBaseline}</p>
        <p className="[overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
          {labels.fingerprintLabel}: <code className="font-mono">{view.currentFingerprint}</code>
        </p>
      </div>
    );
  }

  const chunks = view.body.changed ? collapseEqualRuns(view.body.lines) : [];

  return (
    <div className="min-w-0 space-y-4 text-sm">
      <div className="space-y-2 rounded-xl border bg-background px-4 py-3 text-xs leading-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge variant={view.fingerprintChanged ? "destructive" : "secondary"}>
            {view.fingerprintChanged ? labels.fingerprintChanged : labels.fingerprintUnchanged}
          </Badge>
          {view.baselineCapturedAt ? (
            <span className="text-muted-foreground">
              {labels.capturedAtLabel}: {view.baselineCapturedAt}
            </span>
          ) : null}
          {actorName ? (
            <span className="[overflow-wrap:anywhere] text-muted-foreground">
              {labels.actorLabel}: {actorName}
            </span>
          ) : null}
        </div>
        {view.baselineFingerprint ? (
          <p className="[overflow-wrap:anywhere] text-muted-foreground">
            {labels.beforeLabel}: <code className="font-mono">{view.baselineFingerprint}</code>
          </p>
        ) : null}
        <p className="[overflow-wrap:anywhere] text-muted-foreground">
          {labels.afterLabel}: <code className="font-mono">{view.currentFingerprint}</code>
        </p>
      </div>

      {view.baselineKind === "legacy_approval_only" ? (
        <p className="rounded-xl border border-dashed px-4 py-3 break-words text-sm leading-6 text-muted-foreground">
          {labels.legacyApprovalOnly}
        </p>
      ) : (
        <>
          {view.invalidationReasons.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">{labels.invalidationReasonsLabel}</p>
              <div className="flex min-w-0 flex-wrap gap-1.5">
                {view.invalidationReasons.map((reason) => (
                  <Badge key={reason} variant="outline" className="h-auto max-w-full whitespace-normal text-left">
                    {labels.reasonLabels[reason]}
                  </Badge>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{labels.noChanges}</p>
          )}

          {view.title.changed ? (
            <div className="min-w-0 space-y-1.5 rounded-xl border bg-background px-4 py-3">
              <h3 className="text-xs font-medium text-muted-foreground">{labels.titleLabel}</h3>
              <p className="rounded bg-destructive/10 px-2 py-1 [overflow-wrap:anywhere] text-xs leading-5 line-through decoration-destructive/60">
                - {view.title.before ?? ""}
              </p>
              <p className="rounded bg-emerald-500/10 px-2 py-1 [overflow-wrap:anywhere] text-xs leading-5 text-emerald-900 dark:text-emerald-200">
                + {view.title.after}
              </p>
            </div>
          ) : null}

          {view.body.changed ? (
            <div className="min-w-0 space-y-2 rounded-xl border bg-background px-3 py-3">
              <div className="flex flex-wrap items-center gap-2 px-1">
                <h3 className="text-xs font-medium text-muted-foreground">{labels.bodyLabel}</h3>
                <Badge variant="outline" className="tabular-nums text-emerald-800 dark:text-emerald-300">
                  +{view.body.addedCount} {labels.addedLabel}
                </Badge>
                <Badge variant="outline" className="tabular-nums text-destructive">
                  -{view.body.removedCount} {labels.removedLabel}
                </Badge>
              </div>
              <ol className="min-w-0 divide-y divide-border/40 font-mono text-xs leading-5">
                {chunks.map((chunk) => {
                  if (chunk.kind === "collapsed") {
                    return (
                      <li key={chunk.key} className="px-2 py-1.5 text-center font-sans text-xs text-muted-foreground">
                        {formatText(labels.collapsedLinesLabel, { count: chunk.count })}
                      </li>
                    );
                  }
                  const { line } = chunk;
                  const rowClass = line.type === "added"
                    ? "bg-emerald-500/10 text-emerald-950 dark:text-emerald-100"
                    : line.type === "removed"
                      ? "bg-destructive/10 text-destructive"
                      : "text-muted-foreground";
                  const sign = line.type === "added" ? "+" : line.type === "removed" ? "-" : " ";
                  return (
                    <li key={chunk.key} className={`grid min-w-0 grid-cols-[2.25rem_2.25rem_1rem_minmax(0,1fr)] gap-1 px-1.5 py-0.5 ${rowClass}`}>
                      <span className="select-none text-right tabular-nums opacity-70">{line.oldLine ?? ""}</span>
                      <span className="select-none text-right tabular-nums opacity-70">{line.newLine ?? ""}</span>
                      <span className="select-none text-center font-semibold">{sign}</span>
                      <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{line.text || " "}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : null}

          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {view.images.changed ? (
              <div className="min-w-0 space-y-1 rounded-xl border bg-background px-4 py-3 text-xs leading-5">
                <h3 className="font-medium text-muted-foreground">{labels.imagesLabel}</h3>
                <p className="tabular-nums">
                  {formatText(labels.imagesCountSummary, {
                    before: view.images.beforeCount,
                    after: view.images.afterCount,
                  })}
                </p>
                <p className="tabular-nums text-muted-foreground">
                  {formatText(labels.imagesDeltaSummary, {
                    added: view.images.addedCount,
                    removed: view.images.removedCount,
                  })}
                </p>
                {view.images.addedIds.length > 0 ? (
                  <p className="[overflow-wrap:anywhere] text-emerald-800 dark:text-emerald-300">
                    + {view.images.addedIds.join(", ")}
                  </p>
                ) : null}
                {view.images.removedIds.length > 0 ? (
                  <p className="[overflow-wrap:anywhere] text-destructive">
                    - {view.images.removedIds.join(", ")}
                  </p>
                ) : null}
              </div>
            ) : null}

            {view.targetChannel.changed ? (
              <div className="min-w-0 space-y-1 rounded-xl border bg-background px-4 py-3 text-xs leading-5">
                <h3 className="font-medium text-muted-foreground">{labels.channelLabel}</h3>
                <p className="[overflow-wrap:anywhere] text-destructive">- {view.targetChannel.before ?? ""}</p>
                <p className="[overflow-wrap:anywhere] text-emerald-800 dark:text-emerald-300">+ {view.targetChannel.after}</p>
              </div>
            ) : null}

            {view.labelingProfile.changed ? (
              <div className="min-w-0 space-y-1 rounded-xl border bg-background px-4 py-3 text-xs leading-5">
                <h3 className="font-medium text-muted-foreground">{labels.labelingLabel}</h3>
                <p className="[overflow-wrap:anywhere] text-destructive">
                  - {view.labelingProfile.versionBefore ?? ""} · {view.labelingProfile.statusBefore ? statusLabels[view.labelingProfile.statusBefore] : ""}
                </p>
                <p className="[overflow-wrap:anywhere] text-emerald-800 dark:text-emerald-300">
                  + {view.labelingProfile.versionAfter} · {statusLabels[view.labelingProfile.statusAfter]}
                </p>
              </div>
            ) : null}

            {view.facts.changed ? (
              <div className="min-w-0 space-y-1 rounded-xl border bg-background px-4 py-3 text-xs leading-5">
                <h3 className="font-medium text-muted-foreground">{labels.factsLabel}</h3>
                {view.facts.addedIds.length > 0 ? (
                  <p className="[overflow-wrap:anywhere] text-emerald-800 dark:text-emerald-300">
                    + {view.facts.addedIds.join(", ")}
                  </p>
                ) : null}
                {view.facts.removedIds.length > 0 ? (
                  <p className="[overflow-wrap:anywhere] text-destructive">
                    - {view.facts.removedIds.join(", ")}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

export function VersionDiffPanel({
  comparisons,
  defaultOpen,
  actorLabels,
  labels,
  statusLabels,
}: {
  comparisons: VersionDiffComparisons;
  defaultOpen: boolean;
  actorLabels: Record<string, string>;
  labels: VersionDiffLabels;
  statusLabels: Record<"verified" | "unverified", string>;
}) {
  const options = [comparisons.primary, ...comparisons.alternatives];
  const [selectedIndex, setSelectedIndex] = useState(0);
  const active = options[selectedIndex] ?? comparisons.primary;
  const summaryLabel = labels.baselineLabels[active.baselineKind];
  const actorName = active.baselineActorId ? (actorLabels[active.baselineActorId] ?? active.baselineActorId) : null;

  return (
    <section
      id="version-diff"
      aria-labelledby="version-diff-heading"
      className="min-w-0 rounded-2xl border bg-card p-5"
    >
      <details open={defaultOpen} className="group min-w-0">
        <summary className="flex min-w-0 cursor-pointer list-none flex-wrap items-center justify-between gap-2 rounded-md outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 id="version-diff-heading" className="text-lg font-semibold">
              {labels.heading}
            </h2>
            <Badge variant={active.fingerprintChanged ? "destructive" : "outline"} className="h-auto max-w-full whitespace-normal text-left">
              {summaryLabel}
            </Badge>
          </div>
          {active.body.changed ? (
            <span className="text-xs tabular-nums text-muted-foreground">
              +{active.body.addedCount} / -{active.body.removedCount}
            </span>
          ) : null}
        </summary>

        <div className="mt-4 min-w-0 space-y-4">
          {options.length > 1 ? (
            <div role="tablist" aria-label={labels.heading} className="flex min-w-0 flex-wrap gap-2">
              {options.map((option, index) => {
                const selected = index === selectedIndex;
                return (
                  <button
                    key={`${option.baselineKind}-${option.baselineFingerprint ?? index}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setSelectedIndex(index)}
                    className={`min-h-9 rounded-lg border px-3 py-1.5 text-xs font-medium outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 ${
                      selected
                        ? "border-primary bg-primary/10 text-primary"
                        : "bg-background text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {labels.baselineLabels[option.baselineKind]}
                  </button>
                );
              })}
            </div>
          ) : null}

          <DiffDetailBody
            view={active}
            actorName={actorName}
            labels={labels}
            statusLabels={statusLabels}
          />
        </div>
      </details>
    </section>
  );
}
