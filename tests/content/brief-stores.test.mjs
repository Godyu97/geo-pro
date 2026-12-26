import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { confirmBrief, generateBatch, listBriefStores, readBriefDetail, saveBriefDraft } from "../../src/features/content/commands.ts";
import { ContentDao } from "../../src/features/content/dao.ts";
import { draftContentFromBrief } from "../../src/features/content/fact-drafts.ts";
import { registerBrandStore, recordStoreFactUse } from "../../src/features/local-presence/store-commands.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { migrateThrough, testDatabase } from "../maintenance/helpers.mjs";

const now = "2026-12-02T00:00:00.000Z";
const clock = () => now;
const fields = {
  audience: "采购负责人",
  targetGap: "上门范围",
  applicableBoundary: "",
  primaryPage: "https://example.invalid/store",
  conversionAction: "联系门店",
  templateKind: "fact_faq",
  titleCandidates: ["门店服务范围"],
  factVersionIds: [],
};

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: Brief revisions bind only the selected store's registered service area`, async (t) => {
    const fixture = await testDatabase(kind, { migrateNow: false });
    t.after(() => fixture.cleanup());
    const db = fixture.connection;
    const sqlite = kind === "sqlite";
    await migrateThrough(db, sqlite ? "0109_lonely_kree" : "0110_dusty_ink");
    const [owner, outsider, brandId, otherBrandId, oldBriefId, oldVersionId] = Array.from({ length: 6 }, () => randomUUID());
    for (const id of [owner, outsider]) {
      await queryWithParameters(db, 'INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)', [id, "Tester", `${id}@example.invalid`]);
    }
    const brands = new BrandDao(db);
    await brands.insertBrand(owner, brandId, now);
    await brands.insertVersion(brandId, 1, {
      name: "门店联调品牌", description: "隔离测试", website: "https://example.invalid",
      aliases: [], region: "CN", language: "zh-CN", competitors: [], questions: [],
    }, now);
    await brands.insertBrand(outsider, otherBrandId, now);
    await new ContentDao(db).insertBrief({
      id: oldBriefId, brandId, ownerId: owner, planId: null, optimizationTaskId: null,
      status: "draft", createdAt: now, updatedAt: now,
    });
    await queryWithParameters(db, `INSERT INTO content_brief_version (
      id, brief_id, brand_id, revision, audience, target_gap, applicable_boundary, primary_page,
      conversion_action, template_kind, title_candidates_json, fact_version_ids_json, created_at
    ) VALUES (?, ?, ?, 1, '', '', '品牌适用范围', '', '', 'fact_faq', '[]', '[]', ?)`, [
      oldVersionId, oldBriefId, brandId, now,
    ]);
    await migrateThrough(db, sqlite ? "0110_wealthy_revanche" : "0111_vengeful_salo");
    const [legacy] = await queryWithParameters(db, "SELECT store_context_json FROM content_brief_version WHERE id = ?", [oldVersionId]);
    assert.equal(legacy.store_context_json, null);
    // Current Brief reads also project content versions introduced by later migrations.
    execFileSync("pnpm", ["db:migrate"], { env: { ...process.env, ...fixture.env }, stdio: "pipe" });
    const old = await readBriefDetail(db, owner, oldBriefId);
    assert.equal(old.version.store, null);
    assert.equal(old.fields.applicableBoundary, "品牌适用范围");

    const storeFor = async (actor, brand, name, serviceArea) => {
      const { store } = await registerBrandStore(db, actor, { brandId: brand, name, serviceArea }, clock);
      assert.ok(store);
      return store;
    };
    const east = await storeFor(owner, brandId, "东区店", "东区上门范围");
    const west = await storeFor(owner, brandId, "西区店", "西区上门范围");
    const foreign = await storeFor(outsider, otherBrandId, "外品牌门店", "外品牌上门范围");
    for (const [store, other] of [[east, west], [west, east]]) {
      const check = await recordStoreFactUse(db, owner, store.id, { serviceArea: store.serviceArea }, clock);
      assert.equal(check.use.serviceArea, store.serviceArea);
      assert.deepEqual(await recordStoreFactUse(db, owner, store.id, { serviceArea: other.serviceArea }, clock), {
        error: "OTHER_STORE",
      });
    }

    const save = (changes, actor = owner) => saveBriefDraft(db, actor, {
      action: "save-brief-draft", brandId, operationId: randomUUID(), fields, ...changes,
    }, clock);
    const saved = await save({ storeId: east.id, questionCluster: "门店服务范围" });
    const read = async (actor = owner) => readBriefDetail(db, actor, saved.briefId);
    const expected = ({ id, name, serviceArea }) => ({ id, name, serviceArea });
    assert.deepEqual((await read()).version.store, expected(east));
    assert.equal((await read()).fields.applicableBoundary, east.serviceArea);

    const wrongArea = { ...fields, applicableBoundary: west.serviceArea };
    assert.deepEqual(await save({ storeId: east.id, fields: wrongArea }), { error: "BRIEF_STORE_AREA_MISMATCH" });
    assert.deepEqual(await save({ briefId: saved.briefId, fields: wrongArea }), { error: "BRIEF_STORE_AREA_MISMATCH" });
    assert.deepEqual(await save({ briefId: saved.briefId, storeId: foreign.id }), { error: "BRIEF_STORE_UNAVAILABLE" });
    assert.equal((await read()).version.id, saved.versionId);
    assert.deepEqual(await save({ storeId: east.id }, outsider), { error: "NOT_FOUND" });
    assert.deepEqual(await read(outsider), { error: "NOT_FOUND" });
    const stores = await listBriefStores(db, owner, brandId, foreign.id);
    assert.deepEqual(new Set(stores.map((store) => store.id)), new Set([east.id, west.id]));
    assert.deepEqual(await listBriefStores(db, outsider, brandId, east.id), []);

    await save({ briefId: saved.briefId });
    assert.deepEqual((await read()).version.store, expected(east));
    await save({ briefId: saved.briefId, storeId: west.id });
    assert.deepEqual((await read()).version.store, expected(west));
    assert.equal((await read()).fields.applicableBoundary, west.serviceArea);
    assert.deepEqual((await new ContentDao(db).getBriefVersion(saved.versionId)).store, expected(east));

    const factId = randomUUID();
    const runFact = (command) => executeFactCommand(db, { ownerId: owner, brandId }, command, () => new Date(now));
    assert.deepEqual(await runFact({ action: "create", id: factId, previousId: null, fields: {
      ...emptyFields, category: "specification", title: "预约方式", claim: "可通过表单预约",
      sourceType: "url", sourceReference: "https://example.invalid/booking", sourceLocator: "预约说明",
      sourceExcerpt: "可通过表单预约", sourceDate: "2026-12-01", permission: "public", validity: "longTerm",
    } }), { id: factId });
    assert.deepEqual(await runFact({ action: "submit", id: factId, revision: 1 }), { id: factId });
    assert.deepEqual(await runFact({
      action: "approve", id: factId, revision: 2, confirmed: true, conflictId: null, revokeConflict: false,
    }), { id: factId });

    const briefIds = [];
    for (const store of [east, west]) {
      const { briefId } = await save({ storeId: store.id, fields: { ...fields, factVersionIds: [factId] } });
      const confirmation = await confirmBrief(db, owner, { brandId, briefId }, clock);
      assert.equal(confirmation.status, "confirmed");
      briefIds.push(briefId);
    }
    const batch = await generateBatch(db, owner, { brandId, briefIds, operationId: randomUUID() }, clock);
    const dao = new ContentDao(db);
    assert.equal(batch.units.length, 2);
    for (const [index, unit] of batch.units.entries()) {
      assert.equal(unit.status, "succeeded");
      const version = await dao.getContentVersion(owner, unit.contentVersionId);
      const [store, other] = index === 0 ? [east, west] : [west, east];
      assert.ok(version.bodyMarkdown.includes(`${store.name}: ${store.serviceArea}`));
      assert.ok(!version.bodyMarkdown.includes(other.serviceArea));
    }

    const drafted = await draftContentFromBrief(db, owner, {
      action: "draft-from-facts", brandId, briefId: briefIds[0], operationId: randomUUID(),
    }, {
      clock,
      env: { OPENAI_BASE_URL: "http://127.0.0.1:9/v1", OPENAI_API_KEY: "test-key", OPENAI_MODEL: "loopback-model" },
      fetchImpl: async (url, init) => {
        assert.equal(String(url), "http://127.0.0.1:9/v1/responses");
        const payload = JSON.parse(JSON.parse(init.body).input);
        assert.deepEqual(payload.brief.store, { name: east.name, serviceArea: east.serviceArea });
        assert.equal(payload.brief.applicableBoundary, east.serviceArea);
        assert.ok(!JSON.stringify(payload).includes(west.serviceArea));
        return Response.json({
          id: "resp_loopback", status: "completed", model: "loopback-model",
          output: [{ type: "message", role: "assistant", content: [{
            type: "output_text", text: JSON.stringify({ title: east.name, body: east.serviceArea, claims: [] }),
          }] }],
        });
      },
    });
    assert.equal(drafted.version.status, "draft");
  });
}
