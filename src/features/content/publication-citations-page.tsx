import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth/session";
import { getConnection } from "@/lib/db/connection";
import { formatNumber } from "@/lib/i18n/format";
import { getLocale, getTranslator } from "@/lib/i18n/server";
import {
  publicationCitationAnswerPath, publicationCitationQuery, publicationCitationsPath,
} from "./publication-citation-scope";
import { readPublicationCitations } from "./publication-citations";

export async function generateMetadata() {
  const t = await getTranslator("publicationCitations");
  return { title: t("title"), robots: { index: false, follow: false } };
}

export default async function PublicationCitationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ publicationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { user } = await requireSession();
  const { publicationId } = await params;
  const parsed = publicationCitationQuery(await searchParams);
  const [t, overview, evidence, locale] = await Promise.all([
    getTranslator("publicationCitations"), getTranslator("evidenceOverview"), getTranslator("evidence"), getLocale(),
  ]);
  const base = publicationCitationsPath(publicationId);
  const result = await readPublicationCitations(getConnection(), user.id, publicationId, parsed.success ? parsed.data : {})
    .catch(() => {
      console.error("publication-citations-read-unavailable");
      return { state: "unavailable" } as const;
    });
  if (result.state === "notFound") notFound();
  if (result.state === "unverified") redirect(`/dashboard/content/publications/${publicationId}`);
  if (!parsed.success && result.state === "ready") redirect(base);
  const back = (
    <Button asChild variant="outline">
      <Link prefetch={false} href={`/dashboard/content/publications/${publicationId}`}>{t("backToPublication")}</Link>
    </Button>
  );
  const heading = <h1 className="wrap-anywhere text-2xl font-semibold tracking-tight">{t("title")}</h1>;
  if (result.state === "unavailable") {
    return (
      <section className="min-w-0 space-y-3">
        {heading}
        <p role="alert">{t("unavailable")}</p>
        <div className="flex flex-wrap gap-2">
          <Button asChild><a href={publicationCitationsPath(publicationId, parsed.success ? parsed.data : {})}>{t("retry")}</a></Button>
          {back}
        </div>
      </section>
    );
  }

  const { from, to, endExclusive, grade, groups, selected, matches, page, pageCount, asOf, canReadDetails, pageUrl } = result;
  const scope = { group: selected?.key, asOf, page };
  const formatter = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3, hourCycle: "h23",
    timeZoneName: "short",
  });
  const timestamp = (value: string) => <time dateTime={value}>{formatter.format(new Date(value))}</time>;
  const groupLabel = (group: NonNullable<typeof selected>) => [
    overview(group.track === "model_api" ? "trackApi" : "trackConsumer"),
    group.channelId && group.channelVersion
      ? overview("channelVersionOption", { name: group.channelId, version: formatNumber(locale, group.channelVersion) })
      : overview("unknownOfficialChannelVersion"),
  ].join(" · ");
  const empty = !selected ? "noSamples" : selected.matches ? null
    : selected.complete ? "noMatchesWithCoverage" : "noCompleteCoverage";

  return (
    <div className="min-w-0 space-y-6">
      <header className="min-w-0 space-y-3">
        {heading}
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">{t("scopeNote")}</p>
        {back}
      </header>
      <section className="min-w-0 space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
        <div className="min-w-0 space-y-2">
          <Badge variant="secondary">{t(grade)}</Badge>
          {pageUrl ? <p className="wrap-anywhere text-sm">{pageUrl}</p> : null}
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-muted-foreground">{t("windowStart")}</dt><dd>{timestamp(from)}</dd></div>
            <div>
              <dt className="text-muted-foreground">{t(endExclusive ? "windowReplacement" : "windowQuery")}</dt>
              <dd>{timestamp(to)}</dd>
            </div>
          </dl>
        </div>
        {selected && groups.length > 1 ? (
          <form action={base} method="get" className="flex min-w-0 flex-wrap items-end gap-2">
            <input type="hidden" name="asOf" value={asOf} />
            <label className="grid min-w-0 max-w-full gap-1 text-sm">
              <span>{t("trackAndChannel")}</span>
              <select name="group" defaultValue={selected.key} className="min-h-10 min-w-0 max-w-full rounded-md border bg-background px-2">
                {groups.map((group) => <option key={group.key} value={group.key}>{groupLabel(group)}</option>)}
              </select>
            </label>
            <Button type="submit" variant="outline">{overview("applyFilters")}</Button>
          </form>
        ) : selected ? <p className="wrap-anywhere text-sm">{groupLabel(selected)}</p> : null}
        {selected ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-3">
            {(["matches", "complete", "limited"] as const).map((count) => (
              <div key={count}>
                <dt className="text-muted-foreground">{t(count)}</dt>
                <dd className="text-base font-semibold tabular-nums">{formatNumber(locale, selected[count])}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {empty ? <p role="status" className="text-sm">{t(empty)}</p> : null}
        {!canReadDetails ? <p className="text-sm text-muted-foreground">{t("summaryOnly")}</p> : null}
      </section>
      {matches.length > 0 ? (
        <ul className="min-w-0 space-y-3" aria-label={t("matches")}>
          {matches.map((match) => (
            <li key={match.observationId} id={`answer-${match.observationId}`} className="min-w-0 space-y-2 rounded-2xl border bg-card p-4 sm:p-5">
              <h2 className="wrap-anywhere font-semibold">{match.question}</h2>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>{timestamp(match.capturedAt)}</span>
                <Badge variant="outline">{t(match.citationSetState === "partial" ? "partial" : "completeSet")}</Badge>
              </div>
              <Button asChild variant="outline">
                <Link prefetch={false} href={publicationCitationAnswerPath(match.observationId, publicationId, scope)}>
                  {evidence("openEvidence")}
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {canReadDetails && pageCount > 1 ? (
        <nav aria-label={t("pagination")} className="flex flex-wrap items-center gap-3 text-sm">
          {page > 1 ? (
            <Button asChild variant="outline">
              <Link prefetch={false} href={publicationCitationsPath(publicationId, { ...scope, page: page - 1 })}>{t("previous")}</Link>
            </Button>
          ) : null}
          <span>{t("page", { page: formatNumber(locale, page), total: formatNumber(locale, pageCount) })}</span>
          {page < pageCount ? (
            <Button asChild variant="outline">
              <Link prefetch={false} href={publicationCitationsPath(publicationId, { ...scope, page: page + 1 })}>{t("next")}</Link>
            </Button>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
