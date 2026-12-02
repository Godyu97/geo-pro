"use client";

import { useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCount, formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import { createOperationId } from "@/lib/operation-id";
import { taskStatuses, type GapType, type TaskStatus } from "./contracts";
import {
  hasActiveOptimizationFilter,
  optimizationDetailHref,
  optimizationListHref,
  type OptimizationListFilter,
  type PriorityFilter,
  type TaskStatusFilter,
} from "./filters";
import { taskDisplayLabels, taskStatusOptions } from "./task-labels";

export type ListedOptimizationTask = {
  id: string;
  brandId: string;
  gapType: GapType;
  questionCluster: string;
  targetPage: string;
  title: string;
  status: TaskStatus;
  priorityBucket: "urgent" | "normal";
  completionNote: string | null;
  dismissReason: string | null;
  questionText: string | null;
};

export type ClusterFilterOption = {
  questionCluster: string;
  questionText: string | null;
  sampleTargetPage: string;
  taskCount: number;
};

type BatchItemResult =
  | {
      taskId: string;
      operationId: string;
      ok: true;
      idempotent: boolean;
      task: { id: string; status: TaskStatus; title: string };
    }
  | {
      taskId: string;
      operationId: string;
      ok: false;
      error: "NOT_FOUND" | "INVALID_INPUT" | "OPERATION_CONFLICT";
    };

type BatchResponse = {
  total: number;
  succeeded: number;
  failed: number;
  results: BatchItemResult[];
};

const selectClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const areaClass = "w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const actionClass = "h-auto min-h-9 max-w-full whitespace-normal text-left";
const checkClass = "mt-1 size-4 shrink-0 accent-primary focus-visible:ring-3 focus-visible:ring-ring/50";

function isCompletionNoteStatus(status: TaskStatus) {
  return status === "implemented" || status === "retest_pending" || status === "closed";
}

function clusterOptionLabel(cluster: ClusterFilterOption) {
  if (cluster.questionText && cluster.questionText.trim()) return cluster.questionText.trim();
  if (cluster.sampleTargetPage && cluster.sampleTargetPage !== "n/a") return cluster.sampleTargetPage;
  return cluster.questionCluster;
}

export function OptimizationTaskWorkspace({
  locale,
  brandId,
  filter,
  tasks,
  totalCount,
  clusters,
  canWrite,
  openTasksTitle,
  messages,
  evidenceMessages,
}: {
  locale: Locale;
  brandId: string;
  filter: OptimizationListFilter;
  tasks: ListedOptimizationTask[];
  totalCount: number;
  clusters: ClusterFilterOption[];
  canWrite: boolean;
  openTasksTitle: string;
  messages: Messages["optimization"];
  evidenceMessages: Messages["evidenceOverview"];
}) {
  const router = useRouter();
  const baseId = useId();
  const [qInput, setQInput] = useState(filter.q);
  const [isComposing, setIsComposing] = useState(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetStatus, setTargetStatus] = useState<TaskStatus>("doing");
  const [completionNote, setCompletionNote] = useState("");
  const [dismissReason, setDismissReason] = useState("");
  const [batchResult, setBatchResult] = useState<BatchResponse | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const opIdsRef = useRef<Map<string, string>>(new Map());

  const statusOptions = taskStatusOptions(evidenceMessages);
  const statusLabelMap = new Map(statusOptions.map((item) => [item.value, item.label]));
  const visibleTaskIds = new Set(tasks.map((task) => task.id));
  const activeSelectedIds = selectedIds.filter((id) => visibleTaskIds.has(id));
  const selectedSet = new Set(activeSelectedIds);
  const selectedTasks = tasks.filter((task) => selectedSet.has(task.id));
  const hasFilter = hasActiveOptimizationFilter(filter);

  const resetOperationIds = () => {
    opIdsRef.current.clear();
  };

  const navigateWithFilter = (next: OptimizationListFilter) => {
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
    router.replace(optimizationListHref(brandId, next), { scroll: false });
  };

  const handleKeywordChange = (value: string) => {
    setQInput(value);
    if (isComposing) return;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      navigateWithFilter({ ...filter, q: value.trim().slice(0, 200) });
    }, 300);
  };

  const toggleTask = (taskId: string) => {
    resetOperationIds();
    setSelectedIds((current) => {
      const filtered = current.filter((id) => visibleTaskIds.has(id));
      return filtered.includes(taskId)
        ? filtered.filter((id) => id !== taskId)
        : [...filtered, taskId];
    });
  };

  const toggleAllVisible = () => {
    resetOperationIds();
    if (activeSelectedIds.length === tasks.length) {
      setSelectedIds([]);
      return;
    }
    setSelectedIds(tasks.map((task) => task.id));
  };

  const handleBatchSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWrite || activeSelectedIds.length === 0 || pending) return;
    setBatchError(null);
    const items = activeSelectedIds.map((taskId) => {
      let opId = opIdsRef.current.get(taskId);
      if (!opId) {
        opId = createOperationId();
        opIdsRef.current.set(taskId, opId);
      }
      return { taskId, operationId: opId };
    });

    startTransition(async () => {
      try {
        const response = await fetch("/api/optimization/tasks", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "batch-update-tasks",
            brandId,
            items,
            status: targetStatus,
            ...(completionNote.trim() ? { completionNote: completionNote.trim() } : {}),
            ...(dismissReason.trim() ? { dismissReason: dismissReason.trim() } : {}),
          }),
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          setBatchError(payload?.error?.message ?? messages.SERVICE_UNAVAILABLE);
          return;
        }
        const parsed = payload as BatchResponse;
        setBatchResult(parsed);
        if (parsed.succeeded > 0) {
          const failedIds = new Set(
            parsed.results.filter((item) => !item.ok).map((item) => item.taskId),
          );
          setSelectedIds((current) => current.filter((id) => failedIds.has(id)));
          router.refresh();
        }
      } catch {
        setBatchError(messages.SERVICE_UNAVAILABLE);
      }
    });
  };

  const resultCountText = formatCount(locale, totalCount, {
    one: messages.filterResultCountOne,
    other: messages.filterResultCountOther,
  });
  const truncatedNotice = totalCount > tasks.length
    ? messages.filterResultTruncated
        .replace("{shown}", formatNumber(locale, tasks.length))
        .replace("{total}", formatNumber(locale, totalCount))
    : null;

  const taskTitleById = new Map(tasks.map((task) => [task.id, task.title]));
  const clusterByValue = new Map(clusters.map((item) => [item.questionCluster, item]));
  const hasSelectedClusterOption = !filter.cluster || clusterByValue.has(filter.cluster);

  const missingCompletionTasks = isCompletionNoteStatus(targetStatus) && !completionNote.trim()
    ? selectedTasks.filter((task) => !task.completionNote)
    : [];
  const missingDismissReason = targetStatus === "dismissed" && !dismissReason.trim();

  return (
    <div className="min-w-0 space-y-6">
      <form
        method="GET"
        action="/dashboard/optimization"
        onSubmit={(event) => {
          event.preventDefault();
          navigateWithFilter({ ...filter, q: qInput.trim().slice(0, 200) });
        }}
        className="min-w-0 space-y-3 rounded-2xl border bg-card p-4"
        aria-label={messages.filterRegionLabel}
      >
        <input type="hidden" name="brandId" value={brandId} />
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0 space-y-1 text-sm">
            <label htmlFor={`${baseId}-q`} className="block text-muted-foreground">{messages.filterKeyword}</label>
            <Input
              id={`${baseId}-q`}
              type="search"
              name="q"
              value={qInput}
              maxLength={200}
              placeholder={messages.filterKeywordPlaceholder}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={(event) => {
                setIsComposing(false);
                const val = event.currentTarget.value;
                setQInput(val);
                if (debounceTimer.current) clearTimeout(debounceTimer.current);
                debounceTimer.current = setTimeout(() => {
                  navigateWithFilter({ ...filter, q: val.trim().slice(0, 200) });
                }, 300);
              }}
              onChange={(event) => handleKeywordChange(event.target.value)}
              className="h-10 w-full min-w-0 bg-background"
            />
          </div>
          <div className="min-w-0 space-y-1 text-sm">
            <label htmlFor={`${baseId}-status`} className="block text-muted-foreground">{messages.filterStatus}</label>
            <select
              id={`${baseId}-status`}
              name="status"
              value={filter.status}
              onChange={(event) =>
                navigateWithFilter({ ...filter, status: event.target.value as TaskStatusFilter })
              }
              className={selectClass}
            >
              <option value="open">{messages.filterStatusOpen}</option>
              <option value="all">{messages.filterStatusAll}</option>
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div className="min-w-0 space-y-1 text-sm">
            <label htmlFor={`${baseId}-priority`} className="block text-muted-foreground">{messages.filterPriority}</label>
            <select
              id={`${baseId}-priority`}
              name="priority"
              value={filter.priority}
              onChange={(event) =>
                navigateWithFilter({ ...filter, priority: event.target.value as PriorityFilter | "" })
              }
              className={selectClass}
            >
              <option value="">{messages.filterPriorityAll}</option>
              <option value="urgent">{evidenceMessages.priorityUrgent}</option>
              <option value="normal">{evidenceMessages.priorityNormal}</option>
            </select>
          </div>
          <div className="min-w-0 space-y-1 text-sm">
            <label htmlFor={`${baseId}-cluster`} className="block text-muted-foreground">{messages.filterCluster}</label>
            <select
              id={`${baseId}-cluster`}
              name="cluster"
              value={filter.cluster}
              onChange={(event) =>
                navigateWithFilter({ ...filter, cluster: event.target.value })
              }
              className={selectClass}
            >
              <option value="">{messages.filterClusterAll}</option>
              {clusters.map((item) => (
                <option key={item.questionCluster} value={item.questionCluster}>
                  {clusterOptionLabel(item)}
                </option>
              ))}
              {!hasSelectedClusterOption ? (
                <option value={filter.cluster}>{filter.cluster}</option>
              ) : null}
            </select>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button type="submit" variant="outline" className={actionClass}>
            {messages.filterApply}
          </Button>
          {hasFilter ? (
            <Button
              asChild
              variant="ghost"
              className={actionClass}
            >
              <Link
                href={optimizationListHref(brandId, {})}
                prefetch={false}
                onClick={() => setQInput("")}
              >
                {messages.filterReset}
              </Link>
            </Button>
          ) : null}
        </div>
      </form>

      <section aria-labelledby="optimization-open-tasks" className="min-w-0 space-y-3">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
          <h2 id="optimization-open-tasks" className="text-lg font-semibold">{openTasksTitle}</h2>
          <p role="status" aria-live="polite" className="min-w-0 text-sm text-muted-foreground">
            {resultCountText}
            {truncatedNotice ? ` (${truncatedNotice})` : null}
          </p>
        </div>

        {tasks.length > 0 ? (
          <ul className="space-y-3">
            {tasks.map((task) => {
              const labels = taskDisplayLabels(evidenceMessages, task);
              return (
                <li key={task.id} className="min-w-0 rounded-2xl border bg-card px-4 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 max-w-full flex-1 basis-64 wrap-anywhere">
                      <Link
                        href={optimizationDetailHref(task.id, filter)}
                        prefetch={false}
                        className="inline-block max-w-full rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        {task.title}
                      </Link>
                      {task.questionText ? (
                        <p className="mt-1.5 text-xs text-muted-foreground">{task.questionText}</p>
                      ) : null}
                      <p className="mt-1.5 text-xs text-muted-foreground">{task.targetPage}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{messages[task.gapType]}</p>
                    </div>
                    <div className="flex max-w-full flex-wrap items-center gap-2">
                      <Badge variant="outline">{labels.priority}</Badge>
                      <Badge variant="secondary">{labels.status}</Badge>
                      {canWrite ? (
                        <input
                          type="checkbox"
                          checked={selectedSet.has(task.id)}
                          onChange={() => toggleTask(task.id)}
                          aria-label={messages.selectTaskForBatch.replace("{title}", task.title)}
                          className={checkClass}
                        />
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="space-y-2 rounded-2xl border border-dashed bg-card px-4 py-5 text-sm leading-6 text-muted-foreground">
            <p>{hasFilter ? messages.filterEmpty : messages.empty}</p>
            {hasFilter ? (
              <Button asChild variant="outline" size="sm" className={actionClass}>
                <Link
                  href={optimizationListHref(brandId, {})}
                  prefetch={false}
                  onClick={() => setQInput("")}
                >
                  {messages.filterReset}
                </Link>
              </Button>
            ) : null}
          </div>
        )}
      </section>

      {canWrite && tasks.length > 0 ? (
        <form
          onSubmit={handleBatchSubmit}
          aria-label={messages.batchPanelTitle}
          className="min-w-0 space-y-3 rounded-2xl border bg-card p-4"
        >
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">{messages.batchPanelTitle}</h3>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={actionClass}
                onClick={toggleAllVisible}
              >
                {activeSelectedIds.length === tasks.length
                  ? messages.batchClearSelection
                  : messages.batchSelectAll}
              </Button>
              <span className="text-xs text-muted-foreground tabular-nums">
                {messages.batchSelectedCount.replace("{count}", formatNumber(locale, activeSelectedIds.length))}
              </span>
            </div>
          </div>

          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1 text-sm">
              <label htmlFor={`${baseId}-batch-status`} className="block text-muted-foreground">{messages.batchTargetStatus}</label>
              <select
                id={`${baseId}-batch-status`}
                value={targetStatus}
                disabled={pending}
                onChange={(event) => {
                  resetOperationIds();
                  setTargetStatus(event.target.value as TaskStatus);
                }}
                className={selectClass}
              >
                {taskStatuses.map((status) => (
                  <option key={status} value={status}>
                    {statusLabelMap.get(status) ?? status}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <Button
                type="submit"
                disabled={pending || activeSelectedIds.length === 0}
                className={actionClass}
              >
                {pending ? messages.batchSubmitting : messages.batchSubmit}
              </Button>
            </div>
          </div>

          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1 text-sm">
              <label htmlFor={`${baseId}-batch-completion`} className="block text-muted-foreground">{messages.completionNote}</label>
              <textarea
                id={`${baseId}-batch-completion`}
                rows={2}
                maxLength={2000}
                disabled={pending}
                value={completionNote}
                onChange={(event) => {
                  resetOperationIds();
                  setCompletionNote(event.target.value);
                }}
                className={areaClass}
              />
            </div>
            <div className="min-w-0 space-y-1 text-sm">
              <label htmlFor={`${baseId}-batch-dismiss`} className="block text-muted-foreground">{messages.dismissReason}</label>
              <textarea
                id={`${baseId}-batch-dismiss`}
                rows={2}
                maxLength={1000}
                disabled={pending}
                value={dismissReason}
                onChange={(event) => {
                  resetOperationIds();
                  setDismissReason(event.target.value);
                }}
                className={areaClass}
              />
            </div>
          </div>

          {selectedTasks.length > 0 ? (
            <div
              role="region"
              aria-label={messages.batchScopeTitle}
              className="min-w-0 space-y-2 rounded-xl border bg-muted/40 p-3 text-sm"
            >
              <p className="font-medium">
                {messages.batchScopeSummary
                  .replace("{count}", formatNumber(locale, selectedTasks.length))
                  .replace("{status}", statusLabelMap.get(targetStatus) ?? targetStatus)}
              </p>
              {missingDismissReason ? (
                <p className="text-xs text-muted-foreground">{messages.batchWarnDismissReason}</p>
              ) : null}
              {missingCompletionTasks.length > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {messages.batchWarnCompletionNote.replace(
                    "{count}",
                    formatNumber(locale, missingCompletionTasks.length),
                  )}
                </p>
              ) : null}
              <ul className="space-y-1 text-xs text-muted-foreground">
                {selectedTasks.map((task) => (
                  <li key={task.id} className="wrap-anywhere">
                    {task.title} ({statusLabelMap.get(task.status) ?? task.status} → {statusLabelMap.get(targetStatus) ?? targetStatus})
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{messages.batchNoSelectionHint}</p>
          )}

          {batchError ? <p role="alert" className="text-sm text-destructive">{batchError}</p> : null}

          {batchResult ? (
            <div
              role="status"
              aria-live="polite"
              className="min-w-0 space-y-2 rounded-xl border bg-background p-3 text-sm"
            >
              <p className="font-medium">
                {messages.batchResultSummary
                  .replace("{total}", formatNumber(locale, batchResult.total))
                  .replace("{succeeded}", formatNumber(locale, batchResult.succeeded))
                  .replace("{failed}", formatNumber(locale, batchResult.failed))}
              </p>
              {batchResult.succeeded > 0 && batchResult.failed > 0 ? (
                <p className="text-xs text-muted-foreground">{messages.batchPartialHint}</p>
              ) : null}
              <ul className="space-y-1.5 text-xs">
                {batchResult.results.map((item) => {
                  const title = (item.ok ? item.task.title : null) ?? taskTitleById.get(item.taskId) ?? item.taskId;
                  return (
                    <li key={item.operationId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2">
                      <span className="min-w-0 flex-1 wrap-anywhere font-medium">{title}</span>
                      {item.ok ? (
                        <Badge variant="secondary">
                          {item.idempotent ? messages.batchItemIdempotent : messages.batchItemSucceeded}
                        </Badge>
                      ) : (
                        <Badge variant="outline">
                          {messages.batchItemFailed}: {item.error === "INVALID_INPUT" ? messages.taskUpdateInvalid : messages[item.error]}
                        </Badge>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
