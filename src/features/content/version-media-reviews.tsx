import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { getTranslator } from "@/lib/i18n/server";
import type { QueryConnection } from "@/lib/db/connection";
import { MediaReviewDao } from "../local-presence/media-dao.ts";
import { linkMediaReviewAction } from "./actions";
import type { MediaDeliveryBlocker } from "./contracts.ts";
import type { ContentVersionRow } from "./dao.ts";
import { loadMediaDeliveryBlockers, mediaLinks, mediaMaterial } from "./media-delivery.ts";

type Translate = Awaited<ReturnType<typeof getTranslator<"content">>>;

function mediaPageHref(brandId: string, versionId: string) {
  return `/dashboard/content/media-reviews?brandId=${brandId}&versionId=${versionId}#media-check-shown`;
}

export function MediaExportBlockers({ items, brandId, versionId, t }: {
  items?: MediaDeliveryBlocker[];
  brandId: string;
  versionId: string;
  t: Translate;
}) {
  if (!items?.length) return null;
  return (
    <div className="mt-2 space-y-2 text-sm [overflow-wrap:anywhere]">
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.reviewId} className="rounded-lg border px-3 py-2">
            <p className="font-medium">{t(`mediaReason_${item.reason}`)}</p>
            <Link
              className="underline underline-offset-4"
              href={`/dashboard/brands/${brandId}/facts?fact=${item.factId}`}
              prefetch={false}
            >
              {t("mediaFactVersion", { id: item.factVersionId })}
            </Link>
          </li>
        ))}
      </ul>
      <Link href={`/dashboard/content/versions/${versionId}#version-media-reviews`} prefetch={false} className="underline underline-offset-4">
        {t("manageMediaReviews")}
      </Link>
    </div>
  );
}

export async function VersionMediaReviews({ db, version, imageUses, result, t }: {
  db: QueryConnection;
  version: ContentVersionRow;
  imageUses: Parameters<typeof mediaMaterial>[1];
  result: string | string[] | undefined;
  t: Translate;
}) {
  const { id, brandId, ownerId } = version;
  const [options, blockers] = await Promise.all([
    new MediaReviewDao(db).reviewsForBrand(ownerId, brandId),
    loadMediaDeliveryBlockers(db, { ownerId, brandId }, [version], new Date().toISOString()),
  ]);
  const links = mediaLinks(version);
  const blocked = new Set((blockers.get(id) ?? []).map((item) => item.reviewId));
  const material = mediaMaterial(version, imageUses);
  const notice = result === "linked" ? t("mediaLinked")
    : result === "MEDIA_REVIEW_STALE" ? t(result)
    : result ? t("mediaLinkFailed") : null;
  const kindLabel = (kind: "image" | "script") => t(kind === "image" ? "mediaImage" : "mediaScript");

  return (
    <section id="version-media-reviews" tabIndex={-1} aria-labelledby="version-media-title" className="min-w-0 scroll-mt-24 space-y-3 rounded-2xl border bg-card p-5">
      <h2 id="version-media-title" className="text-lg font-semibold">{t("versionMediaTitle")}</h2>
      <p className="max-w-prose text-sm leading-6 text-muted-foreground">{t("versionMediaHint")}</p>
      {notice ? <p role={result === "linked" ? "status" : "alert"} className="text-sm">{notice}</p> : null}
      <Link className="inline-block text-sm underline underline-offset-4" href={mediaPageHref(brandId, id)} prefetch={false}>
        {t("recordMediaCheck")}
      </Link>
      {options.length ? (
        <form action={linkMediaReviewAction} className="min-w-0 space-y-3">
          <input type="hidden" name="brandId" value={brandId} />
          <input type="hidden" name="versionId" value={id} />
          <input type="hidden" name="imageFingerprint" value={material.image} />
          <input type="hidden" name="scriptFingerprint" value={material.script} />
          <div className="min-w-0 space-y-1 text-sm">
            <label htmlFor="version-media-choice">{t("mediaReviewChoice")}</label>
            <select id="version-media-choice" name="reviewId" required defaultValue="" className="block h-10 w-full min-w-0 max-w-full rounded-md border bg-background px-3 sm:max-w-lg">
              <option value="" disabled>{t("mediaChooseReview")}</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {t("mediaOption", {
                    kind: kindLabel(option.kind),
                    result: t(option.deliver ? "mediaPassed" : "blocked"),
                    value: Array.from(option.shownValue).slice(0, 60).join(""),
                    id: option.id.slice(-8),
                  })}
                </option>
              ))}
            </select>
          </div>
          <Button variant="outline" className="h-auto max-w-full whitespace-normal">{t("linkMediaReview")}</Button>
        </form>
      ) : <p className="text-sm text-muted-foreground">{t("mediaReviewsEmpty")}</p>}
      {links.length ? (
        <ul className="space-y-2 text-sm [overflow-wrap:anywhere]">
          {links.map((link) => (
            <li key={link.reviewId} className="rounded-lg border px-3 py-2">
              <p>{t("mediaLinkedReview", {
                kind: kindLabel(link.kind),
                result: t(blocked.has(link.reviewId) ? "blocked" : "mediaPassed"),
                id: link.reviewId,
              })}</p>
              <Link href={`/dashboard/brands/${brandId}/facts?fact=${link.factId}`} prefetch={false} className="underline underline-offset-4">
                {t("mediaFactVersion", { id: link.factVersionId })}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
