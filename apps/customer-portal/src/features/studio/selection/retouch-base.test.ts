import assert from "node:assert/strict";
import { test } from "node:test";
import type { StudioImage } from "../api.ts";
import { retouchBase } from "./retouch-base.ts";

const photo = { id: "p1", raw: null } as StudioImage;
const raw = { id: "p2", raw: { camera: { make: "Canon", model: "R6" }, profiles: [], provisional: false } } as unknown as StudioImage;

test("a Camera RAW photo is retouched on its completed development", () => {
  assert.deepEqual(retouchBase(raw, { id: "develop-1" }), { baseJobId: "develop-1" });
});

test("a Camera RAW photo with no completed development can't start", () => {
  assert.deepEqual(retouchBase(raw, undefined), { blocked: "Develop the Camera RAW photo first." });
});

test("any other photo names no base", () => {
  assert.deepEqual(retouchBase(photo, undefined), {});
  assert.deepEqual(retouchBase(photo, { id: "develop-1" }), {});
  assert.deepEqual(retouchBase(null, undefined), {});
});
