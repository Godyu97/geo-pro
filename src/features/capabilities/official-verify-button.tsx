"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n/locale";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";
import { createOperationId } from "@/lib/operation-id";
import { capabilityErrors, type CapabilityError, type OfficialVerification } from "./contracts";

export function OfficialVerifyButton({ input, locale, messages }: {
  input: Omit<OfficialVerification, "operationId" | "action">;
  locale: Locale;
  messages: Messages["capabilities"];
}) {
  const t = createTranslator(locale, messages);
  const router = useRouter();
  const active = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ error: CapabilityError } | { cost: number | null } | null>(null);
  async function verify() {
    if (active.current) return;
    active.current = true;
    setPending(true);
    setResult(null);
    try {
      const response = await fetch("/api/maintenance/capabilities", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, action: "verifyOfficial", operationId: createOperationId() }),
      });
      const body = await response.json() as { probeCostMinor?: number | null; error?: { code?: CapabilityError } };
      if (response.ok) {
        setResult({ cost: body.probeCostMinor ?? null });
        router.refresh();
      } else {
        const code = body.error?.code;
        setResult({ error: code && Object.hasOwn(capabilityErrors, code) ? code : "OFFICIAL_PROBE_UNKNOWN" });
        if (code === "VERSION_CONFLICT") router.refresh();
      }
    } catch {
      setResult({ error: "OFFICIAL_PROBE_UNKNOWN" });
    } finally {
      active.current = false;
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{t("officialProbeBudget", { currency: input.currency, amount: input.upperMinor })}</p>
      <Button type="button" variant="outline" className="h-auto min-h-9 whitespace-normal py-2" onClick={verify} disabled={pending}>
        {t(pending ? "officialProbePending" : "officialVerify")}
      </Button>
      {result && ("error" in result
        ? <p role="alert" className="text-sm">{t(result.error)}</p>
        : <p role="status" className="text-sm">{result.cost === null ? t("officialProbeSaved")
          : t("officialProbePaid", { currency: input.currency, amount: result.cost })}</p>)}
    </div>
  );
}
