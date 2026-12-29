import assert from "node:assert/strict";
import test from "node:test";
import type { RetouchBundle } from "../bundle.ts";
import { buildFragmentShader } from "../glsl.ts";
import { toUnitSliders } from "../image-data.ts";
import { eyeBrillianceTool } from "./eye-brilliance.ts";
import { eyeVesselsTool } from "./eye-vessels.ts";
import { retouchTools, savesMask } from "./index.ts";

function close(actual: number, expected: number, message?: string) {
  assert.ok(Math.abs(actual - expected) <= 1e-6, `${message ?? "value"}: ${actual} != ${expected}`);
}

/** A bundle of width x height pixels, row by row, with the base and the 3-channel change of Eye Vessels. */
function bundle(width: number, height: number, base: number[], change: number[]): RetouchBundle {
  return {
    operation: "EYE_VESSELS", width, height, analysisVersion: 1, sliders: {},
    layers: new Map([
      ["base", { width, height, channels: 3, data: Float32Array.from(base) }],
      ["eyeVessels", { width, height, channels: 3, data: Float32Array.from(change) }],
    ]),
  };
}

function composite(pixels: RetouchBundle, sliders: Record<string, number>): Float32Array {
  const out = new Float32Array(pixels.width * pixels.height * 3);
  eyeVesselsTool.compositeCpu(pixels, toUnitSliders(sliders, eyeVesselsTool.sliderKeys), out);
  return out;
}

test("both eye tools show one Strength slider and name their atlas term", () => {
  assert.equal(retouchTools.EYE_VESSELS, eyeVesselsTool);
  assert.equal(retouchTools.EYE_BRILLIANCE, eyeBrillianceTool);
  assert.deepEqual([eyeVesselsTool.sliderKeys, eyeVesselsTool.labels, eyeVesselsTool.eyes],
    [["strength"], { strength: "Strength" }, { term: "eyesEyeVessels", slider: "strength" }]);
  assert.deepEqual(eyeBrillianceTool.eyes, { term: "eyesEyeBrilliance", slider: "strength" });
  assert.equal(savesMask("EYE_VESSELS"), false);
});
test("compositeCpu is base plus strength times the change, clamped", () => {
  const pixels = bundle(2, 1, [0.5, 0.5, 0.5, 0.9, 0.2, 0.1], [0.1, -0.05, 0, 0.2, 0, 0]);
  [0.6, 0.45, 0.5, 1, 0.2, 0.1].forEach((v, i) => close(composite(pixels, { strength: 100 })[i], v));
  [0.55, 0.475, 0.5, 1, 0.2, 0.1].forEach((v, i) => close(composite(pixels, { strength: 50 })[i], v));
  [0.5, 0.5, 0.5, 0.9, 0.2, 0.1].forEach((v, i) => close(composite(pixels, { strength: 0 })[i], v));
});
test("the shader reads the change layer and the slider, and its maths line is pinned", () => {
  const shader = buildFragmentShader(eyeVesselsTool, ["base", "eyeVessels", "eyesBase", "eyesEyeVessels", "eyesEyeBrilliance"]);
  for (const name of ["t_base", "t_eyeVessels", "u_strength"]) assert.match(shader, new RegExp(`uniform [a-zA-Z0-9 ]*${name};`));
  assert.ok(eyeVesselsTool.fragment.includes("  return fetch3(t_base, p) + u_strength * fetch3(t_eyeVessels, p);"));
  assert.ok(eyeBrillianceTool.fragment.includes("fetch3(t_eyeBrilliance, p)"));
});
