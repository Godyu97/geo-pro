"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { Messages } from "@/lib/i18n/server";
import { createOperationId } from "@/lib/operation-id";
import type { BatchIngestResult, BatchIngestSlotOutcome, BatchIngestSlotReason } from "./contracts";

type Copy = Messages["evidence"];

function formatTemplate(template: string, values: Record<string, string | number>) {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.replaceAll(`{${key}}`, String(value));
  }
  return out;
}

function outcomeVariant(outcome: BatchIngestSlotOutcome): "default" | "secondary" | "destructive" | "outline" {
  if (outcome === "ingested") return "default";
  if (outcome === "reused") return "secondary";
  if (outcome === "failed") return "destructive";
  return "outline";
}

function outcomeLabel(messages: Copy, outcome: BatchIngestSlotOutcome) {
  switch (outcome) {
    case "ingested": return messages.batchOutcome_ingested;
    case "reused": return messages.batchOutcome_reused;
    case "skipped": return messages.batchOutcome_skipped;
    case "failed": return messages.batchOutcome_failed;
  }
}

function reasonLabel(messages: Copy, reason: BatchIngestSlotReason) {
  switch (reason) {
    case "slot_queued": return messages.batchReason_slot_queued;
    case "slot_running": return messages.batchReason_slot_running;
    case "slot_paused": return messages.batchReason_slot_paused;
    case "slot_failed": return messages.batchReason_slot_failed;
    case "slot_cancelled": return messages.batchReason_slot_cancelled;
    case "slot_reconciliation_required": return messages.batchReason_slot_reconciliation_required;
    case "already_ingested": return messages.batchReason_already_ingested;
    case "entity_version_missing": return messages.batchReason_entity_version_missing;
    case "adopted_answer_missing": return messages.batchReason_adopted_answer_missing;
    case "invalid_sampling_conditions": return messages.batchReason_invalid_sampling_conditions;
    case "brand_not_entitled": return messages.batchReason_brand_not_entitled;
    case "ingest_failed": return messages.batchReason_ingest_failed;
  }
}

export function BatchIngestEvidenceButton({
  brandId,
  runId,
  pendingCount,
  reusedCount,
  skippedCount,
  messages,
}: {
  brandId: string;
  runId: string;
  pendingCount: number;
  reusedCount: number;
  skippedCount: number;
  messages: Copy;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BatchIngestResult | null>(null);
  const [pending, start] = useTransition();
  const operationIdRef = useRef<string | null>(null);

  function ensureOperationId() {
    if (!operationIdRef.current) operationIdRef.current = createOperationId();
    return operationIdRef.current;
  }

  function handleOpenChange(nextOpen: boolean) {
    if (pending) return;
    setOpen(nextOpen);
    if (nextOpen) {
      setError(null);
      ensureOperationId();
    }
  }

  function handleConfirm() {
    setError(null);
    const operationId = ensureOperationId();
    start(async () => {
      try {
        const response = await fetch("/api/monitoring/answers", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "ingest-run",
            brandId,
            runId,
            operationId,
          }),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) {
          setError(body?.error?.message ?? messages.SERVICE_UNAVAILABLE);
          return;
        }
        setResult(body as BatchIngestResult);
        operationIdRef.current = null;
        setOpen(false);
        router.refresh();
      } catch {
        setError(messages.SERVICE_UNAVAILABLE);
      }
    });
  }

  const disabled = pending || pendingCount === 0;

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Dialog open={open} onOpenChange={handleOpenChange}>
          <DialogTrigger asChild>
            <Button
              type="button"
              variant={pendingCount > 0 ? "default" : "outline"}
              disabled={disabled}
            >
              {pending ? messages.batchIngesting : messages.batchIngest}
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{messages.batchIngestConfirmTitle}</DialogTitle>
              <DialogDescription>
                {formatTemplate(messages.batchIngestConfirmDescription, {
                  pending: pendingCount,
                  reused: reusedCount,
                  skipped: skippedCount,
                })}
              </DialogDescription>
            </DialogHeader>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
                {messages.batchIngestCancel}
              </Button>
              <Button type="button" disabled={pending} onClick={handleConfirm}>
                {pending ? messages.batchIngesting : messages.batchIngestConfirmAction}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {pendingCount === 0 && !result && (
          <p className="text-sm text-muted-foreground">{messages.batchIngestDoneAll}</p>
        )}
      </div>
      {error && !open && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {result && (
        <div
          id="batch-ingest-result"
          role="status"
          aria-live="polite"
          className="min-w-0 space-y-3 rounded-xl border bg-background p-3.5 text-sm"
        >
          <div className="space-y-1">
            <p className="font-medium">{messages.batchIngestResultHeading}</p>
            <p className="tabular-nums">
              {formatTemplate(messages.batchIngestSummary, {
                ingested: result.summary.ingestedCount,
                reused: result.summary.reusedCount,
                skipped: result.summary.skippedCount,
                failed: result.summary.failedCount,
              })}
            </p>
            <p className="text-xs leading-5 text-muted-foreground">{messages.batchIngestZeroCostNote}</p>
            {result.replayed && (
              <p className="text-xs leading-5 text-muted-foreground">{messages.batchIngestReplayedNote}</p>
            )}
          </div>
          <ul className="space-y-2">
            {result.slots.map((slot) => (
              <li key={slot.slotId} className="min-w-0 space-y-1 rounded-lg border p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={outcomeVariant(slot.outcome)}>{outcomeLabel(messages, slot.outcome)}</Badge>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatTemplate(messages.batchIngestRepeat, { index: slot.repeatIndex })}
                  </span>
                </div>
                <p className="wrap-anywhere">{slot.questionText}</p>
                {slot.reason && (
                  <p className="text-xs leading-5 text-muted-foreground wrap-anywhere">
                    {reasonLabel(messages, slot.reason)}
                  </p>
                )}
                {slot.observationId && (
                  <Link
                    className="inline-block text-xs underline underline-offset-4"
                    href={`/dashboard/monitoring/evidence/${slot.observationId}`}
                    prefetch={false}
                  >
                    {messages.openEvidence}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
