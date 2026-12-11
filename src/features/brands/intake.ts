import "server-only";

import { parseDatabaseConfig } from "../../lib/db/config.ts";
import { functionalMockRequested } from "../functional-mock/mode.ts";

export type BrandIntakeMode = "fixture" | "real" | "mock" | "dev";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

type HeaderSource = Pick<Headers, "get">;

function configuredOrigin(env: NodeJS.ProcessEnv) {
  const app = URL.parse(env.BETTER_AUTH_URL ?? "");
  if (!app || !["http:", "https:"].includes(app.protocol) || app.username || app.password || app.search || app.hash) return null;
  return app;
}

function hostMatches(headers: HeaderSource, app: URL) {
  const forwardedHost = headers.get("x-forwarded-host");
  if (headers.get("host") !== app.host) return false;
  if (forwardedHost !== null && forwardedHost !== app.host) return false;
  return true;
}

export function brandFixtureOrigin(headers: HeaderSource, env: NodeJS.ProcessEnv = process.env) {
  if (env.GEO_BRANDS_FIXTURE !== "1") return null;
  const app = configuredOrigin(env);
  if (!app || !loopbackHosts.has(app.hostname)) return null;
  if (!hostMatches(headers, app)) return null;
  const db = parseDatabaseConfig(env);
  if (!db.success) return null;
  if (db.data.DATABASE_PROVIDER === "postgresql" && !loopbackHosts.has(new URL(db.data.DATABASE_URL).hostname)) return null;
  return app.origin;
}

export type BrandIntake = { mode: BrandIntakeMode; origin: string };

/** Labeled stand-in writes. Host must match BETTER_AUTH_URL. */
function functionalMockOrigin(headers: HeaderSource, env: NodeJS.ProcessEnv) {
  if (!functionalMockRequested(env)) return null;
  const app = configuredOrigin(env);
  if (!app || !hostMatches(headers, app)) return null;
  return app.origin;
}

function configuredDatabaseName(env: NodeJS.ProcessEnv) {
  const db = parseDatabaseConfig(env);
  if (!db.success) return null;
  if (db.data.DATABASE_PROVIDER === "sqlite") {
    const name = db.data.SQLITE_PATH.split(/[/\\]/).pop();
    return name || null;
  }
  try {
    return decodeURIComponent(new URL(db.data.DATABASE_URL).pathname.slice(1)) || null;
  } catch {
    return null;
  }
}

export type DevIntakeBlock = "switch_missing" | "target_mismatch" | "host_mismatch" | "lane_conflict" | "open";

/** Backward compatibility for the named-database development lane. */
export function explainDevIntake(headers: HeaderSource, env: NodeJS.ProcessEnv = process.env): { status: DevIntakeBlock; origin?: string } {
  if (functionalMockRequested(env) && env.GEO_BRAND_DEV_INTAKE === "true") return { status: "lane_conflict" };
  if (env.GEO_BRAND_DEV_INTAKE !== "true") return { status: "switch_missing" };
  const expected = env.GEO_BRAND_DEV_INTAKE_DATABASE?.trim() ?? "";
  const actual = configuredDatabaseName(env);
  if (!actual || (expected ? expected !== actual : env.NODE_ENV !== "development")) return { status: "target_mismatch" };
  const app = configuredOrigin(env);
  if (!app || !hostMatches(headers, app)) return { status: "host_mismatch" };
  return { status: "open", origin: app.origin };
}

export function brandIntakeOrigin(headers: HeaderSource, env: NodeJS.ProcessEnv = process.env): BrandIntake | null {
  const workspace = env.GEO_WORKSPACE_MODE?.trim();
  if (workspace && workspace !== "open") return null;
  const fixture = brandFixtureOrigin(headers, env);
  if (fixture) return { mode: "fixture", origin: fixture };
  if (functionalMockRequested(env)) {
    if (env.GEO_BRAND_DEV_INTAKE === "true") return null;
    const mock = functionalMockOrigin(headers, env);
    return mock ? { mode: "mock", origin: mock } : null;
  }
  if (!workspace && env.GEO_BRAND_DEV_INTAKE === "true") {
    const dev = explainDevIntake(headers, env);
    return dev.status === "open" && dev.origin ? { mode: "dev", origin: dev.origin } : null;
  }
  const developmentDefault = env.NODE_ENV === "development"
    && env.GEO_BRAND_DEV_INTAKE !== "false" && env.GEO_BRAND_DEV_INTAKE !== "0";
  if (workspace !== "open" && !developmentDefault) return null;
  const app = configuredOrigin(env);
  if (!app || !hostMatches(headers, app) || !parseDatabaseConfig(env).success) return null;
  return { mode: "real", origin: app.origin };
}

export function brandExportAllowed(headers: HeaderSource, env: NodeJS.ProcessEnv = process.env) {
  const mode = brandIntakeOrigin(headers, env)?.mode;
  return mode === "real" || mode === "dev" || mode === "fixture";
}

export function brandMaterialOrigin(headers: HeaderSource, env: NodeJS.ProcessEnv = process.env) {
  return brandIntakeOrigin(headers, env)?.origin ?? null;
}

export function brandMaterialAccess(headers: HeaderSource, env: NodeJS.ProcessEnv = process.env) {
  const intake = brandIntakeOrigin(headers, env);
  return intake ? { ok: true as const, ...intake } : { ok: false as const, error: "closed" as const };
}
