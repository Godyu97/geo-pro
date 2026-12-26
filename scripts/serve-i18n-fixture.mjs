import assert from "node:assert/strict";
import { cp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

// An isolated copy permits real loading / failure tests without production fault switches.
const root = process.cwd();
const fixture = path.join(root, ".cache/i18n-app");
const baseURL = new URL(process.env.BETTER_AUTH_URL);
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(baseURL.hostname));
await mkdir(fixture, { recursive: true });
await rm(path.join(fixture, "src"), { recursive: true, force: true });
await cp(path.join(root, "src"), path.join(fixture, "src"), { recursive: true });
for (const file of ["package.json", "pnpm-lock.yaml", "tsconfig.json", "next.config.ts"]) {
  await cp(path.join(root, file), path.join(fixture, file));
}
try { await symlink(path.join(root, "node_modules"), path.join(fixture, "node_modules"), "dir"); }
catch (error) { if (error.code !== "EEXIST") throw error; }

const probes = {
  error: 'export default function Probe() { throw new Error("Private test failure; never display this text"); }',
  loading: 'export default async function Probe() { await new Promise(resolve => setTimeout(resolve, 1500)); return <p>Ready</p>; }',
  unavailable: `import { AuthForm } from "@/components/layout/auth-form";
import { getLocale, getMessages } from "@/lib/i18n/server";
export default async function Probe() { const locale = await getLocale(); return <main id="main-content"><AuthForm configured={false} messages={getMessages(locale).auth} returnTo="/dashboard" /></main>; }`,
  fatal: 'export default function Probe() { return null; }',
};
for (const [name, source] of Object.entries(probes)) {
  const directory = path.join(fixture, `src/app/i18n-probe/${name}`);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "page.tsx"), `${source}\n`);
}
await cp(path.join(root, "src/app/(dashboard)/dashboard/loading.tsx"), path.join(fixture, "src/app/i18n-probe/loading/loading.tsx"));
const layout = path.join(fixture, "src/app/layout.tsx");
await writeFile(layout, (await readFile(layout, "utf8")).replace(
  '  const locale = await getLocale();',
  '  const requestHeaders = await (await import("next/headers")).headers();\n  if (requestHeaders.get("x-geo-path") === "/i18n-probe/fatal") throw new Error("Private root test failure");\n  const locale = await getLocale();',
));


const dashboard = path.join(fixture, "src/app/(dashboard)/dashboard/page.tsx");
await writeFile(dashboard, (await readFile(dashboard, "utf8")).replace(
  '  const { user } = await requireSession();',
  '  const { user } = await requireSession();\n  const fixtureHeaders = await (await import("next/headers")).headers();\n  if (fixtureHeaders.get("x-geo-path")?.includes("probeError=true")) throw new Error("Private dashboard test failure");',
));

const session = path.join(fixture, "src/lib/auth/session.ts");
await writeFile(session, (await readFile(session, "utf8"))
  .replace('  if (!isAuthConfigured()) {',
    '  if ((await headers()).get("cookie")?.includes("geo-auth-unconfigured=1") || !isAuthConfigured()) {')
  .replace('  try {',
    '  try {\n    if ((await headers()).get("cookie")?.includes("geo-auth-unavailable=1")) throw new Error("Private auth test failure");'));
const authRoute = path.join(fixture, "src/app/api/auth/[...all]/route.ts");
await writeFile(authRoute, (await readFile(authRoute, "utf8")).replace(
  '  try {',
  '  try {\n    if (request.cookies.get("geo-auth-unavailable")?.value === "1") throw new Error("Private auth test failure");',
));

const maintenanceService = path.join(fixture, "src/features/maintenance/service.ts");
await writeFile(maintenanceService, (await readFile(maintenanceService, "utf8")).replace(
  '    connection = getConnection();',
  '    connection = getConnection();\n    if ((await (await import("next/headers")).headers()).get("cookie")?.includes("geo-maintenance-unavailable=1")) return maintenanceUnavailable(undefined);',
));
const maintenancePage = path.join(fixture, "src/features/maintenance/access-page.tsx");
await writeFile(maintenancePage, (await readFile(maintenancePage, "utf8")).replace(
  '  await requireSession();',
  '  await requireSession();\n  if ((await (await import("next/headers")).headers()).get("cookie")?.includes("geo-maintenance-slow=1")) await new Promise(resolve => setTimeout(resolve, 1500));',
));

const supportDao = path.join(fixture, "src/features/support/dao.ts");
const supportSource = await readFile(supportDao, "utf8");
const supportRead = '    const id = opaqueIdSchema.parse(operationId);';
assert.ok(supportSource.includes(supportRead));
await writeFile(supportDao, supportSource.replace(supportRead, `    if ((await (await import("next/headers")).cookies()).get("geo-support-read")?.value === "slow-unavailable") {
      await new Promise(resolve => setTimeout(resolve, 1800));
      throw new Error("Private support fixture failure");
    }
${supportRead}`));

const settingsPage = path.join(fixture, "src/features/account/settings-page.tsx");
await writeFile(settingsPage, (await readFile(settingsPage, "utf8")).replace(
  '  const { user } = await requireSession();',
  '  const { user } = await requireSession();\n  if ((await (await import("next/headers")).headers()).get("cookie")?.includes("geo-settings-slow=1")) await new Promise(resolve => setTimeout(resolve, 1500));',
));

const brandService = path.join(fixture, "src/features/brands/service.ts");
const brandServiceSource = (await readFile(brandService, "utf8")).replace(
  '    return { data: await read(new BrandDao(getConnection())) };',
  '    const brandProbe = (await (await import("next/headers")).headers()).get("cookie") ?? "";\n    if (brandProbe.includes("geo-brands-unavailable=1")) throw new Error("Private brand fixture failure");\n    if (brandProbe.includes("geo-brands-slow=1")) await new Promise(resolve => setTimeout(resolve, 1500));\n    return { data: await read(new BrandDao(getConnection())) };',
);
const intakeRead = `export async function readNewBrandWorkspace(ownerId: string) {
  return readBrandData(async (dao) => {`;
assert.ok(brandServiceSource.includes(intakeRead));
await writeFile(brandService, brandServiceSource.replace(intakeRead, `export async function readNewBrandWorkspace(ownerId: string) {
  if ((await (await import("next/headers")).cookies()).get("geo-brand-intake-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private brand intake fixture failure");
  }
  return readBrandData(async (dao) => {`));

const evidenceCommands = path.join(fixture, "src/features/evidence/commands.ts");
const evidenceSource = await readFile(evidenceCommands, "utf8");
const evidenceRead = "  const found = await dao.observationWithBrandForOwner(ownerId, observationId);\n  if (!found) return null;";
assert.ok(evidenceSource.includes(evidenceRead));
await writeFile(evidenceCommands, evidenceSource.replace(evidenceRead, `  const probe = (await (await import("next/headers")).cookies()).get("geo-evidence-read")?.value;
  if (probe === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private evidence fixture failure");
  }
${evidenceRead}`));

const briefCommands = path.join(fixture, "src/features/content/commands.ts");
const briefSource = await readFile(briefCommands, "utf8");
const briefRead = `export async function readBriefDetail(
  db: DatabaseConnection,
  ownerId: string,
  briefId: string,
  fromVersion?: string | string[],
) {
  const source = brandIdSchema.optional().safeParse(fromVersion);
  if (!source.success) return denied("NOT_FOUND");
  const dao = new ContentDao(db);`;
assert.ok(briefSource.includes(briefRead));
await writeFile(briefCommands, briefSource.replace(briefRead, `export async function readBriefDetail(
  db: DatabaseConnection,
  ownerId: string,
  briefId: string,
  fromVersion?: string | string[],
) {
  if ((await (await import("next/headers")).cookies()).get("geo-content-brief-unavailable")?.value === "1") {
    throw new Error("Private content brief fixture failure");
  }
  const source = brandIdSchema.optional().safeParse(fromVersion);
  if (!source.success) return denied("NOT_FOUND");
  const dao = new ContentDao(db);`));

const batchRead = `export async function readBatch(
  db: DatabaseConnection,
  ownerId: string,
  batchId: string,
) {
  const dao = new ContentDao(db);`;
assert.ok(briefSource.includes(batchRead));
await writeFile(briefCommands, (await readFile(briefCommands, "utf8")).replace(batchRead, `export async function readBatch(
  db: DatabaseConnection,
  ownerId: string,
  batchId: string,
) {
  if ((await (await import("next/headers")).cookies()).get("geo-content-batch-unavailable")?.value === "1") {
    throw new Error("Private content batch fixture failure");
  }
  const dao = new ContentDao(db);`));

const versionRead = `export async function readContentVersion(
  db: DatabaseConnection,
  actorId: string,
  versionId: string,
  clock: Clock = () => new Date().toISOString(),
) {
  const dao = new ContentDao(db);`;
assert.ok((await readFile(briefCommands, "utf8")).includes(versionRead));
await writeFile(briefCommands, (await readFile(briefCommands, "utf8")).replace(versionRead, `export async function readContentVersion(
  db: DatabaseConnection,
  actorId: string,
  versionId: string,
  clock: Clock = () => new Date().toISOString(),
) {
  if ((await (await import("next/headers")).cookies()).get("geo-content-version-unavailable")?.value === "1") {
    throw new Error("Private content version fixture failure");
  }
  const dao = new ContentDao(db);`));

const calendarService = path.join(fixture, "src/features/content/maintenance.ts");
const calendarRead = `export async function readContentCalendar(
  db: DatabaseConnection,
  actorId: string,
  query: CalendarQuery,
  options?: { clock?: Clock; includeTimeline?: boolean },
) {`;
assert.ok((await readFile(calendarService, "utf8")).includes(calendarRead));
await writeFile(calendarService, (await readFile(calendarService, "utf8")).replace(calendarRead, `${calendarRead}
  if ((await (await import("next/headers")).cookies()).get("geo-content-calendar-unavailable")?.value === "1") {
    throw new Error("Private content calendar fixture failure");
  }`));

const publicationRead = `export async function readPublication(
  db: DatabaseConnection,
  actorId: string,
  publicationId: string,
) {
  const dao = new ContentDao(db);`;
assert.ok((await readFile(briefCommands, "utf8")).includes(publicationRead));
await writeFile(briefCommands, (await readFile(briefCommands, "utf8")).replace(publicationRead, `export async function readPublication(
  db: DatabaseConnection,
  actorId: string,
  publicationId: string,
) {
  if ((await (await import("next/headers")).cookies()).get("geo-content-publication-unavailable")?.value === "1") {
    throw new Error("Private content publication fixture failure");
  }
  const dao = new ContentDao(db);`));

// Supply known webpage observations only inside the isolated browser app.
const publicPageFetch = path.join(fixture, "src/lib/http/public-page-fetch.ts");
const publicPageFetchSource = await readFile(publicPageFetch, "utf8");
const fetchEntry = "export async function fetchPublicPage(";
assert.ok(publicPageFetchSource.includes(fetchEntry));
await writeFile(publicPageFetch, publicPageFetchSource.replace(fetchEntry, "async function fetchFromNetwork(") + `
export async function fetchPublicPage(rawUrl: string, options?: FetchOptions): Promise<PublicPageFetchOutcome> {
  const url = new URL(rawUrl);
  if (url.origin === "https://content-publication.example.com") {
    const { cookies } = await import("next/headers");
    const fixtureCookies = await cookies();
    const restricted = fixtureCookies.get("geo-publication-restricted")?.value === "1";
    const port = fixtureCookies.get("geo-publication-fixture-port")?.value;
    if (port && /^[0-9]{1,5}$/.test(port)) {
      const mode = restricted ? "restricted" : fixtureCookies.get("geo-publication-partial")?.value === "1" ? "partial" : "full";
      return fetchFromNetwork("http://127.0.0.1:" + port + "/" + mode, { allowLoopback: true });
    }
    const httpStatus = restricted ? 401 : 200;
    const body = "<title>合成报价</title><p>合成说明售价 100 CNY</p>";
    return { ok: true, ...classifyFetchedDocument({ pathname: url.pathname, httpStatus, body }) };
  }
  if (url.origin === "https://beian-equipment.example.com" && ["/draft", "/published"].includes(url.pathname)) {
    const body = "<p>支持离线巡检。合成产品说明，不得用于真实营销。</p><p>价格按门店数报价。合成报价说明，不得用于真实营销。</p><p>服务范围覆盖示例门店。合成日期说明，不得用于真实营销。</p>";
    return { ok: true, ...classifyFetchedDocument({ pathname: url.pathname, httpStatus: 200, body }) };
  }
  return fetchFromNetwork(rawUrl, options);
}
`);
process.env.GEO_PUBLIC_PAGE_FETCH = "true";

const variantRead = `export async function readChannelVariants(
  db: DatabaseConnection,
  actorId: string,
  versionId: string,
) {
  const dao = new ContentDao(db);`;
assert.ok((await readFile(briefCommands, "utf8")).includes(variantRead));
await writeFile(briefCommands, (await readFile(briefCommands, "utf8")).replace(variantRead, variantRead.replace(
  "  const dao = new ContentDao(db);",
  `  if ((await (await import("next/headers")).cookies()).get("geo-content-variant-unavailable")?.value === "1") {
    throw new Error("Private channel variant fixture failure");
  }
  const dao = new ContentDao(db);`,
)));

const reportCommands = path.join(fixture, "src/features/reports/commands.ts");
const reportClock = '(await (await import("next/headers")).cookies()).get("geo-reports-clock")?.value';
const reportList = `export async function listReports(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  limit = 20,
  options: SnapshotStorageOptions = {},
) {
  const adopted = await authorizeBrandViewer(db, ownerId, brandId);`;
const reportRequestRetest = `export async function requestRetest(
  db: QueryConnection,
  actorId: string,
  input: RequestRetestInput,
  clock: Clock = defaultClock,
) {`;
const reportGenerate = `export async function generateReport(
  db: DatabaseConnection,
  actorId: string,
  input: GenerateReportInput,
  clock: Clock = defaultClock,
  options: SnapshotStorageOptions = {},
  frozenMembership?: SnapshotMembership,
) {`;
const reportCommandsSource = await readFile(reportCommands, "utf8");
assert.ok(reportCommandsSource.includes(reportList));
assert.ok(reportCommandsSource.includes(reportRequestRetest));
assert.ok(reportCommandsSource.includes(reportGenerate));
await writeFile(reportCommands, reportCommandsSource
  .replace(reportList, `export async function listReports(
  db: QueryConnection,
  ownerId: string,
  brandId: string,
  limit = 20,
  options: SnapshotStorageOptions = {},
) {
  if ((await (await import("next/headers")).cookies()).get("geo-reports-unavailable")?.value === "1") {
    throw new Error("Private report fixture failure");
  }
  const fixtureNow = ${reportClock};
  if (fixtureNow && !options.now) options = { ...options, now: new Date(fixtureNow) };
  const adopted = await authorizeBrandViewer(db, ownerId, brandId);`)
  .replace(reportRequestRetest, `${reportRequestRetest}
  const fixtureInstant = ${reportClock};
  if (fixtureInstant) clock = () => fixtureInstant;`)
  .replace(reportGenerate, `${reportGenerate}
  const fixtureInstant = ${reportClock};
  if (fixtureInstant) clock = () => fixtureInstant;`));

const savedRetest = path.join(fixture, "src/features/reports/saved-retest.ts");
const savedRetestSource = await readFile(savedRetest, "utf8");
const savedComparisonFn = `export async function requestSavedComparison(
  db: DatabaseConnection,
  actorId: string,
  input: SavedComparisonInput,
  clock: Clock = () => new Date().toISOString().replace(/\\.\\d{3}Z$/, ".000Z"),
) {`;
const savedReminderFn = `export async function requestSavedReminder(
  db: QueryConnection,
  actorId: string,
  input: SavedReminderInput,
  clock?: Clock,
) {`;
const savedGenerateFn = `export async function generateSavedSnapshot(
  db: DatabaseConnection,
  actorId: string,
  input: SavedGenerateInput,
  clock?: Clock,
  options: SnapshotStorageOptions = {},
) {`;
assert.ok(savedRetestSource.includes(savedComparisonFn));
assert.ok(savedRetestSource.includes(savedReminderFn));
assert.ok(savedRetestSource.includes(savedGenerateFn));
await writeFile(savedRetest, savedRetestSource
  .replace(savedComparisonFn, `${savedComparisonFn}
  const fixtureInstant = ${reportClock};
  if (fixtureInstant) clock = () => fixtureInstant;`)
  .replace(savedReminderFn, `${savedReminderFn}
  const fixtureInstant = ${reportClock};
  if (fixtureInstant) clock = () => fixtureInstant;`)
  .replace(savedGenerateFn, `${savedGenerateFn}
  const fixtureInstant = ${reportClock};
  if (fixtureInstant) clock = () => fixtureInstant;`));

const observationCommands = path.join(fixture, "src/features/formal-retest/commands.ts");
const observationList = "export async function listFormalObservations(db: DatabaseConnection, actorId: string, brandId: string) {";
const observationSource = await readFile(observationCommands, "utf8");
const checkpointStart = /export async function recordFormalCheckpoint\([\s\S]*?\n\) \{/;
const observationClock = '(await (await import("next/headers")).cookies()).get("geo-observations-clock")?.value';
assert.ok(observationSource.includes(observationList));
assert.match(observationSource, checkpointStart);
await writeFile(observationCommands, observationSource.replace(observationList, `${observationList}
  if ((await (await import("next/headers")).cookies()).get("geo-observations-unavailable")?.value === "1") {
    throw new Error("Private observation fixture failure");
  }`).replace(checkpointStart, (start) => `${start}
  const fixtureInstant = ${observationClock};
  if (fixtureInstant) clock = () => fixtureInstant;`));

const observationPage = path.join(fixture, "src/features/formal-retest/observations-page.tsx");
const observationPageSource = await readFile(observationPage, "utf8");
const observationNow = "const now = new Date().toISOString();";
assert.ok(observationPageSource.includes(observationNow));
await writeFile(observationPage, observationPageSource.replace(observationNow,
  `const now = ${observationClock} ?? new Date().toISOString();`));

const interventionCommands = path.join(fixture, "src/features/formal-retest/intervention-commands.ts");
const interventionSource = await readFile(interventionCommands, "utf8");
const interventionList = "export async function listInterventionBatches(db: DatabaseConnection, actorId: string, brandId: string): Promise<ListResult> {";
assert.ok(interventionSource.includes(interventionList));
await writeFile(interventionCommands, interventionSource.replace(interventionList, `${interventionList}
  if ((await (await import("next/headers")).cookies()).get("geo-interventions-unavailable")?.value === "1") {
    throw new Error("Private intervention fixture failure");
  }`));

const leadCommands = path.join(fixture, "src/features/business-feedback/commands.ts");
const leadSource = await readFile(leadCommands, "utf8");
const leadList = "export async function listBusinessLeadsForBrand(db: QueryConnection, ownerId: string, brandId: string) {";
assert.ok(leadSource.includes(leadList));
await writeFile(leadCommands, leadSource.replace(leadList, `${leadList}
  if ((await (await import("next/headers")).cookies()).get("geo-leads-unavailable")?.value === "1") {
    throw new Error("Private leads fixture failure");
  }`));

const leadQualityCommands = path.join(fixture, "src/features/business-feedback/quality-commands.ts");
const leadQualitySource = await readFile(leadQualityCommands, "utf8");
const leadQualityList = "export async function listLeadQualityForBrand(db: DatabaseConnection, ownerId: string, brandId: string) {";
assert.ok(leadQualitySource.includes(leadQualityList));
await writeFile(leadQualityCommands, leadQualitySource.replace(leadQualityList, `${leadQualityList}
  if ((await (await import("next/headers")).cookies()).get("geo-lead-quality-unavailable")?.value === "1") {
    throw new Error("Private lead quality fixture failure");
  }`));

const leadSuggestionCommands = path.join(fixture, "src/features/business-feedback/suggestion-commands.ts");
const leadSuggestionSource = await readFile(leadSuggestionCommands, "utf8");
const leadSuggestionList = "export async function listLeadSuggestionsForBrand(db: DatabaseConnection, ownerId: string, brandId: string) {";
const leadSuggestionEnv = "  const env = options.env ?? process.env;";
assert.ok(leadSuggestionSource.includes(leadSuggestionList) && leadSuggestionSource.includes(leadSuggestionEnv));
await writeFile(leadSuggestionCommands, leadSuggestionSource
  .replace(leadSuggestionList, leadSuggestionList + '\n' + [
    '  const probe = (await (await import("next/headers")).cookies()).get("geo-lead-suggestions-read")?.value;',
    '  if (probe === "unavailable") throw new Error("Private lead suggestions fixture failure");',
  ].join("\n"))
  .replace(leadSuggestionEnv, [
    '  const port = Number((await (await import("next/headers")).cookies()).get("geo-lead-suggestions-mock-port")?.value);',
    '  const env = Number.isSafeInteger(port) && port > 0 && port < 65536 ? {',
    '    OPENAI_BASE_URL: "http://127.0.0.1:" + port + "/v1",',
    '    OPENAI_API_KEY: "fixture-only",',
    '    OPENAI_MODEL: "lead-suggestions-fixture",',
    '  } : {};',
  ].join("\n")));

const crawlerPage = path.join(fixture, "src/features/data-connections/crawler-page.tsx");
const crawlerSource = await readFile(crawlerPage, "utf8");
const crawlerLabels = "    const labels = await loadOwnedLabels(connection, workspace.readableBrandIds);";
assert.ok(crawlerSource.includes(crawlerLabels));
await writeFile(crawlerPage, crawlerSource.replace(crawlerLabels, `    const probe = (await (await import("next/headers")).cookies()).get("geo-crawler-visits-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private crawler visits fixture failure");
${crawlerLabels}`));

const connectorEventsPage = path.join(fixture, "src/features/data-connections/event-page.tsx");
const connectorEventsSource = await readFile(connectorEventsPage, "utf8");
const connectorEventLabels = "    const labels = await loadOwnedLabels(connection, workspace.readableBrandIds);";
assert.ok(connectorEventsSource.includes(connectorEventLabels));
await writeFile(connectorEventsPage, connectorEventsSource.replace(connectorEventLabels, `    const probe = (await (await import("next/headers")).cookies()).get("geo-connector-events-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private connector events fixture failure");
${connectorEventLabels}`));

const dataConnectionsPage = path.join(fixture, "src/features/data-connections/preview-page.tsx");
const dataConnectionsSource = await readFile(dataConnectionsPage, "utf8");
const dataConnectionLabels = "    const labels = await loadOwnedLabels(connection, workspace.readableBrandIds);";
assert.ok(dataConnectionsSource.includes(dataConnectionLabels));
await writeFile(dataConnectionsPage, dataConnectionsSource.replace(dataConnectionLabels, `    const probe = (await (await import("next/headers")).cookies()).get("geo-data-connections-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private data connections fixture failure");
${dataConnectionLabels}`));

const syncAuthorizationsPage = path.join(fixture, "src/features/data-connections/revocation-page.tsx");
const syncAuthorizationsSource = await readFile(syncAuthorizationsPage, "utf8");
const syncAuthorizationLabels = "    const labels = await loadOwnedLabels(connection, workspace.readableBrandIds);";
assert.ok(syncAuthorizationsSource.includes(syncAuthorizationLabels));
await writeFile(syncAuthorizationsPage, syncAuthorizationsSource.replace(syncAuthorizationLabels, `    const probe = (await (await import("next/headers")).cookies()).get("geo-sync-authorizations-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private sync authorizations fixture failure");
${syncAuthorizationLabels}`));

const notificationsPage = path.join(fixture, "src/features/notification-endpoints/notifications-page.tsx");
const notificationsSource = await readFile(notificationsPage, "utf8");
const notificationRead = "    return await listNotificationEndpoints(getConnection(), actorId, brandId);";
assert.ok(notificationsSource.includes(notificationRead));
await writeFile(notificationsPage, notificationsSource.replace(notificationRead, `    const probe = (await (await import("next/headers")).cookies()).get("geo-notification-endpoints-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private notification endpoints fixture failure");
${notificationRead}`));

const externalConnectionsPage = path.join(fixture, "src/features/external-connections/connections-page.tsx");
const externalConnectionsSource = await readFile(externalConnectionsPage, "utf8");
const externalConnectionLabels = "    const labels = await loadOwnedLabels(connection, workspace.brands.map((brand) => brand.id));";
assert.ok(externalConnectionsSource.includes(externalConnectionLabels));
await writeFile(externalConnectionsPage, externalConnectionsSource.replace(externalConnectionLabels, `    const probe = (await (await import("next/headers")).cookies()).get("geo-external-connections-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private external connections fixture failure");
${externalConnectionLabels}`));

const delegationsPage = path.join(fixture, "src/features/commercial/delegations-page.tsx");
const delegationsSource = await readFile(delegationsPage, "utf8");
const delegationsRead = `    workspace = requestedBrandId
      ? await listDelegationWorkspaceForBrand(getConnection(), user.id, requestedBrandId, now)
      : await listDelegationWorkspace(getConnection(), user.id, now);`;
assert.ok(delegationsSource.includes(delegationsRead));
await writeFile(delegationsPage, delegationsSource.replace(delegationsRead, `${delegationsRead}
    const probe = (await (await import("next/headers")).cookies()).get("geo-delegations-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") {
      workspace = null;
      throw new Error("Private brand delegation fixture failure");
    }`));

const ordersPage = path.join(fixture, "src/features/commercial/orders-page.tsx");
const ordersSource = await readFile(ordersPage, "utf8");
const ordersRead = `    workspace = requestedBrandId
      ? await loadOrderWorkspaceForBrand(getConnection(), user.id, requestedBrandId)
      : await loadOrderWorkspace(getConnection(), user.id);`;
assert.ok(ordersSource.includes(ordersRead));
await writeFile(ordersPage, ordersSource.replace(ordersRead, `${ordersRead}
    const probe = (await (await import("next/headers")).cookies()).get("geo-orders-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") {
      workspace = null;
      throw new Error("Private quote orders fixture failure");
    }`));

const deliveriesPage = path.join(fixture, "src/features/commercial/deliveries-page.tsx");
const deliveriesSource = await readFile(deliveriesPage, "utf8");
const deliveriesRead = `    workspace = requestedBrandId
      ? await loadDeliveryWorkspaceForBrand(getConnection(), user.id, requestedBrandId)
      : await loadDeliveryWorkspace(getConnection(), user.id);`;
assert.ok(deliveriesSource.includes(deliveriesRead));
await writeFile(deliveriesPage, deliveriesSource.replace(deliveriesRead, `    const probe = (await (await import("next/headers")).cookies()).get("geo-deliveries-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private delivery fixture failure");
${deliveriesRead}`));

const entitlementsPage = path.join(fixture, "src/features/commercial/entitlements-page.tsx");
const entitlementsSource = await readFile(entitlementsPage, "utf8");
const entitlementsRead = `    workspace = requestedBrandId
      ? await loadEntitlementWorkspaceForBrand(getConnection(), user.id, requestedBrandId)
      : await loadEntitlementWorkspace(getConnection(), user.id);`;
assert.ok(entitlementsSource.includes(entitlementsRead));
await writeFile(entitlementsPage, entitlementsSource.replace(entitlementsRead, `    const probe = (await (await import("next/headers")).cookies()).get("geo-entitlements-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private entitlements fixture failure");
${entitlementsRead}`));

const sharesPage = path.join(fixture, "src/features/commercial/shares-page.tsx");
const sharesSource = await readFile(sharesPage, "utf8");
const sharesRead = `    workspace = requestedBrandId
      ? await loadShareWorkspaceForBrand(getConnection(), user.id, requestedBrandId)
      : await loadShareWorkspace(getConnection(), user.id);`;
assert.ok(sharesSource.includes(sharesRead));
await writeFile(sharesPage, sharesSource.replace(sharesRead, `    const probe = (await (await import("next/headers")).cookies()).get("geo-shares-read")?.value;
    if (probe === "slow") await new Promise(resolve => setTimeout(resolve, 1800));
    if (probe === "unavailable") throw new Error("Private white-label share fixture failure");
${sharesRead}`));

const demoPage = path.join(fixture, "src/features/monitoring/demo-page.tsx");
const demoSource = await readFile(demoPage, "utf8");
const demoRead = "    const defaultBrand = await workspaceBrand(connection, user.id, undefined, \"read\");";
assert.ok(demoSource.includes(demoRead));
await writeFile(demoPage, demoSource.replace(demoRead, `    const probe = (await (await import("next/headers")).cookies()).get("geo-demo-read")?.value;
    if (probe === "slow-unavailable") {
      await new Promise(resolve => setTimeout(resolve, 1800));
      throw new Error("Private demo fixture failure");
    }
${demoRead}`));

const monitoringService = path.join(fixture, "src/features/monitoring/service.ts");
const monitoringSource = await readFile(monitoringService, "utf8");
const runRead = "export async function readOwnedRun(actorId: string, runId: string) {\n  try {";
assert.ok(monitoringSource.includes(runRead));
await writeFile(monitoringService, monitoringSource.replace(runRead, `${runRead}
    if ((await (await import("next/headers")).cookies()).get("geo-run-read")?.value === "slow-unavailable") {
      await new Promise(resolve => setTimeout(resolve, 1800));
      throw new Error("Private run fixture failure");
    }`));

const assetCommands = path.join(fixture, "src/features/asset-reuse/image-asset-commands.ts");
const assetSource = await readFile(assetCommands, "utf8");
const assetRead = 'export async function listImageAssets(db: QueryConnection, actorId: string, brandId: string): Promise<ImageAssetList> {';
assert.ok(assetSource.includes(assetRead));
await writeFile(assetCommands, assetSource.replace(assetRead, `${assetRead}
  if ((await (await import("next/headers")).cookies()).get("geo-image-assets-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private image assets fixture failure");
  }`));

const sourceCommands = path.join(fixture, "src/features/asset-reuse/commands.ts");
const sourceOriginals = await readFile(sourceCommands, "utf8");
const sourceRead = "export async function listImportedOriginals(db: DatabaseConnection, userId: string, brandId: string, now = new Date()) {";
assert.ok(sourceOriginals.includes(sourceRead));
await writeFile(sourceCommands, sourceOriginals.replace(sourceRead, `${sourceRead}
  if ((await (await import("next/headers")).cookies()).get("geo-source-originals-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private source originals fixture failure");
  }`));

const templateCommands = path.join(fixture, "src/features/asset-reuse/template-commands.ts");
const templateSource = await readFile(templateCommands, "utf8");
const templateRead = "export async function listContentTemplates(db: QueryConnection, actorId: string, brandId: string): Promise<TemplateList> {";
assert.ok(templateSource.includes(templateRead));
await writeFile(templateCommands, templateSource.replace(templateRead, `${templateRead}
  if ((await (await import("next/headers")).cookies()).get("geo-content-templates-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private content templates fixture failure");
  }`));

const profileCommands = path.join(fixture, "src/features/channel-variants/commands.ts");
const profileSource = await readFile(profileCommands, "utf8");
const profileRead = `export async function listChannelProfiles(
  db: DatabaseConnection,
  actorId: string,
  brandId: string,
  now = new Date().toISOString(),
) {`;
const profileWrite = "  const parsed = publishChannelProfileSchema.safeParse(input);";
assert.ok(profileSource.includes(profileRead) && profileSource.includes(profileWrite));
await writeFile(profileCommands, profileSource
  .replace(profileRead, `${profileRead}
  if ((await (await import("next/headers")).cookies()).get("geo-channel-profiles-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private channel profiles fixture failure");
  }`)
  .replace(profileWrite, `  if ((await (await import("next/headers")).cookies()).get("geo-channel-profiles-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }
${profileWrite}`));

const protocolCommands = path.join(fixture, "src/features/monitoring/protocol-commands.ts");
const protocolSource = await readFile(protocolCommands, "utf8");
const protocolRead = `export async function listSamplingProtocols(
  db: DatabaseConnection,
  actorId: string,
  brandId?: string,
): Promise<SamplingProtocolList | null> {`;
const protocolWrite = `export async function createSamplingProtocol(
  db: DatabaseConnection,
  actorId: string,
  input: CreateSamplingProtocolInput,
  clock: Clock = systemClock,
): Promise<{ protocol: SamplingProtocolView } | { error: SamplingProtocolError }> {`;
assert.ok(protocolSource.includes(protocolRead) && protocolSource.includes(protocolWrite));
await writeFile(protocolCommands, protocolSource
  .replace(protocolRead, `${protocolRead}
  if ((await (await import("next/headers")).cookies()).get("geo-protocols-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private sampling protocols fixture failure");
  }`)
  .replace(protocolWrite, `${protocolWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-protocols-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const usageActivity = path.join(fixture, "src/features/monitoring/activity.ts");
const usageSource = await readFile(usageActivity, "utf8");
const usageRead = "export async function readOwnerUsage(connection: DatabaseConnection, actorId: string, filter: UsageFilter) {\n  try {";
assert.ok(usageSource.includes(usageRead));
await writeFile(usageActivity, usageSource.replace(usageRead, `${usageRead}
    if ((await (await import("next/headers")).cookies()).get("geo-usage-read")?.value === "slow-unavailable") {
      await new Promise(resolve => setTimeout(resolve, 1800));
      throw new Error("Private usage fixture failure");
    }`));

const capabilityService = path.join(fixture, "src/features/capabilities/service.ts");
const capabilitySource = await readFile(capabilityService, "utf8");
const capabilityRead = "export async function readUserCapabilities(now = new Date().toISOString()) {\n  try {";
assert.ok(capabilitySource.includes(capabilityRead));
await writeFile(capabilityService, capabilitySource.replace(capabilityRead, `${capabilityRead}
    if ((await (await import("next/headers")).cookies()).get("geo-monitoring-new-read")?.value === "slow-unavailable") {
      await new Promise(resolve => setTimeout(resolve, 1800));
      throw new Error("Private monitoring-new fixture failure");
    }`));

const captureCommands = path.join(fixture, "src/features/assisted-capture/commands.ts");
const captureSource = await readFile(captureCommands, "utf8");
const captureRead = "export async function readCaptureWorkspace(db: DatabaseConnection, ownerId: string, requestedBrandId?: string): Promise<CaptureWorkspaceView> {";
const captureWrite = `export async function createCaptureSheet(
  db: DatabaseConnection,
  ownerId: string,
  input: CreateCaptureSheetInput,
  clock: Clock = systemClock,
): Promise<SheetResult> {`;
assert.ok(captureSource.includes(captureRead) && captureSource.includes(captureWrite));
await writeFile(captureCommands, captureSource
  .replace(captureRead, `${captureRead}
  if ((await (await import("next/headers")).cookies()).get("geo-capture-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private assisted capture fixture failure");
  }`)
  .replace(captureWrite, `${captureWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-capture-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const factService = path.join(fixture, "src/features/brand-facts/service.ts");
const factSource = await readFile(factService, "utf8");
const factRead = "export async function readFactWorkspace(db: QueryConnection, scope: FactScope, query: WorkspaceQuery, clock = clockNow) {";
const factWrite = "export async function executeFactCommand(db: DatabaseConnection, inputScope: unknown, input: unknown, clock = clockNow) {";
assert.ok(factSource.includes(factRead) && factSource.includes(factWrite));
await writeFile(factService, factSource
  .replace(factRead, `${factRead}
  if ((await (await import("next/headers")).cookies()).get("geo-brand-facts-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private brand facts fixture failure");
  }`)
  .replace(factWrite, `${factWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-brand-facts-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const promptService = path.join(fixture, "src/features/prompts/service.ts");
const promptSource = await readFile(promptService, "utf8");
const promptRead = "export async function readPromptWorkspace(db: QueryConnection, scope: PromptScope, query: ReadQuery) {";
const promptWrite = "export async function executePromptCommand(db: DatabaseConnection, inputScope: unknown, input: unknown, clock = clockNow) {";
assert.ok(promptSource.includes(promptRead) && promptSource.includes(promptWrite));
await writeFile(promptService, promptSource
  .replace(promptRead, `${promptRead}
  if ((await (await import("next/headers")).cookies()).get("geo-brand-questions-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private brand questions fixture failure");
  }`)
  .replace(promptWrite, `${promptWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-brand-questions-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const questionEntryRead = "export async function readQuestionEntry(db: QueryConnection, ownerId: string, requestedBrandId?: string) {";
const questionEntrySource = await readFile(promptService, "utf8");
assert.ok(questionEntrySource.includes(questionEntryRead));
await writeFile(promptService, questionEntrySource.replace(questionEntryRead, `${questionEntryRead}
  if ((await (await import("next/headers")).cookies()).get("geo-question-entry-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private question entry fixture failure");
  }`));

const questionEntryPage = path.join(fixture, "src/features/prompts/entry-page.tsx");
const questionEntryPageSource = await readFile(questionEntryPage, "utf8");
const questionEntryAccess = "  const material = brandMaterialAccess(requestHeaders);";
assert.ok(questionEntryPageSource.includes(questionEntryAccess));
await writeFile(questionEntryPage, questionEntryPageSource.replace(questionEntryAccess, `  const entryAccess = (await (await import("next/headers")).cookies()).get("geo-question-entry-access")?.value;
  const material = entryAccess === "closed"
    ? { ok: false as const, error: "closed" as const }
    : brandMaterialAccess(requestHeaders);`));

const entityCommands = path.join(fixture, "src/features/entity-accuracy/commands.ts");
const entityCommandsSource = await readFile(entityCommands, "utf8");
const entityReviewsRead = `export async function readEntityReviewWorkspace(
  db: QueryConnection,
  actorId: string,
  brandId: string,
): Promise<EntityReviewWorkspace | { error: "NOT_FOUND" }> {`;
const entityReviewsWrite = `export async function recordEntityReviews(
  db: DatabaseConnection,
  actorId: string,
  input: unknown,
  clock: Clock = systemClock,
) {`;
assert.ok(entityCommandsSource.includes(entityReviewsRead) && entityCommandsSource.includes(entityReviewsWrite));
await writeFile(entityCommands, entityCommandsSource
  .replace(entityReviewsRead, `${entityReviewsRead}
  if ((await (await import("next/headers")).cookies()).get("geo-entity-reviews-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private entity reviews fixture failure");
  }`)
  .replace(entityReviewsWrite, `${entityReviewsWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-entity-reviews-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const entityRevisions = path.join(fixture, "src/features/entity-accuracy/revisions.ts");
const entityRevisionsSource = await readFile(entityRevisions, "utf8");
const entityCorrectionsRead = `export async function readEntityRevisionWorkspace(
  db: QueryConnection,
  actorId: string,
  brandId: string,
): Promise<EntityRevisionWorkspace | { error: "NOT_FOUND" }> {`;
const entityDisambiguationWrite = `export async function confirmEntityDisambiguation(
  db: DatabaseConnection,
  actorId: string,
  input: unknown,
  clock: Clock = systemClock,
  cache?: CacheStore,
) {`;
const entityCorrectionWrite = `export async function recordEntityCorrection(
  db: DatabaseConnection,
  actorId: string,
  input: unknown,
  clock: Clock = systemClock,
) {`;
assert.ok(
  entityRevisionsSource.includes(entityCorrectionsRead)
  && entityRevisionsSource.includes(entityDisambiguationWrite)
  && entityRevisionsSource.includes(entityCorrectionWrite),
);
await writeFile(entityRevisions, entityRevisionsSource
  .replace(entityCorrectionsRead, `${entityCorrectionsRead}
  if ((await (await import("next/headers")).cookies()).get("geo-entity-corrections-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private entity corrections fixture failure");
  }`)
  .replace(entityDisambiguationWrite, `${entityDisambiguationWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-entity-corrections-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`)
  .replace(entityCorrectionWrite, `${entityCorrectionWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-entity-corrections-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const deletionService = path.join(fixture, "src/features/brands/service.ts");
const deletionServiceSource = await readFile(deletionService, "utf8");
const deletionPreview = `export async function readDeletionPreview(actorId: string, brandId: string) {
  return readBrandData(async (dao) => {
    const scope = await authorizeBrandOwner(dao.connectionForWrite(), actorId, brandId);
    if (!scope) return null;
    return dao.deletionImpact(scope.ownerId, brandId);
  });
}`;
const deletionRecovery = `export async function readDeletionRecovery(actorId: string, brandId: string) {
  return readBrandData(async (dao) => {
    const scope = await authorizeBrandOwner(dao.connectionForWrite(), actorId, brandId, { allowFrozen: true });
    if (!scope) return null;
    return dao.deletionState(scope.ownerId, brandId);
  });
}`;
assert.ok(deletionServiceSource.includes(deletionPreview) && deletionServiceSource.includes(deletionRecovery));
await writeFile(deletionService, deletionServiceSource
  .replace(deletionPreview, `export async function readDeletionPreview(actorId: string, brandId: string) {
  if ((await (await import("next/headers")).cookies()).get("geo-brand-deletion-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private brand deletion fixture failure");
  }
  return readBrandData(async (dao) => {
    const scope = await authorizeBrandOwner(dao.connectionForWrite(), actorId, brandId);
    if (!scope) return null;
    return dao.deletionImpact(scope.ownerId, brandId);
  });
}`)
  .replace(deletionRecovery, `export async function readDeletionRecovery(actorId: string, brandId: string) {
  if ((await (await import("next/headers")).cookies()).get("geo-brand-recovery-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private brand recovery fixture failure");
  }
  return readBrandData(async (dao) => {
    const scope = await authorizeBrandOwner(dao.connectionForWrite(), actorId, brandId, { allowFrozen: true });
    if (!scope) return null;
    return dao.deletionState(scope.ownerId, brandId);
  });
}`));

const deletionCommands = path.join(fixture, "src/features/brands/commands.ts");
const deletionCommandSource = await readFile(deletionCommands, "utf8");
const deletionCommand = `export async function executeBrandCommand(
  connection: DatabaseConnection, actorId: string, command: BrandCommand,
  session?: BrandRecoverySession, clock = () => new Date(), cache?: CacheStore,
): Promise<CommandResult> {`;
assert.ok(deletionCommandSource.includes(deletionCommand));
await writeFile(deletionCommands, deletionCommandSource.replace(deletionCommand, `${deletionCommand}
  const brandWrite = await (await import("next/headers")).cookies();
  if (brandWrite.get("geo-brand-deletion-write")?.value === "slow" || brandWrite.get("geo-brand-intake-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const assistantCommands = path.join(fixture, "src/features/assistant/commands.ts");
const assistantSource = await readFile(assistantCommands, "utf8");
const assistantRead = `export async function readAssistantWorkspace(
  db: DatabaseConnection,
  actorId: string,
  requestedBrandId?: string,
) {`;
const assistantConfirm = `export async function confirmPlanItems(
  db: DatabaseConnection,
  actorId: string,
  planId: string,
  input: ConfirmAssistantPlanInput,
  options: PlanOptions = {},
) {`;
assert.ok(assistantSource.includes(assistantRead));
assert.ok(assistantSource.includes(assistantConfirm));
await writeFile(assistantCommands, assistantSource
  .replace(assistantRead, `${assistantRead}
  if ((await (await import("next/headers")).cookies()).get("geo-assistant-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private assistant fixture failure");
  }`)
  .replace(assistantConfirm, `${assistantConfirm}
  if ((await (await import("next/headers")).cookies()).get("geo-assistant-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const strategyCommands = path.join(fixture, "src/features/assistant/strategy-commands.ts");
const strategySource = await readFile(strategyCommands, "utf8");
const strategyRead = `export async function readStrategyWorkspace(
  db: DatabaseConnection,
  actorId: string,
  requestedBrandId?: string,
) {`;
const strategySave = `export async function saveStrategyTemplate(
  db: DatabaseConnection,
  actorId: string,
  input: SaveStrategyTemplateInput,
  options: TemplateOptions = {},
) {`;
assert.ok(strategySource.includes(strategyRead));
assert.ok(strategySource.includes(strategySave));
await writeFile(strategyCommands, strategySource
  .replace(strategyRead, `${strategyRead}
  if ((await (await import("next/headers")).cookies()).get("geo-strategy-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private strategy fixture failure");
  }`)
  .replace(strategySave, `${strategySave}
  if ((await (await import("next/headers")).cookies()).get("geo-strategy-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const localObservationCommands = path.join(fixture, "src/features/local-presence/commands.ts");
const localObservationSource = await readFile(localObservationCommands, "utf8");
const localObservationRead = "export async function listLocalObservations(db: DatabaseConnection, actorId: string): Promise<LocalObservationList> {";
const localObservationBrandRead = "export async function readLocalObservationsForBrand(db: DatabaseConnection, actorId: string, brandId: string) {";
const localObservationWrite = `export async function registerLocalObservation(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterLocalObservationInput,
  clock: Clock = systemClock,
): Promise<{ observation: LocalObservationView } | { error: "NOT_FOUND" | "FORBIDDEN" }> {`;
assert.ok(localObservationSource.includes(localObservationRead));
assert.ok(localObservationSource.includes(localObservationBrandRead));
assert.ok(localObservationSource.includes(localObservationWrite));
const localObservationFailSnippet = `
  if ((await (await import("next/headers")).cookies()).get("geo-local-observations-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private local observations fixture failure");
  }`;
await writeFile(localObservationCommands, localObservationSource
  .replace(localObservationRead, `${localObservationRead}${localObservationFailSnippet}`)
  .replace(localObservationBrandRead, `${localObservationBrandRead}${localObservationFailSnippet}`)
  .replace(localObservationWrite, `${localObservationWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-local-observations-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const brandStoreCommands = path.join(fixture, "src/features/local-presence/store-commands.ts");
const brandStoreSource = await readFile(brandStoreCommands, "utf8");
const brandStoreRead = "export async function listBrandStores(db: DatabaseConnection, actorId: string): Promise<BrandStoreList> {";
const brandStoreBrandRead = "export async function readBrandStoresForBrand(db: DatabaseConnection, actorId: string, brandId: string) {";
const brandStoreWrite = `export async function registerBrandStore(
  db: DatabaseConnection,
  actorId: string,
  input: RegisterBrandStoreInput,
  clock: Clock = systemClock,
): Promise<{ store: BrandStoreView } | { error: "NOT_FOUND" | "FORBIDDEN" }> {`;
assert.ok(brandStoreSource.includes(brandStoreRead));
assert.ok(brandStoreSource.includes(brandStoreBrandRead));
assert.ok(brandStoreSource.includes(brandStoreWrite));
const brandStoreFailSnippet = `
  if ((await (await import("next/headers")).cookies()).get("geo-brand-stores-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private brand stores fixture failure");
  }`;
await writeFile(brandStoreCommands, brandStoreSource
  .replace(brandStoreRead, `${brandStoreRead}${brandStoreFailSnippet}`)
  .replace(brandStoreBrandRead, `${brandStoreBrandRead}${brandStoreFailSnippet}`)
  .replace(brandStoreWrite, `${brandStoreWrite}
  if ((await (await import("next/headers")).cookies()).get("geo-brand-stores-write")?.value === "slow") {
    await new Promise(resolve => setTimeout(resolve, 1200));
  }`));

const mediaCommands = path.join(fixture, "src/features/local-presence/media-commands.ts");
const mediaSource = await readFile(mediaCommands, "utf8");
const mediaRead = "export async function listMediaReviews(db: DatabaseConnection, actorId: string): Promise<MediaReviewList> {";
const mediaBrandRead = "export async function readMediaReviewsForBrand(db: DatabaseConnection, actorId: string, brandId: string) {";
assert.ok(mediaSource.includes(mediaRead));
assert.ok(mediaSource.includes(mediaBrandRead));
const mediaFailSnippet = `
  if ((await (await import("next/headers")).cookies()).get("geo-media-reviews-read")?.value === "slow-unavailable") {
    await new Promise(resolve => setTimeout(resolve, 1800));
    throw new Error("Private media review fixture failure");
  }`;
await writeFile(mediaCommands, mediaSource
  .replace(mediaRead, `${mediaRead}${mediaFailSnippet}`)
  .replace(mediaBrandRead, `${mediaBrandRead}${mediaFailSnippet}`));

const workspaceReadPages = [
  ["local-presence/industry-packs-page.tsx", "industry-packs"],
  ["monitoring/explorations-page.tsx", "explorations"],
  ["approval-policy/approval-policy-page.tsx", "approval-policy"],
  ["team-access/team-page.tsx", "team"],
];
for (const [feature, name] of workspaceReadPages) {
  const page = path.join(fixture, "src/features", feature);
  const source = await readFile(page, "utf8");
  const read = "  try {\n    const db = getConnection();";
  assert.ok(source.includes(read));
  await writeFile(page, source.replace(read, `  try {
    if ((await (await import("next/headers")).cookies()).get("geo-workspace-read")?.value === ${JSON.stringify(name)}) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      throw new Error("Private workspace read fixture failure");
    }
    const db = getConnection();`));
}

const industryPackCommands = path.join(fixture, "src/features/local-presence/industry-pack-commands.ts");
const industryPackSource = await readFile(industryPackCommands, "utf8");
const industryPackEnv = "  const env = options.env ?? process.env;";
assert.ok(industryPackSource.includes(industryPackEnv));
await writeFile(industryPackCommands, industryPackSource.replace(industryPackEnv, `
  const port = Number((await (await import("next/headers")).cookies()).get("geo-industry-pack-mock-port")?.value);
  const env = Number.isInteger(port) && port >= 1024 && port <= 65535 ? {
    OPENAI_BASE_URL: "http://127.0.0.1:" + port + "/v1",
    OPENAI_API_KEY: "fixture-only",
    OPENAI_MODEL: "industry-pack-fixture",
  } : {};`));

function command(args) {
  const child = spawn("pnpm", ["exec", "next", ...args], { cwd: root, env: process.env, stdio: "inherit" });
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => child.kill(signal));
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`Next.js exited with code ${code}`)));
  });
}
await command(["build", fixture]);
await command(["start", fixture, "--hostname", baseURL.hostname, "--port", baseURL.port]);
