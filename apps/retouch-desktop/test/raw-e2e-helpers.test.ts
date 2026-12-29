import assert from "node:assert/strict";
import { test } from "node:test";
import { appEnv, BLOWN_POINT, channelMeans, developedWith, GREY_ANSWER, GREY_POINT, LICENCE_FILES, missingSettings, UNREACHABLE } from "../e2e/raw-helpers.mjs";

test("missingSettings names what is not set, also when it is empty", () => {
  assert.deepEqual(missingSettings(["A", "B", "C"], { A: "1", B: "" }), ["B", "C"]);
});

test("the app never sees a server, the private sample or the signed-in folder", () => {
  const env = appEnv({ PATH: "p", NODE_OPTIONS: "x", ELECTRON_RUN_AS_NODE: "1", UR_RAW_SAMPLE: "secret", UR_E2E_SIGNED_IN: "folder", UR_SERVER_ORIGIN: "http://real" }, { UR_USER_DATA: "u" });
  assert.deepEqual(env, { PATH: "p", UR_USER_DATA: "u", UR_SERVER_ORIGIN: UNREACHABLE, UR_WEBSITE_ORIGIN: UNREACHABLE });
  assert.deepEqual(LICENCE_FILES, ["device-key.bin", "licence.bin", "Local State"]);
});

test("developedWith looks at the values asked for and at the state", () => {
  const raw = { state: "ready", recipe: { v: 2, wb: { mode: "custom", temp: 4800, tint: 6 }, light: { exposure: 1, contrast: 0 } } };
  assert.equal(developedWith(raw, { light: { exposure: 1 } }), true);
  assert.equal(developedWith(raw, { light: { exposure: 1, contrast: 5 } }), false);
  assert.equal(developedWith(raw, { wb: { mode: "custom", temp: 4800, tint: 6 } }), true);
  assert.equal(developedWith(raw, { wb: { mode: "asShot" } }), false);
  assert.equal(developedWith({ ...raw, state: "developing" }, { light: { exposure: 1 } }), false);
  assert.equal(developedWith({ state: "ready", recipe: { v: 1, exposure: 1 } }, {}), false);
  assert.equal(developedWith(null, {}), false);
});

test("channelMeans averages each colour of RGBA pixels", () => {
  const means = channelMeans({ width: 2, height: 1, data: Uint8Array.from([10, 20, 30, 255, 30, 40, 50, 255]) });
  assert.deepEqual([means.r, means.g, means.b], [20, 30, 40]);
  assert.ok(Math.abs(means.luma - (0.2126 * 20 + 0.7152 * 30 + 0.0722 * 40)) < 1e-9);
});

test("the points of camera.dng are the ones the engine's own tests read", () => {
  assert.deepEqual([GREY_POINT, BLOWN_POINT, GREY_ANSWER], [{ x: 0.15691, y: 0.50202 }, { x: 0.39628, y: 0.63105 }, { temp: 6956, tint: 99 }]);
});
