import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts.ts";
import { loadShareWorkspace, loadShareWorkspaceForBrand } from "./share-commands.ts";
import { SharesPanel } from "./shares-panel";

const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";

export async function generateMetadata() {
  const t = await getTranslator("shares");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function SharesPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const { user } = await requireSession();
  const params = searchParams ? await searchParams : {};
  if (Array.isArray(params.brandId)) notFound();
  const requestedBrandId = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  if (requestedBrandId !== undefined && !brandIdSchema.safeParse(requestedBrandId).success) notFound();

  const locale = await getLocale();
  const t = await getTranslator("shares");
  const messages = getMessages(locale).shares;
  let workspace = null;
  let brandNotFound = false;
  try {
    workspace = requestedBrandId
      ? await loadShareWorkspaceForBrand(getConnection(), user.id, requestedBrandId)
      : await loadShareWorkspace(getConnection(), user.id);
    if (requestedBrandId && !workspace) brandNotFound = true;
  } catch {
    console.error("shares-page-unavailable");
  }
  if (brandNotFound) notFound();

  const brandQuery = requestedBrandId ? `?brandId=${encodeURIComponent(requestedBrandId)}` : "";
  const reportsHref = `/dashboard/reports${brandQuery}`;
  const settingsHref = `/dashboard/settings${brandQuery}`;
  const reloadHref = `/dashboard/reports/shares${brandQuery}`;
  const selectedBrandName = requestedBrandId ? (workspace?.brandNames[requestedBrandId] ?? requestedBrandId) : undefined;
  const hasBrands = Boolean(workspace?.brands.length);
  const canRegister = Boolean(hasBrands && workspace?.snapshots.length);
  const hasShares = Boolean(workspace?.shares.length);

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        {selectedBrandName ? (
          <p className="text-sm font-medium [overflow-wrap:anywhere]">{selectedBrandName}</p>
        ) : null}
        {workspace ? (
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            {t(workspace.historyOnly ? "historyDescription" : "description")}
          </p>
        ) : (
          <p role="alert" className="text-sm leading-6 text-destructive">{t("SERVICE_UNAVAILABLE")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {workspace ? (
            <>
              {hasShares && (
                <Button asChild className={actionClass}>
                  <a href="#whitelabel-shares-heading">{t("viewHistory")}</a>
                </Button>
              )}
              {canRegister && (
                <Button asChild variant={hasShares ? "outline" : "default"} className={actionClass}>
                  <a href="#whitelabel-share-brand">{t("startRegistration")}</a>
                </Button>
              )}
              {hasBrands && !canRegister && (
                <Button asChild variant={hasShares ? "outline" : "default"} className={actionClass}>
                  <Link href={reportsHref} prefetch={false}>{t("openReports")}</Link>
                </Button>
              )}
              {!workspace.historyOnly && !hasBrands && !hasShares && (
                <Button asChild className={actionClass}>
                  <Link href="/dashboard/brands" prefetch={false}>{t("openBrands")}</Link>
                </Button>
              )}
            </>
          ) : (
            <Button asChild className={actionClass}>
              <Link href={reloadHref} prefetch={false}>{t("reload")}</Link>
            </Button>
          )}
          {!workspace?.historyOnly && (
            <Button asChild variant="outline" className={actionClass}>
              <Link href={settingsHref} prefetch={false}>{t("backSettings")}</Link>
            </Button>
          )}
          <Button asChild variant="ghost" className={actionClass}>
            <Link href={reportsHref} prefetch={false}>{t("backReports")}</Link>
          </Button>
        </div>
      </header>
      {workspace && (
        <SharesPanel
          workspace={workspace}
          messages={messages}
          now={new Date().toISOString()}
          selectedBrandId={requestedBrandId}
        />
      )}
    </div>
  );
}
