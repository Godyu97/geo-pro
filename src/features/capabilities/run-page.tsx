import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { brandIdSchema } from "@/features/brands/contracts";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatDateTime } from "@/lib/i18n/format";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { MonitoringRegistration } from "../monitoring/registration";
import { readPublicationRetest } from "../monitoring/retest-registration";
import { runLedgerHref } from "../monitoring/run-ledger";
import { readRegistration } from "../monitoring/service";
import { RunConfirmForm } from "./run-confirm";
import { readUserCapabilities } from "./service";

const confirmPath = "/dashboard/monitoring/new";
const overviewPath = "/dashboard/monitoring/overview";
const actionClass = "h-auto min-h-10 max-w-full whitespace-normal text-center";
const relatedLinkClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 whitespace-normal [overflow-wrap:anywhere] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export async function generateMetadata() {
  const t = await getTranslator("capabilities");
  return { title: t("runTitle"), robots: { index: false, follow: false } };
}

export default async function RunConfirmPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSession();
  const query = await searchParams;
  const requested = Array.isArray(query.brandId) ? "" : query.brandId;
  const requestedPromptSet = Array.isArray(query.promptSetId) ? "" : query.promptSetId;
  const requestedPlanId = Array.isArray(query.planId) ? "" : query.planId;
  const windowId = Array.isArray(query.windowId) ? "" : query.windowId;
  if (windowId !== undefined && requestedPlanId === undefined) notFound();
  const publicationId = Array.isArray(query.publicationId) ? "" : query.publicationId;
  const referenceRunId = Array.isArray(query.referenceRunId) ? "" : query.referenceRunId;
  if (referenceRunId !== undefined && publicationId === undefined) notFound();
  let retest: Awaited<ReturnType<typeof readPublicationRetest>> = null;
  if (publicationId !== undefined) {
    if (!requested || requestedPlanId !== undefined) notFound();
    retest = await readPublicationRetest(getConnection(), session.user.id, requested, publicationId, referenceRunId);
    if (!retest) notFound();
  }
  const locale = await getLocale();
  const [t, tm, tb, tq] = await Promise.all([
    getTranslator("capabilities"),
    getTranslator("monitoring"),
    getTranslator("brands"),
    getTranslator("quotas"),
  ]);
  const [result, registration] = await Promise.all([
    readUserCapabilities(),
    readRegistration(session.user.id, requested, retest?.preset?.promptSetId ?? requestedPromptSet, requestedPlanId, windowId),
  ]);
  if (registration.kind === "existing-run") redirect(`/dashboard/monitoring/runs/${registration.runId}`);
  const validRequested = requested && brandIdSchema.safeParse(requested).success ? requested : undefined;
  const retryParams = new URLSearchParams();
  if (requested) retryParams.set("brandId", requested);
  if (requestedPromptSet !== undefined) retryParams.set("promptSetId", requestedPromptSet);
  if (requestedPlanId !== undefined) retryParams.set("planId", requestedPlanId);
  if (windowId !== undefined) retryParams.set("windowId", windowId);
  if (publicationId) retryParams.set("publicationId", publicationId);
  if (referenceRunId) retryParams.set("referenceRunId", referenceRunId);
  const retryHref = retryParams.size ? `${confirmPath}?${retryParams.toString()}` : confirmPath;
  const unavailableOverviewHref = validRequested
    ? `${overviewPath}?brandId=${encodeURIComponent(validRequested)}`
    : overviewPath;

  if (!("items" in result) || !result.items || registration.kind === "unavailable") {
    const traceId = !("items" in result)
      ? result.traceId
      : registration.kind === "unavailable"
        ? registration.traceId
        : "unavailable";
    return (
      <div className="min-w-0 space-y-6">
        <header className="min-w-0 space-y-3">
          <h1 className="text-2xl font-semibold tracking-tight">{t("runTitle")}</h1>
          <p role="alert" className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("SERVICE_UNAVAILABLE")}</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild className={actionClass}>
              <a href={retryHref}>{tm("retry")}</a>
            </Button>
            <Button asChild variant="outline" className={actionClass}>
              <Link href={unavailableOverviewHref} prefetch={false}>{t("backMonitoring")}</Link>
            </Button>
          </div>
          <p className="break-all text-xs text-muted-foreground">{t("trace", { id: traceId })}</p>
        </header>
      </div>
    );
  }

  const brandQuery = registration.kind === "ready"
    ? `?brandId=${encodeURIComponent(registration.brand.id)}`
    : "";
  const overviewHref = `${overviewPath}${brandQuery}`;
  const protocolsHref = `/dashboard/monitoring/protocols${brandQuery}`;
  const canWrite = registration.kind === "ready" ? registration.role !== "read_only" : true;
  const primaryAction = retest && !retest.preset ? (
    <Button asChild className={actionClass}><a href="#retest-baseline">{tm("retestSelectHeading")}</a></Button>
  ) : registration.kind === "no-brand" ? (
    <Button asChild className={actionClass}>
      <Link href="/dashboard/brands/new" prefetch={false}>{tm("openBrand")}</Link>
    </Button>
  ) : registration.kind === "not-found" || registration.kind === "archived" ? (
    <Button asChild className={actionClass}>
      <Link href="/dashboard/brands" prefetch={false}>{tb("allBrands")}</Link>
    </Button>
  ) : !canWrite ? (
    <Button asChild className={actionClass}>
      <Link href={`/dashboard/brands/${registration.brand.id}`} prefetch={false}>{t("openBrand")}</Link>
    </Button>
  ) : registration.sets.length === 0 ? (
    <Button asChild className={actionClass}>
      <Link href={`/dashboard/brands/${registration.brand.id}/questions`} prefetch={false}>{tm("openQuestions")}</Link>
    </Button>
  ) : (
    <Button asChild className={actionClass}>
      <a href="#monitoring-registration">{tm("title")}</a>
    </Button>
  );

  return (
    <div className="min-w-0 space-y-6">
      <header className="min-w-0 space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("runTitle")}</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{t("runDescription")}</p>
        <div className="flex flex-wrap gap-2">
          {primaryAction}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={overviewHref} prefetch={false}>{t("backMonitoring")}</Link>
          </Button>
          {registration.kind === "ready" && canWrite && (
            <Button asChild variant="outline" className={actionClass}>
              <Link href={`/dashboard/brands/${registration.brand.id}`} prefetch={false}>{t("openBrand")}</Link>
            </Button>
          )}
        </div>
        <nav aria-label={t("relatedEntries")} className="flex min-w-0 flex-wrap gap-2">
          <Link href={protocolsHref} prefetch={false} className={relatedLinkClass}>
            {t("openProtocols")}
          </Link>
          <Link href={`/dashboard/settings${brandQuery}#monitoring-capabilities`} prefetch={false} className={relatedLinkClass}>
            {t("openSettings")}
          </Link>
          {registration.kind === "ready" && (
            <>
              <Link href={runLedgerHref(registration.brand.id)} prefetch={false} className={relatedLinkClass}>
                {tm("ledgerTitle")}
              </Link>
              <Link
                href={`/dashboard/settings/usage?brandId=${encodeURIComponent(registration.brand.id)}`}
                prefetch={false}
                className={relatedLinkClass}
              >
                {tq("openUsage")}
              </Link>
            </>
          )}
        </nav>
      </header>
      {retest && publicationId && requested && (
        <section id="retest-baseline" aria-labelledby="retest-baseline-heading" className="space-y-3 rounded-xl border bg-card p-5">
          <h2 id="retest-baseline-heading" className="font-semibold">{tm("retestSelectHeading")}</h2>
          <p className="text-sm text-muted-foreground">{tm("retestSelectDescription")}</p>
          {retest.runs.length === 0 ? <p className="text-sm">{tm("retestNoRuns")}</p> : (
            <form action={confirmPath} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="brandId" value={requested} />
              <input type="hidden" name="publicationId" value={publicationId} />
              <label className="grid w-full min-w-0 gap-1 text-sm sm:flex-1">
                <span>{tm("retestReferenceRun")}</span>
                <select name="referenceRunId" defaultValue={referenceRunId ?? ""} required className="min-h-10 min-w-0 w-full rounded-md border border-input bg-background px-2">
                  <option value="" disabled>{tm("retestChooseRun")}</option>
                  {retest.runs.map((run) => <option key={run.id} value={run.id}>
                    {tm("retestRunOption", { date: formatDateTime(locale, new Date(run.createdAt)), track: tm(run.track),
                      version: run.promptSetVersion, slots: run.slotCount, id: run.id.slice(0, 8) })}
                  </option>)}
                </select>
              </label>
              <Button type="submit">{tm("retestLoadScope")}</Button>
            </form>
          )}
          {retest.issue && <p role="alert" className="text-sm">{tm(retest.issue)}</p>}
          <Link className="text-sm underline underline-offset-4" href={`/dashboard/content/publications/${publicationId}`} prefetch={false}>
            {tm("retestBackPublication")}
          </Link>
        </section>
      )}
      {canWrite && !retest && (
        <Card id="channel-eligibility" className="min-w-0 py-0 shadow-none">
          <RunConfirmForm locale={locale} messages={getMessages(locale).capabilities} channels={result.items} />
        </Card>
      )}
      {(!retest || retest.preset) && <MonitoringRegistration
        brandId={requested} promptSetId={requestedPromptSet} planId={requestedPlanId} initialResult={registration} retestPreset={retest?.preset}
      />}
    </div>
  );
}
