import assert from "node:assert/strict";
import { test } from "node:test";
import { pressSegment, segmentAttributes } from "./segment.ts";

test("an option that is not allowed stays reachable with the keyboard, with its reason", () => {
  assert.deepEqual(segmentAttributes({ disabled: true, describedBy: "why" }, false),
    { disabled: false, "aria-disabled": true, "aria-describedby": "why" });
  assert.deepEqual(segmentAttributes({}, false), { disabled: false, "aria-disabled": undefined, "aria-describedby": undefined });
  assert.equal(segmentAttributes({ disabled: true }, true).disabled, true, "the whole control can still be off");
});

test("a press on an option that is not allowed, or already chosen, changes nothing", () => {
  const chosen: string[] = [];
  const press = (value: string, disabled?: boolean) => pressSegment({ value, ...(disabled ? { disabled } : {}) }, "local", (next) => chosen.push(next));
  press("retouch4me", true);
  press("local");
  assert.deepEqual(chosen, []);
  press("retouch4me");
  assert.deepEqual(chosen, ["retouch4me"]);
});
