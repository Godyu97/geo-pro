import "server-only";

import { randomUUID } from "node:crypto";
import { getAuthEnvironment } from "@/lib/auth/env";
import { getSessionState } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { allowsOptionalApiOrigin, isAllowedApiOrigin } from "@/lib/http/web-cors";
import { readBoundedJson } from "@/lib/http/read-bounded-json";
import { getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts.ts";
import { listBrandStores, readBrandStore, readBrandStoresForBrand, recordStoreFactUse, registerBrandStore } from "./store-commands.ts";
import { brandStoreErrors, recordStoreFactUseSchema, registerBrandStoreSchema, type BrandStoreError } from "./store-contracts.ts";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie, Accept-Language",
};

async function failure(code: BrandStoreError, traceId?: string) {
  const t = await getTranslator("brandStores");
  return Response.json(
    { error: { code, message: t(code) }, traceId },
    { status: brandStoreErrors[code], headers: privateHeaders },
  );
}

async function requireTrustedOrigin(request: Request) {
  const session = await getSessionState();
  if (session.status !== "authenticated") {
    return { error: await failure(session.status === "anonymous" ? "SESSION_REQUIRED" : "SERVICE_UNAVAILABLE") };
  }
  try {
    const origin = new URL(getAuthEnvironment().BETTER_AUTH_URL).origin;
    const allowed = request.method === "GET" ? allowsOptionalApiOrigin(request, origin) : isAllowedApiOrigin(request, origin);
    if (!allowed) return { error: await failure("FORBIDDEN") };
    return { session };
  } catch {
    return { error: await failure("SERVICE_UNAVAILABLE", randomUUID()) };
  }
}

function json(body: unknown) {
  return Response.json(body, { headers: privateHeaders });
}

export async function brandStoreListResponse(request: Request) {
  const gate = await requireTrustedOrigin(request);
  if ("error" in gate) return gate.error;
  const url = new URL(request.url);
  const keys = [...url.searchParams.keys()];
  if (keys.length > 1 || (keys.length === 1 && keys[0] !== "brandId" && keys[0] !== "id")) return failure("INVALID_INPUT");
  try {
    const ownerId = gate.session.session.user.id;
    if (keys.length === 0) return json(await listBrandStores(getConnection(), ownerId));
    if (keys[0] === "brandId") {
      const brandId = brandIdSchema.safeParse(url.searchParams.get("brandId"));
      if (!brandId.success) return failure("INVALID_INPUT");
      const result = await readBrandStoresForBrand(getConnection(), ownerId, brandId.data);
      if ("error" in result && result.error) return failure(result.error);
      return json(result);
    }
    const storeId = brandIdSchema.safeParse(url.searchParams.get("id"));
    if (!storeId.success) return failure("INVALID_INPUT");
    const result = await readBrandStore(getConnection(), ownerId, storeId.data);
    if ("error" in result && result.error) return failure(result.error);
    return json(result);
  } catch {
    const traceId = randomUUID();
    console.error("brand-store-list-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}

export async function brandStoreRegisterResponse(request: Request) {
  const gate = await requireTrustedOrigin(request);
  if ("error" in gate) return gate.error;
  try {
    if (new URL(request.url).searchParams.size) return failure("INVALID_INPUT");
    const body = await readBoundedJson(request, 4 * 1024);
    const command = registerBrandStoreSchema.safeParse(body);
    if (!command.success) return failure("INVALID_INPUT");
    const result = await registerBrandStore(getConnection(), gate.session.session.user.id, command.data);
    if ("error" in result && result.error) return failure(result.error);
    return json(result);
  } catch {
    const traceId = randomUUID();
    console.error("brand-store-register-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}

export async function brandStoreUseResponse(request: Request, storeId: string) {
  const gate = await requireTrustedOrigin(request);
  if ("error" in gate) return gate.error;
  const parsedId = brandIdSchema.safeParse(storeId);
  if (!parsedId.success) return failure("INVALID_INPUT");
  try {
    if (new URL(request.url).searchParams.size) return failure("INVALID_INPUT");
    const body = await readBoundedJson(request, 2 * 1024);
    const command = recordStoreFactUseSchema.safeParse(body);
    if (!command.success) return failure("INVALID_INPUT");
    const result = await recordStoreFactUse(getConnection(), gate.session.session.user.id, parsedId.data, command.data);
    if ("error" in result && result.error) return failure(result.error);
    return json(result);
  } catch {
    const traceId = randomUUID();
    console.error("brand-store-use-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}
