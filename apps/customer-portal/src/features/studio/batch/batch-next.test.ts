import assert from "node:assert/strict";
import { test } from "node:test";
import { nextStep } from "./batch-next.ts";
import { summary } from "./fixtures/summary.ts";

const idle = { running: false, chosen: 0, left: 0, toAdd: 0, refused: [], closed: false };
const refused = (count: number) => Array.from({ length: count }, (_, index) => ({ name: `${index}.jpg`, message: "No." }));

test("photos still in this tab are offered to go on, the uploaded ones that wait to be added included", () => {
  const batch = summary({ completed: 3 });
  assert.equal(nextStep(batch, { ...idle, chosen: 5, left: 2 }), "continue");
  assert.equal(nextStep(batch, { ...idle, chosen: 5, toAdd: 2 }), "continue", "as after a cancel that failed");
  assert.equal(nextStep(batch, { ...idle, chosen: 5, toAdd: 2, refused: refused(2) }), "continue", "as after too few credits");
  assert.equal(nextStep(batch, { ...idle, chosen: 5, left: 2, running: true }), "none");
});

test("photos that are not in this tab are asked for", () => {
  assert.equal(nextStep(summary({ completed: 3 }), { ...idle, chosen: 5 }), "missing");
  assert.equal(nextStep(summary({ completed: 3 }), { ...idle, chosen: 5, refused: refused(1) }), "missing");
  assert.equal(nextStep(summary({ completed: 3 }), { ...idle, chosen: 5, refused: refused(2) }), "none", "refused photos are listed, not missing");
  assert.equal(nextStep(summary({ completed: 5 }), { ...idle, chosen: 5 }), "none");
});

test("a batch with no photos always offers the picker", () => {
  assert.equal(nextStep(summary({}), idle), "empty");
  assert.equal(nextStep(summary({}), { ...idle, chosen: 2, refused: refused(2) }), "empty");
  assert.equal(nextStep(summary({}), { ...idle, chosen: 2 }), "missing");
  assert.equal(nextStep({ ...summary({}), cancelled: true }, idle), "none");
});

test("nothing is offered when the price is no longer held, or for a cancelled batch", () => {
  assert.equal(nextStep(summary({}), { ...idle, chosen: 5, left: 4, toAdd: 1, closed: true }), "none");
  assert.equal(nextStep({ ...summary({ cancelled: 1 }), cancelled: true }, { ...idle, chosen: 5, left: 4 }), "none");
});
