"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { Messages } from "@/lib/i18n/server";
import { createOperationId } from "@/lib/operation-id";
import type { OfficialSiteCitationEvaluation } from "./rules";

type Tri = "true" | "false" | "unknown";

type OfficialCitationPayload = OfficialSiteCitationEvaluation & {
  conflict?: boolean;
  requestedValue?: Tri | null;
  notice?: string | null;
};

function citationStateLabel(messages: Messages["evidence"], state: OfficialSiteCitationEvaluation["citationSetState"]) {
  if (state === "complete") return messages.complete;
  if (state === "partial") return messages.citationPartial;
  if (state === "unsupported") return messages.citationUnsupported;
  return messages.citationMissing;
}

function officialBasisText(messages: Messages["evidence"], info: OfficialSiteCitationEvaluation) {
  if (info.basis === "incomplete_citation_set") {
    return messages.officialCitationBasis_incomplete_citation_set.replace("{state}", citationStateLabel(messages, info.citationSetState));
  }
  return messages[`officialCitationBasis_${info.basis}`];
}

export function ReviseAnalysisForm({
  brandId,
  observationId,
  expectedVersion,
  initial,
  officialSiteCitation,
  messages,
}: {
  brandId: string;
  observationId: string;
  expectedVersion: number;
  initial: { mentioned: Tri; recommended: Tri; officialSiteCited: Tri };
  officialSiteCitation: OfficialSiteCitationEvaluation;
  messages: Messages["evidence"];
}) {
  const router = useRouter();
  const [mentioned, setMentioned] = useState<Tri>(initial.mentioned);
  const [recommended, setRecommended] = useState<Tri>(initial.recommended);
  const enforcedOfficial = officialSiteCitation.value;
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();

  function select(label: string, value: Tri, onChange: (next: Tri) => void, disabled = false) {
    return (
      <label className="block space-y-1 text-sm">
        <span>{label}</span>
        <select
          className="w-full rounded-md border bg-background px-2 py-1.5 disabled:opacity-70"
          value={value}
          onChange={(event) => onChange(event.target.value as Tri)}
          disabled={pending || done || disabled}
        >
          <option value="true">{messages.true}</option>
          <option value="false">{messages.false}</option>
          <option value="unknown">{messages.unknown}</option>
        </select>
      </label>
    );
  }

  return (
    <form
      className="space-y-3 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        setConflictNotice(null);
        start(async () => {
          const response = await fetch("/api/monitoring/answers", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              action: "revise-analysis",
              brandId,
              observationId,
              expectedVersion,
              operationId: createOperationId(),
              mentioned,
              recommended,
              officialSiteCited: enforcedOfficial,
              reason,
            }),
          });
          const body = await response.json().catch(() => null);
          if (!response.ok) {
            setError(body?.error?.message ?? messages.SERVICE_UNAVAILABLE);
            return;
          }
          const info: OfficialCitationPayload | undefined = body?.officialSiteCitation;
          if (info?.conflict) {
            const requested = info.requestedValue ? messages[info.requestedValue] : messages.unknown;
            setConflictNotice(info.notice ?? messages.officialCitationConflictNotice
              .replace("{requested}", requested)
              .replace("{enforced}", messages[info.value]));
          }
          setDone(true);
          router.refresh();
        });
      }}
    >
      <h2 className="font-medium">{messages.revise}</h2>
      <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
        <p>{messages.officialCitationContractHint.replace("{value}", messages[enforcedOfficial])}</p>
        <p className="text-muted-foreground">{officialBasisText(messages, officialSiteCitation)}</p>
      </div>
      {select(messages.mentioned, mentioned, setMentioned)}
      {select(messages.recommended, recommended, setRecommended)}
      {select(messages.officialSiteCited, enforcedOfficial, () => {}, true)}
      <label className="block space-y-1 text-sm">
        <span>{messages.reviseReason}</span>
        <textarea
          className="min-h-20 w-full rounded-md border bg-background px-2 py-1.5"
          value={reason}
          required
          maxLength={1000}
          onChange={(event) => setReason(event.target.value)}
          disabled={pending || done}
        />
      </label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {conflictNotice && (
        <p role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {conflictNotice}
        </p>
      )}
      {done && <p className="text-sm">{messages.reviseSuccess}</p>}
      <button
        type="submit"
        className="rounded-md bg-foreground px-3 py-1.5 text-sm text-background disabled:opacity-60"
        disabled={pending || done || reason.trim().length === 0}
      >
        {messages.saveRevision}
      </button>
    </form>
  );
}
