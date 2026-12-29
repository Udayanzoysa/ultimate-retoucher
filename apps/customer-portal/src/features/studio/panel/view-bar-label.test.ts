import assert from "node:assert/strict";
import test from "node:test";
import { brushEditorName, viewBarLabel, type StageShows } from "./view-bar-label.ts";

const stage = (over: Partial<StageShows>): StageShows =>
  ({ editor: null, live: false, compare: false, comparing: false, adjusting: false, version: null, ...over });
test("a brush editor's name wins", () => {
  assert.equal(viewBarLabel(stage({ editor: "Fabric Brush", live: true, comparing: true, adjusting: true,
    version: "Original" })), "Fabric Brush");
});
test("a live preview says so, and Original while Hold to compare is held", () => {
  assert.equal(viewBarLabel(stage({ live: true, version: "Skin Retouching" })), "Live preview");
  assert.equal(viewBarLabel(stage({ live: true, comparing: true })), "Original");
});
test("a manual adjustment preview keeps today's words", () => {
  assert.equal(viewBarLabel(stage({ adjusting: true, version: "Skin Retouching" })), "Adjustment preview");
});
test("otherwise the version on the stage, or nothing without a photo", () => {
  assert.equal(viewBarLabel(stage({ version: "Dodge & Burn", comparing: true })), "Dodge & Burn");
  assert.equal(viewBarLabel(stage({ version: "Original" })), "Original");
  assert.equal(viewBarLabel(stage({})), "");
});
test("Compare on a live preview says Compare, even while Hold to compare is held", () => {
  assert.equal(viewBarLabel(stage({ live: true, compare: true, comparing: true, version: "Eye Vessels" })), "Compare");
  assert.equal(viewBarLabel(stage({ compare: true, version: "Eye Vessels" })), "Eye Vessels");
});
test("brush editors are named as their own bars name them", () => {
  assert.equal(brushEditorName(true), "Fabric Brush");
  assert.equal(brushEditorName(false), "Spot Heal");
});
