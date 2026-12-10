"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import type { createTranslator } from "@/lib/i18n/translate";
import { createOperationId } from "@/lib/operation-id";
import { batchApprovalResult, factCategory, factListStatus, type BatchApprovalResult, type FactListFilters } from "./contracts";
import { cursorValue } from "./params";
import type { FactWorkspace } from "./service";

type Copy = Messages["brandFacts"];
type Translate = ReturnType<typeof createTranslator<Copy>>;
type LinkTo = (change: Record<string, string | null>) => string;
type Versions = FactWorkspace["versions"];
type FactSelection = Versions["items"];

export function FactList({
  brandId, versions, canWrite, activeId, pending, locale, messages, t, link, clearSeed, children,
}: {
  brandId: string;
  versions: Versions;
  canWrite: boolean;
  activeId?: string;
  pending: boolean;
  locale: Locale;
  messages: Copy;
  t: Translate;
  link: LinkTo;
  clearSeed: () => void;
  children: ReactNode;
}) {
  const router = useRouter();
  const query = useSearchParams();
  const categoryId = useId();
  const keywordId = useId();
  const status = query.get("status") ?? "";
  const category = query.get("category") ?? "";
  const keyword = query.get("keyword") ?? "";
  const listKey = JSON.stringify([status, category, keyword, query.get("after")]);
  const resultCount = useRef<HTMLParagraphElement>(null);
  const focusAfterFilter = useRef(false);
  const number = (value: number) => formatNumber(locale, value);
  const total = Object.values(versions.counts).reduce((sum, count) => sum + count, 0);

  useEffect(() => {
    if (focusAfterFilter.current) {
      resultCount.current?.focus();
      focusAfterFilter.current = false;
    }
  }, [listKey]);

  function update(next: Record<keyof FactListFilters, string | null>) {
    if ((next.status ?? "") === status && (next.category ?? "") === category &&
        (next.keyword ?? "") === keyword && !query.has("after")) return;
    focusAfterFilter.current = true;
    router.push(link({ ...next, after: null }), { scroll: false });
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    update({
      status: String(data.get("status") ?? "") || null,
      category: String(data.get("category") ?? "") || null,
      keyword: String(data.get("keyword") ?? "").trim() || null,
    });
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="fact-list-heading" tabIndex={-1} className="text-base font-semibold">{t("facts")}</h2>
        {children}
      </div>
      <form key={`filters-${listKey}`} onSubmit={apply} className="min-w-0 space-y-3">
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-sm font-medium">{t("factStatusFilter")}</legend>
          <div className="flex flex-wrap gap-2">
            {(["", ...factListStatus.options] as const).map((value) => (
              <label key={value} className="relative min-w-0">
                <input className="peer sr-only" type="radio" name="status" value={value} defaultChecked={value === status} />
                <span className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border bg-background px-2 py-1 text-sm peer-checked:border-primary peer-checked:bg-accent peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50">
                  {value ? t(value) : t("allFactStatuses")}
                  <span className="tabular-nums">{number(value ? versions.counts[value] : total)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid min-w-0 gap-2 min-[640px]:grid-cols-2">
          <div className="min-w-0 space-y-1 text-sm font-medium">
            <label htmlFor={categoryId}>{t("category")}</label>
            <select id={categoryId} name="category" defaultValue={category} className="h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm focus-visible:ring-3 focus-visible:ring-ring/50">
              <option value="">{t("allFactCategories")}</option>
              {factCategory.options.map((item) => <option key={item} value={item}>{t(item)}</option>)}
            </select>
          </div>
          <div className="min-w-0 space-y-1 text-sm font-medium">
            <label htmlFor={keywordId}>{t("factKeyword")}</label>
            <Input id={keywordId} name="keyword" type="search" defaultValue={keyword} maxLength={120} placeholder={messages.factKeywordHint} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm">{t("applyFactFilters")}</Button>
          <Button type="reset" size="sm" variant="outline" onClick={() => update({ status: null, category: null, keyword: null })}>
            {t("resetFactFilters")}
          </Button>
        </div>
      </form>
      <p ref={resultCount} tabIndex={-1} role="status" className="text-sm text-muted-foreground">
        {t("factResultCount", { count: number(versions.total) })}
      </p>
      {!versions.items.length && (
        <p className="rounded-xl border border-dashed bg-card px-4 py-5 text-sm leading-6 text-muted-foreground">
          {t(total ? "noMatchingFacts" : "emptyFacts")}
        </p>
      )}
      <FactApprovalList
        key={`approval-${listKey}`} brandId={brandId} rows={versions.items} canWrite={canWrite} activeId={activeId}
        pending={pending} messages={messages} t={t} link={link} clearSeed={clearSeed} number={number}
      />
      {versions.next && (
        <Link className="block text-sm underline underline-offset-4" href={link({ after: cursorValue(versions.next) })} prefetch={false}>
          {t("earlierFacts")}
        </Link>
      )}
    </>
  );
}

function FactApprovalList({
  brandId, rows, canWrite, activeId, pending, messages, t, link, clearSeed, number,
}: {
  brandId: string;
  rows: FactSelection;
  canWrite: boolean;
  activeId?: string;
  pending: boolean;
  messages: Copy;
  t: Translate;
  link: LinkTo;
  clearSeed: () => void;
  number: (value: number) => string;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<{ rows: FactSelection; operationId: string } | null>(null);
  const [result, setResult] = useState<{ rows: FactSelection; items: BatchApprovalResult["items"] } | null>(null);
  const [error, setError] = useState<keyof Copy | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const chosen = rows.filter((item) => item.status === "pending_confirmation" && item.revision === selected[item.id]);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLParagraphElement>(null);
  const title = (item: FactSelection[number]) => item.title || t("untitled");
  const version = (item: FactSelection[number]) => t("version", { version: number(item.version) });

  async function approve() {
    if (!preview || !canWrite || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/brands/${brandId}/facts`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "batchApprove", confirmed: true, operationId: preview.operationId,
          items: preview.rows.map(({ id, revision }) => ({ id, revision })),
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        const code = payload?.error;
        setError(typeof code === "string" && Object.hasOwn(messages, code) ? code as keyof Copy : "unavailable");
        return;
      }
      const { items } = batchApprovalResult.parse(payload);
      setResult({ rows: preview.rows, items });
      setPreview(null);
      setSelected({});
      router.refresh();
    } catch {
      setError("unavailable");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const approvedCount = result?.items.filter((item) => item.status === "approved").length ?? 0;
  return (
    <>
      {canWrite && rows.some((item) => item.status === "pending_confirmation") && (
        <Button ref={reviewButton} type="button" size="sm" variant="outline" disabled={!chosen.length || pending}
          onClick={() => {
            setError(null);
            setPreview({ rows: chosen, operationId: createOperationId() });
          }}>
          {t("reviewBatch", { count: number(chosen.length) })}
        </Button>
      )}
      {result && (
        <div className="min-w-0 space-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
          <p ref={summary} tabIndex={-1} role="status" className="font-medium">
            {t("batchOutcome", { approved: number(approvedCount), skipped: number(result.items.length - approvedCount) })}
          </p>
          <ul className="space-y-2">
            {result.rows.map((item) => {
              const outcome = result.items.find(({ id }) => id === item.id);
              if (!outcome) return null;
              return (
                <li key={item.id} className="min-w-0 [overflow-wrap:anywhere]">
                  <Link href={link({ fact: item.id, impactAfter: null })} prefetch={false} onClick={clearSeed} className="font-medium underline underline-offset-4">
                    {title(item)} · {version(item)}
                  </Link>
                  <p>{outcome.status === "approved" ? t("approved") : t(outcome.reason)}</p>
                  {outcome.status === "skipped" && outcome.gaps?.map((gap) => <p key={gap}>{t(gap)}</p>)}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <ul className="space-y-2">
        {rows.map((item) => (
          <li key={item.id} className="flex min-w-0 items-center gap-2">
            {canWrite && item.status === "pending_confirmation" && (
              <input type="checkbox" className="size-4 shrink-0 rounded border border-input accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-label={t("selectFact", { title: title(item), version: version(item) })}
                checked={selected[item.id] === item.revision} disabled={pending}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSelected((current) => {
                    const next = { ...current };
                    if (checked) next[item.id] = item.revision;
                    else delete next[item.id];
                    return next;
                  });
                }}
              />
            )}
            <Link
              className="flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=page]:border-primary aria-[current=page]:bg-accent/40"
              aria-current={item.id === activeId ? "page" : undefined}
              href={link({ fact: item.id, impactAfter: null })}
              prefetch={false}
              onClick={clearSeed}
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{title(item)}</span>
              <span className="shrink-0">{version(item)}</span>
              <Badge variant="secondary" className="shrink-0">{t(item.status)}</Badge>
            </Link>
          </li>
        ))}
      </ul>
      <Dialog open={canWrite && Boolean(preview)} onOpenChange={(open) => {
        if (!open && !inFlight.current) setPreview(null);
      }}>
        <DialogContent showCloseButton={false} aria-busy={saving} className="max-h-[calc(100dvh-2rem)] min-w-0 overflow-y-auto sm:max-w-lg"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (result && !chosen.length) summary.current?.focus();
            else reviewButton.current?.focus();
          }}>
          <DialogHeader>
            <DialogTitle>{t("batchPreviewTitle", { count: number(preview?.rows.length ?? 0) })}</DialogTitle>
            <DialogDescription>{t("batchPreviewHint")}</DialogDescription>
          </DialogHeader>
          <ul className="min-w-0 space-y-2">
            {preview?.rows.map((item) => (
              <li key={item.id} className="min-w-0 rounded-lg border p-2 [overflow-wrap:anywhere]">
                <p className="font-medium">{title(item)} · {version(item)}</p>
                <p className="text-muted-foreground">{t(item.category)}</p>
                {item.claim && <p className="mt-1 whitespace-pre-wrap">{item.claim}</p>}
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="text-destructive">{t(error)}</p>}
          <DialogFooter>
            <Button type="button" autoFocus variant="outline" disabled={saving} onClick={() => setPreview(null)}>{t("cancelBatch")}</Button>
            <Button type="button" disabled={saving || pending} onClick={approve}>{t(saving ? "pendingSave" : "confirmBatch")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
