import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseConnection } from "../../lib/db/connection.ts";
import { lockLocalPresenceWrite, readLocalPresenceBrandAccess, resolveLocalPresenceScopes } from "./brand-access.ts";
import { storeFacts } from "./rules.ts";
import type { BrandStoreList, BrandStoreView, RecordStoreFactUseInput, RegisterBrandStoreInput, StoreFactUseView } from "./store-contracts.ts";
import { BrandStoreDao, type BrandStoreRecord, type StoreFactUseRecord } from "./store-dao.ts";

type Clock = () => string;
const systemClock: Clock = () => new Date().toISOString();

function toStoreView(row: BrandStoreRecord): BrandStoreView {
  return {
    id: row.id,
    brandId: row.brandId,
    name: row.name,
    serviceArea: row.serviceArea,
    createdAt: row.createdAt,
  };
}

function toUseView(row: StoreFactUseRecord): StoreFactUseView {
  return {
    id: row.id,
    storeId: row.storeId,
    serviceArea: row.serviceArea,
    usedOtherStore: false,
    recordedAt: row.recordedAt,
  };
}

export function brandStoresUnavailable(error: unknown) {
  const traceId = randomUUID();
  console.error("brand-stores-page-unavailable", {
    traceId,
    message: error instanceof Error ? error.message : "unknown",
  });
  return { error: "SERVICE_UNAVAILABLE" as const, traceId };
}

export async function listBrandStores(db: DatabaseConnection, actorId: string): Promise<BrandStoreList> {
  return db.transaction(async (tx) => {
    const scopes = (await resolveLocalPresenceScopes(tx, actorId)) ?? [];
    const brands = scopes.filter((scope) => scope.canWrite).map((scope) => ({ id: scope.brandId }));
    const readableBrandIds = scopes.map((scope) => scope.brandId);
    const dao = new BrandStoreDao(tx);
    const stores = await dao.storesForScopes(scopes);
    const uses = await dao.usesForScopedStores(stores);
    return { brands, readableBrandIds, stores: stores.map(toStoreView), uses: uses.map(toUseView) };
  });
}

export async function readBrandStoresForBrand(db: DatabaseConnection, actorId: string, brandId: string) {
  return db.transaction(async (tx) => {
    const scopes = await resolveLocalPresenceScopes(tx, actorId, brandId);
    if (!scopes) return { error: "NOT_FOUND" as const };
    const brands = scopes.filter((scope) => scope.canWrite).map((scope) => ({ id: scope.brandId }));
    const readableBrandIds = scopes.map((scope) => scope.brandId);
    const dao = new BrandStoreDao(tx);
    const stores = await dao.storesForScopes(scopes);
    const uses = await dao.usesForScopedStores(stores);
    return { brandId, brands, readableBrandIds, stores: stores.map(toStoreView), uses: uses.map(toUseView) };
  });
}

export async function readBrandStore(db: DatabaseConnection, actorId: string, storeId: string) {
  return db.transaction(async (tx) => {
    const dao = new BrandStoreDao(tx);
    const [store] = await dao.storesByAnyIds([storeId]);
    if (!store) return { error: "NOT_FOUND" as const };
    const access = await readLocalPresenceBrandAccess(tx, actorId, store.brandId);
    if (!access || store.ownerId !== access.ownerId) return { error: "NOT_FOUND" as const };
    const uses = await dao.usesForStores(access.ownerId, [store.id]);
    return { store: toStoreView(store), canWrite: access.canWrite, uses: uses.map(toUseView) };
  });
}

export async function registerBrandStore(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterBrandStoreInput,
  clock: Clock = systemClock,
): Promise<{ store: BrandStoreView } | { error: "NOT_FOUND" | "FORBIDDEN" }> {
  return db.transaction(async (tx) => {
    const access = await lockLocalPresenceWrite(tx, actorId, input.brandId);
    if ("error" in access) return access;
    const id = randomUUID();
    const createdAt = clock();
    const dao = new BrandStoreDao(tx);
    await dao.insertStores([{
      id,
      brandId: access.brandId,
      ownerId: access.ownerId,
      name: input.name,
      serviceArea: input.serviceArea,
      createdAt,
    }]);
    const [stored] = await dao.storesByIds(access.ownerId, [id]);
    if (!stored) throw new Error("brand-store-missing");
    return { store: toStoreView(stored) };
  });
}

export async function recordStoreFactUse(
  db: DatabaseConnection,
  actorId: string,
  storeId: string,
  input: RecordStoreFactUseInput,
  clock: Clock = systemClock,
): Promise<{ use: StoreFactUseView } | { error: "NOT_FOUND" | "FORBIDDEN" | "OTHER_STORE" }> {
  return db.transaction(async (tx) => {
    const dao = new BrandStoreDao(tx);
    const allSiblings = await dao.storesForAnyStoreBrand(storeId);
    const target = allSiblings.find((store) => store.id === storeId);
    if (!target) return { error: "NOT_FOUND" as const };
    const access = await lockLocalPresenceWrite(tx, actorId, target.brandId);
    if ("error" in access) return access;
    const siblings = allSiblings.filter((store) => store.ownerId === access.ownerId);
    const selected = siblings.find((store) => store.id === storeId);
    if (!selected) return { error: "NOT_FOUND" as const };
    const other = siblings.find((store) => store.id !== selected.id) ?? null;
    const facts = storeFacts({
      storeId: selected.id,
      serviceArea: selected.serviceArea,
      otherStoreArea: other?.serviceArea ?? null,
    });
    if (facts.usedOtherStore || facts.storeId !== selected.id || facts.serviceArea !== selected.serviceArea) {
      throw new Error("store-fact-mixed");
    }
    if (input.serviceArea !== facts.serviceArea) return { error: "OTHER_STORE" as const };
    const id = randomUUID();
    const recordedAt = clock();
    await dao.insertUses([{
      id,
      storeId: selected.id,
      ownerId: access.ownerId,
      serviceArea: facts.serviceArea,
      usedOtherStore: 0,
      recordedAt,
    }]);
    const [stored] = await dao.usesByIds(access.ownerId, [id]);
    if (!stored || stored.serviceArea !== facts.serviceArea) throw new Error("store-fact-missing");
    return { use: toUseView(stored) };
  });
}
