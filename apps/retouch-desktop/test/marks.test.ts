import assert from "node:assert/strict";
import { test } from "node:test";
import { addCircle, markRadius, markRange, removeNearest, scaleSize, spotRadius, spotRange, toFraction } from "../src/renderer/marks.ts";
import { FABRIC_MARKS, HAND_SPOTS, type Circle } from "../src/shared/retouch.ts";

test("toFraction gives exactly 0 and 1 at the corners and clamps past the edges", () => {
  assert.deepEqual(toFraction(0, 0, 101, 51), [0, 0]);
  assert.deepEqual(toFraction(100, 50, 101, 51), [1, 1]);
  assert.deepEqual(toFraction(50, 25, 101, 51), [0.5, 0.5]);
  assert.deepEqual(toFraction(-3, 400, 101, 51), [0, 1]);
  assert.deepEqual(toFraction(250, -1, 101, 51), [1, 0]);
});

test("toFraction survives a one-pixel photo and non-finite input", () => {
  assert.deepEqual(toFraction(0, 0, 1, 1), [0, 0]);
  assert.deepEqual(toFraction(Number.NaN, 5, 11, 11), [0, 0.5]);
});

test("addCircle adds a copy and returns null at the limit", () => {
  const list: Circle[] = [[0.1, 0.1, 0.01]];
  const next = addCircle(list, [0.2, 0.2, 0.01], 5);
  assert.deepEqual(next, [[0.1, 0.1, 0.01], [0.2, 0.2, 0.01]]);
  assert.equal(list.length, 1);
  const full = Array.from({ length: HAND_SPOTS }, (): Circle => [0.5, 0.5, 0.01]);
  assert.equal(addCircle(full, [0.1, 0.1, 0.01], HAND_SPOTS), null);
  const marks = Array.from({ length: FABRIC_MARKS }, (): Circle => [0.5, 0.5, 0.01]);
  assert.equal(addCircle(marks, [0.1, 0.1, 0.01], FABRIC_MARKS), null);
  assert.equal(addCircle(marks.slice(1), [0.1, 0.1, 0.01], FABRIC_MARKS)?.length, FABRIC_MARKS);
});

test("removeNearest removes the nearer of two overlapping circles and returns null for an empty spot", () => {
  // A 1001 × 1001 screen copy: the shorter side is 1001, radius 0.05 is about 50 px.
  const list: Circle[] = [[0.5, 0.5, 0.05], [0.53, 0.5, 0.05], [0.9, 0.9, 0.01]];
  const after = removeNearest(list, 0.52, 0.5, 1001, 1001);
  assert.deepEqual(after, [[0.5, 0.5, 0.05], [0.9, 0.9, 0.01]]);
  assert.equal(list.length, 3);
  assert.equal(removeNearest(list, 0.2, 0.2, 1001, 1001), null);
  assert.equal(removeNearest([], 0.5, 0.5, 1001, 1001), null);
});

test("removeNearest measures in pixels, so the shorter side sets the radius", () => {
  // 2000 × 100: radius 0.05 is 5 px. 0.01 of the width is 20 px away, so it is outside.
  const list: Circle[] = [[0.5, 0.5, 0.05]];
  assert.equal(removeNearest(list, 0.51, 0.5, 2000, 100), null);
  assert.deepEqual(removeNearest(list, 0.5005, 0.5, 2000, 100), []);
});

test("spotRadius and markRadius stay within the limits and turn pixels into a fraction", () => {
  // 1000 × 2000: shorter side 1000.
  assert.equal(spotRadius(6, 1000, 2000), 0.006);
  assert.equal(spotRadius(0.1, 1000, 2000), 0.002);
  assert.equal(spotRadius(5000, 1000, 2000), 0.04);
  assert.equal(markRadius(10, 1000, 2000), 0.01);
  assert.equal(markRadius(0.1, 1000, 2000), 0.002);
  assert.equal(markRadius(9999, 1000, 2000), 0.05);
  // A tiny photo: 2 photo pixels is more than 4%, yet the radius never passes 0.05.
  assert.ok(spotRadius(2, 20, 20) <= 0.05);
  assert.ok(markRadius(1, 100, 100) >= 0.002);
});

test("scaleSize changes the size by 15%, by at least one, within its range", () => {
  assert.equal(scaleSize(60, "larger", 2, 400), 69);
  assert.equal(scaleSize(60, "smaller", 2, 400), 52);
  assert.equal(scaleSize(3, "larger", 2, 400), 4);
  assert.equal(scaleSize(3, "smaller", 2, 400), 2);
  assert.equal(scaleSize(2, "smaller", 2, 400), 2);
  assert.equal(scaleSize(400, "larger", 2, 400), 400);
});

test("the size ranges start at 0.6% and 1% of the shorter side", () => {
  assert.deepEqual(spotRange(4000, 3000), { min: 2, max: 120, start: 18 });
  assert.deepEqual(markRange(4000, 3000), { min: 6, max: 150, start: 30 });
  assert.ok(spotRange(10, 10).start >= 2);
});
