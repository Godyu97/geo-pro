import "server-only";

import { matchesNetwork, matchesProtocol } from "../../lib/ai/native-search.ts";
import type { QueryConnection } from "../../lib/db/connection.ts";
import { brandIdSchema } from "../brands/contracts.ts";
import { CapabilityDao } from "../capabilities/dao.ts";
import { formalRunEligibility } from "../capabilities/rules.ts";
import { ContentDao } from "../content/dao.ts";
import { PromptDao } from "../prompts/dao.ts";
import { authorizeBrandActor } from "../team-access/brand-scope.ts";
import { MonitoringDao } from "./dao.ts";
import { SamplingProtocolDao } from "./protocol-dao.ts";

export async function readPublicationRetest(db: QueryConnection, actorId: string, brandId: string, publicationId: string, runId?: string) {
  if (!brandIdSchema.safeParse(brandId).success || !brandIdSchema.safeParse(publicationId).success
    || (runId !== undefined && !brandIdSchema.safeParse(runId).success)) return null;
  const scope = await authorizeBrandActor(db, actorId, brandId, "write");
  if (!scope) return null;
  const publication = await new ContentDao(db).getPublicationById(publicationId);
  if (!publication || publication.ownerId !== scope.ownerId || publication.brandId !== scope.brandId
    || !publication.effectiveAt || !["verified_public", "verified_manual"].includes(publication.status)) return null;
  const monitoring = new MonitoringDao(db);
  const [recent, selected] = await Promise.all([
    monitoring.recent(brandId, 30),
    runId ? monitoring.runForOwner(scope.ownerId, runId) : null,
  ]);
  if (runId && (!selected || selected.brandId !== brandId)) return null;
  const runs = recent.map(({ id, track, createdAt, promptSetVersion, slotCount }) => ({ id, track, createdAt, promptSetVersion, slotCount }));
  if (!selected) return { runs, selected: null, issue: null, preset: null };
  if (!runs.some((run) => run.id === selected.id)) runs.unshift(selected);
  const protocolDao = new SamplingProtocolDao(db);
  const [pin, slots, prompt] = await Promise.all([
    protocolDao.pinForRun(scope.ownerId, selected.id),
    monitoring.slots([selected.id]),
    new PromptDao(db, brandId).version(selected.promptSetId),
  ]);
  const protocol = pin?.brandId === brandId ? await protocolDao.versionForOwner(scope.ownerId, pin.protocolId, pin.version) : null;
  if (!protocol || protocol.brandId !== brandId || protocol.status !== "frozen") {
    return { runs, selected, issue: "retestMissingProtocol" as const, preset: null };
  }
  if ((selected.track === "model_api" && !matchesNetwork(selected.requestedNetworkMode, selected.searchPolicy))
    || !matchesProtocol(protocol.searchPolicy, selected.searchPolicy)
    || !prompt || prompt.version !== selected.promptSetVersion || prompt.region !== selected.region || prompt.language !== selected.language
    || protocol.targetRegion !== selected.region || (protocol.searchRequired === 1 && selected.requestedNetworkMode !== "on")) {
    return { runs, selected, issue: "retestMissingScope" as const, preset: null };
  }
  const channels = [...new Map(slots.map(({ channelId, channelVersion }) =>
    [`${channelId}:${channelVersion}`, { channelId, version: channelVersion }])).values()];
  const versions = await new CapabilityDao(db).latestByIds(channels.map((channel) => channel.channelId));
  const now = new Date().toISOString();
  if (slots.length !== selected.slotCount || channels.length !== selected.channelCount || channels.some((channel) => {
    const version = versions.find((item) => item.channelId === channel.channelId);
    return !version || version.kind !== selected.track || version.version !== channel.version || formalRunEligibility(version, now) !== "eligible";
  })) {
    return { runs, selected, issue: "retestChannelChanged" as const, preset: null };
  }
  return {
    runs, selected, issue: null,
    preset: {
      runId: selected.id, promptSetId: selected.promptSetId, entityVersion: prompt.entityVersion,
      searchPolicy: selected.searchPolicy,
      protocol: { searchPolicy: protocol.searchPolicy, id: protocol.id, protocolId: protocol.protocolId, version: protocol.version, targetRegion: protocol.targetRegion,
        timezone: protocol.timezone, newSessionRequired: protocol.newSessionRequired === 1, searchRequired: protocol.searchRequired === 1 },
      channels, repeats: selected.repeatCount, track: selected.track, network: selected.requestedNetworkMode,
      currency: selected.currency, upperMinor: selected.upperMinor,
    },
  };
}

export type RetestRegistrationPreset = NonNullable<NonNullable<Awaited<ReturnType<typeof readPublicationRetest>>>["preset"]>;
