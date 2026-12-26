import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";

import { BrandDao } from "../../src/features/brands/dao.ts";
import { resolveContentVersionBrand } from "../../src/features/content/commands.ts";
import { resolveEvidenceDetailBrand } from "../../src/features/evidence/commands.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-12-26T08:00:00.000Z";
const fields = {
  name: "Brand A",
  description: "Isolated layout context test brand",
  website: "",
  aliases: [],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

function watchQueries(connection) {
  let count = 0;
  return {
    connection: {
      kind: connection.kind,
      query(sql, values) {
        count += 1;
        return connection.query(sql, values);
      },
    },
    get count() {
      return count;
    },
  };
}

async function seedUser(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)',
    [id, label, `${id}@example.invalid`],
  );
  return id;
}

async function seedFixture(db) {
  const ownerId = await seedUser(db, "Owner");
  const frozenOwnerId = await seedUser(db, "FrozenOwner");
  const memberId = await seedUser(db, "Member");
  const readOnlyId = await seedUser(db, "ReadOnly");
  const outsiderId = await seedUser(db, "Outsider");
  const adminId = await seedUser(db, "Admin");

  await queryWithParameters(
    db,
    "INSERT INTO platform_account_role (user_id, role, updated_at) VALUES (?, 'admin', ?)",
    [adminId, now],
  );

  const brandId = randomUUID();
  const frozenBrandId = randomUUID();
  const brands = new BrandDao(db);
  await brands.insertBrand(ownerId, brandId, now);
  await brands.insertVersion(brandId, 1, fields, now);
  await brands.insertBrand(frozenOwnerId, frozenBrandId, now);
  await brands.insertVersion(frozenBrandId, 1, { ...fields, name: "Frozen Brand" }, now);
  await queryWithParameters(
    db,
    "UPDATE brand SET frozen_at = ? WHERE id = ?",
    [now, frozenBrandId],
  );

  for (const targetBrandId of [brandId, frozenBrandId]) {
    await queryWithParameters(
      db,
      "INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at, revoked_at) VALUES (?, ?, ?, 'member', 1, NULL, ?, NULL)",
      [randomUUID(), memberId, targetBrandId, now],
    );
    await queryWithParameters(
      db,
      "INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at, revoked_at) VALUES (?, ?, ?, 'read_only', 1, NULL, ?, NULL)",
      [randomUUID(), readOnlyId, targetBrandId, now],
    );
  }

  const observationId = randomUUID();
  const frozenObservationId = randomUUID();
  const fp = createHash("sha256").update("detail-brand-context-fixture").digest("hex");
  for (const [obsId, targetBrandId, targetOwnerId] of [
    [observationId, brandId, ownerId],
    [frozenObservationId, frozenBrandId, frozenOwnerId],
  ]) {
    await queryWithParameters(
      db,
      `INSERT INTO answer_observation (
        id, brand_id, owner_id, source_mode, capture_method, question_text, answer_text, fingerprint,
        captured_at, region, language, requested_network_mode, entity_version, citation_set_state,
        evidence_state, created_at, target_region, observed_region, new_session, product_mode, network_trigger
      ) VALUES (?, ?, ?, 'consumer_ui', 'manual', 'q?', 'answer text', ?, ?, 'CN', 'zh-CN', 'unknown', 1, 'complete', 'complete', ?, 'CN', 'unknown', 'unknown', 'unknown', 'unknown')`,
      [obsId, targetBrandId, targetOwnerId, fp, now, now],
    );
  }

  async function seedContentVersion(targetBrandId, targetOwnerId) {
    const briefId = randomUUID();
    const briefVersionId = randomUUID();
    const batchId = randomUUID();
    const batchUnitId = randomUUID();
    const versionId = randomUUID();

    await queryWithParameters(
      db,
      "INSERT INTO content_brief (id, brand_id, owner_id, status, created_at, updated_at) VALUES (?, ?, ?, 'confirmed', ?, ?)",
      [briefId, targetBrandId, targetOwnerId, now, now],
    );
    await queryWithParameters(
      db,
      `INSERT INTO content_brief_version (
        id, brief_id, brand_id, revision, audience, target_gap, applicable_boundary, primary_page,
        conversion_action, template_kind, title_candidates_json, fact_version_ids_json, confirmed_at, created_at
      ) VALUES (?, ?, ?, 1, 'ops', 'gap', 'boundary', 'https://example.invalid', 'read', 'fact_faq', '["Title"]', '[]', ?, ?)`,
      [briefVersionId, briefId, targetBrandId, now, now],
    );
    await queryWithParameters(
      db,
      "INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at) VALUES (?, ?, ?, 'completed', ?, '{}', ?, ?)",
      [batchId, targetBrandId, targetOwnerId, randomUUID(), now, now],
    );
    await queryWithParameters(
      db,
      "INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, created_at, updated_at) VALUES (?, ?, ?, ?, 'succeeded', 1, ?, ?)",
      [batchUnitId, batchId, briefId, targetBrandId, now, now],
    );
    await queryWithParameters(
      db,
      `INSERT INTO content_version (
        id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id, template_kind,
        title, body_markdown, claims_json, status, fingerprint, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'fact_faq', 'Draft Title', 'Draft body', '[]', 'draft', ?, ?, ?)`,
      [versionId, targetBrandId, targetOwnerId, briefId, briefVersionId, batchUnitId, fp, now, now],
    );
    return versionId;
  }

  const versionId = await seedContentVersion(brandId, ownerId);
  const frozenVersionId = await seedContentVersion(frozenBrandId, frozenOwnerId);

  return {
    ownerId,
    memberId,
    readOnlyId,
    outsiderId,
    adminId,
    brandId,
    frozenBrandId,
    observationId,
    frozenObservationId,
    versionId,
    frozenVersionId,
  };
}

test("resolveEvidenceDetailBrand and resolveContentVersionBrand enforce viewer authorization and scope", async () => {
  const fixture = await testDatabase("sqlite");
  try {
    const db = fixture.connection;
    const data = await seedFixture(db);

    const obsPath = `/dashboard/monitoring/evidence/${data.observationId}`;
    const verPath = `/dashboard/content/versions/${data.versionId}`;

    // Non-matching paths return ignored without querying DB.
    const spy = watchQueries(db);
    assert.deepEqual(await resolveEvidenceDetailBrand(spy.connection, data.memberId, null), { status: "ignored" });
    assert.deepEqual(await resolveEvidenceDetailBrand(spy.connection, data.memberId, "/dashboard/optimization"), { status: "ignored" });
    assert.deepEqual(await resolveEvidenceDetailBrand(spy.connection, data.memberId, "/dashboard/monitoring/evidence/a/extra"), { status: "ignored" });
    assert.deepEqual(await resolveContentVersionBrand(spy.connection, data.memberId, null), { status: "ignored" });
    assert.deepEqual(await resolveContentVersionBrand(spy.connection, data.memberId, "/dashboard/content"), { status: "ignored" });
    assert.deepEqual(await resolveContentVersionBrand(spy.connection, data.memberId, `/dashboard/content/versions/${data.versionId}/variants`), { status: "ignored" });
    assert.equal(spy.count, 0);

    // Malformed encoding and non-existent IDs return unavailable (pre-stream 404).
    assert.deepEqual(await resolveEvidenceDetailBrand(db, data.memberId, "/dashboard/monitoring/evidence/%E0%A4%A"), { status: "unavailable" });
    assert.deepEqual(await resolveContentVersionBrand(db, data.memberId, "/dashboard/content/versions/%E0%A4%A"), { status: "unavailable" });
    assert.deepEqual(await resolveEvidenceDetailBrand(db, data.memberId, `/dashboard/monitoring/evidence/${randomUUID()}`), { status: "unavailable" });
    assert.deepEqual(await resolveContentVersionBrand(db, data.memberId, `/dashboard/content/versions/${randomUUID()}`), { status: "unavailable" });

    // Authorized member resolves active brand for both detail routes (stripping query string / trailing slash).
    assert.deepEqual(
      await resolveEvidenceDetailBrand(db, data.memberId, `${obsPath}/?from=run`),
      { status: "matched", pathname: obsPath, brandId: data.brandId },
    );
    assert.deepEqual(
      await resolveContentVersionBrand(db, data.memberId, `${verPath}?returnTo=/dashboard/content`),
      { status: "matched", pathname: verPath, brandId: data.brandId },
    );

    // Read-only member cannot open original answers, but can view content version context.
    assert.deepEqual(await resolveEvidenceDetailBrand(db, data.readOnlyId, obsPath), { status: "unavailable" });
    assert.deepEqual(
      await resolveContentVersionBrand(db, data.readOnlyId, verPath),
      { status: "matched", pathname: verPath, brandId: data.brandId },
    );

    // Outsider cannot resolve either detail route (pre-stream 404).
    assert.deepEqual(await resolveEvidenceDetailBrand(db, data.outsiderId, obsPath), { status: "unavailable" });
    assert.deepEqual(await resolveContentVersionBrand(db, data.outsiderId, verPath), { status: "unavailable" });

    // Cross-group platform admin resolves both detail routes (viewer scope only).
    assert.deepEqual(
      await resolveEvidenceDetailBrand(db, data.adminId, obsPath),
      { status: "matched", pathname: obsPath, brandId: data.brandId },
    );
    assert.deepEqual(
      await resolveContentVersionBrand(db, data.adminId, verPath),
      { status: "matched", pathname: verPath, brandId: data.brandId },
    );

    // Frozen brand never resolves resource brand context (pre-stream 404).
    assert.deepEqual(
      await resolveEvidenceDetailBrand(db, data.memberId, `/dashboard/monitoring/evidence/${data.frozenObservationId}`),
      { status: "unavailable" },
    );
    assert.deepEqual(
      await resolveContentVersionBrand(db, data.memberId, `/dashboard/content/versions/${data.frozenVersionId}`),
      { status: "unavailable" },
    );
    assert.deepEqual(
      await resolveEvidenceDetailBrand(db, data.adminId, `/dashboard/monitoring/evidence/${data.frozenObservationId}`),
      { status: "unavailable" },
    );
    assert.deepEqual(
      await resolveContentVersionBrand(db, data.adminId, `/dashboard/content/versions/${data.frozenVersionId}`),
      { status: "unavailable" },
    );

    // Transient database failure returns ignored so detail pages can render recovery UI instead of 404.
    const failingConnection = {
      kind: db.kind,
      async query() {
        throw new Error("simulated database outage");
      },
    };
    assert.deepEqual(await resolveEvidenceDetailBrand(failingConnection, data.memberId, obsPath), { status: "ignored" });
    assert.deepEqual(await resolveContentVersionBrand(failingConnection, data.memberId, verPath), { status: "ignored" });
  } finally {
    await fixture.cleanup();
  }
});
