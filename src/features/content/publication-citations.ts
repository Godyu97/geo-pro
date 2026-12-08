import "server-only";

import { cache } from "react";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { canReadOriginalAnswer } from "../evidence/commands.ts";
import { normalizeUrl } from "../evidence/normalize-url.ts";
import { listPublicationCitationGroups, listPublicationCitationMatches } from "../evidence/publication-citations-dao.ts";
import { authorizeBrandViewer } from "../team-access/brand-scope.ts";
import type { PublicationStatus } from "./contracts.ts";
import { ContentDao } from "./dao.ts";
import type { PublicationCitationQuery } from "./publication-citation-scope.ts";

const pageSize = 25;

export function publicationCitationGrade(
  publication: { status: PublicationStatus; effectiveAt: string | null },
): "public" | "manual" | null {
  if (!publication.effectiveAt) return null;
  if (publication.status === "verified_public") return "public";
  if (publication.status === "verified_manual") return "manual";
  return null;
}

const readAccess = cache(async (db: QueryConnection, actorId: string, id: string) => {
  if (!brandIdSchema.safeParse(id).success) return null;
  const publication = await new ContentDao(db).getPublicationById(id);
  if (!publication) return null;
  const viewer = await authorizeBrandViewer(db, actorId, publication.brandId);
  if (viewer?.ownerId !== publication.ownerId) return null;
  return { publication, canReadDetails: canReadOriginalAnswer(viewer.role, viewer.isPlatformAdmin) };
});

export async function publicationCitationPathUnavailable(db: QueryConnection, actorId: string, requestPath: string | null) {
  const match = requestPath?.match(/^\/dashboard\/content\/publications\/([^/?]+)\/citations\/?(?:\?|$)/);
  if (!match) return false;
  try {
    return !await readAccess(db, actorId, match[1]);
  } catch {
    return false; // The page can show its retry state if storage is unavailable.
  }
}

export async function canReturnToPublicationCitations(
  db: QueryConnection, actorId: string, publicationId: string, brandId: string,
) {
  const access = await readAccess(db, actorId, publicationId).catch(() => null);
  return access?.canReadDetails && access.publication.brandId === brandId
    && Boolean(publicationCitationGrade(access.publication));
}

export async function readPublicationCitations(
  db: QueryConnection,
  actorId: string,
  publicationId: string,
  query: PublicationCitationQuery,
  now = new Date().toISOString(),
) {
  const access = await readAccess(db, actorId, publicationId);
  if (!access) return { state: "notFound" } as const;
  const { publication, canReadDetails } = access;
  const grade = publicationCitationGrade(publication);
  const from = publication.effectiveAt;
  if (!grade || !from) return { state: "unverified" } as const;
  const asOf = query.asOf && query.asOf >= from && query.asOf <= now ? query.asOf : now;
  const normalizedUrl = normalizeUrl(publication.pageUrl);
  const successor = publication.supersededBy
    ? await new ContentDao(db).getPublication(publication.ownerId, publication.supersededBy)
    : null;
  // A successor can be taken down later. Its recorded first-effective time still ends this window.
  const replacementAt = successor?.effectiveAt && successor.effectiveAt >= from
    && successor.brandId === publication.brandId && successor.targetAccount === publication.targetAccount
    && normalizeUrl(successor.pageUrl) === normalizedUrl ? successor.effectiveAt : null;
  const endExclusive = replacementAt !== null && replacementAt <= asOf;
  const to = endExclusive ? replacementAt : asOf;
  const window = { ownerId: publication.ownerId, brandId: publication.brandId, normalizedUrl, from, to, endExclusive };
  const groups = await listPublicationCitationGroups(db, window);
  const selected = groups.find(({ key }) => key === query.group)
    ?? groups.find(({ matches }) => matches > 0) ?? groups[0];
  const pageCount = Math.max(1, Math.ceil((selected?.matches ?? 0) / pageSize));
  const page = canReadDetails ? Math.min(query.page ?? 1, pageCount) : 1;
  const matches = canReadDetails && selected?.matches
    ? await listPublicationCitationMatches(db, window, selected, pageSize, (page - 1) * pageSize)
    : [];
  return {
    state: "ready" as const,
    grade, from, to, asOf, endExclusive, groups, selected, page, pageCount, matches,
    canReadDetails,
    pageUrl: canReadDetails ? publication.pageUrl : null,
  };
}
