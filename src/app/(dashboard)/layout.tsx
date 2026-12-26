import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { AppSidebar } from "@/components/layout/app-sidebar";
import { BrandSwitcher } from "@/components/layout/brand-switcher";
import { SessionMonitor } from "@/components/layout/session-monitor";
import { WorkspaceAccountControls } from "@/components/layout/workspace-account-controls";
import { WorkspaceBrandProvider } from "@/components/layout/workspace-brand-context";
import { WorkspaceLocation } from "@/components/layout/workspace-location";
import type { WorkspaceSectionId } from "@/components/layout/workspace-section";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { assistantBrandUnavailable } from "@/features/assistant/brand-access";
import { brandIntakeOrigin } from "@/features/brands/intake";
import { feedbackBrandUnavailable } from "@/features/business-feedback/workspace";
import { calendarBrandUnavailable } from "@/features/content/calendar-workspace";
import { resolveContentVersionBrand } from "@/features/content/commands";
import { publicationCitationPathUnavailable } from "@/features/content/publication-citations";
import { dataConnectionsBrandUnavailable } from "@/features/data-connections/brand-access";
import { entityBrandUnavailable } from "@/features/entity-accuracy/access";
import { resolveEvidenceDetailBrand } from "@/features/evidence/commands";
import { retestBrandUnavailable } from "@/features/formal-retest/workspace";
import { localPresenceBrandUnavailable } from "@/features/local-presence/brand-access";
import { questionEntryBrandUnavailable } from "@/features/prompts/service";
import { loadWorkspaceBrandContext, scopedWorkspaceBrandUnavailable } from "@/features/team-access/brand-scope";
import { getUserPlatformRole } from "@/features/team-access/platform-role";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator("common");
  return { title: t("dashboardTitle"), robots: { index: false, follow: false } };
}
export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { user } = await requireSession();
  const requestHeaders = await headers();
  // Reject inaccessible brands before the dashboard loading boundary can stream.
  const requestPath = requestHeaders.get("x-geo-path");
  const connection = getConnection();
  const brandIntake = brandIntakeOrigin(requestHeaders)?.mode ?? "closed";
  if (await assistantBrandUnavailable(connection, user.id, requestPath)
    || await dataConnectionsBrandUnavailable(connection, user.id, requestPath)
    || await localPresenceBrandUnavailable(connection, user.id, requestPath)
    || await questionEntryBrandUnavailable(connection, user.id, requestPath, brandIntake !== "closed")
    || await entityBrandUnavailable(user.id, requestPath)
    || await retestBrandUnavailable(user.id, requestPath)
    || await feedbackBrandUnavailable(user.id, requestPath)
    || await calendarBrandUnavailable(user.id, requestPath)
    || await publicationCitationPathUnavailable(connection, user.id, requestPath)
    || await scopedWorkspaceBrandUnavailable(connection, user.id, requestPath)) notFound();
  const detailBrand = await resolveEvidenceDetailBrand(connection, user.id, requestPath)
    .then((res) => (res.status === "ignored" ? resolveContentVersionBrand(connection, user.id, requestPath) : res))
    .catch(() => ({ status: "ignored" as const }));
  if (detailBrand.status === "unavailable") notFound();
  const initialResourceBrand = detailBrand.status === "matched"
    ? { pathname: detailBrand.pathname, brandId: detailBrand.brandId }
    : null;
  const [isPlatformAdmin, brandContext] = await Promise.all([
    getUserPlatformRole(connection, user.id)
      .then((role) => role === "admin")
      .catch(() => false),
    loadWorkspaceBrandContext(connection, user.id)
      .then((context) => ({ loaded: true as const, ...context }))
      .catch(() => ({ loaded: false as const, brands: [], defaultBrandId: null })),
  ]);
  const locale = await getLocale();
  const messages = getMessages(locale);
  const t = await getTranslator("common");
  const settings = await getTranslator("settings");
  const locationLabels: Record<WorkspaceSectionId, string> = {
    overview: t("overview"),
    assistant: messages.dashboard.assistant,
    admin: t("admin"),
    maintenance: t("maintenance"),
    settings: t("accountSettings"),
    brands: messages.modules.brandsTitle,
    prompts: messages.modules.promptsTitle,
    monitoring: messages.modules.monitoringTitle,
    citations: messages.modules.citationsTitle,
    competitors: messages.modules.competitorsTitle,
    optimization: messages.modules.optimizationTitle,
    content: messages.modules.contentTitle,
    reports: messages.modules.reportsTitle,
    orders: settings("serviceOrders"),
    deliveries: settings("deliveries"),
    entitlements: settings("entitlements"),
    workspace: t("dashboard"),
  };

  return (
    <TooltipProvider>
      <WorkspaceBrandProvider initialResourceBrand={initialResourceBrand}>
        <SidebarProvider>
          <AppSidebar messages={messages.dashboard} modules={messages.modules} brandIntake={brandIntake} isPlatformAdmin={isPlatformAdmin} />
          <SidebarInset className="min-w-0 bg-background print:bg-white">
            <SessionMonitor userId={user.id} />
            <header className="flex min-h-18 flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 sm:px-8 print:hidden">
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <SidebarTrigger aria-label={t("toggleSidebar")} />
                <Separator orientation="vertical" className="h-5!" />
                <WorkspaceLocation currentLocation={t("currentLocation")} labels={locationLabels} />
                <Separator orientation="vertical" className="hidden h-5! sm:block" />
                <BrandSwitcher
                  brands={brandContext.brands}
                  defaultBrandId={brandContext.defaultBrandId}
                  loaded={brandContext.loaded}
                  brandIntake={brandIntake}
                  messages={messages.dashboard}
                />
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <span className="hidden max-w-36 truncate text-xs text-muted-foreground sm:inline">
                  {user.name}
                </span>
                <WorkspaceAccountControls />
              </div>
            </header>
            <main
              id="main-content"
              className="mx-auto w-full max-w-6xl p-5 sm:p-8 lg:p-10 print:max-w-none print:p-0"
            >
              {children}
            </main>
          </SidebarInset>
        </SidebarProvider>
      </WorkspaceBrandProvider>
    </TooltipProvider>
  );
}
