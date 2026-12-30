import assert from "node:assert/strict";
import { test } from "node:test";
import { clampSplit, otherSide, sideLabel, stepSplit, viewModeLabel } from "./before-after-state.ts";

test("a tap or click switches to the other side", () => {
  assert.equal(otherSide("original"), "result");
  assert.equal(otherSide("result"), "original");
});

test("each side has its visible label", () => {
  assert.equal(sideLabel("original"), "Original");
  assert.equal(sideLabel("result"), "Result");
});

test("split percentage clamps to 0..100 and falls back on invalid values", () => {
  assert.equal(clampSplit(-12), 0);
  assert.equal(clampSplit(138), 100);
  assert.equal(clampSplit(49.6), 50);
  assert.equal(clampSplit(Number.NaN), 50);
});

test("split stepping moves within bounds and view mode labels match UI text", () => {
  assert.equal(stepSplit(50, -10), 40);
  assert.equal(stepSplit(5, -10), 0);
  assert.equal(stepSplit(95, 10), 100);
  assert.equal(viewModeLabel("split"), "Split");
  assert.equal(viewModeLabel("original"), "Original");
  assert.equal(viewModeLabel("result"), "Result");
});
