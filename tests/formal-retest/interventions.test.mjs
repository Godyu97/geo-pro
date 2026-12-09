import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import {
  approveContent,
  confirmBrief,
  generateBatch,
  markPublicationRemoved,
  saveBriefDraft,
  submitManualEvidence,
  submitPublication,
  submitReview,
} from "../../src/features/content/commands.ts";
import {
  createInterventionBatch,
  getInterventionBatch,
  listInterventionBatches,
  listVerifiedInterventionPublications,
  registerInterventionPage,
} from "../../src/features/formal-retest/intervention-commands.ts";
import {
  createInterventionBatchSchema,
  interventionBatchErrors,
  registerInterventionPageSchema,
} from "../../src/features/formal-retest/intervention-contracts.ts";
import {
  interventionBatchListQuery,
  interventionBatchPageListQuery,
} from "../../src/features/formal-retest/intervention-dao.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { migrateThrough, structure, testDatabase } from "../maintenance/helpers.mjs";

const time = "2026-11-22T08:00:00.000Z";
const t1 = "2026-11-01T00:00:00.000Z";
const t2 = "2026-11-02T08:30:00.000Z";
const t3 = "2026-11-03T00:00:00.000Z";
const keyA = "https://owner.example/secret-page-a";
const keyB = "https://owner.example/secret-page-b";
const keyC = "https://owner.example/secret-page-c";

test("intervention input rejects a planned date and keeps an empty verification", () => {
  assert.equal(interventionBatchErrors.NOT_FOUND, 404);
  const brandId = "3160d7dc-1cae-4d26-8ce4-fd2b886c8192";
  assert.equal(createInterventionBatchSchema.safeParse({
    brandId,
    effectiveAt: t3,
    effectiveOn: "2026-11-22",
  }).success, false);
  assert.equal(createInterventionBatchSchema.safeParse({ brandId }).success, true);
  assert.equal(registerInterventionPageSchema.safeParse({
    pageKey: ` ${keyA} `,
    verifiedAt: t3,
    plannedOn: "2026-12-01",
  }).success, false);
  assert.equal(registerInterventionPageSchema.safeParse({
    pageKey: keyA,
    verifiedAt: "2026-11-03",
  }).success, false);
  const parsed = registerInterventionPageSchema.safeParse({ pageKey: ` ${keyA} `, verifiedAt: null });
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.pageKey, keyA);
  assert.equal(parsed.data.verifiedAt, null);

  assert.equal(registerInterventionPageSchema.safeParse({ publicationId: brandId }).success, true);
  assert.equal(registerInterventionPageSchema.safeParse({
    pageKey: ` ${keyA} `,
    verifiedAt: t3,
    publicationId: brandId,
  }).success, true);
  assert.equal(registerInterventionPageSchema.safeParse({ pageKey: " ", publicationId: brandId }).success, false);
  assert.equal(registerInterventionPageSchema.safeParse({ pageKey: keyA }).success, false);
  assert.equal(registerInterventionPageSchema.safeParse({ verifiedAt: null }).success, false);
});

test("intervention copy states that a missing verification leaves the batch ineffective", async () => {
  const zhCN = JSON.parse(await readFile(new URL("../../src/lib/i18n/messages/zh-CN.json", import.meta.url)));
  const en = JSON.parse(await readFile(new URL("../../src/lib/i18n/messages/en.json", import.meta.url)));
  assert.match(zhCN.interventionBatches.description, /未生效/);
  assert.match(zhCN.interventionBatches.description, /不抓取/);
  assert.match(zhCN.interventionBatches.pendingLine, /为空/);
  assert.match(en.interventionBatches.description, /ineffective/i);
  assert.match(en.interventionBatches.description, /does not fetch/i);
  assert.equal(zhCN.interventionBatches.effectiveLine.includes("{time}"), true);
  assert.equal(en.interventionBatches.effectiveLine.includes("{time}"), true);
  assert.equal(zhCN.reports.openInterventions.length > 0, true);
  assert.equal(en.reports.openInterventions.length > 0, true);
  assert.equal(zhCN.interventionBatches.openPublication.length > 0, true);
  assert.equal(en.interventionBatches.openPublication.length > 0, true);
});

function watch(db) {
  const captured = [];
  const wrap = (target) => ({
    kind: target.kind,
    query(sql, values) {
      captured.push({ sql, values });
      return target.query(sql, values);
    },
    transaction: target.transaction
      ? (work) => target.transaction((tx) => work(wrap(tx)))
      : undefined,
    savepoint: target.savepoint
      ? (work) => target.savepoint((inner) => work(wrap(inner)))
      : undefined,
  });
  return { captured, connection: wrap(db) };
}

function clockFrom(stamps) {
  let index = 0;
  return () => stamps[Math.min(index++, stamps.length - 1)];
}

function isSelect(sql, table) {
  return /^\s*select/i.test(sql) && new RegExp(`\\b${table}\\b`, "i").test(sql);
}

async function account(db) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, "Intervention owner", `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  return id;
}

async function pageCount(db, batchId) {
  const [row] = await queryWithParameters(
    db,
    `SELECT COUNT(*) AS "count" FROM intervention_batch_page WHERE batch_id = ?`,
    [batchId],
  );
  return Number(row.count);
}

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: the latest verification is the effective point and a missing page keeps the batch pending`, async () => {
    const fixture = await testDatabase(kind);
    try {
      const ddl = await testDatabase(kind, { ddl: true });
      try {
        const db = fixture.connection;
        assert.deepEqual(await structure(db), await structure(ddl.connection));
        const defined = JSON.stringify(await structure(db));
        assert.match(defined, /intervention_batch_owner_idx/);
        assert.match(defined, /intervention_batch_page_key_uidx/);
        assert.match(defined, /intervention_batch_state_check/);
        assert.match(defined, /intervention_batch_page_state_check/);
        if (db.kind === "postgresql") assert.match(defined, /intervention_batch_page_batch_fk/);
        else assert.match(defined, /FOREIGN KEY \(`batch_id`\) REFERENCES `intervention_batch`/);
        if (db.kind === "postgresql") assert.match(defined, /intervention_batch_page_publication_fk/);
        else assert.match(defined, /FOREIGN KEY \(`publication_id`\) REFERENCES `content_publication`/);

        const [owner, outsider] = await Promise.all([account(db), account(db)]);
        const brand = randomUUID();
        const otherBrand = randomUUID();
        const brands = new BrandDao(db);
        await brands.insertBrand(owner, brand, time);
        await brands.insertBrand(outsider, otherBrand, time);
        const clock = clockFrom([
          "2026-11-22T08:00:00.000Z",
          "2026-11-22T08:01:00.000Z",
          "2026-11-22T08:02:00.000Z",
          "2026-11-22T08:03:00.000Z",
          "2026-11-22T08:04:00.000Z",
          "2026-11-22T08:05:00.000Z",
          "2026-11-22T08:06:00.000Z",
          "2026-11-22T08:07:00.000Z",
          "2026-11-22T08:08:00.000Z",
        ]);

        const hidden = await createInterventionBatch(db, outsider, { brandId: brand }, clock);
        assert.deepEqual(hidden, { error: "NOT_FOUND" });
        assert.equal(JSON.stringify(hidden).includes("secret-page"), false);

        const createWatch = watch(db);
        const created = await createInterventionBatch(createWatch.connection, owner, { brandId: brand }, clock);
        assert.equal(created.batch.status, "pending");
        assert.equal(created.batch.effectiveAt, null);
        assert.deepEqual(created.batch.pages, []);
        assert.equal(createWatch.captured.some((item) => /formal_observation|formal_checkpoint/.test(item.sql)), false);
        const inserted = createWatch.captured.find((item) => /insert into intervention_batch\b/i.test(item.sql));
        assert.equal(inserted.values[3], "pending");
        assert.equal(inserted.values[4], null);

        const empty = await createInterventionBatch(db, owner, { brandId: brand }, clock);
        assert.equal(empty.batch.status, "pending");
        assert.equal(empty.batch.effectiveAt, null);
        assert.equal(empty.batch.pages.length, 0);
        await assert.rejects(
          () => queryWithParameters(
            db,
            `UPDATE intervention_batch SET status = 'effective', effective_at = NULL, updated_at = ? WHERE id = ?`,
            [time, empty.batch.id],
          ),
          /CHECK|check constraint/i,
        );
        await assert.rejects(
          () => queryWithParameters(
            db,
            `UPDATE intervention_batch SET status = 'pending', effective_at = ?, updated_at = ? WHERE id = ?`,
            ["2026-12-01T00:00:00.000Z", time, empty.batch.id],
          ),
          /CHECK|check constraint/i,
        );
        const stillEmpty = await getInterventionBatch(db, owner, empty.batch.id);
        assert.equal(stillEmpty.batch.status, "pending");
        assert.equal(stillEmpty.batch.effectiveAt, null);

        const first = await registerInterventionPage(db, owner, created.batch.id, { pageKey: keyB, verifiedAt: t2 }, clock);
        assert.equal(first.batch.status, "effective");
        assert.equal(first.batch.effectiveAt, t2);
        assert.equal(first.batch.pages.length, 1);
        const pageId = first.batch.pages[0].id;
        const updated = await registerInterventionPage(db, owner, created.batch.id, { pageKey: keyB, verifiedAt: t3 }, clock);
        assert.equal(updated.batch.pages.length, 1);
        assert.equal(updated.batch.pages[0].id, pageId);
        assert.equal(updated.batch.effectiveAt, t3);
        assert.equal(await pageCount(db, created.batch.id), 1);

        const earlier = await registerInterventionPage(db, owner, created.batch.id, { pageKey: keyC, verifiedAt: t1 }, clock);
        assert.equal(earlier.batch.effectiveAt, t3);
        assert.notEqual(earlier.batch.effectiveAt, earlier.batch.updatedAt);

        const third = watch(db);
        const complete = await registerInterventionPage(
          third.connection,
          owner,
          created.batch.id,
          { pageKey: keyA, verifiedAt: t2 },
          clock,
        );
        assert.equal(complete.batch.status, "effective");
        assert.equal(complete.batch.effectiveAt, t3);
        assert.notEqual(complete.batch.effectiveAt, complete.batch.updatedAt);
        assert.equal(complete.batch.pages.length, 3);
        assert.deepEqual(
          complete.batch.pages.map((page) => page.verifiedAt).sort(),
          [t1, t2, t3].sort(),
        );
        const pageSelects = third.captured.filter((item) => isSelect(item.sql, "intervention_batch_page"));
        assert.equal(pageSelects.length, 1);
        assert.deepEqual(pageSelects[0].values, [created.batch.id, owner]);
        const updates = third.captured.filter((item) => /^\s*update\s+intervention_batch\b/i.test(item.sql));
        assert.equal(updates.length, 1);
        assert.equal(updates[0].values[0], "effective");
        assert.equal(updates[0].values[1], t3);
        assert.equal(third.captured.some((item) => /formal_observation|formal_checkpoint/.test(item.sql)), false);
        const stored = await queryWithParameters(
          db,
          `SELECT status, effective_at AS "effectiveAt" FROM intervention_batch WHERE id = ?`,
          [created.batch.id],
        );
        assert.equal(stored[0].status, "effective");
        assert.equal(stored[0].effectiveAt, t3);

        const cleared = await registerInterventionPage(
          db,
          owner,
          created.batch.id,
          { pageKey: keyC, verifiedAt: null },
          clock,
        );
        assert.equal(cleared.batch.status, "pending");
        assert.equal(cleared.batch.effectiveAt, null);
        assert.equal(cleared.batch.pages.length, 3);
        assert.equal(cleared.batch.pages.some((page) => page.verifiedAt === null), true);
        const clearedRow = await queryWithParameters(
          db,
          `SELECT status, effective_at AS "effectiveAt" FROM intervention_batch WHERE id = ?`,
          [created.batch.id],
        );
        assert.equal(clearedRow[0].status, "pending");
        assert.equal(clearedRow[0].effectiveAt, null);

        const restored = await registerInterventionPage(
          db,
          owner,
          created.batch.id,
          { pageKey: keyC, verifiedAt: t1 },
          clock,
        );
        assert.equal(restored.batch.status, "effective");
        assert.equal(restored.batch.effectiveAt, t3);

        const beforeSneak = await pageCount(db, created.batch.id);
        const sneak = watch(db);
        const sneaked = await registerInterventionPage(
          sneak.connection,
          outsider,
          created.batch.id,
          { pageKey: keyA, verifiedAt: t1 },
          clock,
        );
        assert.deepEqual(sneaked, { error: "NOT_FOUND" });
        assert.equal(JSON.stringify(sneaked).includes("secret-page"), false);
        assert.equal(sneak.captured.some((item) => JSON.stringify(item.values ?? []).includes("secret-page")), false);
        assert.equal(sneak.captured.some((item) => /\bintervention_batch_page\b/i.test(item.sql)), false);
        assert.equal(await pageCount(db, created.batch.id), beforeSneak);

        const deniedWatch = watch(db);
        const denied = await getInterventionBatch(deniedWatch.connection, outsider, created.batch.id);
        assert.deepEqual(denied, { error: "NOT_FOUND" });
        assert.equal(JSON.stringify(denied).includes("secret-page"), false);
        assert.equal(JSON.stringify(denied).includes(t3), false);
        assert.equal(deniedWatch.captured.some((item) => /\bintervention_batch_page\b/i.test(item.sql)), false);

        const listWatch = watch(db);
        const listed = await listInterventionBatches(listWatch.connection, owner, brand);
        assert.equal(listWatch.captured.filter((item) => isSelect(item.sql, "intervention_batch_page")).length, 1);
        assert.equal(listWatch.captured.filter((item) => isSelect(item.sql, "intervention_batch")).length, 1);
        const visible = listed.batches.find((batch) => batch.id === created.batch.id);
        assert.equal(visible.pages.length, 3);
        assert.equal(visible.effectiveAt, t3);
        assert.equal(listed.batches.find((batch) => batch.id === empty.batch.id).status, "pending");
        const listValues = listWatch.captured.find((item) => isSelect(item.sql, "intervention_batch_page")).values;
        assert.equal(listValues.length, 3);
        assert.equal(listValues.includes(keyA), false);
        assert.equal(listValues.includes(owner), true);
        assert.equal(listValues.includes(created.batch.id), true);
        assert.equal(listValues.includes(empty.batch.id), true);

        const outsiderWatch = watch(db);
        const outsiderList = await listInterventionBatches(outsiderWatch.connection, outsider, brand);
        assert.deepEqual(outsiderList, { error: "NOT_FOUND" });
        assert.equal(JSON.stringify(outsiderList).includes("secret-page"), false);
        assert.equal(outsiderWatch.captured.some((item) => /\bintervention_batch_page\b/i.test(item.sql)), false);

        await assert.rejects(
          () => queryWithParameters(
            db,
            `INSERT INTO intervention_batch_page (
              id, batch_id, brand_id, owner_id, page_key, verified_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [randomUUID(), created.batch.id, brand, owner, keyA, t1, time, time],
          ),
          /unique|UNIQUE/i,
        );

        const extraBrands = Array.from({ length: 200 }, () => randomUUID());
        await queryWithParameters(
          db,
          `INSERT INTO brand (id, owner_id, status, revision, entity_version, created_at)
           VALUES ${extraBrands.map(() => "(?, ?, 'archived', 1, 1, ?)").join(", ")}`,
          extraBrands.flatMap((id) => [id, outsider, time]),
        );
        await queryWithParameters(
          db,
          `INSERT INTO intervention_batch (
            id, brand_id, owner_id, status, effective_at, created_at, updated_at
          ) VALUES ${extraBrands.map(() => "(?, ?, ?, 'pending', NULL, ?, ?)").join(", ")}`,
          extraBrands.flatMap((id) => [id, id, outsider, time, time]),
        );
        await queryWithParameters(
          db,
          `INSERT INTO intervention_batch_page (
            id, batch_id, brand_id, owner_id, page_key, verified_at, created_at, updated_at
          ) VALUES ${extraBrands.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}`,
          extraBrands.flatMap((id) => [randomUUID(), id, id, outsider, `extra-${id}`, t1, time, time]),
        );
        if (db.kind === "postgresql") {
          await db.query("ANALYZE intervention_batch");
          await db.query("ANALYZE intervention_batch_page");
        }
        const explain = db.kind === "postgresql" ? "EXPLAIN (COSTS OFF) " : "EXPLAIN QUERY PLAN ";
        const listQuery = interventionBatchListQuery(owner, brand);
        const pageQuery = interventionBatchPageListQuery(owner, created.batch.id);
        const listPlan = JSON.stringify(await queryWithParameters(db, explain + listQuery.sql, listQuery.values));
        const pagePlan = JSON.stringify(await queryWithParameters(db, explain + pageQuery.sql, pageQuery.values));
        assert.match(listPlan, /intervention_batch_owner_idx/);
        assert.match(pagePlan, /intervention_batch_page_key_uidx/);
        const detail = watch(db);
        assert.deepEqual(await getInterventionBatch(detail.connection, owner, created.batch.id), { batch: visible });
        const batchReads = detail.captured.filter((item) => isSelect(item.sql, "intervention_batch"));
        assert.equal(batchReads.length, 2);
        const identityRead = batchReads[0];
        assert.deepEqual(identityRead.values, [created.batch.id]);
        const identityPlan = JSON.stringify(await queryWithParameters(db, explain + identityRead.sql, identityRead.values));
        assert.match(identityPlan, db.kind === "postgresql" ? /intervention_batch_pkey/ : /sqlite_autoindex_intervention_batch_1/);
        if (db.kind === "postgresql") {
          assert.doesNotMatch(listPlan, /Seq Scan on intervention_batch(?!_)/);
          assert.doesNotMatch(pagePlan, /Seq Scan on intervention_batch_page/);
        }
      } finally {
        await ddl.cleanup();
      }
    } finally {
      await fixture.cleanup();
    }
  });

  test(`${kind}: verified publication association updates batch effective point, rejects invalid targets, and keeps legacy manual rows`, async (t) => {
    const fixture = await testDatabase(kind, { migrateNow: false });
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const journal = JSON.parse(readFileSync(
      kind === "sqlite" ? "drizzle/sqlite/meta/_journal.json" : "drizzle/meta/_journal.json",
      "utf8",
    ));
    await migrateThrough(db, journal.entries.at(-2).tag);

    const [owner, member, readOnly, outsider] = await Promise.all([
      account(db),
      account(db),
      account(db),
      account(db),
    ]);
    const brands = new BrandDao(db);
    const brandId = randomUUID();
    const otherBrandId = randomUUID();
    await brands.insertBrand(owner, brandId, time);
    await brands.insertBrand(outsider, otherBrandId, time);
    const brandFields = (website) => ({
      name: "干预发布测试品牌",
      description: "Synthetic brand for intervention publication tests",
      website,
      aliases: [],
      region: "CN",
      language: "zh-CN",
      competitors: [],
      questions: [],
    });
    await brands.insertVersion(brandId, 1, brandFields("https://owner.example"), time);
    await brands.insertVersion(otherBrandId, 1, brandFields("https://outsider.example"), time);

    const legacyPendingBatchId = randomUUID();
    const legacyEffectiveBatchId = randomUUID();
    await queryWithParameters(
      db,
      `INSERT INTO intervention_batch (id, brand_id, owner_id, status, effective_at, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', NULL, ?, ?), (?, ?, ?, 'effective', ?, ?, ?)`,
      [legacyPendingBatchId, brandId, owner, time, time, legacyEffectiveBatchId, brandId, owner, t2, time, time],
    );
    await queryWithParameters(
      db,
      `INSERT INTO intervention_batch_page (id, batch_id, brand_id, owner_id, page_key, verified_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?), (?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), legacyPendingBatchId, brandId, owner, "legacy-pending", time, time,
        randomUUID(), legacyEffectiveBatchId, brandId, owner, "legacy-manual", t2, time, time],
    );

    execFileSync("pnpm", ["db:migrate"], {
      env: { ...process.env, ...fixture.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const migratedLegacy = await listInterventionBatches(db, owner, brandId);
    assert.equal(migratedLegacy.batches.length, 2);
    const legacyManual = migratedLegacy.batches.find((b) => b.id === legacyEffectiveBatchId);
    assert.equal(legacyManual.status, "effective");
    assert.equal(legacyManual.effectiveAt, t2);
    assert.equal(legacyManual.pages[0].publicationId, null);
    assert.equal(legacyManual.pages[0].evidenceGrade, null);

    await grantBrandMember(db, owner, { brandId, userId: member, role: "member", operationId: randomUUID() }, time);
    await grantBrandMember(db, owner, { brandId, userId: readOnly, role: "read_only", operationId: randomUUID() }, time);

    async function seedApprovedVersion(targetOwner, targetBrand, domain) {
      const claimText = "Synthetic verified claim";
      const factId = randomUUID();
      const factClock = () => new Date(time);
      const runFact = (cmd) => executeFactCommand(db, { ownerId: targetOwner, brandId: targetBrand }, cmd, factClock);
      assert.deepEqual(await runFact({
        action: "create",
        id: factId,
        previousId: null,
        fields: {
          ...emptyFields,
          category: "price",
          title: "Synthetic price",
          claim: claimText,
          sourceType: "url",
          sourceReference: `${domain}/pricing`,
          sourceLocator: "Section 1",
          sourceExcerpt: "Excerpt",
          sourceDate: "2026-11-01",
          permission: "public",
          validity: "dated",
          validThrough: "2026-12-31",
        },
      }), { id: factId });
      assert.deepEqual(await runFact({ action: "submit", id: factId, revision: 1 }), { id: factId });
      assert.deepEqual(await runFact({
        action: "approve", id: factId, revision: 2, confirmed: true, conflictId: null, revokeConflict: false,
      }), { id: factId });

      const saved = await saveBriefDraft(db, targetOwner, {
        action: "save-brief-draft",
        brandId: targetBrand,
        operationId: randomUUID(),
        questionCluster: `cluster-${randomUUID()}`,
        fields: {
          audience: "Ops",
          targetGap: "Clarity",
          applicableBoundary: "Public",
          primaryPage: `${domain}/pricing`,
          conversionAction: "Book",
          templateKind: "fact_faq",
          titleCandidates: ["Guide"],
          factVersionIds: [factId],
          competitorSource: null,
        },
      }, () => time);
      assert.equal(saved.error, undefined);
      assert.equal((await confirmBrief(db, targetOwner, {
        action: "confirm-brief", brandId: targetBrand, briefId: saved.briefId, operationId: randomUUID(),
      }, () => time)).error, undefined);
      const batch = await generateBatch(db, targetOwner, {
        action: "generate-batch", brandId: targetBrand, operationId: randomUUID(), briefIds: [saved.briefId],
      }, () => time);
      const versionId = batch.units[0].contentVersionId;
      assert.equal((await submitReview(db, targetOwner, {
        action: "submit-review", brandId: targetBrand, versionId, operationId: randomUUID(),
      }, () => time)).error, undefined);
      assert.equal((await approveContent(db, targetOwner, {
        action: "approve-content", brandId: targetBrand, versionId, operationId: randomUUID(),
      }, () => time)).error, undefined);
      return { versionId, claimText };
    }

    const { versionId, claimText } = await seedApprovedVersion(owner, brandId, "https://owner.example");
    const otherVersion = await seedApprovedVersion(outsider, otherBrandId, "https://outsider.example");

    const t09 = "2026-11-20T09:00:00.000Z";
    const t11 = "2026-11-20T11:00:00.000Z";
    const t12 = "2026-11-20T12:00:00.000Z";
    const urlA = "https://owner.example/page-a";
    const urlB = "https://owner.example/page-b";

    const pubA = await submitPublication(db, owner, {
      action: "submit-publication",
      brandId,
      versionId,
      operationId: randomUUID(),
      targetAccount: "site",
      pageUrl: urlA,
      publisherId: owner,
      claimedPublishedAt: t09,
      channelDeclaration: "primary_page",
      fixturePage: { accessClass: "public", httpStatus: 200, title: "Page A", bodyText: claimText },
    }, () => t09);
    assert.equal(pubA.status, "verified_public");

    const pubBSubmit = await submitPublication(db, owner, {
      action: "submit-publication",
      brandId,
      versionId,
      operationId: randomUUID(),
      targetAccount: "site",
      pageUrl: urlB,
      publisherId: owner,
      claimedPublishedAt: t11,
      channelDeclaration: "primary_page",
      fixturePage: { accessClass: "login_wall", httpStatus: 401, title: "Login", bodyText: "" },
    }, () => t11);
    assert.equal(pubBSubmit.status, "access_limited");
    const pubBManual = await submitManualEvidence(db, owner, {
      action: "submit-manual-evidence",
      brandId,
      publicationId: pubBSubmit.publicationId,
      operationId: randomUUID(),
      screenshotRef: "s3://evidence/page-b.png",
      pageMarker: "page-b",
      observedAt: t11,
      bodyExcerpt: claimText,
    }, () => t11);
    assert.equal(pubBManual.status, "verified_manual");

    const pubPending = await submitPublication(db, owner, {
      action: "submit-publication",
      brandId,
      versionId,
      operationId: randomUUID(),
      targetAccount: "site",
      pageUrl: "https://owner.example/pending-page",
      publisherId: owner,
      claimedPublishedAt: t09,
      channelDeclaration: "primary_page",
    }, () => t09);
    assert.equal(pubPending.status, "submitted");
    assert.equal(pubPending.effectiveAt, null);

    const pubDraft = await submitPublication(db, owner, {
      action: "submit-publication",
      brandId,
      versionId,
      operationId: randomUUID(),
      targetAccount: "site",
      pageUrl: "https://owner.example/draft-page",
      publisherId: owner,
      claimedPublishedAt: t09,
      channelDeclaration: "primary_page",
      fixturePage: { accessClass: "draft_box", httpStatus: 200, title: "Draft", bodyText: claimText },
    }, () => t09);
    assert.equal(pubDraft.status, "draft_only");
    assert.equal(pubDraft.effectiveAt, null);

    const pubRemovedTarget = await submitPublication(db, owner, {
      action: "submit-publication",
      brandId,
      versionId,
      operationId: randomUUID(),
      targetAccount: "site",
      pageUrl: "https://owner.example/removed-page",
      publisherId: owner,
      claimedPublishedAt: t09,
      channelDeclaration: "primary_page",
      fixturePage: { accessClass: "public", httpStatus: 200, title: "Removed", bodyText: claimText },
    }, () => t09);
    await markPublicationRemoved(db, owner, {
      action: "mark-publication-removed",
      brandId,
      publicationId: pubRemovedTarget.publicationId,
      operationId: randomUUID(),
      reason: "Page removed",
    }, () => t11);

    const pubOtherBrand = await submitPublication(db, outsider, {
      action: "submit-publication",
      brandId: otherBrandId,
      versionId: otherVersion.versionId,
      operationId: randomUUID(),
      targetAccount: "site",
      pageUrl: urlA,
      publisherId: outsider,
      claimedPublishedAt: t12,
      channelDeclaration: "primary_page",
      fixturePage: { accessClass: "public", httpStatus: 200, title: "Other", bodyText: otherVersion.claimText },
    }, () => t12);
    assert.equal(pubOtherBrand.status, "verified_public");

    const options = await listVerifiedInterventionPublications(db, member, brandId);
    assert.deepEqual(
      options.publications.map((item) => item.id).sort(),
      [pubA.publicationId, pubBSubmit.publicationId].sort(),
    );
    assert.deepEqual(await listVerifiedInterventionPublications(db, outsider, brandId), { error: "NOT_FOUND" });

    const clock = clockFrom([
      "2026-11-20T08:00:00.000Z",
      "2026-11-20T08:01:00.000Z",
      "2026-11-20T08:02:00.000Z",
      "2026-11-20T08:03:00.000Z",
      "2026-11-20T08:04:00.000Z",
      "2026-11-20T08:05:00.000Z",
    ]);
    const createdBatch = await createInterventionBatch(db, member, { brandId }, clock);
    const batchId = createdBatch.batch.id;
    await registerInterventionPage(db, member, batchId, { pageKey: urlA, verifiedAt: null }, clock);
    await registerInterventionPage(db, member, batchId, { pageKey: urlB, verifiedAt: null }, clock);

    const afterA = await registerInterventionPage(
      db,
      member,
      batchId,
      { pageKey: urlA, publicationId: pubA.publicationId },
      clock,
    );
    assert.equal(afterA.batch.status, "pending");
    assert.equal(afterA.batch.effectiveAt, null);
    assert.equal(afterA.batch.pages.length, 2);
    assert.deepEqual(
      afterA.batch.pages.find((p) => p.pageKey === urlA),
      {
        ...afterA.batch.pages.find((p) => p.pageKey === urlA),
        verifiedAt: t09,
        publicationId: pubA.publicationId,
        evidenceGrade: "public",
      },
    );
    assert.equal(afterA.batch.pages.find((p) => p.pageKey === urlB).verifiedAt, null);

    // Passing a forged verifiedAt must not override the server-verified publication effectiveAt.
    const afterB = await registerInterventionPage(
      db,
      member,
      batchId,
      { pageKey: urlB, verifiedAt: "2026-11-20T23:59:00.000Z", publicationId: pubBSubmit.publicationId },
      clock,
    );
    assert.equal(afterB.batch.status, "effective");
    assert.equal(afterB.batch.effectiveAt, t11);
    assert.equal(afterB.batch.pages.length, 2);
    assert.deepEqual(
      afterB.batch.pages.find((p) => p.pageKey === urlB),
      {
        ...afterB.batch.pages.find((p) => p.pageKey === urlB),
        verifiedAt: t11,
        publicationId: pubBSubmit.publicationId,
        evidenceGrade: "manual",
      },
    );

    const repeatedB = await registerInterventionPage(
      db,
      member,
      batchId,
      { publicationId: pubBSubmit.publicationId },
      clock,
    );
    assert.equal(repeatedB.batch.pages.length, 2);
    assert.equal(repeatedB.batch.effectiveAt, t11);
    assert.equal(await pageCount(db, batchId), 2);

    assert.deepEqual(
      await registerInterventionPage(db, member, batchId, {
        pageKey: "https://owner.example/pending-page",
        publicationId: pubPending.publicationId,
      }, clock),
      { error: "INVALID_INPUT" },
    );
    assert.deepEqual(
      await registerInterventionPage(db, member, batchId, {
        pageKey: "https://owner.example/draft-page",
        publicationId: pubDraft.publicationId,
      }, clock),
      { error: "INVALID_INPUT" },
    );
    assert.deepEqual(
      await registerInterventionPage(db, member, batchId, {
        pageKey: "https://owner.example/removed-page",
        publicationId: pubRemovedTarget.publicationId,
      }, clock),
      { error: "INVALID_INPUT" },
    );
    assert.deepEqual(
      await registerInterventionPage(db, member, batchId, {
        pageKey: urlA,
        publicationId: pubOtherBrand.publicationId,
      }, clock),
      { error: "NOT_FOUND" },
    );
    assert.deepEqual(
      await registerInterventionPage(db, member, batchId, {
        pageKey: urlA,
        publicationId: pubBSubmit.publicationId,
      }, clock),
      { error: "INVALID_INPUT" },
    );
    assert.deepEqual(
      await registerInterventionPage(db, member, batchId, {
        pageKey: "non-url-key",
        publicationId: pubA.publicationId,
      }, clock),
      { error: "INVALID_INPUT" },
    );
    assert.deepEqual(
      await registerInterventionPage(db, readOnly, batchId, {
        pageKey: urlA,
        publicationId: pubA.publicationId,
      }, clock),
      { error: "FORBIDDEN" },
    );
    assert.deepEqual(
      await registerInterventionPage(db, outsider, batchId, {
        pageKey: urlA,
        publicationId: pubA.publicationId,
      }, clock),
      { error: "NOT_FOUND" },
    );

    const readBack = await getInterventionBatch(db, readOnly, batchId);
    assert.deepEqual(readBack, repeatedB);
  });
}
