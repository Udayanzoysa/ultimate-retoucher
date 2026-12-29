import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  canReset, DEFAULT_RECIPE, DEFAULT_RECIPE_V1, DEFAULT_RECIPE_V2, LIGHT_KEYS, panelModel, parseRaw, parseRecipe, parseWb, RAW_WORDS, rawValue,
  recipeFromModel, sameRecipe, sameWhiteBalance, upgradeRecipe, WB_PRESETS, type PanelModel, type RawChange, type RawLight, type RawRecipe,
  type RawRecipeV1, type RawRecipeV2, type RawSettings, type RawWb, type WhiteBalance,
} from "../src/shared/raw.ts";

type Vectors = {
  valid: { name: string; in: unknown; canonical: unknown }[]; invalid: { name: string; in: unknown; field: string }[];
  presets: Record<string, { temp: number; tint: number }>;
  upgrades: { name: string; v1: RawRecipeV1; wb: RawWb | null; exposure: number | null; v2: RawRecipeV2 | null }[];
};
const vectors = JSON.parse(readFileSync(join(import.meta.dirname, "data", "raw-recipe-vectors.json"), "utf8")) as Vectors;
const ZERO: RawLight = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 };
const old = (wb: Partial<RawRecipeV1["wb"]> = {}, exposure = 0): RawRecipeV1 => ({ ...DEFAULT_RECIPE_V1, wb: { ...DEFAULT_RECIPE_V1.wb, ...wb }, exposure });
const now = (wb: WhiteBalance = { mode: "asShot" }, light: Partial<RawLight> = {}): RawRecipeV2 => ({ ...DEFAULT_RECIPE_V2, wb, light: { ...ZERO, ...light } });
const CAMERA = { temp: 5122, tint: -3 };
const USED: RawWb = { temp: 5648, tint: 2, source: "camera" };
const known = (recipe: RawRecipe, over: Partial<RawSettings> = {}) => ({ recipe, wb: USED, asShot: CAMERA, upgradeExposure: 1.6, newer: false, ...over });
const shown = (recipe: RawRecipe, over: Partial<RawSettings> = {}): PanelModel => panelModel(known(recipe, over));

test("the shared vectors: valid, invalid, presets and upgrades", () => {
  for (const group of ["valid", "invalid", "upgrades"] as const) assert.ok(vectors[group].length > 0, group);
  for (const one of vectors.valid) {
    assert.deepEqual(parseRecipe(one.in), parseRecipe(one.canonical), one.name);
    assert.equal(JSON.stringify(parseRecipe(one.in)), JSON.stringify(one.canonical), `${one.name}: the canonical form, field by field`);
  }
  for (const one of vectors.invalid) assert.equal(parseRecipe(one.in), null, one.name);
  assert.deepEqual(vectors.presets, WB_PRESETS);
  for (const one of vectors.upgrades) {
    assert.deepEqual(parseRecipe(one.v1), one.v1, `${one.name}: a version 1 recipe`);
    assert.deepEqual(upgradeRecipe(one.v1, one.wb, one.exposure), one.v2, one.name);
  }
});

test("the defaults: version 2 for new photos, version 1 unchanged", () => {
  assert.equal(DEFAULT_RECIPE, DEFAULT_RECIPE_V2);
  assert.deepEqual(DEFAULT_RECIPE_V2, { v: 2, profile: "neutral", wb: { mode: "asShot" }, light: ZERO });
  assert.deepEqual(DEFAULT_RECIPE_V1, { v: 1, profile: "neutral", wb: { mode: "asShot", warmth: 0, tint: 0 }, exposure: 0 });
});

test("a version 2 exposure is a multiple of 0.01, and every one of them is accepted", () => {
  for (const exposure of [0.005, 0.333, 4.999, NaN, Infinity]) assert.equal(parseRecipe(now({ mode: "asShot" }, { exposure })), null, String(exposure));
  assert.deepEqual(parseRecipe(now({ mode: "asShot" }, { exposure: 0.1 + 0.2 })), now({ mode: "asShot" }, { exposure: 0.3 }));
  for (let i = -500; i <= 500; i += 1) {
    const parsed = parseRecipe(now({ mode: "asShot" }, { exposure: i / 100 }));
    assert.ok(parsed?.v === 2 && Object.is(parsed.light.exposure, i === 0 ? 0 : i / 100), String(i));
  }
});

test("a parsed recipe is a new object", () => {
  const parsed = parseRecipe(DEFAULT_RECIPE_V2) as RawRecipeV2;
  assert.notEqual(parsed, DEFAULT_RECIPE_V2);
  assert.notEqual(parsed.light, DEFAULT_RECIPE_V2.light);
});

test("sameRecipe compares every field of both versions", () => {
  assert.equal(sameRecipe(now(), structuredClone(DEFAULT_RECIPE_V2)), true);
  assert.equal(sameRecipe(old({ warmth: 5 }, 0.3), old({ warmth: 5 }, 0.3)), true);
  for (const other of [old({ warmth: 6 }, 0.3), old({ warmth: 5 }, 0.4), old({ warmth: 5, tint: 1 }, 0.3)]) assert.equal(sameRecipe(old({ warmth: 5 }, 0.3), other), false);
  assert.equal(sameRecipe(old(), now()), false);
  assert.equal(sameRecipe(now(), old()), false);
  assert.equal(sameRecipe(now({ mode: "custom", temp: 5500, tint: 10 }), now({ mode: "custom", temp: 5500, tint: 11 })), false);
  assert.equal(sameRecipe(now({ mode: "custom", temp: 5500, tint: 10 }), now({ mode: "daylight" })), false);
  assert.equal(sameRecipe(now(), { ...now(), profile: "other" }), false);
  for (const key of LIGHT_KEYS) assert.equal(sameRecipe(now(), now({ mode: "asShot" }, { [key]: 1 })), false, key);
});

test("sameWhiteBalance looks at the white balance only, also between the versions", () => {
  assert.equal(sameWhiteBalance(now(), now({ mode: "asShot" }, { exposure: 1 })), true);
  assert.equal(sameWhiteBalance(now(), now({ mode: "auto" })), false);
  assert.equal(sameWhiteBalance(now({ mode: "custom", temp: 3000, tint: 0 }), now({ mode: "custom", temp: 3001, tint: 0 })), false);
  assert.equal(sameWhiteBalance(old({ warmth: 5 }), old({ warmth: 5 }, 1)), true);
  assert.equal(sameWhiteBalance(old({ warmth: 5 }), old({ warmth: 6 })), false);
  assert.equal(sameWhiteBalance(old(), now()), true);
  assert.equal(sameWhiteBalance(now({ mode: "auto" }), old({ mode: "auto" })), true);
  assert.equal(sameWhiteBalance(old({ warmth: 5 }), now()), false);
  assert.equal(sameWhiteBalance(old({ mode: "daylight" }), now({ mode: "daylight" })), false); // the camera's daylight is not the preset
});

test("panelModel shows a version 1 photo through the new controls once the engine has reported its numbers", () => {
  const light = { ...ZERO, exposure: 1.6 }; // the matching exposure, not the 2.0 of the old recipe
  assert.deepEqual(shown(old({}, 2)), { waiting: false, profile: "neutral", mode: "asShot", ...CAMERA, light, saturation: 0 });
  assert.deepEqual(shown(old({ mode: "auto" }, 2)), { waiting: false, profile: "neutral", mode: "auto", temp: 5648, tint: 2, light, saturation: 0 });
  for (const wb of [{ warmth: 20 }, { tint: -5 }, { mode: "auto", warmth: 1 }, { mode: "daylight" }] as const) {
    assert.deepEqual(shown(old(wb, 2)), { waiting: false, profile: "neutral", mode: "custom", temp: 5648, tint: 2, light, saturation: 0 }, JSON.stringify(wb));
  }
});

test("panelModel waits for a version 1 photo without its numbers, and for a recipe it can't read", () => {
  assert.deepEqual(shown(old({}, 2), { upgradeExposure: null }), { waiting: true, profile: "neutral", mode: "asShot", temp: null, tint: null, light: ZERO, saturation: 0 });
  assert.equal(shown(old({ warmth: 20 }), { wb: null }).waiting, true);
  assert.equal(shown(old(), { wb: null }).waiting, false); // As shot needs no Kelvin to be kept
  assert.equal(shown(now(), { newer: true }).waiting, true);
});

test("panelModel shows a version 2 photo: its own numbers, the table's, the camera's, or the engine's", () => {
  const seen = (recipe: RawRecipeV2, over: Partial<RawSettings> = {}) => { const { mode, temp, tint } = shown(recipe, over); return [mode, temp, tint]; };
  assert.deepEqual(seen(now({ mode: "custom", temp: 3000, tint: 7 })), ["custom", 3000, 7]);
  assert.deepEqual(seen(now({ mode: "shade" }), { wb: null, asShot: null }), ["shade", 7500, 10]);
  assert.deepEqual(seen(now(), { wb: null }), ["asShot", 5122, -3]);
  assert.deepEqual(seen(now({ mode: "auto" })), ["auto", 5648, 2]);
  assert.deepEqual(seen(now(), { asShot: null }), ["asShot", null, null]);
  assert.deepEqual(seen(now({ mode: "auto" }), { wb: null }), ["auto", null, null]);
  assert.equal(shown(now(), { wb: null, asShot: null }).waiting, false); // only the two numbers wait
});

test("a change of one control keeps everything else", () => {
  const custom = now({ mode: "custom", temp: 3000, tint: 7 }, { exposure: 0.35 });
  assert.deepEqual(recipeFromModel(shown(custom), { light: { highlights: -40 } }), now({ mode: "custom", temp: 3000, tint: 7 }, { exposure: 0.35, highlights: -40 }));
  assert.deepEqual(recipeFromModel(shown(custom), { profile: "soft" }), { ...custom, profile: "soft" });
  assert.deepEqual(recipeFromModel(shown(custom), { mode: "shade" }), now({ mode: "shade" }, { exposure: 0.35 }));
  assert.deepEqual(recipeFromModel(shown(now()), { temp: 6000 }), now({ mode: "custom", temp: 6000, tint: -3 }));
  assert.deepEqual(recipeFromModel(shown(now({ mode: "shade" })), { tint: 25 }), now({ mode: "custom", temp: 7500, tint: 25 }));
  assert.deepEqual(recipeFromModel(shown(now()), { mode: "custom" }), now({ mode: "custom", ...CAMERA }));
  assert.deepEqual(recipeFromModel(shown(now(), { asShot: null }), { wb: { temp: 4800, tint: 6 } }), now({ mode: "custom", temp: 4800, tint: 6 }));
  assert.deepEqual(recipeFromModel(shown(now()), { wb: CAMERA }), now({ mode: "custom", ...CAMERA })); // a picked point is Custom, also with the numbers shown
});

test("values are kept in range and on their step", () => {
  assert.deepEqual([rawValue("exposure", 0.1 + 0.2), rawValue("exposure", 7), rawValue("temp", 1), rawValue("shadows", -100.4), rawValue("tint", 1e9)], [0.3, 5, 2000, -100, 150]);
  assert.ok(Object.is(rawValue("exposure", -0.001), 0));
  assert.deepEqual(recipeFromModel(shown(now()), { light: { exposure: 9, blacks: -7.4 } }), now({ mode: "asShot" }, { exposure: 5, blacks: -7 }));
  assert.deepEqual(recipeFromModel(shown(now()), { temp: 60000 })?.wb, { mode: "custom", temp: 50000, tint: -3 });
});

test("no change gives null: every value put back as it is shown, for a version 1 and a version 2 photo", () => {
  for (const recipe of [old({}, 2), old({ warmth: 20 }, 2), old({ mode: "auto" }), now(), now({ mode: "auto" }), now({ mode: "flash" }), now({ mode: "custom", temp: 3000, tint: 7 }, { exposure: 0.35 })]) {
    const model = shown(recipe);
    const same: RawChange[] = [
      { profile: model.profile }, { mode: model.mode }, { temp: model.temp! }, { temp: model.temp! + 0.3 }, { tint: model.tint! }, { light: model.light }, { light: {} },
      ...LIGHT_KEYS.map((key) => ({ light: { [key]: model.light[key] } })), { light: { exposure: model.light.exposure + 0.004 } },
    ];
    for (const change of same) assert.equal(recipeFromModel(model, change), null, `${JSON.stringify(recipe)} ${JSON.stringify(change)}`);
  }
  assert.equal(recipeFromModel(shown(now({ mode: "custom", ...CAMERA })), { wb: CAMERA }), null);
});

test("a number not known yet: the other one can't be moved and Custom can't be chosen, the rest works", () => {
  const model = shown(now(), { asShot: null });
  for (const change of [{ temp: 6000 }, { tint: 5 }, { mode: "custom" }] as const) assert.equal(recipeFromModel(model, change), null, JSON.stringify(change));
  assert.deepEqual(recipeFromModel(model, { mode: "auto" }), now({ mode: "auto" }));
  assert.deepEqual(recipeFromModel(model, { light: { contrast: 5 } }), now({ mode: "asShot" }, { contrast: 5 }));
});

test("the first change of a version 1 photo stores what was shown, with the matching exposure", () => {
  assert.deepEqual(recipeFromModel(shown(old({ warmth: 20 }, 2)), { light: { contrast: 10 } }), now({ mode: "custom", temp: 5648, tint: 2 }, { exposure: 1.6, contrast: 10 }));
  assert.deepEqual(recipeFromModel(shown(old({}, 2)), { light: { contrast: 10 } }), now({ mode: "asShot" }, { exposure: 1.6, contrast: 10 }));
});

test("while the model waits only Reset all works", () => {
  for (const model of [shown(old({}, 2), { upgradeExposure: null }), shown(now(), { newer: true })]) {
    const changes: RawChange[] = [{ profile: "soft" }, { mode: "shade" }, { mode: "custom" }, { temp: 6000 }, { tint: 5 }, { wb: CAMERA }, { light: { contrast: 5 } }, { reset: "light" }, { reset: "colour" }];
    for (const change of changes) assert.equal(recipeFromModel(model, change), null, JSON.stringify(change));
    assert.deepEqual(canReset(model), { all: true, light: false, colour: false });
    assert.deepEqual(recipeFromModel(model, { reset: "all" }), DEFAULT_RECIPE);
  }
});

test("the three Resets, and when there is nothing to reset", () => {
  const edited: RawRecipeV2 = { ...now({ mode: "shade" }, { blacks: 5 }), profile: "soft" };
  const model = shown(edited);
  assert.deepEqual(canReset(model), { all: true, light: true, colour: true });
  assert.deepEqual(recipeFromModel(model, { reset: "light" }), { ...edited, light: ZERO });
  assert.deepEqual(recipeFromModel(model, { reset: "colour" }), { ...edited, wb: { mode: "asShot" } });
  assert.deepEqual(recipeFromModel(model, { reset: "all" }), DEFAULT_RECIPE);
  assert.deepEqual(canReset(shown({ ...now(), profile: "soft" })), { all: true, light: false, colour: false });
  for (const untouched of [shown(now()), shown(old(), { upgradeExposure: 0 })]) {
    assert.deepEqual(canReset(untouched), { all: false, light: false, colour: false });
    for (const reset of ["all", "light", "colour"] as const) assert.equal(recipeFromModel(untouched, { reset }), null, reset);
  }
});

test("saturation survives other edits and resets to the Stage A recipe", () => {
  const baseline = now();
  const edited = recipeFromModel(shown(baseline), { saturation: 40 });
  assert.deepEqual(edited, { ...baseline, color: { saturation: 40 } });
  assert.deepEqual(parseRecipe(edited), edited);
  assert.equal(sameRecipe(baseline, edited!), false);
  assert.equal(canReset(shown(edited!)).all, true);
  assert.deepEqual(recipeFromModel(shown(edited!), { mode: "shade" }), { ...edited, wb: { mode: "shade" } });
  assert.deepEqual(recipeFromModel(shown(edited!), { saturation: 0 }), baseline);
  assert.deepEqual(parseRecipe({ ...baseline, color: { saturation: 0 } }), baseline);
  assert.equal(parseRecipe({ ...baseline, color: { saturation: 101 } }), null);
});

test("parseRaw reads what the engine reported, and bears its absence and wrong numbers", () => {
  const stored = { recipe: old({ warmth: 20 }), recipeKey: "0123456789abcdef", camera: { make: "", model: "" }, profiles: [], state: "ready", message: null };
  const none = { wb: null, asShot: null, upgradeExposure: null, profileFallback: false, v1: null, newer: false };
  assert.deepEqual(parseRaw(stored), { ...stored, ...none });
  const reported = { wb: USED, asShot: CAMERA, upgradeExposure: 0.93, profileFallback: true };
  assert.deepEqual(parseRaw({ ...stored, ...reported }), { ...stored, ...none, ...reported });
  assert.deepEqual(parseRaw({ ...stored, recipe: now(), ...reported, v1: old({ warmth: 20 }) }),
    { ...stored, recipe: now(), ...reported, upgradeExposure: null, v1: old({ warmth: 20 }), newer: false }); // a matching exposure belongs to version 1 only
  assert.deepEqual(parseRaw({ ...stored, wb: { ...USED, temp: 1 }, asShot: { temp: 5000, tint: 151 }, upgradeExposure: 6, profileFallback: "yes", v1: now(), newer: true }), { ...stored, ...none });
  for (const bad of [null, "x", {}, CAMERA, { ...USED, source: "moon" }, { ...USED, temp: 5000.5 }, { temp: 5000, source: "dng" }]) assert.equal(parseWb(bad), null, JSON.stringify(bad));
});

test("parseRaw marks a stored recipe it can't read, and does not mark a missing one", () => {
  const stored = { recipeKey: "0123456789abcdef", camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [], state: "developing", message: "x", wb: USED, asShot: CAMERA };
  for (const recipe of [{ ...now(), v: 3 }, { v: 3 }, { ...now(), sharpen: 1 }, "neutral", 0]) {
    const read = parseRaw({ ...stored, recipe })!;
    assert.deepEqual([read.newer, read.recipe, read.recipeKey, read.state, read.message, read.wb, read.asShot], [true, DEFAULT_RECIPE, null, "ready", null, null, null]);
    assert.equal(read.camera.model, "Canon EOS R6");
  }
  for (const missing of [stored, { ...stored, recipe: null }]) {
    const read = parseRaw(missing)!;
    assert.deepEqual([read.newer, read.recipe, read.recipeKey, read.state], [false, DEFAULT_RECIPE, null, "developing"]);
  }
});

test("the words of the new controls, exactly", () => {
  assert.equal(RAW_WORDS.pickPoint, "Pick a neutral point");
  assert.equal(RAW_WORDS.pickLine, "Click a neutral grey or white area in the photo.");
  assert.equal(RAW_WORDS.pickReading, "Reading…");
  assert.equal(RAW_WORDS.profileMissing, "This photo’s saved profile is not available for this camera. Neutral is used.");
  assert.equal(RAW_WORDS.generic, "Temperature is approximate for this camera.");
  assert.equal(RAW_WORDS.newer, "This photo’s Camera RAW settings were made by a newer version of Ultimate Retoucher.");
  assert.equal(RAW_WORDS.newerNote, `${RAW_WORDS.newer} Reset all to start again with this version.`);
  assert.deepEqual([RAW_WORDS.light, RAW_WORDS.colour, RAW_WORDS.temperature, RAW_WORDS.resetAll, RAW_WORDS.unknown], ["Light", "Colour", "Temperature", "Reset all", "—"]);
});
