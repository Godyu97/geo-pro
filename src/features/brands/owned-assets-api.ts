import "server-only";

import { randomUUID } from "node:crypto";
import { getAuthEnvironment } from "@/lib/auth/env";
import { getSessionState } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { allowsOptionalApiOrigin, isAllowedApiOrigin } from "@/lib/http/web-cors";
import { readBoundedJson } from "@/lib/http/read-bounded-json";
import { getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "./contracts";
import { listBrandOwnedAssets, registerBrandOwnedAsset, revokeBrandOwnedAsset } from "./owned-assets-commands";
import { ownedAssetCommandSchema, ownedAssetErrors, type OwnedAssetError } from "./owned-assets-contracts";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie, Accept-Language",
};

async function failure(code: OwnedAssetError, traceId?: string) {
  const t = await getTranslator("brands");
  return Response.json(
    { error: { code, message: t(`ownedAssetErr_${code}`) }, traceId },
    { status: ownedAssetErrors[code], headers: privateHeaders },
  );
}

async function requireTrustedOrigin(request: Request) {
  const session = await getSessionState();
  if (session.status !== "authenticated") {
    return { error: await failure(session.status === "anonymous" ? "SESSION_REQUIRED" : "SERVICE_UNAVAILABLE") };
  }
  try {
    const origin = new URL(getAuthEnvironment().BETTER_AUTH_URL).origin;
    const allowed = request.method === "GET"
      ? allowsOptionalApiOrigin(request, origin)
      : isAllowedApiOrigin(request, origin);
    if (!allowed) return { error: await failure("FORBIDDEN") };
    return { session };
  } catch {
    return { error: await failure("SERVICE_UNAVAILABLE", randomUUID()) };
  }
}

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const gate = await requireTrustedOrigin(request);
  if ("error" in gate) return gate.error;
  if (new URL(request.url).searchParams.size) return failure("INVALID_INPUT");
  const brandId = brandIdSchema.safeParse((await context.params).id);
  if (!brandId.success) return failure("NOT_FOUND");
  try {
    const result = await listBrandOwnedAssets(getConnection(), gate.session.session.user.id, brandId.data);
    if (result.error) return failure(result.error);
    return Response.json(result, { headers: privateHeaders });
  } catch {
    const traceId = randomUUID();
    console.error("brand-owned-assets-list-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}

export async function POST(request: Request, context: Context) {
  const gate = await requireTrustedOrigin(request);
  if ("error" in gate) return gate.error;
  if (new URL(request.url).searchParams.size) return failure("INVALID_INPUT");
  const brandId = brandIdSchema.safeParse((await context.params).id);
  if (!brandId.success) return failure("NOT_FOUND");
  try {
    const body = ownedAssetCommandSchema.safeParse(await readBoundedJson(request, 16 * 1024));
    if (!body.success) return failure("INVALID_INPUT");
    const db = getConnection();
    const actorId = gate.session.session.user.id;
    const result = body.data.action === "create"
      ? await registerBrandOwnedAsset(db, actorId, brandId.data, body.data)
      : await revokeBrandOwnedAsset(db, actorId, brandId.data, body.data);
    if ("error" in result) return failure(result.error);
    return Response.json(result, { headers: privateHeaders });
  } catch {
    const traceId = randomUUID();
    console.error("brand-owned-assets-write-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}
