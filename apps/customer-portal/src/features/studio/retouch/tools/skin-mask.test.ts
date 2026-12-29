import assert from "node:assert/strict";
import test from "node:test";
import type { RetouchBundle } from "../bundle.ts";
import { buildFragmentShader } from "../glsl.ts";
import { toUnitSliders } from "../image-data.ts";
import { retouchTools, savesMask } from "./index.ts";
import { skinMaskTool, skinMaskValue } from "./skin-mask.ts";

function close(actual: number, expected: number, message?: string) {
  assert.ok(Math.abs(actual - expected) <= 1e-6, `${message ?? "value"}: ${actual} != ${expected}`);
}

/** A bundle of width x height pixels, row by row. `scores` holds the four score channels of each pixel. */
function bundle(width: number, height: number, base: number[], scores: number[], cut: number[]): RetouchBundle {
  return {
    operation: "SKIN_MASK", width, height, analysisVersion: 1, sliders: {},
    layers: new Map([
      ["base", { width, height, channels: 3, data: Float32Array.from(base) }],
      ["score", { width, height, channels: 4, data: Float32Array.from(scores) }],
      ["cut", { width, height, channels: 1, data: Float32Array.from(cut) }],
    ]),
  };
}

function composite(pixels: RetouchBundle, sliders: Record<string, number>): Float32Array {
  const out = new Float32Array(pixels.width * pixels.height * 3);
  skinMaskTool.compositeCpu(pixels, toUnitSliders(sliders, skinMaskTool.sliderKeys), out);
  return out;
}

const every = (score: number) => [score, score, score, score];

test("shared table: score, cut and sensitivity give the mask every implementation gives", () => {
  const table: [score: number, cut: number, sensitivity: number, mask: number][] = [
    [0, 0, 100, 0], [1, 0, 0, 0], [0.5, 0, 75, 1], [0.33, 0, 75, 0.5],
    [0.33, 0.5, 75, 0.25], [0.29, 0, 75, 0.15625], [0.08, 0, 100, 0.5], [1, 1, 100, 0],
  ];
  for (const [score, cut, sensitivity, mask] of table) {
    close(skinMaskValue(score, cut, sensitivity), mask, `(${score}, ${cut}, ${sensitivity})`);
  }
});

test("view table: Overlay is red without skin and grey on skin, Mask is the mask", () => {
  // Scores 0, 0.5 and 0.33 give the masks 0, 1 and 0.5 at sensitivity 75.
  const pixels = bundle(3, 1, Array(9).fill(0.5), [...every(0), ...every(0.5), ...every(0.33)], [0, 0, 0]);
  const settings = { sensitivity: 75, coverage: 100, edgeRefine: 100 };
  const overlay = [0.825, 0.175, 0.175, 0.5, 0.5, 0.5, 0.6625, 0.3375, 0.3375];
  composite(pixels, { ...settings, look: 0 }).forEach((value, i) => close(value, overlay[i], `overlay ${i}`));
  const mask = [0, 0, 0, 1, 1, 1, 0.5, 0.5, 0.5];
  composite(pixels, { ...settings, look: 100 }).forEach((value, i) => close(value, mask[i], `mask ${i}`));
});

test("Overlay turns skin into the photo's own grey", () => {
  const [r, g, b] = [0.8, 0.4, 0.2];
  const out = composite(bundle(1, 1, [r, g, b], every(1), [0]), { sensitivity: 75, look: 0 });
  for (const value of out) close(value, 0.299 * r + 0.587 * g + 0.114 * b);
});

test("compositeCpu in the Mask look writes (m, m, m) on a 2 x 2 bundle", () => {
  const pixels = bundle(2, 2, [0.9, 0.1, 0.4, 0.2, 0.7, 0.3, 0, 1, 0.5, 0.6, 0.6, 0.1],
    [...every(0.33), ...every(0.29), ...every(0.33), ...every(0.9)], [0, 0, 0.5, 1]);
  const out = composite(pixels, { sensitivity: 75, coverage: 100, edgeRefine: 100, look: 100 });
  const masks = [0.5, 0.15625, 0.25, 0];
  assert.equal(out.length, 12);
  out.forEach((value, i) => close(value, masks[Math.floor(i / 3)], `value ${i}`));
});

test("Coverage and Edge refine pick the score channel, from the middle up", () => {
  // Face only, all skin, face only refined, all skin refined.
  const pixels = bundle(1, 1, [0.5, 0.5, 0.5], [0.33, 0.5, 0.29, 0], [0]);
  const mask = (coverage: number, edgeRefine: number) => composite(pixels, { sensitivity: 75, coverage, edgeRefine, look: 100 })[0];
  close(mask(0, 0), 0.5, "face only");
  close(mask(100, 0), 1, "all skin");
  close(mask(0, 100), 0.15625, "face only refined");
  close(mask(100, 100), 0, "all skin refined");
  close(mask(49, 49), 0.5, "49 is off");
  close(mask(50, 49), 1, "50 is on");
});

test("the tool shows a slider and three choices, and saves a mask", () => {
  assert.equal(retouchTools.SKIN_MASK, skinMaskTool);
  assert.deepEqual(skinMaskTool.sliderKeys, ["sensitivity", "coverage", "edgeRefine", "look"]);
  assert.deepEqual(skinMaskTool.choices, {
    coverage: { kind: "select", words: ["Face only", "All skin"] },
    edgeRefine: { kind: "switch", words: ["Off", "On"] },
    look: { kind: "view", words: ["Overlay", "Mask"] },
  });
  assert.equal(skinMaskTool.output, "mask");
  const { sensitivity, coverage, edgeRefine } = skinMaskTool.labels;
  assert.deepEqual([sensitivity, coverage, edgeRefine], ["Sensitivity", "Coverage", "Edge refine"]);
});

test("only the Skin Mask saves a mask", () => {
  assert.deepEqual(Object.keys(retouchTools).filter((code) => savesMask(code)), ["SKIN_MASK"]);
  for (const code of ["MANUAL_ADJUSTMENTS", "SPOT_HEALING", "", undefined]) assert.equal(savesMask(code), false, String(code));
});

test("the shader reads the bundle's layers and the tool's sliders", () => {
  const shader = buildFragmentShader(skinMaskTool, ["base", "score", "cut"]);
  for (const name of ["t_base", "t_score", "t_cut", "u_sensitivity", "u_coverage", "u_edgeRefine", "u_look"]) {
    assert.match(shader, new RegExp(`uniform [a-zA-Z0-9 ]*${name};`), `${name} is declared`);
    assert.ok(skinMaskTool.fragment.includes(name), `${name} is used`);
  }
});

test("the shader's maths lines are the shared ones", () => {
  // compositeCpu is checked against the server's fixture; the WebGL fragment is pinned line by line, as the PC app pins
  // its own shader, so a change to any of these must fail here and be made in every copy together.
  const source = skinMaskTool.fragment;
  const lines = [
    "int channel = (u_coverage >= 0.5 ? 1 : 0) + (u_edgeRefine >= 0.5 ? 2 : 0);",
    "float score = texelFetch(t_score, p, 0)[channel];",
    "float t = 1.0 + 0.08 - u_sensitivity;",
    "float mask = smoothstep(t - 0.08, t + 0.08, score) * (1.0 - fetch1(t_cut, p));",
    "if (u_look >= 0.5) return vec3(mask);",
    "vec3 base = fetch3(t_base, p);",
    "return mix(base * 0.35 + vec3(0.65, 0.0, 0.0), vec3(luma(base)), mask);",
  ];
  const body = source.split("\n").map((line) => line.trim()).filter((line) => line && line !== "}" && !line.startsWith("vec3 composite("));
  assert.deepEqual(body, lines);
  // The fragment's sensitivity is the slider as a fraction (0..1), the CPU's is 0..100: the same threshold.
  assert.ok(buildFragmentShader(skinMaskTool, ["base", "score", "cut"]).includes(lines[2]));
});
