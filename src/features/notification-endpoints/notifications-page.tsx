import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts.ts";
import { listNotificationEndpoints } from "./commands.ts";
import { notificationSettingsHref, notificationSettingsPath } from "./contracts.ts";
import NotificationEndpointsLoading from "./notifications-loading";
import { NotificationsPanel } from "./notifications-panel";

const labelFieldId = "notification-endpoint-label";
const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";

async function readWorkspace(actorId: string, brandId?: string) {
  try {
    return await listNotificationEndpoints(getConnection(), actorId, brandId);
  } catch {
    console.error("notification-endpoints-page-unavailable");
    return null;
  }
}

export async function generateMetadata() {
  const t = await getTranslator("notificationEndpoints");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function NotificationEndpointsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await requireSession();
  const parsed = brandIdSchema.optional().safeParse((await searchParams).brandId);
  if (!parsed.success) notFound();
  const requested = parsed.data;
  const workspace = readWorkspace(user.id, requested);
  if (requested) {
    // Resolve explicit access before a loading boundary can send HTTP headers.
    const loaded = await workspace;
    if (loaded && "error" in loaded) notFound();
    return <NotificationEndpointsContent workspace={loaded} requested={requested} />;
  }
  return (
    <Suspense fallback={<NotificationEndpointsLoading />}>
      <NotificationEndpointsContent workspace={workspace} />
    </Suspense>
  );
}

async function NotificationEndpointsContent({ workspace: result, requested }: {
  workspace: Awaited<ReturnType<typeof readWorkspace>> | ReturnType<typeof readWorkspace>;
  requested?: string;
}) {
  const workspace = await result;
  if (workspace && "error" in workspace) notFound();
  const locale = await getLocale();
  const t = await getTranslator("notificationEndpoints");
  const brand = workspace?.brands.find((option) => option.id === workspace.brandId);
  const activeEndpoint = workspace?.endpoints.find((endpoint) => endpoint.status === "verified");
  const firstEndpoint = activeEndpoint ?? workspace?.endpoints[0];

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-2xl text-sm leading-6">{t("localMode")}</p>
        {workspace ? (
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{t(brand ? "fixtureNote" : "noBrands")}</p>
        ) : (
          <p role="alert" className="text-sm leading-6 text-destructive">{t("SERVICE_UNAVAILABLE")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {firstEndpoint ? (
            <Button asChild className={actionClass}>
              <a href={`#notification-endpoint-${firstEndpoint.id}`}>{t(activeEndpoint ? "reviewEndpoint" : "reviewHistory")}</a>
            </Button>
          ) : null}
          {!workspace ? (
            <Button asChild className={actionClass}><a href={notificationSettingsHref(requested)}>{t("reload")}</a></Button>
          ) : workspace.canWrite ? (
            <Button asChild variant={firstEndpoint ? "outline" : "default"} className={actionClass}>
              <a href={`#${labelFieldId}`}>{t("startRegistration")}</a>
            </Button>
          ) : !brand ? (
            <Button asChild variant={firstEndpoint ? "outline" : "default"} className={actionClass}>
              <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
            </Button>
          ) : null}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={requested ? `/dashboard/settings?brandId=${requested}` : "/dashboard/settings"} prefetch={false}>{t("backSettings")}</Link>
          </Button>
        </div>
        {brand && workspace ? (
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{t(workspace.canWrite ? "description" : "readOnly")}</p>
        ) : null}
      </header>
      {brand && workspace ? (
        workspace.brands.length > 1 ? (
          <form action={notificationSettingsPath} className="flex flex-wrap items-end gap-2">
            <label className="block min-w-0 max-w-full space-y-1 text-sm">
              <span>{t("brand")}</span>
              <select name="brandId" key={brand.id} defaultValue={brand.id}
                className="min-h-10 w-full rounded-lg border border-input bg-background px-2.5 text-base md:text-sm">
                {workspace.brands.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
              </select>
            </label>
            <Button variant="outline" type="submit" className={actionClass}>{t("switchBrand")}</Button>
          </form>
        ) : <p className="break-words text-sm"><span className="font-medium">{t("brand")}</span> · {brand.name}</p>
      ) : null}
      {workspace ? (
        <NotificationsPanel key={brand?.id} brand={brand} endpoints={workspace.endpoints} canWrite={workspace.canWrite}
          labelFieldId={labelFieldId} messages={getMessages(locale).notificationEndpoints} />
      ) : null}
    </div>
  );
}
