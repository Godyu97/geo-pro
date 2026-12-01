import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts";
import { loadOwnedLabels } from "../team-access/commands.ts";
import { listDataConnectionsWorkspace } from "./commands.ts";
import { listConnectorEventsWorkspace } from "./event-commands.ts";
import { ConnectorEventsPanel } from "./event-panel";

const connectorEventsPath = "/dashboard/reports/connector-events";
const rowsFieldId = "connector-event-rows";
const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";
const summaryClass = "max-w-2xl text-sm leading-6 text-muted-foreground";

async function readWorkspace(actorId: string, requestedBrandId?: string) {
  try {
    const connection = getConnection();
    const workspace = await listConnectorEventsWorkspace(connection, actorId, requestedBrandId);
    if ("error" in workspace) return { kind: "not-found" } as const;
    const listed = await listDataConnectionsWorkspace(connection, actorId, requestedBrandId);
    if ("error" in listed) return { kind: "not-found" } as const;
    const labels = await loadOwnedLabels(connection, workspace.readableBrandIds);
    return { kind: "ready", ...workspace, connections: listed.connections, labels } as const;
  } catch {
    console.error("connector-events-page-unavailable");
    return null;
  }
}

export async function generateMetadata() {
  const t = await getTranslator("connectorEvents");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function ConnectorEventsPage({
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
  const t = await getTranslator("connectorEvents");
  const result = await readWorkspace(user.id, requestedBrandId);
  if (result?.kind === "not-found") notFound();

  const workspace = result?.kind === "ready" ? result : null;
  const canImport = Boolean(workspace?.brands.length);
  const hasReadable = Boolean(workspace?.readableBrandIds.length);
  const brandQuery = requestedBrandId ? `?brandId=${encodeURIComponent(requestedBrandId)}` : "";
  const leadBrandQuery = brandQuery
    || (workspace?.readableBrandIds.length === 1 ? `?brandId=${encodeURIComponent(workspace.readableBrandIds[0])}` : "");
  const reloadHref = `${connectorEventsPath}${brandQuery}`;

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        {workspace ? (
          <p className={summaryClass}>{t(canImport ? "fixtureNote" : hasReadable ? "readOnlyNotice" : "noBrands")}</p>
        ) : (
          <p role="alert" className="text-sm leading-6 text-destructive">{t("SERVICE_UNAVAILABLE")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {!workspace ? (
            <Button asChild className={actionClass}><a href={reloadHref}>{t("reload")}</a></Button>
          ) : (
            <>
              {canImport ? (
                <Button asChild className={actionClass}><a href={`#${rowsFieldId}`}>{t("startImport")}</a></Button>
              ) : !hasReadable ? (
                <Button asChild className={actionClass}>
                  <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
                </Button>
              ) : null}
              {hasReadable ? (
                <>
                  <Button asChild variant="outline" className={actionClass}>
                    <Link href={`/dashboard/settings/data-connections${brandQuery}`} prefetch={false}>{t("openDataConnections")}</Link>
                  </Button>
                  <Button asChild variant="outline" className={actionClass}>
                    <Link href={`/dashboard/reports/leads${leadBrandQuery}`} prefetch={false}>{t("openLeads")}</Link>
                  </Button>
                </>
              ) : null}
            </>
          )}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={`/dashboard/reports${brandQuery}`} prefetch={false}>{t("backReports")}</Link>
          </Button>
        </div>
        {workspace ? (
          <>
            {!canImport && (hasReadable || workspace.events.length > 0) ? <p className={summaryClass}>{t("fixtureNote")}</p> : null}
            {hasReadable || workspace.events.length > 0 ? <p className={summaryClass}>{t("description")}</p> : null}
          </>
        ) : null}
      </header>
      {workspace ? (
        <ConnectorEventsPanel
          brands={workspace.brands}
          events={workspace.events}
          connections={workspace.connections}
          labels={workspace.labels}
          rowsFieldId={rowsFieldId}
          messages={getMessages(locale).connectorEvents}
        />
      ) : null}
    </div>
  );
}
