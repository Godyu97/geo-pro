import assert from "node:assert/strict";
import { test } from "node:test";

import { isWorkspaceSectionActive, resolveWorkspaceSection } from "../../src/components/layout/workspace-section.ts";
import { resolveSidebarBrandId, sidebarEntryHref } from "../../src/components/layout/sidebar-brand.ts";
import { workspaceEntryHrefs } from "../../src/components/layout/module-links.ts";

test("workspace location follows the current dashboard section", () => {
  assert.equal(resolveWorkspaceSection("/dashboard"), "overview");
  assert.equal(resolveWorkspaceSection("/dashboard/"), "overview");
  assert.equal(resolveWorkspaceSection("/dashboard?ready=1"), "overview");
  assert.equal(resolveWorkspaceSection("/dashboard/assistant"), "assistant");
  assert.equal(resolveWorkspaceSection("/dashboard/admin"), "admin");
  assert.equal(resolveWorkspaceSection("/dashboard/admin/brands/brand-1"), "admin");
  assert.equal(resolveWorkspaceSection("/dashboard/maintenance/support"), "maintenance");
  assert.equal(resolveWorkspaceSection("/dashboard/settings/team"), "settings");
  assert.equal(resolveWorkspaceSection("/dashboard/brands/brand-1/facts"), "brands");
  assert.equal(resolveWorkspaceSection("/dashboard/brands/questions"), "prompts");
  assert.equal(resolveWorkspaceSection("/dashboard/brands/brand-1/questions"), "prompts");
  assert.equal(resolveWorkspaceSection("/dashboard/monitoring/evidence/obs-1"), "monitoring");
  assert.equal(resolveWorkspaceSection("/dashboard/optimization/task-1"), "optimization");
  assert.equal(resolveWorkspaceSection("/dashboard/content/batches/batch-1"), "content");
  assert.equal(resolveWorkspaceSection("/dashboard/reports/shares"), "reports");
  assert.equal(resolveWorkspaceSection("/dashboard/commercial/orders"), "orders");
  assert.equal(resolveWorkspaceSection("/dashboard/commercial/deliveries/item"), "deliveries");
  assert.equal(resolveWorkspaceSection("/dashboard/commercial/entitlements"), "entitlements");
  assert.equal(resolveWorkspaceSection("/dashboard/unknown"), "workspace");
  assert.equal(resolveWorkspaceSection("/login"), "workspace");
});

test("sidebar active state matches the section and ignores lookalike prefixes", () => {
  for (const [id, href] of Object.entries(workspaceEntryHrefs)) {
    assert.equal(isWorkspaceSectionActive(href, id), true);
  }
  assert.equal(isWorkspaceSectionActive("/dashboard/monitoring/overview", "monitoring"), true);
  assert.equal(isWorkspaceSectionActive("/dashboard/monitoring/overview", "overview"), false);
  assert.equal(isWorkspaceSectionActive("/dashboard/brands", "brands"), true);
  assert.equal(isWorkspaceSectionActive("/dashboard/brand", "brands"), false);
  assert.equal(isWorkspaceSectionActive("/dashboard", "prompts"), false);
});

test("sidebar resolves single valid brandId from brand paths or query and scopes target entries", () => {
  const brandId = "674a4755-73c4-4784-94d6-1d2f129bbfcd";
  const otherId = "16234aa9-4a5b-4c8e-9887-d1c9b5f854ae";

  assert.equal(resolveSidebarBrandId(`/dashboard/brands/${brandId}`, []), brandId);
  assert.equal(resolveSidebarBrandId(`/dashboard/brands/${brandId}/facts`, []), brandId);
  assert.equal(resolveSidebarBrandId(`/dashboard/brands/${brandId}/questions`, []), brandId);
  assert.equal(resolveSidebarBrandId(`/dashboard/brands/${brandId}`, [otherId]), brandId);
  assert.equal(resolveSidebarBrandId("/dashboard/brands/questions", [brandId]), brandId);
  assert.equal(resolveSidebarBrandId("/dashboard/monitoring/overview", [brandId]), brandId);
  assert.equal(resolveSidebarBrandId("/dashboard/brands/questions", []), undefined);
  assert.equal(resolveSidebarBrandId("/dashboard/brands/new", []), undefined);
  assert.equal(resolveSidebarBrandId("/dashboard/monitoring/overview", ["not-a-uuid"]), undefined);
  assert.equal(resolveSidebarBrandId("/dashboard/monitoring/overview", [brandId, otherId]), undefined);

  assert.equal(resolveSidebarBrandId("/dashboard/monitoring/evidence/obs-1", [], brandId), brandId);
  assert.equal(resolveSidebarBrandId("/dashboard/content/versions/ver-1", [], brandId), brandId);
  assert.equal(resolveSidebarBrandId("/dashboard/monitoring/evidence/obs-1", [otherId], brandId), brandId);
  assert.equal(resolveSidebarBrandId("/dashboard/content/versions/ver-1", [otherId], brandId), brandId);
  assert.equal(resolveSidebarBrandId(`/dashboard/brands/${otherId}/facts`, [], brandId), otherId);
  assert.equal(resolveSidebarBrandId("/dashboard/monitoring/evidence/obs-1", [], "not-a-uuid"), undefined);
  assert.equal(resolveSidebarBrandId("/dashboard/monitoring/evidence/obs-1", [otherId], "not-a-uuid"), otherId);

  const scopedEntries = [
    ["monitoring", "/dashboard/monitoring/overview"],
    ["prompts", "/dashboard/brands/questions"],
    ["citations", "/dashboard/monitoring/answers"],
    ["competitors", "/dashboard/monitoring/competitors"],
    ["optimization", "/dashboard/optimization"],
    ["content", "/dashboard/content"],
    ["reports", "/dashboard/reports"],
    ["assistant", "/dashboard/assistant"],
    ["settings", "/dashboard/settings"],
  ];
  for (const [section, href] of scopedEntries) {
    assert.equal(sidebarEntryHref(section, href, brandId), `${href}?brandId=${brandId}`);
    assert.equal(sidebarEntryHref(section, href, undefined), href);
  }

  assert.equal(sidebarEntryHref("brands", "/dashboard/brands", brandId), "/dashboard/brands");
  assert.equal(sidebarEntryHref("overview", "/dashboard", brandId), "/dashboard");
  assert.equal(sidebarEntryHref("maintenance", "/dashboard/maintenance", brandId), "/dashboard/maintenance");
});
