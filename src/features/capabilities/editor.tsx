"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import { createOperationId } from "@/lib/operation-id";
import { capabilityChangeSchema, channelKinds, capabilityStatuses, capabilityReasons, citationCapabilities } from "./contracts";
import { searchBillingModes, type SearchToolPricing } from "@/lib/ai/search-pricing";

type Snapshot = {
  channelId: string;
  vendorId: string;
  kind: string;
  version: number;
  status: string;
  displayName: string;
  productEntry: string;
  mode: string;
  modelVersion: string;
  availability: string;
  searchRequired: 0 | 1;
  citationCapability: string;
  regionTarget: string;
  regionActual: string;
  limitsSummary: string;
  sopSummary: string;
  verifiedAt: string | null;
  expiresAt: string | null;
  publicVisible: 0 | 1;
  searchPricing?: SearchToolPricing | null;
};

export function CapabilityEditor({
  actorId, locale, messages, channels,
}: {
  actorId: string;
  locale: Locale;
  messages: Messages["capabilities"];
  channels: Snapshot[];
}) {
  const t = createTranslator(locale, messages);
  const router = useRouter();
  const [channelId, setChannelId] = useState("");
  const [tool, setTool] = useState("");
  const [toolSources, setToolSources] = useState("");
  const [kind, setKind] = useState("model_api");
  const [billingMode, setBillingMode] = useState("");
  const [retrievalIncluded, setRetrievalIncluded] = useState(true);
  const [status, setStatus] = useState("candidate");
  const [feedback, setFeedback] = useState<"recorded" | "recordFailed" | "error" | null>(null);
  const [error, setError] = useState("");
  const selected = channels.find((item) => item.channelId === channelId);
  const selectedPricing = selected?.searchPricing ?? null;

  function parseOptionalInt(value: FormDataEntryValue | null) {
    const text = String(value ?? "").trim();
    if (!text) return null;
    if (!/^\d+$/.test(text)) return Number.NaN;
    return Number(text);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFeedback(null);
    setError("");
    const data = new FormData(event.currentTarget);
    const chosenBillingMode = String(data.get("billingMode") ?? "").trim();
    const chosenKind = String(data.get("kind") ?? "");
    const searchPricingPayload = chosenKind === "model_api" && chosenBillingMode
      ? {
        priceVersion: String(data.get("priceVersion") ?? "").trim(),
        currency: String(data.get("pricingCurrency") ?? "").trim().toUpperCase(),
        billingMode: chosenBillingMode,
        unitMinor: parseOptionalInt(data.get("unitMinor")) ?? Number.NaN,
        retrievalIncluded: data.has("retrievalIncluded"),
        retrievalMinorPerCall: data.has("retrievalIncluded") ? 0 : (parseOptionalInt(data.get("retrievalMinorPerCall")) ?? 0),
        maxToolCalls: parseOptionalInt(data.get("maxToolCalls")),
        maxBilledUnitsPerRequest: parseOptionalInt(data.get("maxBilledUnitsPerRequest")),
      }
      : undefined;
    const selectedTool = String(data.get("tool") ?? "").trim();
    const rawSources = String(data.get("toolSources") ?? "").trim();
    const parsedSources = selectedTool === "web_search" && rawSources.length > 0
      ? rawSources.split(/[,，\s]+/).filter(Boolean)
      : undefined;
    const payload = {
      action: "record" as const,
      actorId,
      operationId: createOperationId(),
      expectedVersion: selected ? selected.version : null,
      channelId: selected?.channelId ?? null,
      vendorId: String(data.get("vendorId") ?? ""),
      kind: chosenKind,
      reason: String(data.get("reason") ?? ""),
      status: String(data.get("status") ?? ""),
      displayName: String(data.get("displayName") ?? ""),
      productEntry: String(data.get("productEntry") ?? ""),
      mode: String(data.get("mode") ?? ""),
      modelVersion: String(data.get("modelVersion") ?? ""),
      ...(selectedTool && { nativeSearch: {
        tool: selectedTool,
        version: data.get("toolVersion"),
        forced: selectedTool === "web_search" ? data.has("forced") : false,
        includeSources: selectedTool === "web_search" ? data.has("includeSources") : false,
        ...(parsedSources && parsedSources.length > 0 ? { sources: parsedSources } : {}),
      } }),
      ...(searchPricingPayload && { searchPricing: searchPricingPayload }),
      availability: String(data.get("availability") ?? ""),
      searchRequired: data.get("searchRequired") === "1" ? 1 : 0,
      citationCapability: String(data.get("citationCapability") ?? ""),
      regionTarget: String(data.get("regionTarget") ?? ""),
      regionActual: String(data.get("regionActual") ?? ""),
      limitsSummary: String(data.get("limitsSummary") ?? ""),
      sopSummary: String(data.get("sopSummary") ?? ""),
      verifiedAt: status === "verified" ? new Date().toISOString() : null,
      expiresAt: null,
      publicVisible: data.get("publicVisible") === "1" && status === "verified" ? 1 : 0,
    };
    const parsed = capabilityChangeSchema.safeParse(payload);
    if (!parsed.success) {
      setFeedback("error");
      setError(t("INVALID_INPUT"));
      return;
    }
    try {
      const response = await fetch("/api/maintenance/capabilities", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) {
        setFeedback("recordFailed");
        setError(body.error?.message ?? t("recordFailed"));
        return;
      }
      setFeedback("recorded");
      router.refresh();
    } catch {
      setFeedback("recordFailed");
      setError(t("SERVICE_UNAVAILABLE"));
    }
  }

  const field = (name: string, label: string, defaultValue = "", multiline = false) => (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={name}>{label}</Label>
      {multiline ? (
        <textarea id={name} name={name} defaultValue={defaultValue} required
          className="min-h-20 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm" />
      ) : (
        <Input id={name} name={name} defaultValue={defaultValue} required
          onChange={["productEntry", "mode", "modelVersion"].includes(name) ? () => { setTool(""); setToolSources(""); } : undefined} />
      )}
    </div>
  );

  return (
    <form key={channelId || "new"} onSubmit={submit} className="grid min-w-0 gap-3">
      <div className="min-w-0 space-y-1">
        <Label htmlFor="channel">{t("existingChannel")}</Label>
        <select id="channel" className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-sm"
          value={channelId} onChange={(event) => {
            const nextId = event.target.value;
            const next = channels.find((item) => item.channelId === nextId);
            setChannelId(nextId);
            setTool("");
            setToolSources("");
            setKind(next?.kind ?? "model_api");
            setBillingMode(next?.searchPricing?.billingMode ?? "");
            setRetrievalIncluded(next?.searchPricing?.retrievalIncluded ?? true);
          }}>
          <option value="">{t("newChannel")}</option>
          {channels.map((item) => (
            <option key={item.channelId} value={item.channelId}>{item.displayName} · v{item.version}</option>
          ))}
        </select>
      </div>
      {field("vendorId", t("vendor"), selected?.vendorId ?? "")}
      <div className="min-w-0 space-y-1">
        <Label htmlFor="kind">{t("kind")}</Label>
        <select id="kind" name="kind" value={kind} onChange={(event) => {
          setKind(event.target.value);
          if (event.target.value !== "model_api") setBillingMode("");
        }}
          className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
          {channelKinds.map((item) => <option key={item} value={item}>{t(item)}</option>)}
        </select>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="status">{t("status")}</Label>
          <select id="status" name="status" value={status} onChange={(event) => setStatus(event.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
            {capabilityStatuses.map((item) => <option key={item} value={item}>{t(item)}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="reason">{t("reason")}</Label>
          <select id="reason" name="reason" defaultValue={selected ? "verification" : "initial-record"}
            className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
            {capabilityReasons.map((item) => <option key={item} value={item}>{t(item)}</option>)}
          </select>
        </div>
      </div>
      {field("displayName", t("displayName"), selected?.displayName ?? "")}
      {field("productEntry", t("productEntry"), selected?.productEntry ?? "")}
      {field("mode", t("mode"), selected?.mode ?? "")}
      {field("modelVersion", t("modelVersion"), selected?.modelVersion ?? "unknown")}
      <fieldset className="grid min-w-0 gap-3 rounded-lg border p-3 text-sm">
        <legend>{t("nativeVerification")}</legend>
        <p className="text-muted-foreground">{t("nativeHint")}</p>
        <select name="tool" value={tool} onChange={(event) => {
          setTool(event.target.value);
          setToolSources("");
        }} aria-label={t("nativeVerification")} className="min-w-0 rounded-md border bg-background p-2">
          <option value="">{t("textOnly")}</option>
          <option value="web_search">web_search</option>
          <option value="deepseek_web_search">deepseek_web_search</option>
        </select>
        {tool && (
          <div key={tool} className="min-w-0 space-y-1">
            <Label htmlFor="toolVersion">{t("toolVersion")}</Label>
            <Input id="toolVersion" name="toolVersion" maxLength={80} required />
          </div>
        )}
        {tool === "web_search" && (
          <>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="toolSources">{t("toolSources")}</Label>
              <Input
                id="toolSources"
                name="toolSources"
                value={toolSources}
                onChange={(event) => setToolSources(event.target.value)}
                placeholder={t("toolSourcesPlaceholder")}
              />
              <p className="text-xs text-muted-foreground">{t("toolSourcesHint")}</p>
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" name="forced" /> {t("forceVerified")}</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="includeSources" /> {t("sourcesVerified")}</label>
          </>
        )}
        {tool === "deepseek_web_search" && (
          <p role="note" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
            {t("deepseekPolicyRestriction")}
          </p>
        )}
      </fieldset>
      {kind === "model_api" && (
        <fieldset className="grid min-w-0 gap-3 rounded-lg border p-3 text-sm">
          <legend>{t("searchPricingHeading")}</legend>
          <p className="text-muted-foreground">{t("searchPricingHint")}</p>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="billingMode">{t("billingMode")}</Label>
            <select
              id="billingMode"
              name="billingMode"
              value={billingMode}
              onChange={(event) => setBillingMode(event.target.value)}
              className="h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm"
            >
              <option value="">{t("searchPricingNone")}</option>
              {searchBillingModes.map((mode) => (
                <option key={mode} value={mode}>{t(`billingMode_${mode}`)}</option>
              ))}
            </select>
          </div>
          {billingMode && (
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="priceVersion">{t("priceVersion")}</Label>
                <Input id="priceVersion" name="priceVersion" maxLength={80} defaultValue={selectedPricing?.priceVersion ?? "v1"} required />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="pricingCurrency">{t("pricingCurrency")}</Label>
                <Input id="pricingCurrency" name="pricingCurrency" maxLength={3} className="uppercase" defaultValue={selectedPricing?.currency ?? "CNY"} required />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="unitMinor">{t("unitMinor")}</Label>
                <Input id="unitMinor" name="unitMinor" inputMode="numeric" defaultValue={String(selectedPricing?.unitMinor ?? 0)} required />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="maxToolCalls">{t("maxToolCalls")}</Label>
                <Input id="maxToolCalls" name="maxToolCalls" inputMode="numeric" defaultValue={selectedPricing?.maxToolCalls == null ? "" : String(selectedPricing.maxToolCalls)} />
              </div>
              {billingMode === "per_query" && (
                <div className="min-w-0 space-y-1 sm:col-span-2">
                  <Label htmlFor="maxBilledUnitsPerRequest">{t("maxBilledUnitsPerRequest")}</Label>
                  <Input
                    id="maxBilledUnitsPerRequest"
                    name="maxBilledUnitsPerRequest"
                    inputMode="numeric"
                    defaultValue={selectedPricing?.maxBilledUnitsPerRequest == null ? "" : String(selectedPricing.maxBilledUnitsPerRequest)}
                  />
                </div>
              )}
              <label className="flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  name="retrievalIncluded"
                  checked={retrievalIncluded}
                  onChange={(event) => setRetrievalIncluded(event.target.checked)}
                />
                {t("retrievalIncluded")}
              </label>
              {!retrievalIncluded && (
                <div className="min-w-0 space-y-1 sm:col-span-2">
                  <Label htmlFor="retrievalMinorPerCall">{t("retrievalMinorPerCall")}</Label>
                  <Input
                    id="retrievalMinorPerCall"
                    name="retrievalMinorPerCall"
                    inputMode="numeric"
                    defaultValue={String(selectedPricing?.retrievalMinorPerCall ?? 0)}
                    required
                  />
                </div>
              )}
            </div>
          )}
        </fieldset>
      )}
      {field("availability", t("availability"), selected?.availability ?? "")}
      {field("regionTarget", t("regionTarget"), selected?.regionTarget ?? "")}
      {field("regionActual", t("regionActual"), selected?.regionActual ?? "unknown")}
      {field("limitsSummary", t("limits"), selected?.limitsSummary ?? "", true)}
      {field("sopSummary", t("sop"), selected?.sopSummary ?? "", true)}
      <div className="space-y-1">
        <Label htmlFor="citationCapability">{t("citation")}</Label>
        <select id="citationCapability" name="citationCapability" defaultValue={selected?.citationCapability ?? "unsupported"}
          className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm">
          {citationCapabilities.map((item) => <option key={item} value={item}>{t(`citation_${item}`)}</option>)}
        </select>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="searchRequired" value="1" defaultChecked={selected?.searchRequired === 1} />
        {t("searchRequired")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="publicVisible" value="1" defaultChecked={selected?.publicVisible === 1} />
        {t("publicVisible")}
      </label>
      {feedback && <p role="status" className="text-sm">{feedback === "error" || feedback === "recordFailed" ? error : t(feedback)}</p>}
      <Button type="submit">{t("record")}</Button>
    </form>
  );
}
