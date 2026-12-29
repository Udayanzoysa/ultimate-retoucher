import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { PhotoView } from "../src/shared/contract.ts";
import { DEFAULT_RECIPE, DEFAULT_RECIPE_V1, NOTHING_REPORTED, type RawRecipe, type RawSettings, type RawState } from "../src/shared/raw.ts";
import { defaultCloudTools } from "../src/shared/cloud-tools.ts";
import { DEFAULT_RETOUCH } from "../src/shared/retouch.ts";
import { DEFAULT_SKIN_MASK } from "../src/shared/skin-mask.ts";
import { backAtStart, developing, formatName, later, rawLine, settingsShown, usesNeutral } from "../src/renderer/raw-state.ts";
import { adjustCurveAtTone, DEFAULT_CURVE } from "../src/shared/raw-curve.ts";

const raw = (state: RawState, message: string | null = null, recipe: RawRecipe = DEFAULT_RECIPE): RawSettings =>
  ({ ...NOTHING_REPORTED, recipe, recipeKey: null, camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [], state, message });
const photo = (settings: RawSettings | null, id = "p1"): PhotoView => ({ id, name: "IMG_0001.CR3", folder: "C:/x", status: "ready", message: null,
  format: "raw", width: null, height: null, bits: null, profile: null, thumbUrl: null, screenUrl: null, fromLightroom: false, exportStatus: null, exportEngine: null, paid: false,
  retouch: DEFAULT_RETOUCH, cloudTools: defaultCloudTools(), takesTools: true, skinMask: DEFAULT_SKIN_MASK, raw: settings });
const lit = (exposure: number) => ({ ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure } });
const brighter = lit(0.5);

test("formatName says Camera RAW with the file's type, and the known names otherwise", () => {
  assert.equal(formatName("raw", "IMG_0001.CR3"), "Camera RAW (CR3)");
  assert.equal(formatName("raw", "x.dng"), "Camera RAW (DNG)");
  assert.equal(formatName("jpeg", "a.jpg"), "JPEG");
  assert.equal(formatName("urxm", "a.urxm"), "URXM");
  assert.equal(formatName("heic", "a.heic"), "HEIC");
});

test("rawLine says Developing… until ready and the message when failed", () => {
  assert.equal(rawLine(null), null);
  assert.deepEqual(rawLine(raw("provisional")), { text: "Developing…", problem: false });
  assert.deepEqual(rawLine(raw("developing")), { text: "Developing…", problem: false });
  assert.deepEqual(rawLine(raw("failed", "boom")), { text: "boom", problem: true });
  assert.equal(rawLine(raw("ready")), null);
});

const reported: RawSettings = { ...raw("ready"), wb: { temp: 5648, tint: 2, source: "camera" }, asShot: { temp: 5122, tint: -3 } };

test("a curve or saturation move is sent even when the earlier RAW controls stay unchanged", () => {
  const curve = adjustCurveAtTone(DEFAULT_CURVE, 600, 100);
  assert.equal(backAtStart({ photoId: "p1", recipe: { ...brighter, curve } }, photo({ ...reported, recipe: brighter })), false);
  assert.equal(backAtStart({ photoId: "p1", recipe: { ...brighter, color: { saturation: 25 } } }, photo({ ...reported, recipe: brighter })), false);
  assert.equal(backAtStart({ photoId: "p1", recipe: brighter }, photo({ ...reported, recipe: brighter })), true);
});

test("Stage C slider movement is detected with Stage B edits already saved", () => {
  const recipe = { ...brighter, color: { saturation: 20 }, effects: { grain: 30 } };
  const stored = photo({ ...reported, recipe });
  assert.equal(backAtStart({ photoId: "p1", recipe: { ...recipe, effects: { grain: 45 } } }, stored), false);
  assert.equal(backAtStart({ photoId: "p1", recipe }, stored), true);
});

test("selective color changes are sent by the debounced RAW slider path", () => {
  const recipe = { ...brighter, effects: { grain: 30 } };
  const stored = photo({ ...reported, recipe });
  assert.equal(backAtStart({ photoId: "p1", recipe: { ...recipe, vibrance: { amount: 25 } } }, stored), false);
  assert.equal(backAtStart({ photoId: "p1", recipe: { ...recipe, bwMix: { enabled: 1 } } }, stored), false);
  assert.equal(backAtStart({ photoId: "p1", recipe: { ...recipe, vibrance: { amount: 0 } } }, stored), true);
});

test("settingsShown: this photo's edit in place of the stored recipe, else what is stored", () => {
  assert.equal(settingsShown(null, photo(reported)), reported);
  assert.equal(settingsShown({ photoId: "p2", recipe: brighter }, photo(reported)), reported); // another photo's edit
  assert.equal(settingsShown({ photoId: "p1", recipe: brighter }, photo(null)), null);
  assert.deepEqual(settingsShown({ photoId: "p1", recipe: brighter }, photo(reported)), { ...reported, recipe: brighter }); // Light keeps the white balance
});

test("settingsShown drops what the engine reported about something else (Review Focus 3)", () => {
  const shown = (stored: RawSettings, recipe: RawRecipe) => settingsShown({ photoId: "p1", recipe }, photo(stored))!;
  const auto: RawRecipe = { ...DEFAULT_RECIPE, wb: { mode: "auto" } };
  assert.deepEqual([shown(reported, auto).wb, shown(reported, auto).asShot], [null, { temp: 5122, tint: -3 }]);
  const old = { ...reported, recipe: DEFAULT_RECIPE_V1, upgradeExposure: 0.93 };
  assert.equal(shown(old, DEFAULT_RECIPE_V1).upgradeExposure, 0.93); // Try again
  assert.equal(shown(old, brighter).upgradeExposure, null);
  const missing = { ...reported, recipe: { ...DEFAULT_RECIPE, profile: "soft" }, profileFallback: true };
  assert.equal(shown(missing, { ...brighter, profile: "soft" }).profileFallback, true);
  assert.equal(shown(missing, DEFAULT_RECIPE).profileFallback, false);
  assert.equal(shown({ ...reported, newer: true }, DEFAULT_RECIPE).newer, false); // Reset all
});

test("usesNeutral follows the profile really used", () => {
  const soft = { ...reported, recipe: { ...DEFAULT_RECIPE, profile: "soft" } };
  assert.deepEqual([usesNeutral(reported), usesNeutral(soft), usesNeutral({ ...soft, profileFallback: true }), usesNeutral({ ...reported, newer: true })], [true, false, true, false]);
});

test("developing is true only while provisional or developing", () => {
  assert.equal(developing(null), false);
  assert.equal(developing(raw("provisional")), true);
  assert.equal(developing(raw("developing")), true);
  assert.equal(developing(raw("ready")), false);
  assert.equal(developing(raw("failed", "x")), false);
});

test("later runs once after the quiet time, at once on now, never after cancel", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let runs = 0;
    const timer = later(() => { runs += 1; }, 300);
    timer.call();
    mock.timers.tick(200);
    timer.call();
    mock.timers.tick(299);
    assert.equal(runs, 0);
    mock.timers.tick(1);
    assert.equal(runs, 1);
    mock.timers.tick(1000);
    assert.equal(runs, 1);

    timer.call();
    timer.now();
    assert.equal(runs, 2);
    mock.timers.tick(1000);
    assert.equal(runs, 2);

    timer.call();
    timer.cancel();
    mock.timers.tick(1000);
    assert.equal(runs, 2);
  } finally {
    mock.timers.reset();
  }
});
