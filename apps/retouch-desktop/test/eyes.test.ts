import assert from "node:assert/strict";
import { test } from "node:test";
import { boxPixels, EYE_WORDS, eyeFacts, EYES_MOST, eyesOfFace, FEATHER_PX, firstFace, type EyeFact } from "../src/shared/eyes.ts";

const ring = (cx: number, cy: number): [number, number][] =>
  Array.from({ length: 16 }, (_, i) => [cx + 0.01 * Math.cos(i / 8 * Math.PI), cy + 0.01 * Math.sin(i / 8 * Math.PI)]);
const eye = (face: number, side: 0 | 1, more: Partial<EyeFact> = {}): EyeFact => ({
  face, side, box: [side === 0 ? 0.3 : 0.55, 0.4, 0.1, 0.06], ring: ring(side === 0 ? 0.35 : 0.6, 0.43),
  openness: 0.8, irisCentre: [side === 0 ? 0.35 : 0.6, 0.43], irisRadius: 0.012, gate: 1,
  atlas: [side === 0 ? 0 : 20, 0, 20, 24], scale: 1, ...more,
});
const TWO = [eye(0, 0), eye(0, 1)];

test("the eye words and numbers are fixed", () => {
  assert.deepEqual(EYE_WORDS, {
    noEyes: "No open eye found in this photo.",
    notPrepared: "Switch Eye Vessels or Eye Brilliance on first.",
    preparing: "Finding the eyes…",
    unreadable: "The eyes could not be read for this photo.",
  });
  assert.deepEqual([EYES_MOST, FEATHER_PX], [4, 16]);
});

test("a well-formed eye list round-trips as a copy", () => {
  const value = structuredClone(TWO);
  const result = eyeFacts(value);
  assert.deepEqual(result, TWO);
  assert.notEqual(result![0], value[0]);
  assert.notEqual(result![0]!.box, value[0]!.box);
  assert.notEqual(result![0]!.ring[0], value[0]!.ring[0]);
  assert.deepEqual(eyeFacts([]), []);
});

test("a reduced eye keeps its scale in the copy", () => {
  const value = [eye(0, 0, { scale: 0.5 }), eye(0, 1)];
  const result = eyeFacts(structuredClone(value));
  assert.deepEqual(result!.map((e) => e.scale), [0.5, 1]);
  assert.deepEqual(result, value);
});

test("a missing, too long or malformed eye list is null", () => {
  const bad: unknown[] = [
    undefined, null, {}, "eyes", [eye(0, 0), eye(0, 1), eye(1, 0), eye(1, 1), eye(2, 0)],
    [eye(0, 0, { box: [0.9, 0.9, 0.2, 0.2] })],
    [{ ...eye(0, 0), side: 2 }],
    [eye(0, 0, { atlas: [0, 0, 0, 4] })],
    [{ face: 0 }], [null], [{ ...eye(0, 0), face: -1 }], [{ ...eye(0, 0), face: 0.5 }],
    [eye(0, 0, { box: [0.1, 0.1, 0, 0.1] })], [eye(0, 0, { box: [-0.1, 0.1, 0.1, 0.1] })],
    [eye(0, 0, { atlas: [0.5, 0, 4, 4] })], [eye(0, 0, { atlas: [-1, 0, 4, 4] })],
    [eye(0, 0, { ring: [[0, Number.NaN]] })], [eye(0, 0, { openness: Number.POSITIVE_INFINITY })],
    [{ ...eye(0, 0), irisCentre: [0.5] }], [{ ...eye(0, 0), gate: "1" }],
  ];
  for (const value of bad) assert.equal(eyeFacts(value), null, JSON.stringify(value));
});

test("an eye without a valid scale makes the whole list null", () => {
  const { scale: _, ...noScale } = eye(0, 0);
  const bad: unknown[] = [
    [noScale], [eye(0, 1), noScale], [eye(0, 0, { scale: 0 })], [eye(0, 0, { scale: -0.5 })],
    [eye(0, 0, { scale: Number.NaN })], [eye(0, 0, { scale: 1.5 })], [eye(0, 0, { scale: Number.POSITIVE_INFINITY })],
    [{ ...eye(0, 0), scale: "0.5" }], [{ ...eye(0, 0), scale: null }],
  ];
  for (const value of bad) assert.equal(eyeFacts(value), null, JSON.stringify(value));
});

test("eyesOfFace picks one face's eyes in side order", () => {
  const eyes = [eye(1, 1), eye(0, 1), eye(1, 0), eye(0, 0)];
  assert.deepEqual(eyesOfFace(eyes, 0), [eye(0, 0), eye(0, 1)]);
  assert.deepEqual(eyesOfFace(eyes, 1).map((e) => e.side), [0, 1]);
  assert.deepEqual(eyesOfFace(eyes, 2), []);
});

test("boxPixels rounds each fraction and keeps the box inside the photo", () => {
  assert.deepEqual(boxPixels(eye(0, 0, { box: [0.25, 0.25, 0.5, 0.5] }), { width: 8, height: 8 }), [2, 2, 4, 4]);
  assert.deepEqual(boxPixels(eye(0, 0, { box: [0.3, 0.3, 0.33, 0.33] }), { width: 10, height: 10 }), [3, 3, 3, 3]);
  assert.deepEqual(boxPixels(eye(0, 0, { box: [0.9, 0.05, 0.15, 0.1] }), { width: 100, height: 100 }), [90, 5, 10, 10]);
});

test("firstFace is the lowest face present, null for none", () => {
  assert.equal(firstFace([eye(2, 0), eye(1, 0), eye(1, 1)]), 1);
  assert.equal(firstFace([]), null);
});
