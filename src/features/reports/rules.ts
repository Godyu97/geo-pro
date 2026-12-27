import {
  describeSearchConditionDiff,
  type ConditionChangeReason,
  type SearchConditionScope,
} from "../evidence/search-eligibility.ts";
import { fullDayComparisonWindows } from "../formal-retest/rules.ts";
import { isTimeZone, localWindowId, windowBounds } from "../sampling-plans/due-window.ts";
import { orderedWindowBounds } from "./window-observations.ts";
import type { WindowSample } from "./contracts.ts";
import type { ReportConclusion, ReportGrade } from "./types.ts";

export type MatchKey = string;
type ComparisonSample = WindowSample & {
  scopeKey?: string;
  conditionScope?: SearchConditionScope;
};

export type QueryStat = {
  queryId: string;
  queryVersion: string;
  before: { numerator: number; denominator: number; rate: number | null; observationIds: string[] };
  after: { numerator: number; denominator: number; rate: number | null; observationIds: string[] };
  sourceMissing: boolean;
};

export type ExcludedQuery = {
  queryId: string;
  queryVersion: string;
  side: "before" | "after" | "both";
  reason: "modified" | "missing_side" | "not_judgable" | "brand_question" | "scope_mismatch";
  conditionChanges?: ConditionChangeReason[];
};

export type ComparisonResult = {
  grade: ReportGrade;
  conclusion: ReportConclusion;
  commonQueryCount: number;
  frozenQueryCount: number;
  before: number | null;
  after: number | null;
  deltaPp: number | null;
  included: QueryStat[];
  excluded: ExcludedQuery[];
  sourceMissing: boolean;
  causality: "not_established";
};

type SideAgg = {
  queryId: string;
  queryVersion: string;
  numerator: number;
  denominator: number;
  rate: number | null;
  observationIds: string[];
  sourceMissing: boolean;
  brandQuestion: boolean;
  judgable: boolean;
  scopeKey?: string;
  conditionScope?: SearchConditionScope;
};

function matchKey(sample: ComparisonSample): MatchKey {
  return JSON.stringify([
    sample.queryId,
    sample.queryVersion,
    sample.track,
    sample.channelVersion,
    sample.protocolVersion,
    sample.analysisRuleVersion,
    sample.region,
    String(sample.entityVersion),
    sample.scopeKey,
  ]);
}

function aggregateSide(samples: ComparisonSample[]): Map<MatchKey, SideAgg> {
  const map = new Map<MatchKey, SideAgg>();
  for (const sample of samples) {
    const key = matchKey(sample);
    const current = map.get(key) ?? {
      queryId: sample.queryId,
      queryVersion: sample.queryVersion,
      numerator: 0,
      denominator: 0,
      rate: null,
      observationIds: [],
      sourceMissing: false,
      brandQuestion: Boolean(sample.brandQuestion),
      judgable: false,
      scopeKey: sample.scopeKey,
      conditionScope: sample.conditionScope,
    };
    if (sample.sourceMissing) current.sourceMissing = true;
    if (sample.brandQuestion) current.brandQuestion = true;
    if (sample.judgable && sample.denominator > 0) {
      current.observationIds.push(sample.observationId);
      current.judgable = true;
      current.numerator += sample.numerator;
      current.denominator += sample.denominator;
    }
    map.set(key, current);
  }
  for (const value of map.values()) {
    value.rate = value.denominator > 0 ? value.numerator / value.denominator : null;
  }
  return map;
}

function equalWeight(rates: Array<number | null>): number | null {
  const usable = rates.filter((rate): rate is number => rate != null);
  if (usable.length === 0) return null;
  return usable.reduce((sum, rate) => sum + rate, 0) / usable.length;
}

function conclude(before: number | null, after: number | null): ReportConclusion {
  if (before == null || after == null) return "inconclusive";
  const delta = after - before;
  if (Math.abs(delta) <= 1e-9) return "unchanged";
  return delta > 0 ? "improved" : "declined";
}

function collectConditionDiffs(
  beforeScopes: readonly SearchConditionScope[],
  afterScopes: readonly SearchConditionScope[],
): ConditionChangeReason[] {
  const diffs = new Set<ConditionChangeReason>();
  for (const left of beforeScopes) {
    for (const right of afterScopes) {
      for (const reason of describeSearchConditionDiff(left, right)) diffs.add(reason);
    }
  }
  return [...diffs];
}

function versionsByQueryId(map: Map<MatchKey, SideAgg>): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const item of map.values()) {
    const set = result.get(item.queryId) ?? new Set<string>();
    set.add(item.queryVersion);
    result.set(item.queryId, set);
  }
  return result;
}

/** Compare two windows using shared match keys; modified queryIds across versions are excluded. */
export function compareWindows(beforeSamples: ComparisonSample[], afterSamples: ComparisonSample[]): ComparisonResult {
  const beforeMap = aggregateSide(beforeSamples);
  const afterMap = aggregateSide(afterSamples);
  const beforeVersions = versionsByQueryId(beforeMap);
  const afterVersions = versionsByQueryId(afterMap);
  const excluded: ExcludedQuery[] = [];
  const included: QueryStat[] = [];
  let sourceMissing = false;

  const modifiedQueryIds = new Set<string>();
  for (const queryId of new Set([...beforeVersions.keys(), ...afterVersions.keys()])) {
    const versions = new Set([...(beforeVersions.get(queryId) ?? []), ...(afterVersions.get(queryId) ?? [])]);
    if (versions.size > 1) modifiedQueryIds.add(queryId);
  }

  for (const queryId of modifiedQueryIds) {
    const versions = [...(beforeVersions.get(queryId) ?? []), ...(afterVersions.get(queryId) ?? [])];
    excluded.push({
      queryId,
      queryVersion: [...new Set(versions)].join("->"),
      side: "both",
      reason: "modified",
    });
  }

  const allKeys = new Set([...beforeMap.keys(), ...afterMap.keys()]);
  const sharedScopes = new Set<string>();
  const sharedConditionScopes: SearchConditionScope[] = [];
  for (const [key, before] of beforeMap) {
    const after = afterMap.get(key);
    if (before.scopeKey && before.judgable && after?.judgable && !modifiedQueryIds.has(before.queryId)) {
      sharedScopes.add(before.scopeKey);
      if (before.conditionScope) sharedConditionScopes.push(before.conditionScope);
    }
  }
  const beforeScopesByQuery = new Map<string, SearchConditionScope[]>();
  const afterScopesByQuery = new Map<string, SearchConditionScope[]>();
  for (const item of beforeMap.values()) {
    if (!item.conditionScope) continue;
    const list = beforeScopesByQuery.get(item.queryId) ?? [];
    list.push(item.conditionScope);
    beforeScopesByQuery.set(item.queryId, list);
  }
  for (const item of afterMap.values()) {
    if (!item.conditionScope) continue;
    const list = afterScopesByQuery.get(item.queryId) ?? [];
    list.push(item.conditionScope);
    afterScopesByQuery.set(item.queryId, list);
  }
  for (const key of [...allKeys].sort()) {
    const before = beforeMap.get(key);
    const after = afterMap.get(key);
    const item = before ?? after;
    if (!item) continue;
    const { queryId, queryVersion } = item;
    if (modifiedQueryIds.has(queryId)) continue;

    if (!before || !after) {
      const isScopeMismatch = beforeVersions.has(queryId) && afterVersions.has(queryId);
      const conditionChanges = isScopeMismatch
        ? collectConditionDiffs(beforeScopesByQuery.get(queryId) ?? [], afterScopesByQuery.get(queryId) ?? [])
        : [];
      excluded.push({
        queryId,
        queryVersion,
        side: before ? "before" : "after",
        reason: isScopeMismatch ? "scope_mismatch" : "missing_side",
        ...(conditionChanges.length > 0 ? { conditionChanges } : {}),
      });
      continue;
    }

    if (before.brandQuestion || after.brandQuestion) {
      excluded.push({
        queryId: before.queryId,
        queryVersion: before.queryVersion,
        side: "both",
        reason: "brand_question",
      });
      continue;
    }

    if (!before.judgable || !after.judgable || before.denominator <= 0 || after.denominator <= 0) {
      excluded.push({
        queryId: before.queryId,
        queryVersion: before.queryVersion,
        side: !before.judgable && !after.judgable ? "both" : !before.judgable ? "before" : "after",
        reason: "not_judgable",
      });
      continue;
    }

    if (sharedScopes.size > 1) {
      const conditionChanges = collectConditionDiffs(sharedConditionScopes, sharedConditionScopes);
      excluded.push({
        queryId,
        queryVersion,
        side: "both",
        reason: "scope_mismatch",
        ...(conditionChanges.length > 0 ? { conditionChanges } : {}),
      });
      continue;
    }

    if (before.sourceMissing || after.sourceMissing) sourceMissing = true;
    included.push({
      queryId: before.queryId,
      queryVersion: before.queryVersion,
      before: {
        numerator: before.numerator,
        denominator: before.denominator,
        rate: before.rate,
        observationIds: before.observationIds,
      },
      after: {
        numerator: after.numerator,
        denominator: after.denominator,
        rate: after.rate,
        observationIds: after.observationIds,
      },
      sourceMissing: before.sourceMissing || after.sourceMissing,
    });
  }

  const beforeRate = equalWeight(included.map((item) => item.before.rate));
  const afterRate = equalWeight(included.map((item) => item.after.rate));
  const commonQueryCount = included.length;
  const grade: ReportGrade = commonQueryCount >= 3 ? "exploratory" : "incomparable";
  const deltaPp = grade === "exploratory" && beforeRate != null && afterRate != null
    ? (afterRate - beforeRate) * 100
    : null;
  const conclusion: ReportConclusion = grade === "incomparable" ? "incomparable" : conclude(beforeRate, afterRate);

  return {
    grade,
    conclusion,
    commonQueryCount,
    frozenQueryCount: new Set([...beforeSamples, ...afterSamples]
      .filter((sample) => !sample.brandQuestion).map((sample) => sample.queryId)).size,
    before: beforeRate,
    after: afterRate,
    deltaPp,
    included,
    excluded,
    sourceMissing,
    causality: "not_established",
  };
}

export type LoopGate = {
  allowedIntent: "business_loop" | "diagnostic";
  loopCompleted: boolean;
  reason: string | null;
};

/** Overall report grade across metrics: exploratory if at least one metric qualifies. */
export function resolveComparisonGrade(grades: readonly ReportGrade[]): ReportGrade {
  return grades.includes("exploratory") ? "exploratory" : "incomparable";
}

/** Business-loop reports require a verified publication effective_at and a comparable grade. */
export function resolveLoopGate(input: {
  requestedIntent: "business_loop" | "diagnostic";
  effectiveAt: string | null | undefined;
  grade?: ReportGrade;
}): LoopGate {
  if (input.requestedIntent === "diagnostic") {
    return { allowedIntent: "diagnostic", loopCompleted: false, reason: null };
  }
  if (!input.effectiveAt || !Number.isFinite(Date.parse(input.effectiveAt))) {
    return {
      allowedIntent: "diagnostic",
      loopCompleted: false,
      reason: "publication-not-verified",
    };
  }
  if (!input.grade) return { allowedIntent: "business_loop", loopCompleted: false, reason: null };
  if (input.grade === "incomparable") {
    return {
      allowedIntent: "business_loop",
      loopCompleted: false,
      reason: "comparison-incomparable",
    };
  }
  return { allowedIntent: "business_loop", loopCompleted: true, reason: null };
}

/** Local calendar midnights, including time zones with daylight saving changes. */
export function expectedD7WindowBounds(effectiveAt: string, timezone: string) {
  if (!isTimeZone(timezone) || !Number.isFinite(Date.parse(effectiveAt))) return null;
  const day = localWindowId(effectiveAt, timezone);
  if (!day) return null;
  const bounds = orderedWindowBounds(fullDayComparisonWindows(day, "d7"), timezone);
  return bounds.error ? null : bounds;
}

export type D7TodoSettlementCandidate = {
  brandId: string;
  publicationId: string | null;
  effectiveAt: string | null;
  track: "model_api" | "consumer_ui";
  timezone: string;
  entityVersion: number;
  dueAt: string;
};

export type D7SnapshotSettlementCandidate = Omit<D7TodoSettlementCandidate, "dueAt"> & {
  intent: "business_loop" | "diagnostic";
  grade: ReportGrade;
  loopCompleted: boolean;
  bounds: {
    before: { start: number; endExclusive: number };
    after: { start: number; endExclusive: number };
  };
};

/** Strictly match a D+7 todo against a comparable business-loop snapshot across all 7 dimensions. */
export function matchesD7TodoSettlement(input: {
  todo: D7TodoSettlementCandidate;
  snapshot: D7SnapshotSettlementCandidate;
  nowIso: string;
}): boolean {
  const { todo, snapshot, nowIso } = input;
  if (snapshot.intent !== "business_loop" || snapshot.grade !== "exploratory" || !snapshot.loopCompleted) {
    return false;
  }
  if (todo.brandId !== snapshot.brandId) return false;
  if (!todo.publicationId || !snapshot.publicationId || todo.publicationId !== snapshot.publicationId) return false;
  if (!todo.effectiveAt || !snapshot.effectiveAt) return false;
  const todoEffectiveMs = Date.parse(todo.effectiveAt);
  const snapEffectiveMs = Date.parse(snapshot.effectiveAt);
  if (!Number.isFinite(todoEffectiveMs) || !Number.isFinite(snapEffectiveMs) || todoEffectiveMs !== snapEffectiveMs) {
    return false;
  }
  if (todo.track !== snapshot.track) return false;
  if (!isTimeZone(todo.timezone) || todo.timezone !== snapshot.timezone) return false;
  if (todo.entityVersion !== snapshot.entityVersion) return false;

  const expected = expectedD7WindowBounds(todo.effectiveAt, todo.timezone);
  if (!expected) return false;

  const nowMs = Date.parse(nowIso);
  const todoDueMs = Date.parse(todo.dueAt);
  if (!Number.isFinite(nowMs) || !Number.isFinite(todoDueMs)) return false;
  if (todoDueMs !== expected.after.endExclusive || nowMs < todoDueMs) return false;

  return snapshot.bounds.before.start === expected.before.start
    && snapshot.bounds.before.endExclusive === expected.before.endExclusive
    && snapshot.bounds.after.start === expected.after.start
    && snapshot.bounds.after.endExclusive === expected.after.endExclusive;
}

/**
 * D+7 due instant using brand timezone calendar days.
 * The observation window starts the next local midnight after effective_at and runs 7 full local days.
 */
export function computeD7DueAt(effectiveAt: string, timezone: string, nowIso: string): {
  dueAt: string;
  due: boolean;
  elapsedFullDays: number;
  remainingFullDays: number;
  progressOnly: boolean;
} {
  const tz = isTimeZone(timezone) ? timezone : "Asia/Shanghai";
  const effectiveDay = localWindowId(effectiveAt, tz);
  if (effectiveDay) {
    const windows = fullDayComparisonWindows(effectiveDay, "d7");
    const startBounds = windowBounds(windows.after.start, tz);
    const dueBounds = windowBounds(windows.after.endExclusive, tz);
    if (startBounds && dueBounds) {
      const startMs = Date.parse(startBounds.start);
      const dueMs = Date.parse(dueBounds.start);
      const nowMs = Date.parse(nowIso);
      const due = nowMs >= dueMs;
      let elapsedFullDays: number;
      let remainingFullDays: number;
      if (due) {
        elapsedFullDays = 7;
        remainingFullDays = 0;
      } else if (nowMs < startMs) {
        elapsedFullDays = 0;
        remainingFullDays = 7;
      } else {
        const nowLocalDay = localWindowId(nowIso, tz);
        const rawElapsed = nowLocalDay
          ? Math.floor((Date.parse(`${nowLocalDay}T00:00:00Z`) - Date.parse(`${windows.after.start}T00:00:00Z`)) / 86_400_000)
          : Math.floor((nowMs - startMs) / 86_400_000);
        elapsedFullDays = Math.min(7, Math.max(0, rawElapsed));
        remainingFullDays = Math.max(0, 7 - elapsedFullDays);
      }
      return {
        dueAt: new Date(dueMs).toISOString().replace(/\.\d{3}Z$/, ".000Z"),
        due,
        elapsedFullDays,
        remainingFullDays,
        progressOnly: !due,
      };
    }
  }
  const effective = new Date(effectiveAt);
  const now = new Date(nowIso);
  // Fallback to UTC+8 calendar date components if timezone resolution fails.
  const offsetMs = 8 * 60 * 60 * 1000;
  const local = new Date(effective.getTime() + offsetMs);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  const nextMidnightUtc = Date.UTC(y, m, d + 1, 0, 0, 0) - offsetMs;
  const dueMs = nextMidnightUtc + 7 * 24 * 60 * 60 * 1000;
  const elapsedMs = Math.max(0, now.getTime() - nextMidnightUtc);
  const elapsedFullDays = Math.min(7, Math.floor(elapsedMs / (24 * 60 * 60 * 1000)));
  const remainingFullDays = Math.max(0, 7 - elapsedFullDays);
  const due = now.getTime() >= dueMs;
  return {
    dueAt: new Date(dueMs).toISOString().replace(/\.\d{3}Z$/, ".000Z"),
    due,
    elapsedFullDays,
    remainingFullDays,
    progressOnly: !due,
  };
}

/** Reject full D+7 settlement when the D+7 observation window has not yet reached dueAt. */
export function isD7WindowNotDue(input: {
  effectiveAt: string | null | undefined;
  timezone: string;
  afterEndExclusiveMs: number;
  nowIso: string;
}): boolean {
  if (!input.effectiveAt) return false;
  const d7 = computeD7DueAt(input.effectiveAt, input.timezone, input.nowIso);
  const dueMs = Date.parse(d7.dueAt);
  return !d7.due && Number.isFinite(dueMs) && input.afterEndExclusiveMs >= dueMs;
}
