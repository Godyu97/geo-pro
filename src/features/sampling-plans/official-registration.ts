import "server-only";

import type { QueryConnection } from "../../lib/db/connection.ts";
import { MonitoringDao } from "../monitoring/dao.ts";
import { SamplingProtocolDao } from "../monitoring/protocol-dao.ts";
import { SamplingPlanDao, type SamplingPlanRecord, type SamplingSlotRecord } from "./dao.ts";
import { SamplingDueDao } from "./due-dao.ts";
import { isTimeZone, localWindowId } from "./due-window.ts";

type PlanWindowError = "PLAN_NOT_ACTIVE" | "PLAN_WINDOW_NOT_DUE" | "PLAN_SCOPE_MISSING" | "PLAN_BUDGET_INSUFFICIENT";
type RegisteredRun = { id: string; runId: string };
type PlanWindow =
  | { error: PlanWindowError }
  | { runId: string; slotId: string }
  | { slot: SamplingSlotRecord; timezone: string; promptSetId: string; replace: RegisteredRun | null };

export async function readOfficialPlanWindow(
  db: QueryConnection,
  plan: SamplingPlanRecord,
  windowId: string,
  now: string,
): Promise<PlanWindow> {
  if (plan.phase !== "active") return { error: "PLAN_NOT_ACTIVE" };
  const due = new SamplingDueDao(db);
  const [slots, runs, reading, protocol] = await Promise.all([
    new SamplingPlanDao(db).slotsForPlans(plan.ownerId, [plan.id]),
    due.runsForWindow(plan.ownerId, plan.id, windowId),
    due.readingForWindow(plan.ownerId, plan.id, windowId),
    new SamplingProtocolDao(db).latestFrozenForBrand(plan.ownerId, plan.brandId),
  ]);
  const savedZone = reading?.timezone ?? runs[0]?.timezone ?? protocol?.timezone;
  const timezone = savedZone && isTimeZone(savedZone) ? savedZone : "Asia/Shanghai";
  const slot = slots.find((record) => record.manual === 0 && record.status === "scheduled" && record.at <= now
    && localWindowId(record.at, timezone) === windowId);
  const linked = runs.find((record) => record.kind === "official" && record.brandId === plan.brandId
    && (slot ? record.slotId === slot.id : record.monitoringRunId !== null));
  let replace: RegisteredRun | null = null;
  if (linked?.monitoringRunId) {
    const monitoring = new MonitoringDao(db);
    const run = await monitoring.runForOwner(plan.ownerId, linked.monitoringRunId);
    if (!run || run.brandId !== plan.brandId) return { error: "PLAN_SCOPE_MISSING" };
    if (linked.status === "registered" && run.status === "cancelled" && (await monitoring.attempts([run.id])).length === 0) {
      replace = { id: linked.id, runId: run.id };
    } else {
      return { runId: run.id, slotId: linked.slotId };
    }
  }
  if (!slot || (linked && !replace)) return { error: "PLAN_WINDOW_NOT_DUE" };
  if (!plan.promptSetId) return { error: "PLAN_SCOPE_MISSING" };
  if (slot.costMinor > plan.budgetMinor - plan.spentMinor - plan.pendingMinor) {
    return { error: "PLAN_BUDGET_INSUFFICIENT" };
  }
  return { slot, timezone, promptSetId: plan.promptSetId, replace };
}
