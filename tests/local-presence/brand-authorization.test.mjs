import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { initialBrandFields } from "../../src/features/brands/contracts.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  localPresenceBrandUnavailable,
  readLocalPresenceBrandAccess,
} from "../../src/features/local-presence/brand-access.ts";
import {
  listLocalObservations,
  readLocalObservation,
  readLocalObservationsForBrand,
  registerLocalObservation,
} from "../../src/features/local-presence/commands.ts";
import {
  listMediaReviews,
  readMediaReview,
  readMediaReviewsForBrand,
  recordMediaReview,
} from "../../src/features/local-presence/media-commands.ts";
import {
  listBrandStores,
  readBrandStore,
  readBrandStoresForBrand,
  recordStoreFactUse,
  registerBrandStore,
} from "../../src/features/local-presence/store-commands.ts";
import { TeamAccessDao } from "../../src/features/team-access/dao.ts";
import { changePlatformRole, ensureGroupMembership, ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-29T09:00:00.000Z";
const approvedClaim = "标准服务时效 24 小时响应";

function clockFrom(start) {
  let step = 0;
  return () => new Date(Date.parse(start) + step++ * 60_000).toISOString();
}

async function account(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

async function insertApprovedFact(db, brandId, ownerId, claim) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO brand_fact_version
      (brand_id, id, fact_id, version, entity_version, paste_id, revision, state, content, created_at, confirmed_by, confirmed_at, revoked_at)
     VALUES (?, ?, ?, 1, 1, NULL, 1, 'approved', ?, ?, ?, ?, NULL)`,
    [brandId, id, id, JSON.stringify({ claim }), time, ownerId, time],
  );
  return id;
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: brand stores, local observations and media reviews enforce group brand authorization`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const db = fixture.connection;
      const [owner, member, readOnly, admin, outsider] = await Promise.all([
        account(db, "Owner"),
        account(db, "Member"),
        account(db, "ReadOnly"),
        account(db, "Admin"),
        account(db, "Outsider"),
      ]);
      const brandId = randomUUID();
      const memberBrandId = randomUUID();
      const brands = new BrandDao(db);
      await brands.insertBrand(owner, brandId, time);
      await brands.insertBrand(member, memberBrandId, time);
      await brands.insertVersion(brandId, 1, {
        ...initialBrandFields,
        name: "组内协作主品牌",
        description: "用于门店、本地观察与图文核对授权校验。",
      }, time);
      await brands.insertVersion(memberBrandId, 1, {
        ...initialBrandFields,
        name: "成员自有品牌",
        description: "用于多品牌范围隔离校验。",
      }, time);

      const groupId = await ensurePersonalGroup(db, owner, "Owner Group", time);
      await queryWithParameters(
        db,
        "INSERT INTO brand_group (brand_id, group_id, created_at) VALUES (?, ?, ?)",
        [brandId, groupId, time],
      );
      await ensureGroupMembership(db, groupId, member, time);
      await ensureGroupMembership(db, groupId, readOnly, time);

      const team = new TeamAccessDao(db);
      await team.insertGrant({ id: randomUUID(), userId: owner, brandId, role: "owner", expiresAt: null, createdAt: time });
      const memberGrantId = randomUUID();
      await team.insertGrant({ id: memberGrantId, userId: member, brandId, role: "member", expiresAt: null, createdAt: time });
      await team.insertGrant({ id: randomUUID(), userId: readOnly, brandId, role: "read_only", expiresAt: null, createdAt: time });

      const promoted = await changePlatformRole(db, {
        action: "grant",
        operatorId: admin,
        userId: admin,
        reason: "initial-setup",
      });
      assert.equal(promoted.status, "allowed");

      const factId = await insertApprovedFact(db, brandId, owner, approvedClaim);
      const memberFactId = await insertApprovedFact(db, memberBrandId, member, "自有品牌价格 199");
      const clock = clockFrom(time);

      // Member creates stores, store check, local observation (blank sampledCity), and media review on owner's brand.
      const storeWest = await registerBrandStore(db, member, { brandId, name: "西湖门店", serviceArea: "西湖区" }, clock);
      assert.equal(storeWest.store.brandId, brandId);
      assert.equal(storeWest.store.serviceArea, "西湖区");

      const storeEast = await registerBrandStore(db, member, { brandId, name: "钱江门店", serviceArea: "上城区" }, clock);
      assert.equal(storeEast.store.brandId, brandId);

      assert.deepEqual(
        await recordStoreFactUse(db, member, storeWest.store.id, { serviceArea: "上城区" }, clock),
        { error: "OTHER_STORE" },
      );
      const storeUse = await recordStoreFactUse(db, member, storeWest.store.id, { serviceArea: "西湖区" }, clock);
      assert.equal(storeUse.use.storeId, storeWest.store.id);
      assert.equal(storeUse.use.usedOtherStore, false);

      const observation = await registerLocalObservation(db, member, {
        brandId,
        targetCity: "杭州",
        sampledCity: null,
      }, clock);
      assert.equal(observation.observation.brandId, brandId);
      assert.equal(observation.observation.targetCity, "杭州");
      assert.equal(observation.observation.sampledCity, null);
      assert.equal(observation.observation.actualStatus, "unknown");
      assert.equal(observation.observation.ranked, false);
      assert.equal(observation.observation.claimedLocalUsers, false);

      const review = await recordMediaReview(db, member, {
        brandId,
        kind: "image",
        shownValue: "错误时效 1 小时",
        factVersionId: factId,
        presentedAsCustomerProof: false,
      }, clock);
      assert.equal(review.review.brandId, brandId);
      assert.equal(review.review.deliver, false);
      assert.equal(review.review.reason, "fact_mismatch");

      // Member also writes to their own brand to test multi-brand batching across distinct owners.
      const ownStore = await registerBrandStore(db, member, { brandId: memberBrandId, name: "自有门店", serviceArea: "滨江区" }, clock);
      const ownUse = await recordStoreFactUse(db, member, ownStore.store.id, { serviceArea: "滨江区" }, clock);
      assert.equal(ownUse.use.storeId, ownStore.store.id);
      await registerLocalObservation(db, member, { brandId: memberBrandId, targetCity: "宁波", sampledCity: "宁波" }, clock);
      await recordMediaReview(db, member, {
        brandId: memberBrandId,
        kind: "script",
        shownValue: "自有品牌价格 199",
        factVersionId: memberFactId,
        presentedAsCustomerProof: false,
      }, clock);

      // Owner reads back records written by member.
      const ownerStores = await readBrandStoresForBrand(db, owner, brandId);
      assert.equal(ownerStores.stores.length, 2);
      assert.equal(ownerStores.uses.length, 1);
      const ownerObs = await readLocalObservationsForBrand(db, owner, brandId);
      assert.equal(ownerObs.observations.length, 1);
      assert.equal(ownerObs.observations[0].id, observation.observation.id);
      const ownerMedia = await readMediaReviewsForBrand(db, owner, brandId);
      assert.equal(ownerMedia.reviews.length, 1);
      assert.equal(ownerMedia.reviews[0].id, review.review.id);

      // Member sees both brands in default list and only selected brand when scoped.
      const memberAllStores = await listBrandStores(db, member);
      assert.equal(memberAllStores.stores.length, 3);
      assert.equal(memberAllStores.uses.length, 2);
      assert.deepEqual(memberAllStores.readableBrandIds.sort(), [brandId, memberBrandId].sort());
      const memberAllObs = await listLocalObservations(db, member);
      assert.equal(memberAllObs.observations.length, 2);
      const memberAllMedia = await listMediaReviews(db, member);
      assert.equal(memberAllMedia.reviews.length, 2);

      // read_only can read everything for brandId, sees brands: [], and gets FORBIDDEN on every write.
      const roStores = await listBrandStores(db, readOnly);
      assert.deepEqual(roStores.brands, []);
      assert.deepEqual(roStores.readableBrandIds, [brandId]);
      assert.equal(roStores.stores.length, 2);
      assert.equal(roStores.uses.length, 1);
      assert.equal((await readBrandStoresForBrand(db, readOnly, brandId)).stores.length, 2);
      const roStoreDetail = await readBrandStore(db, readOnly, storeWest.store.id);
      assert.equal(roStoreDetail.canWrite, false);
      assert.equal(roStoreDetail.uses.length, 1);

      const roObs = await listLocalObservations(db, readOnly);
      assert.deepEqual(roObs.brands, []);
      assert.deepEqual(roObs.readableBrandIds, [brandId]);
      assert.equal(roObs.observations.length, 1);
      assert.equal((await readLocalObservationsForBrand(db, readOnly, brandId)).observations.length, 1);
      assert.equal((await readLocalObservation(db, readOnly, observation.observation.id)).canWrite, false);

      const roMedia = await listMediaReviews(db, readOnly);
      assert.deepEqual(roMedia.brands, []);
      assert.deepEqual(roMedia.readableBrandIds, [brandId]);
      assert.equal(roMedia.reviews.length, 1);
      assert.equal((await readMediaReviewsForBrand(db, readOnly, brandId)).reviews.length, 1);
      assert.equal((await readMediaReview(db, readOnly, review.review.id)).canWrite, false);

      assert.deepEqual(
        await registerBrandStore(db, readOnly, { brandId, name: "只读门店", serviceArea: "拱墅区" }, clock),
        { error: "FORBIDDEN" },
      );
      assert.deepEqual(
        await recordStoreFactUse(db, readOnly, storeWest.store.id, { serviceArea: "西湖区" }, clock),
        { error: "FORBIDDEN" },
      );
      assert.deepEqual(
        await registerLocalObservation(db, readOnly, { brandId, targetCity: "杭州", sampledCity: null }, clock),
        { error: "FORBIDDEN" },
      );
      assert.deepEqual(
        await recordMediaReview(db, readOnly, {
          brandId,
          kind: "image",
          shownValue: approvedClaim,
          factVersionId: factId,
          presentedAsCustomerProof: false,
        }, clock),
        { error: "FORBIDDEN" },
      );

      // Platform admin can read brand-scoped data but receives FORBIDDEN on writes without a brand write grant.
      assert.deepEqual(await readLocalPresenceBrandAccess(db, admin, brandId), { brandId, ownerId: owner, canWrite: false });
      const adminStores = await readBrandStoresForBrand(db, admin, brandId);
      assert.deepEqual(adminStores.brands, []);
      assert.deepEqual(adminStores.readableBrandIds, [brandId]);
      assert.equal(adminStores.stores.length, 2);
      assert.equal((await readLocalObservationsForBrand(db, admin, brandId)).observations.length, 1);
      assert.equal((await readMediaReviewsForBrand(db, admin, brandId)).reviews.length, 1);
      assert.deepEqual(
        await registerBrandStore(db, admin, { brandId, name: "管理员门店", serviceArea: "西湖区" }, clock),
        { error: "FORBIDDEN" },
      );

      // Outsider receives NOT_FOUND everywhere and layout helper blocks ?brandId=...
      assert.equal(await readLocalPresenceBrandAccess(db, outsider, brandId), null);
      for (const route of [
        `/dashboard/brands/industry-packs?brandId=${brandId}`,
        `/dashboard/brands/stores?brandId=${brandId}`,
        `/dashboard/brands/local-observations?brandId=${brandId}`,
        `/dashboard/content/media-reviews?brandId=${brandId}`,
      ]) {
        assert.equal(await localPresenceBrandUnavailable(db, outsider, route), true);
        assert.equal(await localPresenceBrandUnavailable(db, member, route), false);
        assert.equal(await localPresenceBrandUnavailable(db, readOnly, route), false);
        assert.equal(await localPresenceBrandUnavailable(db, admin, route), false);
      }
      assert.deepEqual(await readBrandStoresForBrand(db, outsider, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(await readBrandStore(db, outsider, storeWest.store.id), { error: "NOT_FOUND" });
      assert.deepEqual(await readLocalObservationsForBrand(db, outsider, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(await readLocalObservation(db, outsider, observation.observation.id), { error: "NOT_FOUND" });
      assert.deepEqual(await readMediaReviewsForBrand(db, outsider, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(await readMediaReview(db, outsider, review.review.id), { error: "NOT_FOUND" });
      assert.deepEqual(
        await registerBrandStore(db, outsider, { brandId, name: "越权门店", serviceArea: "西湖区" }, clock),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(
        await recordStoreFactUse(db, outsider, storeWest.store.id, { serviceArea: "西湖区" }, clock),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(
        await registerLocalObservation(db, outsider, { brandId, targetCity: "杭州", sampledCity: null }, clock),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(
        await recordMediaReview(db, outsider, {
          brandId,
          kind: "image",
          shownValue: approvedClaim,
          factVersionId: factId,
          presentedAsCustomerProof: false,
        }, clock),
        { error: "NOT_FOUND" },
      );

      // Revoking member's grant immediately drops access.
      assert.equal(await team.revoke(memberGrantId, "2026-11-29T10:00:00.000Z"), true);
      assert.deepEqual(await readBrandStoresForBrand(db, member, brandId), { error: "NOT_FOUND" });
      assert.deepEqual(
        await registerLocalObservation(db, member, { brandId, targetCity: "杭州", sampledCity: null }, clock),
        { error: "NOT_FOUND" },
      );
      assert.equal(await localPresenceBrandUnavailable(db, member, `/dashboard/content/media-reviews?brandId=${brandId}`), true);

      const industryPacksPath = `/dashboard/brands/industry-packs?brandId=${brandId}`;
      assert.equal(await localPresenceBrandUnavailable(db, member, industryPacksPath), true);
      const currentBrand = await brands.owned(owner, brandId);
      assert.ok(currentBrand);
      assert.ok(await brands.updateBrand(owner, currentBrand, "archived", currentBrand.entityVersion));
      assert.ok(await readLocalPresenceBrandAccess(db, owner, brandId));
      assert.equal(await localPresenceBrandUnavailable(db, owner, industryPacksPath), true);
      assert.equal(await localPresenceBrandUnavailable(db, admin, industryPacksPath), true);
    } finally {
      await fixture.cleanup();
    }
  });
}
