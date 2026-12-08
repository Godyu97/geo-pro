import { z } from "zod";
import { brandIdSchema } from "../brands/contracts.ts";
import { sourceModes } from "../evidence/contracts.ts";
import { officialChannelScopeSchema } from "../evidence/overview-contracts.ts";

const citationGroupSchema = z.templateLiteral([z.enum(sourceModes), ":", z.string()]).refine((value) => {
  if (value.length > 94) return false;
  return officialChannelScopeSchema.safeParse(value.slice(value.indexOf(":") + 1)).success;
});
const querySchema = z.object({
  group: citationGroupSchema.optional(),
  asOf: z.iso.datetime({ precision: 3 }).optional(),
  page: z.string().regex(/^[1-9]\d{0,8}$/).transform(Number).optional(),
});

export type PublicationCitationQuery = z.infer<typeof querySchema>;

export function publicationCitationQuery(search: Record<string, string | string[] | undefined>) {
  return querySchema.safeParse({ group: search.group, asOf: search.asOf, page: search.page });
}

export function publicationCitationsPath(publicationId: string, scope: PublicationCitationQuery = {}) {
  return `/dashboard/content/publications/${publicationId}/citations${citationQueryString(scope)}`;
}

export function publicationCitationAnswerPath(observationId: string, publicationId: string, scope: PublicationCitationQuery) {
  return `/dashboard/monitoring/evidence/${observationId}${citationQueryString(scope, publicationId)}`;
}

function citationQueryString(scope: PublicationCitationQuery, publicationId?: string) {
  const params = new URLSearchParams();
  if (publicationId) params.set("citingPublication", publicationId);
  if (scope.group) params.set("group", scope.group);
  if (scope.asOf) params.set("asOf", scope.asOf);
  if (scope.page && scope.page > 1) params.set("page", String(scope.page));
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function publicationCitationReturn(search: Record<string, string | string[] | undefined>) {
  const publicationId = brandIdSchema.safeParse(search.citingPublication);
  const scope = publicationCitationQuery(search);
  return publicationId.success && scope.success ? { publicationId: publicationId.data, scope: scope.data } : null;
}
