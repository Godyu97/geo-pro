import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts";
import { loadOwnedLabels } from "../team-access/commands.ts";
import { listDataConnectionsWorkspace } from "./commands.ts";
import { DataConnectionsPanel } from "./preview-panel";

const connectionsPath = "/dashboard/settings/data-connections";
const brandFieldId = "data-connection-brand";
const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";
const summaryClass = "max-w-2xl text-sm leading-6 text-muted-foreground";

async function readWorkspace(actorId: string, requestedBrandId?: string) {
  try {
    const connection = getConnection();
    const workspace = await listDataConnectionsWorkspace(connection, actorId, requestedBrandId);
    if ("error" in workspace) return { kind: "not-found" } as const;
    const labels = await loadOwnedLabels(connection, workspace.readableBrandIds);
    return { kind: "ready", ...workspace, labels } as const;
  } catch {
    console.error("data-connections-page-unavailable");
    return null;
  }
}

export async function generateMetadata() {
  const t = await getTranslator("dataConnections");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function DataConnectionsPage({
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
  const t = await getTranslator("dataConnections");
  const result = await readWorkspace(user.id, requestedBrandId);
  if (result?.kind === "not-found") notFound();

  const workspace = result?.kind === "ready" ? result : null;
  const canRegister = Boolean(workspace?.brands.length);
  const hasReadable = Boolean(workspace?.readableBrandIds.length);
  const pendingPreview = workspace?.connections.find((record) => record.status === "preview");
  const brandQuery = requestedBrandId ? `?brandId=${encodeURIComponent(requestedBrandId)}` : "";
  const leadBrandQuery = brandQuery
    || (workspace?.readableBrandIds.length === 1 ? `?brandId=${encodeURIComponent(workspace.readableBrandIds[0])}` : "");
  const reloadHref = `${connectionsPath}${brandQuery}`;
  const settingsHref = `/dashboard/settings${brandQuery}`;
  const selectedBrandName = requestedBrandId
    ? (workspace?.labels.find((label) => label.brandId === requestedBrandId)?.name ?? requestedBrandId)
    : undefined;

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-2xl text-sm leading-6">{t("manualMode")}</p>
        {selectedBrandName ? (
          <p className="text-sm font-medium [overflow-wrap:anywhere]">{selectedBrandName}</p>
        ) : null}
        {workspace ? (
          <p className={summaryClass}>{t(canRegister ? "fixtureNote" : hasReadable ? "readOnlyNotice" : "noBrands")}</p>
        ) : (
          <p role="alert" className="text-sm leading-6 text-destructive">{t("SERVICE_UNAVAILABLE")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {!workspace ? (
            <Button asChild className={actionClass}><a href={reloadHref}>{t("reload")}</a></Button>
          ) : !hasReadable ? (
            <Button asChild className={actionClass}>
              <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
            </Button>
          ) : (
            <>
              {canRegister ? (
                <>
                  {pendingPreview ? (
                    <Button asChild className={actionClass}>
                      <a href={`#connection-${pendingPreview.id}`}>{t("reviewPreview")}</a>
                    </Button>
                  ) : null}
                  <Button asChild variant={pendingPreview ? "outline" : "default"} className={actionClass}>
                    <a href={`#${brandFieldId}`}>{t("startRegistration")}</a>
                  </Button>
                </>
              ) : null}
              <Button asChild variant="outline" className={actionClass}>
                <Link href={`/dashboard/settings/sync-authorizations${brandQuery}`} prefetch={false}>{t("openSyncAuthorizations")}</Link>
              </Button>
              <Button asChild variant="outline" className={actionClass}>
                <Link href={`/dashboard/reports/connector-events${brandQuery}`} prefetch={false}>{t("openConnectorEvents")}</Link>
              </Button>
              <Button asChild variant="outline" className={actionClass}>
                <Link href={`/dashboard/reports/leads${leadBrandQuery}`} prefetch={false}>{t("openLeads")}</Link>
              </Button>
            </>
          )}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={settingsHref} prefetch={false}>{t("backSettings")}</Link>
          </Button>
        </div>
        {workspace && (hasReadable || workspace.connections.length > 0) ? (
          <>
            {!canRegister ? <p className={summaryClass}>{t("fixtureNote")}</p> : null}
            <p className={summaryClass}>{t("description")}</p>
          </>
        ) : null}
      </header>
      {workspace ? (
        <DataConnectionsPanel
          brands={workspace.brands}
          connections={workspace.connections}
          writableBrandIds={workspace.brands.map((brand) => brand.id)}
          labels={workspace.labels}
          brandFieldId={brandFieldId}
          messages={getMessages(locale).dataConnections}
        />
      ) : null}
    </div>
  );
}
