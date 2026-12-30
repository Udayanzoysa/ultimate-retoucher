import assert from "node:assert/strict";
import { test } from "node:test";
import { downloadLink, downloadWords, pressedView, toolbarKeys, viewWords } from "./toolbar-words.ts";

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

test("the divider and side by side are both Compare", () => {
  assert.equal(pressedView("slider"), "compare");
  assert.equal(pressedView("side"), "compare");
  assert.equal(pressedView("original"), "original");
  assert.equal(pressedView("result"), "result");
});

test("the arrow keys reach the two layouts only while comparing, and nothing without a view", () => {
  assert.deepEqual(toolbarKeys("original"), ["original", "result", "compare"]);
  assert.deepEqual(toolbarKeys("result"), ["original", "result", "compare"]);
  assert.deepEqual(toolbarKeys("slider"), ["original", "result", "compare", "slider", "side"]);
  assert.deepEqual(toolbarKeys("side"), ["original", "result", "compare", "slider", "side"]);
  assert.deepEqual(toolbarKeys(null), []);
});

test("Download has a short word to show and a full name to say", () => {
  assert.deepEqual(downloadWords, { text: "Download", name: "Download result" });
});

test("a result can be downloaded only while a version is on screen", () => {
  const href = "/media/result.jpg";
  assert.deepEqual(downloadLink({ href, previewing: false, editing: false }), { href });
  assert.deepEqual(downloadLink({ href, previewing: true, editing: false }), { blocked: "Apply adjustments before downloading" });
  assert.deepEqual(downloadLink({ href, previewing: true, editing: true }), { blocked: "Apply adjustments before downloading" });
  assert.deepEqual(downloadLink({ href, previewing: false, editing: true }), { blocked: "Apply or close the open tool before downloading" });
});

test("without a result Download says so, or what has to happen first", () => {
  for (const href of [undefined, null, ""]) {
    assert.deepEqual(downloadLink({ href, previewing: false, editing: false }), { blocked: "No result to download yet" });
    // A tool open on a photo with no result yet: closing the tool would give nothing to download.
    assert.deepEqual(downloadLink({ href, previewing: false, editing: true }), { blocked: "No result to download yet" });
    assert.deepEqual(downloadLink({ href, previewing: true, editing: false }), { blocked: "Apply adjustments before downloading" });
  }
});
