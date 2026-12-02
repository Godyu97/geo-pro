import assert from "node:assert/strict";
import { test } from "node:test";
import { selectPlanRegistrationChannels } from "../../src/features/monitoring/rules.ts";

const now = "2026-12-02T00:45:00.000Z";
const apiChannelA = "11111111-1111-4111-8111-111111111111";
const apiChannelB = "22222222-2222-4222-8222-222222222222";
const manualChannel = "33333333-3333-4333-8333-333333333333";

const channels = [
  { channelId: apiChannelA, kind: "model_api" },
  { channelId: apiChannelB, kind: "model_api" },
  { channelId: manualChannel, kind: "consumer_ui" },
];

test("selectPlanRegistrationChannels prioritizes due scheduled slots and filters to matching track capabilities", () => {
  const result = selectPlanRegistrationChannels(
    [
      { id: "s-past", channelId: manualChannel, at: "2026-11-28T00:00:00.000Z", status: "completed", manual: true },
      { id: "s-due-1", channelId: apiChannelA, at: "2026-12-01T17:00:00.000Z", status: "scheduled", manual: false },
      { id: "s-due-2", channelId: apiChannelB, at: "2026-12-02T00:00:00.000Z", status: "scheduled", manual: false },
      { id: "s-future", channelId: manualChannel, at: "2026-12-05T00:00:00.000Z", status: "scheduled", manual: true },
    ],
    channels,
    now,
  );
  assert.deepEqual(result, {
    track: "model_api",
    channelIds: [apiChannelA, apiChannelB],
    missingChannelIds: [],
  });
});

test("selectPlanRegistrationChannels falls back to upcoming scheduled slots when none are due", () => {
  const result = selectPlanRegistrationChannels(
    [
      { id: "s-completed", channelId: apiChannelA, at: "2026-11-28T00:00:00.000Z", status: "completed", manual: false },
      { id: "s-upcoming", channelId: manualChannel, at: "2026-12-03T01:00:00.000Z", status: "scheduled", manual: true },
    ],
    channels,
    now,
  );
  assert.deepEqual(result, {
    track: "consumer_ui",
    channelIds: [manualChannel],
    missingChannelIds: [],
  });
});

test("selectPlanRegistrationChannels reports non-capability channel IDs as missing instead of preselecting them", () => {
  const result = selectPlanRegistrationChannels(
    [
      { id: "s-legacy", channelId: "consumer-dev-sheet", at: "2026-11-27T01:00:00.000Z", status: "scheduled", manual: true },
    ],
    channels,
    now,
  );
  assert.deepEqual(result, {
    track: "consumer_ui",
    channelIds: [],
    missingChannelIds: ["consumer-dev-sheet"],
  });
});
