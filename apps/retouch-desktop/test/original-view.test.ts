import assert from "node:assert/strict";
import { test } from "node:test";
import { RESULT_VIEW, viewFor, viewWords } from "../src/renderer/original-view.ts";

test("the button shows the current view and its label says what a press does", () => {
  assert.deepEqual(viewWords(false), { text: "Result", action: "Show original" });
  assert.deepEqual(viewWords(true), { text: "Original", action: "Show result" });
});

test("Result is the default, for the first photo too", () => {
  assert.equal(RESULT_VIEW.original, false);
  assert.deepEqual(viewFor(RESULT_VIEW, "a"), { photoId: "a", original: false });
});

test("the choice is kept for the same photo, as the same object", () => {
  const chosen = { photoId: "a", original: true };
  assert.equal(viewFor(chosen, "a"), chosen);
  assert.equal(viewFor(RESULT_VIEW, null), RESULT_VIEW);
});

test("another photo opens in Result, and so does the first one opened again", () => {
  const second = viewFor({ photoId: "a", original: true }, "b");
  assert.deepEqual(second, { photoId: "b", original: false });
  assert.deepEqual(viewFor(second, "a"), { photoId: "a", original: false });
  const closed = viewFor({ photoId: "a", original: true }, null);
  assert.deepEqual(viewFor(closed, "a"), { photoId: "a", original: false });
});
