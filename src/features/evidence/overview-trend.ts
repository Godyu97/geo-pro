import { z } from "zod";
import { aggregateOverviewMetrics, summarizeCoverage, type CoverageAnswer, type CoveragePlanSlot,
  type FixedQuestionDefinition, type OverviewSample } from "./metrics.ts";
import { officialChannelScopeSchema, overviewConditionOptionSchema, type OverviewScope } from "./overview-contracts.ts";
import { isTimeZone } from "../sampling-plans/due-window.ts";

const count = z.int().nonnegative();
const rate = z.object({ value: z.number().min(0).max(1).nullable(), covered: count, judged: count });
const boundary = z.object({
  channel: officialChannelScopeSchema.nullable(),
  condition: overviewConditionOptionSchema.nullable(),
  setId: z.string().nullable(),
  version: z.int().positive().nullable(),
  entity: z.int().positive().nullable(),
});
const pointSchema = boundary.extend({
  date: z.iso.date(), first: z.iso.datetime(), last: z.iso.datetime(),
  planned: count.nullable(), eligible: count.nullable(), samples: count,
  fixed: count.nullable(), small: z.boolean(),
  mentioned: rate, recommended: rate, officialSiteCited: rate,
});
export const trendSchema = z.object({
  timezone: z.string().refine(isTimeZone),
  day: z.array(pointSchema), week: z.array(pointSchema),
});
export type TrendPoint = z.infer<typeof pointSchema>;
type Boundary = z.infer<typeof boundary>;
export type TrendEvent = Boundary & ({ sample: OverviewSample; answer: CoverageAnswer } | { slot: CoveragePlanSlot });

export function shiftDate(date: string, days: number) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekStart(date: string) {
  return shiftDate(date, -((new Date(date).getUTCDay() + 6) % 7));
}

export function segmentKey(b: Boundary) {
  return JSON.stringify([b.channel, b.condition?.value, b.setId, b.version, b.entity]);
}

function instant(event: TrendEvent) {
  return "slot" in event ? event.slot.at : event.sample.capturedAt;
}

// Store only observed windows. The page fills gaps within the requested calendar slice.
export function aggregateTrend(events: TrendEvent[], timezone: string, scope: OverviewScope, now: string,
  hasWebsite: boolean, rosterFor: (b: Boundary, samples: OverviewSample[]) => readonly FixedQuestionDefinition[] | null) {
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, dateStyle: "short" });
  const ordered = events.filter(e => {
    const at = instant(e);
    return ("slot" in e ? e.slot : e.sample).sourceMode === scope.sourceMode
      && (!scope.from || at >= scope.from) && (!scope.to || at <= scope.to) && at <= now;
  });
  const dated = ordered.map(event => ({ event, date: formatter.format(new Date(instant(event))), key: segmentKey(event) }))
    .sort((a, b) => instant(a.event).localeCompare(instant(b.event)) || a.key.localeCompare(b.key));
  function series(weekly: boolean) {
    const groups: { date: string; key: string; events: TrendEvent[] }[] = [];
    for (const item of dated) {
      const date = weekly ? weekStart(item.date) : item.date;
      const previous = groups.at(-1);
      if (previous?.date === date && previous.key === item.key) previous.events.push(item.event);
      else groups.push({ date, key: item.key, events: [item.event] });
    }
    return groups.map(({ date, events }): TrendPoint => {
      const first = events[0];
      const { channel, condition, setId, version, entity } = first;
      const slots = events.flatMap(e => "slot" in e ? [e.slot] : []);
      const observations = events.filter(e => "sample" in e);
      const coverage = summarizeCoverage({ slots, answers: observations.map(e => e.answer), scope, now });
      const samples = observations.map(e => e.sample);
      const roster = rosterFor(first, samples);
      const result = aggregateOverviewMetrics(samples, hasWebsite, roster);
      function metric(kind: "mentioned" | "recommended" | "officialSiteCited") {
        const m = result.metrics[kind];
        return { value: m.equalWeight, covered: m.coveredQuestions, judged: m.pooled.denominator };
      }
      return {
        date, channel, condition, setId, version, entity,
        first: instant(first), last: instant(events[events.length - 1]),
        planned: coverage.status === "ready" ? coverage.planned : null,
        eligible: coverage.status === "ready" ? coverage.eligible : null,
        fixed: roster?.length ?? null, samples: result.sampleCount, small: result.smallSample,
        mentioned: metric("mentioned"), recommended: metric("recommended"), officialSiteCited: metric("officialSiteCited"),
      };
    });
  }
  return { timezone, day: series(false), week: series(true) };
}
