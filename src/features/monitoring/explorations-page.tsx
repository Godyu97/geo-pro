import Link from "next/link";
import { WorkspaceJump } from "@/components/layout/workspace-jump";
import { WorkspaceReadError, workspaceActionClass } from "@/components/layout/workspace-read-error";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts.ts";
import { loadOwnedLabels } from "../team-access/commands.ts";
import { listExplorationBrands, listExplorationObservations } from "./exploration-commands.ts";
import type { ExplorationObservationView } from "./exploration-contracts.ts";
import { ExplorationsPanel } from "./explorations-panel";

const entry = "/dashboard/monitoring/explorations";
const overviewHref = "/dashboard/monitoring/overview";

export async function generateMetadata() {
  const t = await getTranslator("explorations");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function ExplorationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await requireSession();
  const [params, locale] = await Promise.all([searchParams, getLocale()]);
  const messages = getMessages(locale).explorations;
  const requested = typeof params.brandId === "string" ? params.brandId : "";
  const parsedBrand = brandIdSchema.safeParse(requested);
  let observations: ExplorationObservationView[] = [];
  let notice: "INVALID_INPUT" | "NOT_FOUND" | null = requested && !parsedBrand.success ? "INVALID_INPUT" : null;
  let loaded;
  const unavailable = () => <WorkspaceReadError title={messages.title} message={messages.SERVICE_UNAVAILABLE}
    reloadHref={parsedBrand.success ? `${entry}?brandId=${encodeURIComponent(parsedBrand.data)}` : entry}
    backHref={overviewHref} backLabel={messages.backMonitoring} logEvent="explorations-page-unavailable" />;

  try {
    const db = getConnection();
    const brands = await listExplorationBrands(db, user.id);
    const labelIds = new Set(brands.map((brand) => brand.id));
    let canWriteSelected = false;
    if (parsedBrand.success) {
      const listed = await listExplorationObservations(db, user.id, parsedBrand.data);
      if ("error" in listed) {
        if (listed.error !== "NOT_FOUND") return unavailable();
        notice = "NOT_FOUND";
      } else {
        observations = listed.observations;
        labelIds.add(parsedBrand.data);
        canWriteSelected = brands.some((brand) => brand.id === parsedBrand.data && brand.canWrite);
      }
    }
    const labels = await loadOwnedLabels(db, [...labelIds]);
    loaded = { brands, labels, canWriteSelected };
  } catch {
    return unavailable();
  }

  const { brands, labels, canWriteSelected } = loaded;
  const selectedBrandId = notice === null && parsedBrand.success ? parsedBrand.data : "";
  const backHref = selectedBrandId ? `${overviewHref}?brandId=${encodeURIComponent(selectedBrandId)}` : overviewHref;
  const canCreate = notice === null && (selectedBrandId ? canWriteSelected : brands.some((brand) => brand.canWrite));
  const enterObservation = <WorkspaceJump href="#exploration-question">{messages.enterObservation}</WorkspaceJump>;
  let primary = observations.length > 0
    ? <WorkspaceJump href="#exploration-observations">{messages.viewObservations}</WorkspaceJump>
    : canCreate
      ? enterObservation
      : brands.length === 0
        ? <Link href="/dashboard/brands" prefetch={false}>{messages.openBrands}</Link>
        : <Link href={backHref} prefetch={false}>{messages.backMonitoring}</Link>;
  const showSeparateBack = notice !== null || observations.length > 0 || canCreate || brands.length === 0;
  if (notice) {
    primary = <Link href={entry} prefetch={false}>{messages.clearBrand}</Link>;
  }

  return (
    <div className="min-w-0 space-y-6">
      <header className="min-w-0 space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{messages.title}</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{messages.description}</p>
        {notice ? <p role="alert" className="text-sm leading-6 text-destructive">{messages[notice]}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button asChild className={workspaceActionClass}>{primary}</Button>
          {observations.length > 0 && canCreate && (
            <Button asChild variant="outline" className={workspaceActionClass}>{enterObservation}</Button>
          )}
          {showSeparateBack && (
            <Button asChild variant="outline" className={workspaceActionClass}>
              <Link href={backHref} prefetch={false}>{messages.backMonitoring}</Link>
            </Button>
          )}
        </div>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{messages.fixtureNote}</p>
      </header>
      <ExplorationsPanel
        brands={brands}
        observations={observations}
        labels={labels}
        selectedBrandId={selectedBrandId}
        canCreate={canCreate}
        blocked={notice !== null}
        idle={requested.length === 0}
        messages={messages}
      />
    </div>
  );
}
