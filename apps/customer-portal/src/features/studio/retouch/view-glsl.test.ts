import assert from "node:assert/strict";
import { test } from "node:test";
import type { RetouchBundle, RetouchLayer } from "./bundle.ts";
import { pixelBox, type EyeEntry } from "./eyes.ts";
import type { RetouchToolDef } from "./tools/types.ts";
import { EYE_SLOTS, VIEW_FRAGMENT_SHADER, viewEyes } from "./view-glsl.ts";

test("the view shader declares its inputs", () => {
  for (const name of ["t_composite", "t_before", "t_eyesBase", "t_eyesTerm", "u_canvas", "u_pane", "u_photo", "u_atlas", "u_view",
    "u_compare", "u_original", "u_eyeCount", "u_strength", "u_eyeBox[4]", "u_eyeAtlas[4]"]) assert.ok(VIEW_FRAGMENT_SHADER.includes(name), name);
  assert.equal(EYE_SLOTS, 4);
});

test("inside a box the eye is eyesBase plus strength times the term, mixed in over a 16 px feather", () => {
  for (const line of [
    "vec2 a = (u_eyeAtlas[i].xy + (q - b.xy) * (u_eyeAtlas[i].zw / (b.zw - b.xy))) / u_atlas;",
    "vec3 e = clamp(texture(t_eyesBase, a).rgb + s * texture(t_eyesTerm, a).rgb, 0.0, 1.0);",
    "float w = clamp(min(min(q.x - b.x, b.z - q.x), min(q.y - b.y, b.w - q.y)) / 16.0, 0.0, 1.0);",
    "c = mix(c, e, w);", "float s = before ? 0.0 : u_strength;",
  ]) assert.ok(VIEW_FRAGMENT_SHADER.includes(line), line);
});

function filled(width: number, height: number, channels = 3): RetouchLayer {
  return { width, height, channels, data: new Float32Array(width * height * channels) };
}

const eyeTool = { code: "EYE_VESSELS", eyes: { term: "eyesEyeVessels", slider: "strength" } } as RetouchToolDef;

const eye: EyeEntry = { face: 0, side: 0, box: [0.25, 0.5, 0.1, 0.2], atlas: [0, 0, 60, 80], gate: 1, openness: 0.3,
  irisCentre: [0.3, 0.6], irisRadius: 0.02, ring: [] };

function eyeBundle(change: Partial<RetouchBundle> = {}): RetouchBundle {
  return {
    operation: "EYE_VESSELS",
    width: 300,
    height: 200,
    analysisVersion: 1,
    sliders: { strength: 100 },
    layers: new Map([["eyesBase", filled(60, 80)], ["eyesEyeVessels", filled(60, 80)]]),
    eyes: [eye],
    photo: { width: 600, height: 400 },
    ...change,
  };
}

test("viewEyes is null when the tool or the bundle has no eyes", () => {
  assert.equal(viewEyes(eyeBundle(), { code: "SKIN" } as RetouchToolDef), null);
  assert.equal(viewEyes(eyeBundle({ eyes: undefined }), eyeTool), null);
  assert.equal(viewEyes(eyeBundle({ eyes: [] }), eyeTool), null);
});

test("viewEyes throws on a missing, non-RGB or mismatched layer", () => {
  assert.throws(() => viewEyes(eyeBundle({ layers: new Map([["eyesEyeVessels", filled(60, 80)]]) }), eyeTool), /"eyesBase"/);
  assert.throws(() => viewEyes(eyeBundle({ layers: new Map([["eyesBase", filled(60, 80)]]) }), eyeTool), /"eyesEyeVessels"/);
  assert.throws(
    () => viewEyes(eyeBundle({ layers: new Map([["eyesBase", filled(60, 80)], ["eyesEyeVessels", filled(60, 80, 1)]]) }), eyeTool),
    /"eyesEyeVessels" has 1 channel/,
  );
  assert.throws(
    () => viewEyes(eyeBundle({ layers: new Map([["eyesBase", filled(60, 80)], ["eyesEyeVessels", filled(60, 40)]]) }), eyeTool),
    /differ in size/,
  );
});

test("viewEyes throws on an empty crop, a crop outside the atlas, or more than EYE_SLOTS entries", () => {
  assert.throws(() => viewEyes(eyeBundle({ eyes: [{ ...eye, atlas: [0, 0, 0, 80] }] }), eyeTool), /entry 0 .*empty/);
  assert.throws(() => viewEyes(eyeBundle({ eyes: [{ ...eye, atlas: [10, 0, 60, 80] }] }), eyeTool), /entry 0 .*outside/);
  assert.throws(() => viewEyes(eyeBundle({ eyes: Array.from({ length: EYE_SLOTS + 1 }, () => eye) }), eyeTool), /5 eye entries/);
});

test("viewEyes boxes the eyes on the photo size, else on the bundle's size", () => {
  const withPhoto = viewEyes(eyeBundle(), eyeTool);
  assert.deepEqual(withPhoto?.list.map(({ box }) => box), [pixelBox(eye.box, { width: 600, height: 400 })]);
  const withoutPhoto = viewEyes(eyeBundle({ photo: undefined }), eyeTool);
  assert.deepEqual(withoutPhoto?.list.map(({ box, atlas }) => ({ box, atlas })),
    [{ box: pixelBox(eye.box, { width: 300, height: 200 }), atlas: [0, 0, 60, 80] }]);
  assert.deepEqual(withoutPhoto && { term: withoutPhoto.term, slider: withoutPhoto.slider, atlas: withoutPhoto.atlas },
    { term: "eyesEyeVessels", slider: "strength", atlas: { width: 60, height: 80 } });
});

test("outside the photo the view writes transparent, as the CPU path's clear does", () => {
  for (const line of [
    "if (q.x < 0.0 || q.y < 0.0 || q.x >= u_photo.x || q.y >= u_photo.y) { fragColor = vec4(0.0); return; }",
  ]) assert.ok(VIEW_FRAGMENT_SHADER.includes(line), line);
});
