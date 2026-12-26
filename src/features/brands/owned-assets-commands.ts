import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { DatabaseConnection, QueryConnection } from "../../lib/db/connection.ts";
import { authorizeBrandActor, authorizeBrandViewer, type BrandScope } from "../team-access/brand-scope.ts";
import { BrandDao } from "./dao.ts";
import {
  normalizeOwnedAssetTarget,
  type CreateOwnedAssetInput,
  type OwnedAssetCommand,
  type OwnedAssetError,
  type OwnedAssetRecord,
  type RevokeOwnedAssetInput,
} from "./owned-assets-contracts.ts";
import { BrandOwnedAssetDao } from "./owned-assets-dao.ts";

type Clock = () => string;
type Failure = { error: OwnedAssetError };
type Result = { asset: OwnedAssetRecord; replayed: boolean } | Failure;

const systemClock: Clock = () => new Date().toISOString();
const credentialPattern = /password|passwd|session[_-]?token|cookie|authorization/i;

async function authorizeOwnedAssetWrite(
  connection: QueryConnection, actorId: string, brandId: string, now: string,
): Promise<BrandScope | Failure> {
  const write = await authorizeBrandActor(connection, actorId, brandId, "write", now);
  if (write) return write;
  const viewer = await authorizeBrandViewer(connection, actorId, brandId, now);
  return { error: viewer ? "FORBIDDEN" : "NOT_FOUND" };
}

export async function listBrandOwnedAssets(
  db: DatabaseConnection, actorId: string, brandId: string, now = systemClock(),
) {
  const viewer = await authorizeBrandViewer(db, actorId, brandId, now);
  if (!viewer) return { error: "NOT_FOUND" as const };
  const [write, assets] = await Promise.all([
    authorizeBrandActor(db, actorId, brandId, "write", now),
    new BrandOwnedAssetDao(db).listByBrand(brandId),
  ]);
  return { brandId, canWrite: Boolean(write), assets };
}

async function changeAsset(
  db: DatabaseConnection, actorId: string, brandId: string, input: OwnedAssetCommand, clock: Clock,
): Promise<Result> {
  const fingerprint = createHash("sha256").update(JSON.stringify({ brandId, ...input })).digest("hex");
  return db.transaction(async (tx): Promise<Result> => {
    // Share the brand lifecycle lock with archive and freeze, then recheck the grant.
    const initial = await authorizeOwnedAssetWrite(tx, actorId, brandId, clock());
    if ("error" in initial) return initial;
    if (!await new BrandDao(tx).lockOwner(initial.ownerId)) return { error: "NOT_FOUND" };
    const now = clock();
    const access = await authorizeOwnedAssetWrite(tx, actorId, brandId, now);
    if ("error" in access) return access;
    if (access.ownerId !== initial.ownerId) return { error: "NOT_FOUND" };

    const dao = new BrandOwnedAssetDao(tx);
    const previous = await dao.operationRecord(actorId, input.operationId);
    if (previous) {
      if (previous.fingerprint !== fingerprint) return { error: "OPERATION_CONFLICT" };
      const asset = await dao.findById(brandId, previous.assetId);
      return asset ? { asset, replayed: true } : { error: "NOT_FOUND" };
    }

    let asset: OwnedAssetRecord;
    if (input.action === "create") {
      const { recordType, rawUrl, platformName, proofNote } = input;
      if ([rawUrl, platformName, proofNote].some((value) => credentialPattern.test(value))) {
        return { error: "INVALID_INPUT" };
      }
      const normalized = normalizeOwnedAssetTarget(recordType, rawUrl);
      if (!normalized.ok) return { error: normalized.error };
      asset = {
        id: randomUUID(), brandId, ownerId: access.ownerId, recordType, rawUrl,
        normalizedTarget: normalized.normalizedTarget, platformName, proofNote,
        status: "active", createdBy: actorId, createdAt: now,
        revokedBy: null, revokedAt: null, revokeReason: null,
      };
      if (!await dao.insert(asset)) return { error: "DUPLICATE_ACTIVE_ASSET" };
    } else {
      const reason = input.reason?.trim() || null;
      if (reason && credentialPattern.test(reason)) return { error: "INVALID_INPUT" };
      const revoked = await dao.revoke({
        brandId, assetId: input.assetId, revokedBy: actorId, revokedAt: now, revokeReason: reason,
      });
      if (!revoked) {
        const exists = await dao.findById(brandId, input.assetId);
        return { error: exists ? "ALREADY_REVOKED" : "NOT_FOUND" };
      }
      asset = revoked;
    }
    await dao.recordOperation(actorId, input.operationId, fingerprint, asset.id, now, brandId);
    return { asset, replayed: false };
  });
}

export function registerBrandOwnedAsset(
  db: DatabaseConnection, actorId: string, brandId: string, input: CreateOwnedAssetInput, clock: Clock = systemClock,
) {
  return changeAsset(db, actorId, brandId, input, clock);
}

export function revokeBrandOwnedAsset(
  db: DatabaseConnection, actorId: string, brandId: string, input: RevokeOwnedAssetInput, clock: Clock = systemClock,
) {
  return changeAsset(db, actorId, brandId, input, clock);
}
