import assert from "node:assert/strict";
import test from "node:test";
import { choiceIsOn, choiceValue, panelKeys, viewKey } from "./choices.ts";
import { skinMaskTool } from "./tools/skin-mask.ts";
import { skinTool } from "./tools/skin.ts";

test("a stored value of 50 or more is the second option", () => {
  for (const [value, on] of [[0, false], [49, false], [50, true], [73, true], [100, true]] as const) {
    assert.equal(choiceIsOn(value), on, String(value));
  }
});
test("the controls write 0 or 100", () => {
  assert.equal(choiceValue(false), 0);
  assert.equal(choiceValue(true), 100);
});
test("Skin Mask: View goes to the view bar, the rest stay in the section", () => {
  assert.equal(viewKey(skinMaskTool), "look");
  assert.deepEqual(panelKeys(skinMaskTool), ["sensitivity", "coverage", "edgeRefine"]);
});
test("a tool without choices keeps every slider in the section", () => {
  assert.equal(viewKey(skinTool), undefined);
  assert.deepEqual(panelKeys(skinTool), skinTool.sliderKeys);
});
