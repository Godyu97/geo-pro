import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { getTranslator } from "@/lib/i18n/server";
import { createInterventionBatchAction } from "./intervention-actions";
import {
  listInterventionBatches,
  listVerifiedInterventionPublications,
  type InterventionBatchView,
  type InterventionPublicationOption,
} from "./intervention-commands";
import { InterventionPageForm, type InterventionPublicationChoice } from "./intervention-page-form";

import { interventionsPath, readRetestWorkspace, reportsPath, retestHref } from "./workspace";
const knownErrors = ["NOT_FOUND", "FORBIDDEN", "INVALID_INPUT"] as const;
const actionClass = "h-auto min-h-10 max-w-full py-2 whitespace-normal";
const summaryClass = "max-w-2xl text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]";
const focusClass = "focus-visible:rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring";

type Translate = Awaited<ReturnType<typeof getTranslator<"interventionBatches">>>;

function isKnownError(value: string | undefined): value is (typeof knownErrors)[number] {
  return knownErrors.some((code) => code === value);
}

async function readWorkspace(actorId: string, brandParam: string | string[] | undefined) {
  try {
    const connection = getConnection();
    const workspace = await readRetestWorkspace(actorId, brandParam, interventionsPath);
    if (workspace.kind !== "ready") return workspace;
    const listed = await listInterventionBatches(connection, actorId, workspace.brand.id);
    if ("error" in listed) return { kind: "notFound" } as const;
    let publications: InterventionPublicationOption[] = [];
    if (workspace.canWrite) {
      const pubList = await listVerifiedInterventionPublications(connection, actorId, workspace.brand.id);
      if ("error" in pubList) return { kind: "notFound" } as const;
      publications = pubList.publications;
    }
    return { ...workspace, batches: listed.batches, publications };
  } catch {
    console.error("intervention-batches-read-unavailable");
    return { kind: "error" } as const;
  }
}

function BatchCard({ batch, canWrite, publications, errorCode, t }: {
  batch: InterventionBatchView;
  canWrite: boolean;
  publications: readonly InterventionPublicationChoice[];
  errorCode: string | undefined;
  t: Translate;
}) {
  const headingId = `intervention-batch-${batch.id}`;

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-5 rounded-2xl border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={headingId} tabIndex={-1} className={`scroll-mt-4 text-lg font-semibold ${focusClass}`}>
          {t(batch.status === "effective" ? "statusEffective" : "statusPending")}
        </h2>
        <p className="text-sm tabular-nums [overflow-wrap:anywhere]">
          {batch.effectiveAt ? t("effectiveLine", { time: batch.effectiveAt }) : t("pendingLine")}
        </p>
      </div>

      <div className="space-y-3">
        <h3 className="text-base font-semibold">{t("pagesHeading")}</h3>
        {batch.pages.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{t("noPages")}</p>
        ) : (
          <ul className="space-y-2">
            {batch.pages.map((page) => (
              <li key={page.id} className="rounded-xl border px-4 py-3 text-sm [overflow-wrap:anywhere]">
                <p>{page.pageKey}</p>
                <p className="mt-1 tabular-nums text-muted-foreground">
                  {page.verifiedAt ? t("verifiedLine", { time: page.verifiedAt }) : t("unverifiedLine")}
                </p>
                {page.publicationId ? (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                    {page.evidenceGrade ? (
                      <span>{t(page.evidenceGrade === "public" ? "gradePublic" : "gradeManual")}</span>
                    ) : null}
                    <Link
                      href={`/dashboard/content/publications/${page.publicationId}`}
                      prefetch={false}
                      className={`inline-flex min-h-10 items-center underline underline-offset-4 ${focusClass}`}
                    >
                      {t("openPublication")}
                    </Link>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {canWrite && (
        <InterventionPageForm
          key={`${batch.updatedAt}:${errorCode ?? ""}`}
          brandId={batch.brandId}
          batchId={batch.id}
          publications={publications}
          labels={{
            pageTitle: t("pageTitle"),
            publicationLabel: t("publicationLabel"),
            publicationNone: t("publicationNone"),
            publicationHint: t("publicationHint"),
            publicationEmpty: t("publicationEmpty"),
            pageKey: t("pageKey"),
            pageKeyHint: t("pageKeyHint"),
            verifiedAt: t("verifiedAt"),
            verifiedAtHint: t("verifiedAtHint"),
            savePage: t("savePage"),
          }}
        />
      )}
    </section>
  );
}

export async function generateMetadata() {
  const t = await getTranslator("interventionBatches");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function InterventionBatchesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSession();
  const params = await searchParams;
  const t = await getTranslator("interventionBatches");
  const errorCode = typeof params.error === "string" ? params.error : undefined;
  const workspace = await readWorkspace(session.user.id, params.brandId);
  if (workspace.kind === "notFound") notFound();
  const ready = workspace.kind === "ready" ? workspace : null;
  const pending = ready?.batches.find((batch) => batch.status === "pending");
  const latest = ready?.batches[0];
  const reportsHref = retestHref(reportsPath, ready?.brand.id);
  const retryHref = retestHref(interventionsPath, typeof params.brandId === "string" ? params.brandId : undefined);
  const summaryKey = workspace.kind === "noBrand" ? "noBrand"
    : ready?.canWrite ? pending ? "taskPending" : latest ? "taskEffective" : "empty"
      : latest ? "readOnly" : "emptyReadOnly";
  const publicationChoices: InterventionPublicationChoice[] = ready ? ready.publications.map((item) => {
    const grade = t(item.evidenceGrade === "public" ? "gradePublic" : "gradeManual");
    return {
      id: item.id,
      pageUrl: item.pageUrl,
      effectiveAt: item.effectiveAt,
      evidenceGrade: item.evidenceGrade,
      optionLabel: t("publicationOption", { url: item.pageUrl, grade, time: item.effectiveAt }),
      previewLabel: t("publicationSelected", { grade, time: item.effectiveAt }),
    };
  }) : [];

  return (
    <div className="min-w-0 max-w-full space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        {ready ? <p className={summaryClass}>{ready.brand.name}</p> : null}
        {workspace.kind === "error" ? (
          <p role="alert" className={summaryClass}>{t("SERVICE_UNAVAILABLE")}</p>
        ) : (
          <p className={summaryClass}>
            {t(summaryKey)}
          </p>
        )}
        {ready && isKnownError(errorCode) ? (
          <p role="alert" className="rounded-xl border bg-card px-4 py-3 text-sm">{t(errorCode)}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {workspace.kind === "error" ? (
            <Button asChild className={actionClass}><a href={retryHref}>{t("reload")}</a></Button>
          ) : null}
          {workspace.kind === "noBrand" ? (
            <Button asChild className={actionClass}><Link href="/dashboard/brands" prefetch={false}>{t("openBrand")}</Link></Button>
          ) : null}
          {pending && ready?.canWrite ? (
            <Button asChild className={actionClass}>
              <a href={`#intervention-page-${pending.id}`}>{t("openRegistration")}</a>
            </Button>
          ) : latest ? (
            <Button asChild className={actionClass}>
              <a href={`#intervention-batch-${latest.id}`}>{t("reviewPages")}</a>
            </Button>
          ) : null}
          {ready?.canWrite ? (
            <form action={createInterventionBatchAction}>
              <input type="hidden" name="brandId" value={ready.brand.id} />
              <Button type="submit" variant={latest ? "outline" : "default"} className={actionClass}>{t("create")}</Button>
            </form>
          ) : null}
          <Button asChild variant="outline" className={actionClass}>
            <Link href={reportsHref} prefetch={false}>{t("backReports")}</Link>
          </Button>
        </div>
      </header>

      {ready ? (
        <>
          {ready.batches.map((batch) => (
            <BatchCard
              key={batch.id}
              batch={batch}
              canWrite={ready.canWrite}
              publications={publicationChoices}
              errorCode={errorCode}
              t={t}
            />
          ))}
          <details className="rounded-2xl border bg-card px-4 py-3 text-sm">
            <summary className={`cursor-pointer font-medium ${focusClass}`}>{t("effectiveRule")}</summary>
            <p className={`mt-2 ${summaryClass}`}>{t("description")}</p>
          </details>
        </>
      ) : null}
    </div>
  );
}
