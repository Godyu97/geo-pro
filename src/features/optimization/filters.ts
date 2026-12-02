import type { TaskStatus } from "./contracts.ts";

export const taskStatusFilters = [
  "open",
  "all",
  "todo",
  "doing",
  "blocked",
  "implemented",
  "retest_pending",
  "closed",
  "dismissed",
] as const;
export type TaskStatusFilter = (typeof taskStatusFilters)[number];

export const priorityFilters = ["urgent", "normal"] as const;
export type PriorityFilter = (typeof priorityFilters)[number];

export type OptimizationListFilter = {
  q: string;
  status: TaskStatusFilter;
  priority: PriorityFilter | "";
  cluster: string;
};

const statusSet = new Set<string>(taskStatusFilters);
const prioritySet = new Set<string>(priorityFilters);

function firstString(value: string | string[] | undefined): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return "";
}

/** Parse and normalize URL searchParams for the optimization task list. */
export function parseOptimizationFilter(
  params: Record<string, string | string[] | undefined>,
): OptimizationListFilter {
  const q = firstString(params.q).trim().slice(0, 200);
  const rawStatus = firstString(params.status).trim();
  const status: TaskStatusFilter = statusSet.has(rawStatus)
    ? (rawStatus as TaskStatusFilter)
    : "open";
  const rawPriority = firstString(params.priority).trim();
  const priority: PriorityFilter | "" = prioritySet.has(rawPriority)
    ? (rawPriority as PriorityFilter)
    : "";
  const cluster = firstString(params.cluster).trim().slice(0, 128);
  return { q, status, priority, cluster };
}

export function hasActiveOptimizationFilter(filter: Partial<OptimizationListFilter>): boolean {
  return Boolean(
    (filter.q && filter.q.trim())
    || (filter.status && filter.status !== "open")
    || filter.priority
    || (filter.cluster && filter.cluster.trim()),
  );
}

export function optimizationFilterSearchParams(
  filter: Partial<OptimizationListFilter>,
): URLSearchParams {
  const search = new URLSearchParams();
  const q = filter.q?.trim() ?? "";
  const status = filter.status ?? "open";
  const priority = filter.priority ?? "";
  const cluster = filter.cluster?.trim() ?? "";
  if (q) search.set("q", q);
  if (status && status !== "open") search.set("status", status);
  if (priority) search.set("priority", priority);
  if (cluster) search.set("cluster", cluster);
  return search;
}

/** Build the optimization task list URL preserving brandId and active filters. */
export function optimizationListHref(
  brandId: string,
  filter: Partial<OptimizationListFilter> = {},
): string {
  const search = new URLSearchParams({ brandId });
  for (const [key, value] of optimizationFilterSearchParams(filter).entries()) {
    search.set(key, value);
  }
  return `/dashboard/optimization?${search.toString()}`;
}

/** Build a task detail URL, appending active list filter parameters only when set. */
export function optimizationDetailHref(
  taskId: string,
  filter: Partial<OptimizationListFilter> = {},
): string {
  const base = `/dashboard/optimization/${encodeURIComponent(taskId)}`;
  const search = optimizationFilterSearchParams(filter);
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

/** Validate a returnTo target so it stays strictly on /dashboard/optimization. */
export function safeOptimizationReturnTo(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/dashboard/optimization") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  const parsed = URL.parse(trimmed, "https://local.invalid");
  if (!parsed || parsed.origin !== "https://local.invalid") return null;
  if (parsed.pathname !== "/dashboard/optimization") return null;
  return `${parsed.pathname}${parsed.search}`;
}

export function isOpenTaskStatus(status: TaskStatus): boolean {
  return status !== "closed" && status !== "dismissed";
}
