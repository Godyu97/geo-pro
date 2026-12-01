import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts";
import { loadOwnedLabels } from "../team-access/commands.ts";
import { listSyncAuthorizationsWorkspace } from "./revocation-commands.ts";
import { registerSyncAuthorizationSchema } from "./revocation-contracts.ts";
import { SyncAuthorizationsPanel } from "./revocation-panel";

const syncPath = "/dashboard/settings/sync-authorizations";
const brandFieldId = "sync-authorization-brand";
const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";
const summaryClass = "max-w-2xl text-sm leading-6 text-muted-foreground";

async function readWorkspace(actorId: string, requestedBrandId?: string) {
  try {
    const connection = getConnection();
    const workspace = await listSyncAuthorizationsWorkspace(connection, actorId, requestedBrandId);
    if ("error" in workspace) return { kind: "not-found" } as const;
    const labels = await loadOwnedLabels(connection, workspace.readableBrandIds);
    return { kind: "ready", ...workspace, labels } as const;
  } catch {
    console.error("sync-authorizations-page-unavailable");
    return null;
  }
}

export async function generateMetadata() {
  const t = await getTranslator("syncAuthorizations");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function SyncAuthorizationsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const { user } = await requireSession();
  const params = searchParams ? await searchParams : {};
  if (Array.isArray(params.brandId)) notFound();
  const requestedBrandId = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  if (requestedBrandId !== undefined && !brandIdSchema.safeParse(requestedBrandId).success) notFound();
  const rawSourceName = typeof params.sourceName === "string" ? params.sourceName : undefined;
  const parsedSourceName = rawSourceName ? registerSyncAuthorizationSchema.shape.sourceName.safeParse(rawSourceName) : null;
  const defaultSourceName = parsedSourceName?.success ? parsedSourceName.data : undefined;

  const locale = await getLocale();
  const t = await getTranslator("syncAuthorizations");
  const result = await readWorkspace(user.id, requestedBrandId);
  if (result?.kind === "not-found") notFound();

  const workspace = result?.kind === "ready" ? result : null;
  const canRegister = Boolean(workspace?.brands.length);
  const hasReadable = Boolean(workspace?.readableBrandIds.length);
  const activeAuthorization = workspace?.authorizations.find((record) => !record.revoked);
  const firstAuthorization = activeAuthorization ?? workspace?.authorizations[0];
  const linkParams = new URLSearchParams();
  if (requestedBrandId) linkParams.set("brandId", requestedBrandId);
  const brandQuery = linkParams.size ? `?${linkParams}` : "";
  if (defaultSourceName) linkParams.set("sourceName", defaultSourceName);
  const reloadHref = linkParams.size ? `${syncPath}?${linkParams}` : syncPath;
  const settingsHref = `/dashboard/settings${brandQuery}`;
  const selectedBrandName = requestedBrandId
    ? (workspace?.labels.find((label) => label.brandId === requestedBrandId)?.name ?? requestedBrandId)
    : undefined;

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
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
          ) : (
            <>
              {canRegister ? (
                <Button asChild variant={activeAuthorization ? "outline" : "default"} className={actionClass}>
                  <a href={`#${brandFieldId}`}>{t("startRegistration")}</a>
                </Button>
              ) : !hasReadable ? (
                <Button asChild className={actionClass}>
                  <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
                </Button>
              ) : null}
              {firstAuthorization ? (
                <Button asChild variant={activeAuthorization && canRegister ? "default" : "outline"} className={actionClass}>
                  <a href={`#sync-authorization-${firstAuthorization.id}`}>{t(activeAuthorization ? "reviewActive" : "reviewHistory")}</a>
                </Button>
              ) : null}
              {hasReadable ? (
                <Button asChild variant="outline" className={actionClass}>
                  <Link href={`/dashboard/settings/data-connections${brandQuery}`} prefetch={false}>{t("openDataConnections")}</Link>
                </Button>
              ) : null}
            </>
          )}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={settingsHref} prefetch={false}>{t("backSettings")}</Link>
          </Button>
        </div>
        {workspace && (hasReadable || firstAuthorization) ? (
          <>
            {!canRegister ? <p className={summaryClass}>{t("fixtureNote")}</p> : null}
            <p className={summaryClass}>{t("description")}</p>
          </>
        ) : null}
      </header>
      {workspace ? (
        <SyncAuthorizationsPanel
          brands={workspace.brands}
          authorizations={workspace.authorizations}
          writableBrandIds={workspace.brands.map((brand) => brand.id)}
          defaultSourceName={defaultSourceName}
          labels={workspace.labels}
          brandFieldId={brandFieldId}
          messages={getMessages(locale).syncAuthorizations}
        />
      ) : null}
    </div>
  );
}
