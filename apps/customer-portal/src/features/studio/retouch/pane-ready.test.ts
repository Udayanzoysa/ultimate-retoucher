import assert from "node:assert/strict";
import test from "node:test";
import { canShowView, hasArea, viewForPane } from "./pane-ready.ts";
import { clampView, fitView } from "./view-state.ts";

test("a size has area only when its width and height are both above zero", () => {
  assert.equal(hasArea({ width: 640, height: 480 }), true);
  assert.equal(hasArea({ width: 0.5, height: 0.5 }), true);
  assert.equal(hasArea({ width: 0, height: 480 }), false);
  assert.equal(hasArea({ width: 640, height: 0 }), false);
  assert.equal(hasArea({ width: 0, height: 0 }), false);
  assert.equal(hasArea({ width: -1, height: 480 }), false);
  assert.equal(hasArea({ width: 640, height: -1 }), false);
  assert.equal(hasArea({ width: Number.NaN, height: 480 }), false);
});

test("a view is shown only when both the pane and the photo have area", () => {
  const pane = { width: 800, height: 600 };
  const photo = { width: 4000, height: 3000 };
  assert.equal(canShowView(pane, photo), true);
  assert.equal(canShowView({ width: 0, height: 600 }, photo), false);
  assert.equal(canShowView({ width: 800, height: 0 }, photo), false);
  assert.equal(canShowView(pane, { width: 0, height: 3000 }), false);
  assert.equal(canShowView(pane, { width: 4000, height: -3000 }), false);
  assert.equal(canShowView({ width: -800, height: 600 }, { width: 0, height: 0 }), false);
});

test("a stored zoom is clamped to the pane it is shown in", () => {
  const photo = { width: 600, height: 400 };
  const pane = { width: 300, height: 200 };
  const view = { scale: 4, x: 590, y: 390 };
  const shown = viewForPane(view, photo, pane);
  assert.deepEqual(shown, clampView(view, photo, pane));
  assert.notDeepEqual(shown, view);
  assert.deepEqual(viewForPane(null, photo, pane), fitView(photo, pane));
});

test("the stage's base is the view the pane shows", () => {
  const photo = { width: 4000, height: 3000 };
  const pane = { width: 800, height: 600 };
  const view = { scale: 1, x: 3600, y: 0 };
  const shown = viewForPane(view, photo, pane);
  assert.deepEqual(shown, { scale: 1, x: 3200, y: 0 });
  assert.notEqual(shown.x, view.x);
});
