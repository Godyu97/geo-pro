import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts.ts";
import { loadOwnedLabels } from "../team-access/commands.ts";
import { listPinnableMonitoringRuns, listSamplingProtocols } from "./protocol-commands.ts";
import type { SamplingProtocolRunOption } from "./protocol-contracts.ts";
import { ProtocolsPanel } from "./protocols-panel";

const protocolsPath = "/dashboard/monitoring/protocols";
const overviewPath = "/dashboard/monitoring/overview";
const actionClass = "min-h-10 whitespace-normal text-center";

export async function generateMetadata() {
  const t = await getTranslator("samplingProtocols");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function SamplingProtocolsPage({ searchParams }: {
  searchParams: Promise<{ brandId?: string | string[] }>;
}) {
  const { user } = await requireSession();
  const { brandId } = await searchParams;
  const selected = brandIdSchema.optional().safeParse(brandId);
  if (!selected.success) notFound();
  const brandPath = selected.data ? `/dashboard/brands/${selected.data}` : undefined;
  const returnPath = selected.data ? `${protocolsPath}?brandId=${selected.data}` : protocolsPath;
  const locale = await getLocale();
  const t = await getTranslator("samplingProtocols");
  const tm = await getTranslator("monitoring");
  const messages = getMessages(locale).samplingProtocols;
  let workspace;
  let labels: Awaited<ReturnType<typeof loadOwnedLabels>> = [];
  let runs: SamplingProtocolRunOption[] = [];
  try {
    const connection = getConnection();
    workspace = await listSamplingProtocols(connection, user.id, selected.data);
    if (workspace) {
      const frozenBrandIds = new Set(
        workspace.protocols.filter((protocol) => protocol.status === "frozen").map((protocol) => protocol.brandId),
      );
      const pinnableBrandIds = workspace.brands
        .filter((brand) => brand.canPin && frozenBrandIds.has(brand.id))
        .map((brand) => brand.id);
      [labels, runs] = await Promise.all([
        loadOwnedLabels(connection, workspace.brands.map((brand) => brand.id)),
        listPinnableMonitoringRuns(connection, user.id, pinnableBrandIds),
      ]);
    }
  } catch {
    console.error("sampling-protocols-page-unavailable");
    workspace = undefined;
  }
  if (workspace === null) notFound();
  if (workspace === undefined) {
    return (
      <header className="min-w-0 space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p role="alert" className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("SERVICE_UNAVAILABLE")}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild className={actionClass}>
            <a href={returnPath}>{t("reload")}</a>
          </Button>
          <Button asChild variant="outline" className={actionClass}>
            <Link href={brandPath ?? overviewPath} prefetch={false}>{t(brandPath ? "backBrand" : "backMonitoring")}</Link>
          </Button>
        </div>
      </header>
    );
  }
  const currentBrand = labels.find((label) => label.brandId === selected.data);
  const runLabels = {
    tracks: {
      model_api: tm("model_api"),
      consumer_ui: tm("consumer_ui"),
    },
    statuses: {
      queued: tm("statusQueued"),
      running: tm("statusRunning"),
      paused: tm("statusPaused"),
      succeeded: tm("statusSucceeded"),
      partial: tm("statusPartial"),
      failed: tm("statusFailed"),
      cancelled: tm("statusCancelled"),
    },
  };
  return (
    <div className="min-w-0 space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        {currentBrand && <p className="font-medium wrap-anywhere">{currentBrand.name}</p>}
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{t("description")}</p>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{t("fixtureNote")}</p>
        <div className="flex flex-wrap gap-2">
          {workspace.brands.length === 0 ? (
            <Button asChild className={actionClass}>
              <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
            </Button>
          ) : workspace.brands.some((brand) => brand.canWrite) && (
            <Button asChild className={actionClass}>
              <a href="#protocol-brand">{t("startDraft")}</a>
            </Button>
          )}
          {workspace.protocols.length > 0 && (
            <Button asChild variant="outline" className={actionClass}>
              <a href="#protocol-families">{t("browseProtocols")}</a>
            </Button>
          )}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={brandPath ?? overviewPath} prefetch={false}>{t(brandPath ? "backBrand" : "backMonitoring")}</Link>
          </Button>
        </div>
      </header>
      <ProtocolsPanel
        brands={workspace.brands}
        protocols={workspace.protocols}
        pins={workspace.pins}
        runs={runs}
        labels={labels}
        messages={messages}
        runLabels={runLabels}
        returnPath={returnPath}
      />
    </div>
  );
}
