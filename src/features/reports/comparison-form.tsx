"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/i18n/client";
import { previewSavedComparisonAction, requestSavedComparisonAction } from "./actions";
import type { SavedComparisonPreview, SavedWindowPreview } from "./saved-retest";

type PreviewError = Extract<SavedComparisonPreview | SavedWindowPreview, { error: string }>["error"];

export function ComparisonForm({ children, labels, errors }: {
  children: ReactNode;
  labels: Record<"before" | "after" | "empty" | "overLimit" | "preview" | "pending" | "submit", string>;
  errors: Record<PreviewError, string>;
}) {
  const { locale } = useLocale();
  const formRef = useRef<HTMLFormElement>(null);
  const editVersion = useRef(0);
  const [result, setResult] = useState<SavedComparisonPreview | null>(null);
  const [pending, startTransition] = useTransition();
  const formatNumber = new Intl.NumberFormat(locale);

  function preview() {
    const form = formRef.current;
    if (!form?.reportValidity()) return;
    const version = editVersion.current;
    const data = new FormData(form);
    setResult(null);
    startTransition(async () => {
      let next: SavedComparisonPreview;
      try {
        next = await previewSavedComparisonAction(data);
      } catch {
        next = { error: "SERVICE_UNAVAILABLE" };
      }
      if (editVersion.current === version) setResult(next);
    });
  }

  function windowResult(window: SavedWindowPreview) {
    if ("error" in window) return errors[window.error];
    if ("overLimit" in window) return labels.overLimit;
    return (
      <>
        <span className="tabular-nums">{formatNumber.format(window.count)}</span>
        {window.count === 0 ? <p className="font-normal text-muted-foreground">{labels.empty}</p> : null}
      </>
    );
  }

  return (
    <form
      action={requestSavedComparisonAction}
      ref={formRef}
      className="grid min-w-0 gap-3 sm:grid-cols-2"
      onChange={() => {
        editVersion.current += 1;
        setResult(null);
      }}
      onSubmit={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      {children}
      <Button type="button" variant="outline" disabled={pending} onClick={preview}
        className="h-auto max-w-full whitespace-normal sm:col-span-2">
        {labels.preview}
      </Button>
      <div role="status" className="min-w-0 break-words text-sm leading-6 sm:col-span-2">
        {pending ? <p>{labels.pending}</p> : null}
        {result && "error" in result ? <p>{errors[result.error]}</p> : null}
        {result && "before" in result ? (
          <dl className="grid gap-3 rounded-lg border bg-background p-3 sm:grid-cols-2">
            <div className="min-w-0">
              <dt>{labels.before}</dt>
              <dd className="font-medium">{windowResult(result.before)}</dd>
            </div>
            <div className="min-w-0">
              <dt>{labels.after}</dt>
              <dd className="font-medium">{windowResult(result.after)}</dd>
            </div>
          </dl>
        ) : null}
      </div>
      <Button type="submit" disabled={pending} className="h-auto max-w-full whitespace-normal sm:col-span-2">
        {labels.submit}
      </Button>
    </form>
  );
}
