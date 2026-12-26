import "server-only";

import { randomUUID } from "node:crypto";
import { getAuthEnvironment } from "@/lib/auth/env";
import { getSessionState } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { allowsOptionalApiOrigin } from "@/lib/http/web-cors";
import { getTranslator } from "@/lib/i18n/server";
import { observedRegionFilterSchema } from "./answer-list";
import { evidenceErrors, type EvidenceError } from "./contracts";
import { readEvidenceAnswerList, readEvidenceOverview } from "./overview-commands";
import { overviewScopeFromSearch } from "./overview-contracts";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  Vary: "Cookie, Accept-Language",
};

async function failure(code: EvidenceError, traceId?: string) {
  const t = await getTranslator("evidence");
  return Response.json(
    { error: { code, message: t(code) }, traceId },
    { status: evidenceErrors[code], headers: privateHeaders },
  );
}

export async function evidenceOverviewResponse(request: Request, view: "overview" | "answers" = "overview") {
  const session = await getSessionState();
  if (session.status !== "authenticated") {
    return failure(session.status === "anonymous" ? "SESSION_REQUIRED" : "SERVICE_UNAVAILABLE");
  }
  try {
    const origin = new URL(getAuthEnvironment().BETTER_AUTH_URL).origin;
    if (!allowsOptionalApiOrigin(request, origin)) {
      return failure("FORBIDDEN");
    }
    const url = new URL(request.url);
    const searchParams: Record<string, string | string[]> = Object.fromEntries(url.searchParams.entries());
    const conditions = url.searchParams.getAll("condition");
    if (conditions.length > 1) searchParams.condition = conditions;
    const parsed = overviewScopeFromSearch(searchParams);
    if (!parsed.success) return failure("INVALID_INPUT");
    const hasOfficialWebsite = url.searchParams.has("hasOfficialWebsite")
      ? url.searchParams.get("hasOfficialWebsite") === "1"
      : undefined;
    const scope = {
      ...parsed.data,
      ...(hasOfficialWebsite === undefined ? {} : { hasOfficialWebsite }),
    };
    const connection = getConnection();
    const actorId = session.session.user.id;
    if (view === "answers") {
      const regions = url.searchParams.getAll("observedRegion");
      const observedRegion = observedRegionFilterSchema.safeParse(regions.length > 1 ? regions : regions[0]);
      if (!observedRegion.success) return failure("INVALID_INPUT");
      const result = await readEvidenceAnswerList(connection, actorId, scope, observedRegion.data);
      if ("error" in result) return failure(result.error);
      const {
        scope: answerScope,
        channelOptions,
        channelSelectionRequired,
        conditionOptions,
        conditionSelectionRequired,
        conditionNotFound,
        activeCondition,
        answers,
      } = result;
      return Response.json(
        {
          scope: answerScope,
          channelOptions,
          channelSelectionRequired,
          conditionOptions,
          conditionSelectionRequired,
          conditionNotFound,
          activeCondition,
          answers,
        },
        { headers: privateHeaders },
      );
    }
    const result = await readEvidenceOverview(connection, actorId, scope);
    if ("error" in result) return failure(result.error);
    return Response.json(result, { headers: privateHeaders });
  } catch {
    const traceId = randomUUID();
    console.error("evidence-overview-unavailable", { traceId });
    return failure("SERVICE_UNAVAILABLE", traceId);
  }
}
