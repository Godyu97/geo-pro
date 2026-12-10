import { z } from "zod";
import { brandIdSchema } from "../brands/contracts.ts";
import { monitoringTrackSchema, runStatuses } from "./contracts.ts";

export const runLedgerPath = "/dashboard/monitoring/runs";
export const runLedgerPageSize = 20;

export const runStatusLabel = {
  queued: "statusQueued", running: "statusRunning", paused: "statusPaused", succeeded: "statusSucceeded",
  partial: "statusPartial", failed: "statusFailed", cancelled: "statusCancelled",
} as const;

const ledgerFilters = z.object({
  status: z.union([z.enum(runStatuses), z.literal("")]).optional(),
  track: z.union([monitoringTrackSchema, z.literal("")]).optional(),
  channelId: z.union([brandIdSchema, z.literal("")]).optional(),
  attention: z.literal("1").optional(),
  page: z.string().regex(/^[1-9][0-9]*$/).transform(Number)
    .pipe(z.int().max(Math.floor(Number.MAX_SAFE_INTEGER / runLedgerPageSize))).optional(),
});

export type RunLedgerFilters = {
  status?: (typeof runStatuses)[number];
  track?: z.infer<typeof monitoringTrackSchema>;
  channelId?: string;
  attention?: "1";
  page?: number;
};

export function readRunLedgerFilters(query: Record<string, string | string[] | undefined>): RunLedgerFilters | null {
  const parsed = ledgerFilters.safeParse(query);
  if (!parsed.success) return null;
  const { status, track, channelId, attention, page } = parsed.data;
  return { status: status || undefined, track: track || undefined, channelId: channelId || undefined, attention, page };
}

export function runLedgerHref(brandId: string, filters: RunLedgerFilters = {}, runId?: string) {
  const params = new URLSearchParams({ brandId });
  if (filters.status) params.set("status", filters.status);
  if (filters.track) params.set("track", filters.track);
  if (filters.channelId) params.set("channelId", filters.channelId);
  if (filters.attention) params.set("attention", filters.attention);
  if (filters.page && filters.page > 1) params.set("page", String(filters.page));
  return `${runLedgerPath}${runId ? `/${encodeURIComponent(runId)}` : ""}?${params}`;
}
