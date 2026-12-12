import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection, TransactionConnection } from "../../lib/db/connection.ts";
import { BrandDao } from "../brands/dao.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { authorizeBrandActor, authorizeBrandViewer } from "../team-access/brand-scope.ts";
import { brandDutyAllows } from "../team-access/rules.ts";
import {
  publishChannelProfileSchema,
  type ChannelProfileError,
  type PublishChannelProfileInput,
} from "./contracts.ts";
import { ChannelProfileDao, type ChannelProfileVersionRow } from "./dao.ts";

type Failure = { error: ChannelProfileError };

function denied(error: ChannelProfileError): Failure {
  return { error };
}

async function lockProfileWriteOwner(
  transaction: TransactionConnection,
  actorId: string,
  brandId: string,
  now: string,
): Promise<{ ownerId: string } | Failure> {
  const brands = new BrandDao(transaction);
  const initial = await authorizeBrandActor(transaction, actorId, brandId, "write", now);
  if (!initial) {
    const read = await authorizeBrandActor(transaction, actorId, brandId, "read", now);
    return denied(read?.role === "read_only" ? "FORBIDDEN" : "NOT_FOUND");
  }
  if (!await brands.lockOwner(initial.ownerId)) return denied("NOT_FOUND");
  let verified = await authorizeBrandActor(transaction, actorId, brandId, "write", now);
  if (verified && verified.ownerId !== initial.ownerId) {
    if (!await brands.lockOwner(verified.ownerId)) return denied("NOT_FOUND");
    verified = await authorizeBrandActor(transaction, actorId, brandId, "write", now);
  }
  if (!verified) {
    const read = await authorizeBrandActor(transaction, actorId, brandId, "read", now);
    return denied(read?.role === "read_only" ? "FORBIDDEN" : "NOT_FOUND");
  }
  const brand = await brands.owned(verified.ownerId, brandId);
  if (!brand || brand.status !== "active") return denied("NOT_FOUND");
  return { ownerId: verified.ownerId };
}

export async function publishChannelProfile(
  db: DatabaseConnection,
  actorId: string,
  input: PublishChannelProfileInput,
  clock: () => string = () => new Date().toISOString(),
) {
  const parsed = publishChannelProfileSchema.safeParse(input);
  if (!parsed.success) return denied("INVALID_INPUT");
  const now = clock();
  return db.transaction(async (transaction) => {
    const access = await lockProfileWriteOwner(transaction, actorId, parsed.data.brandId, now);
    if ("error" in access) return access;
    const { ownerId } = access;
    const dao = new ChannelProfileDao(transaction);
    const current = await dao.findProfile(ownerId, parsed.data.brandId, parsed.data.channelKey);
    const profileId = current?.id ?? randomUUID();
    if (!current) {
      await dao.insertProfile({
        id: profileId,
        brandId: parsed.data.brandId,
        ownerId,
        channelKey: parsed.data.channelKey,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      await dao.touchProfile(ownerId, profileId, now);
    }
    const version: ChannelProfileVersionRow = {
      id: randomUUID(),
      profileId,
      brandId: parsed.data.brandId,
      ownerId,
      channelKey: parsed.data.channelKey,
      maxCharacters: parsed.data.maxCharacters,
      note: parsed.data.note,
      versionNumber: (current?.latest ?? 0) + 1,
      createdAt: now,
    };
    await dao.insertVersion(version);
    return { version };
  });
}

export async function listChannelProfiles(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
) {
  if (!brandIdSchema.safeParse(brandId).success) return denied("INVALID_INPUT");
  const scope = await authorizeBrandViewer(db, actorId, brandId, now);
  if (!scope) return denied("NOT_FOUND");
  const brand = await new BrandDao(db).owned(scope.ownerId, brandId);
  if (!brand) return denied("NOT_FOUND");
  const versions = await new ChannelProfileDao(db).listVersions(scope.ownerId, brandId);
  return {
    brandId,
    role: scope.role,
    readOnly: brand.status !== "active" || !scope.role || !brandDutyAllows(scope.role, "write"),
    versions,
  };
}
