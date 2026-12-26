import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function read(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

test("workspace shell keeps a single content landmark", () => {
  const sidebar = read("../../src/components/ui/sidebar.tsx");
  const inset = sidebar.slice(sidebar.indexOf("function SidebarInset"), sidebar.indexOf("function SidebarInput"));
  assert.match(inset, /<div/);
  assert.doesNotMatch(inset, /<main/);

  const layout = read("../../src/app/(dashboard)/layout.tsx");
  assert.equal([...layout.matchAll(/<main\b/g)].length, 1);
  assert.match(layout, /id="main-content"/);
});

test("brand entry keeps the task and related actions in the workspace canvas", () => {
  const brands = read("../../src/features/brands/pages.tsx");
  const index = brands.slice(brands.indexOf("export async function BrandIndexPage"), brands.indexOf("export async function NewBrandPage"));
  assert.doesNotMatch(index, /<main\b/);
  assert.match(index, /relatedLabel=\{relatedLabel\}/);
  assert.match(index, /break-words/);
  assert.match(index, /relatedEntries/);
  assert.match(brands, /whitespace-normal/);
  assert.match(index, /noActiveBrand/);
  assert.match(index, /viewBrand/);
  assert.match(index, /newOrResume/);
});

test("brand detail keeps the monitoring action and recovery in the workspace canvas", () => {
  const brands = read("../../src/features/brands/pages.tsx");
  const detail = brands.slice(brands.indexOf("export async function BrandDetailsPage"), brands.indexOf("export async function BrandDeletionPage"));
  assert.doesNotMatch(detail, /<main\b/);
  assert.match(detail, /detailTask/);
  assert.match(detail, /relatedEntries/);
  assert.match(detail, /readinessAction/);
  assert.match(detail, /\[overflow-wrap:anywhere\]/);
  assert.match(detail, /brandActionClass/);
  assert.match(detail, /readinessUnavailable/);
});

test("answer list keeps the task and related actions in the workspace canvas", () => {
  const answers = read("../../src/features/evidence/answers-page.tsx");
  assert.doesNotMatch(answers, /<main\b/);
  assert.match(answers, /aria-label=\{relatedLabel\}/);
  assert.match(answers, /break-words/);
  assert.match(answers, /relatedEntries/);
  assert.match(answers, /whitespace-normal/);
  assert.match(answers, /answersNoBrand/);
  assert.match(answers, /openEvidence/);
});

test("evidence overview keeps the task and related actions in the workspace canvas", () => {
  const overview = read("../../src/features/evidence/overview-page.tsx");
  assert.doesNotMatch(overview, /<main\b/);
  assert.match(overview, /aria-label=\{relatedLabel\}/);
  assert.match(overview, /break-words/);
  assert.match(overview, /relatedEntries/);
  assert.match(overview, /whitespace-normal/);
  assert.doesNotMatch(overview, /<Badge/);
});

test("content entry keeps the task and related actions in the workspace canvas", () => {
  const content = read("../../src/features/content/list-page.tsx");
  assert.doesNotMatch(content, /<main\b/);
  assert.match(content, /aria-label=\{relatedLabel\}/);
  assert.match(content, /break-words/);
  assert.match(content, /relatedEntries/);
  assert.match(content, /gapCount/);
  assert.doesNotMatch(content, /gaps=/);
});

test("competitor analysis keeps the task, share table and recovery in the workspace canvas", () => {
  const page = read("../../src/features/competitors/page.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.match(page, /aria-label=\{relatedLabel\}/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /currentBrand/);
  assert.match(page, /shareRegion/);
  assert.match(page, /overflow-x-auto/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /unorderedCount > 0 && !workspace\.rank\.ranked/);
  assert.match(page, /saveSet/);
});

test("content batch keeps the next action and recovery in the workspace canvas", () => {
  const batch = read("../../src/features/content/batch-page.tsx");
  assert.doesNotMatch(batch, /<main\b/);
  assert.match(batch, /batchTaskRetry/);
  assert.match(batch, /batchTaskPaused/);
  assert.match(batch, /batchUnavailable/);
  assert.match(batch, /relatedEntries/);
  assert.match(batch, /retry-failed/);
  assert.match(batch, /canPause/);
  assert.match(batch, /\[overflow-wrap:anywhere\]/);
  assert.match(batch, /whitespace-normal/);
  assert.doesNotMatch(batch, /attempts=/);
});

test("content version keeps the next review action and recovery in the workspace canvas", () => {
  const version = read("../../src/features/content/version-page.tsx");
  assert.doesNotMatch(version, /<main\b/);
  assert.match(version, /versionTaskDraft/);
  assert.match(version, /versionTaskReview/);
  assert.match(version, /versionUnavailable/);
  assert.match(version, /relatedEntries/);
  assert.match(version, /submit-review/);
  assert.match(version, /approve-content/);
  assert.match(version, /\[overflow-wrap:anywhere\]/);
  assert.match(version, /whitespace-normal/);
});

test("channel variants keep the next approval action and recovery in the workspace canvas", () => {
  const page = read("../../src/features/content/channel-variants-page.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.match(page, /channelVariantTaskDiverged/);
  assert.match(page, /channelVariantTaskUnapproved/);
  assert.match(page, /channelVariantTaskExport/);
  assert.match(page, /channelVariantTaskBlocked/);
  assert.match(page, /channelVariantUnavailable/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /saveChannelVariant/);
  assert.match(page, /approveChannelVariant/);
  assert.match(page, /exportChannelVariant/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(page, /whitespace-normal/);
});

test("content calendar keeps the next maintenance action and recovery in the workspace canvas", () => {
  const calendar = read("../../src/features/content/calendar-page.tsx");
  assert.doesNotMatch(calendar, /<main\b/);
  assert.match(calendar, /calendarTaskPlanned/);
  assert.match(calendar, /calendarTaskBlocked/);
  assert.match(calendar, /calendarTaskEmpty/);
  assert.match(calendar, /calendarUnavailable/);
  assert.match(calendar, /relatedEntries/);
  assert.match(calendar, /calendarOpenPlanned/);
  assert.match(calendar, /calendarOpenBlocked/);
  assert.match(calendar, /scanExpiredFacts/);
  assert.match(calendar, /settleChannels/);
  assert.match(calendar, /calendarChain/);
  assert.match(calendar, /overflow-x-auto/);
  assert.match(calendar, /\[overflow-wrap:anywhere\]/);
  assert.match(calendar, /whitespace-normal/);
  assert.match(calendar, /whitespace-nowrap/);
});

test("content publication keeps the next check and recovery in the workspace canvas", () => {
  const publication = read("../../src/features/content/publication-page.tsx");
  assert.doesNotMatch(publication, /<main\b/);
  assert.match(publication, /publicationTaskCheck/);
  assert.match(publication, /publicationTaskLimited/);
  assert.match(publication, /publicationTaskDraft/);
  assert.match(publication, /publicationUnavailable/);
  assert.match(publication, /relatedEntries/);
  assert.match(publication, /\/dashboard\/content\?brandId=\$\{encodeURIComponent\(publication\.brandId\)\}/);
  assert.match(publication, /runPublicCheck/);
  assert.match(publication, /submitManualEvidence/);
  assert.match(publication, /\[overflow-wrap:anywhere\]/);
  assert.match(publication, /whitespace-normal/);
});

test("content brief keeps the next action and recovery in the workspace canvas", () => {
  const brief = read("../../src/features/content/brief-page.tsx");
  assert.doesNotMatch(brief, /<main\b/);
  assert.match(brief, /briefTaskReady/);
  assert.match(brief, /briefTaskGaps/);
  assert.match(brief, /briefUnavailable/);
  assert.match(brief, /relatedEntries/);
  assert.match(brief, /confirmBrief/);
  assert.match(brief, /gapActionAudience/);
  assert.match(brief, /\[overflow-wrap:anywhere\]/);
  assert.match(brief, /whitespace-normal/);
  assert.match(brief, /gapFields\[gap\.code\]\.text/);
});

test("observation plan keeps the next checkpoint action and recovery in the workspace canvas", () => {
  const page = read("../../src/features/formal-retest/observations-page.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.match(page, /taskEmpty/);
  assert.match(page, /taskPending/);
  assert.match(page, /taskProgress/);
  assert.match(page, /taskExploratory/);
  assert.match(page, /taskFormal/);
  assert.match(page, /requestFormal/);
  assert.match(page, /viewExcluded/);
  assert.match(page, /viewHistory/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(page, /whitespace-normal/);
});

test("report entry keeps the current snapshot action and recovery in the workspace canvas", () => {
  const reports = read("../../src/features/reports/list-page.tsx");
  assert.doesNotMatch(reports, /<main\b/);
  assert.match(reports, /tracking-tight/);
  assert.match(reports, /aria-label=\{relatedLabel\}/);
  assert.match(reports, /break-words/);
  assert.match(reports, /relatedEntries/);
  assert.match(reports, /snapshotTaskCurrent/);
  assert.match(reports, /snapshotTaskEmpty/);
  assert.match(reports, /snapshotTaskHistory/);
  assert.match(reports, /downloadCurrentJson/);
  assert.match(reports, /reportsUnavailable/);
  assert.match(reports, /\[overflow-wrap:anywhere\]/);
  assert.match(reports, /whitespace-normal/);
});

test("sampling protocols keep header actions, wrapping, and read recovery in the workspace canvas", () => {
  const page = read("../../src/features/monitoring/protocols-page.tsx");
  const panel = read("../../src/features/monitoring/protocols-panel.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.doesNotMatch(panel, /<main\b/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /reload/);
  assert.match(page, /goBrands/);
  assert.match(page, /startDraft/);
  assert.match(page, /browseProtocols/);
  assert.match(page, /whitespace-normal/);
  assert.match(panel, /\[overflow-wrap:anywhere\]/);
  assert.match(panel, /aria-disabled=\{pending\}/);
});

test("settings usage keeps header actions, table container, wrapping, and read recovery in the workspace canvas", () => {
  const page = read("../../src/features/monitoring/usage-page.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /retry/);
  assert.match(page, /backSettings/);
  assert.match(page, /adjustScope/);
  assert.match(page, /viewLedger/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(page, /<Table/);
  assert.match(page, /<Badge/);
});

test("monitoring run confirmation keeps header actions, shared cards, wrapping, and read recovery in the workspace canvas", () => {
  const page = read("../../src/features/capabilities/run-page.tsx");
  const confirm = read("../../src/features/capabilities/run-confirm.tsx");
  const registration = read("../../src/features/monitoring/registration.tsx");
  const form = read("../../src/features/monitoring/registration-form.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.doesNotMatch(confirm, /<main\b/);
  assert.doesNotMatch(registration, /<main\b/);
  assert.doesNotMatch(form, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /retry/);
  assert.match(page, /backMonitoring/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /<Card/);
  assert.match(confirm, /<CardContent/);
  assert.match(confirm, /<Badge/);
  for (const space of ["formal", "demo"]) {
    const button = confirm.split("<Button ").find((part) => part.includes('submit("' + space + '")'));
    assert.ok(button);
    assert.match(button, /\sdisabled=\{pending \|\| selected\.length === 0\}/);
    assert.match(button, /aria-disabled=\{pending \|\| selected\.length === 0\}/);
  }
  assert.match(confirm, /\[overflow-wrap:anywhere\]/);
  assert.match(registration, /<Card/);
  assert.match(registration, /<Badge/);
  assert.match(form, /\[overflow-wrap:anywhere\]/);
  assert.match(form, /whitespace-normal/);
});

test("assisted capture keeps header actions, shared cards, wrapping, and read recovery in the workspace canvas", () => {
  const page = read("../../src/features/assisted-capture/capture-page.tsx");
  const panel = read("../../src/features/assisted-capture/capture-panel.tsx");
  const brandScope = read("../../src/features/team-access/brand-scope.ts");
  assert.doesNotMatch(page, /<main\b/);
  assert.doesNotMatch(panel, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /reload/);
  assert.match(page, /backOverview/);
  assert.match(page, /openBrand/);
  assert.match(page, /brandIdSchema/);
  assert.match(page, /notFound\(\)/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(brandScope, /"\/dashboard\/monitoring\/capture"/);
  assert.match(panel, /capture-frozen-prompt-sets/);
  assert.match(panel, /<Card/);
  assert.match(panel, /<CardContent/);
  assert.match(panel, /<Badge/);
  assert.match(panel, /<Input/);
  assert.match(panel, /<Label/);
  assert.match(panel, /aria-disabled=\{pending\}/);
  assert.match(panel, /\[overflow-wrap:anywhere\]/);
  assert.match(panel, /whitespace-normal/);
});

test("brand facts workspace keeps header actions, shared cards, wrapping, and read recovery in the workspace canvas", () => {
  const page = read("../../src/features/brand-facts/page.tsx");
  const workspace = read("../../src/features/brand-facts/workspace.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.doesNotMatch(workspace, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /messages\.unavailable/);
  assert.match(page, /messages\.reload/);
  assert.match(page, /messages\.back/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(workspace, /<Card/);
  assert.match(workspace, /<CardContent/);
  assert.match(workspace, /<Badge/);
  assert.match(workspace, /<Input/);
  assert.match(workspace, /<Label/);
  assert.match(workspace, /aria-disabled=\{pending\}/);
  assert.match(workspace, /\[overflow-wrap:anywhere\]/);
  assert.match(workspace, /whitespace-normal/);
});

test("entity accuracy workspaces keep header actions, shared cards, wrapping, and read recovery in the workspace canvas", () => {
  const reviewsPage = read("../../src/features/entity-accuracy/reviews-page.tsx");
  const reviewsWorkspace = read("../../src/features/entity-accuracy/reviews-workspace.tsx");
  assert.doesNotMatch(reviewsPage, /<main\b/);
  assert.doesNotMatch(reviewsWorkspace, /<main\b/);
  assert.match(reviewsPage, /<header\b/);
  assert.match(reviewsPage, /SERVICE_UNAVAILABLE/);
  assert.match(reviewsPage, /messages\.reload/);
  assert.match(reviewsPage, /messages\.back/);
  assert.match(reviewsPage, /relatedEntries/);
  assert.match(reviewsPage, /whitespace-normal/);
  assert.match(reviewsPage, /\[overflow-wrap:anywhere\]/);
  assert.match(reviewsWorkspace, /<Card/);
  assert.match(reviewsWorkspace, /<CardContent/);
  assert.match(reviewsWorkspace, /<Badge/);
  assert.match(reviewsWorkspace, /<Input/);
  assert.match(reviewsWorkspace, /<Label/);
  assert.match(reviewsWorkspace, /aria-disabled=\{pending\}/);
  assert.match(reviewsWorkspace, /\[overflow-wrap:anywhere\]/);
  assert.match(reviewsWorkspace, /whitespace-normal/);

  const correctionsPage = read("../../src/features/entity-accuracy/corrections-page.tsx");
  const correctionsWorkspace = read("../../src/features/entity-accuracy/corrections-workspace.tsx");
  assert.doesNotMatch(correctionsPage, /<main\b/);
  assert.doesNotMatch(correctionsWorkspace, /<main\b/);
  assert.match(correctionsPage, /<header\b/);
  assert.match(correctionsPage, /SERVICE_UNAVAILABLE/);
  assert.match(correctionsPage, /messages\.reload/);
  assert.match(correctionsPage, /messages\.back/);
  assert.match(correctionsPage, /relatedEntries/);
  assert.match(correctionsPage, /whitespace-normal/);
  assert.match(correctionsPage, /\[overflow-wrap:anywhere\]/);
  assert.match(correctionsWorkspace, /<Card/);
  assert.match(correctionsWorkspace, /<CardContent/);
  assert.match(correctionsWorkspace, /<Badge/);
  assert.match(correctionsWorkspace, /<Input/);
  assert.match(correctionsWorkspace, /<Label/);
  assert.match(correctionsWorkspace, /aria-disabled=\{pendingDisambiguation\}/);
  assert.match(correctionsWorkspace, /aria-disabled=\{pendingCorrection\}/);
  assert.match(correctionsWorkspace, /\[overflow-wrap:anywhere\]/);
  assert.match(correctionsWorkspace, /whitespace-normal/);
});

test("prompt sets workspace keeps header actions, shared cards, wrapping, and read recovery in the workspace canvas", () => {
  const page = read("../../src/features/prompts/page.tsx");
  const workspace = read("../../src/features/prompts/workspace.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.doesNotMatch(workspace, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /messages\.unavailable/);
  assert.match(page, /messages\.reload/);
  assert.match(page, /messages\.back/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(workspace, /<Card/);
  assert.match(workspace, /<CardContent/);
  assert.match(workspace, /<Badge/);
  assert.match(workspace, /<Input/);
  assert.match(workspace, /<Label/);
  assert.match(workspace, /aria-disabled=\{pending\}/);
  assert.match(workspace, /\[overflow-wrap:anywhere\]/);
  assert.match(workspace, /whitespace-normal/);
});

test("entity accuracy workspaces keep header actions, shared cards, wrapping, and read recovery in the workspace canvas", () => {
  const reviewsPage = read("../../src/features/entity-accuracy/reviews-page.tsx");
  const reviewsWorkspace = read("../../src/features/entity-accuracy/reviews-workspace.tsx");
  assert.doesNotMatch(reviewsPage, /<main\b/);
  assert.doesNotMatch(reviewsWorkspace, /<main\b/);
  assert.match(reviewsPage, /<header\b/);
  assert.match(reviewsPage, /SERVICE_UNAVAILABLE/);
  assert.match(reviewsPage, /messages\.reload/);
  assert.match(reviewsPage, /messages\.back/);
  assert.match(reviewsPage, /relatedEntries/);
  assert.match(reviewsPage, /whitespace-normal/);
  assert.match(reviewsPage, /\[overflow-wrap:anywhere\]/);
  assert.match(reviewsWorkspace, /<Card/);
  assert.match(reviewsWorkspace, /<CardContent/);
  assert.match(reviewsWorkspace, /<Badge/);
  assert.match(reviewsWorkspace, /<Input/);
  assert.match(reviewsWorkspace, /<Label/);
  assert.match(reviewsWorkspace, /aria-disabled=\{pending\}/);
  assert.match(reviewsWorkspace, /\[overflow-wrap:anywhere\]/);
  assert.match(reviewsWorkspace, /whitespace-normal/);

  const correctionsPage = read("../../src/features/entity-accuracy/corrections-page.tsx");
  const correctionsWorkspace = read("../../src/features/entity-accuracy/corrections-workspace.tsx");
  assert.doesNotMatch(correctionsPage, /<main\b/);
  assert.doesNotMatch(correctionsWorkspace, /<main\b/);
  assert.match(correctionsPage, /<header\b/);
  assert.match(correctionsPage, /SERVICE_UNAVAILABLE/);
  assert.match(correctionsPage, /messages\.reload/);
  assert.match(correctionsPage, /messages\.back/);
  assert.match(correctionsPage, /relatedEntries/);
  assert.match(correctionsPage, /whitespace-normal/);
  assert.match(correctionsPage, /\[overflow-wrap:anywhere\]/);
  assert.match(correctionsWorkspace, /<Card/);
  assert.match(correctionsWorkspace, /<CardContent/);
  assert.match(correctionsWorkspace, /<Badge/);
  assert.match(correctionsWorkspace, /<Input/);
  assert.match(correctionsWorkspace, /<Label/);
  assert.match(correctionsWorkspace, /aria-disabled=\{pendingDisambiguation\}/);
  assert.match(correctionsWorkspace, /aria-disabled=\{pendingCorrection\}/);
  assert.match(correctionsWorkspace, /\[overflow-wrap:anywhere\]/);
  assert.match(correctionsWorkspace, /whitespace-normal/);
});

test("brand intake keeps the next action, draft name, and read recovery", () => {
  const brands = read("../../src/features/brands/pages.tsx");
  const form = read("../../src/features/brands/brand-form.tsx");
  const service = read("../../src/features/brands/service.ts");
  const loading = read("../../src/app/(dashboard)/dashboard/brands/new/loading.tsx");
  const intake = brands.slice(brands.indexOf("export async function NewBrandPage"), brands.indexOf("export async function BrandDetailsPage"));
  assert.doesNotMatch(intake, /<main\b/);
  assert.match(intake, /<BrandCanvas/);
  assert.match(brands.slice(brands.indexOf("function BrandCanvas"), brands.indexOf("function ClosedBrandIntake")), /<header\b/);
  assert.match(intake, /createTask/);
  assert.match(intake, /createTaskDraft/);
  assert.match(intake, /createTaskActive/);
  assert.match(intake, /startIntake/);
  assert.match(intake, /resumeDraft/);
  assert.match(intake, /viewBrand/);
  assert.match(intake, /relatedEntries/);
  assert.match(intake, /#brand-name/);
  assert.match(intake, /BrandIntakeJump/);
  assert.match(intake, /\[overflow-wrap:anywhere\]/);
  assert.match(intake, /BrandScopeFailure/);
  assert.match(intake, /t\("unavailable"\)/);
  assert.match(intake, /t\("reload"\)/);
  assert.match(intake, /t\("trace"/);
  assert.match(intake, /readNewBrandWorkspace/);
  assert.match(service, /export async function readNewBrandWorkspace/);
  assert.match(form, /id="brand-intake"/);
  assert.match(form, /aria-disabled=\{pending\}/);
  assert.match(form, /whitespace-normal/);
  assert.match(form, /\[overflow-wrap:anywhere\]/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /t\("loading"\)/);
});

test("brand deletion and recovery keep header actions, opaque recovery, and read recovery", () => {
  const brands = read("../../src/features/brands/pages.tsx");
  const buttons = read("../../src/features/brands/deletion-buttons.tsx");
  const deletionLoading = read("../../src/app/(dashboard)/dashboard/brands/[id]/delete/loading.tsx");
  const recoveryLoading = read("../../src/app/(dashboard)/dashboard/brands/[id]/recovery/loading.tsx");
  const deletion = brands.slice(brands.indexOf("export async function BrandDeletionPage"), brands.indexOf("export async function BrandRecoveryPage"));
  const recovery = brands.slice(brands.indexOf("export async function BrandRecoveryPage"), brands.indexOf("export async function brandMetadata"));
  assert.doesNotMatch(deletion, /<main\b/);
  assert.doesNotMatch(recovery, /<main\b/);
  assert.match(deletion, /<header\b/);
  assert.match(recovery, /<header\b/);
  assert.match(deletion, /deletionTask/);
  assert.match(deletion, /relatedEntries/);
  assert.match(deletion, /<Card/);
  assert.match(deletion, /\[overflow-wrap:anywhere\]/);
  assert.match(deletion, /BrandScopeFailure/);
  assert.match(deletion, /t\("unavailable"\)/);
  assert.match(deletion, /t\("reload"\)/);
  assert.match(deletion, /t\("trace"/);
  assert.doesNotMatch(recovery, /fieldName/);
  assert.doesNotMatch(recovery, /impact\.name/);
  assert.match(recovery, /brandReference/);
  assert.match(recovery, /recoveryDeadline/);
  assert.match(recovery, /relatedEntries/);
  assert.match(recovery, /<Card/);
  assert.match(recovery, /\[overflow-wrap:anywhere\]/);
  assert.match(recovery, /BrandScopeFailure/);
  assert.match(recovery, /t\("unavailable"\)/);
  assert.match(recovery, /t\("reload"\)/);
  assert.match(recovery, /brandActionClass/);
  assert.match(buttons, /aria-disabled=\{pending\}/);
  assert.match(buttons, /whitespace-normal/);
  assert.match(deletionLoading, /role="status"/);
  assert.match(deletionLoading, /deletionLoading/);
  assert.match(recoveryLoading, /role="status"/);
  assert.match(recoveryLoading, /recoveryLoading/);
  assert.match(brands, /function BrandScopeFailure/);
  assert.match(brands.slice(brands.indexOf("function BrandScopeFailure"), brands.indexOf("export async function BrandDeletionPage")), /brandActionClass/);
});

test("weekly action drafts keep the next action, plan text, and read recovery", () => {
  const page = read("../../src/features/assistant/plans-page.tsx");
  const workspace = read("../../src/features/assistant/plans-workspace.tsx");
  const commands = read("../../src/features/assistant/commands.ts");
  const loading = read("../../src/app/(dashboard)/dashboard/assistant/loading.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.doesNotMatch(workspace, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /createTask/);
  assert.match(page, /plansTask/);
  assert.match(page, /fillDraft/);
  assert.match(page, /viewPlans/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /messages\.reload/);
  assert.match(page, /t\("trace"/);
  assert.match(page, /readAssistantWorkspace/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(commands, /export async function readAssistantWorkspace/);
  assert.match(workspace, /<Card/);
  assert.match(workspace, /<CardContent/);
  assert.match(workspace, /<Badge/);
  assert.match(workspace, /<Input/);
  assert.match(workspace, /<Label/);
  assert.match(workspace, /aria-disabled=\{pending === "create"\}/);
  assert.match(workspace, /aria-disabled=\{confirming\}/);
  assert.match(workspace, /aria-disabled=\{executing\}/);
  assert.match(workspace, /whitespace-normal/);
  assert.match(workspace, /\[overflow-wrap:anywhere\]/);
  assert.match(workspace, /id="assistant-material"/);
  assert.match(workspace, /id="assistant-plans"/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /t\("loading"\)/);
});

test("strategy templates keep the next action, observation text, and read recovery", () => {
  const page = read("../../src/features/assistant/strategies-page.tsx");
  const workspace = read("../../src/features/assistant/strategies-workspace.tsx");
  const commands = read("../../src/features/assistant/strategy-commands.ts");
  const loading = read("../../src/app/(dashboard)/dashboard/assistant/strategies/loading.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.doesNotMatch(workspace, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /emptyTask/);
  assert.match(page, /savedTask/);
  assert.match(page, /fillTemplate/);
  assert.match(page, /viewTemplates/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /messages\.reload/);
  assert.match(page, /t\("trace"/);
  assert.match(page, /readStrategyWorkspace/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(commands, /export async function readStrategyWorkspace/);
  assert.match(workspace, /<Card/);
  assert.match(workspace, /<CardContent/);
  assert.match(workspace, /<Badge/);
  assert.match(workspace, /<Input/);
  assert.match(workspace, /<Label/);
  assert.match(workspace, /aria-disabled=\{pending === "save"\}/);
  assert.match(workspace, /aria-disabled=\{pending === "draft"\}/);
  assert.match(workspace, /whitespace-normal/);
  assert.match(workspace, /\[overflow-wrap:anywhere\]/);
  assert.match(workspace, /id="strategy-list"/);
  assert.match(workspace, /idPrefix="strategy"/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /t\("loading"\)/);
});

test("question entry keeps the next action and read recovery before opening a brand", () => {
  const page = read("../../src/features/prompts/entry-page.tsx");
  const service = read("../../src/features/prompts/service.ts");
  const loading = read("../../src/app/(dashboard)/dashboard/brands/questions/loading.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /entryNoBrand/);
  assert.match(page, /entryOpenBrand/);
  assert.match(page, /allBrands/);
  assert.match(page, /const material = brandMaterialAccess\(requestHeaders\)/);
  assert.match(page, /if \(!material\.ok\) \{[\s\S]*?messages\.closed[\s\S]*?const result = await readQuestionEntry/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /messages\.unavailable/);
  assert.match(page, /messages\.reload/);
  assert.match(page, /const entryPath = "\/dashboard\/brands\/questions"/);
  assert.match(page, /const retryHref = requestedBrandId \? `\$\{entryPath\}\?brandId=\$\{encodeURIComponent\(requestedBrandId\)\}` : entryPath/);
  assert.match(page, /<a href=\{retryHref\}>/);
  assert.match(page, /t\("trace"/);
  assert.match(page, /readQuestionEntry/);
  assert.match(page, /brandIdSchema/);
  assert.match(page, /notFound\(\)/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /border-dashed/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(page, /redirect\(`\/dashboard\/brands\/\$\{result\.brandId\}\/questions`\)/);
  assert.match(service, /export async function readQuestionEntry/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /t\("loading"\)/);
});

test("local observations keep the next action, unknown place, and read recovery", () => {
  const page = read("../../src/features/local-presence/page.tsx");
  const panel = read("../../src/features/local-presence/panel.tsx");
  const commands = read("../../src/features/local-presence/commands.ts");
  const loading = read("../../src/app/(dashboard)/dashboard/brands/local-observations/loading.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /noBrandTask/);
  assert.match(page, /openBrand/);
  assert.match(page, /emptyTask/);
  assert.match(page, /savedTask/);
  assert.match(page, /fillObservation/);
  assert.match(page, /viewObservations/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /messages\.reload/);
  assert.match(page, /const retryHref = `\/dashboard\/brands\/local-observations\$\{brandQuery\}`/);
  assert.match(page, /<a href=\{retryHref\}>/);
  assert.match(page, /t\("trace"/);
  assert.match(page, /listLocalObservations/);
  assert.match(page, /localObservationsUnavailable/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /border-dashed/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(commands, /export function localObservationsUnavailable/);
  assert.match(commands, /export async function listLocalObservations/);
  assert.match(panel, /<Card/);
  assert.match(panel, /<CardContent/);
  assert.match(panel, /<Badge/);
  assert.match(panel, /<Input/);
  assert.match(panel, /<Label/);
  assert.match(panel, /aria-disabled=\{pending\}/);
  assert.match(panel, /inFlightRef/);
  assert.match(panel, /whitespace-normal/);
  assert.match(panel, /\[overflow-wrap:anywhere\]/);
  assert.match(panel, /id="local-observation-target"/);
  assert.match(panel, /id="local-observation-list"/);
  assert.match(panel, /unknownSampledPlace/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /aria-label=\{t\("loading"\)\}/);
  assert.match(loading, /t\("loading"\)/);
});

test("brand stores keep the next action, separate areas, and read recovery", () => {
  const page = read("../../src/features/local-presence/stores-page.tsx");
  const panel = read("../../src/features/local-presence/stores-panel.tsx");
  const commands = read("../../src/features/local-presence/store-commands.ts");
  const loading = read("../../src/app/(dashboard)/dashboard/brands/stores/loading.tsx");
  assert.doesNotMatch(page, /<main\b/);
  assert.match(page, /<header\b/);
  assert.match(page, /noBrandTask/);
  assert.match(page, /openBrand/);
  assert.match(page, /emptyTask/);
  assert.match(page, /savedTask/);
  assert.match(page, /fillStore/);
  assert.match(page, /viewStores/);
  assert.match(page, /relatedEntries/);
  assert.match(page, /SERVICE_UNAVAILABLE/);
  assert.match(page, /messages\.reload/);
  assert.match(page, /const retryHref = `\/dashboard\/brands\/stores\$\{brandQuery\}`/);
  assert.match(page, /<a href=\{retryHref\}>/);
  assert.match(page, /t\("trace"/);
  assert.match(page, /listBrandStores/);
  assert.match(page, /brandStoresUnavailable/);
  assert.match(page, /whitespace-normal/);
  assert.match(page, /border-dashed/);
  assert.match(page, /\[overflow-wrap:anywhere\]/);
  assert.match(commands, /export function brandStoresUnavailable/);
  assert.match(commands, /export async function listBrandStores/);
  assert.match(panel, /<Card/);
  assert.match(panel, /<CardContent/);
  assert.match(panel, /<Badge/);
  assert.match(panel, /<Input/);
  assert.match(panel, /<Label/);
  assert.match(panel, /aria-disabled=\{pending\}/);
  assert.match(panel, /inFlightRef/);
  assert.match(panel, /whitespace-normal/);
  assert.match(panel, /\[overflow-wrap:anywhere\]/);
  assert.match(panel, /id="brand-store-name"/);
  assert.match(panel, /id="brand-store-list"/);
  assert.match(panel, /store\.serviceArea/);
  assert.match(panel, /ownStoreOnly/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /aria-label=\{t\("loading"\)\}/);
  assert.match(loading, /t\("loading"\)/);
});

test("monitoring/new, connector-events, crawler-visits and share preview preserve brandId on adjacent return links", () => {
  const runPage = read("../../src/features/capabilities/run-page.tsx");
  const eventPage = read("../../src/features/data-connections/event-page.tsx");
  const crawlerPage = read("../../src/features/data-connections/crawler-page.tsx");
  const sharePreviewPage = read("../../src/features/commercial/share-preview-page.tsx");

  assert.match(runPage, /const overviewHref = `\$\{overviewPath\}\$\{brandQuery\}`/);
  assert.match(runPage, /const protocolsHref = `\/dashboard\/monitoring\/protocols\$\{brandQuery\}`/);
  assert.match(runPage, /href=\{unavailableOverviewHref\}/);
  assert.match(runPage, /href=\{overviewHref\}/);
  assert.match(runPage, /href=\{protocolsHref\}/);

  assert.match(eventPage, /href=\{`\/dashboard\/reports\$\{brandQuery\}`\}/);

  assert.match(crawlerPage, /const brandQuery = requestedBrandId \? `\?brandId=\$\{encodeURIComponent\(requestedBrandId\)\}` : ""/);
  assert.match(crawlerPage, /href=\{`\/dashboard\/reports\$\{brandQuery\}`\}/);

  assert.match(sharePreviewPage, /const brandQuery = share \? `\?brandId=\$\{encodeURIComponent\(share\.brandId\)\}` : ""/);
  assert.match(sharePreviewPage, /href=\{`\/dashboard\/reports\/shares\$\{brandQuery\}`\}/);
  assert.match(sharePreviewPage, /href=\{`\/dashboard\/reports\$\{brandQuery\}`\}/);
});

test("brand readiness, settings, commercial, approval policy, data connections, notifications, and shares preserve authorized brandId round-trips", () => {
  const readiness = read("../../src/features/monitoring/brand-readiness.tsx");
  const settings = read("../../src/features/account/settings-page.tsx");
  const capabilitiesPanel = read("../../src/features/capabilities/settings-panel.tsx");
  const deliveries = read("../../src/features/commercial/deliveries-page.tsx");
  const orders = read("../../src/features/commercial/orders-page.tsx");
  const entitlements = read("../../src/features/commercial/entitlements-page.tsx");
  const approvalPolicy = read("../../src/features/approval-policy/approval-policy-page.tsx");
  const dataConnections = read("../../src/features/data-connections/preview-page.tsx");
  const syncAuthorizations = read("../../src/features/data-connections/revocation-page.tsx");
  const externalConnections = read("../../src/features/external-connections/connections-page.tsx");
  const externalActionPreview = read("../../src/features/content/external-action-preview.tsx");
  const brandScope = read("../../src/features/team-access/brand-scope.ts");
  const shares = read("../../src/features/commercial/shares-page.tsx");
  const delegations = read("../../src/features/commercial/delegations-page.tsx");

  assert.match(readiness, /\/dashboard\/settings\$\{brandQuery\}#pilot-quotas/);
  assert.match(readiness, /\/dashboard\/settings\$\{brandQuery\}#monitoring-capabilities/);
  assert.match(readiness, /\/dashboard\/settings\?brandId=\$\{encodeURIComponent\(brand\.id\)\}#monitoring-capabilities/);
  assert.match(readiness, /\/dashboard\/settings\?brandId=\$\{encodeURIComponent\(brand\.id\)\}#pilot-quotas/);

  assert.match(settings, /authorizeBrandViewer\(getConnection\(\), user\.id, parsedBrandId\.data\)/);
  assert.match(settings, /if \(scope && !scope\.isPlatformAdmin\) scopedBrandId = scope\.brandId/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/settings\/approval-policy", viewerBrandId\)/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/settings\/connections", viewerBrandId\)/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/settings\/data-connections", viewerBrandId\)/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/settings\/sync-authorizations", viewerBrandId\)/);
  assert.match(settings, /notificationSettingsHref\(viewerBrandId\)/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/commercial\/orders", viewerBrandId\)/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/commercial\/deliveries", viewerBrandId\)/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/commercial\/entitlements", viewerBrandId\)/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/reports\/shares", viewerBrandId\)/);
  assert.match(settings, /withBrandQuery\("\/dashboard\/settings\/delegations", viewerBrandId\)/);
  assert.match(externalActionPreview, /brandId=\$\{encodeURIComponent\(version\.brandId\)\}/);
  assert.match(brandScope, /"\/dashboard\/settings\/connections"/);
  assert.match(capabilitiesPanel, /brandId \? `\/dashboard\/monitoring\/new\?brandId=\$\{encodeURIComponent\(brandId\)\}` : "\/dashboard\/monitoring\/new"/);

  for (const page of [deliveries, orders, entitlements, externalConnections, dataConnections, syncAuthorizations, shares, delegations]) {
    assert.match(page, /const settingsHref = `\/dashboard\/settings\$\{brandQuery\}`/);
    assert.match(page, /href=\{settingsHref\}/);
  }
  assert.doesNotMatch(shares, /!workspace\?\.historyOnly[\s\S]*backSettings/);
  assert.match(approvalPolicy, /const backSettingsHref = `\$\{settingsHref\}\$\{brandQuery\}`/);
  assert.match(approvalPolicy, /href=\{backSettingsHref\}/);
});

test("assisted capture panel preserves brandId when linking to monitoring questions without frozen prompt sets", () => {
  const panel = read("../../src/features/assisted-capture/capture-panel.tsx");
  assert.match(panel, /href=\{`\/dashboard\/brands\/questions\?brandId=\$\{encodeURIComponent\(brandId\)\}`\}/);
  assert.doesNotMatch(panel, /href="\/dashboard\/brands\/questions"/);
});

test("brand details and evidence overview preserve brandId across assistant and main-chain related entries", () => {
  const brands = read("../../src/features/brands/pages.tsx");
  const detail = brands.slice(brands.indexOf("export async function BrandDetailsPage"), brands.indexOf("export async function BrandDeletionPage"));
  assert.match(detail, /\/dashboard\/monitoring\/overview\?\$\{brandQuery\}/);
  assert.match(detail, /\/dashboard\/content\?\$\{brandQuery\}/);
  assert.match(detail, /\/dashboard\/reports\?\$\{brandQuery\}/);
  assert.match(detail, /\/dashboard\/assistant\?\$\{brandQuery\}/);

  const overview = read("../../src/features/evidence/overview-page.tsx");
  assert.match(overview, /\/dashboard\/assistant\$\{brandQuery\}/);
});

test("empty overview start_monitoring action and run-page settings link propagate brandId", () => {
  const overviewCommands = read("../../src/features/evidence/overview-commands.ts");
  assert.match(
    overviewCommands,
    /href: `\/dashboard\/monitoring\/new\?brandId=\$\{encodeURIComponent\(scope\.brandId\)\}`/,
  );

  const runPage = read("../../src/features/capabilities/run-page.tsx");
  assert.match(runPage, /href=\{`\/dashboard\/settings\$\{brandQuery\}#monitoring-capabilities`\}/);
  assert.doesNotMatch(runPage, /href="\/dashboard\/settings#monitoring-capabilities"/);
});

test("prompt workspace run confirmation preserves selected frozen promptSetId and run registration guards mismatch", () => {
  const promptPage = read("../../src/features/prompts/page.tsx");
  const runPage = read("../../src/features/capabilities/run-page.tsx");
  const registration = read("../../src/features/monitoring/registration.tsx");
  const form = read("../../src/features/monitoring/registration-form.tsx");

  assert.match(promptPage, /runConfirmParams\.set\("promptSetId", result\.selected\.id\)/);
  assert.match(runPage, /readRegistration\(session\.user\.id, requested, retest\?\.preset\?\.promptSetId \?\? requestedPromptSet, requestedPlanId, windowId\)/);
  assert.match(registration, /initialPromptSetId=\{result\.selectedPromptSetId\}/);
  assert.match(registration, /promptSetMismatch=\{result\.promptSetMismatch\}/);
  assert.match(form, /promptSetMismatch/);
});
