import assert from "node:assert/strict";
import { test } from "node:test";

import { buildBrandSwitchHref, resolveActiveBrandId } from "../../src/components/layout/brand-switcher-routing.ts";

const brandA = "674a4755-73c4-4784-94d6-1d2f129bbfcd";
const brandB = "16234aa9-4a5b-4c8e-9887-d1c9b5f854ae";
const outsiderBrand = "3e1fda0c-1111-4444-8888-000000000001";

test("resolveActiveBrandId prefers authorized URL brand, then default brand on brand-scoped pages", () => {
  const accessible = [brandB, brandA];

  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/monitoring/overview",
    brandIds: [brandA],
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), brandA);

  assert.equal(resolveActiveBrandId({
    pathname: `/dashboard/brands/${brandA}/facts`,
    brandIds: [],
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), brandA);

  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/monitoring/overview",
    brandIds: [],
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), brandB);

  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard",
    brandIds: [],
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), brandB);

  // Unauthorized or cross-group admin-viewed brand must not be highlighted as owned/authorized switcher item.
  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/monitoring/overview",
    brandIds: [outsiderBrand],
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), null);

  // Multi-brand list / admin / maintenance without explicit URL brand leaves selection neutral.
  for (const path of ["/dashboard/brands", "/dashboard/brands/new", "/dashboard/admin", `/dashboard/admin/brands/${brandA}`, "/dashboard/maintenance/capabilities"]) {
    assert.equal(resolveActiveBrandId({
      pathname: path,
      brandIds: [],
      accessibleBrandIds: accessible,
      defaultBrandId: brandB,
    }), null);
  }

  // Single-brand user sees that brand consistently.
  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/brands",
    brandIds: [],
    accessibleBrandIds: [brandA],
    defaultBrandId: brandA,
  }), brandA);

  // Detail routes with authorized contextBrandId select the resource brand over defaultBrandId or tampered query.
  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/monitoring/evidence/obs-1",
    brandIds: [],
    contextBrandId: brandA,
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), brandA);
  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/content/versions/ver-1",
    brandIds: [],
    contextBrandId: brandA,
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), brandA);
  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/monitoring/evidence/obs-1",
    brandIds: [brandB],
    contextBrandId: brandA,
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), brandA);

  // Unauthorized or cross-group admin contextBrandId resolves to null for multi-brand and single-brand users.
  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/monitoring/evidence/obs-1",
    brandIds: [],
    contextBrandId: outsiderBrand,
    accessibleBrandIds: accessible,
    defaultBrandId: brandB,
  }), null);
  assert.equal(resolveActiveBrandId({
    pathname: "/dashboard/content/versions/ver-1",
    brandIds: [],
    contextBrandId: outsiderBrand,
    accessibleBrandIds: [brandA],
    defaultBrandId: brandA,
  }), null);
});

test("buildBrandSwitchHref stays on module, replaces brandId or [id], and strips brand-specific params", () => {
  assert.equal(
    buildBrandSwitchHref(
      "/dashboard/monitoring/overview",
      new URLSearchParams({
        brandId: brandA,
        sourceMode: "model_api",
        region: "CN",
        channel: "c199cd39-6efc-42eb-9021-98fcc5f3bb05@2",
        promptSetId: "b9a70394-0813-4821-9ac5-1252d773ee38",
      }),
      brandB,
    ),
    `/dashboard/monitoring/overview?brandId=${brandB}&sourceMode=model_api&region=CN`,
  );

  assert.equal(
    buildBrandSwitchHref(
      "/dashboard/monitoring/answers",
      new URLSearchParams({
        brandId: brandA,
        track: "model_api",
        cluster: "2aba93f5-1111-4444-8888-000000000001",
        promptSetId: "b9a70394-0813-4821-9ac5-1252d773ee38",
        questionId: "11111111-1111-4444-8888-000000000001",
        q: "brandA keyword",
      }),
      brandB,
    ),
    `/dashboard/monitoring/answers?brandId=${brandB}&track=model_api`,
  );

  assert.equal(
    buildBrandSwitchHref(
      "/dashboard/monitoring/new",
      new URLSearchParams({
        brandId: brandA,
        promptSetId: "b9a70394-0813-4821-9ac5-1252d773ee38",
        planId: "22222222-1111-4444-8888-000000000001",
        error: "CONFLICT",
      }),
      brandB,
    ),
    `/dashboard/monitoring/new?brandId=${brandB}`,
  );

  assert.equal(
    buildBrandSwitchHref(
      "/dashboard/content",
      new URLSearchParams({
        brandId: brandA,
        cluster: "cluster-a",
        primaryPage: "https://brand-a.example/page",
        taskId: "33333333-1111-4444-8888-000000000001",
      }),
      brandB,
    ),
    `/dashboard/content?brandId=${brandB}`,
  );

  assert.equal(
    buildBrandSwitchHref(
      "/dashboard/optimization",
      new URLSearchParams({
        brandId: brandA,
        status: "open",
        priority: "high",
        cluster: "cluster-a",
        q: "brandA",
      }),
      brandB,
    ),
    `/dashboard/optimization?brandId=${brandB}&status=open&priority=high`,
  );

  assert.equal(
    buildBrandSwitchHref(
      "/dashboard/reports",
      new URLSearchParams({
        brandId: brandA,
        snapshotId: "9359028f-1111-4444-8888-000000000001",
        publicationId: "44444444-1111-4444-8888-000000000001",
        metric: "mentionRate",
        question: "q1",
        window: "before",
      }),
      brandB,
    ),
    `/dashboard/reports?brandId=${brandB}`,
  );

  // /dashboard/brands/[id]/* replaces the [id] segment and drops brand-scoped queries.
  assert.equal(
    buildBrandSwitchHref(
      `/dashboard/brands/${brandA}/facts`,
      new URLSearchParams({ fact: "ea20528a-4ffa-4edd-a916-332cdca2c113", after: "cursor-1" }),
      brandB,
    ),
    `/dashboard/brands/${brandB}/facts`,
  );
  assert.equal(
    buildBrandSwitchHref(
      `/dashboard/brands/${brandA}/questions`,
      new URLSearchParams({ version: "b9a70394-0813-4821-9ac5-1252d773ee38" }),
      brandB,
    ),
    `/dashboard/brands/${brandB}/questions`,
  );
  assert.equal(
    buildBrandSwitchHref(`/dashboard/brands/${brandA}`, new URLSearchParams(), brandB),
    `/dashboard/brands/${brandB}`,
  );

  // Static /dashboard/brands/* routes keep query mode.
  assert.equal(
    buildBrandSwitchHref("/dashboard/brands/questions", new URLSearchParams({ brandId: brandA }), brandB),
    `/dashboard/brands/questions?brandId=${brandB}`,
  );
  assert.equal(
    buildBrandSwitchHref("/dashboard/brands/stores", new URLSearchParams({ brandId: brandA }), brandB),
    `/dashboard/brands/stores?brandId=${brandB}`,
  );

  // Single-resource detail routes redirect back to the module's collection route for the new brand.
  assert.equal(
    buildBrandSwitchHref("/dashboard/monitoring/runs/run-1", new URLSearchParams(), brandB),
    `/dashboard/monitoring/overview?brandId=${brandB}`,
  );
  assert.equal(
    buildBrandSwitchHref("/dashboard/monitoring/evidence/obs-1", new URLSearchParams(), brandB),
    `/dashboard/monitoring/answers?brandId=${brandB}`,
  );
  assert.equal(
    buildBrandSwitchHref("/dashboard/optimization/task-1", new URLSearchParams(), brandB),
    `/dashboard/optimization?brandId=${brandB}`,
  );
  assert.equal(
    buildBrandSwitchHref("/dashboard/content/briefs/brief-1", new URLSearchParams(), brandB),
    `/dashboard/content?brandId=${brandB}`,
  );
  assert.equal(
    buildBrandSwitchHref("/dashboard/reports/shares/share-1", new URLSearchParams(), brandB),
    `/dashboard/reports/shares?brandId=${brandB}`,
  );

  // Brand list / overview / admin routes.
  assert.equal(
    buildBrandSwitchHref("/dashboard/brands", new URLSearchParams(), brandB),
    `/dashboard/brands/${brandB}`,
  );
  assert.equal(
    buildBrandSwitchHref("/dashboard", new URLSearchParams({ brandId: brandA }), brandB),
    `/dashboard?brandId=${brandB}`,
  );
  assert.equal(
    buildBrandSwitchHref("/dashboard/admin", new URLSearchParams(), brandB),
    `/dashboard?brandId=${brandB}`,
  );
});
