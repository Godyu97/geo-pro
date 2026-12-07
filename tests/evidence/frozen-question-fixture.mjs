import { createHash, randomUUID } from "node:crypto";

export const frozenQuestionTime = "2026-11-20T08:00:00.000Z";
export const frozenQuestionText = "采购时怎么选供应商？";
export const otherQuestionText = "采购时怎么确认交付？";

/** @param {(sql: string, values: (string | number | null)[]) => Promise<unknown>} query
 *  @param {{ brandId: string, ownerId: string, entityVersion: number }} scope */
export async function seedFrozenQuestions(query, { brandId, ownerId, entityVersion }) {
  const at = frozenQuestionTime;
  const channel = randomUUID();
  const family = randomUUID();
  const firstSet = randomUUID();
  const secondSet = randomUUID();
  const clusterId = randomUUID();
  const questionId = randomUUID();
  const otherQuestionId = randomUUID();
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

  async function observation({
    set = firstSet, version = 1, qid = questionId, text = frozenQuestionText, captureAt = at, legacy = false,
  } = {}) {
    const id = randomUUID();
    const runId = randomUUID();
    const slotId = legacy ? null : randomUUID();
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
        status, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, 1, 1, 'failed', ?)`, [slotId, runId, brandId, qid, channel, captureAt]);
    }
    await query(`INSERT INTO answer_observation (
      id, brand_id, owner_id, slot_id, source_mode, capture_method, question_text, answer_text, fingerprint,
      captured_at, region, language, requested_network_mode, entity_version, citation_set_state, evidence_state,
      created_at, target_region, observed_region
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CN', 'zh-CN', 'off', ?, 'complete', 'complete', ?, 'CN', 'CN')`,
    [id, brandId, ownerId, slotId, legacy ? "consumer_ui" : "model_api", legacy ? "manual" : "official_api",
      text, "隔离验收专用原文", hash(id), captureAt, entityVersion, captureAt]);
    return id;
  }

  const first = [await observation(), await observation()];
  const other = await observation({ qid: otherQuestionId, text: otherQuestionText });
  const second = await observation({ set: secondSet, version: 2 });
  const legacy = await observation({ legacy: true });
  const unverified = await observation({ qid: randomUUID(), text: "旧记录缺少冻结题编号" });
  const outside = await observation({ captureAt: "2026-11-21T08:00:00.000Z" });
  return { channel: `${channel}@1`, clusterId, firstSet, secondSet, questionId, otherQuestionId,
    first, other, second, legacy, unverified, outside };
}
