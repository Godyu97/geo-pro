"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { MAX_VERSION_IMAGES } from "./contracts";

export type VersionImagePickerItem = {
  id: string;
  label: string;
  secondaryRef: string | null;
  attached: boolean;
  versionLabel: string | null;
  rightsLabel: string | null;
  reviewLabel: string | null;
  visibilityLabel: string | null;
  kindLabel: string | null;
  invalidReason: "revoked" | "expired" | "version_changed" | null;
};

const wrapBadgeClass = "h-auto max-w-full whitespace-normal text-left [overflow-wrap:anywhere]";

/** Select or clear same-brand image assets by display name for a content version. */
export function VersionImagePicker({
  options,
  legend,
  hint,
  countLabels,
  limitReachedLabel,
  emptyLabel,
  assetsLinkLabel,
  assetsHref,
  versionChangedLabel,
}: {
  options: ReadonlyArray<VersionImagePickerItem>;
  legend: string;
  hint: string;
  countLabels: ReadonlyArray<string>;
  limitReachedLabel: string;
  emptyLabel: string;
  assetsLinkLabel: string;
  assetsHref: string;
  versionChangedLabel: string;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    options.filter((item) => item.attached).map((item) => item.id).slice(0, MAX_VERSION_IMAGES),
  );
  const availableIds = new Set(options.map((item) => item.id));
  const activeSelected = selectedIds.filter((id) => availableIds.has(id));
  const selectedSet = new Set(activeSelected);
  const atLimit = activeSelected.length >= MAX_VERSION_IMAGES;
  const countLabel = countLabels[Math.min(activeSelected.length, MAX_VERSION_IMAGES)] ?? countLabels[0] ?? "";

  function toggle(id: string) {
    setSelectedIds((prev) => {
      const filtered = prev.filter((item) => availableIds.has(item));
      if (filtered.includes(id)) {
        return filtered.filter((item) => item !== id);
      }
      if (filtered.length >= MAX_VERSION_IMAGES) {
        return filtered;
      }
      return [...filtered, id];
    });
  }

  return (
    <fieldset id="version-images" className="min-w-0 scroll-mt-24 space-y-2.5 text-sm sm:col-span-2">
      <legend className="text-muted-foreground">{legend}</legend>
      <p className="break-words text-sm leading-6 text-muted-foreground">{hint}</p>
      <p className="text-xs text-muted-foreground tabular-nums">{countLabel}</p>
      {options.length === 0 ? (
        <div className="space-y-2 rounded-xl border border-dashed bg-background px-4 py-4 text-sm text-muted-foreground">
          <p className="break-words">{emptyLabel}</p>
          <Link href={assetsHref} prefetch={false} className="inline-block text-primary underline underline-offset-4">
            {assetsLinkLabel}
          </Link>
        </div>
      ) : (
        <ul className="space-y-2">
          {options.map((item) => {
            const checked = selectedSet.has(item.id);
            return (
              <li key={item.id} className="min-w-0 rounded-xl border bg-background px-3 py-2.5">
                <label className="flex min-w-0 cursor-pointer items-start gap-2.5 break-words">
                  <input
                    type="checkbox"
                    name="imageAssetId"
                    value={item.id}
                    checked={checked}
                    disabled={!checked && atLimit}
                    onChange={() => toggle(item.id)}
                    className="mt-1 size-4 shrink-0 accent-primary focus-visible:ring-3 focus-visible:ring-ring/50"
                  />
                  <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{item.label}</span>
                </label>
                <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 pl-6.5 text-xs">
                  {item.versionLabel ? <Badge variant="outline" className={wrapBadgeClass}>{item.versionLabel}</Badge> : null}
                  {item.rightsLabel ? (
                    <Badge
                      variant={item.invalidReason && item.invalidReason !== "version_changed" ? "destructive" : "secondary"}
                      className={wrapBadgeClass}
                    >
                      {item.rightsLabel}
                    </Badge>
                  ) : null}
                  {item.invalidReason === "version_changed" ? (
                    <Badge variant="destructive" className={wrapBadgeClass}>{versionChangedLabel}</Badge>
                  ) : null}
                  {item.reviewLabel ? <Badge variant="outline" className={wrapBadgeClass}>{item.reviewLabel}</Badge> : null}
                  {item.visibilityLabel ? <Badge variant="outline" className={wrapBadgeClass}>{item.visibilityLabel}</Badge> : null}
                  {item.kindLabel ? <Badge variant="outline" className={wrapBadgeClass}>{item.kindLabel}</Badge> : null}
                </div>
                {item.secondaryRef ? (
                  <p className="mt-1 pl-6.5 [overflow-wrap:anywhere] text-xs leading-5 text-muted-foreground">
                    {item.secondaryRef}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {atLimit && options.length > MAX_VERSION_IMAGES ? (
        <p role="status" className="text-xs text-muted-foreground">{limitReachedLabel}</p>
      ) : null}
    </fieldset>
  );
}
