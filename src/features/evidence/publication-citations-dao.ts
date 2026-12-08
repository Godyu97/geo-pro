import "server-only";

import { z } from "zod";
import { queryWithParameters, type QueryConnection, type QueryValue } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { functionalMockMarker } from "../functional-mock/mode.ts";
import { nativeCitationOrigins, sourceModes } from "./contracts.ts";
import { observationChannelJoins } from "./dao.ts";
import { officialChannelKey } from "./overview-contracts.ts";

type CitationWindow = {
  ownerId: string;
  brandId: string;
  normalizedUrl: string;
  from: string;
  to: string;
  endExclusive: boolean;
};

const groupRow = z.object({
  track: z.enum(sourceModes),
  channelId: z.string().nullable(),
  channelVersion: z.int().positive().nullable(),
  complete: z.coerce.number().int().nonnegative(),
  limited: z.coerce.number().int().nonnegative(),
  matches: z.coerce.number().int().nonnegative(),
});

const matchRow = z.object({
  observationId: brandIdSchema,
  question: z.string(),
  capturedAt: z.iso.datetime({ precision: 3 }),
  citationSetState: z.enum(["complete", "partial"]),
});

// Use observation and citation ID order to probe each answer's citations.
// The brand/time index serves ordered scans across answers.
const citationMatch = `o.citation_set_state IN ('complete', 'partial') AND (
  SELECT 1 FROM answer_citation c
  WHERE c.observation_id = o.id AND c.brand_id = o.brand_id
    AND c.normalized_url = ? AND c.citation_origin IN (?, ?)
  ORDER BY c.id
  LIMIT 1
) = 1`;

function observationsInWindow(window: CitationWindow) {
  return {
    sql: `FROM answer_observation o ${observationChannelJoins}
      WHERE o.brand_id = ? AND o.owner_id = ?
        AND o.captured_at >= ? AND o.captured_at ${window.endExclusive ? "<" : "<="} ?
        AND o.evidence_state IN ('complete', 'contested')
        AND o.capture_method <> 'isolated' AND TRIM(o.answer_text) <> ''
        AND REPLACE(o.answer_text, ?, '') = o.answer_text`,
    values: [window.brandId, window.ownerId, window.from, window.to, functionalMockMarker],
  };
}

export function publicationCitationGroupsQuery(window: CitationWindow) {
  const { sql, values } = observationsInWindow(window);
  return {
    sql: `SELECT o.source_mode AS track,
         CASE WHEN r.id IS NOT NULL THEN s.channel_id END AS "channelId",
         CASE WHEN r.id IS NOT NULL THEN s.channel_version END AS "channelVersion",
         SUM(CASE WHEN o.citation_set_state = 'complete' THEN 1 ELSE 0 END) AS complete,
         SUM(CASE WHEN o.citation_set_state <> 'complete' THEN 1 ELSE 0 END) AS limited,
         SUM(CASE WHEN ${citationMatch} THEN 1 ELSE 0 END) AS matches
       ${sql} GROUP BY o.source_mode, "channelId", "channelVersion"
       ORDER BY o.source_mode, "channelId" NULLS LAST, "channelVersion" NULLS LAST`,
    values: [window.normalizedUrl, ...nativeCitationOrigins, ...values],
  };
}

export type PublicationCitationGroup = z.infer<typeof groupRow> & { key: `${(typeof sourceModes)[number]}:${string}` };

export function publicationCitationPageQuery(
  window: CitationWindow,
  group: Pick<PublicationCitationGroup, "track" | "channelId" | "channelVersion">,
  limit: number,
  offset: number,
) {
  const { sql, values } = observationsInWindow(window);
  const groupFilter = group.channelId && group.channelVersion
    ? { sql: "r.id IS NOT NULL AND s.channel_id = ? AND s.channel_version = ?", values: [group.channelId, group.channelVersion] }
    : { sql: "r.id IS NULL", values: [] };
  return {
    sql: `SELECT o.id AS "observationId", o.question_text AS question,
         o.captured_at AS "capturedAt", o.citation_set_state AS "citationSetState"
       ${sql} AND o.source_mode = ? AND ${groupFilter.sql} AND ${citationMatch}
       ORDER BY o.captured_at DESC, o.id DESC LIMIT ? OFFSET ?`,
    values: [
      ...values, group.track, ...groupFilter.values, window.normalizedUrl, ...nativeCitationOrigins, limit, offset,
    ] satisfies QueryValue[],
  };
}

export async function listPublicationCitationGroups(db: QueryConnection, window: CitationWindow) {
  const { sql, values } = publicationCitationGroupsQuery(window);
  return z.array(groupRow).parse(await queryWithParameters(db, sql, values)).map((row): PublicationCitationGroup => ({
    ...row,
    key: `${row.track}:${officialChannelKey(row.channelId, row.channelVersion)}`,
  }));
}

export async function listPublicationCitationMatches(
  db: QueryConnection, window: CitationWindow, group: PublicationCitationGroup, limit: number, offset: number,
) {
  const { sql, values } = publicationCitationPageQuery(window, group, limit, offset);
  return z.array(matchRow).parse(await queryWithParameters(db, sql, values));
}
