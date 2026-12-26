"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { CitationOwnershipSuggestion } from "@/features/brands/owned-assets-contracts";
import type { Messages } from "@/lib/i18n/server";
import { createOperationId } from "@/lib/operation-id";
import { ownershipStates, pageStatuses } from "./contracts";

type Ownership = (typeof ownershipStates)[number];
type PageStatus = (typeof pageStatuses)[number];

const fieldClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function CitationOwnershipForm({
  brandId,
  observationId,
  citationId,
  initialOwnership,
  initialPageStatus,
  suggestion,
  messages,
}: {
  brandId: string;
  observationId: string;
  citationId: string;
  initialOwnership: Ownership;
  initialPageStatus: PageStatus;
  suggestion?: CitationOwnershipSuggestion | null;
  messages: Messages["evidence"];
}) {
  const router = useRouter();
  const [ownership, setOwnership] = useState<Ownership>(initialOwnership);
  const [pageStatus, setPageStatus] = useState<PageStatus>(initialPageStatus);
  const [operationId, setOperationId] = useState(() => createOperationId());
  const [suggestionOpId, setSuggestionOpId] = useState(() => createOperationId());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const ownershipId = `citation-ownership-${citationId}`;
  const pageStatusId = `citation-page-status-${citationId}`;

  function submitUpdate(targetOwnership: Ownership, targetPageStatus: PageStatus, opId: string, suggestedAssetId?: string) {
    setError(null);
    setSaved(false);
    start(async () => {
      try {
        const response = await fetch("/api/monitoring/answers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "update-citation",
            brandId,
            observationId,
            citationId,
            operationId: opId,
            suggestedAssetId,
            ownership: targetOwnership,
            pageStatus: targetPageStatus,
          }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
          if (suggestedAssetId && response.status === 409) router.refresh();
          setError(body?.error?.message ?? messages.SERVICE_UNAVAILABLE);
          return;
        }
        setOwnership(targetOwnership);
        setSaved(true);
        setSuggestionOpId(createOperationId());
        setOperationId(createOperationId());
        router.refresh();
      } catch {
        setError(messages.SERVICE_UNAVAILABLE);
      }
    });
  }

  const alreadyConfirmed = Boolean(suggestion && ownership === suggestion.suggestedOwnership && initialOwnership === suggestion.suggestedOwnership);

  return (
    <form
      className="min-w-0 space-y-3 border-t pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        submitUpdate(ownership, pageStatus, operationId);
      }}
    >
      {suggestion && (
        <aside className="min-w-0 space-y-2 rounded-lg border bg-muted/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold">{messages.suggestionTitle}</span>
            <Badge variant="secondary">{messages[`ownership_${suggestion.suggestedOwnership}`]}</Badge>
            <Badge variant="outline">{messages[`suggestionMatch_${suggestion.matchKind}`]}</Badge>
          </div>
          <p className="break-words text-xs leading-5 text-muted-foreground">
            {messages.suggestionBasis.replace(/\{(platform|target)\}/g, (_, key) =>
              key === "platform" ? suggestion.platformName : suggestion.normalizedTarget)}
          </p>
          <p className="break-words text-xs leading-5 text-muted-foreground">{suggestion.proofNote}</p>
          {alreadyConfirmed ? (
            <p className="break-words text-xs font-medium">{messages.suggestionConfirmed}</p>
          ) : (
            <Button
              type="button"
              className="h-auto min-h-10 max-w-full whitespace-normal text-left"
              disabled={pending}
              onClick={() => submitUpdate(suggestion.suggestedOwnership, pageStatus, suggestionOpId, suggestion.assetId)}
            >
              {pending
                ? messages.citationSaving
                : messages.suggestionConfirm.replace("{ownership}", messages[`ownership_${suggestion.suggestedOwnership}`])}
            </Button>
          )}
        </aside>
      )}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={ownershipId}>{messages.citationOwnership}</Label>
          <select
            id={ownershipId}
            className={fieldClass}
            value={ownership}
            disabled={pending}
            onChange={(event) => {
              setOwnership(event.target.value as Ownership);
              setOperationId(createOperationId());
              setSaved(false);
              setError(null);
            }}
          >
            {ownershipStates.map((option) => (
              <option key={option} value={option}>{messages[`ownership_${option}`]}</option>
            ))}
          </select>
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor={pageStatusId}>{messages.citationPageStatus}</Label>
          <select
            id={pageStatusId}
            className={fieldClass}
            value={pageStatus}
            disabled={pending}
            onChange={(event) => {
              setSuggestionOpId(createOperationId());
              setPageStatus(event.target.value as PageStatus);
              setOperationId(createOperationId());
              setSaved(false);
              setError(null);
            }}
          >
            {pageStatuses.map((option) => (
              <option key={option} value={option}>{messages[`pageStatus_${option}`]}</option>
            ))}
          </select>
        </div>
      </div>
      {error && <p role="alert" className="text-sm break-words text-destructive">{error}</p>}
      {saved && <p role="status" className="text-sm break-words">{messages.citationSaved}</p>}
      <Button type="submit" variant="outline" className="h-auto min-h-10 max-w-full whitespace-normal text-left" disabled={pending}>
        {pending ? messages.citationSaving : messages.citationSave}
      </Button>
    </form>
  );
}
