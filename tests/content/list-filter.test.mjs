import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BrandDao } from "../../src/features/brands/dao.ts";
import { emptyFields } from "../../src/features/brand-facts/rules.ts";
import { executeFactCommand } from "../../src/features/brand-facts/service.ts";
import {
  approveContent,
  confirmBrief,
  generateBatch,
  listBriefs,
  listContentVersions,
  saveBriefDraft,
  submitManualEvidence,
  submitPublication,
  submitReview,
  updateVariant,
} from "../../src/features/content/commands.ts";
import {
  ContentDao,
  filteredBriefsQuery,
  filteredContentVersionsQuery,
} from "../../src/features/content/dao.ts";
import {
  contentBriefDetailHref,
  contentListHref,
  contentVersionDetailHref,
  hasActiveContentFilter,
  parseContentFilter,
  safeContentReturnTo,
} from "../../src/features/content/filters.ts";
import { grantBrandMember } from "../../src/features/team-access/commands.ts";
import { ensurePersonalGroup } from "../../src/features/team-access/platform-role.ts";
import { queryWithParameters } from "../../src/lib/db/connection.ts";
import { testDatabase } from "../maintenance/helpers.mjs";

const t0 = "2026-12-09T09:00:00.000Z";
const t1 = "2026-12-09T09:05:00.000Z";
const t2 = "2026-12-09T09:10:00.000Z";

async function createApprovedFact(db, actorId, brandId, id, title, claim) {
  const fields = {
    ...emptyFields,
    category: "specification",
    title,
    claim,
    sourceType: "url",
    sourceReference: "https://content-filter.example.com/spec",
    sourceLocator: "第1节",
    sourceExcerpt: claim,
    sourceDate: "2026-12-01",
    permission: "public",
    validity: "dated",
    validThrough: "2027-12-31",
  };
  const scope = { ownerId: actorId, brandId };
  const clock = () => new Date(t0);
  await executeFactCommand(db, scope, { action: "create", id, previousId: null, fields }, clock);
  await executeFactCommand(db, scope, { action: "submit", id, revision: 1 }, clock);
  return executeFactCommand(db, scope, { action: "approve", id, revision: 2, confirmed: true, conflictId: null, revokeConflict: false }, clock);
}

const brandFields = {
  name: "内容筛选测试品牌",
  description: "Synthetic brand for content workspace filter tests",
  website: "https://content-filter.example.com",
  aliases: ["筛选品牌"],
  region: "CN",
  language: "zh-CN",
  competitors: [],
  questions: [],
};

async function createUser(db, label) {
  const id = randomUUID();
  await queryWithParameters(
    db,
    'INSERT INTO "user" (id, name, email, email_verified) VALUES (?, ?, ?, ?)',
    [id, label, `${id}@example.invalid`, db.kind === "sqlite" ? 1 : true],
  );
  const groupId = await ensurePersonalGroup(db, id, t0);
  return { id, groupId };
}

function traceQueries(connection) {
  const queries = [];
  const wrap = (current) => ({
    ...current,
    query(sql, values) {
      queries.push({ sql, values: values ?? [] });
      return current.query(sql, values);
    },
    transaction(work) {
      return current.transaction((tx) => work(wrap(tx)));
    },
    savepoint(work) {
      return current.savepoint((inner) => work(wrap(inner)));
    },
  });
  return { connection: wrap(connection), queries };
}

test("pure: content filter parsing, detail links, and safe returnTo whitelist", () => {
  const empty = parseContentFilter({});
  assert.deepEqual(empty, { q: "", briefStatus: "", versionStatus: "all", channel: "" });
  assert.equal(hasActiveContentFilter(empty), false);

  const brandId = randomUUID();
  const briefId = randomUUID();
  const versionId = randomUUID();
  assert.equal(contentListHref(brandId, empty), `/dashboard/content?brandId=${brandId}`);
  assert.equal(contentBriefDetailHref(briefId, brandId, empty), `/dashboard/content/briefs/${briefId}`);
  assert.equal(contentVersionDetailHref(versionId, brandId, empty), `/dashboard/content/versions/${versionId}`);

  const active = parseContentFilter({
    q: "  关键词%_! ",
    briefStatus: "confirmed",
    versionStatus: "published",
    channel: "wechat_official",
  });
  assert.deepEqual(active, {
    q: "关键词%_!",
    briefStatus: "confirmed",
    versionStatus: "published",
    channel: "wechat_official",
  });
  assert.equal(hasActiveContentFilter(active), true);

  const listHref = contentListHref(brandId, active);
  assert.equal(
    listHref,
    `/dashboard/content?${new URLSearchParams({
      brandId,
      q: "关键词%_!",
      briefStatus: "confirmed",
      versionStatus: "published",
      channel: "wechat_official",
    }).toString()}`,
  );
  assert.equal(
    contentBriefDetailHref(briefId, brandId, active),
    `/dashboard/content/briefs/${briefId}?returnTo=${encodeURIComponent(listHref)}`,
  );
  assert.equal(
    contentVersionDetailHref(versionId, brandId, active),
    `/dashboard/content/versions/${versionId}?returnTo=${encodeURIComponent(listHref)}`,
  );

  // Legacy filter=deliverable compatibility
  const legacy = parseContentFilter({ filter: "deliverable" });
  assert.equal(legacy.versionStatus, "deliverable");
  const invalid = parseContentFilter({
    briefStatus: "bogus",
    versionStatus: "unknown",
    channel: "Invalid Channel!",
  });
  assert.deepEqual(invalid, empty);

  // Whitelist returnTo checks
  assert.equal(safeContentReturnTo(listHref, brandId), listHref);
  assert.equal(safeContentReturnTo(`/dashboard/content?brandId=${brandId}&unknownParam=evil`, brandId), `/dashboard/content?brandId=${brandId}`);
  assert.equal(safeContentReturnTo(`/dashboard/content?brandId=${randomUUID()}&q=x`, brandId), null);
  assert.equal(safeContentReturnTo("https://evil.example/dashboard/content", brandId), null);
  assert.equal(safeContentReturnTo("//evil.example/dashboard/content", brandId), null);
  assert.equal(safeContentReturnTo("/dashboard/content\\..\\brands", brandId), null);
  assert.equal(safeContentReturnTo("/dashboard/content/briefs/123", brandId), null);
  assert.equal(safeContentReturnTo("/dashboard/brands", brandId), null);
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: content filtering, published filter, index plans, N+1 stability, and brand isolation`, async (t) => {
    const fixture = await testDatabase(kind);
    t.after(() => fixture.cleanup());
    const db = fixture.connection;

    const [owner, member, readOnly, outsider] = await Promise.all([
      createUser(db, "Owner"),
      createUser(db, "Member"),
      createUser(db, "ReadOnly"),
      createUser(db, "Outsider"),
    ]);

    const brandA = randomUUID();
    const brandB = randomUUID();
    const brands = new BrandDao(db);
    await brands.insertBrand(owner.id, brandA, t0, owner.groupId);
    await brands.insertVersion(brandA, 1, brandFields, t0);
    await brands.insertBrand(outsider.id, brandB, t0, outsider.groupId);
    await brands.insertVersion(brandB, 1, { ...brandFields, name: "隔离品牌B" }, t0);

    await grantBrandMember(db, owner.id, { userId: member.id, brandId: brandA, role: "member", expiresAt: null }, t0);
    await grantBrandMember(db, owner.id, { userId: readOnly.id, brandId: brandA, role: "read_only", expiresAt: null }, t0);

    const factA = randomUUID();
    const factSaved = await createApprovedFact(db, owner.id, brandA, factA, "支持双库与索引隔离", "系统支持 SQLite3 与 PostgreSQL 双库运行。");
    assert.equal(factSaved.error, undefined);

    const factB = randomUUID();
    await createApprovedFact(db, outsider.id, brandB, factB, "品牌B秘密事实", "仅品牌B可见");

    const completeFields = (title, page, gap) => ({
      audience: "B2B 采购团队",
      targetGap: gap,
      applicableBoundary: "中国大陆标准版",
      primaryPage: page,
      conversionAction: "预约演示",
      templateKind: "fact_faq",
      titleCandidates: [title],
      factVersionIds: [factA],
      competitorSource: null,
    });

    const bDraft = await saveBriefDraft(db, member.id, {
      action: "save-brief-draft",
      brandId: brandA,
      operationId: randomUUID(),
      questionCluster: "草稿问题簇",
      fields: completeFields("草稿简报标题", "https://content-filter.example.com/draft", "草稿缺口"),
    }, () => t0);
    const bConfirmedOne = await saveBriefDraft(db, member.id, {
      action: "save-brief-draft",
      brandId: brandA,
      operationId: randomUUID(),
      questionCluster: "官网主路径问题簇",
      fields: completeFields("官网白皮书指南", "https://content-filter.example.com/guide", "官网缺少白皮书"),
    }, () => t0);
    const bConfirmedTwo = await saveBriefDraft(db, member.id, {
      action: "save-brief-draft",
      brandId: brandA,
      operationId: randomUUID(),
      questionCluster: "微信渠道问题簇",
      fields: completeFields("微信服务号对比", "https://content-filter.example.com/wechat", "微信渠道缺对比"),
    }, () => t0);
    const bInvalidated = await saveBriefDraft(db, member.id, {
      action: "save-brief-draft",
      brandId: brandA,
      operationId: randomUUID(),
      questionCluster: "失效问题簇",
      fields: completeFields("已失效简报", "https://content-filter.example.com/old", "已失效缺口"),
    }, () => t0);

    await confirmBrief(db, owner.id, { action: "confirm-brief", brandId: brandA, briefId: bConfirmedOne.briefId, operationId: randomUUID() }, () => t0);
    await confirmBrief(db, owner.id, { action: "confirm-brief", brandId: brandA, briefId: bConfirmedTwo.briefId, operationId: randomUUID() }, () => t0);
    await new ContentDao(db).updateBriefStatus(bInvalidated.briefId, "invalidated", t0);

    // Brand B brief (must never leak)
    await saveBriefDraft(db, outsider.id, {
      action: "save-brief-draft",
      brandId: brandB,
      operationId: randomUUID(),
      questionCluster: "品牌B隐私",
      fields: { ...completeFields("官网白皮书指南", "https://brand-b.example.com/guide", "隐私缺口"), factVersionIds: [factB] },
    }, () => t0);

    const batch = await generateBatch(db, member.id, {
      action: "generate-batch",
      brandId: brandA,
      operationId: randomUUID(),
      briefIds: [bConfirmedOne.briefId, bConfirmedTwo.briefId],
    }, () => t1);
    const vGuideId = batch.units.find((u) => u.briefId === bConfirmedOne.briefId).contentVersionId;
    const vWechatId = batch.units.find((u) => u.briefId === bConfirmedTwo.briefId).contentVersionId;

    // vGuide: approved + published (verified_manual) on primary_page
    await updateVariant(db, member.id, {
      action: "update-variant",
      brandId: brandA,
      versionId: vGuideId,
      operationId: randomUUID(),
      labelingProfileVersion: "v1",
      labelingProfileStatus: "verified",
    }, () => t1);
    await submitReview(db, member.id, { action: "submit-review", brandId: brandA, versionId: vGuideId, operationId: randomUUID() }, () => t1);
    await approveContent(db, owner.id, { action: "approve-content", brandId: brandA, versionId: vGuideId, operationId: randomUUID() }, () => t1);
    const pubGuide = await submitPublication(db, member.id, {
      action: "submit-publication",
      brandId: brandA,
      operationId: randomUUID(),
      versionId: vGuideId,
      targetAccount: "官网",
      pageUrl: "https://content-filter.example.com/guide",
      publisherId: member.id,
      claimedPublishedAt: t1,
      channelDeclaration: "primary_page",
    }, () => t1);
    await submitManualEvidence(db, owner.id, {
      action: "submit-manual-evidence",
      brandId: brandA,
      operationId: randomUUID(),
      publicationId: pubGuide.publicationId,
      screenshotRef: "manual://shot-1",
      pageMarker: "官网白皮书指南",
      observedAt: t2,
      bodyExcerpt: "系统支持 SQLite3 与 PostgreSQL 双库运行。",
    }, () => t2);

    // vWechat: in_review on wechat_official
    await updateVariant(db, member.id, {
      action: "update-variant",
      brandId: brandA,
      versionId: vWechatId,
      operationId: randomUUID(),
      targetChannel: "wechat_official",
    }, () => t1);
    await submitReview(db, member.id, { action: "submit-review", brandId: brandA, versionId: vWechatId, operationId: randomUUID() }, () => t1);

    // Verify Brief filters
    const draftBriefs = await listBriefs(db, member.id, brandA, 50, t2, { briefStatus: "draft" });
    assert.equal(draftBriefs.briefTotalCount, 1);
    assert.equal(draftBriefs.briefs[0].brief.id, bDraft.briefId);

    const invalidatedBriefs = await listBriefs(db, member.id, brandA, 50, t2, { briefStatus: "invalidated" });
    assert.equal(invalidatedBriefs.briefTotalCount, 1);
    assert.equal(invalidatedBriefs.briefs[0].brief.id, bInvalidated.briefId);

    const keywordBriefs = await listBriefs(db, member.id, brandA, 50, t2, { q: "白皮书", briefStatus: "confirmed" });
    assert.equal(keywordBriefs.briefTotalCount, 1);
    assert.equal(keywordBriefs.briefs[0].brief.id, bConfirmedOne.briefId);
    assert.equal(JSON.stringify(keywordBriefs).includes("品牌B"), false);

    // Verify Version filters
    const allVersions = await listContentVersions(db, member.id, brandA, 50, {});
    assert.equal(allVersions.totalCount, 2);
    assert.deepEqual(allVersions.channels, ["primary_page", "wechat_official"]);

    const pendingVersions = await listContentVersions(db, member.id, brandA, 50, { versionStatus: "pending_review" });
    assert.equal(pendingVersions.totalCount, 1);
    assert.equal(pendingVersions.versions[0].id, vWechatId);
    assert.equal(pendingVersions.versions[0].isPublished, false);

    const publishedVersions = await listContentVersions(db, member.id, brandA, 50, { versionStatus: "published" });
    assert.equal(publishedVersions.totalCount, 1);
    assert.equal(publishedVersions.versions[0].id, vGuideId);
    assert.equal(publishedVersions.versions[0].isPublished, true);

    const wechatVersions = await listContentVersions(db, member.id, brandA, 50, { channel: "wechat_official", q: "微信" });
    assert.equal(wechatVersions.totalCount, 1);
    assert.equal(wechatVersions.versions[0].id, vWechatId);

    const wildcardEmpty = await listContentVersions(db, member.id, brandA, 50, { q: "100%_!" });
    assert.equal(wildcardEmpty.totalCount, 0);

    // Verify read_only & outsider boundaries
    const roBriefs = await listBriefs(db, readOnly.id, brandA, 50, t2, { q: "白皮书" });
    assert.equal(roBriefs.readOnly, true);
    assert.equal(roBriefs.briefTotalCount, 1);
    const roVersions = await listContentVersions(db, readOnly.id, brandA, 50, { versionStatus: "published" });
    assert.equal(roVersions.totalCount, 1);

    const outBriefs = await listBriefs(db, outsider.id, brandA, 50, t2, {});
    assert.equal(outBriefs.error, "NOT_FOUND");
    const outVersions = await listContentVersions(db, outsider.id, brandA, 50, {});
    assert.equal(outVersions.error, "NOT_FOUND");

    // Verify constant SQL query count (no N+1)
    const traceOne = traceQueries(db);
    await listBriefs(traceOne.connection, member.id, brandA, 50, t2, { q: "白皮书", briefStatus: "confirmed" });
    await listContentVersions(traceOne.connection, member.id, brandA, 50, { q: "白皮书", versionStatus: "published", channel: "primary_page" });

    for (let i = 0; i < 8; i += 1) {
      const extra = await saveBriefDraft(db, member.id, {
        action: "save-brief-draft",
        brandId: brandA,
        operationId: randomUUID(),
        questionCluster: `批量集群-${i}`,
        fields: completeFields(`批量白皮书-${i}`, `https://content-filter.example.com/bulk-${i}`, "批量缺口"),
      }, () => t0);
      await confirmBrief(db, owner.id, { action: "confirm-brief", brandId: brandA, briefId: extra.briefId, operationId: randomUUID() }, () => t0);
    }

    const traceMany = traceQueries(db);
    await listBriefs(traceMany.connection, member.id, brandA, 50, t2, { q: "白皮书", briefStatus: "confirmed" });
    await listContentVersions(traceMany.connection, member.id, brandA, 50, { q: "白皮书", versionStatus: "published", channel: "primary_page" });
    assert.equal(traceMany.queries.length, traceOne.queries.length);

    // Verify index plans on both SQLite and PostgreSQL
    if (kind === "postgresql") {
      await db.query("ANALYZE content_brief, content_brief_version, content_plan, content_version, content_publication");
    }
    const explainSql = (spec) => (
      kind === "postgresql"
        ? db.transaction(async (tx) => {
          await tx.query("SET LOCAL enable_seqscan = off");
          return queryWithParameters(tx, `EXPLAIN (COSTS OFF) ${spec.sql}`, spec.values);
        })
        : queryWithParameters(db, `EXPLAIN QUERY PLAN ${spec.sql}`, spec.values)
    );
    const briefPlan = JSON.stringify(await explainSql(filteredBriefsQuery(owner.id, brandA, { q: "白皮书", briefStatus: "confirmed" }, 50)));
    const versionPlan = JSON.stringify(await explainSql(filteredContentVersionsQuery(owner.id, brandA, { q: "白皮书", versionStatus: "published", channel: "primary_page" }, 50)));
    assert.match(briefPlan, /content_brief_(brand_idx|owner_idx)/);
    assert.match(briefPlan, /content_brief_version_rev_uidx|content_brief_version_brand_idx|sqlite_autoindex/);
    assert.match(versionPlan, /content_version_(brand_idx|owner_idx)/);
    assert.match(versionPlan, /content_publication_(version_idx|brand_idx|owner_idx|operation_uidx)/);
    if (kind === "sqlite") {
      assert.equal(/\bSCAN\b/.test(briefPlan), false);
      assert.equal(/\bSCAN\b/.test(versionPlan), false);
    }
  });
}
