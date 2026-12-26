import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  isSharedPlatformHost,
  matchCitationAgainstOwnedAssets,
  normalizeOwnedAssetTarget,
  suggestCitationOwnerships,
} from "../../src/features/brands/owned-assets-contracts.ts";
import { evaluateOfficialSiteCitation } from "../../src/features/evidence/rules.ts";
import { ownedPageJudgement } from "../../src/features/evidence/metrics.ts";

const time = "2026-12-26T08:00:00.000Z";
const later = "2026-12-26T08:05:00.000Z";

test("normalizeOwnedAssetTarget enforces shared platform root rejection and URL normalization", () => {
  assert.equal(isSharedPlatformHost("www.zhihu.com"), true);
  assert.equal(isSharedPlatformHost("mp.weixin.qq.com"), true);
  assert.equal(isSharedPlatformHost("space.bilibili.com"), true);
  assert.equal(isSharedPlatformHost("docs.brand-acme.com"), false);

  // Shared platform root or subdomain rejected as owned_domain
  for (const url of [
    "https://www.zhihu.com",
    "https://zhihu.com/",
    "https://mp.weixin.qq.com",
    "https://space.bilibili.com",
    "https://baijiahao.baidu.com",
  ]) {
    assert.deepEqual(normalizeOwnedAssetTarget("owned_domain", url), {
      ok: false,
      error: "SHARED_PLATFORM_DOMAIN_NOT_ALLOWED",
    });
  }

  // Non-root path or query rejected as owned_domain
  assert.deepEqual(normalizeOwnedAssetTarget("owned_domain", "https://brand-acme.com/about"), {
    ok: false,
    error: "OWNED_DOMAIN_REQUIRES_ROOT",
  });
  assert.deepEqual(normalizeOwnedAssetTarget("owned_domain", "https://brand-acme.com/?ref=1"), {
    ok: false,
    error: "OWNED_DOMAIN_REQUIRES_ROOT",
  });

  // Valid owned_domain normalized to https://<host>
  assert.deepEqual(normalizeOwnedAssetTarget("owned_domain", "http://Docs.Brand-Acme.com/"), {
    ok: true,
    normalizedTarget: "https://docs.brand-acme.com",
  });

  // Bare root or generic directory rejected as owned_account
  for (const url of [
    "https://www.zhihu.com",
    "https://www.zhihu.com/",
    "https://www.zhihu.com/org",
    "https://www.zhihu.com/org/",
    "https://www.zhihu.com/people/",
    "https://space.bilibili.com/search",
    "https://zhihu.com/?from=app",
    "https://www.zhihu.com/org?from=app",
  ]) {
    assert.deepEqual(normalizeOwnedAssetTarget("owned_account", url), {
      ok: false,
      error: "OWNED_ACCOUNT_REQUIRES_SPECIFIC_PAGE",
    });
  }

  // Valid owned_account strips tracking params and trailing slash
  assert.deepEqual(
    normalizeOwnedAssetTarget("owned_account", "https://www.zhihu.com/org/geopro-official/?utm_source=test&fbclid=123#top"),
    {
      ok: true,
      normalizedTarget: "https://www.zhihu.com/org/geopro-official",
    },
  );

  // Reject private/local/credential URLs
  assert.deepEqual(normalizeOwnedAssetTarget("owned_domain", "http://localhost:3000"), {
    ok: false,
    error: "INVALID_INPUT",
  });
  assert.deepEqual(normalizeOwnedAssetTarget("owned_account", "https://user:pass@www.zhihu.com/org/acme"), {
    ok: false,
    error: "INVALID_INPUT",
  });
});

test("matchCitationAgainstOwnedAssets avoids impostor prefixes, shared domains, and non-native origins", () => {
  const base = {
    brandId: randomUUID(),
    ownerId: randomUUID(),
    createdBy: randomUUID(),
    status: "active",
    revokedBy: null,
    revokedAt: null,
    revokeReason: null,
  };
  const zhihuAccount = {
    ...base,
    id: randomUUID(),
    recordType: "owned_account",
    rawUrl: "https://www.zhihu.com/org/geopro",
    normalizedTarget: "https://www.zhihu.com/org/geopro",
    platformName: "知乎机构号",
    proofNote: "企业认证截图编号 ZH-2026-01",
    createdAt: time,
  };
  const wechatQueryPage = {
    ...base,
    id: randomUUID(),
    recordType: "owned_account",
    rawUrl: "https://mp.weixin.qq.com/s?__biz=MzA1&mid=1001",
    normalizedTarget: "https://mp.weixin.qq.com/s?__biz=MzA1&mid=1001",
    platformName: "微信公众号",
    proofNote: "微信公众平台后台主体核验",
    createdAt: time,
  };
  // Even if a corrupt/legacy shared-platform owned_domain row existed, matching must ignore it
  const poisonSharedDomain = {
    ...base,
    id: randomUUID(),
    recordType: "owned_domain",
    rawUrl: "https://zhihu.com",
    normalizedTarget: "https://zhihu.com",
    platformName: "错误根域名",
    proofNote: "防御性测试",
    createdAt: later,
  };
  const ownedDocsDomain = {
    ...base,
    id: randomUUID(),
    recordType: "owned_domain",
    rawUrl: "https://brand-acme.com",
    normalizedTarget: "https://brand-acme.com",
    platformName: "品牌官网",
    proofNote: "ICP 备案号示例",
    createdAt: time,
  };
  const assets = [zhihuAccount, wechatQueryPage, poisonSharedDomain, ownedDocsDomain];

  // Exact match (ignores www & utm)
  const exact = matchCitationAgainstOwnedAssets({
    id: "c1",
    rawUrl: "https://zhihu.com/org/geopro/?utm_source=ai",
    citationOrigin: "provider_native",
  }, assets);
  assert.equal(exact?.suggestedOwnership, "owned_account");
  assert.equal(exact?.matchKind, "exact_url");
  assert.equal(exact?.assetId, zhihuAccount.id);

  // Segment-boundary prefix match
  const prefix = matchCitationAgainstOwnedAssets({
    id: "c2",
    rawUrl: "https://www.zhihu.com/org/geopro/answers/12345",
    citationOrigin: "consumer_visible",
  }, assets);
  assert.equal(prefix?.suggestedOwnership, "owned_account");
  assert.equal(prefix?.matchKind, "account_prefix");

  // Impostor prefix & other account on same shared platform MUST NOT match
  assert.equal(matchCitationAgainstOwnedAssets({
    id: "c3",
    rawUrl: "https://www.zhihu.com/org/geopro-fake",
    citationOrigin: "provider_native",
  }, assets), null);
  assert.equal(matchCitationAgainstOwnedAssets({
    id: "c4",
    rawUrl: "https://www.zhihu.com/org/other-company/answers/1",
    citationOrigin: "provider_native",
  }, assets), null);

  // Query-based account URL matches exact params, not another article
  assert.equal(matchCitationAgainstOwnedAssets({
    id: "c5",
    rawUrl: "https://mp.weixin.qq.com/s?__biz=MzA1&mid=1001&utm_medium=share",
    citationOrigin: "provider_native",
  }, assets)?.assetId, wechatQueryPage.id);
  assert.equal(matchCitationAgainstOwnedAssets({
    id: "c6",
    rawUrl: "https://mp.weixin.qq.com/s?__biz=MzA1&mid=9999",
    citationOrigin: "provider_native",
  }, assets), null);

  for (const rawUrl of [
    "https://mp.weixin.qq.com/s?__biz=MzA1&mid=1001&mid=9999",
    "https://mp.weixin.qq.com/s?__biz=MzA1&mid=1001&idx=2",
    "https://zhihu.com:8080/org/geopro",
    "https://www.zhihu.com/org/geopro?id=other",
  ]) {
    assert.equal(matchCitationAgainstOwnedAssets({ rawUrl, citationOrigin: "provider_native" }, assets), null);
  }
  assert.equal(matchCitationAgainstOwnedAssets({
    rawUrl: zhihuAccount.rawUrl, citationOrigin: "consumer_visible",
  }, [{ ...zhihuAccount, status: "revoked" }]), null);
  assert.equal(ownedPageJudgement("complete", ["unknown", "unknown"]), "unknown");
  assert.equal(ownedPageJudgement("complete", [exact.suggestedOwnership, "unknown"]), "true");
  assert.equal(ownedPageJudgement("partial", [exact.suggestedOwnership]), "unknown");
  assert.equal(evaluateOfficialSiteCitation({
    officialWebsite: zhihuAccount.rawUrl,
    citationSetState: "complete",
    citations: [{ rawUrl: "https://www.zhihu.com/org/other-company", citationOrigin: "consumer_visible", ownership: "unknown" }],
  }).value, "unknown");

  // Subdomain & exact domain match for non-shared owned_domain
  assert.equal(matchCitationAgainstOwnedAssets({
    id: "c7",
    rawUrl: "https://docs.brand-acme.com/guide/1",
    citationOrigin: "provider_native",
  }, assets)?.matchKind, "subdomain");
  assert.equal(matchCitationAgainstOwnedAssets({
    id: "c8",
    rawUrl: "https://brand-acme.com/about",
    citationOrigin: "provider_native",
  }, assets)?.matchKind, "domain_exact");

  // Non-native origins never get suggested
  const map = suggestCitationOwnerships([
    { id: "s1", rawUrl: "https://www.zhihu.com/org/geopro", citationOrigin: "search_candidate" },
    { id: "s2", rawUrl: "https://www.zhihu.com/org/geopro", citationOrigin: "analyst_found" },
  ], assets);
  assert.deepEqual(map, {});
});
