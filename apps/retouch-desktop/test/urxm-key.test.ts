import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { urxmKey } from "../src/main/urxm-key.ts";

// The build replaces the name __UR_URXM_KEY__; here a global of that name stands in for it.
const scope = globalThis as { __UR_URXM_KEY__?: unknown };
afterEach(() => {
  delete scope.__UR_URXM_KEY__;
});

test("a run without a built-in key has no .urxm key", () => {
  assert.equal(urxmKey(), null);
});

test("a good built-in key is decoded", () => {
  const key = Buffer.alloc(32, 0x5a);
  scope.__UR_URXM_KEY__ = key.toString("base64");
  assert.deepEqual(urxmKey(), key);
});

test("a bad built-in key counts as none and does not throw", () => {
  for (const bad of ["", "junk", Buffer.alloc(31, 0x5a).toString("base64"), 7]) {
    scope.__UR_URXM_KEY__ = bad;
    assert.equal(urxmKey(), null);
  }
});
