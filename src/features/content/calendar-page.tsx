import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatNumber } from "@/lib/i18n/format";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { WorkspaceJump } from "@/components/layout/workspace-jump";
import { workspaceBrandViewer } from "../team-access/brand-scope";
import { scanExpiredMaintenanceAction, settleMaintenanceAction } from "./actions";
import { CalendarFilterBar } from "./calendar-filter-bar";
import { calendarHref as buildCalendarHref, parseCalendarFilter } from "./calendar-filters";
import type { EffectiveTrackItem, PlannedTrackItem, RetestTrackItem } from "./calendar-timeline";
import { calendarErrorCodes, calendarQuerySchema } from "./contracts";
import { readContentCalendar } from "./maintenance";

export async function generateMetadata() {
  const t = await getTranslator("content");
  return { title: t("calendarTitle"), robots: { index: false, follow: false } };
}

const actionClass = "h-auto max-w-full whitespace-normal";
const relatedClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 break-words whitespace-normal outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const emptyClass = "rounded-xl border border-dashed px-4 py-5 text-sm leading-6 text-muted-foreground";
const trackCardClass = "flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-4";
const itemCardClass = "min-w-0 space-y-2 rounded-xl border bg-background p-3 text-sm";
const itemLinkClass = "inline-flex min-h-9 min-w-0 max-w-full items-center rounded-md border bg-card px-2.5 py-1.5 text-left text-xs font-medium leading-4 whitespace-normal break-words outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type CalendarPageRow = {
  pageId: string;
  pageUrl: string;
  channel: string;
  plannedOn: string | null;
  verifiedOn: string | null;
  status: "planned" | "verified" | "blocked";
  published: boolean;
};

type Translate = Awaited<ReturnType<typeof getTranslator<"content">>>;

function CalendarCanvas({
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
        {related.length > 0 ? (
          <nav aria-label={relatedLabel} className="flex min-w-0 flex-wrap gap-2">
            {related.map((item) => (
              <Link key={item.href} href={item.href} prefetch={false} className={relatedClass}>
                {item.label}
              </Link>
            ))}
          </nav>
        ) : null}
      </header>
      {children}
    </div>
  );
}

function nextMaintenance(pages: CalendarPageRow[]) {
  const planned = pages.find((page) => page.status === "planned");
  if (planned) return { kind: "planned" as const, page: planned };
  const blocked = pages.find((page) => page.status === "blocked");
  if (blocked) return { kind: "blocked" as const, page: blocked };
  if (pages.length > 0) return { kind: "verified" as const, page: null };
  return { kind: "empty" as const, page: null };
}

function plannedKindLabel(t: Translate, item: PlannedTrackItem): string {
  switch (item.kind) {
    case "confirmed_brief":
      return t("calendarKindBrief");
    case "version_in_review":
      return t("calendarKindVersionInReview");
    case "version_approved":
      return t("calendarKindVersionApproved");
    case "publication_pending":
      return t("calendarKindPublicationPending");
    case "maintenance_planned":
      return t("calendarKindMaintenancePlanned");
  }
}

function plannedDateLabel(t: Translate, item: PlannedTrackItem): string {
  if (!item.date) return t("calendarNoPlannedDate");
  switch (item.dateKind) {
    case "planned":
      return t("calendarPlannedDateTag", { date: item.date });
    case "confirmed":
      return t("calendarConfirmedDateTag", { date: item.date });
    case "claimed":
      return t("calendarClaimedDateTag", { date: item.date });
    case "updated":
      return t("calendarUpdatedDateTag", { date: item.date });
  }
}

function plannedLinkLabel(t: Translate, item: PlannedTrackItem): string {
  switch (item.kind) {
    case "confirmed_brief":
      return t("calendarOpenBrief");
    case "version_in_review":
    case "version_approved":
      return t("calendarOpenVersion");
    case "publication_pending":
    case "maintenance_planned":
      return t("calendarOpenPublication");
  }
}

function effectiveKindLabel(t: Translate, item: EffectiveTrackItem): string {
  if (item.kind === "publication_verified") {
    return item.evidenceGrade === "public"
      ? t("calendarKindPublicVerified")
      : t("calendarKindManualVerified");
  }
  if (item.kind === "maintenance_verified") {
    return t("calendarKindMaintenanceVerified");
  }
  if (item.kind === "publication_blocked") {
    if (item.publicationStatus === "access_limited") return t("calendarKindAccessLimited");
    if (item.publicationStatus === "mismatch") return t("calendarKindMismatch");
    return t("calendarKindRemoved");
  }
  if (item.kind === "variant_blocked") {
    return t("calendarKindVariantBlocked");
  }
  return t("calendarKindMaintenanceBlocked");
}

function effectiveLinkLabel(t: Translate, item: EffectiveTrackItem): string {
  if (item.kind === "variant_blocked") return t("calendarOpenVariants");
  return t("calendarOpenPublication");
}

function retestStatusLabel(t: Translate, locale: Awaited<ReturnType<typeof getLocale>>, item: RetestTrackItem): string {
  if (item.filterStatus === "due") return t("calendarRetestDue");
  if (item.filterStatus === "stopped") return t("calendarRetestStopped");
  if (item.filterStatus === "completed") {
    if (item.checkpointMode === "formal") return t("calendarRetestCompletedFormal");
    if (item.checkpointMode === "exploratory") return t("calendarRetestCompletedExploratory");
    return t("calendarRetestCompleted");
  }
  if (item.remainingDays !== null) {
    return t("calendarRetestUpcomingDays", { days: formatNumber(locale, item.remainingDays) });
  }
  return t("calendarRetestUpcoming");
}

export default async function ContentCalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const [locale, t] = await Promise.all([getLocale(), getTranslator("content")]);
  const connection = getConnection();
  const query = calendarQuerySchema
    .pick({ brandId: true, factVersionId: true, taskId: true })
    .partial({ brandId: true })
    .safeParse({
      brandId: params.brandId,
      factVersionId: params.factVersionId,
      taskId: params.taskId,
    });
  if (!query.success) notFound();
  const { brandId, factVersionId, taskId } = query.data;
  const filter = parseCalendarFilter(params);
  const scope = { factVersionId, taskId };
  const requested = brandId ?? (await workspaceBrandViewer(connection, session.user.id, undefined))?.brandId;
  const brandsAction = (
    <Button asChild className={actionClass}>
      <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
    </Button>
  );
  if (!requested) {
    return (
      <CalendarCanvas
        title={t("calendarTitle")}
        summary={<p className="max-w-2xl break-words text-sm leading-7 text-muted-foreground">{t("noBrand")}</p>}
        primary={brandsAction}
        relatedLabel={t("relatedEntries")}
        related={[]}
      />
    );
  }

  const contentHref = `/dashboard/content?brandId=${encodeURIComponent(requested)}`;
  const factsHref = `/dashboard/brands/${requested}/facts`;
  const reportsHref = `/dashboard/reports?brandId=${encodeURIComponent(requested)}`;
  const calendarHref = buildCalendarHref(requested, filter, scope);
  let calendar: Awaited<ReturnType<typeof readContentCalendar>>;
  try {
    calendar = await readContentCalendar(connection, session.user.id, {
      brandId: requested,
      factVersionId,
      taskId,
      ...(filter.track !== "all" ? { track: filter.track } : {}),
      ...(filter.channel ? { channel: filter.channel } : {}),
      ...(filter.status !== "all" ? { status: filter.status } : {}),
      ...(filter.from ? { from: filter.from } : {}),
      ...(filter.to ? { to: filter.to } : {}),
    });
  } catch {
    console.error("content-calendar-read-failed", { brandId: requested });
    calendar = { error: "SERVICE_UNAVAILABLE" };
  }
  if ("error" in calendar) {
    if (calendar.error === "NOT_FOUND") notFound();
    return (
      <CalendarCanvas
        title={t("calendarTitle")}
        summary={<p role="alert" className="max-w-2xl break-words text-sm leading-7">{t("calendarUnavailable")}</p>}
        primary={(
          <Button asChild className={actionClass}>
            <a href={calendarHref}>{t("reload")}</a>
          </Button>
        )}
        relatedLabel={t("relatedEntries")}
        related={[{ href: contentHref, label: t("backToContent") }]}
      />
    );
  }

  const statusLabel = {
    planned: t("maintenancePlanned"),
    verified: t("maintenanceVerified"),
    blocked: t("maintenanceBlocked"),
  } as const;
  const reasonLabel = {
    expired: t("calendarReasonExpired"),
    revoked: t("calendarReasonRevoked"),
    mismatch: t("calendarReasonMismatch"),
    removed: t("calendarReasonRemoved"),
  } as const;
  const calendarError = calendarErrorCodes.find((code) => code === params.calendarError);
  const scanned = typeof params.scanned === "string" && /^\d{1,4}$/.test(params.scanned) ? Number(params.scanned) : null;
  const feedback = calendarError ? (
    <p role="alert" className="break-words text-sm leading-7">{t(calendarError)}</p>
  ) : params.calendarNotice === "settled" ? (
    <p role="status" className="break-words text-sm leading-7 text-muted-foreground">{t("settleSaved")}</p>
  ) : params.calendarNotice === "scanned" && scanned !== null ? (
    <p role="status" className="break-words text-sm leading-7 text-muted-foreground">{t("scanExpiredDone", { count: scanned })}</p>
  ) : null;
  const pages = calendar.tasks.flatMap((task) => task.pages);
  const next = nextMaintenance(pages);
  const taskCopy = {
    planned: t(calendar.canOpenPublication ? "calendarTaskPlanned" : "calendarSharedPlanned"),
    blocked: t(calendar.canOpenPublication ? "calendarTaskBlocked" : "calendarSharedBlocked"),
    verified: t("calendarTaskVerified"),
    empty: t("calendarTaskEmpty"),
  }[next.kind];
  const primary = next.page ? (
    <Button asChild className={actionClass}>
      {calendar.canOpenPublication ? (
        <Link href={`/dashboard/content/publications/${next.page.pageId}`} prefetch={false}>
          {next.kind === "planned" ? t("calendarOpenPlanned") : t("calendarOpenBlocked")}
        </Link>
      ) : (
        <WorkspaceJump href="#calendar-tasks">{t("calendarTable")}</WorkspaceJump>
      )}
    </Button>
  ) : (
    <Button asChild className={actionClass}>
      <Link href={contentHref} prefetch={false}>{t("backToContent")}</Link>
    </Button>
  );
  const related = [
    { href: contentHref, label: t("backToContent") },
    { href: factsHref, label: t("brandFactsLink") },
    { href: reportsHref, label: t("calendarReportsLink") },
  ].filter((item) => next.page || item.href !== contentHref);
  const TaskContainer = calendar.canWrite ? "form" : "div";
  const timeline = calendar.timeline;
  const verifiedItems = timeline ? timeline.effective.filter((item) => !item.blocked) : [];
  const blockedItems = timeline ? timeline.effective.filter((item) => item.blocked) : [];
  const filterMessages = getMessages(locale).content;

  return (
    <CalendarCanvas
      title={t("calendarTitle")}
      summary={(
        <div className="max-w-2xl space-y-2">
          <p role="status" className="break-words text-sm leading-7 text-muted-foreground">{taskCopy}</p>
          <p className="break-words text-sm leading-7 text-muted-foreground">{t("calendarDescription")}</p>
          {feedback}
        </div>
      )}
      primary={primary}
      relatedLabel={t("relatedEntries")}
      related={related}
    >
      {timeline ? (
        <section id="calendar-timeline" aria-label={t("calendarTimelineHeading")} className="min-w-0 space-y-4">
          <div className="min-w-0 space-y-1">
            <h2 className="break-words text-lg font-semibold">{t("calendarTimelineHeading")}</h2>
            <p className="max-w-3xl break-words text-sm leading-6 text-muted-foreground">
              {t("calendarTimelineDescription", { timeZone: timeline.timeZone })}
            </p>
          </div>

          <CalendarFilterBar
            locale={locale}
            brandId={requested}
            filter={filter}
            scope={scope}
            channels={timeline.channels}
            timeZone={timeline.timeZone}
            counts={timeline.counts}
            messages={filterMessages}
          />

          <div className="grid min-w-0 gap-4 lg:grid-cols-3">
            <section data-track="planned" aria-label={t("calendarTrackPlannedTitle")} className={trackCardClass}>
              <div className="min-w-0 space-y-1">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h3 className="break-words text-base font-semibold">{t("calendarTrackPlannedTitle")}</h3>
                  <Badge variant="outline" className="tabular-nums">{formatNumber(locale, timeline.counts.planned)}</Badge>
                </div>
                <p className="break-words text-xs leading-5 text-muted-foreground">{t("calendarTrackPlannedHint")}</p>
              </div>
              {timeline.planned.length === 0 ? (
                <p className={emptyClass}>{t("calendarTrackPlannedEmpty")}</p>
              ) : (
                <ul className="min-w-0 space-y-2.5">
                  {timeline.planned.map((item) => (
                    <li key={item.id} className={itemCardClass}>
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="max-w-full whitespace-normal">{plannedKindLabel(t, item)}</Badge>
                        {item.channel ? (
                          <span className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                            {t("calendarChannelTag", { channel: item.channel })}
                          </span>
                        ) : null}
                      </div>
                      <p className="min-w-0 font-medium leading-5 [overflow-wrap:anywhere]">
                        {item.kind === "maintenance_planned"
                          ? t("calendarMaintenancePageTitle", { channel: item.channel ?? "" })
                          : item.title}
                      </p>
                      {item.pageUrl ? (
                        <p className="min-w-0 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                          {t("calendarPageRef", { url: item.pageUrl })}
                        </p>
                      ) : null}
                      <p className="min-w-0 text-xs leading-5 text-muted-foreground tabular-nums">
                        {plannedDateLabel(t, item)}
                      </p>
                      <div className="pt-0.5">
                        <Link href={item.detailHref} prefetch={false} className={itemLinkClass}>
                          {plannedLinkLabel(t, item)}
                        </Link>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section data-track="effective" aria-label={t("calendarTrackEffectiveTitle")} className={trackCardClass}>
              <div className="min-w-0 space-y-1">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h3 className="break-words text-base font-semibold">{t("calendarTrackEffectiveTitle")}</h3>
                  <Badge variant="secondary" className="tabular-nums">{formatNumber(locale, timeline.counts.effective)}</Badge>
                </div>
                <p className="break-words text-xs leading-5 text-muted-foreground">{t("calendarTrackEffectiveHint")}</p>
              </div>
              {verifiedItems.length === 0 && blockedItems.length === 0 ? (
                <p className={emptyClass}>{t("calendarTrackEffectiveEmpty")}</p>
              ) : (
                <div className="min-w-0 space-y-3">
                  {verifiedItems.length > 0 ? (
                    <ul className="min-w-0 space-y-2.5">
                      {verifiedItems.map((item) => (
                        <li key={item.id} className={itemCardClass}>
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <Badge variant={item.evidenceGrade === "public" ? "default" : "secondary"} className="max-w-full whitespace-normal">
                              {effectiveKindLabel(t, item)}
                            </Badge>
                            <span className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                              {t("calendarChannelTag", { channel: item.channel })}
                            </span>
                          </div>
                          <p className="min-w-0 font-medium leading-5 [overflow-wrap:anywhere]">
                            {item.kind === "maintenance_verified"
                              ? t("calendarMaintenancePageTitle", { channel: item.channel })
                              : item.title}
                          </p>
                          {item.pageUrl ? (
                            <p className="min-w-0 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                              {t("calendarPageRef", { url: item.pageUrl })}
                            </p>
                          ) : null}
                          <div className="min-w-0 space-y-0.5 text-xs leading-5 tabular-nums">
                            {item.effectiveDate ? (
                              <p className="font-medium">{t("calendarEffectiveDateTag", { date: item.effectiveDate })}</p>
                            ) : null}
                            {item.claimedDate && item.claimedDate !== item.effectiveDate ? (
                              <p className="text-muted-foreground">
                                {t("calendarClaimedNotEffectiveTag", { date: item.claimedDate })}
                              </p>
                            ) : null}
                            {item.plannedOn ? (
                              <p className="text-muted-foreground">
                                {t("calendarPlannedNotEffectiveTag", { date: item.plannedOn })}
                              </p>
                            ) : null}
                          </div>
                          <div className="pt-0.5">
                            <Link href={item.detailHref} prefetch={false} className={itemLinkClass}>
                              {effectiveLinkLabel(t, item)}
                            </Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {blockedItems.length > 0 ? (
                    <div
                      data-blocked-channels="true"
                      className="min-w-0 space-y-2.5 rounded-xl border border-dashed border-destructive/40 bg-muted/30 p-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <h4 className="break-words text-sm font-semibold">
                          {t("calendarBlockedChannelsHeading", { count: formatNumber(locale, blockedItems.length) })}
                        </h4>
                        <p className="break-words text-xs leading-5 text-muted-foreground">
                          {t("calendarBlockedChannelsHint")}
                        </p>
                      </div>
                      <ul className="min-w-0 space-y-2">
                        {blockedItems.map((item) => (
                          <li key={item.id} className={itemCardClass}>
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <Badge variant="outline" className="max-w-full whitespace-normal">
                                {effectiveKindLabel(t, item)}
                              </Badge>
                              <span className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                                {t("calendarChannelTag", { channel: item.channel })}
                              </span>
                            </div>
                            <p className="min-w-0 font-medium leading-5 [overflow-wrap:anywhere]">
                              {item.kind === "maintenance_blocked"
                                ? t("calendarMaintenancePageTitle", { channel: item.channel })
                                : item.title}
                            </p>
                            {item.pageUrl ? (
                              <p className="min-w-0 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                                {t("calendarPageRef", { url: item.pageUrl })}
                              </p>
                            ) : null}
                            <p className="min-w-0 text-xs leading-5 text-muted-foreground tabular-nums">
                              {t("calendarBlockedNotEffective")}
                            </p>
                            {item.plannedOn ? (
                              <p className="min-w-0 text-xs leading-5 text-muted-foreground tabular-nums">
                                {t("calendarPlannedNotEffectiveTag", { date: item.plannedOn })}
                              </p>
                            ) : null}
                            <div className="pt-0.5">
                              <Link href={item.detailHref} prefetch={false} className={itemLinkClass}>
                                {effectiveLinkLabel(t, item)}
                              </Link>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              )}
            </section>

            <section data-track="retest" aria-label={t("calendarTrackRetestTitle")} className={trackCardClass}>
              <div className="min-w-0 space-y-1">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <h3 className="break-words text-base font-semibold">{t("calendarTrackRetestTitle")}</h3>
                  <Badge variant="outline" className="tabular-nums">{formatNumber(locale, timeline.counts.retest)}</Badge>
                </div>
                <p className="break-words text-xs leading-5 text-muted-foreground">{t("calendarTrackRetestHint")}</p>
              </div>
              {timeline.retest.length === 0 ? (
                <p className={emptyClass}>{t("calendarTrackRetestEmpty")}</p>
              ) : (
                <ul className="min-w-0 space-y-2.5">
                  {timeline.retest.map((item) => (
                    <li key={item.id} className={itemCardClass}>
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <Badge variant={item.filterStatus === "due" ? "default" : "outline"} className="max-w-full whitespace-normal tabular-nums">
                          {item.checkpoint.toUpperCase().replace("D", "D+")}
                        </Badge>
                        <Badge variant="secondary" className="max-w-full whitespace-normal tabular-nums">
                          {retestStatusLabel(t, locale, item)}
                        </Badge>
                        {item.channel ? (
                          <span className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
                            {t("calendarChannelTag", { channel: item.channel })}
                          </span>
                        ) : null}
                      </div>
                      <p className="min-w-0 font-medium leading-5 [overflow-wrap:anywhere]">
                        {item.kind === "d7_todo"
                          ? item.title
                          : t("calendarFormalCheckpointTitle", {
                            checkpoint: item.checkpoint.toUpperCase().replace("D", "D+"),
                          })}
                      </p>
                      <div className="min-w-0 space-y-0.5 text-xs leading-5 tabular-nums">
                        <p className="font-medium">{t("calendarDueDateTag", { date: item.dueDate })}</p>
                        {item.effectiveDate ? (
                          <p className="text-muted-foreground">
                            {t("calendarBaseEffectiveDateTag", { date: item.effectiveDate })}
                          </p>
                        ) : null}
                        {item.evaluatedOn ? (
                          <p className="text-muted-foreground">
                            {t("calendarEvaluatedDateTag", { date: item.evaluatedOn })}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex min-w-0 flex-wrap gap-2 pt-0.5">
                        <Link href={item.detailHref} prefetch={false} className={itemLinkClass}>
                          {item.kind === "d7_todo" ? t("calendarOpenReports") : t("calendarOpenObservations")}
                        </Link>
                        {item.publicationHref ? (
                          <Link href={item.publicationHref} prefetch={false} className={itemLinkClass}>
                            {t("calendarOpenPublication")}
                          </Link>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </section>
      ) : null}

      <section aria-label={t("calendarMaintenanceHeading")} className="min-w-0 space-y-4">
        <h2 className="break-words text-lg font-semibold">{t("calendarMaintenanceHeading")}</h2>
        {calendar.canWrite ? (
          <form action={scanExpiredMaintenanceAction} className="flex min-w-0 flex-wrap gap-2">
            <input type="hidden" name="brandId" value={requested} />
            {factVersionId ? <input type="hidden" name="factVersionId" value={factVersionId} /> : null}
            <Button type="submit" variant="outline" className={actionClass}>{t("scanExpiredFacts")}</Button>
          </form>
        ) : null}
        {pages.length === 0 ? <p className={emptyClass}>{t("calendarEmpty")}</p> : (
          <div id="calendar-tasks" tabIndex={-1} className="min-w-0 space-y-8">
            {calendar.tasks.map((task) => {
              const controlFor = new Map<string, string>();
              for (const page of task.pages) {
                if (!controlFor.has(page.channel)) controlFor.set(page.channel, page.id);
              }
              return (
                <section key={task.id} className="min-w-0 space-y-3">
                  <h3 className="break-words text-base font-semibold">{reasonLabel[task.reason]}</h3>
                  <p className="break-words text-sm leading-6 text-muted-foreground">
                    {t("chainFact")}: <span className="[overflow-wrap:anywhere]">{task.factVersionId}</span>
                  </p>
                  <TaskContainer {...(calendar.canWrite ? { action: settleMaintenanceAction } : {})} className="min-w-0 space-y-3">
                    {calendar.canWrite ? (
                      <>
                        <input type="hidden" name="brandId" value={requested} />
                        <input type="hidden" name="taskId" value={task.id} />
                        {factVersionId ? <input type="hidden" name="factVersionId" value={factVersionId} /> : null}
                      </>
                    ) : null}
                    <div
                      role="region"
                      aria-label={t("calendarTable")}
                      tabIndex={0}
                      className="max-w-full min-w-0 overflow-x-auto rounded-xl border outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <table className="w-max min-w-full text-left text-sm">
                        <thead className="bg-secondary/50 text-muted-foreground">
                          <tr>
                            <th className="whitespace-nowrap px-4 py-3 font-medium" scope="col">{t("calendarPage")}</th>
                            <th className="whitespace-nowrap px-4 py-3 font-medium" scope="col">{t("calendarChannel")}</th>
                            <th className="whitespace-nowrap px-4 py-3 font-medium" scope="col">{t("calendarChain")}</th>
                            <th className="whitespace-nowrap px-4 py-3 font-medium" scope="col">{t("plannedOn")}</th>
                            <th className="whitespace-nowrap px-4 py-3 font-medium" scope="col">{t("verifiedOn")}</th>
                            <th className="whitespace-nowrap px-4 py-3 font-medium" scope="col">{t("maintenanceStatus")}</th>
                            <th className="whitespace-nowrap px-4 py-3 font-medium" scope="col">{t("publishState")}</th>
                            {calendar.canWrite ? <th className="whitespace-nowrap px-4 py-3 font-medium" scope="col">{t("settleChannels")}</th> : null}
                          </tr>
                        </thead>
                        <tbody>
                          {task.pages.map((page) => (
                            <tr key={page.id} className="border-t">
                              <td className="w-72 max-w-72 px-4 py-3 align-top whitespace-normal [overflow-wrap:anywhere]">{page.pageUrl}</td>
                              <td className="px-4 py-3 align-top whitespace-nowrap">{page.channel}</td>
                              <td className="w-72 max-w-72 px-4 py-3 align-top whitespace-normal [overflow-wrap:anywhere]">
                                {t("chainDraft")}: {page.draftId}
                                {" · "}
                                {t("chainVariant")}: {page.variantId ?? t("noVariant")}
                                {" · "}
                                {t("chainPage")}: {page.pageId}
                              </td>
                              <td className="px-4 py-3 align-top whitespace-nowrap">{page.plannedOn ?? t("calendarNoDate")}</td>
                              <td className="px-4 py-3 align-top whitespace-nowrap">{page.verifiedOn ?? t("notVerifiedYet")}</td>
                              <td className="px-4 py-3 align-top whitespace-nowrap">{statusLabel[page.status]}</td>
                              <td className="px-4 py-3 align-top whitespace-nowrap">{page.published ? t("liveAfterVerification") : t("notLive")}</td>
                              {calendar.canWrite ? <td className="px-4 py-3 align-top">
                                {controlFor.get(page.channel) === page.id ? (
                                  <div className="flex min-w-44 flex-col gap-2">
                                    <input type="hidden" name="channel" value={page.channel} />
                                    <select
                                      name={`state-${page.channel}`}
                                      aria-label={t("settleStateFor", { channel: page.channel })}
                                      defaultValue=""
                                      className="h-10 w-full min-w-0 rounded-md border bg-background px-2"
                                    >
                                      <option value="">{t("settleUnchanged")}</option>
                                      <option value="verified">{t("settleVerified")}</option>
                                      <option value="blocked">{t("settleBlocked")}</option>
                                    </select>
                                    <input
                                      type="date"
                                      name={`verified-${page.channel}`}
                                      aria-label={t("settleDateFor", { channel: page.channel })}
                                      className="h-10 w-full min-w-0 rounded-md border bg-background px-2"
                                    />
                                  </div>
                                ) : null}
                              </td> : null}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {calendar.canWrite ? <Button type="submit" className={actionClass}>{t("settleChannels")}</Button> : null}
                  </TaskContainer>
                </section>
              );
            })}
          </div>
        )}
      </section>
    </CalendarCanvas>
  );
}
