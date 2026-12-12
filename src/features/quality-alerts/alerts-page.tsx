import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts";
import { BrandDao } from "../brands/dao";
import { listAlertWindowSources, type AlertWindowSource } from "../sampling-plans/due-commands";
import { authorizeBrandActor, workspaceBrandViewer } from "../team-access/brand-scope";
import { acknowledgeQualityAlertAction, snoozeQualityAlertAction } from "./actions";
import { listQualityAlerts } from "./commands";
import type { QualityAlertView } from "./commands";

const knownErrors = ["NOT_FOUND", "FORBIDDEN", "INVALID_INPUT", "ALERT_STATE_CONFLICT"] as const;
const linkClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 break-words outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const panelClass = "min-w-0 space-y-3 rounded-2xl border bg-card p-4 sm:p-5";
const emptyClass = "min-w-0 rounded-2xl border border-dashed bg-card px-4 py-8 text-sm leading-7 break-words text-muted-foreground";
const actionClass = "h-auto min-h-9 max-w-full whitespace-normal";

function isKnownError(value: string | undefined): value is (typeof knownErrors)[number] {
  return knownErrors.some((code) => code === value);
}

function showTime(locale: Locale, value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDateTime(locale, date);
}

export async function generateMetadata() {
  const t = await getTranslator("qualityAlerts");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function QualityAlertsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const locale = await getLocale();
  const t = await getTranslator("qualityAlerts");
  const errorCode = typeof params.error === "string" ? params.error : undefined;
  const requestedBrandId = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  if (requestedBrandId !== undefined && !brandIdSchema.safeParse(requestedBrandId).success) notFound();
  const connection = getConnection();
  const scope = await workspaceBrandViewer(connection, session.user.id, requestedBrandId);
  if (requestedBrandId && !scope) notFound();
  const brandQuery = requestedBrandId && scope ? `?brandId=${encodeURIComponent(scope.brandId)}` : "";
  const brandParam = requestedBrandId && scope ? `&brandId=${encodeURIComponent(scope.brandId)}` : "";
  const kindLabel = { data_quality: t("kindDataQuality"), trend: t("kindTrend") } as const;
  const statusLabel = {
    open: t("statusOpen"),
    acknowledged: t("statusAcknowledged"),
    snoozed: t("statusSnoozed"),
    resolved: t("statusResolved"),
  } as const;
  const reasonLabel = {
    coverage_insufficient: t("reasonCoverage"),
    citation_field_changed: t("reasonCitation"),
    mode_changed: t("reasonMode"),
    recommendation_drop: t("reasonTrend"),
  } as const;
  const related = (
    <nav aria-label={t("relatedEntries")} className="flex min-w-0 flex-wrap gap-2">
      {!scope?.isPlatformAdmin && (
        <Link href={`/dashboard/monitoring/plans${brandQuery}`} prefetch={false} className={linkClass}>{t("backPlans")}</Link>
      )}
      <Link href={`/dashboard/monitoring/overview${brandQuery}`} prefetch={false} className={linkClass}>{t("backOverview")}</Link>
    </nav>
  );

  if (!scope) {
    return (
      <div className="min-w-0 space-y-6">
        <header className="min-w-0 space-y-3">
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">{t("title")}</h1>
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("noBrand")}</p>
          {related}
        </header>
        <Button asChild className={actionClass}>
          <Link href="/dashboard/brands" prefetch={false}>{t("openBrand")}</Link>
        </Button>
      </div>
    );
  }

  const [brand, writeScope, listed] = await Promise.all([
    new BrandDao(connection).version(scope.ownerId, scope.brandId),
    scope.isPlatformAdmin ? null : authorizeBrandActor(connection, session.user.id, scope.brandId, "write"),
    listQualityAlerts(connection, session.user.id, scope.brandId),
  ]);
  if (!brand) notFound();
  const canWrite = Boolean(writeScope);
  const returnBrandInput = requestedBrandId
    ? <input type="hidden" name="returnBrandId" value={scope.brandId} />
    : null;
  const failed = "error" in listed ? listed.error : undefined;
  const alerts: QualityAlertView[] = "error" in listed ? [] : listed.alerts;
  const sourced = !failed && alerts.length > 0
    ? await listAlertWindowSources(connection, session.user.id, scope.brandId, alerts.map((alert) => alert.id))
    : null;
  const sourcesByAlertId = sourced && "sourcesByAlertId" in sourced
    ? sourced.sourcesByAlertId
    : new Map<string, AlertWindowSource[]>();

  return (
    <div className="min-w-0 space-y-6">
      <header className="min-w-0 space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">{t("title")}</h1>
        <p className="text-sm font-medium wrap-anywhere">{brand.fields.name}</p>
      </header>

      {isKnownError(errorCode) ? (
        <p role="alert" className="rounded-xl border border-dashed bg-card px-4 py-3 text-sm leading-6 wrap-anywhere">{t(errorCode)}</p>
      ) : null}
      {failed ? (
        <p role="alert" className="rounded-xl border border-dashed bg-card px-4 py-3 text-sm leading-6 wrap-anywhere">{t(failed)}</p>
      ) : null}

      {failed ? null : alerts.length === 0 ? (
        <p className={emptyClass}>{t("empty")}</p>
      ) : alerts.map((alert) => (
        <section key={alert.id} aria-labelledby={`alert-${alert.id}`} className={panelClass}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-3">
            <h2 id={`alert-${alert.id}`} className="text-lg font-semibold">{kindLabel[alert.kind]}</h2>
            <p className="text-sm">{statusLabel[alert.status]}</p>
          </div>
          <p className="text-sm leading-7 wrap-anywhere">{reasonLabel[alert.reason]}</p>
          {alert.claimBrandDecline ? null : (
            <p className="text-sm leading-7 text-muted-foreground wrap-anywhere">{t("noDecline")}</p>
          )}
          <p className="font-mono text-sm text-muted-foreground [overflow-wrap:anywhere]">{t("window", { id: alert.windowId })}</p>
          <p className="text-sm">{t("occurrences", { count: formatNumber(locale, alert.events.length) })}</p>
          <ul className="min-w-0 space-y-1 text-sm text-muted-foreground">
            {alert.events.map((event) => (
              <li key={event.id} className="[overflow-wrap:anywhere]">{t("occurredAt", { time: showTime(locale, event.occurredAt) })}</li>
            ))}
          </ul>
          {(() => {
            const sources = sourcesByAlertId.get(alert.id) ?? [];
            return (
              <div className="min-w-0 space-y-2 rounded-xl border bg-muted/30 p-3 text-sm">
                <p className="font-medium wrap-anywhere">{t("sourceTitle")}</p>
                {sources.length === 0 ? (
                  <p className="text-muted-foreground wrap-anywhere">{t("sourceMissing")}</p>
                ) : sources.map((source) => (
                  <div key={`${source.planId}-${source.windowId}`} className="min-w-0 space-y-2">
                    <p className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {t("sourcePlan", { id: source.planId })}
                    </p>
                    <p className="wrap-anywhere">
                      {t("sourceWindowTimezone", { window: source.windowId, timezone: source.timezone })}
                    </p>
                    <p className="tabular-nums wrap-anywhere">
                      {t("sourceReading", {
                        planned: formatNumber(locale, source.plannedCount),
                        eligible: formatNumber(locale, source.eligibleCount),
                        judged: formatNumber(locale, source.judgedCount),
                      })}
                    </p>
                    <div className="flex min-w-0 flex-wrap gap-2">
                      <Button asChild variant="outline" className={actionClass}>
                        <Link
                          href={`/dashboard/monitoring/plans?planId=${encodeURIComponent(source.planId)}&windowId=${encodeURIComponent(source.windowId)}${brandParam}`}
                          prefetch={false}
                        >
                          {t("openWindow")}
                        </Link>
                      </Button>
                    </div>
                    {source.acceptedRuns.length > 0 ? (
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-medium text-muted-foreground">{t("associatedRuns")}</p>
                        <div className="flex min-w-0 flex-wrap gap-2">
                          {source.acceptedRuns.map((run) => (
                            <Link
                              key={run.dueRunId}
                              href={`/dashboard/monitoring/runs/${encodeURIComponent(run.monitoringRunId)}`}
                              prefetch={false}
                              className={linkClass}
                            >
                              {t("openRun", { id: run.monitoringRunId })}
                            </Link>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-muted-foreground wrap-anywhere">{t("noAssociatedRuns")}</p>
                    )}
                  </div>
                ))}
              </div>
            );
          })()}
          {canWrite ? (
            <div className="flex flex-wrap gap-2">
              {alert.status === "open" ? (
                <form action={acknowledgeQualityAlertAction}>
                  {returnBrandInput}
                  <input type="hidden" name="alertId" value={alert.id} />
                  <Button type="submit" className={actionClass}>{t("acknowledge")}</Button>
                </form>
              ) : null}
              {alert.status === "open" || alert.status === "acknowledged" ? (
                <form action={snoozeQualityAlertAction}>
                  {returnBrandInput}
                  <input type="hidden" name="alertId" value={alert.id} />
                  <Button type="submit" variant="outline" className={actionClass}>{t("snooze")}</Button>
                </form>
              ) : null}
            </div>
          ) : null}
        </section>
      ))}

      <div className="min-w-0 space-y-3">
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{t("description")}</p>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{t("inAppOnly")}</p>
        {related}
      </div>
    </div>
  );
}
