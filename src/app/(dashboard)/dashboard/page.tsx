import { ArrowDown, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { getModuleLinks, workspaceEntryHrefs } from "@/components/layout/module-links";
import { sidebarEntryHref } from "@/components/layout/sidebar-brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { requireSession } from "@/lib/auth/session";
import { InfrastructureStatus } from "@/features/capabilities/infrastructure-status";
import { executableOfficialChannels, readUserCapabilities } from "@/features/capabilities/service";
import { MonitoringCapabilityPanel } from "@/features/capabilities/settings-panel";
import { brandIdSchema } from "@/features/brands/contracts";
import { brandIntakeOrigin } from "@/features/brands/intake";
import { WorkspaceHomePanel } from "@/features/evidence/workspace-home-panel.tsx";
import { authorizeBrandActor } from "@/features/team-access/brand-scope";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  // Each protected page checks the session, including RSC navigation requests.
  const { user } = await requireSession();
  const params = searchParams ? await searchParams : {};
  if (Array.isArray(params.brandId)) notFound();
  const requestedBrandId = typeof params.brandId === "string" && params.brandId.trim()
    ? params.brandId.trim()
    : undefined;
  if (requestedBrandId !== undefined) {
    if (!brandIdSchema.safeParse(requestedBrandId).success) notFound();
    const scope = await authorizeBrandActor(getConnection(), user.id, requestedBrandId, "read");
    if (!scope) notFound();
  }
  const locale = await getLocale();
  const t = await getTranslator("dashboard");
  const brands = await getTranslator("brands");
  const [requestHeaders, capabilities] = await Promise.all([headers(), readUserCapabilities()]);
  const mode = brandIntakeOrigin(requestHeaders)?.mode;
  const brandStatus = mode ? brands(({ real: "realStatus", fixture: "fixtureStatus", mock: "mockStatus", dev: "devStatus" } as const)[mode])
    : brands("closedTitle");
  const officialCount = capabilities.items ? executableOfficialChannels(capabilities.items).length : 0;
  const moduleLinks = getModuleLinks(getMessages(locale).modules);

  return (
    <div className="space-y-9">
      <section className="rounded-2xl border bg-secondary/55 p-6 sm:p-8">
        <Badge variant="outline" className="mb-5 gap-1.5 bg-white/60">
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          {t("connected")}
        </Badge>
        <h1 className="break-words text-2xl leading-relaxed font-semibold tracking-tight sm:text-3xl">
          {t("greeting", { name: user.name })}
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-7 text-muted-foreground">
          {t("welcome")}
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button asChild><Link href="/dashboard/brands" prefetch={false}>{brands("title")}</Link></Button>
          <Button asChild variant="outline" className="bg-white/70">
            <a href="#modules">
              {t("moduleStatus")}
              <ArrowDown aria-hidden="true" />
            </a>
          </Button>
        </div>
      </section>
      <WorkspaceHomePanel ownerId={user.id} brandId={requestedBrandId} />
      <section aria-labelledby="channels-title" className="max-w-3xl space-y-3 rounded-2xl border bg-card p-6">
        <h2 id="channels-title" className="text-lg font-semibold">{t("channelsTitle")}</h2>
        <p className="text-sm leading-7 text-muted-foreground">{t("channelsDescription")}</p>
        <InfrastructureStatus databaseReadable={Boolean(capabilities.items)} />
        <MonitoringCapabilityPanel locale={locale} brandId={requestedBrandId} capabilities={capabilities} />
      </section>
      <section id="modules" aria-labelledby="modules-title">
        <h2 id="modules-title" className="mb-5 text-lg font-semibold">
          {t("workspaceModules")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {moduleLinks.map(({ id, title, icon: Icon, description }) => {
            return (
              <Card key={id} id={id} className="scroll-mt-6 shadow-none">
                <CardContent className="p-6">
                  <div className="mb-5 flex items-center justify-between">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-secondary text-primary">
                      <Icon className="size-5" aria-hidden="true" />
                    </span>
                    {(id === "brands" || id === "monitoring") && (
                      <Badge variant="outline" className="max-w-full whitespace-normal font-normal text-muted-foreground">
                        {id === "brands" ? brandStatus : capabilities.items ? t("officialChannelCount", { count: officialCount }) : t("channelStatusUnavailable")}
                      </Badge>
                    )}
                  </div>
                  <h3 className="font-medium">{title}</h3>
                  <p className="mt-2 min-h-14 text-sm leading-7 text-muted-foreground">
                    {description}
                  </p>
                  <Link
                    href={requestedBrandId
                      ? (id === "brands"
                        ? `/dashboard/brands/${encodeURIComponent(requestedBrandId)}`
                        : sidebarEntryHref(id, workspaceEntryHrefs[id], requestedBrandId))
                      : workspaceEntryHrefs[id]}
                    prefetch={false}
                    className="mt-5 inline-flex border-t pt-4 text-sm font-medium underline-offset-4 hover:underline"
                  >
                    {t("openEntry", { title })}
                  </Link>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
