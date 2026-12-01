"use client";

import { useState } from "react";
import { MAX_BATCH_BRIEFS, defaultSelectedBriefIds } from "./rules";

export type ConfirmedBriefOption = {
  id: string;
  title: string;
  primaryPage: string;
};

/** Select 1 to 5 confirmed briefs by title for small-batch draft generation. */
export function BatchBriefPicker({
  briefs,
  legend,
  countLabels,
  limitReachedLabel,
  noneSelectedLabel,
}: {
  briefs: ReadonlyArray<ConfirmedBriefOption>;
  legend: string;
  countLabels: ReadonlyArray<string>;
  limitReachedLabel: string;
  noneSelectedLabel: string;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    defaultSelectedBriefIds(briefs.map((item) => item.id)),
  );
  const availableIds = new Set(briefs.map((item) => item.id));
  const activeSelected = selectedIds.filter((id) => availableIds.has(id));
  const selectedSet = new Set(activeSelected);
  const atLimit = activeSelected.length >= MAX_BATCH_BRIEFS;
  const countLabel = countLabels[Math.min(activeSelected.length, MAX_BATCH_BRIEFS)] ?? countLabels[0] ?? "";

  function toggle(id: string) {
    setSelectedIds((prev) => {
      const filtered = prev.filter((item) => availableIds.has(item));
      if (filtered.includes(id)) {
        return filtered.filter((item) => item !== id);
      }
      if (filtered.length >= MAX_BATCH_BRIEFS) {
        return filtered;
      }
      return [...filtered, id];
    });
  }

  return (
    <fieldset className="min-w-0 space-y-2.5 text-sm">
      <legend className="text-muted-foreground">{legend}</legend>
      <p className="text-xs text-muted-foreground tabular-nums">{countLabel}</p>
      <ul className="space-y-2">
        {briefs.map((item) => {
          const checked = selectedSet.has(item.id);
          return (
            <li key={item.id} className="min-w-0 rounded-xl border bg-background px-3 py-2.5">
              <label className="flex min-w-0 cursor-pointer items-start gap-2.5 break-words">
                <input
                  type="checkbox"
                  name="briefId"
                  value={item.id}
                  checked={checked}
                  disabled={!checked && atLimit}
                  onChange={() => toggle(item.id)}
                  className="mt-1 size-4 shrink-0 accent-primary focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <span className="min-w-0 flex-1 font-medium">{item.title}</span>
              </label>
              <p className="mt-1 pl-6.5 [overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
                {item.primaryPage}
              </p>
            </li>
          );
        })}
      </ul>
      {atLimit && briefs.length > MAX_BATCH_BRIEFS ? (
        <p role="status" className="text-xs text-muted-foreground">{limitReachedLabel}</p>
      ) : null}
      {activeSelected.length === 0 ? (
        <p role="status" className="text-xs text-muted-foreground">{noneSelectedLabel}</p>
      ) : null}
    </fieldset>
  );
}
