import type { ReactNode } from "react";
import Link from "next/link";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getLocale, getMessages, getTranslator } from "@/lib/i18n/server";
import { brandIdSchema } from "../brands/contracts";
import { authorizeBrandActor, workspaceBrandViewer } from "../team-access/brand-scope";
import { Button } from "@/components/ui/button";
import { listActionDrafts } from "./action-drafts";
import { checkPagesAction } from "./actions";
import { listPrioritizedTasks } from "./commands";
import { ActionDraftPanel } from "./draft-panel";
import { parseOptimizationFilter } from "./filters";
import { OptimizationTaskWorkspace } from "./task-list-workspace";

const actionClass = "h-auto min-h-9 max-w-full whitespace-normal text-left";
const fieldClass = "w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function OptimizationHeader({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="min-w-0 space-y-3">
      <h1 className="wrap-anywhere text-2xl font-semibold tracking-tight">{title}</h1>
      {children}
    </header>
  );
}

export async function generateMetadata() {
  const t = await getTranslator("optimization");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function OptimizationListPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const locale = await getLocale();
  const messages = getMessages(locale);
  const t = await getTranslator("optimization");
  const connection = getConnection();
  const requested = typeof params.brandId === "string" && params.brandId.trim() ? params.brandId.trim() : undefined;
  const validRequest = requested ? brandIdSchema.safeParse(requested).success : true;
  const scope = validRequest ? await workspaceBrandViewer(connection, session.user.id, requested) : null;
  const brandId = scope?.brandId;
  const brandsAction = (
    <Button asChild className={actionClass}>
      <Link href="/dashboard/brands" prefetch={false}>{t("goBrands")}</Link>
    </Button>
  );

  if (!brandId) {
    return (
      <OptimizationHeader title={t("title")}>
        {requested ? (
          <p role="alert" className="max-w-2xl text-sm leading-7">{t("NOT_FOUND")}</p>
        ) : (
          <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("noBrand")}</p>
        )}
        {brandsAction}
      </OptimizationHeader>
    );
  }

  const filter = parseOptimizationFilter(params);
  const [listed, drafts, writeScope] = await Promise.all([
    listPrioritizedTasks(connection, session.user.id, brandId, 50, filter),
    listActionDrafts(connection, session.user.id, brandId),
    authorizeBrandActor(connection, session.user.id, brandId, "write"),
  ]);
  const canWrite = Boolean(writeScope);
  if ("error" in listed) {
    return (
      <OptimizationHeader title={t("title")}>
        <p role="alert" className="max-w-2xl text-sm leading-7">{t(listed.error)}</p>
        {brandsAction}
      </OptimizationHeader>
    );
  }

  const hasTasks = listed.tasks.length > 0;
  const overviewHref = `/dashboard/monitoring/overview?brandId=${encodeURIComponent(brandId)}`;

  return (
    <div className="min-w-0 space-y-8">
      <OptimizationHeader title={t("title")}>
        <p className="max-w-2xl text-sm leading-7 text-muted-foreground">{t("description")}</p>
        <Button asChild variant={hasTasks ? "outline" : "default"} className={actionClass}>
          <Link href={overviewHref} prefetch={false}>{t("viewEvidenceOverview")}</Link>
        </Button>
      </OptimizationHeader>

      <OptimizationTaskWorkspace
        key={`${brandId}:${filter.q}:${filter.status}:${filter.priority}:${filter.cluster}`}
        locale={locale}
        brandId={brandId}
        filter={filter}
        tasks={listed.tasks}
        totalCount={listed.totalCount}
        clusters={listed.clusters}
        canWrite={canWrite}
        openTasksTitle={t("openTasks")}
        messages={messages.optimization}
        evidenceMessages={messages.evidenceOverview}
      />

      {"error" in drafts ? (
        <p role="alert" className="text-sm">{t(drafts.error)}</p>
      ) : (
        <ActionDraftPanel
          locale={locale}
          brandId={brandId}
          drafts={drafts.drafts}
          canWrite={canWrite}
          messages={messages.optimization}
        />
      )}

      {canWrite ? (
        <section className="min-w-0 space-y-3 rounded-2xl border bg-card p-5">
          <h2 className="text-lg font-semibold">{t("checkPagesTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("checkPagesHint")}</p>
          <form action={checkPagesAction} className="space-y-3">
            <input type="hidden" name="brandId" value={brandId} />
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">{t("urlsLabel")}</span>
              <textarea
                name="urls"
                rows={3}
                required
                className={fieldClass}
                placeholder="https://example.com/page"
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">{t("fixtureStatus")}</span>
              <select name="fixtureStatus" defaultValue="ok" className={fieldClass}>
                <option value="ok">{t("fixtureReachable")}</option>
                <option value="restricted">{t("fixtureRestricted")}</option>
                <option value="error">{t("fixtureReadError")}</option>
              </select>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">{t("fixtureBody")}</span>
              <textarea name="fixtureBody" rows={3} className={fieldClass} />
            </label>
            <Button type="submit" variant="outline" className={actionClass}>{t("runCheck")}</Button>
          </form>
        </section>
      ) : null}
    </div>
  );
}
