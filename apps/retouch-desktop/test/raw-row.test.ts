import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_RECIPE, NOTHING_REPORTED, panelModel, RAW_WORDS, recipeFromModel, type RawSettings } from "../src/shared/raw.ts";
import { profileList, WB_CHOICES } from "../src/renderer/raw-row.ts";

const neutral = { id: "neutral", name: "Neutral" };
const soft = { id: "soft", name: "Soft" };
const settings = (profile: string, over: Partial<RawSettings> = {}): RawSettings => ({ ...NOTHING_REPORTED, recipe: { ...DEFAULT_RECIPE, profile },
  recipeKey: null, camera: { make: "", model: "" }, profiles: [neutral], state: "ready", message: null, ...over });
const listOf = (all: RawSettings) => profileList(all, panelModel(all));

test("the list of the Colour group, in the order of the panel", () => {
  assert.deepEqual(WB_CHOICES.map((one) => one.label), ["As shot", "Auto", "Daylight", "Cloudy", "Shade", "Tungsten", "Fluorescent", "Flash", "Custom"]);
  assert.deepEqual(WB_CHOICES.map((one) => one.value), ["asShot", "auto", "daylight", "cloudy", "shade", "tungsten", "fluorescent", "flash", "custom"]);
});

test("the Profile list: Neutral first and always there, with its note when it is the only one", () => {
  assert.deepEqual(listOf(settings("neutral")), { options: [neutral], note: RAW_WORDS.noProfile });
  assert.deepEqual(listOf(settings("neutral", { profiles: [] })), { options: [neutral], note: RAW_WORDS.noProfile });
  assert.deepEqual(listOf(settings("soft", { profiles: [soft, neutral] })), { options: [neutral, soft], note: null });
  assert.deepEqual(listOf(settings("studio-x")), { options: [neutral, { id: "studio-x", name: "studio-x" }], note: null }); // the engine has not answered yet
});

test("a profile this camera does not have stays the chosen entry, and choosing Neutral is a change", () => {
  const missing = settings("soft", { profiles: [neutral, soft], profileFallback: true });
  assert.deepEqual(listOf(missing), { options: [neutral, { id: "soft", name: "soft (not available)" }], note: RAW_WORDS.profileMissing });
  assert.deepEqual(recipeFromModel(panelModel(missing), { profile: "neutral" }), DEFAULT_RECIPE);
  assert.equal(recipeFromModel(panelModel(missing), { light: { contrast: 5 } })?.profile, "soft");
});
