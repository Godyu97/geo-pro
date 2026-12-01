import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts";
import { loadOwnedLabels } from "../team-access/commands.ts";
import { listCrawlerVisitsWorkspace } from "./crawler-commands.ts";
import { CrawlerVisitsPanel } from "./crawler-panel";

const crawlerVisitsPath = "/dashboard/reports/crawler-visits";
const brandFieldId = "crawler-visit-brand";
const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";
const summaryClass = "max-w-2xl text-sm leading-6 text-muted-foreground";

async function readWorkspace(actorId: string, requestedBrandId?: string) {
  try {
    const connection = getConnection();
    const workspace = await listCrawlerVisitsWorkspace(connection, actorId, requestedBrandId);
    if ("error" in workspace) return { kind: "not-found" } as const;
    const labels = await loadOwnedLabels(connection, workspace.readableBrandIds);
    return { kind: "ready", ...workspace, labels } as const;
  } catch {
    console.error("crawler-visits-page-unavailable");
    return null;
  }
}

export async function generateMetadata() {
  const t = await getTranslator("crawlerVisits");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function CrawlerVisitsPage({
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
  const t = await getTranslator("crawlerVisits");
  const result = await readWorkspace(user.id, requestedBrandId);
  if (result?.kind === "not-found") notFound();

  const workspace = result?.kind === "ready" ? result : null;
  const canRegister = Boolean(workspace?.brands.length);
  const hasReadable = Boolean(workspace?.readableBrandIds.length);
  const brandQuery = requestedBrandId ? `?brandId=${encodeURIComponent(requestedBrandId)}` : "";
  const reloadHref = `${crawlerVisitsPath}${brandQuery}`;

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        {workspace ? (
          <p className={summaryClass}>{t(hasReadable ? "description" : "noBrands")}</p>
        ) : (
          <p role="alert" className="text-sm leading-6 text-destructive">{t("SERVICE_UNAVAILABLE")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {!workspace ? (
            <Button asChild className={actionClass}><a href={reloadHref}>{t("reload")}</a></Button>
          ) : canRegister ? (
            <Button asChild className={actionClass}><a href={`#${brandFieldId}`}>{t("startRegistration")}</a></Button>
          ) : !hasReadable ? (
            <Button asChild className={actionClass}>
              <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
            </Button>
          ) : null}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/reports${brandQuery}`} prefetch={false}>{t("backReports")}</Link>
          </Button>
        </div>
        {workspace && !canRegister && hasReadable ? <p className={summaryClass}>{t("readOnlyNotice")}</p> : null}
        {workspace ? <p className={summaryClass}>{t("fixtureNote")}</p> : null}
      </header>
      {workspace ? (
        <CrawlerVisitsPanel
          brands={workspace.brands}
          readableCount={workspace.readableBrandIds.length}
          observations={workspace.observations}
          labels={workspace.labels}
          brandFieldId={brandFieldId}
          messages={getMessages(locale).crawlerVisits}
        />
      ) : null}
    </div>
  );
}
