import "server-only";

import Link from "next/link";
import { headers } from "next/headers";
import { formatDateTime } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import { getTranslator } from "@/lib/i18n/server";
import { brandIntakeOrigin } from "@/features/brands/intake";
import { ApplyMockChannelsButton } from "@/features/functional-mock/channel-button";
import { mockVendorId } from "@/features/functional-mock/channels";
import { CapabilityRetryButton } from "./retry-button";
import { executableOfficialChannels, readUserCapabilities } from "./service";

export async function MonitoringCapabilityPanel({ locale, brandId, capabilities }: {
  locale: Locale;
  brandId?: string;
  capabilities?: Awaited<ReturnType<typeof readUserCapabilities>>;
}) {
  const [t, result, intake] = await Promise.all([
    getTranslator("capabilities"),
    capabilities ?? readUserCapabilities(),
    headers().then((value) => brandIntakeOrigin(value)),
  ]);
  if (!result.items) {
    return (
      <div role="alert" className="space-y-2 text-sm">
        <p>{t("SERVICE_UNAVAILABLE")}</p>
        <CapabilityRetryButton label={t("retry")} />
        <p className="break-all text-muted-foreground">{t("trace", { id: result.traceId })}</p>
      </div>
    );
  }

  const formal = result.items.filter((item) => item.eligibility === "eligible");
  const official = new Set(executableOfficialChannels(formal).map((item) => item.channelId));
  const mockFormal = formal.filter((item) => item.vendorId === mockVendorId);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">{official.size > 0 ? t("officialChannelCount", { count: official.size }) : t(intake?.mode === "mock" && mockFormal.length ? "mockChannels" : "noneOfficial")}</p>
      {intake?.mode === "mock" && (
        <ApplyMockChannelsButton
          label={t("applyMockChannels")}
          pendingLabel={t("mockChannelsPending")}
          doneLabel={t("mockChannelsDone")}
          failedLabel={t("mockChannelsFailed")}
        />
      )}
      {result.items.length === 0 && <p className="text-muted-foreground">{t("empty")}</p>}
      <div className="grid min-w-0 gap-3">
        {result.items.map((item) => (
          <article key={item.channelId} className="min-w-0 space-y-2 rounded-lg border p-3">
            <h3 className="font-medium wrap-anywhere">{item.displayName}</h3>
            <p className="text-muted-foreground">
              {item.kind === "consumer_ui" ? t("manualConsumerTrack")
                : item.kind === "model_api" && official.has(item.channelId) ? t("officialExecution")
                  : t(item.kind)} · {t(item.eligibility)}
              {item.kind === "model_api" && item.eligibility === "eligible" && !official.has(item.channelId) && item.vendorId !== mockVendorId
                ? ` · ${t("officialNotConnected")}` : null}
            </p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt>{t("vendor")}</dt><dd className="wrap-anywhere">{item.vendorId}</dd>
              <dt>{t("productEntry")}</dt><dd className="wrap-anywhere">{item.productEntry}</dd>
              <dt>{t("modelVersion")}</dt><dd className="wrap-anywhere">{item.modelVersion}</dd>
              {item.kind === "model_api" && <>
                <dt>{t("nativeVerification")}</dt>
                <dd className="wrap-anywhere">{item.nativeSearch
                  ? <>{item.nativeSearch.tool} ({item.nativeSearch.version})
                    {item.nativeSearch.sources?.length ? <> · {t("sourcesList", { sources: item.nativeSearch.sources.join(", ") })}</> : null}
                    {" · "}{t("autoVerified")}
                    {item.nativeSearch.forced ? <> · {t("forceVerified")}</> : <> · {t("forceUnsupportedShort")}</>}
                    {item.nativeSearch.includeSources && <> · {t("sourcesVerified")}</>}</>
                  : t("textOnly")}</dd>
                <dt>{t("citation")}</dt><dd>{t(`citation_${item.citationCapability}`)}</dd>
                {item.searchPricing && <>
                  <dt>{t("searchPricingHeading")}</dt>
                  <dd className="wrap-anywhere">{t("searchPricingSummary", {
                    version: item.searchPricing.priceVersion,
                    mode: t(`billingMode_${item.searchPricing.billingMode}`),
                    unit: `${item.searchPricing.currency} ${item.searchPricing.unitMinor}`,
                    retrieval: item.searchPricing.retrievalIncluded ? t("retrievalIncludedShort") : t("retrievalExtraShort", { amount: `${item.searchPricing.currency} ${item.searchPricing.retrievalMinorPerCall ?? 0}` }),
                    calls: item.searchPricing.maxToolCalls == null ? t("unboundedShort") : String(item.searchPricing.maxToolCalls),
                    units: item.searchPricing.maxBilledUnitsPerRequest == null ? t("unboundedShort") : String(item.searchPricing.maxBilledUnitsPerRequest),
                  })}</dd>
                </>}
              </>}
              <dt>{t("limits")}</dt><dd className="wrap-anywhere">{item.limitsSummary}</dd>
              {item.verifiedAt && <>
                <dt>{t("verifiedAt")}</dt>
                <dd><time dateTime={item.verifiedAt}>{formatDateTime(locale, new Date(item.verifiedAt))}</time></dd>
              </>}
              {item.expiresAt && <>
                <dt>{t("expiresAt")}</dt>
                <dd><time dateTime={item.expiresAt}>{formatDateTime(locale, new Date(item.expiresAt))}</time></dd>
              </>}
            </dl>
          </article>
        ))}
      </div>
      <p>
        <Link
          href={brandId ? `/dashboard/monitoring/new?brandId=${encodeURIComponent(brandId)}` : "/dashboard/monitoring/new"}
          prefetch={false}
          className="underline underline-offset-4"
        >
          {t("runConfirm")}
        </Link>
      </p>
    </div>
  );
}
