import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import type { RetouchBundle } from "./bundle.ts";
import { retouchTools } from "./tools/index.ts";

const dir = new URL("./parity/", import.meta.url);
const TOLERANCE = 1 / 255;

type Fixture = {
  tool: string;
  width: number;
  height: number;
  layers: Record<string, { shape: number[]; data: number[] }>;
  cases: { sliders: Record<string, number>; expected: number[] }[];
};

for (const file of readdirSync(dir).filter((name) => name.endsWith(".json")).sort()) {
  test(`parity: ${file}`, () => {
    const fixture = JSON.parse(readFileSync(new URL(file, dir), "utf8")) as Fixture;
    const tool = retouchTools[fixture.tool];
    assert.ok(tool, `no tool for ${fixture.tool}`);
    const layers: RetouchBundle["layers"] = new Map();
    for (const [name, entry] of Object.entries(fixture.layers)) {
      if (name === "base") continue;
      const [height, width, channels = 1] = entry.shape;
      layers.set(name, { width, height, channels, data: Float32Array.from(entry.data) });
    }
    const base = fixture.layers.base;
    layers.set("base", { width: fixture.width, height: fixture.height, channels: 3, data: Float32Array.from(base.data) });
    const bundle: RetouchBundle = {
      operation: fixture.tool,
      width: fixture.width,
      height: fixture.height,
      analysisVersion: 1,
      sliders: {},
      layers,
    };
    assert.equal(fixture.cases.length > 0, true);
    for (const testCase of fixture.cases) {
      const sliders = Object.fromEntries(Object.entries(testCase.sliders).map(([k, v]) => [k, v / 100]));
      const out = new Float32Array(testCase.expected.length);
      tool.compositeCpu(bundle, sliders, out);
      let worst = 0;
      for (let i = 0; i < out.length; i += 1) worst = Math.max(worst, Math.abs(out[i] - testCase.expected[i]));
      assert.ok(worst <= TOLERANCE, `max error ${worst} exceeds 1/255 for ${JSON.stringify(testCase.sliders)}`);
    }
  });
}
