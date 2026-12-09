import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { loadWorkspaceBrandContext } from "../../src/features/team-access/brand-scope.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-12-09T12:00:00.000Z";
const future = "2027-01-01T00:00:00.000Z";
const past = "2026-12-01T00:00:00.000Z";

async function addUser(db, id) {
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)',
    [id, "Switcher Test User", `${id}@example.invalid`],
  );
}

async function addBrand(db, ownerId, brandId, name, { status = "active", frozenAt = null } = {}) {
  await queryWithParameters(
    db,
    `INSERT INTO brand (id, owner_id, status, revision, entity_version, created_at, frozen_at)
     VALUES (?, ?, ?, 1, 1, ?, ?)`,
    [brandId, ownerId, status, past, frozenAt],
  );
  await queryWithParameters(
    db,
    `INSERT INTO brand_version (brand_id, version, name, content, created_at)
     VALUES (?, 1, ?, ?, ?)`,
    [brandId, name, JSON.stringify({ name }), past],
  );
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: loadWorkspaceBrandContext batches authorized brands without N+1 queries and excludes revoked/expired/unauthorized brands`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const db = fixture.connection;
      const actor = randomUUID();
      const colleague1 = randomUUID();
      const colleague2 = randomUUID();
      const colleague3 = randomUUID();
      const colleague4 = randomUUID();
      const colleague5 = randomUUID();
      const frozenOwner = randomUUID();
      const outsider = randomUUID();
      const agencyOrg = randomUUID();

      for (const userId of [
        actor, colleague1, colleague2, colleague3, colleague4, colleague5, frozenOwner, outsider,
      ]) {
        await addUser(db, userId);
      }

      await queryWithParameters(
        db,
        `INSERT INTO team_group (id, owner_user_id, kind, name, created_at) VALUES (?, ?, 'team', 'Agency Org', ?)`,
        [agencyOrg, actor, past],
      );
      await queryWithParameters(
        db,
        `INSERT INTO team_group_member (id, group_id, user_id, active, created_at) VALUES (?, ?, ?, 1, ?)`,
        [randomUUID(), agencyOrg, actor, past],
      );

      const ownBrand = randomUUID();
      const teamMemberBrand = randomUUID();
      const readOnlyBrand = randomUUID();
      const activeDelegatedBrand = randomUUID();
      const revokedDelegatedBrand = randomUUID();
      const expiredDelegatedBrand = randomUUID();
      const frozenBrand = randomUUID();
      const archivedBrand = randomUUID();
      const ungrantedBrand = randomUUID();

      await addBrand(db, actor, ownBrand, "Own Brand");
      await addBrand(db, colleague1, teamMemberBrand, "Team Member Brand");
      await addBrand(db, colleague2, readOnlyBrand, "ReadOnly Brand");
      await addBrand(db, colleague3, activeDelegatedBrand, "Active Delegated Brand");
      await addBrand(db, colleague4, revokedDelegatedBrand, "Revoked Delegated Brand");
      await addBrand(db, colleague5, expiredDelegatedBrand, "Expired Delegated Brand");
      await addBrand(db, frozenOwner, frozenBrand, "Frozen Brand", { frozenAt: past });
      await addBrand(db, actor, archivedBrand, "Archived Brand", { status: "archived" });
      await addBrand(db, outsider, ungrantedBrand, "Secret Ungranted Brand");

      await queryWithParameters(
        db,
        `INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at, revoked_at)
         VALUES (?, ?, ?, 'member', 1, NULL, ?, NULL),
                (?, ?, ?, 'read_only', 1, ?, ?, NULL),
                (?, ?, ?, 'member', 1, NULL, ?, NULL)`,
        [
          randomUUID(), actor, teamMemberBrand, past,
          randomUUID(), actor, readOnlyBrand, future, past,
          randomUUID(), actor, frozenBrand, past,
        ],
      );

      await queryWithParameters(
        db,
        `INSERT INTO brand_delegation (id, brand_id, organization_id, active, expires_at, scope, allowed_actions, created_at, expired_at)
         VALUES (?, ?, ?, 1, ?, 'monitoring', 'read,write', ?, NULL),
                (?, ?, ?, 0, ?, 'monitoring', 'read,download', ?, ?),
                (?, ?, ?, 1, ?, 'monitoring', 'read,write', ?, NULL)`,
        [
          randomUUID(), activeDelegatedBrand, agencyOrg, future, past,
          randomUUID(), revokedDelegatedBrand, agencyOrg, future, past, past,
          randomUUID(), expiredDelegatedBrand, agencyOrg, past, past,
        ],
      );

      let queryCount = 0;
      const countedDb = {
        kind: db.kind,
        async query(sql, params) {
          queryCount += 1;
          return db.query(sql, params);
        },
        transaction: db.transaction.bind(db),
      };

      const context = await loadWorkspaceBrandContext(countedDb, actor, now);
      assert.equal(queryCount, 2, "Expected exactly 2 batched SQL queries (accessibleBrands + brandScopes)");
      assert.equal(context.defaultBrandId, ownBrand);
      assert.deepEqual(
        context.brands,
        [
          { brandId: ownBrand, name: "Own Brand", role: "owner", delegated: false, isOwn: true },
          { brandId: readOnlyBrand, name: "ReadOnly Brand", role: "read_only", delegated: false, isOwn: false },
          { brandId: teamMemberBrand, name: "Team Member Brand", role: "member", delegated: false, isOwn: false },
          { brandId: activeDelegatedBrand, name: "Active Delegated Brand", role: "member", delegated: true, isOwn: false },
        ],
      );

      const outsiderContext = await loadWorkspaceBrandContext(db, outsider, now);
      assert.equal(outsiderContext.defaultBrandId, ungrantedBrand);
      assert.deepEqual(
        outsiderContext.brands.map((item) => item.brandId),
        [ungrantedBrand],
      );

      const zeroUser = randomUUID();
      await addUser(db, zeroUser);
      const zeroContext = await loadWorkspaceBrandContext(db, zeroUser, now);
      assert.deepEqual(zeroContext, { brands: [], defaultBrandId: null });
    } finally {
      await fixture.cleanup();
    }
  });
}
