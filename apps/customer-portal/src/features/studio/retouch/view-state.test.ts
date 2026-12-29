import assert from "node:assert/strict";
import { test } from "node:test";
import type { EyeEntry } from "./eyes.ts";
import {
  clampView,
  deviceRect,
  eyesViewport,
  fitScale,
  fitView,
  keyAction,
  panBy,
  paneLayout,
  zoomAt,
  zoomToEyesState,
} from "./view-state.ts";

const photo = { width: 4000, height: 3000 };
const pane = { width: 800, height: 500 };
const entry: EyeEntry = { face: 0, side: 0, box: [0.25, 0.5, 0.1, 0.2], atlas: [0, 0, 60, 80], gate: 1, openness: 0.3, irisCentre: [0.3, 0.6], irisRadius: 0.02, ring: [] };

test("fitView centres the photo at the fit scale", () => {
  assert.equal(fitScale(photo, pane), 500 / 3000);
  const fit = fitView(photo, pane);
  assert.deepEqual([fit.scale, Math.round(fit.x), fit.y], [500 / 3000, -400, 0]);
});
test("zoomAt keeps the photo point under the pointer; panBy moves against the drag", () => {
  const z = zoomAt(fitView(photo, pane), 2, { x: 400, y: 250 }, photo, pane);
  assert.deepEqual([z.scale, Math.round(z.x), Math.round(z.y)], [1000 / 3000, 800, 750]);
  const p = panBy(z, -100, 0, photo, pane);
  assert.deepEqual([Math.round(p.x), p.y], [1100, 750]);
});
test("clampView keeps the scale between fit and 8 and the photo over the pane", () => {
  assert.equal(clampView({ scale: 20, x: 0, y: 0 }, photo, pane).scale, 8);
  assert.equal(clampView({ scale: 0.01, x: 0, y: 0 }, photo, pane).scale, 500 / 3000);
  assert.deepEqual(clampView({ scale: 1, x: 9000, y: -50 }, photo, pane), { scale: 1, x: 3200, y: 0 });
});
test("eyesViewport frames the first face's two boxes, never past 1 CSS px per photo px", () => {
  const eye = (side: 0 | 1, x: number, w = 0.1): EyeEntry => ({ ...entry, side, box: [x, 0.3, w, 0.08] });
  const v = eyesViewport([eye(0, 0.3), eye(1, 0.55)], pane, photo)!;  // union 1400 x 240 → 1512 x 259.2 with the margin
  assert.ok(Math.abs(v.scale - 800 / 1512) < 1e-9);
  assert.deepEqual([Math.round(v.x), Math.round(v.y)], [1144, 548]);
  assert.equal(eyesViewport([eye(0, 0.3, 0.025), eye(1, 0.37, 0.025)], pane, photo)!.scale, 1);  // small eyes: capped at 1:1
  assert.deepEqual(eyesViewport([{ ...eye(0, 0.3), face: 1 }], pane, photo), { scale: 1, x: 1000, y: 770 });
  assert.equal(eyesViewport([], pane, photo), null);
});
test("zoomToEyesState says why without eyes", () => {
  assert.deepEqual(zoomToEyesState(false, true, [entry]), { enabled: false, reason: "Preparing preview…" });
  assert.deepEqual(zoomToEyesState(true, true, []), { enabled: false, reason: "No eyes found in this photo." });
  assert.deepEqual(zoomToEyesState(true, false, []), { enabled: false, reason: "Zoom to eyes works with the eye tools." });
  assert.deepEqual(zoomToEyesState(false, false, []), { enabled: false, reason: "Preparing preview…" });
  assert.deepEqual(zoomToEyesState(true, true, [entry]), { enabled: true, reason: null });
  assert.deepEqual(zoomToEyesState(true, true, [{ ...entry, face: 1 }]), { enabled: true, reason: null });
});
test("deviceRect, paneLayout and the keys", () => {
  assert.deepEqual(deviceRect({ scale: 0.5, x: 100, y: 50 }, 2, { x0: 300, y0: 150, x1: 500, y1: 250 }),
    { x: 200, y: 100, width: 200, height: 100 });
  assert.deepEqual([paneLayout(599), paneLayout(600)], ["column", "row"]);
  assert.deepEqual(["+", "=", "-", "0", "1", "ArrowLeft", "x"].map(keyAction), ["in", "in", "out", "fit", "actual", "left", null]);
});
