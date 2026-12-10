import "server-only";

import { randomUUID } from "node:crypto";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { authorizeBrandActor } from "../team-access/brand-scope.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { approveSeparated } from "../team-access/rules.ts";
import type { ApprovalKind } from "./contracts.ts";
import { ApprovalPolicyDao } from "./dao.ts";

export type ApprovalScope = {
  brandOwnerId: string;
  dual: boolean;
  actorIsOwner: boolean;
  matchingDuty: boolean;
};

export async function openApprovalScope(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  kind: ApprovalKind,
  now?: string,
): Promise<ApprovalScope | { error: "NOT_FOUND" }> {
  const dao = new ApprovalPolicyDao(db);
  const brand = await dao.brandGate(brandId);
  if (!brand || brand.status !== "active" || brand.frozenAt) return { error: "NOT_FOUND" };
  const [policy, actorRow, writeScope] = await Promise.all([
    dao.policy(brandId),
    new TeamAccessDao(db).brandActor(actorId, brandId),
    authorizeBrandActor(db, actorId, brandId, "write", now),
  ]);
  const dual = policy?.dualControl === 1;
  if (writeScope?.role === "owner") {
    return { brandOwnerId: brand.ownerId, dual, actorIsOwner: true, matchingDuty: true };
  }
  if (!dual) return { error: "NOT_FOUND" };
  // If an explicit team grant exists for this actor, it must be active, unexpired, and writable.
  if (actorRow?.role !== null && !writeScope) return { error: "NOT_FOUND" };
  const duty = await dao.duty(brandId, actorId);
  if (!duty) return { error: "NOT_FOUND" };
  const matchingDuty = kind === "fact" ? duty.factApprover === 1 : duty.contentApprover === 1;
  return { brandOwnerId: brand.ownerId, dual: true, actorIsOwner: false, matchingDuty };
}

export async function delegatedOwnerId(
  db: QueryConnection,
  actorId: string,
  brandId: string,
  kind: ApprovalKind,
) {
  const scope = await openApprovalScope(db, actorId, brandId, kind);
  if ("error" in scope || scope.actorIsOwner || !scope.matchingDuty) return null;
  return scope.brandOwnerId;
}

export function effectiveContentAuthorId(
  version: { ownerId: string; authorId?: string | null; submittedBy?: string | null },
  actorId: string,
) {
  if (version.authorId === actorId || version.submittedBy === actorId) return actorId;
  return version.authorId ?? version.submittedBy ?? version.ownerId;
}

export async function rejectIfSeparated(
  db: QueryConnection,
  input: {
    scope: ApprovalScope;
    brandId: string;
    versionId: string;
    kind: ApprovalKind;
    authorId: string;
    actorId: string;
    now: string;
  },
): Promise<{ ok: true } | { ok: false; error: "SEPARATION" | "DUTY" }> {
  if (!input.scope.dual) return { ok: true };
  const decision = approveSeparated({
    dualControl: true,
    kind: input.kind,
    authorId: input.authorId,
    actorId: input.actorId,
    actorFactApprover: input.scope.actorIsOwner || (input.kind === "fact" && input.scope.matchingDuty),
    actorContentApprover: input.scope.actorIsOwner || (input.kind === "content" && input.scope.matchingDuty),
    historicalSingleApproval: false,
  });
  if (decision.allowed) return { ok: true };
  await new ApprovalPolicyDao(db).insertAttempt({
    id: randomUUID(),
    brandId: input.brandId,
    versionId: input.versionId,
    kind: input.kind,
    reason: decision.reason,
    actorId: input.actorId,
    createdAt: input.now,
  });
  return { ok: false, error: decision.reason === "separation" ? "SEPARATION" : "DUTY" };
}
