"use client";

import { matchesProtocol, searchBlocker, type NativeSearch } from "@/lib/ai/native-search";
import { searchPricingBlocker, type SearchToolPricing } from "@/lib/ai/search-pricing";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import { createOperationId } from "@/lib/operation-id";
import { planRegistrationMessages, type PlanRegistrationError, type PreviewSnapshot } from "./contracts";
import { formatMinorUnits } from "./format";
import type { SamplingProtocolView } from "./protocol-contracts";
import type { SearchCostPreviewItem } from "./commands";
import type { PlanRegistrationPreset } from "./service";
import type { RetestRegistrationPreset } from "./retest-registration";

type Copy = Messages["monitoring"];
type SetOption = { id: string; version: number; region: string; language: string; questionCount: number; naturalCount: number };
type ProtocolOption = Pick<SamplingProtocolView,
  "id" | "protocolId" | "version" | "targetRegion" | "timezone" | "newSessionRequired" | "searchRequired" | "searchPolicy">;
type ChannelOption = {
  nativeSearch?: NativeSearch | null;
  searchPricing?: SearchToolPricing | null;
  pricingConflict?: boolean;
  modelVersion: string;
  searchRequired: number;
  channelId: string;
  kind: "model_api" | "consumer_ui" | "custom_pipeline";
  displayName: string;
  eligibility: string;
  version: number;
};
type GrantOption = { version: number; currency: string; countLimit: number; budgetMinor: number; reserved: number; committedMinor: number } | null;
type RecentRun = {
  id: string; track: "model_api" | "consumer_ui"; questionCount: number; naturalCount: number;
  channelCount: number; repeatCount: number; slotCount: number; createdAt: string;
};

const selectClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const inputClass = "h-10 bg-background";
const actionClass = "h-auto min-h-10 max-w-full whitespace-normal text-center aria-disabled:opacity-60";

export function RegistrationForm({
  locale, messages, protocolMessages, brandId, brandName, sets, protocols, channels, grant, recent, emailVerified, canWrite = true,
  initialPromptSetId, promptSetMismatch = false, planPreset = null, planError = null, retestPreset = null,
}: {
  locale: Locale;
  messages: Copy;
  protocolMessages: Messages["samplingProtocols"];
  brandId: string;
  brandName: string;
  sets: SetOption[];
  protocols: ProtocolOption[];
  channels: ChannelOption[];
  grant: GrantOption;
  recent: RecentRun[];
  emailVerified: boolean;
  canWrite?: boolean;
  initialPromptSetId?: string | null;
  promptSetMismatch?: boolean;
  planPreset?: PlanRegistrationPreset | null;
  planError?: PlanRegistrationError | null;
  retestPreset?: RetestRegistrationPreset | null;
}) {
  const t = createTranslator(locale, messages);
  const tp = createTranslator(locale, protocolMessages);
  const router = useRouter();
  const planBlocked = Boolean(planError);
  const planWindow = planPreset?.window;
  const frozenPlanWindow = Boolean(planWindow);
  const resolvedInitialSetId = planBlocked || promptSetMismatch
    ? ""
    : (initialPromptSetId && sets.some((item) => item.id === initialPromptSetId)
      ? initialPromptSetId
      : (sets[0]?.id ?? ""));
  const [setId, setSetId] = useState(resolvedInitialSetId);
  const [protocolVersionId, setProtocolVersionId] = useState(retestPreset?.protocol.id ?? "");
  const [track, setTrack] = useState<"model_api" | "consumer_ui">(retestPreset?.track ?? planPreset?.track ?? "model_api");
  const [selected, setSelected] = useState<string[]>(planBlocked ? []
    : (retestPreset?.channels.map((channel) => channel.channelId) ?? planPreset?.channelIds ?? []));
  const [repeats, setRepeats] = useState<number>(retestPreset?.repeats ?? planPreset?.repeats ?? 1);
  const [network, setNetwork] = useState<"on" | "off" | "unknown" | "forced">(
    retestPreset?.searchPolicy === "forced" ? "forced" : retestPreset?.network ?? (track === "model_api" ? "off" : "unknown"),
  );
  const searchPolicy = track === "model_api" ? network === "on" ? "auto" : network === "forced" ? "forced" : "off" : undefined;
  const [currency, setCurrency] = useState((planWindow && planPreset?.currency)
    || grant?.currency || retestPreset?.currency || planPreset?.currency || "CNY");
  const planSlotCount = (sets.find((item) => item.id === resolvedInitialSetId)?.questionCount ?? 0) * repeats;
  const [upper, setUpper] = useState(() => {
    if (planWindow && planSlotCount > 0) return String(Math.floor(planWindow.costMinor / planSlotCount));
    return retestPreset?.upperMinor == null ? "" : String(retestPreset.upperMinor);
  });
  const [preview, setPreview] = useState<{
    snapshot: PreviewSnapshot;
    token: string;
    operationId: string;
    searchCostPreview?: SearchCostPreviewItem[];
  } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const visible = channels.filter((item) => item.kind === track);
  const protocol = protocols.find((item) => item.id === protocolVersionId);

  const chosen = visible.filter((item) => selected.includes(item.channelId));
  const needsSearch = protocol?.searchRequired || chosen.some((item) => item.searchRequired);
  const blocked = protocol && !matchesProtocol(protocol.searchPolicy, searchPolicy) ? "POLICY_MISMATCH"
    : !searchPolicy ? null
    : chosen.some((item) => item.eligibility !== "eligible") ? "CHANNEL_UNVERIFIED"
    : needsSearch && searchPolicy === "off" ? "NETWORK_REQUIRED"
    : searchBlocker(chosen, searchPolicy);
  const ceilingCandidate = track === "model_api" && /^\d+$/.test(upper.trim())
    ? { currency, upperMinor: Number(upper) }
    : null;
  const pricingBlocked = track === "model_api" && searchPolicy && chosen.length > 0
    ? searchPricingBlocker(chosen, searchPolicy, ceilingCandidate)
    : null;
  const pricingBlockedMessage = pricingBlocked
    ? (pricingBlocked.issue === "CEILING_BELOW_TOOL_UPPER"
      ? t("searchPricingBlocked_CEILING_BELOW_TOOL_UPPER", {
        amount: formatMinorUnits(locale, pricingBlocked.extraSearchUpperMinor, currency),
      })
      : t(`searchPricingBlocked_${pricingBlocked.issue}` as keyof Copy))
    : null;

  function edit(update: () => void) {
    update();
    setPreview(null);
    setStatus(null);
  }

  async function submit(action: "preview" | "accept") {
    if (pending || Boolean(blocked) || Boolean(pricingBlocked) || planBlocked) return;
    if (action === "accept" && !preview) return;
    if (action === "preview" && !setId) {
      setStatus(t("promptSetMismatch"));
      return;
    }
    if (action === "preview" && track === "model_api" && !/^\d+$/.test(upper.trim())) {
      setStatus(t("NO_TRUSTED_CEILING"));
      return;
    }
    setPending(true);
    setStatus(null);
    const ceiling = track === "model_api" ? { currency, upperMinor: Number(upper) } : null;
    const body = action === "preview" || !preview ? {
      action: "preview", brandId, track, promptSetId: setId, repeats, requestedNetworkMode: network === "forced" ? "on" : network, searchPolicy,
      ...(protocol && { samplingProtocol: { protocolId: protocol.protocolId, version: protocol.version } }),
      ...(planWindow && { planWindow: {
        planId: planWindow.planId, version: planWindow.version, windowId: planWindow.windowId, slotId: planWindow.slotId,
      } }),
      expectedChannelVersions: retestPreset?.channels ?? chosen.map(({ channelId, version }) => ({ channelId, version })),
      channelIds: selected, ceiling,
    } : { action: "accept", ...preview.snapshot, token: preview.token, operationId: preview.operationId };
    try {
      const response = await fetch("/api/monitoring/runs", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json() as {
        error?: { code?: keyof Copy; message?: string; nextStep?: string; retryable?: boolean; externalCostPossible?: boolean };
        next?: string | null;
        snapshot?: PreviewSnapshot;
        token?: string;
        searchCostPreview?: SearchCostPreviewItem[];
        id?: string;
        replayed?: boolean;
      };
      if (!response.ok) {
        if (payload.next === "refresh-preview" || payload.next === "adjust-scope" || payload.next === "verify-channel") setPreview(null);
        const copy = [payload.error?.message, payload.error?.nextStep].filter(Boolean).join(" ");
        setStatus(copy || t("SERVICE_UNAVAILABLE"));
        return;
      }
      if (payload.snapshot && payload.token) {
        setPreview({
          snapshot: payload.snapshot,
          token: payload.token,
          operationId: createOperationId(),
          searchCostPreview: payload.searchCostPreview,
        });
        setStatus(null);
        return;
      }
      setStatus(payload.replayed ? t("replayed") : t("queued"));
      if (payload.id) router.push(`/dashboard/monitoring/runs/${payload.id}`);
    } catch {
      setStatus(t("SERVICE_UNAVAILABLE"));
    } finally {
      setPending(false);
    }
  }

  const snapshot = preview?.snapshot;
  const payable = snapshot?.ceiling
    ? formatMinorUnits(locale, 0, snapshot.ceiling.currency)
    : formatNumber(locale, 0);
  return (
    <form className="min-w-0 space-y-5" onSubmit={(event) => event.preventDefault()}>
      {planError && (
        <div role="alert" className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm leading-6 [overflow-wrap:anywhere]">
          <p>{t(planRegistrationMessages[planError])}</p>
          <div className="flex flex-wrap gap-3">
            <Link href={`/dashboard/monitoring/plans?brandId=${encodeURIComponent(brandId)}`} prefetch={false} className="underline underline-offset-4">
              {t("backToPlans")}
            </Link>
            <Link href={`/dashboard/monitoring/new?brandId=${encodeURIComponent(brandId)}`} prefetch={false} className="underline underline-offset-4">
              {t("clearPlanParam")}
            </Link>
          </div>
        </div>
      )}
      {!planError && planPreset && (
        <div className="space-y-1.5 rounded-xl border bg-muted/30 px-3.5 py-2.5 text-sm leading-6 [overflow-wrap:anywhere]">
          <p>{t("planPrefillNotice", { id: planPreset.planId.slice(0, 8), version: formatNumber(locale, planPreset.version) })}</p>
          {planWindow && (
            <p>{t("planWindowPrefill", {
              window: planWindow.windowId,
              budget: formatMinorUnits(locale, planWindow.costMinor, planPreset.currency),
            })}</p>
          )}
          {planPreset.missingChannelIds.length > 0 && (
            <p className="text-muted-foreground">{t("planChannelMissing", { channels: planPreset.missingChannelIds.join(", ") })}</p>
          )}
          <div>
            <Link href={`/dashboard/monitoring/plans?brandId=${encodeURIComponent(brandId)}`} prefetch={false} className="underline underline-offset-4">
              {t("backToPlans")}
            </Link>
          </div>
        </div>
      )}
      {retestPreset && <p className="rounded-xl border bg-muted/30 px-3.5 py-2.5 text-sm">{t("retestFrozenNotice", {
        id: retestPreset.runId.slice(0, 8), version: formatNumber(locale, retestPreset.entityVersion),
      })}</p>}
      <fieldset disabled={pending || !canWrite || planBlocked} className="min-w-0 space-y-4">
        {!emailVerified && (
          <p className="rounded-xl border border-dashed bg-muted/20 px-3.5 py-2.5 text-sm leading-6 text-muted-foreground">
            {t("verifyEmail")}
          </p>
        )}
        {promptSetMismatch && !setId && (
          <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-sm leading-6 [overflow-wrap:anywhere]">
            {t("promptSetMismatch")}
          </p>
        )}
        <label className="block min-w-0 space-y-1.5 text-sm">
          <span className="font-medium">{t("promptSet")}</span>
          <select className={selectClass} value={setId} disabled={Boolean(retestPreset) || frozenPlanWindow} onChange={(event) => edit(() => setSetId(event.target.value))}>
            {!setId && (
              <option value="">{t("selectPromptSetPlaceholder")}</option>
            )}
            {sets.map((item) => (
              <option key={item.id} value={item.id}>
                {t("promptVersion", { version: item.version })} · {t("scope", { region: item.region, language: item.language })}
              </option>
            ))}
          </select>
        </label>
        <div className="min-w-0 space-y-1.5 text-sm">
          <label htmlFor="registration-protocol" className="block font-medium">{t("selectProtocol")}</label>
          <select
            id="registration-protocol"
            className={selectClass}
            value={protocol?.id ?? ""}
            disabled={Boolean(retestPreset)}
            aria-describedby={protocol ? "registration-protocol-conditions" : undefined}
            onChange={(event) => edit(() => setProtocolVersionId(event.target.value))}
          >
            <option value="">{t("noProtocolSelected")}</option>
            {protocols.map((item) => (
              <option key={item.id} value={item.id}>
                {t("frozenProtocol", { id: item.protocolId.slice(0, 8), version: formatNumber(locale, item.version) })}
                {" · "}{item.targetRegion}
              </option>
            ))}
          </select>
          {protocol && (
            <p id="registration-protocol-conditions" className="text-muted-foreground [overflow-wrap:anywhere]">
              {tp("regionLine", { region: protocol.targetRegion })} · {tp("timezoneLine", { timezone: protocol.timezone })}
              {" · "}{tp(protocol.newSessionRequired ? "sessionOn" : "sessionOff")}{" "}
              {tp(protocol.searchRequired ? "searchOn" : "searchOff")} · {tp(protocol.searchPolicy ?? "unspecified")}
            </p>
          )}
        </div>
        <fieldset disabled={Boolean(retestPreset) || frozenPlanWindow} className="min-w-0 space-y-2">
          <legend className="text-sm font-medium">{t("track")}</legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {(["model_api", "consumer_ui"] as const).map((item) => (
              <label
                key={item}
                className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border bg-background px-3.5 py-2.5 text-sm transition-colors hover:bg-muted/40 has-checked:border-primary has-checked:bg-primary/5"
              >
                <input
                  type="radio"
                  name="monitoring-track"
                  checked={track === item}
                  onChange={() => edit(() => { setTrack(item); setSelected([]); setNetwork(item === "model_api" ? "off" : "unknown"); })}
                  className="size-4 shrink-0 accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{t(item)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset disabled={Boolean(retestPreset) || frozenPlanWindow} className="min-w-0 space-y-2">
          <legend className="text-sm font-medium">{t("channels")}</legend>
          {visible.length === 0 ? (
            <p className="rounded-xl border border-dashed bg-muted/20 px-4 py-4 text-sm leading-6 text-muted-foreground">{t("noChannel")}</p>
          ) : (
            <div className="space-y-2.5">
              {visible.map((item) => (
                <label
                  key={item.channelId}
                  className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border bg-background p-3.5 text-sm transition-colors hover:bg-muted/40 has-checked:border-primary has-checked:bg-primary/5"
                >
                  <input
                    type="checkbox"
                    className="mt-1 size-4 shrink-0 rounded border-input accent-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    checked={selected.includes(item.channelId)}
                    onChange={(event) => edit(() => setSelected(event.target.checked
                      ? [...selected, item.channelId]
                      : selected.filter((id) => id !== item.channelId)))}
                  />
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="block font-medium [overflow-wrap:anywhere]">{item.displayName}</span>
                    {track === "model_api" && <span className="block text-muted-foreground [overflow-wrap:anywhere]">
                      {item.modelVersion} · v{item.version} · {item.nativeSearch
                        ? <>{item.nativeSearch.tool} ({item.nativeSearch.version})
                          {item.nativeSearch.sources?.length ? ` · sources: ${item.nativeSearch.sources.join(", ")}` : ""}
                          {" · "}{tp("auto")}{item.nativeSearch.forced && <> / {tp("forced")}</>}</>
                        : t("textOnly")}
                    </span>}
                    {track === "model_api" && item.pricingConflict && (
                      <span className="block text-destructive [overflow-wrap:anywhere]">
                        {t("searchPricingBlocked_PRICING_CONFLICT")}
                      </span>
                    )}
                    {track === "model_api" && item.searchPricing && (
                      <span className="block text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                        {t("searchPricingLine", {
                          version: item.searchPricing.priceVersion,
                          mode: t(`searchPricingBilling_${item.searchPricing.billingMode}` as keyof Copy),
                          unit: formatMinorUnits(locale, item.searchPricing.unitMinor, item.searchPricing.currency),
                          calls: item.searchPricing.maxToolCalls == null ? t("searchPricingUnbounded") : formatNumber(locale, item.searchPricing.maxToolCalls),
                          units: item.searchPricing.maxBilledUnitsPerRequest == null ? t("searchPricingUnbounded") : formatNumber(locale, item.searchPricing.maxBilledUnitsPerRequest),
                        })}
                        {" · "}
                        {item.searchPricing.retrievalIncluded
                          ? t("searchPricingRetrievalIncluded")
                          : t("searchPricingRetrievalExtra", {
                            amount: formatMinorUnits(locale, item.searchPricing.retrievalMinorPerCall ?? 0, item.searchPricing.currency),
                          })}
                      </span>
                    )}
                    <span className="block text-muted-foreground">{t(item.eligibility in messages ? item.eligibility as keyof Copy : "CHANNEL_UNVERIFIED")}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label className="min-w-0 space-y-1.5 text-sm">
            <span className="block font-medium">{t("repeats")}</span>
            <Input
              className={inputClass}
              type="number"
              min={1}
              max={3}
              value={repeats}
              disabled={Boolean(retestPreset) || frozenPlanWindow}
              onChange={(event) => edit(() => setRepeats(Number(event.target.value)))}
            />
          </label>
          <label className="min-w-0 space-y-1.5 text-sm">
            <span className="block font-medium">{track === "model_api" ? tp("policy") : t("network")}</span>
            <select className={selectClass} value={network} disabled={Boolean(retestPreset)} onChange={(event) => edit(() => setNetwork(event.target.value as typeof network))}>
              <option value="on">{track === "model_api" ? tp("auto") : t("networkOn")}</option>
              {track === "model_api" && <option value="forced">{tp("forced")}</option>}
              <option value="off">{track === "model_api" ? tp("off") : t("networkOff")}</option>
              {(track === "consumer_ui" || network === "unknown") && <option value="unknown">{t("networkUnknown")}</option>}
            </select>
          </label>
        </div>
        <div className="space-y-2 text-sm" aria-live="polite">
          {searchPolicy && <p>{tp(searchPolicy)} · {tp(needsSearch ? "searchOn" : "searchOff")}</p>}
          {blocked && <p role="alert" className="text-destructive">{t(blocked)}</p>}
          {!blocked && pricingBlockedMessage && <p role="alert" className="text-destructive">{pricingBlockedMessage}</p>}
        </div>
        {track === "model_api" && (
          <fieldset className="grid min-w-0 gap-3 rounded-xl border bg-muted/20 p-4 sm:grid-cols-2">
            <legend className="px-1 text-sm font-medium">{t("ceiling")}</legend>
            <label className="min-w-0 space-y-1.5 text-sm">
              <span className="block font-medium">{t("currency")}</span>
              <Input
                className={`${inputClass} uppercase`}
                maxLength={3}
                value={currency}
                readOnly={frozenPlanWindow}
                onChange={(event) => edit(() => setCurrency(event.target.value.toUpperCase()))}
              />
            </label>
            <label className="min-w-0 space-y-1.5 text-sm">
              <span className="block font-medium">{t("upperMinor")}</span>
              <Input
                className={inputClass}
                inputMode="numeric"
                value={upper}
                onChange={(event) => edit(() => setUpper(event.target.value))}
              />
            </label>
            {grant && (
              <p className="text-sm leading-6 text-muted-foreground tabular-nums sm:col-span-2">
                {t("grantLine", {
                  version: grant.version,
                  reserved: formatNumber(locale, grant.reserved),
                  limit: formatNumber(locale, grant.countLimit),
                  budget: formatMinorUnits(locale, grant.budgetMinor, grant.currency),
                })}
              </p>
            )}
          </fieldset>
        )}
      </fieldset>
      {snapshot && (
        <div className="min-w-0 space-y-2 rounded-xl border bg-muted/30 p-4 text-sm leading-6 sm:p-5">
          <p className="font-medium [overflow-wrap:anywhere]">{t("previewBrand", { name: brandName })}</p>
          <p>{t("previewScope", {
            version: formatNumber(locale, snapshot.promptSetVersion),
            region: snapshot.region,
            language: snapshot.language,
          })}</p>
          {snapshot.samplingProtocol && (
            <p className="[overflow-wrap:anywhere]">{t("frozenProtocol", {
              id: snapshot.samplingProtocol.protocolId,
              version: formatNumber(locale, snapshot.samplingProtocol.version),
            })}</p>
          )}
          <ul className="space-y-1">
            {snapshot.channels.map((channel) => (
              <li key={channel.channelId} className="[overflow-wrap:anywhere]">{t("previewChannel", {
                name: channels.find((item) => item.channelId === channel.channelId)?.displayName ?? channel.channelId,
                version: formatNumber(locale, channel.version),
              })}</li>
            ))}
          </ul>
          {snapshot.searchPolicy && <p>{tp(snapshot.searchPolicy)} · {tp(needsSearch ? "searchOn" : "searchOff")}</p>}
          <p>{t("previewMode", {
            track: t(snapshot.track),
            mode: t(snapshot.requestedNetworkMode === "on" ? "networkOn" : snapshot.requestedNetworkMode === "off" ? "networkOff" : "networkUnknown"),
            repeats: formatNumber(locale, snapshot.repeats),
          })}</p>
          <p className="tabular-nums">{t("previewSummary", {
            questions: formatNumber(locale, snapshot.questionCount),
            natural: formatNumber(locale, snapshot.naturalCount),
            channels: formatNumber(locale, snapshot.channels.length),
            repeats: formatNumber(locale, snapshot.repeats),
            slots: formatNumber(locale, snapshot.questionCount * snapshot.channels.length * snapshot.repeats),
          })}</p>
          <p className="text-muted-foreground">{t("recheckNote")}</p>
          <div className="space-y-1 border-t pt-2 tabular-nums">
            <p>{t("customerPayable", { amount: payable })}</p>
            {snapshot.ceiling ? (
              <>
                <p>{t("trustedCeiling", { amount: formatMinorUnits(locale, snapshot.ceiling.upperMinor, snapshot.ceiling.currency) })}</p>
                {preview?.searchCostPreview?.filter((item) => item.billingMode !== null).map((item) => (
                  <div key={`${item.channelId}:${item.version}`} className="space-y-0.5 text-muted-foreground [overflow-wrap:anywhere]">
                    <p>{t("searchPricingLine", {
                      version: item.priceVersion ?? "-",
                      mode: t(`searchPricingBilling_${item.billingMode}` as keyof Copy),
                      unit: item.currency ? formatMinorUnits(locale, item.unitMinor, item.currency) : formatNumber(locale, item.unitMinor),
                      calls: item.maxToolCalls == null ? t("searchPricingUnbounded") : formatNumber(locale, item.maxToolCalls),
                      units: item.maxBilledUnits == null ? t("searchPricingUnbounded") : formatNumber(locale, item.maxBilledUnits),
                    })}</p>
                    <p>{item.retrievalIncluded
                      ? t("searchPricingRetrievalIncluded")
                      : t("searchPricingRetrievalExtra", {
                        amount: item.currency ? formatMinorUnits(locale, item.retrievalMinorPerCall, item.currency) : formatNumber(locale, item.retrievalMinorPerCall),
                      })}{" · "}{t("searchPricingNoDoubleCount")}</p>
                    <p>{t("searchPricingExtraUpper", {
                      amount: item.currency ? formatMinorUnits(locale, item.extraSearchUpperMinor, item.currency) : formatNumber(locale, item.extraSearchUpperMinor),
                    })}</p>
                  </div>
                ))}
                <p>{t("estimateHigh", { amount: formatMinorUnits(locale, snapshot.ceiling.upperMinor * snapshot.questionCount * snapshot.channels.length * snapshot.repeats, snapshot.ceiling.currency) })}</p>
                <p>{t("estimateLow")}</p>
                <p>{t("actualUnknown")}</p>
                {snapshot.grantVersion === null && (
                  <p className="text-muted-foreground">{t("previewQuotaNotice")}</p>
                )}
              </>
            ) : <p>{t("notCharged")}</p>}
          </div>
        </div>
      )}
      {status && (
        <p role="status" className="rounded-xl border bg-muted/30 px-3.5 py-2.5 text-sm leading-6 [overflow-wrap:anywhere]">
          {status}
        </p>
      )}
      {!canWrite ? (
        <p className="rounded-xl border border-dashed bg-muted/20 px-3.5 py-2.5 text-sm leading-6 text-muted-foreground">
          {t("readOnlyNotice")}
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className={actionClass}
            disabled={pending || Boolean(blocked) || Boolean(pricingBlocked) || planBlocked || !setId || selected.length === 0}
            aria-disabled={pending || Boolean(blocked) || Boolean(pricingBlocked) || planBlocked || !setId || selected.length === 0}
            onClick={() => void submit("preview")}
          >
            {t("preview")}
          </Button>
          <Button
            type="button"
            className={actionClass}
            disabled={pending || Boolean(blocked) || Boolean(pricingBlocked) || planBlocked || !preview}
            aria-disabled={pending || Boolean(blocked) || Boolean(pricingBlocked) || planBlocked || !preview}
            onClick={() => void submit("accept")}
          >
            {t("accept")}
          </Button>
        </div>
      )}
      <section className="min-w-0 space-y-3 border-t pt-4" aria-labelledby="recent-runs">
        <h3 id="recent-runs" className="text-sm font-semibold">{t("recent")}</h3>
        {recent.length === 0 ? (
          <p className="rounded-xl border border-dashed bg-muted/20 px-4 py-4 text-sm leading-6 text-muted-foreground">{t("emptyRecent")}</p>
        ) : (
          <ul className="space-y-2.5 text-sm">
            {recent.map((item) => (
              <li key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-3.5">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium">{t(item.track)}</p>
                  <p className="text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                    {t("previewSummary", {
                      questions: formatNumber(locale, item.questionCount),
                      natural: formatNumber(locale, item.naturalCount),
                      channels: formatNumber(locale, item.channelCount),
                      repeats: formatNumber(locale, item.repeatCount),
                      slots: formatNumber(locale, item.slotCount),
                    })}
                  </p>
                </div>
                <Button asChild size="sm" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal text-center">
                  <Link href={`/dashboard/monitoring/runs/${item.id}`} prefetch={false}>
                    {t("openRun", { id: item.id.slice(0, 8) })}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </form>
  );
}
