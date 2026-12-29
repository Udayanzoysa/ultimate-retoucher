import assert from "node:assert/strict";
import { test } from "node:test";
import {
  atCloudDefaults, cloudControls, cloudValue, isTicked, sameValues, withCloudDefaults, withCloudValue, withTick, type ToolValues,
} from "../src/renderer/cloud-state.ts";
import { CATALOGUE } from "../src/shared/catalogue.ts";
import { defaultCloudTools, parseCloudTools } from "../src/shared/cloud-tools.ts";
import { parseRetouch } from "../src/shared/retouch.ts";

const values = (): ToolValues => ({ retouch: parseRetouch({ v: 2 }), cloud: defaultCloudTools() });

test("each tool shows only its cloud controls: Amount or Strength, and Warmth for Dodge & Burn", () => {
  const shown = Object.fromEntries(CATALOGUE.tools.map(({ id }) => [id, cloudControls(id).map((control) => control.label)]));
  assert.deepEqual(shown, {
    heal: ["Amount"], mattifier: ["Amount"], dodgeBurn: ["Amount", "Warmth"], volume: ["Amount"], skinTone: ["Amount"],
    eyeVessels: ["Strength"], eyeBrilliance: ["Strength"], whiteTeeth: ["Amount"], fabric: ["Amount"], cleanBackdrop: ["Amount"],
  });
});

test("every tool can be ticked and moved over its whole cloud range, and the result can be saved", () => {
  for (const { id } of CATALOGUE.tools) {
    let now = withTick(values(), id, true);
    assert.equal(isTicked(now, id), true);
    assert.deepEqual(CATALOGUE.tools.filter((tool) => isTicked(now, tool.id)).map((tool) => tool.id), [id]);
    for (const { key, min, max } of cloudControls(id)) {
      for (const value of [min, max]) {
        now = withCloudValue(now, id, key, value);
        assert.equal(cloudValue(now, id, key), value);
        assert.deepEqual(parseRetouch(now.retouch), now.retouch);
        assert.deepEqual(parseCloudTools(now.cloud), now.cloud);
      }
    }
  }
});

test("a value above the cloud's range is shown as the one that is used, and stays stored", () => {
  const now = withCloudValue(values(), "heal", "amount", 150);
  assert.equal(cloudValue(now, "heal", "amount"), 100);
  assert.equal(now.retouch.heal.amount, 150);
});

test("Eye Brilliance goes to 200 on the cloud, and our engine's Strength stays as it is", () => {
  assert.deepEqual(cloudControls("eyeBrilliance").map(({ key, min, max }) => [key, min, max]), [["amount", 0, 200]]);
  const start = values();
  start.retouch.eyeBrilliance = { on: true, amount: 70 };
  assert.equal(cloudValue(start, "eyeBrilliance", "amount"), 70);
  const after = withCloudValue(start, "eyeBrilliance", "amount", 200);
  assert.deepEqual([cloudValue(after, "eyeBrilliance", "amount"), after.retouch.eyeBrilliance], [200, { on: true, amount: 70 }]);
  assert.equal(sameValues(start, after), false);
  assert.equal(cloudValue(withCloudDefaults(after, "eyeBrilliance"), "eyeBrilliance", "amount"), 100);
});

test("reset puts back only the controls shown, not the tick or what our own engine uses", () => {
  const start = values();
  start.retouch.fabric = { on: true, amount: 40, creases: 10, colour: 5, marks: [[0.5, 0.5, 0.01]] };
  assert.equal(atCloudDefaults(start, "fabric"), false);
  const after = withCloudDefaults(start, "fabric");
  assert.deepEqual(after.retouch.fabric, { ...start.retouch.fabric, amount: 100 });
  assert.equal(atCloudDefaults(after, "fabric"), true);
  assert.equal(withCloudDefaults(withCloudValue(start, "dodgeBurn", "warmth", 70), "dodgeBurn").cloud.dodgeBurnWarmth, 20);
});

test("sameValues sees a change on either side", () => {
  assert.equal(sameValues(values(), values()), true);
  assert.equal(sameValues(values(), withTick(values(), "heal", true)), false);
  assert.equal(sameValues(values(), withTick(values(), "mattifier", true)), false);
  assert.equal(sameValues(values(), withCloudValue(values(), "dodgeBurn", "warmth", 21)), false);
});
