"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/i18n/client";
import { previewSavedComparisonAction, requestSavedComparisonAction } from "./actions";
import { usePublicationSelection, type ComparisonPrefill } from "./publication-selection";
import type { SavedComparisonPreview, SavedWindowPreview } from "./saved-retest";
import type { SavedWindows } from "./window-observations";

type PreviewError = Extract<SavedComparisonPreview | SavedWindowPreview, { error: string }>["error"];

const dateFields = [
  { name: "beforeStart", id: "comparison-before-start" },
  { name: "beforeEnd", id: "comparison-before-end" },
  { name: "afterStart", id: "comparison-after-start" },
  { name: "afterEnd", id: "comparison-after-end" },
] as const;
type DateField = (typeof dateFields)[number]["name"];
type WindowSuggestion = { publicationId: string; windows: SavedWindows; endLabel: string };
const selectClass = "h-10 w-full min-w-0 max-w-full rounded-lg border bg-background px-3 text-sm";

export function ComparisonForm({
  children, labels, errors, publicationOptions, suggestions, timezone, windowLabels,
  trackLabels, intentLabels, initialPrefill,
}: {
  children: ReactNode;
  labels: Record<"before" | "after" | "empty" | "overLimit" | "preview" | "pending" | "submit", string>;
  errors: Record<PreviewError, string>;
  publicationOptions: ReactNode;
  suggestions: readonly WindowSuggestion[];
  timezone: string;
  windowLabels: Record<DateField | "publication" | "apply" | "unavailable" | "todos" | "timezone", string>;
  trackLabels: { label: string; modelApi: string; consumerUi: string };
  intentLabels: { label: string; diagnostic: string; businessLoop: string };
  initialPrefill?: ComparisonPrefill;
}) {
  const { locale } = useLocale();
  const formRef = useRef<HTMLFormElement>(null);
  const editVersion = useRef(0);
  const appliedPrefillNonce = useRef<number>(0);
  const { selectedPublication, setSelectedPublication, prefill } = usePublicationSelection();
  const [track, setTrack] = useState<"model_api" | "consumer_ui">(initialPrefill?.track ?? "model_api");
  const [intent, setIntent] = useState<"business_loop" | "diagnostic">(initialPrefill?.intent ?? "diagnostic");
  const [dates, setDates] = useState(
    initialPrefill
      ? {
        beforeStart: initialPrefill.windows.before.start,
        beforeEnd: initialPrefill.windows.before.endExclusive,
        afterStart: initialPrefill.windows.after.start,
        afterEnd: initialPrefill.windows.after.endExclusive,
      }
      : { beforeStart: "", beforeEnd: "", afterStart: "", afterEnd: "" },
  );
  const [inputTimezone, setInputTimezone] = useState(initialPrefill?.timezone ?? timezone);
  const [result, setResult] = useState<SavedComparisonPreview | null>(null);
  const [pending, startTransition] = useTransition();
  const formatNumber = new Intl.NumberFormat(locale);
  const suggestion = suggestions.find((item) => item.publicationId === selectedPublication);

  function clearPreview() {
    editVersion.current += 1;
    setResult(null);
  }

  function applyWindows({ before, after }: SavedWindows, nextTimezone = timezone) {
    setDates({
      beforeStart: before.start,
      beforeEnd: before.endExclusive,
      afterStart: after.start,
      afterEnd: after.endExclusive,
    });
    setInputTimezone(nextTimezone);
  }

  useEffect(() => {
    if (!prefill || prefill.nonce === appliedPrefillNonce.current) return;
    appliedPrefillNonce.current = prefill.nonce;
    editVersion.current += 1;
    setResult(null);
    setTrack(prefill.track);
    setIntent(prefill.intent);
    setDates({
      beforeStart: prefill.windows.before.start,
      beforeEnd: prefill.windows.before.endExclusive,
      afterStart: prefill.windows.after.start,
      afterEnd: prefill.windows.after.endExclusive,
    });
    setInputTimezone(prefill.timezone);
  }, [prefill]);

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
      onChange={clearPreview}
      onSubmit={(event) => {
        if (pending) event.preventDefault();
      }}
    >
      {children}
      <label className="grid min-w-0 gap-1 text-sm" htmlFor="comparison-track">
        <span>{trackLabels.label}</span>
        <select
          id="comparison-track"
          name="track"
          value={track}
          onChange={(event) => setTrack(event.currentTarget.value === "consumer_ui" ? "consumer_ui" : "model_api")}
          className={selectClass}
        >
          <option value="model_api">{trackLabels.modelApi}</option>
          <option value="consumer_ui">{trackLabels.consumerUi}</option>
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm" htmlFor="comparison-intent">
        <span>{intentLabels.label}</span>
        <select
          id="comparison-intent"
          name="intent"
          value={intent}
          onChange={(event) => setIntent(event.currentTarget.value === "business_loop" ? "business_loop" : "diagnostic")}
          className={selectClass}
        >
          <option value="diagnostic">{intentLabels.diagnostic}</option>
          <option value="business_loop">{intentLabels.businessLoop}</option>
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm sm:col-span-2" htmlFor="comparison-publication">
        <span>{windowLabels.publication}</span>
        <select
          id="comparison-publication"
          name="publicationId"
          value={selectedPublication}
          className={selectClass}
          onChange={(event) => {
            const id = event.currentTarget.value;
            setSelectedPublication(id);
            const next = suggestions.find((item) => item.publicationId === id);
            if (next) applyWindows(next.windows);
          }}
        >
          {publicationOptions}
        </select>
      </label>
      {suggestion ? (
        <div className="space-y-2 text-sm sm:col-span-2">
          <Button type="button" variant="outline" className="h-auto max-w-full whitespace-normal" onClick={() => {
            applyWindows(suggestion.windows);
            clearPreview();
          }}>
            {windowLabels.apply}
          </Button>
          <p className="break-words text-muted-foreground">{suggestion.endLabel}{" "}
            <a href="#todos-heading" className="underline">{windowLabels.todos}</a>
          </p>
        </div>
      ) : selectedPublication ? (
        <p className="break-words text-sm text-muted-foreground sm:col-span-2">{windowLabels.unavailable}</p>
      ) : null}
      {dateFields.map(({ name, id }) => (
        <label key={name} className="grid min-w-0 gap-1 text-sm" htmlFor={id}>
          <span>{windowLabels[name]}</span>
          <Input id={id} name={name} required autoComplete="off" inputMode="numeric"
            pattern="\d{4}-\d{2}-\d{2}" placeholder="YYYY-MM-DD" maxLength={10}
            value={dates[name]} onChange={(event) => setDates({ ...dates, [name]: event.currentTarget.value })} />
        </label>
      ))}
      <label className="grid min-w-0 gap-1 text-sm sm:col-span-2" htmlFor="comparison-timezone">
        <span>{windowLabels.timezone}</span>
        <Input id="comparison-timezone" name="timezone" required autoComplete="off" maxLength={80}
          value={inputTimezone} onChange={(event) => setInputTimezone(event.currentTarget.value)} />
      </label>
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
