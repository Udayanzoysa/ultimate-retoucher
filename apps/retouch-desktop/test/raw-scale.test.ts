import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_RECIPE, DEFAULT_RECIPE_V1, LIGHT_KEYS, panelModel, RAW_LIMITS, recipeFromModel, type ControlKey, type RawChange, type RawRecipe } from "../src/shared/raw.ts";
import { formatValue, fromPosition, keyValue, parseValue, positions, stepValue, toPosition, typedValue } from "../src/renderer/raw-scale.ts";

const KEYS = Object.keys(RAW_LIMITS) as ControlKey[];
const read = (control: ControlKey, ...texts: string[]) => texts.map((text) => parseValue(control, text));

test("numbers are shown as the design writes them", () => {
  const shown = (control: ControlKey, values: (number | null)[]) => values.map((value) => formatValue(control, value));
  assert.deepEqual(shown("exposure", [0.35, 0, -1, 5, -0.05]), ["+0.35", "0.00", "\u22121.00", "+5.00", "\u22120.05"]);
  assert.deepEqual(shown("contrast", [25, 0, -40]), ["+25", "0", "\u221240"]);
  assert.deepEqual(shown("tint", [-3, 150, 0]), ["\u22123", "+150", "0"]);
  assert.deepEqual(shown("temp", [5122, 50000]), ["5122", "50000"]);
  for (const control of KEYS) assert.equal(formatValue(control, null), "—");
});

test("Exposure: a comma or a point is the decimal sign", () => {
  assert.deepEqual(read("exposure", "0,35", "+0.35", ".5", "\u22121", "-1", "\u20131", " 0.355 ", "1,234", "9", "-9"), [0.35, 0.35, 0.5, -1, -1, -1, 0.36, 1.23, 5, -5]);
  assert.ok(Object.is(parseValue("exposure", "-0"), 0));
  assert.deepEqual(read("exposure", "1 234", "1.2.3", "1,2,3"), [null, null, null]);
});

test("whole numbers: a comma, point or space before exactly three digits is a thousands sign, not a decimal sign (Review Focus 1)", () => {
  assert.deepEqual(read("temp", "5500", "5,500", "5.500", "5 500", "5\u00a0500", "5\u202f500", "12,500", "50.000"), [5500, 5500, 5500, 5500, 5500, 5500, 12500, 50000]);
  assert.deepEqual(read("temp", "5500K", "5500 k", "5,500 K", "5500.4", "1,234,567", "999999", "100"), [5500, 5500, 5500, 5500, 50000, 50000, 2000]);
  assert.deepEqual(read("contrast", "\u221240", "-40", "12.6", "+101", "1.234"), [-40, -40, 13, 100, 100]);
  assert.equal(parseValue("tint", "-151"), -150);
  assert.deepEqual(read("contrast", "40K", "40 K"), [null, null]); // only Temperature is in Kelvin
});

test("whole numbers: after a lone 0 or four or more digits, a point or comma is no thousands sign", () => {
  assert.deepEqual(read("temp", "5500.400", "5500,400 K", "5500 400"), [5500, 5500, null]);
  assert.deepEqual(read("contrast", "0.600", "0,250", "-0.600"), [1, 0, -1]);
});

test("Temperature: a number under 100 with a k is in thousands, as photographers write it; only there", () => {
  assert.deepEqual(read("temp", "5.5k", "5,5k", "6K", "50k", "5122K"), [5500, 5500, 6000, 50000, 5122]);
  assert.deepEqual(read("temp", "5.5 K", "1k", "99k", "5.5", "100k"), [5500, 2000, 50000, 2000, 2000]);
  assert.deepEqual(read("tint", "6k"), [null]);
});

test("empty text and text that is no number give null", () => {
  for (const control of KEYS) assert.deepEqual(read(control, "", " ", "abc", "K", "1e2", "--1", "+", "-", ".", ",", "0x10", "—", "5 5"), Array(13).fill(null), control);
});

test("every shown value reads back as itself, so leaving a box unchanged sends nothing", () => {
  for (const control of KEYS) {
    const { min, max } = positions(control === "temp" ? "tint" : control);
    const values = control === "temp" ? Array.from({ length: 48001 }, (_, i) => 2000 + i) : Array.from({ length: max - min + 1 }, (_, i) => fromPosition(control, min + i));
    for (const value of values) {
      assert.equal(parseValue(control, formatValue(control, value)), value);
      assert.equal(typedValue(control, formatValue(control, value), value), null);
    }
  }
});

test("typedValue: a new number, or null for the same one and for unreadable text", () => {
  assert.equal(typedValue("temp", "5,500", 5122), 5500);
  assert.equal(typedValue("temp", "5122 K", 5122), null);
  assert.equal(typedValue("exposure", "+0.351", 0.35), null); // the same after rounding
  assert.equal(typedValue("contrast", "abc", 5), null);
  assert.equal(typedValue("contrast", "500", 100), null); // clamped to the value shown
});

test("focusing and leaving every box of a version 1 and of an As shot photo changes nothing", () => {
  const reported = { wb: { temp: 5648, tint: 2, source: "camera" as const }, asShot: { temp: 5122, tint: -3 }, upgradeExposure: 0.93, newer: false };
  const recipes: RawRecipe[] = [{ ...DEFAULT_RECIPE_V1, wb: { mode: "asShot", warmth: 20, tint: 0 }, exposure: 0.5 }, DEFAULT_RECIPE_V1, DEFAULT_RECIPE];
  for (const recipe of recipes) {
    const model = panelModel({ recipe, ...reported });
    for (const control of KEYS) {
      const direct = control === "temp" || control === "tint" || control === "saturation";
      const shown = direct ? model[control] : model.light[control];
      const left = parseValue(control, formatValue(control, shown))!;
      const change = (direct ? { [control]: left } : { light: { [control]: left } }) as RawChange;
      assert.equal(recipeFromModel(model, change), null, `${control} of ${JSON.stringify(recipe)}`);
    }
  }
  assert.equal(LIGHT_KEYS.length + 3, KEYS.length);
});

test("steps: 0.05 and 0.5 for Exposure, 50 K and 500 K for Temperature, 1 and 10 for the others", () => {
  assert.deepEqual([stepValue("exposure", 0.35, 1, false), stepValue("exposure", 0.33, 1, false), stepValue("exposure", 0, -1, true), stepValue("exposure", 4.98, 1, false)],
    [0.4, 0.38, -0.5, 5]);
  assert.ok(Object.is(stepValue("exposure", 0.05, -1, false), 0));
  assert.deepEqual([stepValue("temp", 5122, 1, false), stepValue("temp", 5122, -1, true), stepValue("temp", 2100, -1, true)], [5172, 4622, 2000]);
  for (const control of KEYS.filter((key) => key !== "exposure" && key !== "temp")) {
    assert.deepEqual([stepValue(control, 0, -1, false), stepValue(control, 95, 1, true)], [-1, control === "tint" ? 105 : 100], control);
  }
});

test("the slider's keys", () => {
  assert.deepEqual(["ArrowRight", "ArrowUp", "ArrowLeft", "ArrowDown"].map((key) => keyValue("exposure", key, false, 1)), [1.05, 1.05, 0.95, 0.95]);
  assert.equal(keyValue("exposure", "ArrowRight", true, 1), 1.5);
  assert.deepEqual([keyValue("temp", "PageUp", false, 5000), keyValue("temp", "PageDown", false, 5000)], [5500, 4500]);
  assert.deepEqual([keyValue("temp", "Home", false, 5000), keyValue("temp", "End", false, 5000)], [2000, 50000]);
  for (const key of ["Enter", "Escape", " ", "a", "Tab"]) assert.equal(keyValue("temp", key, false, 5000), null, key);
});

test("the Temperature slider is logarithmic, both ways", () => {
  assert.deepEqual(positions("temp"), { min: 0, max: 10000 });
  assert.deepEqual([2000, 2850, 5500, 10000, 50000].map((temp) => toPosition("temp", temp)), [0, 1100, 3143, 5000, 10000]);
  assert.deepEqual([0, 5000, 10000].map((at) => fromPosition("temp", at)), [2000, 10000, 50000]);
  for (let temp = 2000; temp <= 50000; temp += 7) assert.ok(Math.abs(fromPosition("temp", toPosition("temp", temp)) - temp) / temp < 0.0005, String(temp));
  for (let at = 1; at <= 10000; at += 1) assert.ok(fromPosition("temp", at) >= fromPosition("temp", at - 1), String(at));
});

test("the other sliders: hundredths for Exposure, the value itself for the rest", () => {
  assert.deepEqual([positions("exposure"), positions("tint"), positions("blacks")], [{ min: -500, max: 500 }, { min: -150, max: 150 }, { min: -100, max: 100 }]);
  for (let at = -500; at <= 500; at += 1) assert.equal(toPosition("exposure", fromPosition("exposure", at)), at);
  assert.deepEqual([fromPosition("exposure", 35), toPosition("exposure", 0.35), fromPosition("tint", -3)], [0.35, 35, -3]);
});
