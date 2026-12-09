import type { Messages } from "@/lib/i18n/server";
import { statisticsTimeZone } from "@/lib/i18n/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PublicationStatus } from "../content/contracts";
import { requestSavedReminderAction } from "./actions";
import { ComparisonForm } from "./comparison-form";
import { suggestPublicationWindows, windowSampleLimit } from "./window-observations";

const fieldClass = "h-10 w-full min-w-0 max-w-full rounded-lg border bg-background px-3 text-sm";

type ReportsTranslator = (
  key: keyof Messages["reports"],
  params?: Record<string, string | number>,
) => string;

export type ReportPublicationOption = {
  id: string;
  status: PublicationStatus;
  effectiveAt: string | null;
};

export function ReportEntryPanel({
  brandId,
  publications,
  publicationId,
  publicationTimeZone,
  error,
  linkToComparison,
  downgraded,
  t,
}: {
  brandId: string;
  publications: readonly ReportPublicationOption[];
  publicationId?: string;
  publicationTimeZone: string | null;
  error: string | null;
  linkToComparison: boolean;
  downgraded: boolean;
  t: ReportsTranslator;
}) {
  const timezone = publicationTimeZone ?? statisticsTimeZone;
  const options = (
    <>
      <option value="">{t("publicationNone")}</option>
      {publications.map((item) => {
        const status = item.status === "verified_manual" ? t("publicationVerifiedManual")
          : item.status === "verified_public" ? t("publicationVerifiedPublic") : item.status;
        return (
          <option key={item.id} value={item.id}>
            {t("publicationOption", { status, effective: item.effectiveAt ?? t("publicationNoEffective") })}
          </option>
        );
      })}
    </>
  );
  const suggestions = publicationTimeZone ? publications.flatMap((item) => {
    const windows = suggestPublicationWindows(item, publicationTimeZone);
    return windows ? [{
      publicationId: item.id,
      windows,
      endLabel: t("publicationWindowEnd", { date: windows.after.endExclusive, timezone }),
    }] : [];
  }) : [];

  return (
    <div className="min-w-0 space-y-4">
      {error ? <p role="alert" className="break-words text-sm leading-6">{error}</p> : null}
      {linkToComparison ? <a href="#comparison-heading" className="text-sm underline">{t("requestTitle")}</a> : null}
      {downgraded ? <p role="status" className="break-words text-sm leading-6">{t("downgradeNotice")}</p> : null}
      <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="comparison-heading">
        <h2 id="comparison-heading" tabIndex={-1} className="text-lg font-semibold">{t("requestTitle")}</h2>
        <p className="break-words text-sm leading-6 text-muted-foreground">{t("requestHint")}</p>
        <ComparisonForm
          publicationId={publicationId}
          publicationOptions={options}
          suggestions={suggestions}
          timezone={timezone}
          windowLabels={{
            publication: t("publicationLabel"),
            apply: t("applyPublicationWindows"),
            unavailable: t("publicationWindowsUnavailable"),
            todos: t("viewPublicationTodos"),
            timezone: t("timezoneLabel"),
            beforeStart: t("beforeStart"),
            beforeEnd: t("beforeEnd"),
            afterStart: t("afterStart"),
            afterEnd: t("afterEnd"),
          }}
          labels={{
            before: t("previewBefore"),
            after: t("previewAfter"),
            empty: t("previewEmpty"),
            overLimit: t("previewOverLimit", { limit: windowSampleLimit }),
            preview: t("previewWindows"),
            pending: t("previewPending"),
            submit: t("submitComparison"),
          }}
          errors={{
            INVALID_INPUT: t("previewInvalidInput"),
            INVALID_WINDOW_RANGE: t("previewInvalidRange"),
            WINDOWS_NOT_ORDERED: t("WINDOWS_NOT_ORDERED"),
            BEFORE_WINDOW_AFTER_EFFECTIVE: t("BEFORE_WINDOW_AFTER_EFFECTIVE"),
            AFTER_WINDOW_BEFORE_EFFECTIVE: t("AFTER_WINDOW_BEFORE_EFFECTIVE"),
            FORBIDDEN: t("FORBIDDEN"),
            NOT_FOUND: t("NOT_FOUND"),
            SERVICE_UNAVAILABLE: t("previewUnavailable"),
          }}
        >
          <input type="hidden" name="brandId" value={brandId} />
          <label className="grid min-w-0 gap-1 text-sm" htmlFor="comparison-track">
            <span>{t("trackLabel")}</span>
            <select id="comparison-track" name="track" defaultValue="model_api" className={fieldClass}>
              <option value="model_api">{t("trackModelApi")}</option>
              <option value="consumer_ui">{t("trackConsumerUi")}</option>
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm" htmlFor="comparison-intent">
            <span>{t("intentLabel")}</span>
            <select id="comparison-intent" name="intent" defaultValue="diagnostic" className={fieldClass}>
              <option value="diagnostic">{t("intentDiagnostic")}</option>
              <option value="business_loop">{t("intentBusinessLoop")}</option>
            </select>
          </label>
        </ComparisonForm>
      </section>
      <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-4" aria-labelledby="reminder-heading">
        <h2 id="reminder-heading" className="text-lg font-semibold">{t("reminderTitle")}</h2>
        <p className="break-words text-sm leading-6 text-muted-foreground">{t("reminderHint")}</p>
        <form action={requestSavedReminderAction} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <input type="hidden" name="brandId" value={brandId} />
          <label className="grid min-w-0 gap-1 text-sm" htmlFor="reminder-track">
            <span>{t("trackLabel")}</span>
            <select id="reminder-track" name="track" defaultValue="model_api" className={fieldClass}>
              <option value="model_api">{t("trackModelApi")}</option>
              <option value="consumer_ui">{t("trackConsumerUi")}</option>
            </select>
          </label>
          <label className="grid min-w-0 gap-1 text-sm" htmlFor="reminder-timezone">
            <span>{t("timezoneLabel")}</span>
            <Input id="reminder-timezone" name="timezone" required autoComplete="off" defaultValue={timezone} maxLength={80} />
          </label>
          <label className="grid min-w-0 gap-1 text-sm sm:col-span-2" htmlFor="reminder-publication">
            <span>{t("publicationLabel")}</span>
            <select id="reminder-publication" name="publicationId" defaultValue={publicationId ?? ""} className={fieldClass}>
              {options}
            </select>
          </label>
          <Button type="submit" variant="outline" className="h-auto max-w-full whitespace-normal sm:col-span-2">{t("submitReminder")}</Button>
        </form>
      </section>
    </div>
  );
}
