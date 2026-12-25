import "server-only";

import { randomUUID } from "node:crypto";
import { parseOfficialSamplingConfig } from "@/lib/ai/official-sampling";
import { resolveEffectiveSearchPricing } from "@/lib/ai/search-pricing";
import { getConnection } from "@/lib/db/connection";
import { FactDao } from "../brand-facts/dao";
import { BrandDao } from "../brands/dao";
import { brandIdSchema } from "../brands/contracts";
import { CapabilityDao } from "../capabilities/dao";
import { readUserCapabilities } from "../capabilities/service";
import { PromptDao } from "../prompts/dao";
import { QuotaDao } from "../quotas/dao";
import { grantState } from "../quotas/ledger";
import { SamplingPlanDao } from "../sampling-plans/dao";
import { SamplingDueDao } from "../sampling-plans/due-dao";
import { windowIdSchema } from "../sampling-plans/contracts";
import { readOfficialPlanWindow } from "../sampling-plans/official-registration";
import { readRunForViewer } from "./commands";
import { MonitoringDao } from "./dao";
import type { PlanRegistrationError, PreviewRequest } from "./contracts";
import { authorizeBrandViewer, workspaceBrandViewer } from "../team-access/brand-scope";
import { SamplingProtocolDao } from "./protocol-dao";
import {
  classifyMonitoringReadiness,
  summarizeFactReadiness,
  summarizePromptSet,
  summarizeSamplingGrant,
} from "./readiness.ts";
import { selectPlanRegistrationChannels, selectRegistrationPromptSet } from "./rules.ts";

export type PlanRegistrationPreset = {
  planId: string;
  version: number;
  track: "model_api" | "consumer_ui";
  channelIds: string[];
  missingChannelIds: string[];
  repeats: 1 | 2 | 3;
  currency: string;
  boundPromptSetId: string | null;
  window?: NonNullable<PreviewRequest["planWindow"]> & { costMinor: number };
};

export async function readRegistration(actorId: string, brandId?: string, promptSetId?: string, planId?: string, windowId?: string) {
  try {
    const connection = getConnection();
    const brands = new BrandDao(connection);
    const requested = brandId === undefined ? null : brandIdSchema.safeParse(brandId);
    if (requested && !requested.success) return { kind: "not-found" as const };
    const hasPlanParam = planId !== undefined;
    const requestedPlan = planId === undefined ? null : brandIdSchema.safeParse(planId.trim());
    const scope = requested?.success
      ? await authorizeBrandViewer(connection, actorId, requested.data)
      : await workspaceBrandViewer(connection, actorId, undefined);
    if (!scope) return requested?.success ? { kind: "not-found" as const } : { kind: "no-brand" as const };
    const selected = await brands.version(scope.ownerId, scope.brandId);
    if (!selected) return requested?.success ? { kind: "not-found" as const } : { kind: "no-brand" as const };
    if (selected.status === "archived") return { kind: "archived" as const };
    const brand = { id: selected.id, name: selected.fields.name };
    const quotas = new QuotaDao(connection);
    const promptDao = new PromptDao(connection, brand.id);
    const planDao = new SamplingPlanDao(connection);
    const monitoringDao = new MonitoringDao(connection);
    const [versions, capabilities, grant, ledger, recent, planVersions, protocols] = await Promise.all([
      promptDao.versions(),
      readUserCapabilities(),
      quotas.grant(brand.id, "sampling"),
      quotas.ledger(brand.id, "sampling"),
      monitoringDao.recent(brand.id, 10),
      requestedPlan?.success ? planDao.versions(scope.ownerId, requestedPlan.data) : Promise.resolve([]),
      new SamplingProtocolDao(connection).frozenForBrand(scope.ownerId, brand.id),
    ]);
    if (!capabilities.items) return { kind: "unavailable" as const, traceId: capabilities.traceId };
    const time = new Date().toISOString();
    let planError: PlanRegistrationError | null = null;
    let planPreset: PlanRegistrationPreset | null = null;
    let planPromptSetId: string | undefined;

    if (hasPlanParam) {
      const latestPlan = planVersions[planVersions.length - 1] ?? null;
      if (!requestedPlan?.success || !latestPlan || latestPlan.brandId !== brand.id || latestPlan.ownerId !== scope.ownerId) {
        planError = "PLAN_MISMATCH";
      } else if (latestPlan.phase !== "active") {
        planError = "PLAN_NOT_ACTIVE";
      } else if (windowId !== undefined) {
        if (!windowIdSchema.safeParse(windowId).success) return { kind: "not-found" as const };
        const window = await readOfficialPlanWindow(connection, latestPlan, windowId, time);
        if ("runId" in window) return { kind: "existing-run" as const, runId: window.runId };
        if ("error" in window) {
          planError = window.error;
        } else {
          planPromptSetId = window.promptSetId;
          const channel = capabilities.items.find((item) => item.channelId === window.slot.channelId && item.kind === "model_api");
          planPreset = {
            planId: latestPlan.id,
            version: latestPlan.version,
            track: "model_api",
            channelIds: channel ? [channel.channelId] : [],
            missingChannelIds: channel ? [] : [window.slot.channelId],
            repeats: latestPlan.repeatCount,
            currency: latestPlan.currency,
            boundPromptSetId: window.promptSetId,
            window: { planId: latestPlan.id, version: latestPlan.version, windowId, slotId: window.slot.id, costMinor: window.slot.costMinor },
          };
        }
      } else {
        const dueDao = new SamplingDueDao(connection);
        const [planSlots, dueRuns] = await Promise.all([
          planDao.slotsForPlans(scope.ownerId, [latestPlan.id]),
          dueDao.runsForPlan(scope.ownerId, latestPlan.id),
        ]);
        if (latestPlan.promptSetId) {
          planPromptSetId = latestPlan.promptSetId;
        } else {
          const latestDueWithSet = [...dueRuns].reverse().find((row) => row.promptSetId !== null);
          if (latestDueWithSet?.promptSetId) {
            planPromptSetId = latestDueWithSet.promptSetId;
          } else {
            const latestAcceptedRun = [...dueRuns].reverse().find((row) => row.monitoringRunId !== null);
            if (latestAcceptedRun?.monitoringRunId) {
              const linkedRun = await monitoringDao.runForOwner(scope.ownerId, latestAcceptedRun.monitoringRunId);
              if (linkedRun && linkedRun.brandId === brand.id) {
                planPromptSetId = linkedRun.promptSetId;
              }
            }
          }
        }
        const channelSelection = selectPlanRegistrationChannels(
          planSlots.map((slot) => ({
            id: slot.id,
            channelId: slot.channelId,
            at: slot.at,
            status: slot.status,
            manual: slot.manual === 1,
          })),
          capabilities.items.map((item) => ({ channelId: item.channelId, kind: item.kind })),
          time,
        );
        planPreset = {
          planId: latestPlan.id,
          version: latestPlan.version,
          track: channelSelection.track,
          channelIds: channelSelection.channelIds,
          missingChannelIds: channelSelection.missingChannelIds,
          repeats: latestPlan.repeatCount,
          currency: latestPlan.currency,
          boundPromptSetId: latestPlan.promptSetId,
        };
      }
    }

    const effectivePromptSetParam = planError ? undefined : (planPromptSetId ?? promptSetId);
    const effectiveRequestedPromptSet = effectivePromptSetParam === undefined
      ? null
      : brandIdSchema.safeParse(effectivePromptSetParam.trim());
    const extraMatched = effectiveRequestedPromptSet?.success
      && !versions.some((item) => item.id === effectiveRequestedPromptSet.data)
      ? await promptDao.version(effectiveRequestedPromptSet.data)
      : null;
    const promptSelection = planError
      ? { sets: versions, selectedPromptSetId: null, promptSetMismatch: false }
      : selectRegistrationPromptSet(versions, effectivePromptSetParam, extraMatched);
    const officialConfig = parseOfficialSamplingConfig(process.env);
    return {
      kind: "ready" as const,
      brand,
      role: scope.role ?? "read_only",
      planError,
      planPreset,
      selectedPromptSetId: promptSelection.selectedPromptSetId,
      promptSetMismatch: promptSelection.promptSetMismatch,
      sets: promptSelection.sets.map((item) => ({
        id: item.id,
        version: item.version,
        region: item.region,
        language: item.language,
        questionCount: item.content.questions.filter((question) => question.status === "confirmed").length,
        naturalCount: item.content.questions.filter((question) => question.status === "confirmed" && question.primary).length,
      })),
      protocols: protocols.map(({ id, protocolId, version, targetRegion, timezone, newSessionRequired, searchRequired, searchPolicy }) => ({
        id, protocolId, version, targetRegion, timezone, searchPolicy,
        newSessionRequired: newSessionRequired === 1,
        searchRequired: searchRequired === 1,
      })),
      channels: capabilities.items.map((item) => {
        const tablePricing = officialConfig.success && item.productEntry === officialConfig.data.productEntry
          ? officialConfig.data.priceTable.models[item.modelVersion]?.searchTool
          : undefined;
        const resolved = resolveEffectiveSearchPricing(item.searchPricing ?? null, tablePricing);
        return {
          channelId: item.channelId,
          kind: item.kind,
          displayName: item.displayName,
          eligibility: item.eligibility,
          nativeSearch: item.nativeSearch,
          modelVersion: item.modelVersion,
          searchRequired: item.searchRequired,
          searchPricing: resolved.pricing,
          pricingConflict: resolved.conflict,
          version: item.version,
        };
      }),
      grant: grant && grantState(grant, time) === "active" ? {
        version: grant.version,
        currency: grant.currency,
        countLimit: grant.countLimit,
        budgetMinor: grant.budgetMinor,
        reserved: ledger.reserved,
        committedMinor: ledger.committedMinor,
      } : null,
      recent: recent.map((item) => ({
        id: item.id,
        track: item.track,
        questionCount: item.questionCount,
        naturalCount: item.naturalCount,
        channelCount: item.channelCount,
        repeatCount: item.repeatCount,
        slotCount: item.slotCount,
        createdAt: item.createdAt,
      })),
    };
  } catch {
    const traceId = randomUUID();
    console.error("monitoring-registration-unavailable", { traceId });
    return { kind: "unavailable" as const, traceId };
  }
}

export async function readBrandMonitoringReadiness(ownerId: string, brand: {
  id: string;
  status: "active" | "archived";
  website: string;
}, historical: boolean) {
  try {
    const connection = getConnection();
    const quotas = new QuotaDao(connection);
    const [sets, capabilities, grant, ledger, facts, frozen] = await Promise.all([
      new PromptDao(connection, brand.id).versions(),
      readUserCapabilities(),
      quotas.grant(brand.id, "sampling"),
      quotas.ledger(brand.id, "sampling"),
      new FactDao(connection, { ownerId, brandId: brand.id }).latestVersions(),
      new SamplingProtocolDao(connection).latestFrozenForBrand(ownerId, brand.id),
    ]);
    if (!capabilities.items) return { kind: "unavailable" as const, traceId: capabilities.traceId };
    const time = new Date().toISOString();
    const state = grantState(grant, time);
    const samplingGrant = summarizeSamplingGrant({
      state,
      version: grant?.version ?? null,
      currency: grant?.currency ?? null,
      countLimit: grant?.countLimit ?? 0,
      budgetMinor: grant?.budgetMinor ?? 0,
      reserved: ledger.reserved,
      settled: ledger.settled,
      committedMinor: ledger.committedMinor,
    });
    const latest = sets[0] ?? null;
    const promptSet = summarizePromptSet(latest ? {
      id: latest.id,
      version: latest.version,
      region: latest.region,
      language: latest.language,
      questions: latest.content.questions,
    } : null);
    const factSummary = summarizeFactReadiness(facts, time.slice(0, 10));
    return {
      kind: "ready" as const,
      promptSet,
      grant: samplingGrant,
      facts: factSummary,
      protocol: frozen ? {
        id: frozen.protocolId,
        version: frozen.version,
        targetRegion: frozen.targetRegion,
        timezone: frozen.timezone,
        newSessionRequired: frozen.newSessionRequired === 1,
        searchRequired: frozen.searchRequired === 1,
      } : null,
      report: classifyMonitoringReadiness({
        brandStatus: brand.status,
        historical,
        websiteEmpty: brand.website.trim().length === 0,
        promptSet,
        channels: capabilities.items.map((item) => ({
          channelId: item.channelId,
          kind: item.kind,
          displayName: item.displayName,
          eligibility: item.eligibility,
          version: item.version,
        })),
        grant: samplingGrant,
      }),
    };
  } catch {
    const traceId = randomUUID();
    console.error("monitoring-readiness-unavailable", { traceId });
    return { kind: "unavailable" as const, traceId };
  }
}

export async function readOwnedRun(actorId: string, runId: string) {
  try {
    const connection = getConnection();
    const view = await readRunForViewer(connection, actorId, runId);
    if (!view) return null;
    const { run } = view;
    const { ownerId, slots } = run;
    const [prompt, protocol, planLinks] = await Promise.all([
      new PromptDao(connection, run.brandId).version(run.promptSetId),
      new SamplingProtocolDao(connection).pinForRun(ownerId, run.id),
      new SamplingDueDao(connection).dueRunsForMonitoringRun(ownerId, run.brandId, run.id),
    ]);
    const [planLink, secondLink] = planLinks;
    const text = new Map((prompt?.content.questions ?? []).map((question) => [question.id, question.text]));
    const channelVersions = [...new Map(slots.map((slot) => [
      `${slot.channelId}:${slot.channelVersion}`,
      { channelId: slot.channelId, version: slot.channelVersion },
    ])).values()];
    const channelNames = channelVersions.length > 0
      ? await new CapabilityDao(connection).displayNamesForVersions(channelVersions)
      : new Map<string, string>();
    return {
      ...run,
      role: view.role,
      canReadOriginal: view.canReadOriginal,
      entityVersion: prompt?.entityVersion ?? null,
      protocol,
      planWindow: planLink && !secondLink ? { planId: planLink.planId, windowId: planLink.windowId } : null,
      slots: slots.map((slot) => ({
        ...slot,
        questionText: text.get(slot.questionId) ?? slot.questionId,
        channelDisplayName: channelNames.get(`${slot.channelId}:${slot.channelVersion}`) ?? null,
      })),
    };
  } catch {
    const traceId = randomUUID();
    console.error("monitoring-run-read-unavailable", { traceId });
    return { traceId };
  }
}
