import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isReplaced, replacedWords } from "./replaced.ts";

test("a Camera RAW result that a newer one replaced is told apart", () => {
  assert.equal(isReplaced({ resultDetails: { superseded: true } }), true);
  assert.equal(isReplaced({ resultDetails: { superseded: false } }), false);
  assert.equal(isReplaced({ resultDetails: {} }), false);
});

test("an old job without details is not replaced", () => {
  assert.equal(isReplaced({ resultDetails: null }), false);
  assert.equal(isReplaced({}), false);
});

// The file of a replaced result is gone from the server: asking for it gives a broken picture or a dead download.
test("History and the dashboard show words instead of the picture of a replaced result, and no download", () => {
  const source = (path: string) => readFileSync(join(import.meta.dirname, path), "utf8");
  const history = source("../history/history.tsx");
  assert.match(history, /function thumbnail\(job: EditingJob\) \{\s+if \(isReplaced\(job\)\) return /);
  assert.match(history, /\{job\.output\?\.downloadUrl && !isReplaced\(job\) && <a /);
  assert.equal(history.match(/\{isReplaced\(job\) && <[^>]+>\{replacedWords\}</g)?.length, 2, "in the list and in the grid");
  assert.equal(history.match(/<img /g)?.length, 1);
  const dashboard = source("../dashboard/dashboard.tsx");
  assert.match(dashboard, /\{isReplaced\(job\) \? <span [^\n]*\{replacedWords\}<\/span> : <img src=\{job\.output\?\.previewUrl/);
  assert.equal(dashboard.match(/<img /g)?.length, 1);
  assert.equal(replacedWords, "Replaced by a newer version");
});
