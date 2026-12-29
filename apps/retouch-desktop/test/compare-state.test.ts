import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMPARE_LARGEST, NO_PAN, compareFactors, eyesOf, eyesViewport, paneWindow, settled, zoomToEyesState,
} from "../src/renderer/compare-state.ts";
import type { OpenTools, ToolState, ToolStatus } from "../src/shared/contract.ts";
import { EYE_WORDS, type EyeFact } from "../src/shared/eyes.ts";
import { TOOL_ORDER, type Factors, type ToolId } from "../src/shared/retouch.ts";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const nearish = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-3, `${a} is not ${b}`);

const eye = (face: number, side: 0 | 1, box: [number, number, number, number]): EyeFact => ({
  face, side, box, ring: [[box[0], box[1]], [box[0] + box[2], box[1] + box[3]]], openness: 0.5,
  irisCentre: [box[0] + box[2] / 2, box[1] + box[3] / 2], irisRadius: 0.01, gate: 1, atlas: [0, 0, 10, 10], scale: 1,
});
const A = eye(0, 0, [0.3, 0.3, 0.1, 0.08]);
const B = eye(0, 1, [0.55, 0.3, 0.1, 0.08]);
const C = eye(1, 0, [0.7, 0.6, 0.1, 0.08]);
const PHOTO = { width: 2000, height: 1500 };

const status = (state: ToolState, eyes?: EyeFact[]): ToolStatus =>
  ({ state, message: null, changes: [], facts: eyes === undefined ? {} : { eyes }, stamp: 0 });
function toolsFor(photoId: string, set: Partial<Record<ToolId, ToolStatus>>): OpenTools {
  const tools = Object.fromEntries(TOOL_ORDER.map((id) => [id, set[id] ?? status("off")])) as Record<ToolId, ToolStatus>;
  return { photoId, faces: 2, tools, hand: status("off") };
}

test("Compare magnifies to 100% at most", () => {
  assert.equal(COMPARE_LARGEST, 1);
});

test("eyesViewport frames the first face's eyes, capped at 100%", () => {
  const view = eyesViewport([A, B, C], { width: 1000, height: 700 }, PHOTO);
  assert.ok(view);
  near(view.scale, 1);
  near(view.x, 50);
  near(view.y, 240);
});

test("eyesViewport fits the union with an 8% margin in a small pane", () => {
  const view = eyesViewport([A, B, C], { width: 400, height: 300 }, PHOTO);
  assert.ok(view);
  near(view.scale, 400 / 812);
  nearish(view.scale, 0.492611);
  nearish(view.x, 24.631);
  nearish(view.y, 118.227);
});

test("eyesViewport uses the lowest face present, not a literal 0", () => {
  const view = eyesViewport([C], { width: 1000, height: 700 }, PHOTO);
  assert.ok(view);
  near(view.scale, 1);
  near(view.x, -500);
  near(view.y, -210);
});

test("eyesViewport gives null for no eyes", () => {
  assert.equal(eyesViewport([], { width: 1000, height: 700 }, PHOTO), null);
});

test("paneWindow maps the shared scale and pan to the photo window of one pane", () => {
  const photo = { width: 1000, height: 800 };
  assert.deepEqual(paneWindow({ x: 0, y: 0, width: 400, height: 300 }, photo, 1, NO_PAN),
    { x: 300, y: 250, step: 1, width: 400, height: 300 });
  assert.deepEqual(paneWindow({ x: 0, y: 0, width: 400, height: 300 }, photo, 2, NO_PAN),
    { x: 400, y: 325, step: 0.5, width: 400, height: 300 });
  assert.deepEqual(paneWindow({ x: 500, y: 0, width: 400, height: 300 }, photo, 2, NO_PAN),
    { x: 400, y: 325, step: 0.5, width: 400, height: 300 });
});

test("paneWindow moves the window against the pan", () => {
  const w = paneWindow({ x: 0, y: 0, width: 400, height: 300 }, { width: 1000, height: 800 }, 2, { x: 40, y: -20 });
  near(w.x, 380);
  near(w.y, 335);
});

test("eyesOf reads the first ready eye tool's eyes", () => {
  assert.deepEqual(eyesOf(null), []);
  const tools = toolsFor("p", { eyeVessels: status("ready", [A, B, C]) });
  assert.equal(eyesOf(tools).length, 3);
  assert.deepEqual(eyesOf(toolsFor("p", { eyeBrilliance: status("preparing") })), []);
});

test("zoomToEyesState gives the first face's eyes or the reason", () => {
  assert.deepEqual(zoomToEyesState(null, "p"), { reason: EYE_WORDS.notPrepared });
  const ready = toolsFor("p", { eyeVessels: status("ready", [A, B, C]) });
  const state = zoomToEyesState(ready, "p");
  assert.ok("eyes" in state);
  assert.equal(state.eyes.length, 2);
  assert.deepEqual(state.eyes, [A, B]);
  assert.deepEqual(zoomToEyesState(ready, "q"), { reason: EYE_WORDS.notPrepared });
  assert.deepEqual(zoomToEyesState(toolsFor("p", { eyeBrilliance: status("ready", []) }), "p"),
    { reason: EYE_WORDS.noEyes });
  assert.deepEqual(zoomToEyesState(toolsFor("p", { eyeBrilliance: status("preparing"), eyeVessels: status("off") }), "p"),
    { reason: EYE_WORDS.preparing });
  assert.deepEqual(zoomToEyesState(toolsFor("p", {}), "p"), { reason: EYE_WORDS.notPrepared });
});

test("settled scales the held pan for the same photo and centres another", () => {
  assert.deepEqual(settled({ id: "a", scale: 1, x: 10, y: 4 }, "a", 2), { x: 20, y: 8 });
  assert.deepEqual(settled({ id: "a", scale: 1, x: 10, y: 4 }, "b", 2), NO_PAN);
});

test("zoomToEyesState says the eyes could not be read when an eye tool failed that way", () => {
  const unreadable: ToolStatus = { ...status("failed"), message: EYE_WORDS.unreadable };
  assert.deepEqual(zoomToEyesState(toolsFor("p", { eyeVessels: unreadable }), "p"), { reason: EYE_WORDS.unreadable });
  assert.equal(EYE_WORDS.unreadable, "The eyes could not be read for this photo.");
});

test("compareFactors keeps an eye tool's factor only while that tool is ready", () => {
  const f = { eyeVessels: 0.5, eyeBrilliance: 0.7, heal: 1 } as Factors;
  const keep = (set: Partial<Record<ToolId, ToolStatus>>) => compareFactors(f, toolsFor("p", set));
  const both = keep({ eyeVessels: status("ready", [A]), eyeBrilliance: status("ready", [A]) });
  assert.equal(both.eyeVessels, 0.5);
  assert.equal(both.eyeBrilliance, 0.7);
  const mixed = keep({ eyeVessels: status("preparing"), eyeBrilliance: status("failed") });
  assert.equal(mixed.eyeVessels, 0);
  assert.equal(mixed.eyeBrilliance, 0);
  assert.equal(mixed.heal, 1);
  assert.equal(keep({ eyeVessels: status("ready", [A]) }).eyeBrilliance, 0);
  assert.equal(compareFactors(f, null).eyeVessels, 0);
  assert.equal(f.eyeVessels, 0.5); // the input is not changed
});
