import { createHash, randomUUID } from "node:crypto";

export const frozenQuestionTime = "2026-11-20T08:00:00.000Z";
export const frozenQuestionText = "采购时怎么选供应商？";
export const otherQuestionText = "采购时怎么确认交付？";

/** @param {(sql: string, values: (string | number | null)[]) => Promise<unknown>} query
 *  @param {{ brandId: string, ownerId: string, entityVersion: number, repeatSamples?: boolean }} scope */
export async function seedFrozenQuestions(query, { brandId, ownerId, entityVersion, repeatSamples = false }) {
  const at = frozenQuestionTime;
  const channel = randomUUID();
  const family = randomUUID();
  const firstSet = randomUUID();
  const secondSet = randomUUID();
  const clusterId = randomUUID();
  const questionId = randomUUID();
  const otherQuestionId = randomUUID();
  const protocol = randomUUID();
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  const questions = [[questionId, frozenQuestionText], [otherQuestionId, otherQuestionText]].map(([id, text]) => ({
    id, clusterId, text, source: "manual", sourceNote: "", type: "discovery", stage: "consider",
    region: "CN", language: "zh-CN", status: "confirmed", acceptSimilar: false, primary: id === questionId,
  }));
  const content = JSON.stringify({
    questions, clusters: [{ id: clusterId, audience: "采购人员", intent: "选择供应商", primaryPage: "", conversionAction: "" }],
  });
  await query("INSERT INTO capability_channel (id, vendor_id, kind, created_at) VALUES (?, 'fixture', 'model_api', ?)", [channel, at]);
  for (const [set, version] of [[firstSet, 1], [secondSet, 2]]) {
    await query(`INSERT INTO prompt_set (brand_id, id, set_id, version, entity_version, region, language, content, created_at)
      VALUES (?, ?, ?, ?, ?, 'CN', 'zh-CN', ?, ?)`, [brandId, set, family, version, entityVersion, content, at]);
  }
  if (repeatSamples) {
    for (const version of [1, 2]) {
      await query(`INSERT INTO sampling_protocol (
        id, protocol_id, brand_id, owner_id, version, new_session_required, search_required, target_region,
        timezone, status, fingerprint, operation_id, created_at
      ) VALUES (?, ?, ?, ?, ?, 0, 0, 'CN', 'Asia/Shanghai', 'frozen', ?, ?, ?)`,
      [randomUUID(), protocol, brandId, ownerId, version, hash(`${protocol}:${version}`), randomUUID(), at]);
    }
  }

  async function observation({
    set = firstSet, version = 1, qid = questionId, text = frozenQuestionText, captureAt = at, legacy = false,
    recommended = "", retries = 0, channelVersion = 1, pinVersion = 1, pinnedAt = captureAt, adopted = true,
  } = {}) {
    const id = randomUUID();
    const runId = randomUUID();
    const slotId = legacy ? null : randomUUID();
    const attemptId = repeatSamples && recommended && adopted ? randomUUID() : null;
    if (slotId) {
      await query(`INSERT INTO monitoring_run (
        id, brand_id, owner_id, operation_id, fingerprint, track, prompt_set_id, prompt_set_version,
        repeat_count, question_count, natural_count, channel_count, slot_count, region, language,
        requested_network_mode, currency, upper_minor, estimate_high_minor, customer_payable_minor,
        status, sampling_complete, created_at
      ) VALUES (?, ?, ?, ?, ?, 'model_api', ?, ?, 1, 1, 1, 1, 1, 'CN', 'zh-CN', 'off', 'CNY', 0, 0, 0, 'partial', 1, ?)`,
      [runId, brandId, ownerId, randomUUID(), hash(runId), set, version, captureAt]);
      await query(`INSERT INTO monitoring_slot (
        id, run_id, brand_id, question_id, natural_question, channel_id, channel_version, repeat_index,
        status, adopted_attempt_id, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, 1, ?, ?, ?)`,
      [slotId, runId, brandId, qid, channel, channelVersion, attemptId ? "succeeded" : "failed", attemptId, captureAt]);
      if (repeatSamples && recommended) {
        await query(`INSERT INTO run_protocol_pin (run_id, brand_id, owner_id, protocol_id, version, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`, [runId, brandId, ownerId, protocol, pinVersion, pinnedAt]);
      }
      if (attemptId) {
        for (let ordinal = 1; ordinal <= retries; ordinal++) {
          await query(`INSERT INTO monitoring_attempt (
            id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, cost_state, created_at
          ) VALUES (?, ?, ?, ?, 'sampling', ?, 'official_api', 0, 'safe_failure', 'none', ?)`,
          [randomUUID(), slotId, runId, brandId, ordinal, captureAt]);
        }
        await query(`INSERT INTO monitoring_attempt (
          id, slot_id, run_id, brand_id, kind, ordinal, transport, synthetic, disposition, raw_text,
          currency, actual_minor, cost_state, created_at
        ) VALUES (?, ?, ?, ?, 'sampling', ?, 'official_api', 0, 'adopted', '隔离验收专用原文', 'CNY', 7, 'known', ?)`,
        [attemptId, slotId, runId, brandId, retries + 1, captureAt]);
      }
    }
    await query(`INSERT INTO answer_observation (
      id, brand_id, owner_id, slot_id, attempt_id, source_mode, capture_method, question_text, answer_text, fingerprint,
      captured_at, region, language, requested_network_mode, entity_version, citation_set_state, evidence_state,
      created_at, target_region, observed_region
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CN', 'zh-CN', 'off', ?, 'complete', 'complete', ?, 'CN', 'CN')`,
    [id, brandId, ownerId, slotId, attemptId, legacy ? "consumer_ui" : "model_api", legacy ? "manual" : "official_api",
      text, "隔离验收专用原文", hash(id), captureAt, entityVersion, captureAt]);
    if (repeatSamples && recommended) {
      await query(`INSERT INTO answer_analysis_version (
        id, observation_id, brand_id, version, entity_version, rule_version, mentioned, recommended,
        official_site_cited, status, created_at
      ) VALUES (?, ?, ?, 1, ?, 's-m0-06-v2', 'true', ?, 'false', 'classified', ?)`,
      [randomUUID(), id, brandId, entityVersion, recommended, captureAt]);
    }
    return id;
  }

  const first = repeatSamples ? [
    await observation({ recommended: "true", retries: 2 }),
    await observation({ recommended: "false" }),
    await observation({ recommended: "unknown" }),
    await observation({ recommended: "true" }),
  ] : [await observation(), await observation()];
  const otherQuestion = { qid: otherQuestionId, text: otherQuestionText };
  const other = await observation({ ...otherQuestion, recommended: repeatSamples ? "true" : "" });
  const second = await observation({ set: secondSet, version: 2, recommended: repeatSamples ? "false" : "" });
  const legacy = await observation({ legacy: true });
  const unverified = await observation({ qid: randomUUID(), text: "旧记录缺少冻结题编号" });
  const outside = await observation({ captureAt: "2026-11-21T08:00:00.000Z", recommended: repeatSamples ? "false" : "" });
  const otherUnknown = repeatSamples ? await observation({ ...otherQuestion, recommended: "unknown" }) : null;
  const unadopted = repeatSamples ? await observation({ ...otherQuestion, recommended: "false", adopted: false }) : null;
  const latePin = repeatSamples ? await observation({
    ...otherQuestion, recommended: "false", pinnedAt: "2026-11-20T08:00:01.000Z",
  }) : null;
  const otherProtocol = repeatSamples ? await observation({ recommended: "false", pinVersion: 2 }) : null;
  const otherChannel = repeatSamples ? await observation({ recommended: "false", channelVersion: 2 }) : null;
  return { channel: `${channel}@1`, channelV2: `${channel}@2`, clusterId, firstSet, secondSet, questionId, otherQuestionId,
    first, other, second, legacy, unverified, outside, otherUnknown, unadopted, latePin, otherProtocol, otherChannel };
}
