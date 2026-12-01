import "server-only";

import { randomUUID } from "node:crypto";
import { getAuthEnvironment } from "@/lib/auth/env";
import { getSessionState } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { readBoundedJson } from "@/lib/http/read-bounded-json";
import { allowsOptionalApiOrigin, isAllowedApiOrigin } from "@/lib/http/web-cors";
import { getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts";
import {
  loadAdminBrandDetail,
  loadAdminWorkspace,
  manageAdminBrandMember,
  updateAdminBrandProfile,
} from "./commands";
import {
  adminBrandUpdateSchema,
  adminErrorStatuses,
  adminMemberCommandSchema,
  adminSearchQuerySchema,
  type AdminError,
} from "./contracts";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie, Accept-Language",
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: privateHeaders });
}

async function failure(code: AdminError, traceId?: string) {
  const t = await getTranslator("admin");
  return json({ error: { code, message: t(code) }, traceId }, adminErrorStatuses[code]);
}

async function requireAuthenticated(request: Request, requireOriginHeader: boolean) {
  const session = await getSessionState();
  if (session.status !== "authenticated") {
    return { error: await failure(session.status === "anonymous" ? "SESSION_REQUIRED" : "SERVICE_UNAVAILABLE") };
  }
  try {
    const origin = new URL(getAuthEnvironment().BETTER_AUTH_URL).origin;
    const allowed = requireOriginHeader
      ? isAllowedApiOrigin(request, origin)
      : allowsOptionalApiOrigin(request, origin);
    if (!allowed) return { error: await failure("FORBIDDEN") };
    return { userId: session.session.user.id };
  } catch {
    return { error: await failure("SERVICE_UNAVAILABLE", randomUUID()) };
  }
}

export async function adminBrandsListResponse(request: Request) {
  const gate = await requireAuthenticated(request, false);
  if ("error" in gate) return gate.error;
  const params = new URL(request.url).searchParams;
  if (params.size !== new Set(params.keys()).size) return failure("INVALID_INPUT");
  const parsed = adminSearchQuerySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) return failure("INVALID_INPUT");
  try {
    const result = await loadAdminWorkspace(getConnection(), gate.userId, parsed.data);
    if (result.status === "denied") return failure(result.error);
    return json({
      brands: result.brands,
      groups: result.groups,
      audits: result.audits,
      filter: result.filter,
    });
  } catch {
    const traceId = randomUUID();
    console.error("admin-brands-list-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}

export async function adminBrandDetailResponse(request: Request, brandId: string) {
  const gate = await requireAuthenticated(request, false);
  if ("error" in gate) return gate.error;
  if (new URL(request.url).searchParams.size > 0 || !brandIdSchema.safeParse(brandId).success) {
    return failure("INVALID_INPUT");
  }
  try {
    const result = await loadAdminBrandDetail(getConnection(), gate.userId, brandId);
    if (result.status === "denied") return failure(result.error);
    return json(result.detail);
  } catch {
    const traceId = randomUUID();
    console.error("admin-brand-detail-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}

export async function adminBrandUpdateResponse(request: Request, brandId: string) {
  const gate = await requireAuthenticated(request, true);
  if ("error" in gate) return gate.error;
  if (new URL(request.url).searchParams.size > 0 || !brandIdSchema.safeParse(brandId).success) {
    return failure("INVALID_INPUT");
  }
  const body = await readBoundedJson(request, 48 * 1024);
  const parsed = adminBrandUpdateSchema.safeParse(body);
  if (!parsed.success) return failure("INVALID_INPUT");
  try {
    const result = await updateAdminBrandProfile(getConnection(), gate.userId, brandId, parsed.data);
    if ("error" in result) return failure(result.error);
    return json(result);
  } catch {
    const traceId = randomUUID();
    console.error("admin-brand-update-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}

export async function adminBrandMemberResponse(request: Request, brandId: string) {
  const gate = await requireAuthenticated(request, true);
  if ("error" in gate) return gate.error;
  if (new URL(request.url).searchParams.size > 0 || !brandIdSchema.safeParse(brandId).success) {
    return failure("INVALID_INPUT");
  }
  const body = await readBoundedJson(request, 4 * 1024);
  const parsed = adminMemberCommandSchema.safeParse(body);
  if (!parsed.success) return failure("INVALID_INPUT");
  try {
    const result = await manageAdminBrandMember(getConnection(), gate.userId, brandId, parsed.data);
    if ("error" in result) return failure(result.error);
    return json(result);
  } catch {
    const traceId = randomUUID();
    console.error("admin-brand-member-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}
