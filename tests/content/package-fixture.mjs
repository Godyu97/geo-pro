import { randomUUID } from "node:crypto";
import { queryWithParameters } from "../../src/lib/db/connection.ts";

export async function seedContentVersionAndPackage(db, brandId, ownerId, now, kind = "formal") {
  const briefId = randomUUID();
  const briefVersionId = randomUUID();
  const batchId = randomUUID();
  const unitId = randomUUID();
  const versionId = randomUUID();
  const approvalId = randomUUID();
  const packageId = randomUUID();
  await queryWithParameters(
    db,
    "INSERT INTO content_brief (id, brand_id, owner_id, status, created_at, updated_at) VALUES (?, ?, ?, 'confirmed', ?, ?)",
    [briefId, brandId, ownerId, now, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_brief_version (
      id, brief_id, brand_id, revision, audience, target_gap, applicable_boundary,
      primary_page, conversion_action, template_kind, title_candidates_json, fact_version_ids_json, created_at
    ) VALUES (?, ?, ?, 1, 'a', 'g', 'b', 'p', 'c', 'fact_faq', '["t"]', '[]', ?)`,
    [briefVersionId, briefId, brandId, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_batch (id, brand_id, owner_id, status, operation_id, cost_ledger_json, created_at, updated_at)
     VALUES (?, ?, ?, 'completed', ?, '{}', ?, ?)`,
    [batchId, brandId, ownerId, randomUUID(), now, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_batch_unit (id, batch_id, brief_id, brand_id, status, attempt_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'succeeded', 1, ?, ?)`,
    [unitId, batchId, briefId, brandId, now, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_version (
      id, brand_id, owner_id, brief_id, brief_version_id, batch_unit_id, template_kind, title, body_markdown,
      claims_json, status, fingerprint, created_at, updated_at, target_channel, labeling_profile_version,
      labeling_profile_status, image_asset_ids_json, fact_version_ids_json
    ) VALUES (?, ?, ?, ?, ?, ?, 'fact_faq', '合成标题', '合成正文', '{}', 'approved', 'fp', ?, ?, 'primary_page', 'v1', 'verified', '[]', '[]')`,
    [versionId, brandId, ownerId, briefId, briefVersionId, unitId, now, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_approval (
      id, brand_id, owner_id, content_version_id, content_fingerprint, fact_version_ids_json, decision, actor_id, created_at
    ) VALUES (?, ?, ?, ?, 'fp', '[]', 'approved', ?, ?)`,
    [approvalId, brandId, ownerId, versionId, ownerId, now],
  );
  await queryWithParameters(
    db,
    `INSERT INTO content_delivery_package (
      id, brand_id, owner_id, content_version_id, approval_id, target_channel, kind,
      content_fingerprint, fact_version_ids_json, labeling_profile_version,
      do_not_reuse, non_publishable, manifest_json, files_json, package_fingerprint, created_at
    ) VALUES (?, ?, ?, ?, ?, 'primary_page', ?, 'fp', '[]', 'v1', 0, ?, '{}', '{}', 'pkg-fp', ?)`,
    [packageId, brandId, ownerId, versionId, approvalId, kind, kind === "review" ? 1 : 0, now],
  );
  return { versionId, packageId };
}
