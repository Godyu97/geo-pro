import { z } from "zod";
import { brandIdSchema } from "../brands/contracts.ts";
import type { sourceModes } from "../evidence/contracts.ts";
import { citationSelectionSchema, supportScopeFromFields, type CitationSelection, type SupportScope } from "./contracts.ts";

type SourcePage = CitationSelection & { version?: number; filters: SupportScope };
type SourceWorkspace = { brandId: string; track: (typeof sourceModes)[number] };

export const competitorVersionSchema = z.string().regex(/^[1-9]\d{0,15}$/).transform(Number).pipe(z.int().positive());

function appendSourcePage(query: URLSearchParams, page: SourcePage) {
  if (page.version !== undefined) query.set("version", String(page.version));
  for (const [key, value] of Object.entries(page.filters)) {
    if (value) query.set(key, value);
  }
  if (page.after) query.set("after", page.after);
  if (page.citationId) query.set("citationId", page.citationId);
}

export function competitorSourcesPath(workspace: SourceWorkspace, page: SourcePage) {
  const query = new URLSearchParams(workspace);
  appendSourcePage(query, page);
  return `/dashboard/monitoring/competitors?${query}`;
}

export function sourceCitationAnswerPath(observationId: string, citationId: string, page: SourcePage) {
  const query = new URLSearchParams({ sourceCitation: citationId });
  appendSourcePage(query, page);
  return `/dashboard/monitoring/evidence/${observationId}?${query}#citation-${citationId}`;
}

export function sourceCitationReturn(search: Record<string, string | string[] | undefined>) {
  const target = brandIdSchema.safeParse(search.sourceCitation);
  const version = competitorVersionSchema.optional().safeParse(search.version);
  const filters = supportScopeFromFields(search);
  const selection = citationSelectionSchema.safeParse(search);
  if (!target.success || !version.success || !filters.success || !selection.success) return null;
  const { after, citationId } = selection.data;
  if (citationId && citationId !== target.data) return null;
  return { targetId: target.data, page: { version: version.data, filters: filters.data, after, citationId } };
}
