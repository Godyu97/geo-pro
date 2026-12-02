import Link from "next/link";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts";
import { TeamAccessDao } from "../team-access/dao";
import { listDelegationWorkspace } from "./commands.ts";
import { DelegationsPanel } from "./delegations-panel";

const path = "/dashboard/settings/delegations";
const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";

export async function generateMetadata() {
  const t = await getTranslator("delegations");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function DelegationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await requireSession();
  const locale = await getLocale();
  const t = await getTranslator("delegations");
  const messages = getMessages(locale);
  const monitoring = messages.monitoring;
  const runStatusLabels = {
    queued: monitoring.statusQueued, running: monitoring.statusRunning, paused: monitoring.statusPaused,
    succeeded: monitoring.statusSucceeded, partial: monitoring.statusPartial, failed: monitoring.statusFailed,
    cancelled: monitoring.statusCancelled,
  };
  const now = new Date().toISOString();
  const rawBrandId = (await searchParams).brandId;
  const parsedBrandId = brandIdSchema.safeParse(typeof rawBrandId === "string" ? rawBrandId.trim() : rawBrandId);
  const requestedBrandId = parsedBrandId.success ? parsedBrandId.data : undefined;
  let workspace = null;
  let groups: { id: string; name: string; kind: "personal" | "team" }[] = [];
  try {
    workspace = await listDelegationWorkspace(getConnection(), user.id, now, requestedBrandId);
    const rawGroups = await new TeamAccessDao(getConnection()).userGroups(user.id);
    groups = rawGroups.map((group) => ({ id: group.id, name: group.name, kind: group.kind }));
  } catch {
    console.error("delegations-page-unavailable");
  }
  const hasBrand = Boolean(workspace?.brands.length);
  const hasManaged = Boolean(workspace?.managed.length);
  const hasPortfolio = Boolean(workspace?.portfolio.length);
  const canExpire = workspace?.managed.some(({ active }) => active === 1);
  const selectedBrandId = workspace?.brands.find(({ id }) => id === requestedBrandId)?.id;
  const settingsHref = selectedBrandId ? `/dashboard/settings?brandId=${encodeURIComponent(selectedBrandId)}` : "/dashboard/settings";
  const initialBrandId = rawBrandId === undefined ? undefined : selectedBrandId ?? "";

  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        {workspace ? (
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{t("description")}</p>
        ) : (
          <p role="alert" className="text-sm leading-6 text-destructive">{t("SERVICE_UNAVAILABLE")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {!workspace ? (
            <Button asChild className={actionClass}><a href={path}>{t("reload")}</a></Button>
          ) : (
            <>
              {hasManaged && (
                <Button asChild variant={canExpire || !hasBrand ? "default" : "outline"} className={actionClass}>
                  <a href="#delegation-managed-heading">{t(canExpire ? "manageDelegations" : "reviewHistory")}</a>
                </Button>
              )}
              {hasBrand && (
                <Button asChild variant={canExpire ? "outline" : "default"} className={actionClass}>
                  <a href="#delegation-brand">{t("startRegistration")}</a>
                </Button>
              )}
              {hasPortfolio && (
                <Button asChild variant={hasManaged || hasBrand ? "outline" : "default"} className={actionClass}>
                  <a href="#delegation-portfolio-heading">{t("viewPortfolio")}</a>
                </Button>
              )}
              {!hasBrand && !hasManaged && !hasPortfolio && (
                <Button asChild className={actionClass}>
                  <a href="#delegation-organization">{t("startMembership")}</a>
                </Button>
              )}
            </>
          )}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={settingsHref} prefetch={false}>{t("backSettings")}</Link>
          </Button>
        </div>
      </header>
      {workspace && <DelegationsPanel workspace={workspace} groups={groups} now={now}
        initialBrandId={initialBrandId} messages={messages.delegations} runStatusLabels={runStatusLabels} />}
    </div>
  );
}
