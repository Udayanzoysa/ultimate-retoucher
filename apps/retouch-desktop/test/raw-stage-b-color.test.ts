import assert from "node:assert/strict";
import test from "node:test";
import { canReset, DEFAULT_RECIPE, NOTHING_REPORTED, panelModel, parseRaw, parseRecipe, recipeFromModel, sameRecipe } from "../src/shared/raw.ts";
import { nearestColorBand } from "../src/shared/raw-stage-b-color.ts";

const edited = {
  ...DEFAULT_RECIPE,
  vibrance: { amount: 45 },
  hsl: { redHue: 10, orangeSaturation: -40, greenLuminance: 40 },
  pointColor: { enabled: 1, sampleHue: 9, sampleSaturation: 20, sampleLightness: 70, range: 12, hue: 40 },
  colorGrading: { shadowsHue: 245, shadowsSaturation: 30, highlightsLuminance: 40, blending: 60, balance: -12 },
  calibration: { redHue: 20, greenSaturation: 10, shadowTint: -30 },
  bwMix: { enabled: 1, aqua: -20 },
  color: { saturation: -10 },
  geometry: { left: 20 },
} as const;

test("Stage B color recipe survives stored JSON, an existing slider and group resets", () => {
  const stored = parseRaw({ recipe: JSON.parse(JSON.stringify(edited)), state: "ready" });
  assert.deepEqual(stored?.recipe, edited);
  assert.equal(stored?.newer, false);
  const model = panelModel({ recipe: edited, ...NOTHING_REPORTED });
  assert.equal(canReset(model).all, true);
  assert.deepEqual(recipeFromModel(model, { light: { exposure: 0.25 } }),
    { ...edited, light: { ...edited.light, exposure: 0.25 } });
  assert.deepEqual(recipeFromModel(model, { reset: "all" }), DEFAULT_RECIPE);
  const withoutHsl = parseRecipe({ ...edited, hsl: {} })!;
  assert.equal(sameRecipe(withoutHsl, edited), false);
  assert.equal(sameRecipe(parseRecipe(edited)!, edited), true);
  assert.deepEqual(parseRecipe({ ...edited, hsl: { redHue: 0 } }), withoutHsl);
});

test("neutral and invalid settings are handled consistently with the engine", () => {
  assert.deepEqual(parseRecipe({ ...DEFAULT_RECIPE, vibrance: { amount: 0 }, colorGrading: { blending: 50 },
    pointColor: { range: 35 }, calibration: {}, bwMix: { enabled: 0 } }), DEFAULT_RECIPE);
  for (const invalid of [
    { hsl: { redHue: -181 } }, { pointColor: { range: 0 } }, { colorGrading: { balance: true } },
    { calibration: { shadowTint: 0.1 } }, { vibrance: { unknown: 0 } }, { bwMix: { enabled: 2 } },
  ]) assert.equal(parseRecipe({ ...DEFAULT_RECIPE, ...invalid }), null);
  assert.equal(nearestColorBand(359), "red");
  assert.equal(nearestColorBand(34), "orange");
  assert.equal(nearestColorBand(281), "purple");
});
