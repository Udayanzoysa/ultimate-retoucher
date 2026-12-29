import assert from "node:assert/strict";
import test from "node:test";
import { LUT_GRID, LUT_WIDTH, lutLookup } from "./reference-match.ts";

function lutFrom(fn: (r: number, g: number, b: number) => [number, number, number]): Float32Array {
  const lut = new Float32Array(LUT_GRID * LUT_WIDTH * 3);
  for (let g = 0; g < LUT_GRID; g += 1) {
    for (let b = 0; b < LUT_GRID; b += 1) {
      for (let r = 0; r < LUT_GRID; r += 1) {
        const i = (g * LUT_WIDTH + r + LUT_GRID * b) * 3;
        lut.set(fn(r / 32, g / 32, b / 32), i);
      }
    }
  }
  return lut;
}

// Mirrors backend test_trilinear_lookup_of_grid_points_returns_lut_values_exactly.
test("reference LUT lookup returns the entry exactly at every grid point", () => {
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const lut = new Float32Array(LUT_GRID * LUT_WIDTH * 3).map(() => random());
  const out = new Float32Array(3);
  const points: [number, number, number][] = [];
  for (const r of [0, 32]) for (const g of [0, 32]) for (const b of [0, 32]) points.push([r, g, b]);
  for (let n = 0; n < 300; n += 1) points.push([Math.floor(random() * 33), Math.floor(random() * 33), Math.floor(random() * 33)]);
  for (const [r, g, b] of points) {
    lutLookup(lut, r / 32, g / 32, b / 32, out);
    const i = (g * LUT_WIDTH + r + LUT_GRID * b) * 3;
    assert.deepEqual(Array.from(out), Array.from(lut.subarray(i, i + 3)), `entry ${r},${g},${b}`);
  }
});

// Mirrors backend test_trilinear_lookup_interpolates_and_clamps.
test("reference LUT lookup reproduces an affine LUT between grid points and clamps the input", () => {
  const lut = lutFrom((r, g, b) => [0.2 + 0.5 * r + 0.1 * b, 0.9 - 0.6 * g, 0.3 * r + 0.3 * g + 0.3 * b]);
  const out = new Float32Array(3);
  for (const [r, g, b] of [[0.1, 0.77, 0.5], [0.0313, 0.999, 0.42], [1.3, -0.2, 0.5]]) {
    lutLookup(lut, r, g, b, out);
    const [cr, cg, cb] = [r, g, b].map((v) => Math.min(1, Math.max(0, v)));
    const expected = [0.2 + 0.5 * cr + 0.1 * cb, 0.9 - 0.6 * cg, 0.3 * (cr + cg + cb)];
    for (let c = 0; c < 3; c += 1) assert.ok(Math.abs(out[c] - expected[c]) < 1e-6, `${out[c]} != ${expected[c]}`);
  }
});
