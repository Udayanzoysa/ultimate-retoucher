import assert from "node:assert/strict";
import test from "node:test";
import { CURVE_ENTRIES, curveLookup } from "./colour-correction.ts";

// Mirrors backend test_lookup_interpolates_linearly_between_entries.
test("colour curve lookup interpolates linearly between the 256 entries and clamps the input", () => {
  const curve = new Float32Array(CURVE_ENTRIES * 3);
  for (let i = 0; i < CURVE_ENTRIES; i += 1) {
    const t = i / 255;
    curve[i * 3] = t * t;
    curve[i * 3 + 1] = t;
    curve[i * 3 + 2] = 1 - t;
  }
  const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);
  close(curveLookup(curve, 0, 0), 0);
  close(curveLookup(curve, 1, 0.5), 0.5);
  close(curveLookup(curve, 2, 1), 0);
  close(curveLookup(curve, 0, 10.25 / 255), curve[30] + (curve[33] - curve[30]) * 0.25);
  close(curveLookup(curve, 0, 1.2), 1);
  close(curveLookup(curve, 1, -0.1), 0);
  close(curveLookup(curve, 2, 3.5 / 255), 1 - 3.5 / 255);
});
