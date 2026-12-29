import assert from "node:assert/strict";
import { test } from "node:test";
import { downloadBlocked, downloadWords, viewWords } from "./toolbar-words.ts";

test("the view buttons have a short name and a longer tip", () => {
  assert.deepEqual(viewWords(false), {
    original: { name: "Original", tip: "Show the original photo" },
    result: { name: "Result", tip: "Show the result" },
    compare: { name: "Compare", tip: "Compare the original with the result" },
    slider: { name: "Divider", tip: "Compare with a divider" },
    side: { name: "Side by side", tip: "Compare side by side" },
  });
});

test("a RAW photo's original is its camera JPEG", () => {
  assert.deepEqual(viewWords(true), {
    ...viewWords(false),
    original: { name: "Camera JPEG", tip: "Show the camera JPEG" },
    compare: { name: "Compare", tip: "Compare the camera JPEG with the result" },
  });
});

test("Download has a short word to show and a full name to say", () => {
  assert.deepEqual(downloadWords, { text: "Download", name: "Download result" });
});

test("a blocked Download says what has to happen first", () => {
  assert.equal(downloadBlocked({ hasResult: false, previewing: true, editing: false }), "Apply adjustments before downloading");
  assert.equal(downloadBlocked({ hasResult: true, previewing: true, editing: true }), "Apply adjustments before downloading");
  assert.equal(downloadBlocked({ hasResult: true, previewing: false, editing: true }), "Apply or close the open tool before downloading");
  // A tool open on a photo with no result yet: closing the tool would give nothing to download.
  assert.equal(downloadBlocked({ hasResult: false, previewing: false, editing: true }), "No result to download yet");
  assert.equal(downloadBlocked({ hasResult: false, previewing: false, editing: false }), "No result to download yet");
});
