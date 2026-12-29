import assert from "node:assert/strict";
import { test } from "node:test";
import type { RetouchBundle, RetouchLayer } from "./bundle.ts";
import { eyePatch, eyesOf, featherWeight, photoSizeOf, pixelBox, type EyeEntry } from "./eyes.ts";

function filled(width: number, height: number, rgb: [number, number, number]): RetouchLayer {
  const data = new Float32Array(width * height * 3);
  for (let p = 0; p < width * height; p += 1) data.set(rgb, p * 3);
  return { width, height, channels: 3, data };
}

const bundle: RetouchBundle = {
  operation: "EYE_VESSELS",
  width: 2,
  height: 1,
  analysisVersion: 1,
  sliders: { strength: 100 },
  layers: new Map([
    ["eyesBase", filled(60, 80, [0.5, 0.5, 0.5])],
    ["eyesEyeVessels", filled(60, 80, [0.1, -0.05, 0])],
  ]),
  eyes: [],
  photo: { width: 600, height: 400 },
};

const eye: EyeEntry = { face: 0, side: 0, box: [0.25, 0.5, 0.1, 0.2], atlas: [0, 0, 60, 80], gate: 1, openness: 0.3,
  irisCentre: [0.3, 0.6], irisRadius: 0.02, ring: [] };
test("eyesOf keeps well-formed entries and drops the rest", () => {
  assert.deepEqual(eyesOf([eye]), [eye]);
  assert.deepEqual([eyesOf(undefined), eyesOf("eyes"), eyesOf([{ face: 0 }])], [[], [], []]);
  assert.deepEqual(photoSizeOf({ width: 600, height: 400 }), { width: 600, height: 400 });
  assert.equal(photoSizeOf({ width: 0 }), null);
});
test("pixelBox rounds the fractions to the picture", () => {
  assert.deepEqual(pixelBox(eye.box, { width: 600, height: 400 }), { x0: 150, y0: 200, x1: 210, y1: 280 });
});
test("pixelBox rounds a half to the even pixel, as the server's round() does", () => {
  assert.equal(pixelBox([0.25, 0.5, 0.1, 0.2], { width: 602, height: 400 }).x0, 150); // 150.5 goes to 150
  assert.equal(pixelBox([0.25, 0.5, 0.1, 0.2], { width: 606, height: 400 }).x0, 152); // 151.5 goes to 152
  assert.equal(pixelBox([0.5, 0.5, 0.1, 0.2], { width: 5, height: 400 }).x0, 2); // 2.5 goes to 2 (Math.round gives 3)
});
test("eyePatch maps a reduced crop into its box: the colour is the crop's own, the feather runs over the box", () => {
  const data = new Float32Array(60 * 80 * 3);
  for (let y = 0; y < 80; y += 1) {
    for (let x = 0; x < 60; x += 1) data.set([x / 60, y / 100, 0.5], (y * 60 + x) * 3);
  }
  const gradient: RetouchBundle = { ...bundle, layers: new Map([["eyesBase", { width: 60, height: 80, channels: 3, data }]]) };
  const reduced: EyeEntry = { ...eye, atlas: [0, 0, 30, 40] }; // the eye box stays 60 by 80 px, at (150, 200)
  const patch = eyePatch(gradient, reduced, null, 1);
  assert.deepEqual([patch.width, patch.height, patch.data.length], [30, 40, 30 * 40 * 4]);
  const centre = (20 * 30 + 15) * 4; // the crop's middle pixel, which sits at the middle of the box
  assert.deepEqual([...patch.data.slice(centre, centre + 4)], [64, 51, 128, 255]); // base (15, 20): 0.25, 0.2, 0.5
  assert.equal(patch.data[3], 16); // corner: 1 px in, at 2 px per crop pixel, so 1 / 16 of 255
});
test("the feather rises from 0 at the edge to 1 at 16 px", () => {
  const box = { x0: 100, y0: 100, x1: 300, y1: 200 };
  assert.deepEqual([0, 8, 16, 50].map((d) => featherWeight(100 + d, 150, box)), [0, 0.5, 1, 1]);
  assert.equal(featherWeight(200, 195, box), 5 / 16);
});
test("eyePatch is the crop's colour with the feather as alpha", () => {
  const patch = eyePatch(bundle, eye, "eyesEyeVessels", 1);
  assert.deepEqual([patch.width, patch.height, patch.data.length], [60, 80, 60 * 80 * 4]);
  const centre = (40 * 60 + 30) * 4;
  assert.deepEqual([...patch.data.slice(centre, centre + 4)], [153, 115, 128, 255]);  // 0.6, 0.45, 0.5
  assert.equal(patch.data[3], 8);                                                       // corner: 0.5 px in → 0.5 / 16 × 255
  assert.deepEqual([...eyePatch(bundle, eye, null, 1).data.slice(centre, centre + 3)], [128, 128, 128]);
});
