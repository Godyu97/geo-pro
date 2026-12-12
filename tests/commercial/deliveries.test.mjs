import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  acceptDelivery,
  disputeDelivery,
  registerDeliveryState,
} from "../../src/features/commercial/delivery.ts";
import {
  deliveryAcceptInput,
  deliveryDisputeInput,
  deliveryErrors,
  deliveryHasPaymentClaim,
  deliveryRegistrationInput,
} from "../../src/features/commercial/delivery-contracts.ts";
import {
  acceptBrandDelivery,
  disputeBrandDelivery,
  listBrandDeliveries,
  loadDeliveryWorkspace,
  loadDeliveryWorkspaceForBrand,
  readBrandDelivery,
  registerBrandDelivery,
} from "../../src/features/commercial/delivery-commands.ts";
import { scopedWorkspaceBrandUnavailable } from "../../src/features/team-access/brand-scope.ts";
import {
  brandDeliveriesForBrandsQuery,
  brandDeliveriesQuery,
  brandDeliveryByIdQuery,
  brandDeliveryQuery,
} from "../../src/features/commercial/delivery-dao.ts";
import { safeReturnTo } from "../../src/lib/auth/return-to.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { seedContentVersionAndPackage } from "../content/package-fixture.mjs";
import { structure, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-23T06:00:00.000Z";
const later = "2026-11-23T07:00:00.000Z";
const nameA = "品牌甲交付名称合成";
const nameB = "品牌乙交付名称合成";
const factA = "品牌甲交付事实合成不可泄露";
const titleA = "北岸交付标题合成";
const titleB = "东岸交付标题合成";
const titleMember = "组内成员交付标题合成";
const secretTitle = "机密交付标题合成不可见";
const reasonA = "范围与约定不一致";
const secretReason = "机密争议原因合成不可见";

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

test("delivery transitions stay pending until accept or dispute and reject payment claims", async () => {
  assert.equal(deliveryErrors.FORBIDDEN, 403);
  assert.equal(deliveryErrors.CONFLICT, 409);
  assert.equal(deliveryErrors.NOT_FOUND, 404);
  assert.equal(safeReturnTo("/dashboard/commercial/deliveries"), "/dashboard/commercial/deliveries");
  const brandId = randomUUID();
  const snapshotId = randomUUID();
  const exportJobId = randomUUID();
  const opened = registerDeliveryState();
  assert.deepEqual(opened, { status: "pending", disputeReason: null });
  assert.deepEqual(acceptDelivery(opened), { ok: true, state: { status: "accepted", disputeReason: null } });
  const disputed = { status: "disputed", disputeReason: reasonA };
  assert.deepEqual(acceptDelivery(disputed), { ok: false, error: "CONFLICT" });
  assert.deepEqual(disputeDelivery(disputed, "另一原因"), { ok: false, error: "CONFLICT" });
  assert.equal(disputed.disputeReason, reasonA);
  assert.deepEqual(acceptDelivery({ status: "accepted", disputeReason: null }), { ok: false, error: "CONFLICT" });
  assert.deepEqual(disputeDelivery(opened, reasonA), { ok: true, state: { status: "disputed", disputeReason: reasonA } });

  const valid = { brandId, title: titleA };
  assert.deepEqual(deliveryRegistrationInput(valid), { input: valid });
  assert.deepEqual(
    deliveryRegistrationInput({ brandId, title: titleA, snapshotId, exportJobId }),
    { input: { brandId, title: titleA, snapshotId, exportJobId } },
  );
  assert.equal(deliveryRegistrationInput({ ...valid, snapshotId: "not-a-uuid" }).error, "INVALID_INPUT");
  assert.equal(deliveryRegistrationInput({ ...valid, exportJobId: "not-a-uuid" }).error, "INVALID_INPUT");
  assert.equal(deliveryRegistrationInput({ ...valid, paid: 1 }).error, "INVALID_INPUT");
  assert.equal(deliveryRegistrationInput({ ...valid, paymentReceived: true }).error, "INVALID_INPUT");
  assert.equal(deliveryRegistrationInput({ ...valid, collected: true }).error, "INVALID_INPUT");
  assert.equal(deliveryRegistrationInput({ ...valid, status: "accepted" }).error, "INVALID_INPUT");
  assert.equal(deliveryRegistrationInput({ ...valid, disputeReason: reasonA }).error, "INVALID_INPUT");
  assert.equal(deliveryDisputeInput({ reason: reasonA }).reason, reasonA);
  assert.equal(deliveryDisputeInput({ reason: reasonA, paid: true }).error, "INVALID_INPUT");
  assert.equal(deliveryDisputeInput({ reason: " " }).error, "INVALID_INPUT");
  assert.deepEqual(deliveryAcceptInput(null), { ok: true });
  assert.deepEqual(deliveryAcceptInput({}), { ok: true });
  assert.equal(deliveryAcceptInput({ paid: true }).error, "INVALID_INPUT");
  assert.equal(deliveryAcceptInput({ status: "accepted" }).error, "INVALID_INPUT");

  const zh = JSON.parse(await readFile(new URL("../../src/lib/i18n/messages/zh-CN.json", import.meta.url)));
  const en = JSON.parse(await readFile(new URL("../../src/lib/i18n/messages/en.json", import.meta.url)));
  assert.equal(zh.deliveries.statusPending, "待签收");
  assert.equal(zh.deliveries.statusAccepted, "已接受");
  assert.equal(zh.deliveries.statusDisputed, "争议中");
  assert.equal(en.deliveries.statusPending, "Awaiting acceptance");
  assert.equal(en.deliveries.statusAccepted, "Accepted");
  assert.equal(en.deliveries.statusDisputed, "Disputed");
  for (const catalog of [zh.deliveries, en.deliveries]) {
    assert.equal(/收款成功|payment received|paid successfully|payment successful/i.test(JSON.stringify(catalog)), false);
  }
  const query = brandDeliveriesQuery(brandId);
  assert.deepEqual(query.values, [brandId, 100]);
  assert.equal(query.sql.includes("brand_delivery"), true);
  assert.equal(query.sql.includes("owner_id = ?"), true);
  assert.equal(query.sql.includes("paid"), false);
  assert.equal(query.sql.includes("brand_version"), false);
  const one = brandDeliveryQuery(brandId, brandId);
  assert.equal(one.sql.includes("id = ? AND owner_id = ?"), true);
  const brandQuery = brandDeliveriesForBrandsQuery([brandId]);
  assert.deepEqual(brandQuery.values, [brandId, 100]);
  assert.equal(brandQuery.sql.includes("d.brand_id IN (?)"), true);
  const byId = brandDeliveryByIdQuery(brandId);
  assert.equal(byId.sql.includes("WHERE d.id = ?"), true);
});

function hidden(value, forbidden) {
  const text = JSON.stringify(value);
  for (const secret of forbidden) assert.equal(text.includes(String(secret)), false);
  return text;
}

function deliveryColumns(kind, snapshot) {
  if (kind === "postgresql") {
    return snapshot.columns
      .filter((column) => column.table_name === "brand_delivery")
      .map((column) => column.column_name)
      .sort()
      .join(",");
  }
  return snapshot.find((row) => row.name === "brand_delivery").sql;
}

async function addUser(db, id) {
  await queryWithParameters(db, 'INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)', [id, "交付夹具", `${id}@example.invalid`]);
}

async function addBrand(db, ownerId, id, name) {
  await queryWithParameters(db, `INSERT INTO brand (id, owner_id, status, revision, entity_version, created_at)
    VALUES (?, ?, 'active', 1, 1, ?)`, [id, ownerId, time]);
  await queryWithParameters(db, `INSERT INTO brand_version (brand_id, version, name, content, created_at)
    VALUES (?, 1, ?, ?, ?)`, [id, name, JSON.stringify({ fact: factA, name }), time]);
}

async function addGrant(db, { id = randomUUID(), userId, brandId, role, active = 1, expiresAt = null }) {
  await queryWithParameters(
    db,
    `INSERT INTO brand_member_grant (id, user_id, brand_id, role, active, expires_at, created_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
    [id, userId, brandId, role, active, expiresAt, time],
  );
  return id;
}

async function addSnapshot(db, { brandId, ownerId, track = "model_api", grade = "exploratory" }) {
  const retestId = randomUUID();
  const snapshotId = randomUUID();
  await queryWithParameters(
    db,
    `INSERT INTO report_retest (
      id, brand_id, owner_id, kind, status, intent, track, timezone, entity_version,
      before_run_id, after_run_id, publication_id, effective_at, operation_id,
      comparison_json, block_reason, created_at, updated_at
    ) VALUES (?, ?, ?, 'diagnostic', 'completed', 'diagnostic', ?, 'Asia/Shanghai', 1, NULL, NULL, NULL, NULL, ?, NULL, NULL, ?, ?)`,
    [retestId, brandId, ownerId, track, randomUUID(), time, time],
  );
  const jsonBytes = JSON.stringify({ schema_version: "report-v4", report_id: snapshotId, grade, intent: "diagnostic" });
  const htmlBytes = `<html><body><p>${grade}</p></body></html>`;
  await queryWithParameters(
    db,
    `INSERT INTO report_snapshot (
      id, brand_id, owner_id, retest_id, status, grade, intent, loop_completed, predecessor_id,
      entity_version, timezone, locale, source_missing, json_bytes, html_bytes, json_sha256, html_sha256,
      operation_id, created_at, html_object_id, json_object_id
    ) VALUES (?, ?, ?, ?, 'created', ?, 'diagnostic', 0, NULL, 1, 'Asia/Shanghai', 'zh-CN', 0, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
    [snapshotId, brandId, ownerId, retestId, grade, jsonBytes, htmlBytes, sha256(jsonBytes), sha256(htmlBytes), randomUUID(), time],
  );
  return { retestId, snapshotId };
}

async function addExportJob(db, { brandId, ownerId, status = "ready", title = "交付批次标题合成", packages = [],
  resultPackageIdsJson = JSON.stringify(packages.map(({ packageId }) => packageId)) }) {
  const jobId = randomUUID();
  const operationId = randomUUID();
  const versionIds = packages.map(({ versionId }) => versionId);
  const versionId = versionIds[0] ?? randomUUID();
  const selectionJson = JSON.stringify({ versionIds: [versionId], mode: "formal" });
  const preflightJson = JSON.stringify({
    items: [{ versionId, title, status: "approved", targetChannel: "primary_page", kind: "formal", eligible: true }],
    eligibleVersionIds: [versionId],
    checkedAt: time,
  });
  const chosenSubsetJson = JSON.stringify([versionId]);
  await queryWithParameters(
    db,
    `INSERT INTO content_export_job (
      id, brand_id, owner_id, operation_id, status, selection_json, preflight_json,
      chosen_subset_json, result_package_ids_json, error, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    [jobId, brandId, ownerId, operationId, status, selectionJson, preflightJson, chosenSubsetJson, resultPackageIdsJson, time, later],
  );
  return { jobId, operationId };
}

async function countOf(db, table) {
  const [row] = await queryWithParameters(db, `SELECT count(*) AS n FROM ${table}`, []);
  return Number(row.n);
}

function watch(db) {
  const sqls = [];
  return {
    sqls,
    connection: {
      kind: db.kind,
      query(sql, values) {
        sqls.push(sql);
        return db.query(sql, values);
      },
    },
  };
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: authorized members register deliveries linked to snapshots/export jobs, owners resolve, read_only is forbidden, outsider gets 404`, async () => {
    const fixture = await testDatabase(kind);
    const ddl = await testDatabase(kind, { ddl: true });
    try {
      const db = fixture.connection;
      assert.deepEqual(await structure(db), await structure(ddl.connection));
      const columns = deliveryColumns(db.kind, await structure(db));
      assert.match(columns, /title/);
      assert.match(columns, /snapshot_id/);
      assert.match(columns, /export_job_id/);
      assert.match(columns, /dispute_reason/);
      assert.equal(columns.includes("paid"), false);
      assert.equal(columns.includes("payment"), false);
      assert.equal(columns.includes("collected"), false);

      const ownerA = randomUUID();
      const memberA = randomUUID();
      const readOnlyA = randomUUID();
      const ownerB = randomUUID();
      const outsider = randomUUID();
      const brandA = randomUUID();
      const brandB = randomUUID();
      const frozen = randomUUID();
      await addUser(db, ownerA);
      await addUser(db, memberA);
      await addUser(db, readOnlyA);
      await addUser(db, ownerB);
      await addUser(db, outsider);
      await addBrand(db, ownerA, frozen, "冻结品牌交付名称合成");
      await queryWithParameters(db, `UPDATE brand SET frozen_at = ? WHERE id = ?`, [time, frozen]);
      await addBrand(db, ownerA, brandA, nameA);
      await addBrand(db, ownerB, brandB, nameB);
      await addGrant(db, { userId: ownerA, brandId: brandA, role: "owner" });
      const memberGrantId = await addGrant(db, { userId: memberA, brandId: brandA, role: "member" });
      await addGrant(db, { userId: readOnlyA, brandId: brandA, role: "read_only" });

      const snapA = await addSnapshot(db, { brandId: brandA, ownerId: ownerA, track: "model_api", grade: "exploratory" });
      const snapB = await addSnapshot(db, { brandId: brandB, ownerId: ownerB, track: "consumer_ui", grade: "incomparable" });
      const formal = await seedContentVersionAndPackage(db, brandA, ownerA, time);
      const secondFormal = await seedContentVersionAndPackage(db, brandA, ownerA, time);
      const review = await seedContentVersionAndPackage(db, brandA, ownerA, time, "review");
      const otherFormal = await seedContentVersionAndPackage(db, brandB, ownerB, time);
      const sameBrand = { brandId: brandA, ownerId: ownerA };
      const jobA = await addExportJob(db, { ...sameBrand, title: "内容交付批甲", packages: [formal, secondFormal] });
      const jobB = await addExportJob(db, { brandId: brandB, ownerId: ownerB, packages: [otherFormal] });
      const ineligibleJobs = await Promise.all([
        addExportJob(db, { ...sameBrand, status: "queued", packages: [formal] }),
        addExportJob(db, { ...sameBrand, packages: [review] }),
        addExportJob(db, { ...sameBrand, packages: [formal, review] }),
        addExportJob(db, { ...sameBrand, packages: [formal, otherFormal] }),
        addExportJob(db, { ...sameBrand, packages: [formal, { ...formal, packageId: randomUUID() }] }),
        addExportJob(db, { ...sameBrand, packages: [formal, formal] }),
        addExportJob(db, { ...sameBrand }),
        addExportJob(db, { ...sameBrand, resultPackageIdsJson: "bad json" }),
      ]);

      assert.equal(deliveryRegistrationInput({ brandId: brandA, title: titleA, paid: true }).error, "INVALID_INPUT");
      assert.equal(await countOf(db, "brand_delivery"), 0);

      // read_only gets 403 FORBIDDEN on register; outsider gets 404 NOT_FOUND
      assert.deepEqual(await registerBrandDelivery(db, readOnlyA, { brandId: brandA, title: titleA }, time), { error: "FORBIDDEN" });
      assert.deepEqual(await registerBrandDelivery(db, outsider, { brandId: brandA, title: titleA }, time), { error: "NOT_FOUND" });
      // cross-brand snapshot/exportJob or non-ready exportJob is rejected with NOT_FOUND
      assert.deepEqual(
        await registerBrandDelivery(db, memberA, { brandId: brandA, title: titleA, snapshotId: snapB.snapshotId }, time),
        { error: "NOT_FOUND" },
      );
      assert.deepEqual(
        await registerBrandDelivery(db, memberA, { brandId: brandA, title: titleA, exportJobId: jobB.jobId }, time),
        { error: "NOT_FOUND" },
      );
      for (const { jobId } of ineligibleJobs) {
        assert.deepEqual(
          await registerBrandDelivery(db, memberA, { brandId: brandA, title: titleA, exportJobId: jobId }, time),
          { error: "NOT_FOUND" },
        );
      }
      assert.equal(await countOf(db, "brand_delivery"), 0);

      // member registers delivery linked to snapshot + exportJob of brandA
      const memberCreated = await registerBrandDelivery(
        db,
        memberA,
        { brandId: brandA, title: titleMember, snapshotId: snapA.snapshotId, exportJobId: jobA.jobId },
        time,
      );
      assert.equal(memberCreated.delivery.status, "pending");
      assert.equal(memberCreated.delivery.snapshotId, snapA.snapshotId);
      assert.equal(memberCreated.delivery.exportJobId, jobA.jobId);
      assert.equal(memberCreated.delivery.snapshot?.track, "model_api");
      assert.equal(memberCreated.delivery.exportJob?.operationId, jobA.operationId);
      assert.equal(memberCreated.delivery.exportJob?.packageCount, 2);
      assert.equal(memberCreated.delivery.exportJob?.title, "内容交付批甲");

      // read_only cannot accept or dispute (403 FORBIDDEN), outsider gets 404 NOT_FOUND
      assert.deepEqual(await acceptBrandDelivery(db, readOnlyA, memberCreated.delivery.id, later), { error: "FORBIDDEN" });
      assert.deepEqual(await disputeBrandDelivery(db, readOnlyA, memberCreated.delivery.id, reasonA, later), { error: "FORBIDDEN" });
      assert.deepEqual(await acceptBrandDelivery(db, outsider, memberCreated.delivery.id, later), { error: "NOT_FOUND" });
      assert.deepEqual(await disputeBrandDelivery(db, outsider, memberCreated.delivery.id, reasonA, later), { error: "NOT_FOUND" });

      // owner reads and accepts the member-registered delivery
      const ownerWorkspace = await loadDeliveryWorkspace(db, ownerA, later);
      assert.equal(ownerWorkspace.deliveries.length, 1);
      assert.equal(ownerWorkspace.deliveries[0].id, memberCreated.delivery.id);
      assert.equal(ownerWorkspace.snapshots.length, 1);
      assert.deepEqual(ownerWorkspace.exportJobs.map(({ id }) => id), [jobA.jobId]);
      assert.equal(ownerWorkspace.writableBrandIds.includes(brandA), true);

      const acceptedWatch = watch(db);
      const accepted = await acceptBrandDelivery(acceptedWatch.connection, ownerA, memberCreated.delivery.id, later);
      assert.equal(acceptedWatch.sqls.filter((sql) => sql.includes("UPDATE brand_delivery")).length, 1);
      assert.equal(accepted.delivery.status, "accepted");
      assert.equal(accepted.delivery.disputeReason, null);
      assert.equal(accepted.delivery.snapshot?.id, snapA.snapshotId);
      assert.equal(accepted.delivery.exportJob?.id, jobA.jobId);
      assert.equal(deliveryHasPaymentClaim(accepted.delivery), false);
      assert.equal(/paid|paymentReceived|collected/.test(JSON.stringify(accepted)), false);
      const repeatAccept = await acceptBrandDelivery(db, ownerA, memberCreated.delivery.id, later);
      assert.equal(repeatAccept.error, "CONFLICT");

      // owner registers unlinked delivery, member disputes it, and subsequent accept is blocked
      const pending = await registerBrandDelivery(db, ownerA, { brandId: brandA, title: titleB }, later);
      assert.equal(pending.delivery.status, "pending");
      assert.equal(pending.delivery.snapshotId, null);
      assert.equal(pending.delivery.exportJobId, null);
      const disputedWatch = watch(db);
      const disputed = await disputeBrandDelivery(disputedWatch.connection, memberA, pending.delivery.id, reasonA, later);
      assert.equal(disputedWatch.sqls.filter((sql) => sql.includes("UPDATE")).length, 1);
      assert.equal(disputed.delivery.status, "disputed");
      assert.equal(disputed.delivery.disputeReason, reasonA);
      const blockedWatch = watch(db);
      const blocked = await acceptBrandDelivery(blockedWatch.connection, ownerA, pending.delivery.id, later);
      assert.deepEqual(blocked, { error: "CONFLICT" });
      assert.equal(blockedWatch.sqls.some((sql) => sql.includes("UPDATE")), false);
      hidden(blocked, [titleB, reasonA, secretTitle, secretReason]);
      const overwrite = await disputeBrandDelivery(db, ownerA, pending.delivery.id, secretReason, later);
      assert.equal(overwrite.error, "CONFLICT");

      // read_only workspace sees deliveries & brandNames, but writableBrandIds/brands/snapshots/exportJobs are empty
      const readOnlyWorkspace = await loadDeliveryWorkspace(db, readOnlyA, later);
      assert.equal(readOnlyWorkspace.brands.length, 0);
      assert.equal(readOnlyWorkspace.writableBrandIds.length, 0);
      assert.equal(readOnlyWorkspace.snapshots.length, 0);
      assert.equal(readOnlyWorkspace.exportJobs.length, 0);
      assert.equal(readOnlyWorkspace.brandNames[brandA], nameA);
      assert.equal(readOnlyWorkspace.deliveries.length, 2);
      hidden(readOnlyWorkspace, [secretTitle, secretReason, nameB, factA]);

      // revoked member loses read and write access immediately
      await queryWithParameters(db, `UPDATE brand_member_grant SET active = 0, revoked_at = ? WHERE id = ?`, [later, memberGrantId]);
      assert.deepEqual(await registerBrandDelivery(db, memberA, { brandId: brandA, title: titleA }, later), { error: "NOT_FOUND" });
      assert.deepEqual(await readBrandDelivery(db, memberA, memberCreated.delivery.id, later), { error: "NOT_FOUND" });
      assert.equal((await loadDeliveryWorkspace(db, memberA, later)).deliveries.length, 0);
      assert.equal(await loadDeliveryWorkspaceForBrand(db, memberA, brandA, later), null);

      // single-brand scoped workspace filters deliveries, brands, snapshots, and export jobs; rejects unauthorized/invalid
      const multiMember = randomUUID();
      await addUser(db, multiMember);
      await addGrant(db, { userId: ownerB, brandId: brandB, role: "owner" });
      await addGrant(db, { userId: multiMember, brandId: brandA, role: "member" });
      await addGrant(db, { userId: multiMember, brandId: brandB, role: "read_only" });
      const secret = await registerBrandDelivery(db, ownerB, { brandId: brandB, title: secretTitle }, time);
      const secretDispute = await disputeBrandDelivery(db, ownerB, secret.delivery.id, secretReason);
      assert.equal(secretDispute.delivery.status, "disputed");
      assert.equal(await countOf(db, "brand_delivery"), 3);

      const scopedA = await loadDeliveryWorkspaceForBrand(db, multiMember, brandA, later);
      assert.equal(scopedA?.brands.length, 1);
      assert.equal(scopedA?.brands[0].id, brandA);
      assert.equal(scopedA?.brands[0].name, nameA);
      assert.deepEqual(scopedA?.writableBrandIds, [brandA]);
      assert.equal(scopedA?.brandNames[brandA], nameA);
      assert.equal(scopedA?.deliveries.length, 2);
      assert.equal(scopedA?.deliveries.every((item) => item.brandId === brandA), true);
      assert.equal(scopedA?.snapshots.length, 1);
      assert.equal(scopedA?.snapshots.every((item) => item.brandId === brandA), true);
      assert.equal(scopedA?.exportJobs.length, 1);
      assert.equal(scopedA?.exportJobs.every((item) => item.brandId === brandA), true);
      hidden(scopedA, [factA, secretTitle, secretReason, nameB, brandB]);

      const scopedB = await loadDeliveryWorkspaceForBrand(db, multiMember, brandB, later);
      assert.equal(scopedB?.brands.length, 0);
      assert.deepEqual(scopedB?.writableBrandIds, []);
      assert.equal(scopedB?.brandNames[brandB], nameB);
      assert.equal(scopedB?.deliveries.length, 1);
      assert.equal(scopedB?.deliveries[0].brandId, brandB);
      assert.equal(scopedB?.snapshots.length, 0);
      assert.equal(scopedB?.exportJobs.length, 0);
      hidden(scopedB, [factA, nameA, brandA, titleA, titleB, titleMember]);

      assert.equal(await loadDeliveryWorkspaceForBrand(db, ownerA, brandB, later), null);
      assert.equal(await loadDeliveryWorkspaceForBrand(db, outsider, brandA, later), null);
      assert.equal(await loadDeliveryWorkspaceForBrand(db, ownerA, frozen, later), null);
      assert.equal(await loadDeliveryWorkspaceForBrand(db, ownerA, "not-a-uuid", later), null);

      // layout 404 precheck across commercial & scoped settings paths
      for (const route of [
        "/dashboard/commercial/deliveries",
        "/dashboard/commercial/orders",
        "/dashboard/commercial/entitlements",
        "/dashboard/settings/approval-policy",
        "/dashboard/reports/shares",
      ]) {
        assert.equal(await scopedWorkspaceBrandUnavailable(db, outsider, route, later), false);
        assert.equal(await scopedWorkspaceBrandUnavailable(db, multiMember, `${route}?brandId=${brandA}`, later), false);
        assert.equal(await scopedWorkspaceBrandUnavailable(db, multiMember, `${route}?brandId=${brandB}`, later), false);
        assert.equal(await scopedWorkspaceBrandUnavailable(db, outsider, `${route}?brandId=${brandA}`, later), true);
        assert.equal(await scopedWorkspaceBrandUnavailable(db, ownerA, `${route}?brandId=not-a-uuid`, later), true);
        assert.equal(await scopedWorkspaceBrandUnavailable(db, ownerA, `${route}?brandId=${brandA}&brandId=${brandA}`, later), true);
        assert.equal(await scopedWorkspaceBrandUnavailable(db, ownerA, `${route}?brandId=${frozen}`, later), true);
      }

      const admin = randomUUID();
      await addUser(db, admin);
      await queryWithParameters(db, `INSERT INTO platform_account_role (user_id, role, updated_at) VALUES (?, 'admin', ?)`, [admin, time]);
      const adminWorkspace = await loadDeliveryWorkspaceForBrand(db, admin, brandA, later);
      assert.deepEqual(adminWorkspace, {
        deliveries: scopedA.deliveries,
        brands: [],
        writableBrandIds: [],
        brandNames: { [brandA]: nameA },
        snapshots: [],
        exportJobs: [],
      });
      assert.deepEqual((await loadDeliveryWorkspace(db, admin, later)).deliveries, []);
      assert.equal(await loadDeliveryWorkspaceForBrand(db, admin, frozen, later), null);
      assert.equal(await scopedWorkspaceBrandUnavailable(db, admin, `/dashboard/commercial/deliveries?brandId=${brandA}`, later), false);
      assert.equal(await scopedWorkspaceBrandUnavailable(db, admin, `/dashboard/commercial/orders?brandId=${brandA}`, later), true);
      assert.deepEqual(await registerBrandDelivery(db, admin, { brandId: brandA, title: titleA }, later), { error: "NOT_FOUND" });
      assert.deepEqual(await acceptBrandDelivery(db, admin, pending.delivery.id, later), { error: "NOT_FOUND" });
      assert.deepEqual(await disputeBrandDelivery(db, admin, pending.delivery.id, reasonA, later), { error: "NOT_FOUND" });

      // foreign / frozen brands are isolated
      const foreignBrand = await registerBrandDelivery(db, ownerA, { brandId: brandB, title: secretTitle }, time);
      assert.equal(foreignBrand.error, "NOT_FOUND");
      const frozenBrand = await registerBrandDelivery(db, ownerA, { brandId: frozen, title: titleA }, time);
      assert.equal(frozenBrand.error, "NOT_FOUND");

      const missed = await readBrandDelivery(db, ownerA, secret.delivery.id);
      assert.deepEqual(missed, { error: "NOT_FOUND" });
      hidden(missed, [secretTitle, secretReason, nameB, factA]);
      const foreignAccept = await acceptBrandDelivery(db, ownerA, secret.delivery.id);
      assert.deepEqual(foreignAccept, { error: "NOT_FOUND" });
      hidden(foreignAccept, [secretTitle, secretReason]);
      const seen = await readBrandDelivery(db, ownerA, memberCreated.delivery.id);
      assert.equal(seen.delivery.status, "accepted");
      assert.equal(deliveryHasPaymentClaim(seen.delivery), false);

      const listed = watch(db);
      const own = await listBrandDeliveries(listed.connection, ownerA);
      assert.equal(listed.sqls.length <= 3, true);
      assert.deepEqual(own.deliveries.map((delivery) => delivery.status), ["disputed", "accepted"]);
      hidden(own, [secretTitle, secretReason, factA, nameB]);
      const other = await listBrandDeliveries(db, ownerB);
      assert.equal(other.deliveries.length, 1);
      assert.equal(other.deliveries[0].title, secretTitle);
      hidden(other, [titleA, titleB, titleMember, reasonA, nameA, factA]);

      const workspaceWatch = watch(db);
      const workspace = await loadDeliveryWorkspace(workspaceWatch.connection, ownerA);
      assert.equal(workspaceWatch.sqls.length, 6);
      assert.equal(workspaceWatch.sqls.filter((sql) => sql.includes("brand_delivery")).length, 1);
      assert.equal(workspace.brands[0].name, nameA);
      hidden(workspace, [factA, secretTitle, secretReason, nameB]);

      await assert.rejects(
        () => queryWithParameters(db, `INSERT INTO brand_delivery
          (id, brand_id, owner_id, title, status, dispute_reason, created_at)
          VALUES (?, ?, ?, ?, 'paid', NULL, ?)`, [randomUUID(), brandA, ownerA, titleA, time]),
        /CHECK|check|constraint/i,
      );
      await assert.rejects(
        () => queryWithParameters(db, `INSERT INTO brand_delivery
          (id, brand_id, owner_id, title, status, dispute_reason, created_at)
          VALUES (?, ?, ?, ?, 'pending', ?, ?)`, [randomUUID(), brandA, ownerA, titleA, reasonA, time]),
        /CHECK|check|constraint/i,
      );
      await assert.rejects(
        () => queryWithParameters(db, `INSERT INTO brand_delivery
          (id, brand_id, owner_id, title, status, dispute_reason, created_at)
          VALUES (?, ?, ?, ?, 'disputed', NULL, ?)`, [randomUUID(), brandA, ownerA, titleA, time]),
        /CHECK|check|constraint/i,
      );
      await assert.rejects(
        () => queryWithParameters(db, `UPDATE brand_delivery SET status = 'accepted' WHERE id = ?`, [pending.delivery.id]),
        /CHECK|check|constraint/i,
      );

      for (let index = 0; index < 24; index += 1) {
        await queryWithParameters(db, `INSERT INTO brand_delivery
          (id, brand_id, owner_id, title, status, dispute_reason, created_at)
          VALUES (?, ?, ?, ?, 'pending', NULL, ?)`, [randomUUID(), brandA, ownerA, `批量交付${index}`, time]);
      }
      const scale = watch(db);
      const scaled = await listBrandDeliveries(scale.connection, ownerA);
      assert.equal(scale.sqls.length <= 3, true);
      assert.equal(scaled.deliveries.length, 26);
      hidden(scaled, [secretTitle, secretReason]);
      if (db.kind === "postgresql") await db.query("ANALYZE brand_delivery");
      const planFor = async (sql, values) => db.kind === "postgresql"
        ? db.transaction(async (tx) => {
          await tx.query("SET LOCAL enable_seqscan = off");
          return JSON.stringify(await queryWithParameters(tx, `EXPLAIN (COSTS OFF) ${sql}`, values));
        })
        : JSON.stringify(await queryWithParameters(db, `EXPLAIN QUERY PLAN ${sql}`, values));

      const ownerListQuery = brandDeliveriesQuery(ownerA);
      assert.match(await planFor(ownerListQuery.sql, ownerListQuery.values), /brand_delivery_owner_idx/);
      const brandListQuery = brandDeliveriesForBrandsQuery([brandA]);
      assert.match(await planFor(brandListQuery.sql, brandListQuery.values), /brand_delivery_brand_idx/);
      const schemaText = JSON.stringify(await structure(db));
      assert.match(schemaText, /brand_delivery_owner_idx/);
      assert.match(schemaText, /brand_delivery_brand_idx/);
      assert.match(schemaText, /brand_delivery_snapshot_idx/);
      assert.match(schemaText, /brand_delivery_export_job_idx/);
    } finally {
      await fixture.cleanup();
      await ddl.cleanup();
    }
  });
}
