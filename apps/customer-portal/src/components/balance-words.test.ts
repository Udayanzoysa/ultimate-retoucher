import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceDetail, creditCount } from "./balance-words.ts";

test("credit counts", () => {
  assert.equal(creditCount(1), "1 credit");
  assert.equal(creditCount(0), "0 credits");
  assert.equal(creditCount(1250), "1,250 credits");
});

test("balance detail", () => {
  assert.equal(balanceDetail({ available: 42, reserved: 2 }), "42 available · 2 reserved");
  assert.equal(balanceDetail({ available: 42, reserved: 0 }), "42 available");
  assert.equal(balanceDetail({ available: 1250, reserved: 3 }), "1,250 available · 3 reserved");
});
