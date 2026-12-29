import assert from "node:assert/strict";
import { test } from "node:test";
import { applyParams, retouchStep } from "./steps.ts";

const mark = { x: 5000, y: 5000, radius: 100 };

test("a marked tool shows the marking step before the live panel fetches layers", () => {
  // Opening Fabric opens both; the marking step wins, so the panel (which fetches layers) is not mounted.
  assert.equal(retouchStep({ needsMarks: true, marking: true, live: true, marks: [] }), "marking");
  assert.equal(retouchStep({ needsMarks: true, marking: true, live: true, marks: [mark] }), "marking");
  // With the marking step closed, the panel opens only once marks exist.
  assert.equal(retouchStep({ needsMarks: true, marking: false, live: true, marks: [] }), "closed");
  assert.equal(retouchStep({ needsMarks: true, marking: false, live: true, marks: [mark] }), "live");
  assert.equal(retouchStep({ needsMarks: true, marking: false, live: false, marks: [mark] }), "closed");
});

test("tools without marks open the live panel directly", () => {
  assert.equal(retouchStep({ needsMarks: false, marking: false, live: true, marks: [] }), "live");
  assert.equal(retouchStep({ needsMarks: false, marking: false, live: false, marks: [] }), "closed");
});

test("a reference tool opens the live panel only once a reference exists", () => {
  // Reference Colour Matching fetches its layers for the reference, so the panel waits for one.
  assert.equal(retouchStep({ needsMarks: false, marking: false, live: true, marks: [], needsReference: true, hasReference: false }), "closed");
  assert.equal(retouchStep({ needsMarks: false, marking: false, live: true, marks: [], needsReference: true, hasReference: true }), "live");
  assert.equal(retouchStep({ needsMarks: false, marking: false, live: false, marks: [], needsReference: true, hasReference: true }), "closed");
  assert.equal(retouchStep({ needsMarks: false, marking: false, live: true, marks: [], needsReference: false, hasReference: false }), "live");
});

test("Apply sends the changed sliders plus the marks for a marked tool", () => {
  assert.deepEqual(applyParams({ creaseSoftening: 90 }, [mark], true), { creaseSoftening: 90, spots: [mark] });
  assert.deepEqual(applyParams({}, [mark], true), { spots: [mark] });
  assert.deepEqual(applyParams({ smoothing: 70 }, [], false), { smoothing: 70 });
});
