import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_RECIPE, DEFAULT_RECIPE_V1, NOTHING_REPORTED, RAW_WORDS, type RawRecipe, type RawSettings } from "../src/shared/raw.ts";
import { DEFAULT_RETOUCH } from "../src/shared/retouch.ts";
import { markupOf, tagWith } from "./markup.ts";

const section = await markupOf("src/renderer/raw-panel.tsx", "RawSection");
const openPhoto = await markupOf("src/renderer/photo-view.tsx", "OpenPhoto");
const none = () => {};
const KNOWN = { wb: { temp: 5122, tint: -3, source: "camera" }, asShot: { temp: 5122, tint: -3 } } as const;
const drawn = (recipe: RawRecipe, over: Partial<RawSettings> = {}, pick = { on: false, can: true }) => {
  const settings: RawSettings = { ...NOTHING_REPORTED, recipe, recipeKey: "0123456789abcdef", camera: { make: "Canon", model: "Canon EOS R6" },
    profiles: [{ id: "neutral", name: "Neutral" }], state: "ready", message: null, ...over };
  return section({ open: true, onToggle: none, curveTarget: { on: false, can: false, onToggle: none }, pick: { ...pick, onToggle: none }, raw: { photoId: "p1", raw: settings, shown: settings, move: none, settle: none, change: none, flush: async () => ({ ok: true }) } });
};
const off = (html: string, part: string) => tagWith(html, part).includes("disabled");
const box = (html: string, name: string) => tagWith(html, `aria-label="${name} value"`);
const shows = (html: string, name: string, text: string) => assert.ok(box(html, name).includes(`value="${text}"`), `${name}: ${box(html, name)}`);
const LABELS = ["Exposure", "Contrast", "Highlights", "Shadows", "Whites", "Blacks", "Temperature", "Tint"];
const RESET_ALL_ON = /<button(?![^>]*disabled)[^>]*>Reset all<\/button>/;

test("the row has Profile, Light and Colour in this order, with every control by its name", () => {
  const html = drawn(DEFAULT_RECIPE, KNOWN);
  const at = ['aria-label="Camera RAW"', ">Profile<", 'aria-label="Light"', ...LABELS.slice(0, 6).map((name) => `>${name}</label>`),
    'aria-label="Colour"', ">White balance<", ">Temperature</label>", ">Tint</label>"].map((part) => html.indexOf(part));
  assert.ok(at.every((place) => place >= 0), JSON.stringify(at));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  for (const name of LABELS) assert.ok(!box(html, name).includes("disabled"), name);
  shows(html, "Exposure", "0.00");
  shows(html, "Temperature", "5122");
  shows(html, "Tint", "\u22123");
  assert.ok(html.includes(RAW_WORDS.noProfile) && !html.includes(RAW_WORDS.generic));
  for (const gone of ["Warmth", "segmented"]) assert.ok(!html.includes(gone), gone);
  assert.equal(html.match(/class="tool-state"/g)?.length, 1);
});

test("nothing to reset: every Reset is off; after a change the right ones are on", () => {
  const same = drawn(DEFAULT_RECIPE, KNOWN);
  for (const name of ["Reset Light", "Reset Colour"]) assert.ok(off(same, `aria-label="${name}"`), name);
  assert.match(same, /<button[^>]*disabled[^>]*>Reset all<\/button>/);
  const edited = drawn({ ...DEFAULT_RECIPE, wb: { mode: "shade" }, light: { ...DEFAULT_RECIPE.light, contrast: 5 } });
  for (const name of ["Reset Light", "Reset Colour", "Reset Contrast", "Reset Temperature", "Reset Tint"]) assert.ok(!off(edited, `aria-label="${name}"`), name);
  assert.match(edited, RESET_ALL_ON);
  assert.ok(!edited.includes("Reset Exposure"));
  shows(edited, "Temperature", "7500"); // the table's numbers: no report is needed for a preset
});

test("As shot before the first answer: Temperature, Tint and Custom wait, the rest works", () => {
  const html = drawn(DEFAULT_RECIPE);
  for (const name of ["Temperature", "Tint"]) {
    shows(html, name, "—");
    assert.ok(box(html, name).includes("disabled"), name);
  }
  assert.ok(off(html, 'value="custom"'));
  assert.ok(!off(html, 'value="shade"') && !box(html, "Exposure").includes("disabled"));
});

test("a version 1 photo: every control waits until the engine has reported its numbers; Reset all and Try again work", () => {
  const old: RawRecipe = { ...DEFAULT_RECIPE_V1, wb: { mode: "asShot", warmth: 20, tint: 0 }, exposure: 0.5 };
  const waiting = drawn(old, { state: "failed", message: "boom" });
  for (const name of LABELS) assert.ok(box(waiting, name).includes("disabled") && box(waiting, name).includes('value="—"'), name);
  assert.equal(waiting.match(/<select[^>]*disabled/g)?.length, 3);
  assert.match(waiting, RESET_ALL_ON);
  assert.match(waiting, /<button(?![^>]*disabled)[^>]*>Try again<\/button>/);
  const known = drawn(old, { wb: { temp: 5900, tint: 4, source: "camera" }, asShot: KNOWN.asShot, upgradeExposure: 1.43 });
  for (const name of LABELS) assert.ok(!box(known, name).includes("disabled"), name);
  shows(known, "Exposure", "+1.43");
  shows(known, "Temperature", "5900");
  assert.match(known, /<option value="custom" selected="">Custom/);
});

test("the notes: an approximate Temperature, and a profile this camera does not have", () => {
  assert.ok(drawn(DEFAULT_RECIPE, { ...KNOWN, wb: { ...KNOWN.wb, source: "generic" } }).includes(RAW_WORDS.generic));
  const html = drawn({ ...DEFAULT_RECIPE, profile: "studio-x" }, { ...KNOWN, profileFallback: true });
  assert.ok(html.includes(RAW_WORDS.profileMissing) && !html.includes(RAW_WORDS.noProfile), html);
  assert.match(html, /<option value="studio-x" selected="">studio-x \(not available\)<\/option>/);
});

test("a recipe of a newer version: the note, and nothing works but Reset all", () => {
  const html = drawn(DEFAULT_RECIPE, { newer: true });
  assert.ok(html.includes(RAW_WORDS.newerNote));
  for (const name of LABELS) assert.ok(box(html, name).includes("disabled"), name);
  assert.equal(html.match(/<select[^>]*disabled[^>]*><option value="" selected="">—<\/option><\/select>/g)?.length, 2);
  for (const name of ["Reset Light", "Reset Colour"]) assert.ok(off(html, `aria-label="${name}"`), name);
  assert.match(html, RESET_ALL_ON);
});

test("the eyedropper is a switch beside the list, off while no point can be picked", () => {
  const button = (pick: { on: boolean; can: boolean }) => tagWith(drawn(DEFAULT_RECIPE, KNOWN, pick), 'aria-label="Pick a neutral point"');
  const still = button({ on: false, can: true });
  assert.ok(still.startsWith("<button") && still.includes('aria-pressed="false"') && !still.includes("disabled"), still);
  assert.ok(button({ on: true, can: true }).includes('aria-pressed="true"'));
  assert.ok(button({ on: false, can: false }).includes("disabled"));
});

test("the open photo shows pick mode's line, and says why a photo with an unreadable recipe has no picture", () => {
  const view = (raw: Partial<RawSettings>, screenUrl: string | null, pick: { line: string; onPoint: () => void } | null) => openPhoto({
    photo: { id: "p1", name: "a.cr3", status: "ready", screenUrl, width: 40, height: 30, raw: { ...NOTHING_REPORTED, recipe: DEFAULT_RECIPE, state: "ready", ...raw } },
    scale: 1, settings: DEFAULT_RETOUCH, tools: null, before: false, pan: { id: "p1", scale: 1, x: 0, y: 0 }, pick,
  });
  const line = `<p class="stage-label raw-pick-line" role="status">${RAW_WORDS.pickLine}</p>`;
  assert.ok(view({}, "retouch://media/x", { line: RAW_WORDS.pickLine, onPoint: none }).includes(line));
  assert.ok(!view({}, "retouch://media/x", null).includes("raw-pick-line"));
  assert.ok(view({ newer: true }, null, null).includes(`<p>${RAW_WORDS.newer}</p>`));
  assert.ok(view({ state: "provisional" }, null, null).includes(`<p role="status">${RAW_WORDS.developing}</p>`));
});
