"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime, formatNumber } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import { createOperationId } from "@/lib/operation-id";
import { grantSnapshotSchema, grantState, quotaChangeSchema, quotaErrors, type GrantSnapshot, type QuotaError, type QuotaKind } from "./contracts";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

function dateInputValue(iso: string | undefined) {
  // Keep the stored timestamp in UTC so the same edit is visible in each browser.
  return iso?.slice(0, 16) ?? "";
}

export function QuotaMaintenanceForm({ actorId, brandId, kind, initialGrant, locale, messages }: {
  actorId: string;
  brandId: string;
  kind: QuotaKind;
  initialGrant: GrantSnapshot | null;
  locale: Locale;
  messages: Messages["quotas"];
}) {
  const prefix = useId();
  const t = createTranslator(locale, messages);
  const router = useRouter();
  const [localGrant, setLocalGrant] = useState<GrantSnapshot | null>(null);
  const [feedback, setFeedback] = useState<QuotaError | "changeSaved" | null>(null);
  const [pending, setPending] = useState(false);
  const savedAttempt = useRef<{ fingerprint: string; operationId: string } | null>(null);
  const activeRequest = useRef(false);
  const grant = (localGrant?.version ?? 0) > (initialGrant?.version ?? 0) ? localGrant : initialGrant;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activeRequest.current) return;
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    const revoke = form.get("action") === "revoke";
    const expiry = new Date(`${form.get("expiry")}:00Z`);
    const input = {
      actorId, brandId, kind, expectedVersion: grant?.version ?? null,
      ...(revoke
        ? { action: "revoke", reason: "pilot-ended" }
        : {
          action: "set", reason: form.get("reason"),
          countLimit: Number(form.get("countLimit")), budgetMinor: Number(form.get("budgetMinor")),
          currency: String(form.get("currency") ?? "").trim().toUpperCase(),
          expiresAt: Number.isFinite(expiry.getTime()) ? expiry.toISOString() : "",
        }),
    };
    const fingerprint = JSON.stringify(input);
    const attempt = savedAttempt.current?.fingerprint === fingerprint
      ? savedAttempt.current : { fingerprint, operationId: createOperationId() };
    const command = quotaChangeSchema.safeParse({ ...input, operationId: attempt.operationId });
    if (!command.success) {
      setFeedback("INVALID_INPUT");
      return;
    }
    savedAttempt.current = attempt;
    activeRequest.current = true;
    setPending(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/maintenance/quotas", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command.data),
      });
      const body = await response.json() as { after?: unknown; error?: { code?: QuotaError; current?: unknown } };
      if (response.ok) {
        setLocalGrant(grantSnapshotSchema.parse(body.after));
        savedAttempt.current = null;
        setFeedback("changeSaved");
        router.refresh();
      } else {
        const code = body.error?.code;
        setFeedback(code && Object.hasOwn(quotaErrors, code) ? code : "SERVICE_UNAVAILABLE");
        if (code === "VERSION_CONFLICT") {
          const current = grantSnapshotSchema.safeParse(body.error?.current);
          if (current.success) setLocalGrant(current.data);
          router.refresh();
        }
      }
    } catch {
      setFeedback("SERVICE_UNAVAILABLE");
    } finally {
      activeRequest.current = false;
      setPending(false);
    }
  }

  return (
    <div className="min-w-0 space-y-3 rounded-lg border p-4">
      <h3 id={`${prefix}-title`} className="font-medium">{t(kind)}</h3>
      <p className="text-sm text-muted-foreground">
        {t(grantState(grant, new Date().toISOString()))}
        {grant && <> · {t("currentVersion", { version: formatNumber(locale, grant.version) })} · <time dateTime={grant.expiresAt}>{formatDateTime(locale, new Date(grant.expiresAt))}</time></>}
      </p>
      <form key={grant?.version ?? 0} onSubmit={submit} aria-labelledby={`${prefix}-title`} aria-busy={pending} className="space-y-3">
        <fieldset disabled={pending} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor={`${prefix}-count`}>{t("countLimit")}</Label>
            <Input id={`${prefix}-count`} name="countLimit" type="number" required min={1} step={1} defaultValue={grant?.countLimit} /></div>
          <div className="space-y-1"><Label htmlFor={`${prefix}-budget`}>{t("budgetMinor")}</Label>
            <Input id={`${prefix}-budget`} name="budgetMinor" type="number" required min={0} step={1} defaultValue={grant?.budgetMinor} /></div>
          <div className="space-y-1"><Label htmlFor={`${prefix}-currency`}>{t("currencyCode")}</Label>
            <Input id={`${prefix}-currency`} name="currency" required minLength={3} maxLength={3} defaultValue={grant?.currency ?? "CNY"} /></div>
          <div className="space-y-1"><Label htmlFor={`${prefix}-expiry`}>{t("expiryUtc")}</Label>
            <Input id={`${prefix}-expiry`} name="expiry" type="datetime-local" required defaultValue={dateInputValue(grant?.expiresAt)} /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor={`${prefix}-reason`}>{t("changeReason")}</Label>
            <select id={`${prefix}-reason`} name="reason" className={selectClass} defaultValue={grant ? "correction" : "pilot-approval"}>
              <option value="pilot-approval">{t("reasonGrant")}</option>
              <option value="budget-increase">{t("reasonIncrease")}</option>
              <option value="budget-decrease">{t("reasonDecrease")}</option>
              <option value="correction">{t("reasonCorrection")}</option>
            </select></div>
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="action" value="set" disabled={pending}>{t(grant ? "saveGrant" : "createGrant")}</Button>
          {grant?.action === "set" && <Button type="submit" name="action" value="revoke" variant="outline" formNoValidate disabled={pending}>{t("revokeGrant")}</Button>}
        </div>
      </form>
      {feedback && <p role={feedback === "changeSaved" ? "status" : "alert"} className="text-sm">{t(feedback)}</p>}
    </div>
  );
}
