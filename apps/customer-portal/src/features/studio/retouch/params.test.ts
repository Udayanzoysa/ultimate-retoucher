import assert from "node:assert/strict";
import { test } from "node:test";
import { changedSliders, initialSliders } from "./params.ts";

test("initialSliders takes bundle defaults and starts unknown keys at 0", () => {
  assert.deepEqual(
    initialSliders(["smoothing", "texture", "sharpen"], { smoothing: 50, texture: 100 }),
    { smoothing: 50, texture: 100, sharpen: 0 },
  );
});

test("initialSliders lays saved settings over the defaults", () => {
  const defaults = { sensitivity: 75, coverage: 100, edgeRefine: 100, look: 0 };
  const keys = Object.keys(defaults);
  assert.deepEqual(initialSliders(keys, defaults, { sensitivity: 40, coverage: 0 }), { sensitivity: 40, coverage: 0, edgeRefine: 100, look: 0 });
  assert.deepEqual(initialSliders(keys, defaults, {}), defaults);
  assert.deepEqual(initialSliders(keys, defaults, { exposure: 12 }), defaults);
});

test("changedSliders keeps only values that differ from the defaults", () => {
  assert.deepEqual(
    changedSliders({ smoothing: 50, texture: 80, toneEvenness: 40, sharpen: 10 }, { smoothing: 50, texture: 100, toneEvenness: 40 }),
    { texture: 80, sharpen: 10 },
  );
  assert.deepEqual(changedSliders({ smoothing: 50, sharpen: 0 }, { smoothing: 50 }), {});
});
