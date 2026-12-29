import assert from "node:assert/strict";
import { test } from "node:test";
import { fileTypeNames, isRaw, PHOTO_EXTENSIONS } from "../src/shared/file-types.ts";
import { cameraName, DEFAULT_RECIPE, DEFAULT_RECIPE_V1, parseRaw, parseRecipe, sameRecipe, type RawRecipeV1 } from "../src/shared/raw.ts";

const wb = (over: object) => ({ ...DEFAULT_RECIPE_V1, wb: { ...DEFAULT_RECIPE_V1.wb, ...over } });

test("parseRecipe accepts the default and canonical recipes", () => {
  assert.deepEqual(parseRecipe(DEFAULT_RECIPE_V1), DEFAULT_RECIPE_V1);
  const edge = { v: 1, profile: "neutral", wb: { mode: "auto", warmth: -100, tint: 100 }, exposure: -2 };
  assert.deepEqual(parseRecipe(edge), edge);
  assert.ok(Object.is((parseRecipe({ ...DEFAULT_RECIPE_V1, exposure: -0 }) as RawRecipeV1).exposure, 0));
  assert.equal((parseRecipe({ ...DEFAULT_RECIPE_V1, exposure: 0.30000000000000004 }) as RawRecipeV1).exposure, 0.3);
});

test("parseRecipe refuses what the engine refuses", () => {
  const bad: unknown[] = [
    { ...DEFAULT_RECIPE_V1, v: 2 }, { ...DEFAULT_RECIPE_V1, v: true }, { ...DEFAULT_RECIPE_V1, profile: "" },
    { ...DEFAULT_RECIPE_V1, profile: "Portrait R6" }, wb({ mode: "shade" }), wb({ warmth: 0.5 }), wb({ warmth: 101 }),
    wb({ tint: "0" }), wb({ tint: true }), { ...DEFAULT_RECIPE_V1, exposure: 2.05 }, { ...DEFAULT_RECIPE_V1, exposure: 0.25 },
    { ...DEFAULT_RECIPE_V1, exposure: NaN }, { ...DEFAULT_RECIPE_V1, exposure: "1" }, { ...DEFAULT_RECIPE_V1, sharpen: 1 },
    wb({ extra: 1 }), [], null,
  ];
  for (const value of bad) assert.equal(parseRecipe(value), null, JSON.stringify(value));
});

test("parseRaw falls back field by field", () => {
  assert.equal(parseRaw("x"), null);
  assert.equal(parseRaw(null), null);
  const broken = parseRaw({ recipe: { v: 3 }, recipeKey: "0123456789abcdef", camera: { make: 1, model: null }, profiles: [], state: "ready" });
  assert.deepEqual(broken?.recipe, DEFAULT_RECIPE);
  assert.equal(broken?.recipeKey, null);
  assert.deepEqual(broken?.camera, { make: "", model: "" });
  assert.equal(parseRaw({ recipe: DEFAULT_RECIPE, recipeKey: "xyz" })?.recipeKey, null);
  assert.equal(parseRaw({ recipe: DEFAULT_RECIPE, recipeKey: "0123456789abcdef" })?.recipeKey, "0123456789abcdef");
  assert.equal(parseRaw({ state: "done" })?.state, "developing");
  assert.equal(parseRaw({ state: "failed", message: "x" })?.message, "x");
  const profiles = parseRaw({ profiles: [{ id: "neutral", name: "Neutral" }, { id: 1 }, "x"] })?.profiles;
  assert.deepEqual(profiles, [{ id: "neutral", name: "Neutral" }]);
});

test("cameraName", () => {
  assert.equal(cameraName({ make: "Canon", model: "Canon EOS R6" }), "Canon EOS R6");
  assert.equal(cameraName({ make: "Ultimate Retoucher", model: "Sample DNG" }), "Ultimate Retoucher Sample DNG");
  assert.equal(cameraName({ make: "NIKON CORPORATION", model: "NIKON Z 6" }), "NIKON Z 6");
  assert.equal(cameraName({ make: "Sony", model: "" }), "Sony");
  assert.equal(cameraName({ make: "", model: "" }), "Unknown camera");
});

test("sameRecipe", () => {
  assert.equal(sameRecipe(DEFAULT_RECIPE_V1, { ...DEFAULT_RECIPE_V1, wb: { ...DEFAULT_RECIPE_V1.wb } }), true);
  assert.equal(sameRecipe(DEFAULT_RECIPE_V1, { ...DEFAULT_RECIPE_V1, exposure: -0 }), true);
  assert.equal(sameRecipe(DEFAULT_RECIPE_V1, wb({ warmth: 1 }) as typeof DEFAULT_RECIPE_V1), false);
});

test("RAW is a photo type", () => {
  assert.equal(fileTypeNames(PHOTO_EXTENSIONS).at(-1), "Camera RAW");
  assert.equal(isRaw("x/IMG.CR3"), true);
  assert.equal(isRaw("x.tif"), false);
  assert.equal(isRaw("a.urxm"), false);
});
