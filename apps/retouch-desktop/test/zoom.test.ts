import assert from "node:assert/strict";
import { test } from "node:test";
import { clampPan, panAfterZoom, fitScale, largestScale, scaleOf, zoomable, zoomIn, zoomOut, zoomText } from "../src/renderer/zoom.ts";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const LARGE = 2560 / 6000;

test("largestScale is the screen copy's edge over the photo's long edge, never above 1", () => {
  near(largestScale(6000, 4000), LARGE);
  assert.equal(zoomText({ mode: "set", scale: largestScale(6000, 4000) }, LARGE), "43%");
  near(largestScale(2000, 1500), 1);
  near(largestScale(4000, 6000), LARGE);
});

test("fitScale counts device pixels", () => {
  near(fitScale(6000, 4000, 1000, 700, 1), 1 / 6);
  assert.equal(zoomText({ mode: "fit" }, 1 / 6), "Fit · 17%");
  near(fitScale(6000, 4000, 1000, 700, 1.5), 0.25);
});

test("a small photo never goes past 100%", () => {
  near(fitScale(800, 600, 1000, 700, 1), 1);
  near(zoomIn(1, 1, 1), 1);
  near(fitScale(800, 600, 1000, 700, 2), 1);
});

test("zoom steps between fit and largest", () => {
  const fit = 1 / 6;
  let scale = fit;
  for (const want of [0.25, 1 / 3, LARGE, LARGE]) {
    scale = zoomIn(scale, fit, LARGE);
    near(scale, want);
  }
  for (const want of [1 / 3, 0.25, fit, fit]) {
    scale = zoomOut(scale, fit, LARGE);
    near(scale, want);
  }
});

test("scaleOf carries a zoom to another photo", () => {
  near(scaleOf({ mode: "set", scale: 0.5 }, 0.2, LARGE), LARGE);
  near(scaleOf({ mode: "set", scale: 0.1 }, 0.2, 0.43), 0.2);
  near(scaleOf({ mode: "fit" }, 0.2, 0.43), 0.2);
});

test("clampPan keeps the photo covering the box on each axis", () => {
  assert.deepEqual(clampPan({ x: 500, y: 30 }, { width: 1200, height: 800 }, { width: 1000, height: 700 }), { x: 100, y: 30 });
  assert.deepEqual(clampPan({ x: -500, y: 90 }, { width: 1200, height: 800 }, { width: 1000, height: 700 }), { x: -100, y: 50 });
  assert.deepEqual(clampPan({ x: 40, y: 40 }, { width: 800, height: 600 }, { width: 1000, height: 700 }), { x: 0, y: 0 });
});

test("clampPan's reserve moves only the photo's right and bottom limits", () => {
  const shown = { width: 1200, height: 800 }, box = { width: 1000, height: 700 };
  const far = { x: -500, y: -500 }, back = { x: 500, y: 500 };
  assert.deepEqual(clampPan(far, shown, box, { right: 170, bottom: 28 }), { x: -270, y: -78 });
  assert.deepEqual(clampPan(far, shown, box, { right: 170, bottom: 0 }), { x: -270, y: -50 });
  assert.deepEqual(clampPan(far, shown, box, { right: 0, bottom: 28 }), { x: -100, y: -78 });
  assert.deepEqual(clampPan(back, shown, box, { right: 170, bottom: 28 }), { x: 100, y: 50 });
  assert.deepEqual(clampPan(far, shown, box, { right: 0, bottom: 0 }), clampPan(far, shown, box));
  assert.deepEqual(clampPan(far, shown, box), { x: -100, y: -50 });
});

test("clampPan's reserve leaves an axis that fits in its place", () => {
  const box = { width: 1000, height: 700 }, reserve = { right: 170, bottom: 28 };
  assert.deepEqual(clampPan({ x: -500, y: -500 }, { width: 800, height: 700 }, box, reserve), { x: 0, y: 0 });
  // At Fit the size can miss the box by a rounding error; that must not open the reserve.
  const { x } = clampPan({ x: -500, y: 0 }, { width: 1000 + 1e-9, height: 600 }, box, reserve);
  assert.ok(Math.abs(x) < 1e-6, `${x}`);
});

test("zoomable needs a ready photo with a known size", () => {
  assert.equal(zoomable({ status: "reading", width: null, height: null }), false);
  assert.equal(zoomable({ status: "refused", width: 10, height: 10 }), false);
  assert.equal(zoomable({ status: "ready", width: 3000, height: 2000 }), true);
});

test("panAfterZoom keeps the view centre", () => {
  assert.deepEqual(panAfterZoom({ x: 100, y: -40 }, 0.25, 0.5), { x: 200, y: -80 });
  assert.deepEqual(panAfterZoom({ x: 100, y: -40 }, 0.5, 0.25), { x: 50, y: -20 });
  assert.deepEqual(panAfterZoom({ x: 100, y: -40 }, 0, 0.5), { x: 100, y: -40 });
});
