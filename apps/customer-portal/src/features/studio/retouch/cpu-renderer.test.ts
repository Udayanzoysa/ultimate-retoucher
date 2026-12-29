import assert from "node:assert/strict";
import test from "node:test";
import { toImageData } from "./image-data.ts";

test("toImageData rounds half a level up", () => {
  // 0.5 * 255 = 127.5 exactly in float32; Uint8ClampedArray alone would round half to even.
  const pixels = toImageData(Float32Array.from([0.5 / 255, 1.5 / 255, 0.5]), 1, 1);
  assert.deepEqual([...pixels], [1, 2, 128, 255]);
});

test("toImageData clamps out-of-range and NaN values", () => {
  const pixels = toImageData(Float32Array.from([-0.2, 1.7, Number.NaN, 2, -1, 0.25]), 2, 1);
  assert.deepEqual([...pixels], [0, 255, 0, 255, 255, 0, 64, 255]);
});

test("toImageData writes opaque RGBA in row order", () => {
  const out = Float32Array.from([0, 0, 0, 1, 1, 1, 0.2, 0.4, 0.6, 0.8, 0.6, 0.4]);
  const pixels = toImageData(out, 2, 2);
  assert.ok(pixels instanceof Uint8ClampedArray);
  assert.equal(pixels.length, 16);
  assert.deepEqual([...pixels], [0, 0, 0, 255, 255, 255, 255, 255, 51, 102, 153, 255, 204, 153, 102, 255]);
});

test("toImageData rejects a buffer of the wrong size", () => {
  assert.throws(() => toImageData(new Float32Array(5), 1, 2), /expected 6/);
});
