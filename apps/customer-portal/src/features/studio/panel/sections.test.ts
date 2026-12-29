import assert from "node:assert/strict";
import test from "node:test";
import { costWords, orderTools, sectionOrder } from "./sections.ts";

test("sections follow the PC app’s order, then Studio’s own tools", () => {
  assert.deepEqual(sectionOrder, ["PIMPLE_BLEMISH_REMOVAL", "SKIN_RETOUCHING", "DODGE_BURN", "PORTRAIT_VOLUME",
    "FABRIC_RETOUCHING", "EYE_VESSELS", "EYE_BRILLIANCE", "COLOR_CORRECTION", "REFERENCE_COLOR_MATCHING", "SKIN_MASK"]);
});
test("tools the order does not know come after it, in catalogue order", () => {
  const catalogue = ["NEW_B", "SKIN_MASK", "COLOR_CORRECTION", "PIMPLE_BLEMISH_REMOVAL", "NEW_A", "SKIN_RETOUCHING"]
    .map((code) => ({ code }));
  assert.deepEqual(orderTools(catalogue).map((tool) => tool.code),
    ["PIMPLE_BLEMISH_REMOVAL", "SKIN_RETOUCHING", "COLOR_CORRECTION", "SKIN_MASK", "NEW_B", "NEW_A"]);
  assert.equal(catalogue[0].code, "NEW_B", "the catalogue itself is not reordered");
  assert.deepEqual(orderTools([]), []);
});
test("cost words", () => {
  assert.equal(costWords(0), "No charge");
  assert.equal(costWords(1), "1 credit");
  assert.equal(costWords(2), "2 credits");
  assert.equal(costWords(12), "12 credits");
});
