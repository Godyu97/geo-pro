"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { submitManualEvidenceAction } from "./actions";
import { normalizeText } from "./verify";

const actionClass = "h-auto max-w-full whitespace-normal";
const inputClass = "h-10 w-full min-w-0 max-w-full rounded-md border bg-background px-3 text-sm";
const areaClass = "w-full min-w-0 max-w-full rounded-md border bg-background px-3 py-2 text-sm";

export type ManualEvidenceClaimOption = {
  claim: string;
  factVersionId: string | null;
};

export type ManualEvidenceField =
  | "screenshot"
  | "pageMarker"
  | "observedAt"
  | "bodyExcerpt"
  | "claimChecks";

export type ManualEvidenceFormLabels = {
  submit: string;
  hint: string;
  errorMessage: string | null;
  fieldErrors: Partial<Record<ManualEvidenceField, string>>;
  screenshotFile: string;
  screenshotFileHint: string;
  pageMarker: string;
  observedAtWithZone: string;
  localTimeHint: string;
  claimsTitle: string;
  claimsHint: string;
  claimsEmpty: string;
  claimConfirm: string;
  claimNoteLabel: string;
  claimNotePlaceholder: string;
  claimInExcerpt: string;
  claimMissingInExcerpt: string;
  bodyExcerpt: string;
  reviewerNote: string;
  reviewerNotePlaceholder: string;
};

export function ManualEvidenceForm({
  brandId,
  publicationId,
  approvedClaims,
  evidenceError,
  evidenceField,
  labels,
}: {
  brandId: string;
  publicationId: string;
  approvedClaims: ManualEvidenceClaimOption[];
  evidenceError?: string;
  evidenceField?: ManualEvidenceField;
  labels: ManualEvidenceFormLabels;
}) {
  const [bodyExcerpt, setBodyExcerpt] = useState("");
  const normalizedExcerpt = normalizeText(bodyExcerpt);
  const hasExcerpt = normalizedExcerpt.length > 0;

  return (
    <form id="manual-evidence-form" action={submitManualEvidenceAction} className="grid min-w-0 max-w-full gap-3 sm:grid-cols-2">
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="publicationId" value={publicationId} />
      <div className="sm:col-span-2">
        <Button type="submit" className={actionClass}>{labels.submit}</Button>
      </div>
      {evidenceError && labels.errorMessage ? (
        <p role="alert" className="break-words text-sm text-destructive sm:col-span-2">{labels.errorMessage}</p>
      ) : null}
      <p className="break-words text-sm leading-6 text-muted-foreground sm:col-span-2">{labels.hint}</p>

      <label className="block min-w-0 text-sm sm:col-span-2">
        <span className="mb-1 block text-muted-foreground">{labels.screenshotFile}</span>
        <input
          id="manual-evidence-screenshot"
          name="screenshot"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          required
          aria-invalid={evidenceField === "screenshot" || undefined}
          aria-describedby={evidenceField === "screenshot" ? "manual-evidence-screenshot-hint manual-evidence-screenshot-error" : "manual-evidence-screenshot-hint"}
          className={inputClass}
        />
        <span id="manual-evidence-screenshot-hint" className="mt-1 block break-words text-xs text-muted-foreground">{labels.screenshotFileHint}</span>
        {evidenceField === "screenshot" && labels.fieldErrors.screenshot ? (
          <span id="manual-evidence-screenshot-error" className="mt-1 block break-words text-xs text-destructive">{labels.fieldErrors.screenshot}</span>
        ) : null}
      </label>

      <label className="block min-w-0 text-sm">
        <span className="mb-1 block text-muted-foreground">{labels.pageMarker}</span>
        <input
          id="manual-evidence-page-marker"
          name="pageMarker"
          required
          aria-invalid={evidenceField === "pageMarker" || undefined}
          aria-describedby={evidenceField === "pageMarker" ? "manual-evidence-page-marker-error" : undefined}
          className={inputClass}
        />
        {evidenceField === "pageMarker" && labels.fieldErrors.pageMarker ? (
          <span id="manual-evidence-page-marker-error" className="mt-1 block break-words text-xs text-destructive">{labels.fieldErrors.pageMarker}</span>
        ) : null}
      </label>

      <label className="block min-w-0 text-sm">
        <span className="mb-1 block text-muted-foreground">{labels.observedAtWithZone}</span>
        <input
          id="manual-evidence-observed-at"
          name="observedAt"
          type="datetime-local"
          required
          aria-invalid={evidenceField === "observedAt" || undefined}
          aria-describedby={evidenceField === "observedAt" ? "manual-evidence-observed-at-hint manual-evidence-observed-at-error" : "manual-evidence-observed-at-hint"}
          className={inputClass}
        />
        <span id="manual-evidence-observed-at-hint" className="mt-1 block break-words text-xs text-muted-foreground">{labels.localTimeHint}</span>
        {evidenceField === "observedAt" && labels.fieldErrors.observedAt ? (
          <span id="manual-evidence-observed-at-error" className="mt-1 block break-words text-xs text-destructive">{labels.fieldErrors.observedAt}</span>
        ) : null}
      </label>

      <label className="block min-w-0 text-sm sm:col-span-2">
        <span className="mb-1 block text-muted-foreground">{labels.bodyExcerpt}</span>
        <textarea
          id="manual-evidence-body-excerpt"
          name="bodyExcerpt"
          required
          rows={6}
          value={bodyExcerpt}
          onChange={(event) => setBodyExcerpt(event.target.value)}
          aria-invalid={evidenceField === "bodyExcerpt" || undefined}
          aria-describedby={evidenceField === "bodyExcerpt" ? "manual-evidence-body-excerpt-error" : undefined}
          className={areaClass}
        />
        {evidenceField === "bodyExcerpt" && labels.fieldErrors.bodyExcerpt ? (
          <span id="manual-evidence-body-excerpt-error" className="mt-1 block break-words text-xs text-destructive">{labels.fieldErrors.bodyExcerpt}</span>
        ) : null}
      </label>

      <fieldset
        id="manual-evidence-claims"
        aria-invalid={evidenceField === "claimChecks" || undefined}
        aria-describedby={evidenceField === "claimChecks" ? "manual-evidence-claims-hint manual-evidence-claims-error" : "manual-evidence-claims-hint"}
        className="min-w-0 space-y-3 rounded-xl border bg-background/60 p-4 sm:col-span-2"
      >
        <legend className="px-1 text-sm font-medium">{labels.claimsTitle}</legend>
        <p id="manual-evidence-claims-hint" className="break-words text-xs leading-5 text-muted-foreground">{labels.claimsHint}</p>
        {evidenceField === "claimChecks" && labels.fieldErrors.claimChecks ? (
          <p id="manual-evidence-claims-error" className="break-words text-xs text-destructive">{labels.fieldErrors.claimChecks}</p>
        ) : null}
        {approvedClaims.length === 0 ? (
          <p className="text-xs text-muted-foreground">{labels.claimsEmpty}</p>
        ) : (
          <ul className="space-y-3">
            {approvedClaims.map((item, index) => {
              const foundInExcerpt = hasExcerpt && item.claim.trim().length > 0
                && normalizedExcerpt.includes(normalizeText(item.claim));
              const checkId = `manual-evidence-claim-${index}`;
              const noteId = `manual-evidence-claim-note-${index}`;
              return (
                <li key={`${item.factVersionId ?? "claim"}-${index}`} className="min-w-0 space-y-2 rounded-lg border bg-card p-3">
                  <input type="hidden" name="claimText" value={item.claim} />
                  <div className="flex min-w-0 flex-wrap items-start gap-2">
                    <label htmlFor={checkId} className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-sm leading-5">
                      <input
                        id={checkId}
                        type="checkbox"
                        name={`claimMatched_${index}`}
                        value="1"
                        className="mt-1 h-4 w-4 shrink-0 rounded border accent-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      />
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <span className="sr-only">{labels.claimConfirm}: </span>
                        {item.claim}
                      </span>
                    </label>
                    {hasExcerpt ? (
                      <Badge variant={foundInExcerpt ? "secondary" : "outline"} className="shrink-0">
                        {foundInExcerpt ? labels.claimInExcerpt : labels.claimMissingInExcerpt}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={noteId} className="sr-only">{labels.claimNoteLabel}</label>
                    <input
                      id={noteId}
                      name={`claimNote_${index}`}
                      type="text"
                      maxLength={500}
                      placeholder={labels.claimNotePlaceholder}
                      className={inputClass}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>

      <label className="block min-w-0 text-sm sm:col-span-2">
        <span className="mb-1 block text-muted-foreground">{labels.reviewerNote}</span>
        <input
          id="manual-evidence-reviewer-note"
          name="reviewerNote"
          type="text"
          maxLength={2000}
          placeholder={labels.reviewerNotePlaceholder}
          className={inputClass}
        />
      </label>
    </form>
  );
}
