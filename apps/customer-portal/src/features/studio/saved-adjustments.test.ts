import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditingJob } from "./api.ts";
import { developParams, DEFAULT_RECIPE } from "./camera-raw/recipe.ts";
import { savedAdjustments } from "./saved-adjustments.ts";

const manual = (params: EditingJob["params"]) => savedAdjustments({ operationCode: "MANUAL_ADJUSTMENTS", params });

test("a manual job's sliders are read back", () => {
  const params = { exposure: 20, tint: -5 };
  assert.equal(manual(params), params);
  assert.deepEqual(manual({}), {});
});

test("settings of another shape are not taken for sliders", () => {
  assert.deepEqual(manual(undefined), {});
  assert.deepEqual(manual({ spots: [{ x: 0.5, y: 0.5, radius: 0.1 }] }), {});
  assert.deepEqual(manual(developParams(DEFAULT_RECIPE, "srgb")), {});
  assert.deepEqual(manual({ tools: [{ id: "HEAL", strength: 50 }] }), {});
  assert.deepEqual(manual({ selection: { v: 1, engine: "local", tools: [] } }), {});
});

test("only a manual job has sliders", () => {
  assert.deepEqual(savedAdjustments({ operationCode: "DODGE_BURN", params: { exposure: 20 } }), {});
  assert.deepEqual(savedAdjustments(undefined), {});
});
