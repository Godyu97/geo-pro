import "server-only";

import { randomUUID } from "node:crypto";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { authorizeBrandViewer, type BrandReadScope } from "../team-access/brand-scope.ts";
import { evaluateOperatingLoop, rollingLoopWindow, type OperatingLoopProgress } from "./operating-loop.ts";
import { OperatingLoopDao } from "./operating-loop-dao.ts";

export type BrandOperatingLoopResult =
  | { status: "ok"; progress: OperatingLoopProgress }
  | { status: "not_found" }
  | { status: "unavailable"; traceId: string };

export async function readOperatingLoopForScope(
  db: QueryConnection,
  scope: BrandReadScope,
  nowIso: string = new Date().toISOString(),
): Promise<OperatingLoopProgress> {
  const dao = new OperatingLoopDao(db);
  const timezone = await dao.resolveTimezone(scope.ownerId, scope.brandId);
  const window = rollingLoopWindow(nowIso, timezone);
  const raw = await dao.loadRawData(scope.ownerId, scope.brandId, window);
  const canWrite = scope.role !== null && scope.role !== "read_only";
  return evaluateOperatingLoop(raw, {
    brandId: scope.brandId,
    timezone: window.timezone,
    nowIso: window.nowIso,
    canWrite,
  });
}

export async function readBrandOperatingLoop(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  now: () => string = () => new Date().toISOString(),
): Promise<BrandOperatingLoopResult> {
  const nowIso = now();
  const scope = await authorizeBrandViewer(db, actorId, brandId, nowIso);
  if (!scope) return { status: "not_found" };
  try {
    const progress = await readOperatingLoopForScope(db, scope, nowIso);
    return { status: "ok", progress };
  } catch {
    const traceId = randomUUID();
    console.error("operating-loop-unavailable", { traceId });
    return { status: "unavailable", traceId };
  }
}
