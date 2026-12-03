"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts.ts";
import type { ReportError } from "./contracts.ts";
import {
  generateSavedSnapshot,
  requestSavedComparison,
  requestSavedReminder,
  reviseSavedSnapshot,
  savedComparisonSchema,
  savedGenerateSchema,
  savedReminderSchema,
  savedReviseSchema,
} from "./saved-retest.ts";
import { saveReportDecision } from "./commands.ts";
import { saveReportDecisionSchema } from "./contracts.ts";

const pageErrors = new Set<ReportError>([
  "INVALID_INPUT",
  "WINDOWS_NOT_ORDERED",
  "BEFORE_WINDOW_AFTER_EFFECTIVE",
  "AFTER_WINDOW_BEFORE_EFFECTIVE",
  "WINDOWS_MISSING_ANSWERS",
  "SNAPSHOT_MEMBERSHIP_UNAVAILABLE",
  "LOOP_NOT_READY",
  "CONFLICT",
  "NOT_FOUND",
  "SERVICE_UNAVAILABLE",
  "WINDOW_NOT_DUE",
  "FORBIDDEN",
  "NO_COMPARISON",
]);

function finish(brandId: string, error?: string, notice?: string, publicationId?: string): never {
  revalidatePath("/dashboard/reports");
  const params = new URLSearchParams();
  if (brandIdSchema.safeParse(brandId).success) params.set("brandId", brandId);
  if (publicationId && brandIdSchema.safeParse(publicationId).success) params.set("publicationId", publicationId);
  if (error && pageErrors.has(error as ReportError)) params.set("error", error);
  if (notice === "diagnostic-downgrade") params.set("notice", notice);
  const query = params.toString();
  redirect(query ? `/dashboard/reports?${query}` : "/dashboard/reports");
}

export async function requestSavedComparisonAction(formData: FormData) {
  const session = await requireSession();
  const locale = await getLocale();
  const brandId = String(formData.get("brandId") ?? "");
  const publicationId = String(formData.get("publicationId") ?? "").trim();
  const parsed = savedComparisonSchema.safeParse({
    brandId,
    operationId: randomUUID(),
    intent: formData.get("intent"),
    track: formData.get("track"),
    timezone: String(formData.get("timezone") ?? ""),
    beforeStart: formData.get("beforeStart"),
    beforeEnd: formData.get("beforeEnd"),
    afterStart: formData.get("afterStart"),
    afterEnd: formData.get("afterEnd"),
    ...(publicationId ? { publicationId } : {}),
    locale,
  });
  if (!parsed.success) finish(brandId, "INVALID_INPUT", undefined, publicationId);
  const result = await requestSavedComparison(getConnection(), session.user.id, parsed.data);
  if ("error" in result) finish(brandId, result.error, undefined, publicationId);
  finish(brandId, undefined, result.downgraded ? "diagnostic-downgrade" : undefined);
}

export async function requestSavedReminderAction(formData: FormData) {
  const session = await requireSession();
  const locale = await getLocale();
  const brandId = String(formData.get("brandId") ?? "");
  const publicationId = String(formData.get("publicationId") ?? "").trim();
  const parsed = savedReminderSchema.safeParse({
    brandId,
    operationId: randomUUID(),
    track: formData.get("track"),
    timezone: String(formData.get("timezone") ?? ""),
    ...(publicationId ? { publicationId } : {}),
    locale,
  });
  if (!parsed.success) finish(brandId, "INVALID_INPUT");
  const result = await requestSavedReminder(getConnection(), session.user.id, parsed.data);
  finish(brandId, "error" in result ? result.error : undefined);
}

export async function generateSavedSnapshotAction(formData: FormData) {
  const session = await requireSession();
  const locale = await getLocale();
  const brandId = String(formData.get("brandId") ?? "");
  const parsed = savedGenerateSchema.safeParse({
    brandId,
    operationId: randomUUID(),
    retestId: formData.get("retestId"),
    locale,
  });
  if (!parsed.success) finish(brandId, "INVALID_INPUT");
  const result = await generateSavedSnapshot(getConnection(), session.user.id, parsed.data);
  finish(brandId, "error" in result ? result.error : undefined);
}

export async function reviseSavedSnapshotAction(formData: FormData) {
  const session = await requireSession();
  const locale = await getLocale();
  const brandId = String(formData.get("brandId") ?? "");
  const parsed = savedReviseSchema.safeParse({
    brandId,
    operationId: formData.get("operationId"),
    snapshotId: formData.get("snapshotId"),
    locale,
  });
  if (!parsed.success) finish(brandId, "INVALID_INPUT");
  const result = await reviseSavedSnapshot(getConnection(), session.user.id, parsed.data);
  finish(brandId, "error" in result ? result.error : undefined);
}

export async function saveReportDecisionAction(formData: FormData) {
  const session = await requireSession();
  const brandId = String(formData.get("brandId") ?? "");
  const parsed = saveReportDecisionSchema.safeParse({
    brandId,
    snapshotId: formData.get("snapshotId"),
    action: formData.get("action"),
  });
  if (!parsed.success) finish(brandId, "INVALID_INPUT");
  const result = await saveReportDecision(getConnection(), session.user.id, parsed.data);
  finish(brandId, "error" in result ? result.error : undefined);
}
