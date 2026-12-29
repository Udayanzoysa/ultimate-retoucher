import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultRange, rangeProblem, toolRows } from "./report-words.ts";

test("defaultRange is the Sri Lanka month so far", () => {
  assert.deepEqual(defaultRange(new Date("2026-12-20T03:00:00Z")), { from: "2026-12-01", to: "2026-12-20" });
  // 19:00 UTC on 31 Dec is already 1 Jan in Sri Lanka.
  assert.deepEqual(defaultRange(new Date("2026-12-31T19:00:00Z")), { from: "2027-01-01", to: "2027-01-01" });
});

test("rangeProblem", () => {
  assert.equal(rangeProblem("2026-12-01", "2026-12-20"), null);
  assert.equal(rangeProblem("2026-12-20", "2026-12-20"), null);
  assert.equal(rangeProblem("2026-12-20", "2026-12-19"), "The last day must not be before the first day.");
  assert.equal(rangeProblem("2026-01-01", "2026-12-31"), null);
  assert.equal(rangeProblem("2027-01-01", "2028-01-01"), null); // exactly 366 days, both ends counted
  assert.equal(rangeProblem("2026-01-01", "2027-01-02"), "Choose at most 366 days.");
  assert.equal(rangeProblem("", "2026-12-20"), "Choose the first and last day.");
  assert.equal(rangeProblem("2026-12-01", ""), "Choose the first and last day.");
});

test("toolRows puts the most used first and names the tools", () => {
  assert.deepEqual(toolRows({ volume: 1, heal: 2, new_tool: 1 }), [
    { label: "Heal & Blemish", count: 2 },
    { label: "new tool", count: 1 },
    { label: "Portrait Volume", count: 1 },
  ]);
  assert.deepEqual(toolRows({ dodge_burn: 3, skin_tone: 3, fabric: 3 }), [
    { label: "Dodge & Burn", count: 3 },
    { label: "Fabric", count: 3 },
    { label: "Skin Tone", count: 3 },
  ]);
  assert.deepEqual(toolRows({}), []);
});
