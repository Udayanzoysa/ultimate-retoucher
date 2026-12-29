import assert from "node:assert/strict";
import test from "node:test";
import { adjustCurveAtTone, DEFAULT_CURVE, parseCurve, readCurvePreset, setCurvePoint, writeCurvePreset } from "../src/shared/raw-curve.ts";
import { DEFAULT_RECIPE, panelModel, parseRecipe, recipeFromModel, sameRecipe } from "../src/shared/raw.ts";

test("a curve preset keeps point channels, splits, ranges and refinement", () => {
  const curve = structuredClone(DEFAULT_CURVE);
  curve.points.red = [[0, 20], [225, 180], [1000, 960]];
  curve.splits = [180, 440, 810];
  curve.regions = [-11, -4, 9, 20];
  curve.refinement = 75;
  assert.deepEqual(readCurvePreset(writeCurvePreset(curve)), curve);
  assert.equal(readCurvePreset('{"v":2,"curve":{}}'), null);
  assert.equal(parseCurve({ ...curve, splits: [180, 220, 810] }), null);
  assert.equal(parseCurve({ ...curve, points: { ...curve.points, red: [[0, 20], [225, 80], [225, 100], [1000, 960]] } }), null);
  assert.equal(parseCurve({ ...curve, refinement: 101 }), null);
});

test("targeted adjustments add a composite point and keep it ordered", () => {
  let curve = adjustCurveAtTone(DEFAULT_CURVE, 600, 80);
  assert.deepEqual(curve.points.rgb, [[0, 0], [600, 680], [1000, 1000]]);
  curve = adjustCurveAtTone(curve, 610, -20);
  assert.deepEqual(curve.points.rgb, [[0, 0], [600, 660], [1000, 1000]]);
  assert.deepEqual(setCurvePoint(curve.points.rgb, 1, 1500, -10), [[0, 0], [999, 0], [1000, 1000]]);
  assert.deepEqual(setCurvePoint(curve.points.rgb, 0, 45, 30)[0], [0, 30]);
});

test("the recipe keeps the curve across existing edits and restores the original schema on reset", () => {
  const curve = adjustCurveAtTone(DEFAULT_CURVE, 600, 80);
  const show = (recipe: typeof DEFAULT_RECIPE) => panelModel({ recipe, wb: null, asShot: null, newer: false, upgradeExposure: null });
  assert.deepEqual(parseRecipe({ ...DEFAULT_RECIPE, curve: DEFAULT_CURVE }), DEFAULT_RECIPE);
  const edited = recipeFromModel(show(DEFAULT_RECIPE), { curve })!;
  assert.deepEqual(parseRecipe(edited), { ...DEFAULT_RECIPE, curve });
  assert.equal(sameRecipe(DEFAULT_RECIPE, edited), false);
  assert.deepEqual(recipeFromModel(show(edited), { saturation: 15 })?.curve, curve);
  assert.deepEqual(recipeFromModel(show(edited), { curve: DEFAULT_CURVE }), DEFAULT_RECIPE);
});
