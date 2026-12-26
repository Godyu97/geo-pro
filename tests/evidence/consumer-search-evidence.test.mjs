import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { confirmCaptureAttemptSchema, recordCaptureAttemptSchema } from "../../src/features/assisted-capture/contracts.ts";
import { completeManualSchema, submitManualSchema } from "../../src/features/evidence/contracts.ts";
import { answerQuality, summarizeOverviewSearchEligibility } from "../../src/features/evidence/metrics.ts";
import {
  consumerSearchFacts,
  evaluateConsumerSearchEvidence,
  networkTriggerToTriState,
  parseStoredConsumerSearchEvidence,
  serializeConsumerSearchEvidence,
} from "../../src/features/evidence/rules.ts";
import { evaluateSearchEligibility } from "../../src/features/evidence/search-eligibility.ts";
import { observationEligibility } from "../../src/features/sampling-plans/due-window.ts";
import { migrateThrough, structure, testDatabase } from "../maintenance/helpers.mjs";

test("manual and assisted inputs accept only visible facts, never a derived trigger or an API receipt", () => {
  for (const schema of [submitManualSchema, completeManualSchema, recordCaptureAttemptSchema, confirmCaptureAttemptSchema]) {
    const field = schema.shape.consumerSearchEvidence;
    const valid = { state: "visible_search_completed" };
    assert.ok(field.safeParse(undefined).success);
    assert.ok(field.safeParse(null).success);
    assert.ok(field.safeParse(valid).success);
    for (const invalid of [
      { state: "triggered" }, { ...valid, networkTrigger: "triggered" }, { ...valid, officialReceipt: {} },
      { ...valid, conflict: false }, { ...valid, visibleQueries: [" "] }, { ...valid, note: "x".repeat(501) },
      { ...valid, visibleQueries: ["x".repeat(201)] }, { ...valid, visibleQueries: Array(21).fill("x") },
    ]) assert.equal(field.safeParse(invalid).success, false);
  }
});

test("search-required eligibility uses the visible state, with cache and off conflicts excluded", () => {
  for (const [state, mode, trigger, value, reason] of [
    ["visible_search_completed", "on", "triggered", "true", null],
    ["visible_no_search", "on", "not_triggered", "false", "search_not_triggered"],
    ["visible_no_search", "off", "not_triggered", "false", null],
    ["toggle_only", "on", "unknown", "unknown", "search_trigger_unknown"],
    ["cache_only", "on", "unknown", "unknown", "cache_substituted"],
    ["unavailable", "on", "unknown", "unknown", "search_trigger_unknown"],
    ["visible_search_completed", "off", "unknown", "unknown", "search_evidence_conflict"],
  ]) {
    const { stored, networkTrigger } = evaluateConsumerSearchEvidence({ requestedNetworkMode: mode, evidence: { state } });
    assert.equal(networkTrigger, trigger);
    assert.equal(networkTriggerToTriState(networkTrigger), value);
    const raw = serializeConsumerSearchEvidence(stored);
    assert.deepEqual(parseStoredConsumerSearchEvidence(raw), stored);
    const input = {
      ...consumerSearchFacts(mode, raw),
      consumerSearch: true,
      requestedNetworkMode: mode,
      searchPolicy: mode === "off" ? "off" : "auto",
      searchRequired: mode === "on",
      evidenceState: "complete",
      citationSetState: "complete",
    };
    assert.equal(evaluateSearchEligibility(input).reason, reason);
    assert.equal(observationEligibility(input).eligible, !reason);
    assert.equal(answerQuality(input).valid, true);
    assert.equal(answerQuality(input).qualified, !reason);
    const overview = summarizeOverviewSearchEligibility([input]);
    assert.equal(overview.valid, 1);
    assert.equal(overview.eligible, Number(!reason));
    if (reason) assert.equal(overview.ineligibleReasons[reason], 1);
    if (state === "cache_only") {
      assert.equal(evaluateSearchEligibility({ ...input, searchRequired: false }).reason, "cache_substituted");
    }
  }
});

test("draft and confirmation re-evaluate the saved state when the requested mode changes", () => {
  const { stored } = evaluateConsumerSearchEvidence({
    requestedNetworkMode: "on",
    evidence: { state: "visible_search_completed", visibleQueries: [" a ", "a", "b"], note: "  UI  " },
  });
  assert.deepEqual(stored.visibleQueries, ["a", "b"]);
  assert.equal(stored.note, "UI");
  const raw = serializeConsumerSearchEvidence(stored);
  const conflict = evaluateConsumerSearchEvidence({ requestedNetworkMode: "off", evidence: parseStoredConsumerSearchEvidence(raw) });
  assert.equal(conflict.stored.reason, "off_visible_search_conflict");
  assert.equal(conflict.stored.conflict, true);
  assert.deepEqual(consumerSearchFacts("off", raw), { networkTrigger: "unknown", receiptAnomaly: "search_evidence_conflict" });
  assert.equal(consumerSearchFacts("on", serializeConsumerSearchEvidence(conflict.stored)).networkTrigger, "triggered");
  for (const missing of [null, "", "{", '{"networkTrigger":"triggered"}']) {
    assert.deepEqual(consumerSearchFacts("on", missing), { networkTrigger: "unknown", receiptAnomaly: null });
  }
});

for (const kind of ["sqlite", "postgresql"]) {
  test(`${kind}: upgrade and direct DDL agree for consumer search storage`, async (t) => {
    const dir = kind === "sqlite" ? "drizzle/sqlite" : "drizzle";
    const { entries } = JSON.parse(await readFile(`${dir}/meta/_journal.json`, "utf8"));
    const migration = kind === "sqlite" ? "0118_military_white_queen" : "0119_lying_mastermind";
    const index = entries.findIndex(({ tag }) => tag === migration);
    assert.ok(index > 0);
    const upgraded = await testDatabase(kind, { migrateNow: false });
    t.after(() => upgraded.cleanup());
    const db = upgraded.connection;
    const tables = ["answer_observation", "capture_attempt"];
    const selected = async (connection) => {
      const schema = await structure(connection);
      const rows = kind === "sqlite" ? schema.filter((r) => tables.includes(r.tbl_name))
        : Object.values(schema).flat().filter((r) => tables.includes(r.table_name ?? r.tablename));
      return JSON.stringify(rows).replace(/\\[nt]|\s+/g, "").replaceAll("`", '"');
    };
    await migrateThrough(db, entries[index - 1].tag);
    assert.doesNotMatch(await selected(db), /consumer_search_evidence/);
    await migrateThrough(db, entries.at(-1).tag);
    const head = await selected(db);
    for (const table of tables) {
      const result = await db.query(`SELECT consumer_search_evidence FROM ${table} LIMIT 0`);
      assert.equal(result.length, 0);
    }
    await migrateThrough(db, entries.at(-1).tag);
    assert.equal(await selected(db), head);
    for (const ddl of [false, true]) {
      const fresh = await testDatabase(kind, { ddl });
      t.after(() => fresh.cleanup());
      assert.equal(await selected(fresh.connection), head);
    }
  });
}
