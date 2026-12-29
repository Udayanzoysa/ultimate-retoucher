import assert from "node:assert/strict";
import { test } from "node:test";
import { jobStatuses, statusLabel } from "./status-words.ts";

test("every job status has its words", () => {
  assert.deepEqual(jobStatuses.map(statusLabel), ["Queued", "Processing", "Completed", "Failed", "Cancelled", "Needs review"]);
  assert.equal(statusLabel("needs_review"), "Needs review");
});

test("a status this page does not know is shown without its underscores", () => {
  assert.equal(statusLabel("on_hold"), "On hold");
});
