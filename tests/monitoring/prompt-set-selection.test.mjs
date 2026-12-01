import assert from "node:assert/strict";
import { test } from "node:test";
import { selectRegistrationPromptSet } from "../../src/features/monitoring/rules.ts";

const v2 = { id: "3c8410c2-86e0-45db-ba8d-c26a118a9890", version: 2 };
const v1 = { id: "b9a70394-0813-4821-9ac5-1252d773ee38", version: 1 };
const older = { id: "11111111-1111-4111-8111-111111111111", version: 0 };

test("selectRegistrationPromptSet defaults to latest version when promptSetId is omitted", () => {
  const result = selectRegistrationPromptSet([v2, v1], undefined);
  assert.equal(result.selectedPromptSetId, v2.id);
  assert.equal(result.promptSetMismatch, false);
  assert.deepEqual(result.sets, [v2, v1]);
});

test("selectRegistrationPromptSet preserves explicit older frozen version of the same brand", () => {
  const result = selectRegistrationPromptSet([v2, v1], v1.id);
  assert.equal(result.selectedPromptSetId, v1.id);
  assert.equal(result.promptSetMismatch, false);
  assert.deepEqual(result.sets, [v2, v1]);
});

test("selectRegistrationPromptSet accepts explicit valid version fetched outside initial page", () => {
  const result = selectRegistrationPromptSet([v2, v1], ` ${older.id} `, older);
  assert.equal(result.selectedPromptSetId, older.id);
  assert.equal(result.promptSetMismatch, false);
  assert.deepEqual(result.sets, [older, v2, v1]);
});

test("selectRegistrationPromptSet rejects unverified, empty, or cross-brand promptSetId without falling back to another version", () => {
  for (const invalid of ["", "not-a-uuid", "37a9853c-c569-4634-9063-00f5b982ffb0"]) {
    const result = selectRegistrationPromptSet([v2, v1], invalid, null);
    assert.equal(result.selectedPromptSetId, null);
    assert.equal(result.promptSetMismatch, true);
    assert.deepEqual(result.sets, [v2, v1]);
  }
});
