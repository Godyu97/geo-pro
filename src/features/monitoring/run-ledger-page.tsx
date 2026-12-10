import Form from "next/form";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { brandIdSchema } from "@/features/brands/contracts";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import { authorizeBrandViewer } from "../team-access/brand-scope";
import { TeamAccessDao } from "../team-access/dao";
import { monitoringTracks, runStatuses } from "./contracts";
import { RunLedgerDao } from "./run-ledger-dao";
import { readRunLedgerFilters, runLedgerHref, runLedgerPath, runStatusLabel } from "./run-ledger";

const selectClass = "w-full rounded-md border bg-background px-2 py-2 text-sm";
const cellClass = "px-3 py-3 align-top wrap-anywhere";
const emptyClass = "rounded-xl border border-dashed bg-card p-5 text-sm text-muted-foreground";

export async function generateMetadata() {
  const t = await getTranslator("monitoring");
  return { title: t("ledgerTitle"), robots: { index: false, follow: false } };
}

export default async function RunLedgerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const query = await searchParams;
  const brand = brandIdSchema.safeParse(query.brandId);
  if (!brand.success) notFound();

  const connection = getConnection();
  const scope = await authorizeBrandViewer(connection, session.user.id, brand.data);
  if (!scope) notFound();
  const brandId = scope.brandId;
  const [locale, t, labels] = await Promise.all([
    getLocale(),
    getTranslator("monitoring"),
    new TeamAccessDao(connection).brandLabels([brandId]),
  ]);
  const canWrite = scope.role !== null && scope.role !== "read_only";
  const filters = readRunLedgerFilters(query);
  const clearHref = runLedgerHref(brandId);
  const newRunHref = `/dashboard/monitoring/new?${new URLSearchParams({ brandId })}`;
  const heading = (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("ledgerTitle")}</h1>
        <p className="text-sm wrap-anywhere">{labels[0]?.name ?? brandId}</p>
        {!canWrite && <p className="text-sm text-muted-foreground">{t("ledgerReadOnly")}</p>}
      </div>
      {canWrite && (
        <Button asChild className="h-auto min-h-10 max-w-full whitespace-normal">
          <Link href={newRunHref} prefetch={false}>{t("ledgerRegister")}</Link>
        </Button>
      )}
    </header>
  );

  if (!filters) return (
    <div className="min-w-0 space-y-5">
      {heading}
      <p role="alert" className={emptyClass}>{t("ledgerInvalidFilters")}</p>
      <Button asChild variant="outline"><Link href={clearHref} prefetch={false}>{t("ledgerClear")}</Link></Button>
    </div>
  );

  const dao = new RunLedgerDao(connection);
  const [runs, channels] = await Promise.all([dao.list(scope, filters), dao.channels(scope)]);
  channels.sort((a, b) => (a.displayName || a.channelId).localeCompare(b.displayName || b.channelId, locale));
  const page = filters.page ?? 1;
  const hasFilters = Boolean(filters.status || filters.track || filters.channelId || filters.attention);
  const number = (value: number) => formatNumber(locale, value);

  return (
    <div className="min-w-0 space-y-5">
      {heading}
      <Form
        key={runLedgerHref(brandId, filters)}
        action={runLedgerPath}
        prefetch={false}
        aria-label={t("ledgerFilters")}
        className="space-y-4 rounded-xl border bg-card p-4"
      >
        <input type="hidden" name="brandId" value={brandId} />
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="min-w-0 space-y-1 text-sm">
            <span>{t("ledgerStatus")}</span>
            <select name="status" defaultValue={filters.status} className={selectClass}>
              <option value="">{t("ledgerAll")}</option>
              {runStatuses.map((status) => <option key={status} value={status}>{t(runStatusLabel[status])}</option>)}
            </select>
          </label>
          <label className="min-w-0 space-y-1 text-sm">
            <span>{t("track")}</span>
            <select name="track" defaultValue={filters.track} className={selectClass}>
              <option value="">{t("ledgerAll")}</option>
              {monitoringTracks.map((track) => <option key={track} value={track}>{t(track)}</option>)}
            </select>
          </label>
          <label className="min-w-0 space-y-1 text-sm">
            <span>{t("channels")}</span>
            <select name="channelId" defaultValue={filters.channelId} className={selectClass}>
              <option value="">{t("ledgerAll")}</option>
              {channels.map((channel) => (
                <option key={channel.channelId} value={channel.channelId}>{channel.displayName?.trim() || channel.channelId}</option>
              ))}
              {filters.channelId && !channels.some(({ channelId }) => channelId === filters.channelId) && (
                <option value={filters.channelId}>{t("ledgerUnavailableChannel")}</option>
              )}
            </select>
          </label>
        </div>
        <label className="flex w-fit items-center gap-2 text-sm">
          <input type="checkbox" name="attention" value="1" defaultChecked={filters.attention === "1"} />
          {t("ledgerAttention")}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{t("ledgerApply")}</Button>
          {hasFilters && <Button asChild variant="outline"><Link href={clearHref} prefetch={false}>{t("ledgerClear")}</Link></Button>}
        </div>
      </Form>

      {runs.items.length === 0 ? (
        <p className={emptyClass}>
          {t(page > 1 ? "ledgerEmptyPage" : hasFilters ? "ledgerNoMatch" : canWrite ? "ledgerEmpty" : "ledgerEmptyReadOnly")}
        </p>
      ) : (
        <div
          role="region" aria-label={t("ledgerTitle")} tabIndex={0}
          className="max-w-full overflow-x-auto rounded-xl border bg-card focus-visible:outline-2 focus-visible:outline-ring"
        >
          <table className="w-full min-w-[47rem] table-fixed text-left text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th scope="col" className={`${cellClass} w-[18%]`}>{t("created")}</th>
                <th scope="col" className={`${cellClass} w-[12%]`}>{t("ledgerStatus")}</th>
                <th scope="col" className={`${cellClass} w-[22%]`}>{t("channels")}</th>
                <th scope="col" className={`${cellClass} w-[13%]`}>{t("promptSet")}</th>
                <th scope="col" className={`${cellClass} w-[20%]`}>{t("slot")}</th>
                <th scope="col" className={cellClass}>{t("ledgerCost")}</th>
              </tr>
            </thead>
            <tbody>
              {runs.items.map((run) => {
                const needsReconciliation = run.cost?.unknown === 1 || run.slots.pending > 0;
                const inProgress = run.cost?.pending === 1;
                const known = run.cost?.known === 1;
                return (
                  <tr key={run.id} className="border-t">
                    <td className={cellClass}>
                      <Link href={runLedgerHref(brandId, filters, run.id)} prefetch={false} className="font-medium underline underline-offset-4">
                        {t("openRun", { id: run.id.slice(0, 8) })}
                      </Link>
                      <time className="block text-muted-foreground" dateTime={run.createdAt}>{formatDateTime(locale, new Date(run.createdAt))}</time>
                    </td>
                    <td className={cellClass}>
                      <Badge variant="secondary" className="max-w-full whitespace-normal">{t(runStatusLabel[run.status])}</Badge>
                    </td>
                    <td className={cellClass}>
                      <p className="font-medium">{t(run.track)}</p>
                      {run.channels.map((channel) => (
                        <p key={`${channel.channelId}:${channel.channelVersion}`}>
                          {t("previewChannel", { name: channel.displayName?.trim() || channel.channelId, version: number(channel.channelVersion) })}
                        </p>
                      ))}
                    </td>
                    <td className={cellClass}>{t("ledgerPromptVersion", { version: number(run.promptSetVersion), id: run.promptSetId.slice(0, 8) })}</td>
                    <td className={`${cellClass} tabular-nums`}>
                      <p className={run.slots.failed || run.slots.pending ? "font-medium" : undefined}>
                        {t("ledgerSlotCounts", {
                          succeeded: number(run.slots.succeeded), failed: number(run.slots.failed),
                          pending: number(run.slots.pending), waiting: number(run.slots.waiting),
                          cancelled: number(run.slots.cancelled),
                        })}
                      </p>
                    </td>
                    <td className={cellClass}>
                      {known && <p>{t("ledgerCostKnown")}</p>}
                      {needsReconciliation && <p>{t("ledgerCostReconcile")}</p>}
                      {inProgress && <p>{t("ledgerCostInProgress")}</p>}
                      {!known && !needsReconciliation && !inProgress && (
                        <p>{t(run.track === "consumer_ui" ? "ledgerCostManual" : "ledgerCostUnrecorded")}</p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {(page > 1 || runs.hasNext) && (
        <nav aria-label={t("ledgerPagination")} className="flex flex-wrap items-center gap-2">
          {page > 1 && (
            <Button asChild variant="outline">
              <Link href={runLedgerHref(brandId, { ...filters, page: page - 1 })} prefetch={false}>{t("ledgerPrevious")}</Link>
            </Button>
          )}
          <span className="text-sm text-muted-foreground">{t("ledgerPage", { page: number(page) })}</span>
          {runs.hasNext && (
            <Button asChild variant="outline">
              <Link href={runLedgerHref(brandId, { ...filters, page: page + 1 })} prefetch={false}>{t("ledgerNext")}</Link>
            </Button>
          )}
        </nav>
      )}
    </div>
  );
}
