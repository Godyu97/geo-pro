"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PublicationEvidenceGrade } from "./intervention-contracts";
import { registerInterventionPageAction } from "./intervention-actions";

const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";

export type InterventionPublicationChoice = {
  id: string;
  pageUrl: string;
  effectiveAt: string;
  evidenceGrade: PublicationEvidenceGrade;
  optionLabel: string;
  previewLabel: string;
};

export function InterventionPageForm({
  brandId,
  batchId,
  publications,
  labels,
}: {
  brandId: string;
  batchId: string;
  publications: readonly InterventionPublicationChoice[];
  labels: {
    pageTitle: string;
    publicationLabel: string;
    publicationNone: string;
    publicationHint: string;
    publicationEmpty: string;
    pageKey: string;
    pageKeyHint: string;
    verifiedAt: string;
    verifiedAtHint: string;
    savePage: string;
  };
}) {
  const pubFieldId = `intervention-publication-${batchId}`;
  const pageFieldId = `intervention-page-${batchId}`;
  const timeFieldId = `intervention-time-${batchId}`;
  const pageInputRef = useRef<HTMLInputElement>(null);
  const lastAutoPageKey = useRef("");
  const [selectedPubId, setSelectedPubId] = useState("");

  const selectedPublication = publications.find((item) => item.id === selectedPubId);

  function onPublicationChange(nextId: string) {
    setSelectedPubId(nextId);
    const chosen = publications.find((item) => item.id === nextId);
    const pageInput = pageInputRef.current;
    if (!pageInput) return;
    if (chosen) {
      if (pageInput.value === "" || pageInput.value === lastAutoPageKey.current) {
        pageInput.value = chosen.pageUrl;
        lastAutoPageKey.current = chosen.pageUrl;
      }
    } else if (pageInput.value === lastAutoPageKey.current) {
      pageInput.value = "";
      lastAutoPageKey.current = "";
    }
  }

  return (
    <form action={registerInterventionPageAction} className="grid gap-4 border-t pt-5 sm:grid-cols-2">
      <h3 className="text-base font-semibold sm:col-span-2">{labels.pageTitle}</h3>
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="batchId" value={batchId} />
      <div className="min-w-0 space-y-2 text-sm sm:col-span-2">
        <label htmlFor={pubFieldId} className="font-medium">{labels.publicationLabel}</label>
        <select
          id={pubFieldId}
          name="publicationId"
          defaultValue=""
          aria-describedby={`${pubFieldId}-hint`}
          className="h-10 w-full min-w-0 max-w-full rounded-lg border bg-background px-3 text-sm"
          onChange={(event) => onPublicationChange(event.currentTarget.value)}
        >
          <option value="">{labels.publicationNone}</option>
          {publications.map((item) => (
            <option key={item.id} value={item.id}>
              {item.optionLabel}
            </option>
          ))}
        </select>
        <p id={`${pubFieldId}-hint`} className="text-muted-foreground [overflow-wrap:anywhere]">
          {selectedPublication
            ? selectedPublication.previewLabel
            : publications.length === 0
              ? labels.publicationEmpty
              : labels.publicationHint}
        </p>
      </div>
      <div className="min-w-0 space-y-2 text-sm">
        <label htmlFor={pageFieldId} className="font-medium">{labels.pageKey}</label>
        <Input
          ref={pageInputRef}
          id={pageFieldId}
          name="pageKey"
          required={!selectedPubId}
          maxLength={300}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${pageFieldId}-hint`}
          className="h-10 scroll-mt-10 bg-background"
        />
        <p id={`${pageFieldId}-hint`} className="text-muted-foreground">{labels.pageKeyHint}</p>
      </div>
      <div className="min-w-0 space-y-2 text-sm">
        <label htmlFor={timeFieldId} className="font-medium">{labels.verifiedAt}</label>
        <Input
          id={timeFieldId}
          name="verifiedAt"
          maxLength={40}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${timeFieldId}-hint`}
          className="h-10 bg-background tabular-nums"
        />
        <p id={`${timeFieldId}-hint`} className="text-muted-foreground">{labels.verifiedAtHint}</p>
      </div>
      <div>
        <Button type="submit" variant="outline" className={actionClass}>{labels.savePage}</Button>
      </div>
    </form>
  );
}
