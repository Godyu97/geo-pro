import "server-only";

import { randomUUID } from "node:crypto";
import type { CacheStore } from "../../lib/cache/store.ts";
import { openCache } from "../../lib/cache/store.ts";
import type { DatabaseConnection } from "../../lib/db/connection.ts";
import { workspaceBrandViewer } from "../team-access/brand-scope.ts";
import type { EvidenceError } from "./contracts.ts";
import { readEvidenceOverview } from "./overview-commands.ts";
import type { OverviewPayload } from "./overview-cache.ts";
import type { OperatingLoopProgress } from "./operating-loop.ts";
import { readOperatingLoopForScope } from "./operating-loop-service.ts";

export type WorkspaceHome =
  | { state: "no-brand" }
  | { state: "unavailable"; error: EvidenceError }
  | { state: "ready"; overview: OverviewPayload; operatingLoop: OperatingLoopProgress | null; readOnly: boolean };

export async function readWorkspaceHome(
  db: DatabaseConnection,
  ownerId: string,
  cache: CacheStore = openCache(),
  requestedBrandId?: string,
): Promise<WorkspaceHome> {
  const nowIso = new Date().toISOString();
  const scope = await workspaceBrandViewer(db, ownerId, requestedBrandId, nowIso);
  if (!scope) return { state: "no-brand" };

  const [overview, operatingLoop] = await Promise.all([
    readEvidenceOverview(db, ownerId, {
      brandId: scope.brandId,
      sourceMode: "model_api",
    }, cache),
    readOperatingLoopForScope(db, scope, nowIso).catch(() => {
      console.error("operating-loop-unavailable", { traceId: randomUUID() });
      return null;
    }),
  ]);
  if ("error" in overview) return { state: "unavailable", error: overview.error };
  const readOnly = scope.role === null || scope.role === "read_only";
  return { state: "ready", overview, operatingLoop, readOnly };
}
