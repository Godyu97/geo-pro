import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { brandIdSchema } from "@/features/brands/contracts";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { assistantWorkspaceUnavailable, readAssistantWorkspace } from "./commands";
import { assistantErrors, type AssistantError } from "./contracts";
import { planSourceLabels } from "./plan-source";
import { AssistantJump, PlansWorkspace } from "./plans-workspace";

const actionClass = "h-auto min-h-10 max-w-full whitespace-normal text-center";
const relatedLinkClass = "inline-flex min-h-10 min-w-0 max-w-full items-center rounded-lg border bg-card px-3 py-2 text-left text-sm leading-5 whitespace-normal [overflow-wrap:anywhere] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function isKnownError(value: string | undefined): value is AssistantError {
  return typeof value === "string" && Object.hasOwn(assistantErrors, value);
}

export async function generateMetadata() {
  const t = await getTranslator("assistant");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function AssistantPlansPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const locale = await getLocale();
  const t = await getTranslator("assistant");
  const translations = getMessages(locale);
  const messages = translations.assistant;
  const queryError = typeof params.error === "string" ? params.error : undefined;
  const errorCode = isKnownError(queryError) ? queryError : null;
  if (Array.isArray(params.brandId)) notFound();
  const requestedBrandId = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  if (requestedBrandId !== undefined && !brandIdSchema.safeParse(requestedBrandId).success) notFound();
  const result = await readAssistantWorkspace(getConnection(), session.user.id, requestedBrandId).catch(assistantWorkspaceUnavailable);
  const reloadHref = requestedBrandId
    ? `/dashboard/assistant?brandId=${encodeURIComponent(requestedBrandId)}`
    : "/dashboard/assistant";

  if ("error" in result) {
    return (
      <div className="min-w-0 space-y-6">
        <header className="min-w-0 space-y-3">
          <h1 className="text-2xl font-semibold tracking-tight">{messages.title}</h1>
          <p role="alert" className="max-w-2xl text-sm leading-7 text-destructive">{messages.SERVICE_UNAVAILABLE}</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild className={actionClass}>
              <a href={reloadHref}>{messages.reload}</a>
            </Button>
            <Button asChild variant="outline" className={actionClass}>
              <Link href="/dashboard" prefetch={false}>{messages.backOverview}</Link>
            </Button>
          </div>
          <p className="text-xs break-all text-muted-foreground">{t("trace", { id: result.traceId })}</p>
        </header>
      </div>
    );
  }

  if (result.kind === "not-found") notFound();

  if (result.kind === "no-brand") {
    return (
      <div className="min-w-0 space-y-6">
        <header className="min-w-0 space-y-3">
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("noBrand")}</p>
          <Button asChild className={actionClass}>
            <Link href="/dashboard/brands" prefetch={false}>{t("openBrand")}</Link>
          </Button>
          <nav aria-label={t("relatedEntries")} className="flex min-w-0 flex-wrap gap-2">
            <Link href="/dashboard" prefetch={false} className={relatedLinkClass}>{t("backOverview")}</Link>
          </nav>
        </header>
      </div>
    );
  }

  const brandQuery = requestedBrandId ? `?brandId=${encodeURIComponent(result.brandId)}` : "";
  const strategiesHref = `/dashboard/assistant/strategies${brandQuery}`;
  const hasPlans = result.plans.length > 0;
  const onlySettled = hasPlans && result.plans.every((plan) => plan.status === "settled");
  const taskDescription = !result.canWrite
    ? (hasPlans ? t("readOnlyPlansTask") : t("readOnlyEmptyTask"))
    : (onlySettled ? t("reviewTask") : hasPlans ? t("plansTask") : t("createTask"));
  return (
    <div className="min-w-0 space-y-6">
      <header className="min-w-0 space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{t("description")}</p>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{taskDescription}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{t("activeBrand")}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{result.brandName}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPlans ? (
            <Button asChild className={actionClass}>
              <AssistantJump href="#assistant-plans">{onlySettled ? t("viewSettledPlans") : t("viewPlans")}</AssistantJump>
            </Button>
          ) : result.canWrite ? (
            <Button asChild className={actionClass}>
              <AssistantJump href="#assistant-material">{t("fillDraft")}</AssistantJump>
            </Button>
          ) : (
            <Button asChild className={actionClass}>
              <Link href={strategiesHref} prefetch={false}>{t("strategiesLink")}</Link>
            </Button>
          )}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={strategiesHref} prefetch={false}>{t("strategiesLink")}</Link>
          </Button>
          <Button asChild variant="outline" className={actionClass}>
            <Link href="/dashboard" prefetch={false}>{t("backOverview")}</Link>
          </Button>
        </div>
        <nav aria-label={t("relatedEntries")} className="flex min-w-0 flex-wrap gap-2">
          <Link href={strategiesHref} prefetch={false} className={relatedLinkClass}>{t("strategiesLink")}</Link>
          <Link href="/dashboard/brands" prefetch={false} className={relatedLinkClass}>{t("openBrands")}</Link>
          <Link href="/dashboard" prefetch={false} className={relatedLinkClass}>{t("backOverview")}</Link>
        </nav>
      </header>
      <PlansWorkspace
        key={result.brandId}
        brandId={result.brandId}
        canWrite={result.canWrite}
        locale={locale}
        initialPlans={result.plans}
        factOptions={result.factOptions}
        messages={messages}
        sourceLabels={planSourceLabels(translations)}
        initialError={errorCode}
      />
    </div>
  );
}
