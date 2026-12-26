"use client";

import { useState } from "react";
import { Label } from "@/components/ui/label";
import {
  consumerSearchEvidenceInputSchema,
  consumerSearchEvidenceStates,
  consumerSearchNoteLengthMax,
  consumerSearchQueryLengthMax,
  consumerSearchQueryMax,
  type ConsumerSearchEvidenceInput,
  type ConsumerSearchEvidenceState,
} from "./contracts";

type FieldKey = "consumerSearchState" | "consumerSearchStateHint" | "consumerSearchConflictPreview"
  | "consumerSearchQueries" | "consumerSearchQueriesHint" | "consumerSearchNote" | "consumerSearchNoteHint"
  | `consumerSearchState_${ConsumerSearchEvidenceState}`;

export function useConsumerSearchFields(initial?: ConsumerSearchEvidenceInput | null) {
  const [state, setState] = useState<ConsumerSearchEvidenceState>(initial?.state ?? "unavailable");
  const [queries, setQueries] = useState(initial?.visibleQueries?.join("\n") ?? "");
  const [note, setNote] = useState(initial?.note ?? "");

  function parse() {
    return consumerSearchEvidenceInputSchema.safeParse({
      state,
      visibleQueries: queries.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      note: note.trim() || null,
    });
  }

  function reset() {
    setState("unavailable");
    setQueries("");
    setNote("");
  }

  return { state, setState, queries, setQueries, note, setNote, parse, reset };
}

const fieldClass = "w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring";

export function ConsumerSearchFields({ prefix, fields, requestedNetworkMode, pending, t }: {
  prefix: string;
  fields: ReturnType<typeof useConsumerSearchFields>;
  requestedNetworkMode: "on" | "off" | "unknown";
  pending: boolean;
  t: (key: FieldKey) => string;
}) {
  const stateId = `${prefix}-state`;
  return (
    <div className="min-w-0 space-y-3 rounded-xl border bg-muted/20 p-3 sm:p-4">
      <div className="min-w-0 space-y-1">
        <Label htmlFor={stateId}>{t("consumerSearchState")}</Label>
        <select
          id={stateId}
          className={fieldClass}
          value={fields.state}
          disabled={pending}
          aria-describedby={`${stateId}-hint`}
          onChange={(event) => fields.setState(event.target.value as ConsumerSearchEvidenceState)}
        >
          {consumerSearchEvidenceStates.map((state) => (
            <option key={state} value={state}>{t(`consumerSearchState_${state}`)}</option>
          ))}
        </select>
        <p id={`${stateId}-hint`} className="text-sm leading-6 text-muted-foreground">{t("consumerSearchStateHint")}</p>
      </div>
      {requestedNetworkMode === "off" && fields.state === "visible_search_completed" && (
        <p role="status" className="rounded-lg border border-destructive/40 bg-card p-3 text-sm leading-6 text-destructive">
          {t("consumerSearchConflictPreview")}
        </p>
      )}
      <div className="min-w-0 space-y-1">
        <Label htmlFor={`${prefix}-queries`}>{t("consumerSearchQueries")}</Label>
        <textarea
          id={`${prefix}-queries`}
          className={fieldClass}
          value={fields.queries}
          maxLength={(consumerSearchQueryLengthMax + 1) * consumerSearchQueryMax - 1}
          disabled={pending}
          aria-describedby={`${prefix}-queries-hint`}
          onChange={(event) => fields.setQueries(event.target.value)}
        />
        <p id={`${prefix}-queries-hint`} className="text-sm leading-6 text-muted-foreground">{t("consumerSearchQueriesHint")}</p>
      </div>
      <div className="min-w-0 space-y-1">
        <Label htmlFor={`${prefix}-note`}>{t("consumerSearchNote")}</Label>
        <textarea
          id={`${prefix}-note`}
          className={fieldClass}
          value={fields.note}
          maxLength={consumerSearchNoteLengthMax}
          disabled={pending}
          aria-describedby={`${prefix}-note-hint`}
          onChange={(event) => fields.setNote(event.target.value)}
        />
        <p id={`${prefix}-note-hint`} className="text-sm leading-6 text-muted-foreground">{t("consumerSearchNoteHint")}</p>
      </div>
    </div>
  );
}
