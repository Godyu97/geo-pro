import assert from "node:assert/strict";
import { test } from "node:test";
import { brandExportAllowed, brandIntakeOrigin, brandMaterialAccess, explainDevIntake } from "../../src/features/brands/intake.ts";

const app = "https://workspace.example.invalid";
const headers = new Headers({ host: new URL(app).host });
const environment = {
  BETTER_AUTH_URL: app,
  DATABASE_PROVIDER: "sqlite",
  SQLITE_PATH: "/tmp/geo-pro-workspace.sqlite",
};

test("open deployment and development allow brand material and exports with mock email", () => {
  for (const mode of [{ NODE_ENV: "development" }, { GEO_WORKSPACE_MODE: "open" }]) {
    const env = { ...environment, ...mode, GEO_AUTH_MAIL_MOCK: "true" };
    assert.deepEqual(brandIntakeOrigin(headers, env), { mode: "real", origin: app });
    assert.deepEqual(brandMaterialAccess(headers, env), { ok: true, mode: "real", origin: app });
    assert.equal(brandExportAllowed(headers, env), true);
  }
});

test("restricted, unknown, incomplete and untrusted deployments fail closed", () => {
  assert.equal(brandIntakeOrigin(headers, environment), null);
  for (const value of ["restricted", "invalid"]) {
    assert.equal(brandIntakeOrigin(headers, { ...environment, NODE_ENV: "development", GEO_WORKSPACE_MODE: value }), null);
  }
  const open = { ...environment, GEO_WORKSPACE_MODE: "open" };
  assert.equal(brandIntakeOrigin(headers, { ...open, BETTER_AUTH_URL: "" }), null);
  assert.equal(brandIntakeOrigin(headers, { ...open, SQLITE_PATH: "" }), null);
  assert.equal(brandIntakeOrigin(new Headers({ host: "untrusted.example.invalid" }), open), null);
  const forged = new Headers(headers);
  forged.set("x-forwarded-host", "untrusted.example.invalid");
  assert.equal(brandIntakeOrigin(forged, open), null);
  assert.equal(brandExportAllowed(forged, open), false);
});

test("explicit legacy development lane keeps its named database boundary", () => {
  const env = { ...environment, GEO_BRAND_DEV_INTAKE: "true", GEO_BRAND_DEV_INTAKE_DATABASE: "geo-pro-workspace.sqlite" };
  assert.equal(explainDevIntake(headers, { ...env, GEO_BRAND_DEV_INTAKE: "" }).status, "switch_missing");
  assert.equal(brandIntakeOrigin(headers, { ...env, GEO_BRAND_DEV_INTAKE_DATABASE: "other.sqlite" }), null);
  assert.equal(brandIntakeOrigin(headers, { ...env, GEO_FUNCTIONAL_MOCK: "1" }), null);
  assert.deepEqual(brandMaterialAccess(headers, env), { ok: true, mode: "dev", origin: app });
});

test("fixture and functional mock keep their own origin and export boundaries", () => {
  const env = { ...environment, GEO_FUNCTIONAL_MOCK: "1", GEO_BRANDS_FIXTURE: "1", BETTER_AUTH_URL: "http://127.0.0.1:3105" };
  const loopback = new Headers({ host: "127.0.0.1:3105" });
  assert.equal(brandIntakeOrigin(loopback, env).mode, "fixture");
  const mock = { ...env, GEO_BRANDS_FIXTURE: "", GEO_WORKSPACE_MODE: "open" };
  assert.equal(brandIntakeOrigin(loopback, mock).mode, "mock");
  assert.equal(brandExportAllowed(loopback, mock), false);
  assert.equal(brandIntakeOrigin(headers, mock), null);
});
