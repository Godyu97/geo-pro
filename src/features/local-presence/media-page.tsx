import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts.ts";
import { loadOwnedLabels } from "../team-access/commands.ts";
import { listMediaReviews, readMediaReviewsForBrand } from "./media-commands.ts";
import { MediaReviewsPanel } from "./media-panel";

const entry = "/dashboard/content/media-reviews";
const actionClass = "h-auto min-h-10 max-w-full whitespace-normal text-center";

export async function generateMetadata() {
  const t = await getTranslator("mediaReviews");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function MediaReviewsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const { user } = await requireSession();
  const params = searchParams ? await searchParams : {};
  if (Array.isArray(params.brandId)) notFound();
  const requestedBrandId = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  if (requestedBrandId !== undefined && !brandIdSchema.safeParse(requestedBrandId).success) notFound();

  const versionId = brandIdSchema.safeParse(params.versionId);
  const locale = await getLocale();
  const t = await getTranslator("mediaReviews");
  const messages = getMessages(locale).mediaReviews;
  const context = new URLSearchParams();
  if (requestedBrandId) context.set("brandId", requestedBrandId);
  if (requestedBrandId && versionId.success) context.set("versionId", versionId.data);
  const retryHref = context.size ? `${entry}?${context}` : entry;
  const contentHref = requestedBrandId ? `/dashboard/content?brandId=${encodeURIComponent(requestedBrandId)}` : "/dashboard/content";
  const back = (
    <Button asChild variant="outline" className={actionClass}>
      <Link href={contentHref} prefetch={false}>{messages.backContent}</Link>
    </Button>
  );

  let loaded:
    | { kind: "not-found" }
    | { kind: "ready"; workspace: Awaited<ReturnType<typeof listMediaReviews>>; labels: { brandId: string; name: string }[] };
  try {
    const db = getConnection();
    const workspace = requestedBrandId
      ? await readMediaReviewsForBrand(db, user.id, requestedBrandId)
      : await listMediaReviews(db, user.id);
    if ("error" in workspace) {
      loaded = { kind: "not-found" };
    } else {
      const labels = await loadOwnedLabels(db, workspace.readableBrandIds);
      loaded = { kind: "ready", workspace, labels };
    }
  } catch {
    const traceId = randomUUID();
    console.error("media-reviews-page-unavailable", { traceId });
    return (
      <header className="min-w-0 space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p role="alert" className="text-sm leading-7 text-destructive">{t("SERVICE_UNAVAILABLE")}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild className={actionClass}>
            <a href={retryHref}>{messages.reload}</a>
          </Button>
          {back}
        </div>
        <p className="text-xs break-all text-muted-foreground">{t("trace", { id: traceId })}</p>
      </header>
    );
  }
  if (loaded.kind === "not-found") notFound();

  const { workspace, labels } = loaded;
  const hasReadableBrands = workspace.readableBrandIds.length > 0;
  const canWrite = workspace.brands.length > 0;
  const selectedId = requestedBrandId
    ?? workspace.brands[0]?.id
    ?? workspace.readableBrandIds[0]
    ?? null;
  const hasFacts = selectedId ? workspace.facts.some((fact) => fact.brandId === selectedId) : false;
  const hasReviews = workspace.reviews.length > 0;
  const fillCheck = <a href="#media-check-brand">{messages.fillCheck}</a>;
  const viewChecks = <a href="#media-check-history">{messages.viewChecks}</a>;

  let primary = hasReviews ? viewChecks : canWrite ? fillCheck : null;
  if (!hasReadableBrands) {
    primary = <Link href="/dashboard/brands" prefetch={false}>{messages.openBrands}</Link>;
  } else if (canWrite && !hasFacts && selectedId) {
    primary = <Link href={`/dashboard/brands/${selectedId}/facts`} prefetch={false}>{messages.openFacts}</Link>;
  }

  return (
    <div className="min-w-0 space-y-6">
      <header className="min-w-0 space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{t("description")}</p>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">{t("fixtureNote")}</p>
        {!hasReadableBrands && <p className="max-w-3xl rounded-xl border border-dashed bg-card p-4 text-sm text-muted-foreground">{messages.noBrands}</p>}
        <div className="flex min-w-0 flex-wrap gap-2">
          {primary ? <Button asChild className={actionClass}>{primary}</Button> : null}
          {hasReviews && canWrite && (
            <Button asChild variant="outline" className={actionClass}>
              {hasFacts ? fillCheck : viewChecks}
            </Button>
          )}
          {requestedBrandId && versionId.success ? (
            <Button asChild variant="outline" className={actionClass}>
              <Link href={`/dashboard/content/versions/${versionId.data}#version-media-reviews`} prefetch={false}>{messages.backVersion}</Link>
            </Button>
          ) : back}
        </div>
      </header>
      <MediaReviewsPanel
        key={selectedId}
        brands={workspace.brands}
        hasReadableBrands={hasReadableBrands}
        facts={workspace.facts}
        reviews={workspace.reviews}
        labels={labels}
        messages={messages}
        initialBrandId={workspace.brands[0]?.id ?? null}
      />
    </div>
  );
}
