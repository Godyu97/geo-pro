import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection, TransactionConnection } from "../../lib/db/connection.ts";
import { FactDao } from "../brand-facts/dao.ts";
import { factGaps } from "../brand-facts/rules.ts";
import { canReviewOriginalFragment, withEligibleFacts } from "../brand-facts/service.ts";
import { BrandDao } from "../brands/dao.ts";
import { activeImageUses } from "../asset-reuse/image-asset-dao.ts";
import { approveContent } from "../content/commands.ts";
import { computeApprovalFingerprint } from "../content/package.ts";
import { ContentDao } from "../content/dao.ts";
import { buildVersionSnapshot } from "../content/version-review.ts";
import { authorizeBrandActor, authorizeBrandViewer } from "../team-access/brand-scope.ts";
import type { TeamRole } from "../team-access/contracts.ts";
import { TeamAccessDao } from "../team-access/dao.ts";
import { approveSeparated } from "../team-access/rules.ts";
import {
  approvalBrandLimit,
  type ApprovalDecision,
  type ApprovalDutyView,
  type ApprovalMemberOption,
  type ApprovalPolicyList,
  type ApprovalPolicyView,
  type DecideApprovalInput,
  type SaveApprovalPolicyInput,
} from "./contracts.ts";
import {
  ApprovalPolicyDao,
  type ApprovalContentGate,
  type ApprovalDutyRecord,
  type ApprovalPolicyRecord,
  type EligibleBrandMemberRecord,
} from "./dao.ts";
import { effectiveContentAuthorId, openApprovalScope } from "./enforce.ts";

function clock() {
  return new Date().toISOString();
}

const roleOrder: Record<TeamRole, number> = {
  owner: 0,
  member: 1,
  read_only: 2,
};

function toDuty(
  row: Pick<ApprovalDutyRecord, "userId" | "factApprover" | "contentApprover">,
  member?: Pick<EligibleBrandMemberRecord, "name" | "email">,
): ApprovalDutyView {
  return {
    userId: row.userId,
    factApprover: row.factApprover === 1,
    contentApprover: row.contentApprover === 1,
    ...(member ? { name: member.name, email: member.email } : {}),
  };
}

function toMemberOptions(members: readonly EligibleBrandMemberRecord[]): ApprovalMemberOption[] {
  return [...members]
    .sort((left, right) => roleOrder[left.role] - roleOrder[right.role]
      || left.name.localeCompare(right.name)
      || left.userId.localeCompare(right.userId))
    .map((member) => ({
      userId: member.userId,
      name: member.name,
      email: member.email,
      role: member.role,
    }));
}

function toPolicy(
  brandId: string,
  role: ApprovalPolicyView["role"],
  policy: ApprovalPolicyRecord | undefined,
  duties: readonly ApprovalDutyRecord[],
  eligibleMembers: readonly EligibleBrandMemberRecord[],
): ApprovalPolicyView {
  const canManage = role === "owner";
  const brandMembers = eligibleMembers.filter((member) => member.brandId === brandId);
  const byUser = new Map(brandMembers.map((member) => [member.userId, member]));
  return {
    brandId,
    version: policy?.version ?? 0,
    dualControl: policy?.dualControl === 1,
    role,
    canManage,
    duties: duties.filter((duty) => duty.brandId === brandId).map((duty) => toDuty(duty, byUser.get(duty.userId))),
    members: canManage ? toMemberOptions(brandMembers) : [],
  };
}

function parseIds(json: string) {
  const value: unknown = JSON.parse(json);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function claimsRecord(claimsJson: string) {
  const parsed: unknown = JSON.parse(claimsJson);
  if (Array.isArray(parsed)) {
    const record: Record<string, string> = {};
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const text = "text" in item && typeof item.text === "string" ? item.text : "";
      const factVersionId = "factVersionId" in item && typeof item.factVersionId === "string" ? item.factVersionId : "";
      if (text.trim() && factVersionId) record[text] = factVersionId;
    }
    return record;
  }
  if (parsed && typeof parsed === "object") {
    const record: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") record[key] = value;
    }
    return record;
  }
  return {};
}

function versionFingerprint(version: ApprovalContentGate) {
  return computeApprovalFingerprint({
    title: version.title,
    bodyMarkdown: version.bodyMarkdown,
    claims: claimsRecord(version.claimsJson),
    imageAssetIds: parseIds(version.imageAssetIdsJson),
    targetChannel: version.targetChannel,
    labelingProfileVersion: version.labelingProfileVersion,
    labelingProfileStatus: version.labelingProfileStatus,
    factVersionIds: parseIds(version.factVersionIdsJson),
  });
}

function denied(reason: "separation" | "duty", versionId: string): ApprovalDecision {
  return { error: reason === "separation" ? "SEPARATION" : "DUTY", versionId, reason };
}

export async function listApprovalPolicies(db: QueryConnection, actorId: string): Promise<ApprovalPolicyList>;
export async function listApprovalPolicies(
  db: QueryConnection,
  actorId: string,
  requestedBrandId: string | undefined,
  now?: string,
): Promise<ApprovalPolicyList | null>;
export async function listApprovalPolicies(
  db: QueryConnection,
  actorId: string,
  requestedBrandId?: string,
  now = clock(),
): Promise<ApprovalPolicyList | null> {
  const scopes = requestedBrandId !== undefined
    ? await (async () => {
      const scope = await authorizeBrandViewer(db, actorId, requestedBrandId, now);
      return scope ? [scope] : null;
    })()
    : (await new TeamAccessDao(db).accessibleBrands(actorId, now)).slice(0, approvalBrandLimit);
  if (scopes === null) return null;
  if (scopes.length === 0) return { policies: [] };
  const dao = new ApprovalPolicyDao(db);
  const brandIds = scopes.map((scope) => scope.brandId);
  const [policies, duties, eligibleMembers] = await Promise.all([
    dao.policiesForBrands(brandIds),
    dao.dutiesForBrands(brandIds),
    dao.eligibleMembersForBrands(brandIds, now),
  ]);
  const byBrand = new Map(policies.map((policy) => [policy.brandId, policy]));
  return {
    policies: scopes.map((scope) => toPolicy(scope.brandId, scope.role, byBrand.get(scope.brandId), duties, eligibleMembers)),
  };
}

export async function saveApprovalPolicy(
  db: DatabaseConnection,
  actorId: string,
  input: SaveApprovalPolicyInput,
  now = clock(),
): Promise<ApprovalPolicyView | { error: "NOT_FOUND" | "FORBIDDEN" | "INVALID_INPUT" }> {
  return db.transaction(async (tx) => {
    const initial = await authorizeBrandActor(tx, actorId, input.brandId, "read", now);
    if (!initial) return { error: "NOT_FOUND" };
    if (initial.role !== "owner") return { error: "FORBIDDEN" };
    const brands = new BrandDao(tx);
    if (!await brands.lockOwner(initial.ownerId)) return { error: "NOT_FOUND" };
    let verified = await authorizeBrandActor(tx, actorId, input.brandId, "read", now);
    if (verified && verified.ownerId !== initial.ownerId) {
      if (!await brands.lockOwner(verified.ownerId)) return { error: "NOT_FOUND" };
      verified = await authorizeBrandActor(tx, actorId, input.brandId, "read", now);
    }
    if (!verified) return { error: "NOT_FOUND" };
    if (verified.role !== "owner") return { error: "FORBIDDEN" };
    const dao = new ApprovalPolicyDao(tx);
    const brand = await dao.brandGate(input.brandId);
    if (!brand || brand.status !== "active" || brand.frozenAt) return { error: "NOT_FOUND" };
    const eligible = await dao.eligibleMembersForBrands([input.brandId], now);
    const eligibleByUser = new Map(eligible.map((member) => [member.userId, member]));
    if (input.duties.some((duty) => !eligibleByUser.has(duty.userId))) return { error: "NOT_FOUND" };
    const saved = await dao.upsertPolicy({
      id: randomUUID(),
      brandId: input.brandId,
      dualControl: input.dualControl ? 1 : 0,
      updatedAt: now,
      updatedBy: actorId,
    });
    if (!saved) return { error: "INVALID_INPUT" };
    const duties = input.duties.map((duty) => ({
      id: randomUUID(),
      userId: duty.userId,
      factApprover: duty.factApprover ? 1 : 0,
      contentApprover: duty.contentApprover ? 1 : 0,
    })) as { id: string; userId: string; factApprover: 0 | 1; contentApprover: 0 | 1 }[];
    await dao.replaceDuties(input.brandId, duties, now);
    return {
      brandId: input.brandId,
      version: saved.version,
      dualControl: saved.dualControl === 1,
      role: "owner",
      canManage: true,
      duties: input.duties.map((duty) => {
        const member = eligibleByUser.get(duty.userId);
        return {
          userId: duty.userId,
          factApprover: duty.factApprover,
          contentApprover: duty.contentApprover,
          ...(member ? { name: member.name, email: member.email } : {}),
        };
      }),
      members: toMemberOptions(eligible),
    };
  });
}

async function recordDenial(
  db: DatabaseConnection,
  row: { brandId: string; versionId: string; kind: "fact" | "content"; reason: "separation" | "duty"; actorId: string; createdAt: string },
) {
  await db.transaction(async (tx) => {
    await new ApprovalPolicyDao(tx).insertAttempt({ id: randomUUID(), ...row });
  });
}

export async function decideApproval(
  db: DatabaseConnection,
  actorId: string,
  input: DecideApprovalInput,
  now = clock(),
): Promise<ApprovalDecision> {
  const scope = await openApprovalScope(db, actorId, input.brandId, input.kind);
  if ("error" in scope) return { error: "NOT_FOUND" };
  const dual = scope.dual;
  if (!dual && input.kind === "content") {
    const approved = await approveContent(db, actorId, {
      action: "approve-content",
      brandId: input.brandId,
      versionId: input.versionId,
      operationId: randomUUID(),
    }, () => now);
    if ("error" in approved) {
      if (approved.error === "FACT_INVALID" || approved.error === "INVALID_INPUT" || approved.error === "OPERATION_CONFLICT") {
        return { error: approved.error };
      }
      return { error: "NOT_FOUND" };
    }
    return {
      kind: "content",
      versionId: approved.versionId,
      approvalId: approved.approvalId,
      status: "approved",
      replayed: approved.replayed,
    };
  }

  const actorFactApprover = scope.actorIsOwner || (input.kind === "fact" && scope.matchingDuty);
  const actorContentApprover = scope.actorIsOwner || (input.kind === "content" && scope.matchingDuty);
  if (input.kind === "content") return decideContent(db, actorId, input, now, scope.brandOwnerId, actorFactApprover, actorContentApprover);
  return decideFact(db, actorId, input, now, scope.brandOwnerId, actorFactApprover, actorContentApprover);
}

async function decideContent(
  db: DatabaseConnection,
  actorId: string,
  input: DecideApprovalInput,
  now: string,
  ownerId: string,
  actorFactApprover: boolean,
  actorContentApprover: boolean,
): Promise<ApprovalDecision> {
  const dao = new ApprovalPolicyDao(db);
  const version = await dao.contentVersion(input.brandId, input.versionId);
  if (!version) return { error: "NOT_FOUND" };
  const historical = await dao.hasApproval(version.id);
  const decision = approveSeparated({
    dualControl: true,
    kind: "content",
    authorId: effectiveContentAuthorId(version, actorId),
    actorId,
    actorFactApprover,
    actorContentApprover,
    historicalSingleApproval: historical,
  });
  if (!decision.allowed) {
    await recordDenial(db, {
      brandId: input.brandId, versionId: version.id, kind: "content", reason: decision.reason, actorId, createdAt: now,
    });
    return denied(decision.reason, version.id);
  }
  if (version.status === "approved") {
    const existing = await dao.matchingApproval(version.id, versionFingerprint(version));
    if (!existing) return { error: "INVALID_INPUT" };
    return { kind: "content", versionId: version.id, approvalId: existing.id, status: "approved", replayed: true };
  }
  if (version.status !== "in_review") return { error: "INVALID_INPUT" };
  const factVersionIds = parseIds(version.factVersionIdsJson);
  if (factVersionIds.length === 0) return { error: "FACT_INVALID" };

  const gate = await withEligibleFacts(
    db,
    { ownerId, brandId: input.brandId },
    { factVersionIds, contentVersionId: version.id, stage: "review" },
    async (tx) => writeContentApproval(tx, actorId, input.brandId, version.id, ownerId, now),
    () => new Date(now),
  );
  if ("error" in gate) {
    if (gate.error === "factInvalid") return { error: "FACT_INVALID" };
    if (gate.error === "conflict") return { error: "OPERATION_CONFLICT" };
    return { error: "NOT_FOUND" };
  }
  if (!gate.data || !("approvalId" in gate.data)) {
    if (gate.data && "denied" in gate.data && gate.data.denied) return denied(gate.data.denied, version.id);
    return { error: "INVALID_INPUT" };
  }
  return { kind: "content", versionId: version.id, approvalId: gate.data.approvalId, status: "approved", replayed: false };
}

async function writeContentApproval(
  tx: TransactionConnection,
  actorId: string,
  brandId: string,
  versionId: string,
  ownerId: string,
  now: string,
): Promise<{ approvalId: string } | { denied: "separation" | "duty" } | null> {
  const dao = new ApprovalPolicyDao(tx);
  const current = await dao.contentVersion(brandId, versionId);
  if (!current || current.status !== "in_review") return null;
  const policy = await dao.policy(brandId);
  if (!policy || policy.dualControl !== 1) return null;
  const duty = actorId === ownerId ? null : await dao.duty(brandId, actorId);
  const decision = approveSeparated({
    dualControl: true,
    kind: "content",
    authorId: effectiveContentAuthorId(current, actorId),
    actorId,
    actorFactApprover: actorId === ownerId || duty?.factApprover === 1,
    actorContentApprover: actorId === ownerId || duty?.contentApprover === 1,
    historicalSingleApproval: await dao.hasApproval(current.id),
  });
  if (!decision.allowed) {
    await dao.insertAttempt({
      id: randomUUID(), brandId, versionId: current.id, kind: "content", reason: decision.reason, actorId, createdAt: now,
    });
    return { denied: decision.reason };
  }
  const fingerprint = versionFingerprint(current);
  const approvalId = randomUUID();
  const content = new ContentDao(tx);
  const imageUses = await activeImageUses(tx, ownerId, brandId, [current.id]);
  const currentContentImageIds = (() => {
    try {
      const parsed: unknown = JSON.parse(current.imageAssetIdsJson);
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  })();
  const snapshotJson = JSON.stringify(buildVersionSnapshot(
    {
      title: current.title,
      bodyMarkdown: current.bodyMarkdown,
      targetChannel: current.targetChannel,
      labelingProfileVersion: current.labelingProfileVersion,
      labelingProfileStatus: current.labelingProfileStatus,
      factVersionIdsJson: current.factVersionIdsJson,
      status: "approved",
    },
    [...currentContentImageIds, ...imageUses.map((use) => use.id)],
    fingerprint,
    now,
    approvalId,
  ));
  await content.insertApproval({
    id: approvalId,
    brandId,
    ownerId,
    contentVersionId: current.id,
    contentFingerprint: fingerprint,
    factVersionIdsJson: current.factVersionIdsJson,
    decision: "approved",
    actorId,
    createdAt: now,
    snapshotJson,
  });
  await content.updateContentVersionStatus(current.id, "approved", now);
  await content.markPackagesDoNotReuse(ownerId, current.id, fingerprint);
  return { approvalId };
}

async function decideFact(
  db: DatabaseConnection,
  actorId: string,
  input: DecideApprovalInput,
  now: string,
  ownerId: string,
  actorFactApprover: boolean,
  actorContentApprover: boolean,
): Promise<ApprovalDecision> {
  const dao = new ApprovalPolicyDao(db);
  const scope = { ownerId, brandId: input.brandId };
  const fact = await new FactDao(db, scope).version(input.versionId);
  if (!fact) return { error: "NOT_FOUND" };
  const policy = await dao.policy(input.brandId);
  const decision = approveSeparated({
    dualControl: policy?.dualControl === 1,
    kind: "fact",
    authorId: fact.authorId ?? fact.originalFragment?.authorId ?? ownerId,
    actorId,
    actorFactApprover,
    actorContentApprover,
    historicalSingleApproval: fact.state === "approved",
  });
  if (!decision.allowed) {
    await recordDenial(db, {
      brandId: input.brandId, versionId: fact.id, kind: "fact", reason: decision.reason, actorId, createdAt: now,
    });
    return denied(decision.reason, fact.id);
  }
  if (fact.state === "approved") {
    return { kind: "fact", versionId: fact.id, status: "approved", replayed: true };
  }
  if (fact.state !== "pending_confirmation") return { error: "INVALID_INPUT" };
  return db.transaction(async (tx) => {
    if (!await new BrandDao(tx).lockOwner(ownerId)) return { error: "NOT_FOUND" as const };
    const locked = new ApprovalPolicyDao(tx);
    const current = await new FactDao(tx, scope).version(fact.id);
    if (current?.state === "approved") return { kind: "fact" as const, versionId: fact.id, status: "approved" as const, replayed: true };
    if (!current || current.state !== "pending_confirmation" || current.revision !== fact.revision) return { error: "INVALID_INPUT" as const };
    const source = current.originalFragment;
    if (factGaps(current.fields, now.slice(0, 10), Boolean(source)).length > 0 ||
      (source && !await canReviewOriginalFragment(tx, scope, actorId, source.id, now))) {
      return { error: "INVALID_INPUT" as const };
    }
    const confirmed = await locked.confirmFact(input.brandId, fact.id, ownerId, actorId, now);
    if (!confirmed) return { error: "INVALID_INPUT" as const };
    return { kind: "fact" as const, versionId: fact.id, status: "approved" as const, replayed: false };
  });
}
