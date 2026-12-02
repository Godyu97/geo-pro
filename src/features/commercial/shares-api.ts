import "server-only";

import { randomUUID } from "node:crypto";
import { getAuthEnvironment } from "@/lib/auth/env";
import { getSessionState } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { allowsOptionalApiOrigin, isAllowedApiOrigin } from "@/lib/http/web-cors";
import { readBoundedJson } from "@/lib/http/read-bounded-json";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts.ts";
import { attachmentDisposition, reportSnapshotFileResponse } from "../reports/download.ts";
import { renderComparisonSummaryHtml, renderComparisonSummaryMarkdown } from "../reports/summary-export.ts";
import {
  exportWhitelabelShareSummary,
  registerWhitelabelShare,
  revokeWhitelabelShare,
  viewWhitelabelShare,
} from "./share-commands.ts";
import { parseShareExportFormat, shareErrors, shareRegistrationInput, type ShareError } from "./share-contracts.ts";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie, Accept-Language",
};

async function failure(code: ShareError, extra?: { traceId?: string }) {
  const t = await getTranslator("shares");
  return Response.json(
    { error: { code, message: t(code) }, ...(extra?.traceId ? { traceId: extra.traceId } : {}) },
    { status: shareErrors[code], headers: privateHeaders },
  );
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: privateHeaders });
}

async function requireTrustedOrigin(request: Request) {
  const session = await getSessionState();
  if (session.status !== "authenticated") {
    return { error: await failure(session.status === "anonymous" ? "SESSION_REQUIRED" : "SERVICE_UNAVAILABLE") };
  }
  try {
    const origin = new URL(getAuthEnvironment().BETTER_AUTH_URL).origin;
    if (!isAllowedApiOrigin(request, origin)) return { error: await failure("FORBIDDEN") };
    return { session };
  } catch {
    return { error: await failure("SERVICE_UNAVAILABLE", { traceId: randomUUID() }) };
  }
}

function shareId(value: string) {
  const parsed = brandIdSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export async function shareWriteResponse(request: Request) {
  const gate = await requireTrustedOrigin(request);
  if ("error" in gate) return gate.error;
  try {
    if (new URL(request.url).searchParams.size) return failure("INVALID_INPUT");
    const body = await readBoundedJson(request, 2048);
    const prepared = shareRegistrationInput(body);
    if ("error" in prepared) return failure(prepared.error);
    const result = await registerWhitelabelShare(getConnection(), gate.session.session.user.id, prepared.input);
    if ("error" in result) return failure(result.error);
    return json(result);
  } catch {
    const traceId = randomUUID();
    console.error("share-write-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", { traceId });
  }
}

export async function shareReadResponse(request: Request, id: string) {
  const gate = await requireTrustedOrigin(request);
  if ("error" in gate) return gate.error;
  const share = shareId(id);
  if (!share || new URL(request.url).searchParams.size) return failure("INVALID_INPUT");
  try {
    const result = await viewWhitelabelShare(getConnection(), gate.session.session.user.id, share);
    if ("error" in result) return failure(result.error);
    return json(result);
  } catch {
    const traceId = randomUUID();
    console.error("share-read-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", { traceId });
  }
}

export async function shareRevokeResponse(request: Request, id: string) {
  const gate = await requireTrustedOrigin(request);
  if ("error" in gate) return gate.error;
  const share = shareId(id);
  if (!share || new URL(request.url).searchParams.size) return failure("INVALID_INPUT");
  try {
    const result = await revokeWhitelabelShare(getConnection(), gate.session.session.user.id, share);
    if ("error" in result) return failure(result.error);
    return json(result);
  } catch {
    const traceId = randomUUID();
    console.error("share-revoke-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", { traceId });
  }
}

export async function shareExportResponse(request: Request, id: string) {
  if (!allowsOptionalApiOrigin(request)) return failure("FORBIDDEN");
  const session = await getSessionState();
  if (session.status !== "authenticated") {
    return failure(session.status === "anonymous" ? "SESSION_REQUIRED" : "SERVICE_UNAVAILABLE");
  }
  const share = shareId(id);
  const url = new URL(request.url);
  for (const key of url.searchParams.keys()) {
    if (key !== "format") return failure("INVALID_INPUT");
  }
  const format = parseShareExportFormat(url.searchParams.get("format"));
  if (!share || !format) return failure("INVALID_INPUT");
  try {
    const result = await exportWhitelabelShareSummary(getConnection(), session.session.user.id, share);
    if ("error" in result) {
      if (result.error === "NOT_FOUND") return reportSnapshotFileResponse(null, shareErrors.NOT_FOUND);
      return failure(result.error);
    }
    const locale = await getLocale();
    const isMarkdown = format === "md";
    const body = isMarkdown
      ? renderComparisonSummaryMarkdown(result.summaryInput, locale)
      : renderComparisonSummaryHtml(result.summaryInput, locale);
    const filename = `share-summary-${result.share.id}.${isMarkdown ? "md" : "html"}`;
    return reportSnapshotFileResponse(body, 200, {
      "Content-Type": isMarkdown ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8",
      "Content-Disposition": attachmentDisposition(filename),
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    });
  } catch {
    const traceId = randomUUID();
    console.error("share-export-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", { traceId });
  }
}
