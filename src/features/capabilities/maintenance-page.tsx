import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { parseOfficialSamplingConfig } from "@/lib/ai/official-sampling";
import { requireSession } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/i18n/format";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { currentMaintenanceAccess } from "../maintenance/service";
import { CapabilityEditor } from "./editor";
import { CapabilityRetryButton } from "./retry-button";
import { officialProbeQuote } from "./official-probe";
import { OfficialVerifyButton } from "./official-verify-button";
import { formalRunEligibility } from "./rules";
import { executableOfficialChannels, readMaintenanceCapabilities } from "./service";

export async function generateMetadata() {
  const t = await getTranslator("capabilities");
  return { title: t("maintenanceTitle"), robots: { index: false, follow: false } };
}

export default async function CapabilityMaintenancePage() {
  const { user } = await requireSession();
  const access = await currentMaintenanceAccess("capabilities.manage");
  const t = await getTranslator("capabilities");
  const locale = await getLocale();
  const result = access.status === "allowed" ? await readMaintenanceCapabilities() : null;
  const config = access.status === "allowed" ? parseOfficialSamplingConfig(process.env) : null;
  const now = new Date();
  const readyIds = new Set(executableOfficialChannels(result?.items ?? [], now.toISOString()).map((item) => item.channelId));
  const quoteFor = (model: string) => config?.success ? officialProbeQuote(config.data, model) : null;
  const messages = getMessages(locale).capabilities;

  return (
    <div className="space-y-7">
      <div>
        <ShieldCheck className="mb-4 size-7 text-primary" aria-hidden="true" />
        <h1 className="text-2xl font-semibold tracking-tight">{t("maintenanceTitle")}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-7 text-muted-foreground">{t("maintenanceDescription")}</p>
      </div>
      {access.status !== "allowed" ? (
        <section role={access.status === "unavailable" ? "alert" : "status"} className="rounded-xl border bg-card p-5">
          <p className="font-medium">{t(access.status === "unavailable" ? "SERVICE_UNAVAILABLE" : "FORBIDDEN")}</p>
          {access.status === "unavailable" && (
            <div className="mt-3"><CapabilityRetryButton label={t("retry")} /></div>
          )}
          <p className="mt-2 break-all text-xs text-muted-foreground">{t("trace", { id: access.traceId })}</p>
        </section>
      ) : !result || !result.items ? (
        <section role="alert" className="space-y-2 rounded-xl border bg-card p-5 text-sm">
          <p>{t("SERVICE_UNAVAILABLE")}</p>
          <CapabilityRetryButton label={t("retry")} />
          <p className="break-all text-muted-foreground">{t("trace", { id: result?.traceId ?? access.traceId })}</p>
        </section>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("privacy")}</p>
          {result.items.length === 0 && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
          <div className="grid gap-3">
            {result.items.map((item) => {
              const eligible = formalRunEligibility(item, now.toISOString());
              const expiring = eligible === "eligible" && item.expiresAt
                && Date.parse(item.expiresAt) - now.getTime() < 7 * 86_400_000;
              const matchesOfficial = config?.success && item.kind === "model_api" && item.productEntry === config.data.productEntry;
              const quote = matchesOfficial && item.searchRequired === 0 && item.status !== "disabled" ? quoteFor(item.modelVersion) : null;
              return (
                <article key={item.channelId} className="min-w-0 space-y-2 rounded-xl border bg-card p-5 text-sm">
                  <h2 className="font-medium wrap-anywhere">{item.displayName}</h2>
                  <p className="text-muted-foreground">{item.kind === "consumer_ui" ? t("manualConsumerTrack")
                    : readyIds.has(item.channelId) ? t("officialExecution") : t(item.kind)} · {t(eligible)} · v{item.version}</p>
                  {item.expiresAt && <p>{t("expiresAt")} <time dateTime={item.expiresAt}>{formatDateTime(locale, new Date(item.expiresAt))}</time>
                    {expiring ? ` · ${t("expiringSoon")}` : null}</p>}
                  {item.kind === "model_api" && <p className="wrap-anywhere">
                    {item.modelVersion} · {item.nativeSearch
                      ? <>{item.nativeSearch.tool} ({item.nativeSearch.version})
                        {item.nativeSearch.sources?.length ? <> · {t("sourcesList", { sources: item.nativeSearch.sources.join(", ") })}</> : null}
                        {" · "}{t("autoVerified")}
                        {item.nativeSearch.forced ? <> · {t("forceVerified")}</> : <> · {t("forceUnsupportedShort")}</>}
                        {item.nativeSearch.includeSources && <> · {t("sourcesVerified")}</>}</>
                      : t("textOnly")} · {t(`citation_${item.citationCapability}`)}
                  </p>}
                  {item.kind === "model_api" && item.searchPricing && (
                    <p className="wrap-anywhere text-muted-foreground">
                      {t("searchPricingSummary", {
                        version: item.searchPricing.priceVersion,
                        mode: t(`billingMode_${item.searchPricing.billingMode}`),
                        unit: `${item.searchPricing.currency} ${item.searchPricing.unitMinor}`,
                        retrieval: item.searchPricing.retrievalIncluded ? t("retrievalIncludedShort") : t("retrievalExtraShort", { amount: `${item.searchPricing.currency} ${item.searchPricing.retrievalMinorPerCall ?? 0}` }),
                        calls: item.searchPricing.maxToolCalls == null ? t("unboundedShort") : String(item.searchPricing.maxToolCalls),
                        units: item.searchPricing.maxBilledUnitsPerRequest == null ? t("unboundedShort") : String(item.searchPricing.maxBilledUnitsPerRequest),
                      })}
                    </p>
                  )}
                  <p className="wrap-anywhere text-muted-foreground">{t("sop")}: {item.sopSummary}</p>
                  <p className="wrap-anywhere text-muted-foreground">{t("limits")}: {item.limitsSummary}</p>
                  {quote ? <OfficialVerifyButton input={{
                    actorId: user.id, channelId: item.channelId, expectedVersion: item.version, model: item.modelVersion, ...quote,
                  }} locale={locale} messages={messages} /> : matchesOfficial && item.searchRequired === 1
                    ? <p className="text-muted-foreground">{t("officialProbeSearchRequired")}</p> : null}
                </article>
              );
            })}
          </div>
          <section aria-labelledby="official-setup-heading" className="space-y-3 rounded-xl border bg-card p-5">
            <h2 id="official-setup-heading" className="font-medium">{t("officialProbeHeading")}</h2>
            <p className="text-sm text-muted-foreground">{t("officialProbeDescription")}</p>
            {config?.success ? Object.keys(config.data.priceTable.models).map((model) => {
              const existing = result.items.find((item) => item.kind === "model_api"
                && item.productEntry === config.data.productEntry && item.modelVersion === model && item.searchRequired === 0);
              const quote = quoteFor(model);
              if (existing) return null;
              return <div key={model} className="space-y-2 border-t pt-3">
                <p className="text-sm font-medium wrap-anywhere">{model}</p>
                {quote ? <OfficialVerifyButton input={{
                  actorId: user.id, channelId: null, expectedVersion: null, model, ...quote,
                }} locale={locale} messages={messages} /> : <p className="text-sm">{t("OFFICIAL_PROBE_UNAVAILABLE")}</p>}
              </div>;
            }) : <p className="text-sm">{t("officialProbeNotConfigured")}</p>}
          </section>
          <section aria-labelledby="record-heading" className="rounded-xl border bg-card p-5">
            <h2 id="record-heading" className="mb-4 font-medium">{t("recordHeading")}</h2>
            <CapabilityEditor
              actorId={user.id}
              locale={locale}
              messages={messages}
              channels={result.items}
            />
          </section>
        </>
      )}
      <Button asChild variant="outline" className="h-auto min-h-10 whitespace-normal py-2">
        <Link href="/dashboard/maintenance"><ArrowLeft aria-hidden="true" />{t("backMaintenance")}</Link>
      </Button>
    </div>
  );
}
