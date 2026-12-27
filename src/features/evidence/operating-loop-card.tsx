import Link from "next/link";
import { AlertTriangle, CheckCircle2, CircleDashed, Clock } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import type {
  LoopBlockerKey,
  LoopStageDetailCode,
  LoopStageKey,
  LoopStageStatus,
  OperatingLoopProgress,
  VerificationGrade,
} from "./operating-loop.ts";

type LoopMessages = Messages["operatingLoop"];

function stageTitle(messages: LoopMessages, key: LoopStageKey): string {
  switch (key) {
    case "sampling_ready": return messages.stageSamplingReady;
    case "qualified_evidence": return messages.stageQualifiedEvidence;
    case "evidence_linked_content": return messages.stageEvidenceLinkedContent;
    case "verified_publication": return messages.stageVerifiedPublication;
    case "comparable_retest_snapshot": return messages.stageComparableRetest;
  }
}

function stageStatusLabel(messages: LoopMessages, status: LoopStageStatus): string {
  switch (status) {
    case "completed": return messages.statusCompleted;
    case "in_progress": return messages.statusInProgress;
    case "missing": return messages.statusMissing;
  }
}

function gradeLabel(messages: LoopMessages, grade: VerificationGrade): string {
  return grade === "public" ? messages.gradePublic : messages.gradeManual;
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? `{${key}}`));
}

function stageDetailText(
  messages: LoopMessages,
  locale: Locale,
  stage: OperatingLoopProgress["stages"][number],
): string {
  const count = formatNumber(locale, stage.count);
  const extra = formatNumber(locale, stage.extraCount ?? 0);
  const map: Record<LoopStageDetailCode, string> = {
    ready: fill(messages.detailSamplingReady, { count, questions: extra }),
    prompt_set_incomplete: fill(messages.detailPromptSetIncomplete, { questions: extra }),
    waiting_for_sampling: fill(messages.detailWaitingForSampling, { questions: extra }),
    missing: messages.detailMissing,
    qualified: fill(messages.detailQualified, { count }),
    valid_not_qualified: fill(messages.detailValidNotQualified, { count: extra }),
    approved_linked: fill(messages.detailApprovedLinked, { count }),
    approved_unlinked_only: fill(messages.detailApprovedUnlinkedOnly, { count: extra }),
    task_only_in_progress: messages.detailTaskOnlyInProgress,
    verified_public: fill(messages.detailVerifiedPublic, { count }),
    verified_manual: fill(messages.detailVerifiedManual, { count }),
    missing_verified_publication: messages.detailMissingVerifiedPublication,
    pending_verification: messages.detailPendingVerification,
    completed: fill(messages.detailRetestCompleted, { count }),
    diagnostic_only: fill(messages.detailDiagnosticOnly, { count: extra }),
    incomparable_only: messages.detailIncomparableOnly,
  };
  return map[stage.detailCode];
}

function stageActionLabel(messages: LoopMessages, stage: OperatingLoopProgress["stages"][number], readOnly: boolean): string {
  if (stage.key === "sampling_ready") {
    if (stage.detailCode === "prompt_set_incomplete") return messages.actionConfigurePrompts;
    return readOnly || stage.href.includes("/runs?") ? messages.actionViewRuns : (stage.recordRef ? messages.actionOpenRun : messages.actionStartSampling);
  }
  if (stage.key === "qualified_evidence") {
    return readOnly || !stage.recordRef ? messages.actionViewAnswers : messages.actionViewEvidence;
  }
  if (stage.key === "evidence_linked_content") {
    return readOnly ? messages.actionViewContentOrTasks : messages.actionOpenContentOrTask;
  }
  if (stage.key === "verified_publication") {
    return readOnly || !stage.recordRef ? messages.actionViewPublications : messages.actionOpenPublication;
  }
  return !readOnly && stage.verificationGrade ? messages.actionViewSnapshot : messages.actionViewReports;
}

function blockerLabel(messages: LoopMessages, locale: Locale, key: LoopBlockerKey, count: number): string {
  const formatted = formatNumber(locale, count);
  switch (key) {
    case "reconciliation_required_cost": return fill(messages.blockerReconciliationCost, { count: formatted });
    case "unverified_publications": return fill(messages.blockerUnverifiedPublications, { count: formatted });
    case "approved_without_verified_publication": return fill(messages.blockerApprovedWithoutVerifiedPub, { count: formatted });
    case "due_d7_todos": return fill(messages.blockerDueD7Todos, { count: formatted });
    case "expired_facts": return fill(messages.blockerExpiredFacts, { count: formatted });
    case "open_maintenance_tasks": return fill(messages.blockerOpenMaintenance, { count: formatted });
    case "open_quality_alerts": return fill(messages.blockerOpenQualityAlerts, { count: formatted });
    case "missing_prompt_set": return fill(messages.blockerMissingPromptSet, { count: formatted });
  }
}

function StageIcon({ status }: { status: LoopStageStatus }) {
  if (status === "completed") return <CheckCircle2 className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />;
  if (status === "in_progress") return <Clock className="size-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />;
  return <CircleDashed className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

const linkClass =
  "inline-flex min-h-8 max-w-full items-center break-words rounded-sm text-xs font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

export function OperatingLoopCard({
  progress,
  locale,
  messages,
}: {
  progress: OperatingLoopProgress;
  locale: Locale;
  messages: LoopMessages;
}) {
  const publication = progress.stages.find(stage => stage.key === "verified_publication");
  return (
    <section
      aria-labelledby="operating-loop-title"
      data-testid="operating-loop-card"
      data-loop-completed={progress.completed ? "true" : "false"}
      className="min-w-0 space-y-5 rounded-2xl border bg-card p-5 sm:p-6"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <h2 id="operating-loop-title" className="break-words text-lg font-semibold">
            {messages.title}
          </h2>
          <p className="break-words text-xs leading-5 text-muted-foreground">
            {fill(messages.windowMeta, {
              start: progress.window.startDay,
              end: progress.window.endDay,
              timezone: progress.window.timezone,
            })}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge
            variant={progress.completed ? "secondary" : "outline"}
            className="max-w-full whitespace-normal"
          >
            {progress.completed ? messages.loopCompleted : messages.loopIncomplete}
          </Badge>
          {progress.missingVerifiedPublication && (
            <Badge variant="outline" className="max-w-full whitespace-normal border-amber-500/50 text-amber-800 dark:text-amber-300">
              {messages.missingVerifiedPublicationBadge}
            </Badge>
          )}
          {progress.verificationGrade && (
            <Badge variant="outline" className="max-w-full whitespace-normal">
              {gradeLabel(messages, progress.verificationGrade)}
            </Badge>
          )}
          {progress.readOnly && (
            <Badge variant="outline" className="max-w-full whitespace-normal font-normal text-muted-foreground">
              {messages.readOnlyBadge}
            </Badge>
          )}
        </div>
      </div>

      <div className="min-w-0 space-y-1">
        <p className="text-sm font-medium">
          {fill(messages.stageSummary, {
            completed: formatNumber(locale, progress.completedStages),
            total: formatNumber(locale, progress.totalStages),
          })}
        </p>
        <p className="max-w-3xl break-words text-xs leading-5 text-muted-foreground">
          {messages.methodologyNote}
        </p>
      </div>

      {progress.trace && (
        <p className="rounded-xl bg-primary/5 px-4 py-3 text-sm font-medium break-words text-foreground">
          {fill(messages[progress.trace], {
            publication: progress.readOnly
              ? messages.thisPublication
              : fill(messages.publicationRef, { ref: publication?.recordRef ?? "" }),
          })}
        </p>
      )}

      <ol className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {progress.stages.map((stage) => (
          <li
            key={stage.key}
            data-loop-stage={stage.key}
            data-loop-status={stage.status}
            className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border bg-background/60 p-4"
          >
            <div className="min-w-0 space-y-2">
              <div className="flex min-w-0 items-start gap-2">
                <StageIcon status={stage.status} />
                <span className="min-w-0 break-words text-sm font-medium leading-5">
                  {stage.order}. {stageTitle(messages, stage.key)}
                </span>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <Badge
                  variant={stage.status === "completed" ? "secondary" : "outline"}
                  className="max-w-full whitespace-normal text-[11px] font-normal"
                >
                  {stageStatusLabel(messages, stage.status)}
                </Badge>
                {stage.verificationGrade && (
                  <Badge variant="outline" className="max-w-full whitespace-normal text-[11px] font-normal">
                    {gradeLabel(messages, stage.verificationGrade)}
                  </Badge>
                )}
              </div>
              <p className="break-words text-xs leading-5 text-muted-foreground">
                {stageDetailText(messages, locale, stage)}
              </p>
              {stage.latestAt && (
                <p className="break-words text-[11px] text-muted-foreground">
                  <time dateTime={stage.latestAt}>{formatDateTime(locale, new Date(stage.latestAt))}</time>
                </p>
              )}
              {stage.recordRef && (
                <p className="break-all text-[11px] text-muted-foreground">
                  {fill(messages.recordRefLabel, { ref: stage.recordRef })}
                </p>
              )}
            </div>
            <Link href={stage.href} prefetch={false} className={linkClass}>
              {stageActionLabel(messages, stage, progress.readOnly)}
            </Link>
          </li>
        ))}
      </ol>

      <div className="min-w-0 space-y-3 border-t pt-4">
        <div className="flex min-w-0 items-center gap-2">
          <AlertTriangle className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h3 className="text-sm font-semibold">{messages.blockersTitle}</h3>
        </div>
        {progress.blockers.length === 0 ? (
          <p className="text-xs leading-5 text-muted-foreground">{messages.blockersEmpty}</p>
        ) : (
          <ul className="grid min-w-0 gap-2 sm:grid-cols-2" data-testid="operating-loop-blockers">
            {progress.blockers.map((blocker) => (
              <li key={blocker.key} className="min-w-0">
                <Link
                  href={blocker.href}
                  prefetch={false}
                  data-loop-blocker={blocker.key}
                  className="flex min-h-10 min-w-0 items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2 text-xs leading-5 break-words outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <span className="min-w-0 break-words font-medium">
                    {blockerLabel(messages, locale, blocker.key, blocker.count)}
                  </span>
                  <span className="shrink-0 text-muted-foreground underline underline-offset-4">
                    {messages.blockerHandleAction}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
