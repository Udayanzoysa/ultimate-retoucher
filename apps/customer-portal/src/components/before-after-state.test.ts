import assert from "node:assert/strict";
import { test } from "node:test";
import { otherSide, sideLabel } from "./before-after-state.ts";

test("a tap or click switches to the other side", () => {
  assert.equal(otherSide("original"), "result");
  assert.equal(otherSide("result"), "original");
});

test("each side has its visible label", () => {
  assert.equal(sideLabel("original"), "Original");
  assert.equal(sideLabel("result"), "Result");
});
