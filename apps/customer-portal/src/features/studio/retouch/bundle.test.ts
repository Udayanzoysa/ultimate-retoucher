import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBundle, halfToFloat } from "./bundle.ts";
import type { EyeEntry } from "./eyes.ts";

test("halfToFloat decodes known values", () => {
  assert.equal(halfToFloat(0x3c00), 1);
  assert.equal(halfToFloat(0x0000), 0);
  assert.equal(halfToFloat(0x3800), 0.5);
  assert.equal(halfToFloat(0x0001), 5.960464477539063e-8);
  assert.equal(halfToFloat(0xc000), -2);
  assert.equal(halfToFloat(0x7c00), Infinity);
});

test("decodeBundle reads header and float16 layers", () => {
  const header = {
    operation: "SKIN_RETOUCHING",
    width: 2,
    height: 1,
    analysisVersion: 3,
    sliders: { smoothing: 50 },
    layers: [
      { name: "base", width: 2, height: 1, channels: 3, offset: 0 },
      { name: "skinMask", width: 2, height: 1, channels: 1, offset: 12 },
    ],
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const dataStart = 4 + json.length + ((8 - ((4 + json.length) % 8)) % 8);
  const buffer = new ArrayBuffer(dataStart + 12 + 4);
  const view = new DataView(buffer);
  view.setUint32(0, json.length, true);
  new Uint8Array(buffer).set(json, 4);
  const halves = [0x3c00, 0x3800, 0x0000, 0xc000, 0x3c00, 0x3800, 0x3800, 0x3c00];
  halves.forEach((h, i) => view.setUint16(dataStart + i * 2, h, true));

  const bundle = decodeBundle(buffer);
  assert.equal(bundle.operation, "SKIN_RETOUCHING");
  assert.equal(bundle.width, 2);
  assert.equal(bundle.height, 1);
  assert.equal(bundle.analysisVersion, 3);
  assert.deepEqual(bundle.sliders, { smoothing: 50 });
  const base = bundle.layers.get("base")!;
  assert.equal(base.channels, 3);
  assert.deepEqual(Array.from(base.data), [1, 0.5, 0, -2, 1, 0.5]);
  const mask = bundle.layers.get("skinMask")!;
  assert.equal(mask.channels, 1);
  assert.deepEqual(Array.from(mask.data), [0.5, 1]);
});

function headerOnly(header: object): ArrayBuffer {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const buffer = new ArrayBuffer(4 + json.length);
  new DataView(buffer).setUint32(0, json.length, true);
  new Uint8Array(buffer).set(json, 4);
  return buffer;
}

const plainHeader = { operation: "SKIN_RETOUCHING", width: 2, height: 1, analysisVersion: 3, sliders: {}, layers: [] };
const eye: EyeEntry = { face: 0, side: 0, box: [0.25, 0.5, 0.1, 0.2], atlas: [0, 0, 60, 80], gate: 1, openness: 0.3,
  irisCentre: [0.3, 0.6], irisRadius: 0.02, ring: [] };

test("decodeBundle reads the eye entries and the photo size from the header", () => {
  const bundle = decodeBundle(
    headerOnly({ ...plainHeader, operation: "EYE_VESSELS", eyes: [{ ...eye, scale: 2 }], photo: { width: 600, height: 400 } }),
  );
  assert.deepEqual(bundle.eyes, [eye]);
  assert.deepEqual(bundle.photo, { width: 600, height: 400 });
});

test("decodeBundle leaves eyes empty and photo undefined when the header has none", () => {
  const bundle = decodeBundle(headerOnly(plainHeader));
  assert.deepEqual(bundle.eyes, []);
  assert.equal(bundle.photo, undefined);
});
