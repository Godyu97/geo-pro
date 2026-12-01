import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { initialBrandFields } from "../../src/features/brands/contracts.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { questionEntryBrandUnavailable, readQuestionEntry } from "../../src/features/prompts/service.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-12-01T00:00:00.000Z";

async function addUser(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)',
    [id, label, `${id}@example.invalid`],
  );
  return id;
}

async function addBrand(db, ownerId, name) {
  const brandId = randomUUID();
  const brands = new BrandDao(db);
  await brands.insertBrand(ownerId, brandId, time);
  await brands.insertVersion(brandId, 1, {
    ...initialBrandFields,
    name,
    description: "合成品牌用于题集入口授权测试",
  }, time);
  return brandId;
}

async function addGrant(db, { userId, brandId, role }) {
  await queryWithParameters(
    db,
    `INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at, revoked_at)
     VALUES (?, ?, ?, ?, 1, NULL, ?, NULL)`,
    [randomUUID(), userId, brandId, role, time],
  );
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: question entry resolves default brand, validates requested brandId, and denies unauthorized access`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const db = fixture.connection;
      const [owner, member, readOnly, outsider] = await Promise.all([
        addUser(db, "Owner"),
        addUser(db, "Member"),
        addUser(db, "ReadOnly"),
        addUser(db, "Outsider"),
      ]);
      const primaryBrandId = await addBrand(db, owner, "主协作品牌");
      const memberOwnBrandId = await addBrand(db, member, "成员自有默认品牌");

      await addGrant(db, { userId: owner, brandId: primaryBrandId, role: "owner" });
      await addGrant(db, { userId: member, brandId: primaryBrandId, role: "member" });
      await addGrant(db, { userId: readOnly, brandId: primaryBrandId, role: "read_only" });

      assert.deepEqual(await readQuestionEntry(db, owner), { kind: "active", brandId: primaryBrandId });
      assert.deepEqual(await readQuestionEntry(db, member), { kind: "active", brandId: memberOwnBrandId });
      assert.deepEqual(await readQuestionEntry(db, member, primaryBrandId), { kind: "active", brandId: primaryBrandId });
      assert.deepEqual(await readQuestionEntry(db, readOnly, primaryBrandId), { kind: "active", brandId: primaryBrandId });

      assert.deepEqual(await readQuestionEntry(db, outsider), { kind: "no-brand" });
      assert.deepEqual(await readQuestionEntry(db, outsider, primaryBrandId), { kind: "not-found" });
      assert.deepEqual(await readQuestionEntry(db, owner, memberOwnBrandId), { kind: "not-found" });
      assert.deepEqual(await readQuestionEntry(db, member, randomUUID()), { kind: "not-found" });
      assert.deepEqual(await readQuestionEntry(db, member, "not-a-uuid"), { kind: "not-found" });
      assert.deepEqual(await readQuestionEntry(db, member, ""), { kind: "not-found" });

      const entry = "/dashboard/brands/questions";
      assert.equal(await questionEntryBrandUnavailable(db, member, null), false);
      assert.equal(await questionEntryBrandUnavailable(db, member, entry), false);
      assert.equal(await questionEntryBrandUnavailable(db, member, `${entry}?brandId=${primaryBrandId}`), false);
      assert.equal(await questionEntryBrandUnavailable(db, readOnly, `${entry}?brandId=${primaryBrandId}`), false);
      assert.equal(await questionEntryBrandUnavailable(db, outsider, `/dashboard/brands?brandId=${primaryBrandId}`), false);
      assert.equal(await questionEntryBrandUnavailable(db, outsider, `${entry}?brandId=${primaryBrandId}`), true);
      assert.equal(await questionEntryBrandUnavailable(db, outsider, `${entry}?brandId=not-a-uuid`), true);
      assert.equal(await questionEntryBrandUnavailable(db, member, `${entry}?brandId=${randomUUID()}`), true);
      assert.equal(await questionEntryBrandUnavailable(db, member, `${entry}?brandId=${primaryBrandId}&brandId=${primaryBrandId}`), true);
    } finally {
      await fixture.cleanup();
    }
  });
}
