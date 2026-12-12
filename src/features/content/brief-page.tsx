import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatNumber, statisticsTimeZone } from "@/lib/i18n/format";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { optimizationDetailHref, safeOptimizationReturnTo } from "../optimization/filters";
import { safeContentReturnTo } from "./filters";
import { confirmBriefAction, saveBriefAction } from "./actions";
import { BriefPrimaryPageFocus } from "./brief-primary-page-focus";
import { BriefStoreFields } from "./brief-store-fields";
import { listApprovedBriefFacts, listBriefContentVersions, listBriefStores, readBriefDetail } from "./commands";
import { briefStoreErrorSchema, type ContentGapCode } from "./contracts";
import { FactDraftButton } from "./fact-draft-button";

const actionClass = "h-auto max-w-full whitespace-normal";
const relatedClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 break-words outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const fieldClass = "h-10 w-full min-w-0 max-w-full rounded-md border bg-background px-3 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const areaClass = "w-full min-w-0 max-w-full rounded-md border bg-background px-3 py-2 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const versionsPageSchema = z.string().regex(/^[1-9]\d{0,8}$/).transform(Number).catch(1);

type Translate = Awaited<ReturnType<typeof getTranslator<"content">>>;

const gapFields = {
  audienceMissing: { text: "gapAudienceMissing", action: "gapActionAudience", field: "brief-audience" },
  targetGapMissing: { text: "gapTargetGapMissing", action: "gapActionTargetGap", field: "brief-target-gap" },
  boundaryMissing: { text: "gapBoundaryMissing", action: "gapActionBoundary", field: "brief-boundary" },
  sourceMissing: { text: "gapSourceMissing", action: "gapActionFacts", field: "brief-facts" },
  primaryPageMissing: { text: "gapPrimaryPageMissing", action: "gapActionPrimaryPage", field: "brief-primary-page" },
  conversionActionMissing: { text: "gapConversionMissing", action: "gapActionConversion", field: "brief-conversion" },
  templateMissing: { text: "gapTemplateMissing", action: "gapActionTemplate", field: "brief-template" },
  titlesMissing: { text: "gapTitlesMissing", action: "gapActionTitles", field: "brief-titles" },
  factsMissing: { text: "gapFactsMissing", action: "gapActionFacts", field: "brief-facts" },
  competitorSourceMissing: { text: "gapCompetitorMissing", action: "gapActionCompetitor", field: "brief-competitor" },
} as const satisfies Record<ContentGapCode, { text: Parameters<Translate>[0]; action: Parameters<Translate>[0]; field: string }>;

export async function generateMetadata() {
  const t = await getTranslator("content");
  return { title: t("briefDetail"), robots: { index: false, follow: false } };
}

function BriefCanvas({
  title,
  summary,
  primary,
  relatedLabel,
  related,
  children,
}: {
  title: string;
  summary?: ReactNode;
  primary?: ReactNode;
  relatedLabel: string;
  related: ReadonlyArray<{ href: string; label: string }>;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-8">
      <header className="min-w-0 space-y-3">
        <h1 className="break-words text-2xl font-semibold tracking-tight">{title}</h1>
        {summary}
        {primary}
        <nav aria-label={relatedLabel} className="flex min-w-0 flex-wrap gap-2">
          {related.map((item) => (
            <Link key={item.href} href={item.href} prefetch={false} className={relatedClass}>
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      {children}
    </div>
  );
}

export default async function ContentBriefPage({
  params,
  searchParams,
}: {
  params: Promise<{ briefId: string }>;
  searchParams: Promise<{ fromVersion?: string | string[]; draftsPage?: string | string[]; returnTo?: string | string[]; storeError?: string | string[] }>;
}) {
  const session = await requireSession();
  const { briefId } = await params;
  const { fromVersion, draftsPage, returnTo, storeError: rawStoreError } = await searchParams;
  const rawReturnTo = Array.isArray(returnTo) ? returnTo[0] : returnTo;
  const optimizationReturnTo = safeOptimizationReturnTo(rawReturnTo);
  const fallbackContentReturnTo = safeContentReturnTo(rawReturnTo);
  const page = versionsPageSchema.parse(draftsPage);
  const t = await getTranslator("content");
  const locale = await getLocale();
  const href = `/dashboard/content/briefs/${briefId}`;
  const related = [
    { href: fallbackContentReturnTo ?? "/dashboard/content", label: t("backToList") },
  ];
  let detail: Awaited<ReturnType<typeof readBriefDetail>>;
  try {
    detail = await readBriefDetail(getConnection(), session.user.id, briefId, fromVersion);
  } catch {
    console.error("content-brief-read-failed", { briefId });
    detail = { error: "SERVICE_UNAVAILABLE" };
  }
  if ("error" in detail) {
    if (detail.error === "NOT_FOUND") notFound();
    return (
      <BriefCanvas
        title={t("briefDetail")}
        summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{t("briefUnavailable")}</p>}
        primary={(
          <Button asChild className={actionClass}>
            <a href={typeof fromVersion === "string" ? `${href}?fromVersion=${encodeURIComponent(fromVersion)}` : href}>{t("reload")}</a>
          </Button>
        )}
        relatedLabel={t("relatedEntries")}
        related={related}
      />
    );
  }

  const { brief, version, gaps, fields, readOnly, readOnlyReason, sourceTask } = detail;
  const canEdit = !readOnly;
  const db = getConnection();
  const store = version?.store;
  const storeError = briefStoreErrorSchema.safeParse(rawStoreError).data;
  const [approvedFacts, savedDrafts, stores] = await Promise.all([
    listApprovedBriefFacts(db, session.user.id, brief.brandId),
    detail.fromVersion ? undefined : listBriefContentVersions(db, brief, page).catch(() => {
      console.error("content-brief-drafts-read-failed", { briefId: brief.id });
      return null;
    }),
    canEdit ? listBriefStores(db, session.user.id, brief.brandId, store?.id) : Promise.resolve([]),
  ]);
  const draftsPageHref = (target: number) => (
    `${href}?brandId=${encodeURIComponent(brief.brandId)}&draftsPage=${target}#linked-versions`
  );
  const draftDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "medium", timeZone: statisticsTimeZone,
  });
  const approvedFactsById = new Map(approvedFacts.map((fact) => [fact.id, fact]));
  const otherFactIds = fields?.factVersionIds.filter((id) => !approvedFactsById.has(id)) ?? [];
  const heading = fields?.titleCandidates.find((item) => item.trim()) || t("briefDetail");
  const task = readOnlyReason === "grant"
    ? t("versionReadOnlyGrant")
    : readOnlyReason === "archived"
      ? t("readOnly")
      : gaps.length > 0
        ? t("briefTaskGaps")
        : brief.status === "confirmed"
          ? t("briefTaskConfirmed")
          : t("briefTaskReady");
  const primaryPageMissing = gaps.some((gap) => gap.code === "primaryPageMissing");
  const nextGapCode = primaryPageMissing ? "primaryPageMissing" : gaps[0]?.code;
  const nextGap = nextGapCode ? gapFields[nextGapCode] : null;
  const backHref = safeContentReturnTo(rawReturnTo, brief.brandId)
    ?? `/dashboard/content?brandId=${encodeURIComponent(brief.brandId)}`;
  const optHref = optimizationReturnTo ?? (brief.optimizationTaskId ? `/dashboard/optimization?brandId=${encodeURIComponent(brief.brandId)}` : null);
  const links = [
    ...(sourceTask ? [{ href: optimizationDetailHref(sourceTask.id), label: t("sourceTask", { title: sourceTask.title }) }] : []),
    ...(detail.fromVersion ? [
      { href: `/dashboard/content/versions/${detail.fromVersion}`, label: t("backToVersion") },
      { href, label: t("latestBrief") },
    ] : []),
    { href: backHref, label: t("backToList") },
    ...(optHref ? [{ href: optHref, label: t("backToOptimizationList") }] : []),
    { href: `/dashboard/brands/${brief.brandId}/facts`, label: t("brandFactsLink") },
    { href: `/dashboard/content/sources?brandId=${encodeURIComponent(brief.brandId)}`, label: t("sourcesLink") },
  ];
  const boundFacts = (fields?.factVersionIds ?? []).map((id) => {
    const fact = approvedFactsById.get(id);
    return fact ? `${fact.title} — ${fact.claim}` : id;
  });

  return (
    <BriefCanvas
      title={heading}
      summary={(
        <div className="max-w-2xl space-y-3">
          <p role={readOnly ? "status" : undefined} className="break-words text-sm leading-7 text-muted-foreground">
            {detail.fromVersion && version ? t("pinnedBrief", { revision: formatNumber(locale, version.revision) }) : task}
          </p>
          {store ? (
            <p className="text-sm [overflow-wrap:anywhere]">{t("briefSavedStore", { name: store.name, area: store.serviceArea })}</p>
          ) : null}
          {!detail.fromVersion && <Badge variant="secondary">{brief.status}</Badge>}
        </div>
      )}
      primary={!canEdit ? null : nextGap ? (
        <Button asChild className={actionClass}>
          <a href={`#${nextGap.field}`}>{t(nextGap.action)}</a>
        </Button>
      ) : brief.status !== "confirmed" ? (
        <form action={confirmBriefAction}>
          <input type="hidden" name="brandId" value={brief.brandId} />
          <input type="hidden" name="briefId" value={brief.id} />
          <Button type="submit" className={actionClass}>{t("confirmBrief")}</Button>
        </form>
      ) : (
        <FactDraftButton
          brandId={brief.brandId}
          briefId={brief.id}
          label={t("generateFactDraft")}
          pendingLabel={t("generatingFactDraft")}
          readyLabel={t("factDraftReady")}
          openLabel={t("openVersion")}
          fallbackError={t("AI_FAILED")}
        />
      )}
      relatedLabel={t("relatedEntries")}
      related={links}
    >
      {gaps.length > 0 ? (
        <section className="min-w-0 rounded-2xl border border-dashed bg-card px-4 py-4 text-sm">
          <p className="font-medium">{t("gapsTitle")}</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 break-words text-muted-foreground">
            {gaps.map((gap) => (
              <li key={gap.code} id={gap.code === "primaryPageMissing" ? "brief-primary-page-gap" : undefined}>
                {t(gapFields[gap.code].text)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {savedDrafts !== undefined && (
        <section id="linked-versions" aria-labelledby="linked-versions-title" className="min-w-0 scroll-mt-24 space-y-3 rounded-2xl border bg-card p-5">
          <h2 id="linked-versions-title" className="text-lg font-semibold">{t("linkedVersions")}</h2>
          {!savedDrafts ? (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-muted-foreground">{t("linkedVersionsUnavailable")}</p>
              <Button asChild variant="outline" className={actionClass}>
                <a href={draftsPageHref(page)}>{t("reload")}</a>
              </Button>
            </div>
          ) : (
            <>
              {savedDrafts.versions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("linkedVersionsEmpty")}</p>
              ) : (
                <ul className="space-y-2">
                  {savedDrafts.versions.map((draft) => (
                    <li key={draft.id} className="min-w-0 space-y-1">
                      <Link
                        href={`/dashboard/content/versions/${draft.id}`}
                        prefetch={false}
                        aria-describedby={`draft-origin-${draft.id}`}
                        className={`${relatedClass} [overflow-wrap:anywhere]`}
                      >
                        {draft.title}
                      </Link>
                      <p id={`draft-origin-${draft.id}`} className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
                        <span>
                          {t(draft.briefVersionId === version?.id ? "currentBriefRevision" : "historicalBriefRevision", {
                            revision: formatNumber(locale, draft.briefRevision),
                          })}
                        </span>
                        <time dateTime={draft.createdAt}>
                          {t("draftCreatedAt", { time: draftDate.format(new Date(draft.createdAt)) })}
                        </time>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {page > 1 || savedDrafts.hasNext ? (
                <div className="flex flex-wrap gap-2">
                  {page > 1 ? (
                    <Link href={draftsPageHref(page - 1)} prefetch={false} className={relatedClass}>{t("previousDraftsPage")}</Link>
                  ) : null}
                  {savedDrafts.hasNext ? (
                    <Link href={draftsPageHref(page + 1)} prefetch={false} className={relatedClass}>{t("nextDraftsPage")}</Link>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </section>
      )}

      <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
        <h2 className="text-lg font-semibold">{canEdit ? t("editBrief") : t("briefDetail")}</h2>
        <BriefPrimaryPageFocus />
        {fields?.primaryPage ? (
          <p className="[overflow-wrap:anywhere] text-sm leading-6 text-muted-foreground">{fields.primaryPage}</p>
        ) : null}
        {canEdit ? (
          <form action={saveBriefAction} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <input type="hidden" name="brandId" value={brief.brandId} />
            <input type="hidden" name="briefId" value={brief.id} />
            <label className="block min-w-0 text-sm break-words" htmlFor="brief-audience">
              <span className="mb-1 block text-muted-foreground">{t("audience")}</span>
              <input id="brief-audience" name="audience" defaultValue={fields?.audience ?? ""} className={`${fieldClass} scroll-mt-28`} />
            </label>
            <label className="block min-w-0 text-sm break-words" htmlFor="brief-target-gap">
              <span className="mb-1 block text-muted-foreground">{t("targetGap")}</span>
              <input id="brief-target-gap" name="targetGap" defaultValue={fields?.targetGap ?? ""} className={`${fieldClass} scroll-mt-28`} />
            </label>
            <BriefStoreFields
              key={version?.id}
              stores={stores}
              initialStoreId={store?.id}
              initialBoundary={fields?.applicableBoundary ?? ""}
              fieldClass={fieldClass}
              label={t("briefStoreLabel")}
              noStoreLabel={t("briefNoStore")}
              boundaryLabel={t("boundary")}
              serviceAreaLabel={t("briefStoreServiceArea")}
              mismatchMessage={t("BRIEF_STORE_AREA_MISMATCH")}
              serverError={storeError ? t(storeError) : undefined}
            />
            <label className="block min-w-0 text-sm break-words" htmlFor="brief-primary-page">
              <span className="mb-1 block text-muted-foreground">{t("primaryPage")}</span>
              <input
                id="brief-primary-page"
                name="primaryPage"
                defaultValue={fields?.primaryPage ?? ""}
                aria-invalid={primaryPageMissing || undefined}
                aria-describedby={primaryPageMissing ? "brief-primary-page-gap" : undefined}
                className={`${fieldClass} scroll-mt-28`}
              />
            </label>
            <label className="block min-w-0 text-sm break-words" htmlFor="brief-conversion">
              <span className="mb-1 block text-muted-foreground">{t("conversionAction")}</span>
              <input id="brief-conversion" name="conversionAction" defaultValue={fields?.conversionAction ?? ""} className={`${fieldClass} scroll-mt-28`} />
            </label>
            <label className="block min-w-0 text-sm break-words" htmlFor="brief-template">
              <span className="mb-1 block text-muted-foreground">{t("templateKind")}</span>
              <select id="brief-template" name="templateKind" defaultValue={fields?.templateKind ?? "fact_faq"} className={`${fieldClass} scroll-mt-28`}>
                <option value="fact_faq">fact_faq</option>
                <option value="scenario_solution">scenario_solution</option>
                <option value="verifiable_comparison">verifiable_comparison</option>
              </select>
            </label>
            <label className="block min-w-0 text-sm break-words sm:col-span-2" htmlFor="brief-titles">
              <span className="mb-1 block text-muted-foreground">{t("titles")}</span>
              <textarea
                id="brief-titles"
                name="titleCandidates"
                rows={2}
                defaultValue={(fields?.titleCandidates ?? []).join("\n")}
                className={`${areaClass} scroll-mt-28`}
              />
            </label>
            <fieldset id="brief-facts" className="min-w-0 space-y-2 text-sm scroll-mt-28 sm:col-span-2">
              <legend className="text-muted-foreground">{t("selectApprovedFacts")}</legend>
              {approvedFacts.length === 0 ? (
                <p className="text-muted-foreground">{t("noApprovedFacts")}</p>
              ) : (
                <ul className="space-y-2">
                  {approvedFacts.map((fact) => (
                    <li key={fact.id}>
                      <label className="flex min-w-0 items-start gap-2.5 break-words">
                        <input
                          type="checkbox"
                          name="factVersionId"
                          value={fact.id}
                          defaultChecked={fields?.factVersionIds.includes(fact.id) ?? false}
                          className="mt-1 size-4 shrink-0 accent-primary focus-visible:ring-3 focus-visible:ring-ring/50"
                        />
                        <span className="min-w-0">
                          <span className="font-medium">{fact.title}</span>
                          {" — "}
                          <span className="text-muted-foreground">{fact.claim}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {otherFactIds.length > 0 && <ul className="space-y-2">
                {otherFactIds.map((id, index) => (
                  <li key={id}>
                    <label className="flex min-w-0 items-start gap-2.5 text-muted-foreground">
                      <input type="checkbox" name="factVersionId" value={id} defaultChecked
                        className="mt-1 size-4 shrink-0 accent-primary focus-visible:ring-3 focus-visible:ring-ring/50" />
                      <span>{t("historicalFactBinding", { index: index + 1 })}</span>
                    </label>
                  </li>
                ))}
              </ul>}
            </fieldset>
            <label className="block min-w-0 text-sm break-words sm:col-span-2" htmlFor="brief-competitor">
              <span className="mb-1 block text-muted-foreground">{t("competitorSource")}</span>
              <input id="brief-competitor" name="competitorSource" defaultValue={fields?.competitorSource ?? ""} className={`${fieldClass} scroll-mt-28`} />
            </label>
            <div className="sm:col-span-2">
              <Button type="submit" className={actionClass}>{t("saveBrief")}</Button>
            </div>
          </form>
        ) : (
          <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("audience")}</dt>
              <dd className="mt-1 break-words">{fields?.audience || "—"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("targetGap")}</dt>
              <dd className="mt-1 break-words">{fields?.targetGap || "—"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("boundary")}</dt>
              <dd className="mt-1 break-words">{fields?.applicableBoundary || "—"}</dd>
            </div>
            <div id="brief-primary-page" tabIndex={-1} className="min-w-0 scroll-mt-28">
              <dt className="text-muted-foreground">{t("primaryPage")}</dt>
              <dd className="mt-1 [overflow-wrap:anywhere]">{fields?.primaryPage || "—"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("conversionAction")}</dt>
              <dd className="mt-1 break-words">{fields?.conversionAction || "—"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("templateKind")}</dt>
              <dd className="mt-1 break-words">{fields?.templateKind || "—"}</dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-muted-foreground">{t("titleField")}</dt>
              <dd className="mt-1 break-words">
                {fields?.titleCandidates.length ? fields.titleCandidates.join(" · ") : "—"}
              </dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-muted-foreground">{t("factIds")}</dt>
              <dd className="mt-1 [overflow-wrap:anywhere]">
                {boundFacts.length === 0 ? "—" : (
                  <ul className="list-disc space-y-1 pl-5">
                    {boundFacts.map((fact) => <li key={fact}>{fact}</li>)}
                  </ul>
                )}
              </dd>
            </div>
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-muted-foreground">{t("competitorSource")}</dt>
              <dd className="mt-1 [overflow-wrap:anywhere]">{fields?.competitorSource || "—"}</dd>
            </div>
          </dl>
        )}
        <p className="break-all text-xs leading-5 text-muted-foreground">{brief.id}</p>
        {version ? (
          <p className="text-xs text-muted-foreground">
            rev {version.revision} · {version.templateKind}
          </p>
        ) : null}
      </section>
    </BriefCanvas>
  );
}
