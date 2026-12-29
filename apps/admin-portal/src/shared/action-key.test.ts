import assert from "node:assert/strict";
import { test } from "node:test";
import { actionKey } from "./action-key.ts";

test("actionKey keeps the key for the same values and renews it when they change", () => {
  let made = 0;
  const make = () => `key-${++made}`;
  const first = actionKey(null, "a|5", make);
  assert.deepEqual(first, { signature: "a|5", key: "key-1" });
  assert.equal(actionKey(first, "a|5", make), first);
  assert.equal(made, 1);
  const second = actionKey(first, "a|6", make);
  assert.deepEqual(second, { signature: "a|6", key: "key-2" });
  assert.equal(made, 2);
});
