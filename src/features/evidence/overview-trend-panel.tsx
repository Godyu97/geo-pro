import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatPercent } from "@/lib/i18n/format";
import type { Locale } from "@/lib/i18n/locale";
import type { getTranslator } from "@/lib/i18n/server";
import { localWindowId, windowBounds } from "../sampling-plans/due-window";
import type { EvidenceDao } from "./dao";
import type { OverviewPayload } from "./overview-cache";
import { overviewScopePath, trendViewSchema, type OverviewScope } from "./overview-contracts";
import { segmentKey, shiftDate, weekStart, type TrendPoint } from "./overview-trend";
import { channelVersionLabel, conditionScopeLabel } from "./scope-form";

const kinds = ["mentioned", "recommended", "officialSiteCited"] as const;
const colors = ["var(--chart-1)", "var(--chart-3)", "var(--chart-5)"];
const width = 180;

export function OverviewTrendPanel({ overview, scope, params, locale, publications, t }: {
  overview: OverviewPayload;
  scope: OverviewScope;
  params: Record<string, string | string[] | undefined>;
  locale: Locale;
  publications: Awaited<ReturnType<EvidenceDao["overviewPublications"]>>;
  t: Awaited<ReturnType<typeof getTranslator<"evidenceOverview">>>;
}) {
  const { interval, view, end } = trendViewSchema.parse(params);
  const { timezone } = overview.trend;
  const points = overview.trend[interval];
  const step = interval === "week" ? 7 : 1;
  const bucket = (day: string) => step === 7 ? weekStart(day) : day;
  const dateOf = (at: string) => localWindowId(at, timezone)!;
  const now = new Date().toISOString();
  const marks = publications.filter(p => (!scope.from || p.effectiveAt >= scope.from)
    && (!scope.to || p.effectiveAt <= scope.to) && p.effectiveAt <= now)
    .map(p => ({ day: dateOf(p.effectiveAt), grade: t(p.status === "verified_public" ? "trendPublic" : "trendManual") }));
  const earliest = scope.from ? bucket(dateOf(scope.from)) : [points[0]?.date, ...marks.map(m => bucket(m.day))].filter(Boolean).sort()[0];
  const latest = bucket(dateOf(scope.to ?? now));
  const until = end && earliest && bucket(end) >= earliest && bucket(end) < latest ? bucket(end) : latest;
  const start = earliest && earliest > shiftDate(until, -13 * step) ? earliest : shiftDate(until, -13 * step);
  const dates = new Map<string, TrendPoint[]>();
  for (const point of points) {
    if (point.date < start || point.date > until) continue;
    const list = dates.get(point.date) ?? [];
    list.push(point);
    dates.set(point.date, list);
  }
  const columns: { date: string; point?: TrendPoint; split: boolean; marks: string[] }[] = [];
  let previous = points.findLast(point => point.date < start);
  for (let date = start; date <= until; date = shiftDate(date, step)) {
    const items = dates.get(date) ?? [];
    const labels = [...new Set(marks.filter(m => bucket(m.day) === date).map(m => m.day + " · " + m.grade))];
    if (!items.length) columns.push({ date, split: false, marks: labels });
    items.forEach((point, i) => {
      const split = Boolean(previous && segmentKey(previous) !== segmentKey(point));
      columns.push({ date, point, split, marks: i === 0 ? labels : [] });
      previous = point;
    });
  }
  const names = [t("mentionRate"), t("recommendRate"), t("officialCiteRate")];
  const path = (options: Record<string, string>) => overviewScopePath("/dashboard/monitoring/overview", scope)
    + "&" + new URLSearchParams({ interval, view, ...(end && { end }), ...options }) + "#trend";
  function dateCell({ point, date, split, marks }: typeof columns[number]) {
    const multiple = (dates.get(date)?.length ?? 0) > 1;
    const startAt = multiple && point ? point.first : windowBounds(date, timezone)?.start;
    const endAt = multiple && point ? point.last : windowBounds(shiftDate(date, step - 1), timezone)?.end;
    const to = endAt && !multiple ? new Date(Date.parse(endAt) - 1).toISOString() : endAt;
    const href = overviewScopePath("/dashboard/monitoring/overview", {
      ...scope, from: scope.from && startAt && scope.from > startAt ? scope.from : startAt,
      to: scope.to && to && scope.to < to ? scope.to : to,
      channel: point?.channel ?? scope.channel, condition: point?.condition?.value ?? scope.condition,
    });
    return <div className="space-y-1 font-normal [overflow-wrap:anywhere]">
      {split && <strong className="block text-primary">{t("trendBreak")}</strong>}
      {point ? <Link prefetch={false} className="font-semibold text-primary underline" href={href + "#overview-per-question"}>
        {multiple ? dateOf(point.first) : date}
      </Link> : date}
      {point && <div className="text-xs leading-5 text-muted-foreground">
        {point.channel && <div>{channelVersionLabel(point.channel, overview.channelOptions.find(o => o.value === point.channel)?.displayName ?? null, t)}</div>}
        {point.condition && <div>{conditionScopeLabel(point.condition, t)}</div>}
        {t("trendVersions", { set: point.version ? "v" + point.version : "N/A", entity: point.entity ? "v" + point.entity : "N/A" })}
      </div>}
      {marks.map(mark => <p key={mark} className="bg-secondary p-1 text-xs">{mark}</p>)}
    </div>;
  }
  function counts(p?: TrendPoint) {
    return <>{'P '}{p?.planned ?? "N/A"} · E {p?.eligible ?? "N/A"}
      <div>{t("trendSamples")} {p?.samples ?? 0} {p?.small && t("trendSmall")}</div></>;
  }
  function value(p: TrendPoint | undefined, k: typeof kinds[number]) {
    const metric = p?.[k];
    return <>{metric?.value == null ? "N/A" : formatPercent(locale, metric.value)}
      <span className="block text-xs text-muted-foreground">{metric?.covered ?? 0} / {p?.fixed ?? "N/A"} · n={metric?.judged ?? 0}</span></>;
  }
  const chart = view === "chart";
  return <section id="trend" aria-labelledby="trend-heading" className="min-w-0 space-y-4 rounded-2xl border bg-card p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="trend-heading" className="text-lg font-semibold">{t("trendTitle")}</h2>
      <div className="flex flex-wrap gap-2">
        {(["week", "day"] as const).map(unit => <Button key={unit} asChild size="sm" variant={unit === interval ? "default" : "outline"}>
          <Link aria-current={unit === interval ? "true" : undefined} prefetch={false} href={path({ interval: unit })}>{t(unit === "day" ? "trendDay" : "trendWeek")}</Link>
        </Button>)}
        <Button asChild variant="outline" size="sm"><Link prefetch={false} href={path({ view: chart ? "table" : "chart" })}>{t(chart ? "trendTable" : "trendChart")}</Link></Button>
      </div>
    </div>
    <p>{t(scope.sourceMode === "model_api" ? "trackApi" : "trackConsumer")} · {timezone} · {t("trendHint")}</p>
    <p className="text-muted-foreground">{t("trendLegend")}</p>
    {!points.length && <p role="status">{t("trendEmpty")}</p>}
    {earliest && <div tabIndex={0} role="region" aria-label={t("trendTitle")} className="max-w-full overflow-x-auto rounded-lg border focus-visible:ring-2 focus-visible:ring-ring">
      {chart ? <div style={{ width: columns.length * width }}>
        <svg aria-hidden="true" width="100%" height="160" className="bg-muted/30">
          {[10, 80, 150].map(y => <line key={y} y1={y} y2={y} x2="100%" stroke="var(--border)" />)}
          {[100, 50, 0].map(rate => <text key={rate} x="5" y={155 - 1.38 * rate} fill="currentColor" fontSize="11">{rate}%</text>)}
          {columns.map(({ point, split }, i) => {
            const x = (i + 0.5) * width;
            const prior = columns[i - 1]?.point;
            return <g key={i}>
              {split && <line x1={i * width} x2={i * width} y2="160" stroke="currentColor" strokeDasharray="4 5" />}
              {(!point || kinds.every(k => point[k].value == null)) && <text x={x} y="76" textAnchor="middle" fill="currentColor">N/A</text>}
              {kinds.map((k, j) => {
                const rate = point?.[k].value;
                const last = prior?.[k].value;
                if (rate == null) return null;
                const y = 150 - 140 * rate;
                return <g key={k} fill={colors[j]} stroke={colors[j]}>
                  {!split && last != null && <line x1={x - width} y1={150 - 140 * last} x2={x} y2={y} strokeWidth="2" strokeDasharray={["", "7 3", "2 3"][j]} />}
                  {j === 0 ? <circle cx={x} cy={y} r="5" /> : j === 1 ? <rect x={x-4} y={y-4} width="8" height="8" /> : <path d={`M${x} ${y-5}l5 9h-10z`} />}
                </g>;
              })}
            </g>;
          })}
        </svg>
        <div className="flex">{columns.map((col, i) => <div key={i} style={{ width }} className="space-y-2 border-r p-3 text-center">
          {dateCell(col)}<div>{counts(col.point)}</div>
          {kinds.map((k, j) => <div key={k}><span style={{ color: colors[j] }}>{["●","■","▲"][j]}</span> {names[j]} {value(col.point, k)}</div>)}
        </div>)}</div>
      </div> : <table className="w-full min-w-190 text-left">
        <caption className="sr-only">{t("trendTitle")}</caption>
        <thead><tr>{[t("trendDate"), "P / E · " + t("trendSamples"), ...names].map(name => <th key={name} className="p-3" scope="col">{name}</th>)}</tr></thead>
        <tbody>{columns.map((col, i) => <tr key={i} className="border-t">
          <th className="max-w-60 p-3" scope="row">{dateCell(col)}</th><td className="p-3">{counts(col.point)}</td>
          {kinds.map(k => <td className="p-3" key={k}>{value(col.point, k)}</td>)}
        </tr>)}</tbody>
      </table>}
    </div>}
    <div className="flex flex-wrap gap-4 text-primary underline">
      {earliest && start > earliest && <Link prefetch={false} href={path({ end: shiftDate(start, -step) })}>{t("trendEarlier")}</Link>}
      {until < latest && <Link prefetch={false} href={path({ end: shiftDate(until, step * 14) })}>{t("trendLater")}</Link>}
    </div>
  </section>;
}
