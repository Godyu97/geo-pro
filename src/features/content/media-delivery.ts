import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { activeImageUses } from "../asset-reuse/image-asset-dao.ts";
import { FactDao } from "../brand-facts/dao.ts";
import { usableFactVersions } from "../brand-facts/service.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { mediaKindSchema } from "../local-presence/media-contracts.ts";
import { MediaReviewDao, type MediaReviewRecord } from "../local-presence/media-dao.ts";
import type { MediaDeliveryBlocker } from "./contracts.ts";
import type { ContentVersionRow } from "./dao.ts";

export const maxMediaReviewLinks = 50;
const mediaFingerprintSchema = z.string().regex(/^[a-f0-9]{64}$/);
const linkSchema = z.object({
  kind: mediaKindSchema,
  factId: brandIdSchema,
  factVersionId: brandIdSchema,
  reviewId: brandIdSchema,
  recordedAt: z.iso.datetime({ precision: 3 }),
  fingerprint: mediaFingerprintSchema,
});
const linksSchema = z.array(linkSchema).max(maxMediaReviewLinks);
type Link = z.infer<typeof linkSchema>;
type Scope = { ownerId: string; brandId: string };
type ImageUse = Awaited<ReturnType<typeof activeImageUses>>[number];

export function mediaLinks(version: ContentVersionRow) {
  return linksSchema.parse(JSON.parse(version.mediaReviewLinksJson));
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function mediaMaterial(version: ContentVersionRow, imageUses: readonly ImageUse[]) {
  const attachedIds = z.array(brandIdSchema).parse(JSON.parse(version.imageAssetIdsJson));
  const pins = imageUses
    .map((image) => [image.id, image.assetVersion, image.version] as const)
    .sort(([a], [b]) => a.localeCompare(b, "en"));
  return {
    image: digest([[...attachedIds].sort(), pins]),
    script: digest(version.bodyMarkdown),
  };
}

export async function loadLinkedMediaReviews(db: QueryConnection, scope: Scope, links: readonly Link[]) {
  const ids = [...new Set(links.map((link) => link.reviewId))];
  const records = await new MediaReviewDao(db).reviewsByIds(scope.ownerId, scope.brandId, ids);
  return new Map(records.map((record) => [record.id, record]));
}

export function mediaDeliveryBlockers(
  links: readonly Link[],
  reviews: ReadonlyMap<string, MediaReviewRecord>,
  usableFactIds: ReadonlySet<string>,
  material: ReturnType<typeof mediaMaterial>,
): MediaDeliveryBlocker[] {
  return links.flatMap((link): MediaDeliveryBlocker[] => {
    const record = reviews.get(link.reviewId);
    const key = { reviewId: link.reviewId, factVersionId: link.factVersionId, factId: link.factId, kind: link.kind };
    if (!record || record.kind !== link.kind || record.factVersionId !== link.factVersionId) {
      return [{ ...key, reason: "missing" }];
    }
    if (record.deliver === 0) return [{ ...key, reason: record.reason === "ok" ? "missing" : record.reason }];
    if (!usableFactIds.has(link.factVersionId)) return [{ ...key, reason: "fact_invalid" }];
    if (material[link.kind] !== link.fingerprint) return [{ ...key, reason: "media_changed" }];
    return [];
  });
}

export async function loadMediaDeliveryBlockers(
  db: QueryConnection, scope: Scope, versions: ContentVersionRow[], now: string,
) {
  const linked = versions.map((version) => ({ version, links: mediaLinks(version) }))
    .filter((item) => item.links.length > 0);
  const result = new Map<string, MediaDeliveryBlocker[]>();
  if (!linked.length) return result;

  const links = linked.flatMap((item) => item.links);
  const [reviews, facts, images] = await Promise.all([
    loadLinkedMediaReviews(db, scope, links),
    new FactDao(db, scope).versionsById([...new Set(links.map((link) => link.factVersionId))]),
    activeImageUses(db, scope.ownerId, scope.brandId, linked.map((item) => item.version.id)),
  ]);
  const usable = await usableFactVersions(db, scope, facts, now.slice(0, 10));
  const usableIds = new Set(usable.map((fact) => fact.id));
  const imagesByVersion = Map.groupBy(images, (image) => image.contentVersionId);
  for (const { version, links } of linked) {
    const blockers = mediaDeliveryBlockers(links, reviews, usableIds, mediaMaterial(version, imagesByVersion.get(version.id) ?? []));
    if (blockers.length) result.set(version.id, blockers);
  }
  return result;
}
