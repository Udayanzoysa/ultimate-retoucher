import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_RECIPE, panelModel, parseRecipe, recipeFromModel, sameRecipe } from "../src/shared/raw.ts";
import { sameFraming } from "../src/shared/raw-stage-c.ts";
import { adjustCurveAtTone, DEFAULT_CURVE } from "../src/shared/raw-curve.ts";

test("Stage C round trips and neutral values keep the Stage A recipe", () => {
  const base = DEFAULT_RECIPE;
  assert.deepEqual(parseRecipe({ ...base, effects: { grain: 0, vignetteFeather: 60 }, optics: {} }), base);
  assert.equal(parseRecipe({ ...base, detail: { sharpen: 151 } }), null);
  assert.equal(parseRecipe({ ...base, geometry: { constrain: true } }), null);
  assert.equal(parseRecipe({ ...base, effects: JSON.parse('{"__proto__":1}') }), null);
  const edited = { ...base, effects: { grain: 36 }, geometry: { rotation: 1 } };
  assert.ok(sameRecipe(parseRecipe(edited)!, edited));
  assert.ok(!sameRecipe(base, edited));
  assert.ok(!sameFraming(base, edited));
  assert.ok(sameFraming(base, { ...base, optics: { lensVignette: 60 } }));
});

test("Light and profile edits preserve Stage C, Reset all clears it", () => {
  const recipe = { ...DEFAULT_RECIPE, geometry: { top: 10 }, detail: { sharpen: 55 } };
  const model = panelModel({ recipe, wb: null, asShot: null, upgradeExposure: null, newer: false });
  const changed = recipeFromModel(model, { light: { shadows: 20 } });
  assert.deepEqual(changed?.geometry, recipe.geometry);
  assert.deepEqual(changed?.detail, recipe.detail);
  assert.equal(changed?.light.shadows, 20);
  assert.deepEqual(recipeFromModel(model, { reset: "all" }), DEFAULT_RECIPE);
});

test("combined recipes preserve tone curve, saturation, crop and effects across edits", () => {
  const curve = adjustCurveAtTone(DEFAULT_CURVE, 600, 100);
  const recipe = { ...DEFAULT_RECIPE, curve, color: { saturation: 25 }, geometry: { top: 10 }, effects: { texture: 40 } };
  assert.deepEqual(parseRecipe(recipe), recipe);
  const model = panelModel({ recipe, wb: null, asShot: null, upgradeExposure: null, newer: false });
  const saturation = recipeFromModel(model, { saturation: -20 });
  assert.deepEqual(saturation, { ...recipe, color: { saturation: -20 } });
  const crop = parseRecipe({ ...saturation, geometry: { left: 70 } });
  assert.deepEqual(crop, { ...saturation, geometry: { left: 70 } });
  assert.ok(!sameRecipe(recipe, crop!));
  assert.deepEqual(recipeFromModel(model, { reset: "all" }), DEFAULT_RECIPE);
});
