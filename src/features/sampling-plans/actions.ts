"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { brandIdSchema } from "../brands/contracts.ts";
import {
  arriveAtSamplingWindow,
  pauseExpiredSamplingChannel,
  reviseSamplingPlanBudget,
  saveSamplingPlan,
  saveSamplingTrendThreshold,
  transitionSamplingPlan,
} from "./commands.ts";
import { driveDueSamplingWindow } from "./due-commands.ts";
import {
  arriveSamplingPlanSchema,
  channelIdSchema,
  createSamplingPlanFormSchema,
  driveDueWindowSchema,
  expireSamplingChannelSchema,
  planPhaseSchema,
  reviseSamplingBudgetSchema,
  setSamplingTrendThresholdSchema,
  transitionSamplingPlanSchema,
  type SamplingPlanError,
} from "./contracts.ts";

const plansPath = "/dashboard/monitoring/plans";
const pageErrors = new Set(["NOT_FOUND", "FORBIDDEN", "INVALID_INPUT", "EXISTING_RUN_REJECTED", "PLAN_PHASE_CONFLICT", "VERSION_CONFLICT", "CHANNEL_UNVERIFIED", "SERVICE_UNAVAILABLE"]);

function returnBrandFrom(formData: FormData) {
  const parsed = brandIdSchema.safeParse(formData.get("returnBrandId"));
  return parsed.success ? parsed.data : undefined;
}

function finish(error?: string, returnBrandId?: string): never {
  revalidatePath(plansPath);
  const query = new URLSearchParams();
  if (returnBrandId) query.set("brandId", returnBrandId);
  if (error && pageErrors.has(error)) query.set("error", error);
  const suffix = query.toString();
  redirect(suffix ? `${plansPath}?${suffix}` : plansPath);
}

function whole(value: FormDataEntryValue | null) {
  return typeof value === "string" && /^\d{1,10}$/.test(value) ? Number(value) : value;
}

function thresholdField(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : value.trim();
}

function textList(formData: FormData, name: string) {
  return formData.getAll(name).map((value) => String(value).trim());
}

export async function createSamplingPlanAction(formData: FormData) {
  const session = await requireSession();
  const returnBrandId = returnBrandFrom(formData);
  const channels = textList(formData, "channelId");
  const times = textList(formData, "at");
  const statuses = textList(formData, "status");
  const costs = textList(formData, "costMinor");
  const slots = channels.flatMap((channelId, index) => {
    const at = times[index] ?? "";
    if (!channelId && !at && !costs[index]) return [];
    const cost = /^\d{1,10}$/.test(costs[index] ?? "") ? Number(costs[index]) : costs[index];
    return [{
      id: randomUUID(),
      channelId,
      at,
      status: statuses[index],
      costMinor: cost,
    }];
  });
  const threshold = thresholdField(formData.get("trendThresholdPp"));
  const promptSetId = String(formData.get("promptSetId") ?? "").trim();
  const repeatCountRaw = formData.get("repeatCount");
  const repeatCount = typeof repeatCountRaw === "string" && repeatCountRaw.trim() !== ""
    ? whole(repeatCountRaw.trim())
    : undefined;
  const parsed = createSamplingPlanFormSchema.safeParse({
    action: "create",
    brandId: String(formData.get("brandId") ?? ""),
    phase: String(formData.get("phase") ?? ""),
    currency: String(formData.get("currency") ?? "").trim().toUpperCase(),
    budgetMinor: whole(formData.get("budgetMinor")),
    spentMinor: whole(formData.get("spentMinor")),
    pendingMinor: whole(formData.get("pendingMinor")),
    nextAt: String(formData.get("nextAt") ?? "").trim(),
    ...(threshold === undefined ? {} : { trendThresholdPp: threshold }),
    ...(promptSetId ? { promptSetId } : {}),
    ...(repeatCount === undefined ? {} : { repeatCount }),
    slots,
  });
  if (!parsed.success) finish("INVALID_INPUT", returnBrandId);
  let error: SamplingPlanError | undefined;
  try {
    const result = await saveSamplingPlan(getConnection(), session.user.id, parsed.data);
    error = "error" in result ? result.error : undefined;
  } catch {
    console.error("sampling-plan-create-unavailable", { traceId: randomUUID() });
    error = "SERVICE_UNAVAILABLE";
  }
  finish(error, returnBrandId);
}

export async function reviseSamplingBudgetAction(formData: FormData) {
  const session = await requireSession();
  const returnBrandId = returnBrandFrom(formData);
  const planId = String(formData.get("planId") ?? "");
  const nextAt = String(formData.get("nextAt") ?? "").trim();
  const threshold = thresholdField(formData.get("trendThresholdPp"));
  const parsed = reviseSamplingBudgetSchema.safeParse({
    budgetMinor: whole(formData.get("budgetMinor")),
    ...(nextAt ? { nextAt } : {}),
    ...(threshold === undefined ? {} : { trendThresholdPp: threshold }),
  });
  if (!parsed.success) finish("INVALID_INPUT", returnBrandId);
  const result = await reviseSamplingPlanBudget(getConnection(), session.user.id, planId, parsed.data);
  finish("error" in result ? result.error : undefined, returnBrandId);
}

export async function saveSamplingTrendThresholdAction(formData: FormData) {
  const session = await requireSession();
  const returnBrandId = returnBrandFrom(formData);
  const threshold = thresholdField(formData.get("trendThresholdPp"));
  const parsed = setSamplingTrendThresholdSchema.safeParse({
    planId: String(formData.get("planId") ?? ""),
    trendThresholdPp: threshold === undefined ? 10 : threshold,
  });
  if (!parsed.success) finish("INVALID_INPUT", returnBrandId);
  const result = await saveSamplingTrendThreshold(getConnection(), session.user.id, parsed.data);
  finish("error" in result ? result.error : undefined, returnBrandId);
}

export async function transitionSamplingPlanAction(formData: FormData) {
  const session = await requireSession();
  const returnBrandId = returnBrandFrom(formData);
  const parsed = transitionSamplingPlanSchema.safeParse({
    action: "transition",
    planId: String(formData.get("planId") ?? ""),
    phase: planPhaseSchema.safeParse(String(formData.get("phase") ?? "")).data,
  });
  if (!parsed.success) finish("INVALID_INPUT", returnBrandId);
  const result = await transitionSamplingPlan(getConnection(), session.user.id, parsed.data);
  finish("error" in result ? result.error : undefined, returnBrandId);
}

export async function arriveSamplingPlanAction(formData: FormData) {
  const session = await requireSession();
  const returnBrandId = returnBrandFrom(formData);
  const parsed = arriveSamplingPlanSchema.safeParse({
    action: "arrive",
    planId: String(formData.get("planId") ?? ""),
    nextAt: String(formData.get("nextAt") ?? "").trim(),
  });
  if (!parsed.success) finish("INVALID_INPUT", returnBrandId);
  const result = await arriveAtSamplingWindow(getConnection(), session.user.id, parsed.data);
  finish("error" in result ? result.error : undefined, returnBrandId);
}

export async function expireSamplingChannelAction(formData: FormData) {
  const session = await requireSession();
  const returnBrandId = returnBrandFrom(formData);
  const channel = channelIdSchema.safeParse(String(formData.get("channelId") ?? ""));
  const parsed = expireSamplingChannelSchema.safeParse({
    action: "expire-channel",
    planId: String(formData.get("planId") ?? ""),
    channelId: channel.success ? channel.data : "",
    nextAt: String(formData.get("nextAt") ?? "").trim(),
  });
  if (!parsed.success) finish("INVALID_INPUT", returnBrandId);
  const result = await pauseExpiredSamplingChannel(getConnection(), session.user.id, parsed.data);
  finish("error" in result ? result.error : undefined, returnBrandId);
}

export async function driveDueSamplingWindowAction(formData: FormData) {
  const session = await requireSession();
  const returnBrandId = returnBrandFrom(formData);
  const channelIds = [...new Set(formData.getAll("channelId").map((value) => String(value).trim()).filter(Boolean))];
  const degrade = String(formData.get("degradeChannelId") ?? "").trim();
  const promptIds = String(formData.get("promptIds") ?? "").split(/[\s,]+/).filter(Boolean);
  const promptSetId = String(formData.get("promptSetId") ?? "").trim();
  const existingRunId = String(formData.get("existingRunId") ?? "").trim();
  const parsed = driveDueWindowSchema.safeParse({
    planId: String(formData.get("planId") ?? ""),
    timezone: String(formData.get("timezone") ?? "").trim(),
    now: new Date().toISOString(),
    channels: channelIds.map((channelId) => ({
      channelId,
      state: channelId === degrade ? "degraded" as const : "eligible" as const,
    })),
    promptIds,
    ...(promptSetId ? { promptSetId } : {}),
    ...(existingRunId ? { existingRunId } : {}),
  });
  if (!parsed.success) finish("INVALID_INPUT", returnBrandId);
  const result = await driveDueSamplingWindow(getConnection(), session.user.id, parsed.data);
  finish("error" in result ? result.error : undefined, returnBrandId);
}
