import "server-only";

import { randomUUID } from "node:crypto";
import { getConnection } from "@/lib/db/connection";
import { authorizeBrandOwner } from "../team-access/brand-scope";
import { BrandDao } from "./dao";

export function brandUnavailable() {
  const traceId = randomUUID();
  console.error("brand-store-unavailable", { traceId });
  return { unavailable: true, traceId } as const;
}

export async function readBrandData<T>(read: (dao: BrandDao) => Promise<T>) {
  try {
    return { data: await read(new BrandDao(getConnection())) };
  } catch {
    return brandUnavailable();
  }
}

export async function readNewBrandWorkspace(ownerId: string) {
  return readBrandData(async (dao) => {
    const active = await dao.active(ownerId);
    if (active) return { active, draft: null, policy: null };
    return { active, draft: await dao.draft(ownerId, "new"), policy: await dao.currentRetentionPolicy() };
  });
}

export async function readDeletionPreview(actorId: string, brandId: string) {
  return readBrandData(async (dao) => {
    const scope = await authorizeBrandOwner(dao.connectionForWrite(), actorId, brandId);
    if (!scope) return null;
    return dao.deletionImpact(scope.ownerId, brandId);
  });
}

export async function readDeletionRecovery(actorId: string, brandId: string) {
  return readBrandData(async (dao) => {
    const scope = await authorizeBrandOwner(dao.connectionForWrite(), actorId, brandId, { allowFrozen: true });
    if (!scope) return null;
    return dao.deletionState(scope.ownerId, brandId);
  });
}
