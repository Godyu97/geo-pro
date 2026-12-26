import Link from "next/link";
import { WorkspaceJump } from "@/components/layout/workspace-jump";
import { Button } from "@/components/ui/button";
import { getTranslator } from "@/lib/i18n/server";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { readExternalActionTargets } from "../external-connections/commands.ts";

type Preview = NonNullable<Awaited<ReturnType<typeof readExternalActionTargets>>>;
type Target = Preview["targets"][number];
type PreviewCopy = Awaited<ReturnType<typeof getTranslator<"externalConnections">>>;

function availability(t: PreviewCopy, target: Target, action: "draft" | "publish") {
  if (target.status === "revoked") return t("statusRevoked");
  if (action === "publish" && !target.canPublish) return t("previewPublishDenied");
  if (action === "draft" && !target.canDraft) return t("previewDraftDenied");
  if (target.status === "pending") return t("statusPending");
  return t("previewNeedsCms");
}

export async function ExternalActionPreview({ db, actorId, version }: {
  db: QueryConnection;
  actorId: string;
  version: { id: string; brandId: string; title: string; targetChannel: string };
}) {
  const t = await getTranslator("externalConnections");
  const content = await getTranslator("content");
  let preview: Preview | null = null;
  let unavailable = false;
  try {
    preview = await readExternalActionTargets(db, actorId, version.brandId);
  } catch {
    console.error("external-action-targets-unavailable");
    unavailable = true;
  }
  if (!preview && !unavailable) return null;

  return (
    <section aria-labelledby="external-action-preview" className="min-w-0 space-y-4 rounded-2xl border bg-card p-5">
      <h2 id="external-action-preview" tabIndex={-1} className="scroll-mt-5 rounded-sm text-lg font-semibold focus-visible:ring-2 focus-visible:ring-ring">
        {t("previewTitle")}
      </h2>
      <p className="text-sm leading-6">{t("manualMode")}</p>
      {unavailable && <p role="alert" className="text-sm text-destructive">{t("SERVICE_UNAVAILABLE")}</p>}
      {preview && (
        <>
          <p className="text-sm leading-6 text-muted-foreground">{t("previewNote")}</p>
          <dl className="space-y-1 text-sm [overflow-wrap:anywhere]">
            <dt className="font-medium">{t("previewVersion")}</dt>
            <dd>{version.title} · {version.id}</dd>
            <dt className="font-medium">{content("channel")}</dt>
            <dd>{version.targetChannel}</dd>
          </dl>
          {preview.targets.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-sm">{t("previewNoTargets")}</p>
          ) : (
            <ul aria-label={t("previewTargets")} className="space-y-2">
              {preview.targets.map((target) => (
                <li key={target.id} className="min-w-0 space-y-2 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
                  <h3 className="font-medium">{target.label}</h3>
                  <dl className="grid gap-2 sm:grid-cols-2">
                    <div><dt>{t("previewDraft")}</dt><dd className="text-muted-foreground">{availability(t, target, "draft")}</dd></div>
                    <div><dt>{t("canPublish")}</dt><dd className="text-muted-foreground">{availability(t, target, "publish")}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2 [&_a]:h-auto [&_a]:min-h-10 [&_a]:max-w-full [&_a]:whitespace-normal">
        {unavailable && (
          <Button variant="outline" asChild><a href="?preview=external#external-action-preview">{t("reload")}</a></Button>
        )}
        <Button variant="outline" asChild><WorkspaceJump href="#export-preflight-mode">{t("previewManualExport")}</WorkspaceJump></Button>
        <Button variant="outline" asChild><WorkspaceJump href="#publication-backfill-url">{t("previewPublicBackfill")}</WorkspaceJump></Button>
        {preview && (
          <Button variant="outline" asChild>
            <Link href={`/dashboard/settings/connections?brandId=${encodeURIComponent(version.brandId)}`} prefetch={false}>{t("previewConnectionSettings")}</Link>
          </Button>
        )}
      </div>
    </section>
  );
}
