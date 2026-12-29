import assert from "node:assert/strict";
import test from "node:test";
import type { EditingJob, StudioImage } from "../api.ts";
import {
  cameraName, DEFAULT_RECIPE, developFingerprint, developParams, exposureLabel, OUTPUT_OPTIONS, profileName, recipeOf, SECTION_WORDS,
} from "./recipe.ts";

const photo: StudioImage = {
  id: "p1", kind: "original", displayName: "a.dng", width: 188, height: 248, previewUrl: "", downloadUrl: null,
  format: "DNG", raw: { camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [{ id: "neutral", name: "Neutral" }], provisional: false },
};

function job(over: Partial<EditingJob>): EditingJob {
  return {
    id: "j1", operationId: "o1", operationCode: "DEVELOP_RAW", operationName: "Develop", creditCost: 0, isSimulated: false,
    status: "completed", original: photo, reference: null, output: null, createdAt: "2026-12-22T10:00:00Z", resultDetails: {},
    ...over,
  };
}

test("exposureLabel", () => {
  assert.equal(exposureLabel(0), "0.0 EV");
  assert.equal(exposureLabel(0.3), "+0.3 EV");
  assert.equal(exposureLabel(-1), "\u22121.0 EV");
  assert.equal(exposureLabel(2), "+2.0 EV");
});

test("cameraName", () => {
  assert.equal(cameraName({ make: "Canon", model: "Canon EOS R6" }), "Canon EOS R6");
  assert.equal(cameraName({ make: "Ultimate Retoucher", model: "Sample DNG" }), "Ultimate Retoucher Sample DNG");
  assert.equal(cameraName({ make: "Sony", model: "" }), "Sony");
  assert.equal(cameraName({ make: "", model: "" }), "Unknown camera");
});

test("profileName falls back to the id", () => {
  const profiles = [{ id: "neutral", name: "Neutral" }];
  assert.equal(profileName(profiles, "neutral"), "Neutral");
  assert.equal(profileName(profiles, "canon-r6-portrait"), "canon-r6-portrait");
});

test("recipeOf reads a develop job's params only", () => {
  assert.equal(recipeOf(undefined), null);
  assert.equal(recipeOf(job({ operationCode: "MANUAL_ADJUSTMENTS", params: { exposure: 10 } })), null);
  const params = developParams({ ...DEFAULT_RECIPE, exposure: 0.3 }, "adobe-rgb");
  assert.deepEqual(recipeOf(job({ params })), params);
  assert.equal(recipeOf(job({ params: { recipe: { v: 2 }, output: { colourSpace: "srgb" } } as never })), null);
  assert.equal(recipeOf(job({ params: { recipe: DEFAULT_RECIPE, output: { colourSpace: "cmyk" } } as never })), null);
  assert.equal(recipeOf(job({})), null);
});

test("developFingerprint differs on recipe, output and image", () => {
  const a = developParams(DEFAULT_RECIPE, "srgb");
  const base = developFingerprint(a, "p1");
  assert.equal(developFingerprint(developParams({ ...DEFAULT_RECIPE }, "srgb"), "p1"), base);
  assert.notEqual(developFingerprint(developParams({ ...DEFAULT_RECIPE, exposure: 0.1 }, "srgb"), "p1"), base);
  assert.notEqual(developFingerprint(developParams(DEFAULT_RECIPE, "prophoto"), "p1"), base);
  assert.notEqual(developFingerprint(a, "p2"), base);
});

test("the words and output options are the plan's", () => {
  assert.deepEqual(OUTPUT_OPTIONS.map((o) => o.value), ["srgb", "adobe-rgb", "prophoto"]);
  assert.equal(SECTION_WORDS.developing, "Developing…");
  assert.equal(SECTION_WORDS.output, "Output profile");
  assert.ok(!("cloudNote" in SECTION_WORDS), "a Camera RAW photo does not go to the cloud, so no sentence says how it would");
});
