import assert from "node:assert/strict";
import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import nextEnv from "@next/env";

async function loadDevelopmentHandoff() {
  let handoff;
  try {
    handoff = JSON.parse(await readFile("tmp/dev/accounts.json", "utf8"));
  } catch {
    throw new Error("A valid private development handoff is required at tmp/dev/accounts.json.");
  }

  nextEnv.loadEnvConfig(process.cwd(), true);
  const base = URL.parse(handoff.environment?.baseUrl ?? "");
  const auth = URL.parse(process.env.BETTER_AUTH_URL ?? "");
  assert.ok(base && auth && base.origin === auth.origin && ["http:", "https:"].includes(base.protocol)
    && base.pathname === "/" && !base.username && !base.password && !base.hash && !base.search,
  "The handoff must target the configured development application origin.");

  const addresses = await lookup(base.hostname.replace(/^\[|\]$/g, ""), { all: true }).catch(() => []);
  const localAddresses = new Set(Object.values(networkInterfaces()).flat().map(({ address }) => address));
  assert.ok(addresses.length && addresses.every(({ address }) => localAddresses.has(address)),
    "The configured development application must run on this host.");

  assert.ok(process.env.GEO_BRANDS_FIXTURE !== "1" && process.env.GEO_FUNCTIONAL_MOCK !== "1",
    "Start the development application without fixture or functional-mock modes.");
  const brand = handoff.brands?.primary;
  assert.ok(typeof brand?.id === "string" && brand.id && typeof brand.name === "string",
    "The handoff must identify a persistent primary brand.");
  return { base, brand, accounts: handoff.accounts, channel: handoff.sharedResources?.verifiedChannel };
}

async function request(base, path, { cookie, method = "GET", body, query } = {}) {
  const target = new URL(path, base);
  assert.ok(target.origin === base.origin, "The verification request must stay on the development origin.");
  if (query) target.search = new URLSearchParams(query).toString();
  const headers = new Headers({ Accept: "application/json", Origin: base.origin });
  if (cookie) headers.set("Cookie", cookie);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  try {
    return await fetch(target, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error(`Could not reach the development application at ${path}.`);
  }
}

async function readJson(response, status, label) {
  assert.equal(response.status, status, label);
  try {
    return await response.json();
  } catch {
    throw new Error(`${label}: expected a JSON response.`);
  }
}

async function signIn(t, base, account, role) {
  assert.ok(account?.id && account.email && account.password, `Missing persistent ${role} account.`);
  const credentials = {
    method: "POST",
    body: { email: account.email, password: account.password },
  };
  let response = await request(base, "/api/auth/sign-in/email", credentials);
  const retryAfter = Number(response.headers.get("x-retry-after"));
  if (response.status === 429 && retryAfter > 0 && retryAfter <= 20) {
    await delay(retryAfter * 1_000);
    response = await request(base, "/api/auth/sign-in/email", credentials);
  }
  const signedIn = await readJson(response, 200, `${role} sign-in`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";", 1)[0]).join("; ");
  assert.ok(cookie, `${role} sign-in must return a session cookie.`);
  t.after(async () => {
    const reply = await request(base, "/api/auth/sign-out", { method: "POST", cookie, body: {} });
    assert.equal(reply.status, 200, `${role} sign-out`);
  });
  assert.ok(signedIn?.user?.id === account.id, `${role} identity must match the private handoff.`);
  return cookie;
}

test("persistent development workspace", async (t) => {
  const { base, brand, accounts, channel } = await loadDevelopmentHandoff();
  const health = await readJson(await request(base, "/api/health"), 200, "application health");
  assert.equal(health.status, "ok");
  const query = { brandId: brand.id };
  const ownerCookie = await signIn(t, base, accounts?.owner, "owner");
  const adminCookie = await signIn(t, base, accounts?.admin, "platform administrator");

  await t.test("owner session and saved brand", async () => {
    const session = await readJson(await request(base, "/api/auth/get-session", { cookie: ownerCookie }), 200, "session lookup");
    assert.ok(session?.user?.id === accounts.owner.id, "The active session must belong to the persisted owner.");
    const record = await readJson(await request(base, "/api/brands", {
      cookie: ownerCookie,
      query: { id: brand.id },
    }), 200, "saved brand lookup");
    assert.ok(record.id === brand.id, "The brand read must return the requested persistent brand.");
  });

  await t.test("sampling protocols and evidence use the selected brand", async () => {
    const protocols = await readJson(await request(base, "/api/monitoring/protocols", {
      cookie: ownerCookie, query,
    }), 200, "sampling protocols");
    assert.ok(protocols.brands?.some((entry) => entry.id === brand.id && entry.canWrite), "The owner must have write access to the selected sampling scope.");
    const result = await readJson(await request(base, "/api/monitoring/answers", {
      cookie: ownerCookie, query,
    }), 200, "saved answers");
    assert.ok(result.scope?.brandId === brand.id, "The response must retain the selected evidence scope.");
    assert.ok(Array.isArray(result.answers), "Expected the persisted answer list.");
    t.diagnostic(`Saved answers returned: ${result.answers.length}`);
  });

  await t.test("platform administrator can read frozen cross-group sampling protocols and associated run tracks", async (check) => {
    assert.ok(accounts.admin?.personalGroupId && brand.groupId && accounts.admin.personalGroupId !== brand.groupId,
      "The persisted administrator and the selected brand must be in different groups.");
    const path = "/api/monitoring/protocols";
    const owner = await readJson(await request(base, path, { cookie: ownerCookie, query }), 200, "owner sampling protocols");
    const admin = await readJson(await request(base, path, { cookie: adminCookie, query }), 200, "administrator sampling protocols");
    assert.ok(isDeepStrictEqual(admin.brands, [{ id: brand.id, canWrite: false, canPin: false }]));
    assert.ok(admin.protocols.length > 0 && admin.protocols.every((protocol) =>
      protocol.brandId === brand.id && protocol.status === "frozen"));
    const frozen = owner.protocols.filter((protocol) => protocol.status === "frozen");
    assert.ok(frozen.length > 0 && frozen.every((protocol) =>
      admin.protocols.some((entry) => isDeepStrictEqual(entry, protocol))), "The administrator must see the same frozen scope.");
    const pin = owner.pins[0];
    assert.ok(pin && ["model_api", "consumer_ui"].includes(pin.track)
      && admin.pins.some((entry) => isDeepStrictEqual(entry, pin)), "The administrator must see a stored run and its track.");
    // The existing pin is idempotent if an authorized owner resubmits it.
    const denied = await readJson(await request(base, `/api/monitoring/runs/${pin.runId}/protocol`, {
      cookie: adminCookie, method: "POST", body: { protocolId: pin.protocolId, version: pin.version },
    }), 404, "administrator pin");
    assert.equal(denied.error?.code, "NOT_FOUND");
    const unscoped = await readJson(await request(base, path, { cookie: adminCookie }), 200, "unscoped administrator protocols");
    assert.ok(unscoped.brands.every((entry) => entry.id !== brand.id), "Cross-group reading requires an explicit brand.");
    check.diagnostic(`Frozen protocols returned: ${admin.protocols.length}; associated runs: ${admin.pins.length}`);
  });

  await t.test("administrator can follow a brand quota link and read the same settled sampling costs", async (check) => {
    const path = "/dashboard/settings/usage";
    const settings = await request(base, "/dashboard/settings", { cookie: adminCookie, query });
    assert.equal(settings.status, 200);
    assert.ok((await settings.text()).includes(`href="${path}?brandId=${brand.id}"`), "Quota link must keep the selected brand.");

    async function settledRows(cookie) {
      const response = await request(base, path, { cookie, query: { ...query, kind: "sampling", state: "settled" } });
      assert.equal(response.status, 200);
      const html = await response.text();
      const body = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/.exec(html)?.[1] ?? "";
      return Array.from(body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g), ([, row]) =>
        Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g), ([, cell]) => cell.replace(/<[^>]+>/g, "").trim()));
    }

    const ownerRows = await settledRows(ownerCookie);
    const slots = ownerRows.filter(([, , , actual, slot]) => /[A-Z]{3}/.test(actual) && /^[a-f0-9-]{36}$/i.test(slot))
      .map((row) => row[4]);
    assert.ok(slots.length > 0,
      "Expected a settled sampling slot with a known cost in its original currency.");
    assert.ok(isDeepStrictEqual(await settledRows(adminCookie), ownerRows), "Settled sampling rows must match the owner's.");
    const unscoped = await request(base, path, { cookie: adminCookie });
    assert.equal(unscoped.status, 200);
    const html = await unscoped.text();
    assert.ok(slots.every((slot) => !html.includes(slot)), "Cross-group usage requires an explicit brand.");
    check.diagnostic(`Settled sampling rows returned: ${ownerRows.length}`);

    // Preview checks monitoring write access without reserving quota or contacting a supplier.
    assert.ok(channel?.id && channel.kind && brand.promptSet?.id, "Expected the registered channel and prompt set.");
    const denied = await readJson(await request(base, "/api/monitoring/runs", {
      cookie: adminCookie, method: "POST", body: {
        action: "preview", brandId: brand.id, promptSetId: brand.promptSet.id, track: channel.kind,
        repeats: 1, requestedNetworkMode: "off", channelIds: [channel.id], ceiling: null,
      },
    }), 404, "cross-group monitoring preview");
    assert.equal(denied.error?.code, "NOT_FOUND");
  });

  await t.test("administrator can view the selected brand's quote orders without registration access", async (check) => {
    const path = "/dashboard/commercial/orders";
    const settings = await request(base, "/dashboard/settings", { cookie: adminCookie, query });
    assert.equal(settings.status, 200);
    assert.ok((await settings.text()).includes(`href="${path}?brandId=${brand.id}"`), "Orders link must keep the selected brand.");
    const page = await request(base, path, { cookie: adminCookie, query });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes(`href="/dashboard/settings?brandId=${brand.id}"`));
    assert.ok(!html.includes('id="service-order-brand"'), "Cross-group viewing must not offer registration.");

    const api = "/api/commercial/orders";
    const owner = await readJson(await request(base, api, { cookie: ownerCookie, query }), 200, "owner orders");
    const admin = await readJson(await request(base, api, { cookie: adminCookie, query }), 200, "administrator orders");
    assert.ok(owner.orders.length > 0 && owner.orders.every((order) => order.brandId === brand.id));
    assert.ok(isDeepStrictEqual(admin.orders, owner.orders), "Scoped orders and payment states must match the owner's.");
    assert.ok(admin.orders.every((order) => html.includes(`dateTime="${order.createdAt}"`)), "Page must render the saved orders.");
    const unscoped = await readJson(await request(base, api, { cookie: adminCookie }), 200, "unscoped orders");
    assert.ok(unscoped.orders.every((order) => order.brandId !== brand.id), "Cross-group orders require a selected brand.");
    check.diagnostic(`Saved quote orders returned: ${admin.orders.length}`);
  });

  await t.test("administrator can view a selected brand's entitlement versions and usage without write access", async (check) => {
    const path = "/dashboard/commercial/entitlements";
    const api = "/api/commercial/entitlements";
    const settings = await request(base, "/dashboard/settings", { cookie: adminCookie, query });
    assert.equal(settings.status, 200);
    assert.ok((await settings.text()).includes(`href="${path}?brandId=${brand.id}"`), "Entitlements link must keep the brand.");
    const page = await request(base, path, { cookie: adminCookie, query });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes(`href="/dashboard/settings?brandId=${brand.id}"`));
    assert.ok(!/id="service-entitlement-(?:brand|usage-|revise-)/.test(html), "Cross-group viewing must hide all write controls.");

    const owner = await readJson(await request(base, api, { cookie: ownerCookie, query }), 200, "owner entitlements");
    const admin = await readJson(await request(base, api, { cookie: adminCookie, query }), 200, "administrator entitlements");
    assert.ok(isDeepStrictEqual(admin.entitlements, owner.entitlements), "Versions and their usage must match the owner's.");
    assert.ok(admin.entitlements.some((row) => row.version === 1 && row.usages.length > 0), "Expected historical usage on v1.");
    for (const row of admin.entitlements) {
      assert.ok(row.brandId === brand.id && html.includes(`id="service-entitlement-${row.id}"`), "Expected the selected brand's version.");
    }
    const unscoped = await readJson(await request(base, api, { cookie: adminCookie }), 200, "unscoped entitlements");
    assert.ok(unscoped.entitlements.every((row) => row.brandId !== brand.id), "Cross-group entitlements require a selected brand.");
    check.diagnostic(`Saved entitlement versions returned: ${admin.entitlements.length}`);
  });

  await t.test("platform administrator can list cross-group sampling plans with read-only access", async (check) => {
    assert.ok(accounts.admin?.personalGroupId && brand.groupId && accounts.admin.personalGroupId !== brand.groupId,
      "The persisted administrator and the selected brand must be in different groups.");
    const path = "/api/monitoring/plans";
    const owner = await readJson(await request(base, path, { cookie: ownerCookie, query }), 200, "owner sampling plans");
    const admin = await readJson(await request(base, path, { cookie: adminCookie, query }), 200, "administrator sampling plans");
    assert.ok(Array.isArray(owner.plans) && owner.plans.every((plan) => plan.brandId === brand.id),
      "The plan list must belong to the requested brand.");
    assert.ok(isDeepStrictEqual(admin.plans, owner.plans), "Administrator and owner should see the same stored plans.");
    check.diagnostic(`Saved sampling plans returned: ${admin.plans.length}`);

    const plan = admin.plans[0];
    if (!plan) {
      check.diagnostic("The selected brand has no plans for checking write authorization.");
      return;
    }
    // No plan phase supports a transition to draft, even when the actor can write.
    const denied = await readJson(await request(base, path, {
      cookie: adminCookie, method: "POST", body: { action: "transition", planId: plan.id, phase: "draft" },
    }), 404, "administrator plan transition");
    assert.equal(denied.error?.code, "NOT_FOUND");
  });

  for (const [name, path, collection] of [
    ["optimization tasks", "/api/optimization/tasks", "tasks"],
    ["content briefs", "/api/content", "briefs"],
    ["retest snapshots", "/api/reports", "snapshots"],
  ]) {
    await t.test(name, async (check) => {
      const result = await readJson(await request(base, path, { cookie: ownerCookie, query }), 200, name);
      assert.ok(Array.isArray(result[collection]), `Expected the ${collection} collection.`);
      check.diagnostic(`Records returned by the selected scope: ${result[collection].length}`);
    });
  }

  await t.test("platform administrator can read cross-group observation plans and saved checkpoints", async (check) => {
    assert.ok(accounts.admin?.personalGroupId && brand.groupId && accounts.admin.personalGroupId !== brand.groupId,
      "The persisted administrator and the selected brand must be in different groups.");
    const path = "/api/reports/observations";
    const owner = await readJson(await request(base, path, { cookie: ownerCookie, query }), 200, "owner observations");
    const admin = await readJson(await request(base, path, { cookie: adminCookie, query }), 200, "administrator observations");
    assert.ok(Array.isArray(owner.observations) && owner.observations.length > 0
      && owner.observations.every((item) => item.brandId === brand.id),
    "The selected brand must have a saved observation plan.");
    assert.ok(isDeepStrictEqual(admin.observations, owner.observations),
      "Administrator and owner should see the same observation plans, frozen scope, and saved checkpoints.");
    check.diagnostic(`Saved observation plans returned: ${admin.observations.length}`);

    // A future business date cannot be saved even by an authorized writer.
    const checkpointPath = `${path}/${admin.observations[0].id}/checkpoints`;
    const denied = await readJson(await request(base, checkpointPath, {
      cookie: adminCookie, method: "POST", body: { checkpoint: "d7", today: "9999-12-31", requestedMode: "formal" },
    }), 404, "administrator checkpoint write");
    assert.equal(denied.error?.code, "NOT_FOUND");
  });

  await t.test("platform administrator can read a saved cross-group intervention batch", async (check) => {
    assert.ok(accounts.admin?.personalGroupId && brand.groupId && accounts.admin.personalGroupId !== brand.groupId,
      "The persisted administrator and the selected brand must be in different groups.");
    const path = "/dashboard/reports/interventions";
    const ownerPage = await request(base, path, { cookie: ownerCookie, query });
    assert.equal(ownerPage.status, 200, "owner intervention batches page");
    const batchId = /aria-labelledby="intervention-batch-([a-zA-Z0-9-]+)"/.exec(await ownerPage.text())?.[1];
    assert.ok(batchId, "The selected brand must have a saved intervention batch.");

    const adminPage = await request(base, path, { cookie: adminCookie, query });
    assert.equal(adminPage.status, 200, "administrator intervention batches page");
    assert.ok((await adminPage.text()).includes(`aria-labelledby="intervention-batch-${batchId}"`),
      "The administrator page must render the same saved batch.");

    const detailPath = `/api/reports/interventions/${batchId}`;
    const owner = await readJson(await request(base, detailPath, { cookie: ownerCookie }), 200, "owner intervention batch");
    const admin = await readJson(await request(base, detailPath, { cookie: adminCookie }), 200, "administrator intervention batch");
    assert.ok(owner.batch?.id === batchId && owner.batch.brandId === brand.id && Array.isArray(owner.batch.pages),
      "The detail must return the selected brand's saved batch and page records.");
    assert.ok(isDeepStrictEqual(admin.batch, owner.batch), "Administrator and owner should see the same batch and effective point.");
    check.diagnostic(`Saved intervention batch: ${admin.batch.status}; pages: ${admin.batch.pages.length}`);
  });

  await t.test("platform administrator can read cross-group white-label share history", async (check) => {
    assert.ok(accounts.admin?.personalGroupId && brand.groupId && accounts.admin.personalGroupId !== brand.groupId,
      "The persisted administrator and the selected brand must be in different groups.");
    const path = "/dashboard/reports/shares";
    const api = "/api/reports/shares";
    const settings = await request(base, "/dashboard/settings", { cookie: adminCookie, query });
    assert.equal(settings.status, 200, "administrator settings page");
    assert.ok((await settings.text()).includes(`href="${path}?brandId=${brand.id}"`),
      "Settings white-label shares link must preserve the cross-group brand.");

    const ownerPage = await request(base, path, { cookie: ownerCookie, query });
    const adminPage = await request(base, path, { cookie: adminCookie, query });
    assert.equal(ownerPage.status, 200, "owner share history");
    assert.equal(adminPage.status, 200, "administrator share history");
    const shareIds = (html) => Array.from(html.matchAll(/<article aria-labelledby="whitelabel-share-([a-zA-Z0-9-]+)"/g), ([, id]) => id);
    const ownerShares = shareIds(await ownerPage.text());
    assert.ok(ownerShares.length >= 2, "The selected brand must have at least two saved shares.");
    const adminHtml = await adminPage.text();
    assert.ok(isDeepStrictEqual(shareIds(adminHtml), ownerShares),
      "The administrator must see the same share records as the owner.");
    assert.ok(adminHtml.includes(`href="/dashboard/settings?brandId=${brand.id}"`),
      "Cross-group share history must keep the back-to-settings link with brandId.");
    assert.ok(adminHtml.includes(`href="/dashboard/reports?brandId=${brand.id}"`),
      "Cross-group share history must keep the back-to-reports link with brandId.");
    assert.ok(!adminHtml.includes("<form"), "Cross-group share history must not render forms.");
    assert.ok(!adminHtml.includes('id="whitelabel-share-brand"'), "Cross-group share history must not render create form fields.");
    assert.ok(!adminHtml.includes(`href="${path}/`), "Cross-group share history must not expose controlled preview links.");

    const targetShareId = ownerShares[0];
    const futureExpiry = new Date(Date.now() + 86_400_000).toISOString();
    const createDenied = await readJson(await request(base, api, {
      cookie: adminCookie,
      method: "POST",
      body: { brandId: brand.id, snapshotId: crypto.randomUUID(), expiresAt: futureExpiry },
    }), 404, "administrator share create");
    assert.equal(createDenied.error?.code, "NOT_FOUND");
    const revokeDenied = await readJson(await request(base, `${api}/${targetShareId}/revoke`, {
      cookie: adminCookie,
      method: "POST",
    }), 404, "administrator share revoke");
    assert.equal(revokeDenied.error?.code, "NOT_FOUND");
    const previewGetDenied = await readJson(await request(base, `${api}/${targetShareId}`, {
      cookie: adminCookie,
    }), 404, "administrator share preview GET");
    assert.equal(previewGetDenied.error?.code, "NOT_FOUND");
    const previewPostDenied = await readJson(await request(base, `${api}/${targetShareId}`, {
      cookie: adminCookie,
      method: "POST",
    }), 404, "administrator share preview POST");
    assert.equal(previewPostDenied.error?.code, "NOT_FOUND");

    const ownerReread = await request(base, path, { cookie: ownerCookie, query });
    assert.equal(ownerReread.status, 200, "owner share history reread");
    assert.ok(isDeepStrictEqual(shareIds(await ownerReread.text()), ownerShares),
      "Denied administrator requests must leave saved shares unchanged.");

    const unscoped = await request(base, path, { cookie: adminCookie });
    assert.equal(unscoped.status, 200, "unscoped administrator share history");
    assert.ok(shareIds(await unscoped.text()).every((id) => !ownerShares.includes(id)),
      "Cross-group share history requires an explicit brand.");
    check.diagnostic(`Saved shares returned: ${ownerShares.length}`);
  });

  await t.test("content briefs and versions support filtered readback", async (check) => {
    const unfiltered = await readJson(await request(base, "/api/content", { cookie: ownerCookie, query }), 200, "unfiltered content");
    assert.ok(Array.isArray(unfiltered.briefs) && Array.isArray(unfiltered.versions));
    const filtered = await readJson(await request(base, "/api/content", {
      cookie: ownerCookie,
      query: { ...query, briefStatus: "confirmed", versionStatus: "published", channel: "primary_page" },
    }), 200, "filtered content");
    assert.ok(filtered.briefs.every((item) => item.brief.status === "confirmed"));
    assert.ok(filtered.versions.every((item) => item.isPublished === true && item.targetChannel === "primary_page"));
    check.diagnostic(`Filtered briefs=${filtered.briefs.length}, published primary_page versions=${filtered.versions.length}`);
  });

  const readOnlyCookie = await signIn(t, base, accounts?.readonly, "read-only");
  const outsiderCookie = await signIn(t, base, accounts?.outsider, "outsider");

  await t.test("reports retain the verified publication when opening the retest baseline selector", async (check) => {
    const cookie = await signIn(check, base, accounts?.member, "member");
    const reports = "/dashboard/reports";
    const monitoring = "/dashboard/monitoring/new";
    const list = await request(base, reports, { cookie, query });
    assert.equal(list.status, 200);
    const html = await list.text();
    assert.ok(html.includes(`href="${monitoring}?brandId=${brand.id}"`));
    const options = /<select[^>]*id="comparison-publication"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1];
    assert.ok(options, "Expected the member's publication selector.");
    for (const [, publicationId] of options.matchAll(/<option[^>]*value="([a-f0-9-]{36})"/gi)) {
      const detail = await request(base, `/dashboard/content/publications/${publicationId}`, { cookie });
      assert.equal(detail.status, 200);
      const params = { ...query, publicationId };
      const search = new URLSearchParams(params).toString().replaceAll("&", "&amp;");
      const link = `href="${monitoring}?${search}"`;
      const source = await detail.text();
      if (!source.includes(link)) continue;
      assert.ok(source.includes(`href="${reports}?${search}#comparison-heading"`));
      const page = await request(base, reports, { cookie, query: params });
      assert.equal(page.status, 200);
      assert.ok((await page.text()).includes(link), "Reports must use the same retest scope as publication details.");
      const baseline = await request(base, monitoring, { cookie, query: params });
      assert.equal(baseline.status, 200);
      assert.ok((await baseline.text()).includes('name="referenceRunId"'), "Expected a saved baseline to choose.");
      for (const viewer of [readOnlyCookie, outsiderCookie]) {
        const restricted = await request(base, reports, { cookie: viewer, query: params });
        assert.ok(!(await restricted.text()).includes(link), "A query parameter alone must not enable publication retesting.");
      }
      return;
    }
    assert.fail("Expected an effective verified publication with a retest link.");
  });

  await t.test("administrators can inspect excluded observations for the selected brand only", async (check) => {
    const overview = "/dashboard/monitoring/overview";
    const response = await request(base, overview, { cookie: adminCookie, query });
    assert.equal(response.status, 200);
    const links = await response.text();
    for (const [page, endpoint, history, field] of [
      ["explorations", "explorations", "exploration-observations", "exploration-question"],
      ["demo", "demo-observations", "demo-observation-history", "demo-observation-question"],
    ]) {
      const path = `/dashboard/monitoring/${page}`;
      const api = `/api/monitoring/${endpoint}`;
      assert.ok(links.includes(`href="${path}?brandId=${brand.id}"`));
      const read = async (cookie) => readJson(await request(base, api, { cookie, query }), 200, endpoint);
      const saved = await read(ownerCookie);
      assert.ok(saved.observations.length > 0);
      assert.ok(saved.observations.every((row) => row.brandId === brand.id && (page === "demo"
        ? saved.is_demo === true && row.is_demo === true
        : row.exclusionReason === "custom_pipeline" && row.excludedFromNatural === true)));
      for (const cookie of [adminCookie, readOnlyCookie]) {
        assert.ok(isDeepStrictEqual(await read(cookie), saved), "Viewers must see the owner's saved observations.");
        const view = await request(base, path, { cookie, query });
        assert.equal(view.status, 200);
        const html = await view.text();
        assert.ok(html.includes(`id="${history}"`) && !html.includes(`id="${field}"`));
        assert.ok(html.includes(`href="${overview}?brandId=${brand.id}"`));
      }
      const denied = await readJson(await request(base, api, { cookie: outsiderCookie, query }), 404, endpoint);
      assert.ok(denied.error?.code === "NOT_FOUND" && !("observations" in denied));
      const outside = await request(base, path, { cookie: outsiderCookie, query });
      assert.ok(!(await outside.text()).includes(`id="${history}"`));
      check.diagnostic(`${page}: ${saved.observations.length} excluded observations`);
    }
  });

  await t.test("administrator settings link to the selected brand's read-only connections and sync authorizations", async (check) => {
    const settings = await request(base, "/dashboard/settings", { cookie: adminCookie, query });
    assert.equal(settings.status, 200);
    const links = await settings.text();
    for (const [page, prefix, field] of [
      ["data-connections", "connection", "data-connection-brand"],
      ["sync-authorizations", "sync-authorization", "sync-authorization-brand"],
    ]) {
      const path = `/dashboard/settings/${page}`;
      assert.ok(links.includes(`href="${path}?brandId=${brand.id}"`), `${page} link must keep the selected brand.`);
      const read = async (cookie) => {
        const response = await request(base, path, { cookie, query });
        assert.equal(response.status, 200, page);
        return response.text();
      };
      const ids = (html) => Array.from(html.matchAll(/<article aria-labelledby="([^"]+)"/g), ([, id]) => id)
        .filter((id) => id.startsWith(`${prefix}-`));
      const saved = ids(await read(ownerCookie));
      assert.ok(saved.length > 0, `Expected saved ${page}.`);
      for (const cookie of [adminCookie, readOnlyCookie]) {
        const html = await read(cookie);
        assert.ok(isDeepStrictEqual(ids(html), saved), `Viewers must see the same ${page} as the owner.`);
        assert.ok(html.includes(`href="/dashboard/settings?brandId=${brand.id}"`));
        assert.ok(!html.includes(`id="${field}"`));
      }
      assert.equal((await request(base, path, { cookie: outsiderCookie, query })).status, 404);
      check.diagnostic(`${page}: ${saved.length} saved records`);
    }
  });

  await t.test("administrator can review local notification receipts only for an explicitly selected cross-group brand", async (check) => {
    const path = "/dashboard/settings/notifications";
    const api = "/api/settings/notifications";
    const settings = await request(base, "/dashboard/settings", { cookie: adminCookie, query });
    assert.equal(settings.status, 200);
    assert.ok((await settings.text()).includes(`href="${path}?brandId=${brand.id}"`));

    const owner = await readJson(await request(base, api, { cookie: ownerCookie, query }), 200, "owner endpoints");
    const saved = owner.endpoints.find((row) => row.status === "revoked"
      && row.deliveries.some((entry) => entry.sent) && row.deliveries.some((entry) => !entry.sent));
    assert.ok(saved, "Expected a revoked endpoint with both allowed and denied local checks.");
    assert.ok(saved.brandId === brand.id && saved.mode === "local_receipt");
    assert.ok(saved.deliveries.every((row) => row.mode === "local_receipt"));
    const allowed = saved.deliveries.filter((row) => row.sent).length;
    const detail = `${api}/${saved.id}`;
    for (const cookie of [adminCookie, readOnlyCookie]) {
      const page = await request(base, path, { cookie, query });
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.ok(html.includes(`href="/dashboard/settings?brandId=${brand.id}"`));
      assert.ok(html.includes(`id="notification-endpoint-${saved.id}"`));
      assert.ok(!html.includes('id="notification-endpoint-label"') && !html.includes('name="body"'));
      const list = await readJson(await request(base, api, { cookie, query }), 200, "viewer endpoints");
      assert.ok(list.brandId === brand.id && list.canWrite === false && isDeepStrictEqual(list.endpoints, owner.endpoints));
      const result = await readJson(await request(base, detail, { cookie, query }), 200, "viewer receipt history");
      assert.ok(isDeepStrictEqual(result.endpoint, saved));
      const denied = await request(base, `${detail}/revoke`, { cookie, query, method: "POST", body: {} });
      assert.equal(denied.status, cookie === adminCookie ? 404 : 403);
    }
    const unscoped = await readJson(await request(base, api, { cookie: adminCookie }), 200, "unscoped endpoints");
    assert.ok(!unscoped.brands.some((row) => row.id === brand.id));
    assert.equal((await request(base, detail, { cookie: adminCookie })).status, 404);
    for (const url of [path, api, detail]) {
      assert.equal((await request(base, url, { cookie: outsiderCookie, query })).status, 404);
    }
    const reread = await readJson(await request(base, detail, { cookie: ownerCookie }), 200, "owner receipt history");
    assert.ok(isDeepStrictEqual(reread.endpoint, saved));
    check.diagnostic(`Revoked endpoint local checks: ${allowed} allowed, ${saved.deliveries.length - allowed} denied`);
  });

  await t.test("administrator can inspect cross-group brand delegation history read-only", async (check) => {
    const path = "/dashboard/settings/delegations";
    const api = "/api/settings/delegations";
    const settings = await request(base, "/dashboard/settings", { cookie: adminCookie, query });
    assert.equal(settings.status, 200);
    assert.ok((await settings.text()).includes(`href="${path}?brandId=${brand.id}"`));

    function parseManagedArticles(html) {
      return Array.from(html.matchAll(/<article aria-labelledby="delegation-managed-([^"]+)"[^>]*>([\s\S]*?)<\/article>/g), ([, id, body]) => {
        const dt = Array.from(body.matchAll(/<time[^>]*dateTime="([^"]+)"/gi), ([, value]) => value)[0] ?? "";
        const dds = Array.from(body.matchAll(/<dd[^>]*>([\s\S]*?)<\/dd>/g), ([, value]) => value.replace(/<[^>]+>/g, "").trim());
        const badges = Array.from(body.matchAll(/data-slot="badge"[^>]*>([\s\S]*?)<\/span>/g), ([, value]) => value.replace(/<[^>]+>/g, "").trim());
        return { id, org: dds[0] ?? "", dt, badges };
      });
    }

    const ownerPage = await request(base, path, { cookie: ownerCookie, query });
    assert.equal(ownerPage.status, 200);
    const ownerManaged = parseManagedArticles(await ownerPage.text());
    assert.ok(ownerManaged.length >= 2, "Expected at least two saved delegation records on primary brand.");

    const adminPage = await request(base, path, { cookie: adminCookie, query });
    assert.equal(adminPage.status, 200);
    const adminHtml = await adminPage.text();
    assert.ok(adminHtml.includes(`href="/dashboard/settings?brandId=${brand.id}"`));
    assert.ok(!adminHtml.includes("<form"), "Cross-group admin delegation view must not render forms.");
    assert.ok(!adminHtml.includes('id="delegation-registration-form"'));
    assert.ok(!adminHtml.includes('id="delegation-membership-form"'));
    assert.ok(!adminHtml.includes('id="delegation-portfolio-heading"'));
    const adminManaged = parseManagedArticles(adminHtml);
    assert.ok(isDeepStrictEqual(adminManaged, ownerManaged), "Admin must see the same delegation history as owner.");

    const unscopedAdmin = await request(base, path, { cookie: adminCookie });
    assert.equal(unscopedAdmin.status, 200);
    const unscopedHtml = await unscopedAdmin.text();
    for (const row of ownerManaged) {
      assert.ok(!unscopedHtml.includes(`delegation-managed-${row.id}`), "Unscoped admin must not see cross-group delegation.");
    }

    const target = ownerManaged[0];
    const futureExpiry = new Date(Date.now() + 86_400_000).toISOString();
    const registerBody = {
      brandId: brand.id,
      organizationId: target.org,
      expiresAt: futureExpiry,
      scope: "evidence-admin01",
      actions: ["read"],
    };
    assert.equal((await request(base, `${api}/portfolio`, { cookie: adminCookie, query })).status, 404);
    assert.equal((await request(base, api, { cookie: adminCookie, method: "POST", body: registerBody })).status, 404);
    assert.equal((await request(base, `${api}/${target.id}/expire`, { cookie: adminCookie, method: "POST", body: {} })).status, 404);

    assert.equal((await request(base, path, { cookie: outsiderCookie, query })).status, 404);
    const outsiderPortfolio = await request(base, `${api}/portfolio`, { cookie: outsiderCookie, query });
    if (outsiderPortfolio.status === 403) {
      // Dev outsider holds historical ended delegations on primary brand from #251; S-M2-03 returns 403 reason="grant".
      const payload = await outsiderPortfolio.json();
      assert.equal(payload.error?.code, "FORBIDDEN");
      assert.equal(payload.reason, "grant");
      assert.equal("evidenceIds" in payload, false);
      assert.equal("brandName" in payload, false);
    } else {
      assert.equal(outsiderPortfolio.status, 404);
    }
    assert.equal((await request(base, api, { cookie: outsiderCookie, method: "POST", body: registerBody })).status, 404);
    assert.equal((await request(base, `${api}/${target.id}/expire`, { cookie: outsiderCookie, method: "POST", body: {} })).status, 404);

    const ownerReread = await request(base, path, { cookie: ownerCookie, query });
    assert.equal(ownerReread.status, 200);
    assert.ok(isDeepStrictEqual(parseManagedArticles(await ownerReread.text()), ownerManaged));
    check.diagnostic(`Cross-group delegation history verified read-only: ${adminManaged.length} records`);
  });

  await t.test("administrator can inspect one cross-group approval policy without managing duties", async (check) => {
    const path = "/dashboard/settings/approval-policy";
    const api = "/api/settings/approval-policy";
    const settings = await request(base, "/dashboard/settings", { cookie: adminCookie, query });
    assert.equal(settings.status, 200);
    assert.ok((await settings.text()).includes(`href="${path}?brandId=${brand.id}"`));
    const page = await request(base, path, { cookie: adminCookie, query });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes(`href="/dashboard/settings?brandId=${brand.id}"`));
    const section = html.split('id="approval-policies"')[1]?.split("</section>")[0] ?? "";
    assert.ok(section.includes("<article") && !section.includes("<form"));

    const read = async (cookie) => readJson(await request(base, api, { cookie, query }), 200, "approval policy");
    const owner = await read(ownerCookie);
    assert.ok(owner.brandId === brand.id && owner.canManage && owner.duties.length > 0);
    for (const [cookie, role] of [[adminCookie, null], [readOnlyCookie, "read_only"]]) {
      const policy = await read(cookie);
      assert.ok(isDeepStrictEqual(policy, { ...owner, role, canManage: false, members: [] }),
        "Viewers should see the same policy and duties without the member directory.");
      const denied = await request(base, api, {
        cookie, method: "POST", body: {
          brandId: brand.id, dualControl: policy.dualControl,
          duties: policy.duties.map(({ userId, factApprover, contentApprover }) => ({ userId, factApprover, contentApprover })),
        },
      });
      assert.equal(denied.status, cookie === adminCookie ? 404 : 403);
    }
    assert.ok(isDeepStrictEqual(await read(ownerCookie), owner), "Denied saves must preserve the version and duties.");
    const unscoped = await readJson(await request(base, api, { cookie: adminCookie }), 200, "unscoped policies");
    assert.ok(!unscoped.policies.some((policy) => policy.brandId === brand.id));
    for (const url of [path, api]) {
      assert.equal((await request(base, url, { cookie: outsiderCookie, query })).status, 404);
    }
    check.diagnostic(`Approval policy version: ${owner.version}; dual control: ${owner.dualControl}; assigned duties: ${owner.duties.length}`);
  });

  await t.test("cross-group entity reviews and correction history are read-only", async (check) => {
    const path = `/dashboard/brands/${brand.id}`;
    const api = `/api/brands/${brand.id}`;
    const reviews = async (cookie) => readJson(await request(base, `${api}/entity-reviews`, { cookie }), 200, "review board");
    const board = await reviews(ownerCookie);
    assert.ok(board.reviews.length && board.errorLabel && board.coverage, "Expected a saved review sample.");

    async function corrections(cookie) {
      const page = await request(base, `${path}/entity-corrections`, { cookie });
      assert.equal(page.status, 200);
      const html = await page.text();
      const editable = cookie === ownerCookie;
      assert.equal(html.includes('id="entity-disambiguation-form"'), editable);
      assert.equal(html.includes('id="entity-correction-form"'), editable);
      const section = html.split('id="entity-correction-section"')[1]?.split("</section>")[0] ?? "";
      return Array.from(section.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g), ([, row]) =>
        Array.from(row.matchAll(/<(p|dd)\b[^>]*>([\s\S]*?)<\/\1>/g), ([, , cell]) => cell.replace(/<[^>]+>/g, "").trim()));
    }

    const history = await corrections(ownerCookie);
    assert.ok(history.length && history.every((row) => row.length === 3 && row.every(Boolean)),
      "Expected saved observations with separate action and effect labels.");
    for (const cookie of [adminCookie, readOnlyCookie]) {
      assert.ok(isDeepStrictEqual(await reviews(cookie), board), "The sample must match the owner's.");
      const page = await request(base, `${path}/entity-reviews`, { cookie });
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.ok(html.includes('id="entity-review-summary"') && html.includes(board.errorLabel) && html.includes(board.coverage));
      assert.ok(html.includes(`href="${path}/entity-corrections"`) && !html.includes('id="entity-review-form"'));
      assert.ok(isDeepStrictEqual(await corrections(cookie), history), "Correction history must match the owner's.");

      // An unconfirmed decision exercises write authorization but cannot create an analysis version.
      const sample = board.reviews[0];
      const denied = await request(base, `${api}/entity-disambiguations`, {
        cookie, method: "POST", body: {
          observationId: sample.observationId, priorAnalysisId: sample.analysisVersionId,
          sameSurfaceName: false, confirmedDifferentEntity: false,
        },
      });
      assert.equal(denied.status, cookie === adminCookie ? 404 : 403);
    }
    for (const url of [`${path}/entity-reviews`, `${path}/entity-corrections`, `${api}/entity-reviews`]) {
      assert.equal((await request(base, url, { cookie: outsiderCookie })).status, 404);
    }
    check.diagnostic(`Saved entity reviews: ${board.reviews.length}; corrections: ${history.length}`);
  });

  await t.test("a draft in review opens its pinned brief revision and source task", async (check) => {
    const cookie = ownerCookie;
    const list = await readJson(await request(base, "/api/content", { cookie, query }), 200, "content list");
    const linked = list.briefs.filter(({ brief }) => brief.optimizationTaskId);
    const draft = list.versions.find((item) => item.status === "in_review"
      && linked.some(({ brief }) => brief.id === item.briefId));
    assert.ok(draft, "Expected a saved draft in review with a task-linked brief.");
    const draftPath = `/dashboard/content/versions/${draft.id}`;
    const briefPath = `/content/briefs/${draft.briefId}?fromVersion=${draft.id}`;
    const page = await request(base, draftPath, { cookie });
    assert.ok((await page.text()).includes(`href="/dashboard${briefPath}"`));
    const source = await readJson(await request(base, `/api${briefPath}`, { cookie }), 200, "source brief");
    assert.ok(source.readOnly && source.brief.brandId === brand.id && source.brief.id === draft.briefId
      && source.version.id === draft.briefVersionId && source.version.briefId === draft.briefId
      && source.version.brandId === brand.id && source.sourceTask?.id === source.brief.optimizationTaskId);
    const taskId = source.sourceTask.id;
    const detail = await request(base, `/dashboard${briefPath}`, { cookie });
    const html = await detail.text();
    assert.ok(html.includes(`href="/dashboard/optimization/${taskId}"`) && !html.includes('id="brief-audience"'));
    const task = await request(base, `/dashboard/optimization/${taskId}`, { cookie });
    assert.ok((await task.text()).includes(`href="/dashboard/content/briefs/${draft.briefId}?brandId=${brand.id}"`));
    const viewer = await readJson(await request(base, `/api${briefPath}`, { cookie: readOnlyCookie }), 200, "read-only source");
    assert.ok(viewer.readOnly && viewer.version.id === draft.briefVersionId && viewer.sourceTask.id === taskId);
    assert.equal((await request(base, `/api${briefPath}`, { cookie: outsiderCookie })).status, 404);
    const other = list.briefs.find(({ brief }) => brief.id !== draft.briefId);
    assert.ok(other, "Expected another saved brief for the mismatch check.");
    const mismatch = `/api/content/briefs/${other.brief.id}?fromVersion=${draft.id}`;
    assert.equal((await request(base, mismatch, { cookie })).status, 404);
    assert.equal((await request(base, `/api${briefPath}&fromVersion=${draft.id}`, { cookie })).status, 404);
    check.diagnostic(`Pinned brief revision: ${source.version.revision}, source task and reverse link verified.`);
  });

  await t.test("content history reopens saved batch units within the selected brand", async (check) => {
    const cookie = await signIn(check, base, accounts?.member, "member");
    const list = await request(base, "/dashboard/content", { cookie, query });
    assert.equal(list.status, 200);
    const links = (await list.text()).matchAll(/href="\/dashboard\/content\/batches\/([a-f0-9-]{36})"/gi);
    const ids = Array.from(links, ([, id]) => id);
    assert.ok(ids.length > 0 && new Set(ids).size === ids.length, "Expected distinct saved batches.");
    const id = ids[0];
    const path = `/api/content/batches/${id}`;
    const { batch, units } = await readJson(await request(base, path, { cookie }), 200, "saved content batch");
    assert.ok(batch.id === id && batch.brandId === brand.id && units.every((unit) =>
      unit.batchId === id && unit.brandId === brand.id), "Batch and units must belong to this brand.");
    const detail = await request(base, `/dashboard/content/batches/${id}`, { cookie });
    assert.equal(detail.status, 200);
    const html = await detail.text();
    assert.ok(html.includes(`href="/dashboard/content?brandId=${brand.id}"`));
    for (const unit of units) {
      assert.ok(html.includes(`href="/dashboard/content/briefs/${unit.briefId}"`));
      if (unit.status === "succeeded") {
        assert.ok(unit.contentVersionId && html.includes(`href="/dashboard/content/versions/${unit.contentVersionId}"`));
      }
    }
    const viewer = await readJson(await request(base, path, { cookie: readOnlyCookie }), 200, "read-only content batch");
    assert.ok(viewer.readOnly && isDeepStrictEqual(viewer.units, units));
    const outside = await request(base, "/dashboard/content", { cookie: outsiderCookie, query });
    assert.ok(!(await outside.text()).includes("/dashboard/content/batches/"), "No batch links outside the brand.");
    assert.equal((await request(base, path, { cookie: outsiderCookie })).status, 404);
    check.diagnostic(`Saved batches on first page: ${ids.length}, units in latest batch: ${units.length}`);
  });

  await t.test("answer evidence links back to each saved optimization task once", async (check) => {
    const cookie = await signIn(check, base, accounts?.member, "member");
    const { tasks } = await readJson(await request(base, "/api/optimization/tasks", {
      cookie, query: { ...query, status: "all", limit: 5 },
    }), 200, "member tasks");
    const tasksByAnswer = new Map();
    for (const task of tasks) {
      const page = await request(base, `/dashboard/optimization/${task.id}`, { cookie });
      assert.equal(page.status, 200);
      const links = (await page.text()).matchAll(/href="\/dashboard\/monitoring\/evidence\/([a-f0-9-]{36})"/gi);
      for (const [, id] of links) {
        if (!tasksByAnswer.has(id)) tasksByAnswer.set(id, new Set());
        tasksByAnswer.get(id).add(task.id);
      }
    }
    const answers = [...tasksByAnswer].slice(0, 5);
    assert.ok(answers.length > 0, "Expected a task linked to an accessible saved answer.");
    for (const [id, linkedTasks] of answers) {
      const path = `/dashboard/monitoring/evidence/${id}`;
      const page = await request(base, path, { cookie });
      assert.equal(page.status, 200);
      const html = await page.text();
      for (const { id: taskId } of tasks) {
        const count = html.split(`href="/dashboard/optimization/${taskId}"`).length - 1;
        assert.equal(count, linkedTasks.has(taskId) ? 1 : 0, "Only tasks with this source should appear, once each.");
      }
      for (const restricted of [readOnlyCookie, outsiderCookie]) {
        const denied = await request(base, path, { cookie: restricted });
        assert.ok(!(await denied.text()).includes('id="linked-tasks"'), "Restricted evidence must not show linked tasks.");
      }
    }
    check.diagnostic(`Checked ${answers.length} saved answers against ${tasks.length} tasks.`);
  });

  await t.test("monitoring run pages and reads enforce original answer access", async (check) => {
    const ledger = await request(base, "/dashboard/monitoring/runs", {
      cookie: readOnlyCookie, query: { ...query, track: "model_api", status: "succeeded" },
    });
    assert.equal(ledger.status, 200);
    const links = (await ledger.text()).matchAll(/href="\/dashboard\/monitoring\/runs\/([a-f0-9-]{36})\?/gi);
    for (const [, id] of links) {
      const path = `/api/monitoring/runs/${id}`;
      const page = `/dashboard/monitoring/runs/${id}`;
      const { run } = await readJson(await request(base, path, { cookie: ownerCookie }), 200, "owner run");
      const originals = run.attempts.filter((a) => a.transport === "official_api" && a.kind === "sampling"
        && a.disposition === "adopted" && a.rawText && a.costState === "known");
      if (run.slots.length !== 3 || originals.length !== 3) continue;
      const ownerPage = await request(base, page, { cookie: ownerCookie, query });
      assert.equal(ownerPage.status, 200);
      const html = await ownerPage.text();
      const evidenceLink = 'href="/dashboard/monitoring/evidence/';
      if (html.split(evidenceLink).length !== 4) continue;

      let withActions = 0;
      const evidenceIds = [...html.matchAll(/href="\/dashboard\/monitoring\/evidence\/([a-f0-9-]{36})/gi)];
      assert.equal(evidenceIds.length, 3);
      for (const [, observationId] of evidenceIds) {
        const detailPath = `/api/monitoring/answers/${observationId}`;
        const detail = await readJson(await request(base, detailPath, { cookie: ownerCookie }), 200, "official answer");
        const attempt = originals.find((item) => item.id === detail.observation.attemptId);
        assert.ok(attempt && detail.observation.answerText === attempt.rawText);
        assert.equal(detail.consumerSearchEvidence, null);
        if (observationId === evidenceIds[0][1]) {
          // Exercise both manual endpoints without creating an answer. This is a locked API slot.
          const { questionText, region, language, entityVersion, slotId } = detail.observation;
          assert.ok(slotId && detail.observation.sourceMode === "model_api");
          for (const [cookie, status] of [[readOnlyCookie, 403], [outsiderCookie, 404], [ownerCookie, 404]]) {
            for (const action of ["submit-manual", "complete-manual"]) {
              const expected = cookie === ownerCookie && action === "complete-manual" ? 409 : status;
              const denied = await readJson(await request(base, "/api/monitoring/answers", {
                cookie, method: "POST",
                body: {
                  action, brandId: brand.id, brandName: brand.name, operationId: crypto.randomUUID(),
                  ...(action === "complete-manual" ? { observationId } : { slotId }),
                  questionText, region, language, entityVersion, requestedNetworkMode: "unknown",
                  citationSetState: "missing", consumerSearchEvidence: { state: "unavailable" },
                },
              }), expected, action);
              assert.equal(denied.error?.code, expected === 403 ? "FORBIDDEN" : expected === 404 ? "NOT_FOUND" : "EVIDENCE_LOCKED");
              assert.ok(!("observation" in denied));
            }
          }
        }
        if (detail.searchEvidence?.actions.length) withActions++;
        if (!JSON.parse(attempt.receipt ?? "null")?.searchEvidence) {
          assert.ok(detail.searchEvidence === null && detail.observation.networkTrigger === "unknown");
        }
        for (const cookie of [readOnlyCookie, outsiderCookie]) {
          const denied = await readJson(await request(base, detailPath, { cookie }), 404, "restricted official answer");
          assert.ok(!("observation" in denied) && !("searchEvidence" in denied));
        }
      }
      check.diagnostic(`Official answers with saved search actions: ${withActions}`);

      const admin = await readJson(await request(base, path, { cookie: adminCookie }), 200, "administrator run");
      assert.ok(isDeepStrictEqual(admin.run, run), "Administrator must retain the same originals.");
      const summary = await readJson(await request(base, path, { cookie: readOnlyCookie }), 200, "read-only run");
      assert.ok(isDeepStrictEqual(summary.run, {
        ...run, attempts: run.attempts.map((attempt) => ({ ...attempt, rawText: null, receipt: null })),
      }), "All attempts must retain slot and cost data without answer text or receipts.");

      const readOnlyPage = await request(base, page, { cookie: readOnlyCookie, query });
      assert.equal(readOnlyPage.status, 200);
      const restricted = await readOnlyPage.text();
      assert.ok(run.slots.every((slot) => restricted.includes(`id="slot-${slot.id}"`)));
      assert.ok(!restricted.includes(evidenceLink));
      for (const { rawText } of originals) {
        const escaped = rawText.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
          .replaceAll('"', "&quot;").replaceAll("'", "&#x27;");
        assert.ok(html.includes(escaped) && !restricted.includes(escaped), "Only authorized pages may render originals.");
      }
      const denied = await readJson(await request(base, path, { cookie: outsiderCookie }), 404, "outsider run");
      assert.ok(denied.error?.code === "NOT_FOUND" && !("run" in denied));
      check.diagnostic("Verified three ingested official results and their cost summaries.");
      return;
    }
    assert.fail("Expected a completed three-slot official run with known costs and saved evidence.");
  });

  await t.test("persisted read-only grant can read but cannot export", async () => {
    const cookie = readOnlyCookie;
    const grant = await readJson(await request(base, "/api/settings/team/grants", { cookie, query }), 200, "read-only grant");
    assert.ok(grant.visible && grant.brandId === brand.id, "The existing read-only grant must see the selected brand.");
    const content = await readJson(await request(base, "/api/content", { cookie, query }), 200, "read-only content");
    assert.equal(content.readOnly, true);
    const exported = await readJson(await request(base, "/api/settings/team/grants", {
      cookie, query: { export: brand.id },
    }), 403, "read-only export");
    assert.ok(exported.allowed === false && exported.rows?.length === 0, "Export refusal must contain no data rows.");
  });

  await t.test("dashboard and brand detail show operating loop progress with role isolation", async (check) => {
    const paths = [
      `/dashboard?brandId=${brand.id}`,
      `/dashboard/brands/${brand.id}`,
    ];
    for (const path of paths) {
      const ownerHtml = await (await request(base, path, { cookie: ownerCookie })).text();
      assert.ok(ownerHtml.includes('id="operating-loop-title"'), `owner must see operating loop card on ${path}`);
      assert.ok(ownerHtml.includes('data-testid="operating-loop-card"'), `owner card marker on ${path}`);

      for (const [label, cookie] of [["read-only", readOnlyCookie], ["admin", adminCookie]]) {
        const res = await request(base, path, { cookie });
        assert.equal(res.status, 200, `${label} must read ${path}`);
        const html = await res.text();
        assert.ok(html.includes('id="operating-loop-title"'), `${label} must see operating loop card on ${path}`);
        const loopSection = /<section[^>]*data-testid="operating-loop-card"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
        assert.ok(loopSection.length > 0, `${label} loop section missing on ${path}`);
        assert.ok(!loopSection.includes("/dashboard/monitoring/evidence/"), `${label} loop card must not expose raw evidence links`);
        assert.ok(!loopSection.includes("/dashboard/monitoring/new"), `${label} loop card must not expose write sampling links`);
        assert.ok(!loopSection.includes("/api/reports/snapshots/"), `${label} loop card must not expose private download links`);
      }

      const outsiderRes = await request(base, path, { cookie: outsiderCookie });
      assert.equal(outsiderRes.status, 404, `outsider must get 404 on ${path}`);
    }
    check.diagnostic("Verified operating loop card and role isolation on /dashboard and /dashboard/brands/[id].");
  });

  await t.test("administrator can read cross-group brand capture helper from overview and answer list", async (check) => {
    assert.ok(accounts.admin?.personalGroupId && brand.groupId && accounts.admin.personalGroupId !== brand.groupId,
      "The persisted administrator and the selected brand must be in different groups.");
    const capturePath = "/dashboard/monitoring/capture";
    const overviewPath = "/dashboard/monitoring/overview";
    const answersPath = "/dashboard/monitoring/answers";

    const adminConsole = await request(base, "/dashboard/admin", { cookie: adminCookie });
    assert.equal(adminConsole.status, 200, "administrator console");
    const adminOverview = await request(base, overviewPath, { cookie: adminCookie, query });
    assert.equal(adminOverview.status, 200, "cross-group monitoring overview");
    assert.ok((await adminOverview.text()).includes(`href="${capturePath}?brandId=${brand.id}"`),
      "Overview must link to capture helper with the cross-group brandId.");
    const adminAnswers = await request(base, answersPath, { cookie: adminCookie, query });
    assert.equal(adminAnswers.status, 200, "cross-group answer list");
    assert.ok((await adminAnswers.text()).includes(`href="${capturePath}?brandId=${brand.id}"`),
      "Answer list must link to capture helper with the cross-group brandId.");

    const ownerPage = await request(base, capturePath, { cookie: ownerCookie, query });
    assert.equal(ownerPage.status, 200, "owner capture helper");
    const ownerHtml = await ownerPage.text();
    const selectMarkup = /<select[^>]*id="capture-prompt-set"[^>]*>([\s\S]*?)<\/select>/.exec(ownerHtml)?.[1] ?? "";
    const ownerSetIds = Array.from(selectMarkup.matchAll(/<option[^>]*value="([a-f0-9-]{36})"/gi), ([, id]) => id);
    assert.ok(ownerSetIds.length > 0, "Expected at least one frozen prompt set on the primary brand.");

    const readOnlySetIds = (html) => Array.from(html.matchAll(/id="capture-prompt-set-([a-f0-9-]{36})"/gi), ([, id]) => id);
    const adminPage = await request(base, capturePath, { cookie: adminCookie, query });
    assert.equal(adminPage.status, 200, "administrator capture helper");
    const adminHtml = await adminPage.text();
    const adminRefresh = await request(base, capturePath, { cookie: adminCookie, query });
    assert.equal(adminRefresh.status, 200, "administrator capture helper refresh");
    const adminRefreshHtml = await adminRefresh.text();

    for (const html of [adminHtml, adminRefreshHtml]) {
      assert.ok(html.includes(brand.name), "Cross-group capture helper must show the selected brand name.");
      assert.ok(isDeepStrictEqual(readOnlySetIds(html), ownerSetIds),
        "Cross-group administrator must see the same frozen prompt sets as the owner.");
      assert.ok(html.includes(`href="${overviewPath}?brandId=${brand.id}&amp;sourceMode=consumer_ui"`),
        "Capture helper must preserve brandId when returning to overview.");
      assert.ok(html.includes(`href="${answersPath}?brandId=${brand.id}&amp;sourceMode=consumer_ui"`),
        "Capture helper must preserve brandId when returning to answer list.");
      assert.ok(!html.includes("<form"), "Cross-group administrator capture helper must not render forms.");
      assert.ok(!html.includes('id="capture-create-heading"'), "Cross-group view must hide sheet creation heading.");
      assert.ok(!html.includes('id="capture-prompt-ids"'), "Cross-group view must hide sheet creation textarea.");
    }

    const readOnlyPage = await request(base, capturePath, { cookie: readOnlyCookie, query });
    assert.equal(readOnlyPage.status, 200, "read-only capture helper");
    const readOnlyHtml = await readOnlyPage.text();
    assert.ok(readOnlyHtml.includes(brand.name), "Read-only capture helper must show the selected brand name.");
    assert.ok(isDeepStrictEqual(readOnlySetIds(readOnlyHtml), ownerSetIds),
      "Read-only member must see the same frozen prompt sets.");
    assert.ok(!readOnlyHtml.includes("<form"), "Read-only capture helper must not render forms.");

    const unscopedAdmin = await request(base, capturePath, { cookie: adminCookie });
    assert.equal(unscopedAdmin.status, 200, "unscoped administrator capture helper");
    const unscopedHtml = await unscopedAdmin.text();
    assert.ok(!unscopedHtml.includes(brand.name), "Unscoped administrator must not see the cross-group brand name.");
    for (const setId of ownerSetIds) {
      assert.ok(!unscopedHtml.includes(setId), "Unscoped administrator must not see cross-group prompt set IDs.");
    }

    const createPayload = {
      brandId: brand.id,
      promptIds: [crypto.randomUUID()],
      assistedMinutes: null,
      manualMinutes: null,
      citationsComplete: false,
    };
    const adminCreate = await readJson(await request(base, "/api/monitoring/capture/sheets", {
      cookie: adminCookie, method: "POST", body: createPayload,
    }), 404, "administrator capture sheet create");
    assert.equal(adminCreate.error?.code, "NOT_FOUND");
    const adminAttempt = await readJson(await request(base, "/api/monitoring/capture/attempts", {
      cookie: adminCookie,
      method: "POST",
      body: { sheetId: crypto.randomUUID(), blockedBy: null, citationCount: 0 },
    }), 404, "administrator capture attempt create");
    assert.equal(adminAttempt.error?.code, "NOT_FOUND");
    const adminConfirm = await readJson(await request(base, `/api/monitoring/capture/attempts/${crypto.randomUUID()}/confirm`, {
      cookie: adminCookie, method: "POST", body: { confirmed: true },
    }), 404, "administrator capture attempt confirm");
    assert.equal(adminConfirm.error?.code, "NOT_FOUND");
    const adminDegrade = await readJson(await request(base, `/api/monitoring/capture/sheets/${crypto.randomUUID()}/degrade`, {
      cookie: adminCookie, method: "POST", body: { structureChanged: true },
    }), 404, "administrator capture sheet degrade");
    assert.equal(adminDegrade.error?.code, "NOT_FOUND");

    const readOnlyCreate = await readJson(await request(base, "/api/monitoring/capture/sheets", {
      cookie: readOnlyCookie, method: "POST", body: createPayload,
    }), 403, "read-only capture sheet create");
    assert.equal(readOnlyCreate.error?.code, "FORBIDDEN");

    const outsiderPage = await request(base, capturePath, { cookie: outsiderCookie, query });
    assert.equal(outsiderPage.status, 404, "outsider capture helper page");
    const outsiderCreate = await readJson(await request(base, "/api/monitoring/capture/sheets", {
      cookie: outsiderCookie, method: "POST", body: createPayload,
    }), 404, "outsider capture sheet create");
    assert.equal(outsiderCreate.error?.code, "NOT_FOUND");
    check.diagnostic(`Verified cross-group capture helper read-only view with ${ownerSetIds.length} frozen prompt sets.`);
  });

  await t.test("settings external connections preserve brandId context with role isolation", async (check) => {
    const memberCookie = await signIn(check, base, accounts?.member, "member");
    const settingsPath = "/dashboard/settings";
    const connectionsPath = "/dashboard/settings/connections";
    const copy = JSON.parse(await readFile(new URL("../../src/lib/i18n/messages/zh-CN.json", import.meta.url), "utf8")).externalConnections;
    const expectedHref = `${connectionsPath}?brandId=${brand.id}`;
    const expectedBackHref = `${settingsPath}?brandId=${brand.id}`;

    for (const [label, cookie, canManage] of [
      ["owner", ownerCookie, true],
      ["member", memberCookie, false],
      ["read-only", readOnlyCookie, false],
      ["admin", adminCookie, false],
    ]) {
      const settingsRes = await request(base, settingsPath, { cookie, query });
      assert.equal(settingsRes.status, 200, `${label} settings page`);
      assert.ok((await settingsRes.text()).includes(`href="${expectedHref}"`),
        `${label} settings must link to external connections with brandId=${brand.id}.`);

      for (const phase of ["initial", "refresh"]) {
        const page = await request(base, connectionsPath, { cookie, query });
        assert.equal(page.status, 200, `${label} external connections (${phase})`);
        const html = await page.text();
        assert.ok(html.includes(brand.name), `${label} external connections must display the selected brand name.`);
        assert.ok(html.includes(copy.manualMode), `${label} must see manual CMS handoff instructions.`);
        assert.ok(html.includes(`href="${expectedBackHref}"`),
          `${label} external connections must retain brandId on the back-to-settings link.`);
        if (canManage) {
          assert.ok(html.includes("<form") && html.includes('id="external-connection-brand"'),
            "Owner must see the external connection registration form.");
        } else {
          assert.ok(html.includes(copy.readOnlyNote));
          assert.ok(!html.includes("<form") && !html.includes('id="external-connection-brand"'),
            `${label} must not render external connection write forms.`);
        }
      }
    }

    const unscopedAdmin = await request(base, connectionsPath, { cookie: adminCookie });
    assert.equal(unscopedAdmin.status, 200, "unscoped administrator external connections");
    const unscopedHtml = await unscopedAdmin.text();
    assert.ok(!unscopedHtml.includes(brand.name) && !unscopedHtml.includes(brand.id),
      "Unscoped administrator must not expose cross-group brand connections.");

    const registerPayload = {
      brandId: brand.id,
      label: "Unauthorized probe",
      canRead: true,
      canDraft: true,
      canPublish: false,
    };
    for (const [label, cookie, expectedStatus, expectedCode] of [
      ["read-only", readOnlyCookie, 403, "FORBIDDEN"],
      ["member", memberCookie, 403, "FORBIDDEN"],
      ["admin", adminCookie, 404, "NOT_FOUND"],
      ["outsider", outsiderCookie, 404, "NOT_FOUND"],
    ]) {
      const denied = await readJson(await request(base, "/api/settings/connections", {
        cookie, method: "POST", body: registerPayload,
      }), expectedStatus, `${label} external connection register`);
      assert.equal(denied.error?.code, expectedCode);
    }

    for (const badPath of [
      `${connectionsPath}?brandId=not-a-uuid`,
      `${connectionsPath}?brandId=`,
      `${connectionsPath}?brandId=${brand.id}&brandId=${brand.id}`,
    ]) {
      assert.equal((await request(base, badPath, { cookie: adminCookie })).status, 404, `invalid path ${badPath}`);
    }
    assert.equal((await request(base, connectionsPath, { cookie: outsiderCookie, query })).status, 404,
      "outsider external connections page");

    const contentList = await readJson(await request(base, "/api/content", { cookie: ownerCookie, query }), 200, "owner content list");
    const approved = contentList.versions?.find((item) => item.status === "approved");
    if (approved) {
      for (const [role, cookie] of [["owner", ownerCookie], ["member", memberCookie]]) {
        const preview = await request(base, `/dashboard/content/versions/${approved.id}?preview=external`, { cookie });
        assert.equal(preview.status, 200, `${role} external action preview`);
        const previewHtml = await preview.text();
        assert.ok(previewHtml.includes('id="external-action-preview"'), `${role} must see the approved version preview.`);
        assert.ok(previewHtml.includes(`href="${expectedHref}"`),
          `${role} external action preview must preserve brandId on the connection settings link.`);
      }
      check.diagnostic("Verified brandId round-trip on settings, external connections and approved version previews for owner and member.");
    } else {
      check.diagnostic("Verified brandId round-trip on settings and external connections (no approved version available for preview link check).");
    }
  });

  await t.test("persisted outsider cannot read the selected brand", async () => {
    const cookie = outsiderCookie;
    const result = await readJson(await request(base, "/api/content", { cookie, query }), 404, "outsider content request");
    assert.equal(result.error?.code, "NOT_FOUND");
    assert.ok(!("briefs" in result), "Outsider responses must not include brief rows.");
    const plans = await readJson(await request(base, "/api/monitoring/plans", { cookie, query }), 404, "outsider plan request");
    assert.equal(plans.error?.code, "NOT_FOUND");
    assert.ok(!("plans" in plans), "Outsider responses must not include plan rows.");
    const protocols = await readJson(await request(base, "/api/monitoring/protocols", { cookie, query }), 404, "outsider protocol request");
    assert.equal(protocols.error?.code, "NOT_FOUND");
    assert.ok(!("protocols" in protocols), "Outsider responses must not include protocol rows.");
    const usage = await request(base, "/dashboard/settings/usage", { cookie, query });
    assert.equal(usage.status, 404, "outsider quota ledger");
    assert.ok(!(await usage.text()).includes('id="usage-ledger"'), "Outsider page must not render a ledger.");
    const orders = await readJson(await request(base, "/api/commercial/orders", { cookie, query }), 404, "outsider orders");
    assert.equal(orders.error?.code, "NOT_FOUND");
    assert.ok(!("orders" in orders), "Outsider responses must not include orders.");
    const orderPage = await request(base, "/dashboard/commercial/orders", { cookie, query });
    assert.equal(orderPage.status, 404, "outsider order page");
    const entitlements = await readJson(await request(base, "/api/commercial/entitlements", { cookie, query }), 404, "outsider entitlements");
    assert.equal(entitlements.error?.code, "NOT_FOUND");
    assert.ok(!("entitlements" in entitlements), "Outsider responses must not include entitlement versions.");
    const entitlementPage = await request(base, "/dashboard/commercial/entitlements", { cookie, query });
    assert.equal(entitlementPage.status, 404, "outsider entitlements page");
    const observations = await readJson(await request(base, "/api/reports/observations", { cookie, query }), 404, "outsider observation request");
    assert.equal(observations.error?.code, "NOT_FOUND");
    assert.ok(!("observations" in observations), "Outsider responses must not include observation rows.");
    const shares = await request(base, "/dashboard/reports/shares", { cookie, query });
    assert.equal(shares.status, 404, "outsider share history");
    assert.ok(!(await shares.text()).includes('<article aria-labelledby="whitelabel-share-'),
      "Outsider page must not render share cards.");
    const shareCreateDenied = await readJson(await request(base, "/api/reports/shares", {
      cookie,
      method: "POST",
      body: { brandId: brand.id, snapshotId: crypto.randomUUID(), expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
    }), 404, "outsider share create");
    assert.equal(shareCreateDenied.error?.code, "NOT_FOUND");
    const capturePage = await request(base, "/dashboard/monitoring/capture", { cookie, query });
    assert.equal(capturePage.status, 404, "outsider capture helper");
  });
});
