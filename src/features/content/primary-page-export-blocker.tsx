import type { getTranslator } from "@/lib/i18n/server";

export function PrimaryPageExportBlocker({ brandId, sourceBriefId, t }: {
  brandId: string;
  sourceBriefId?: string;
  t: Awaited<ReturnType<typeof getTranslator<"content">>>;
}) {
  const href = sourceBriefId
    ? `/dashboard/content/briefs/${sourceBriefId}?brandId=${encodeURIComponent(brandId)}#brief-primary-page`
    : null;
  return (
    <>
      <span>{t("PRIMARY_PAGE_MISSING")}</span>
      {href ? (
        <>
          {" "}
          <a href={href} className="text-primary underline underline-offset-4">
            {t("openSourceBriefPrimaryPage")}
          </a>
        </>
      ) : null}
    </>
  );
}
