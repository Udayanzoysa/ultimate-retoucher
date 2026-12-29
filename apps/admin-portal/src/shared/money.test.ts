import assert from "node:assert/strict";
import { test } from "node:test";
import { fromCents, parseAmount, toCents } from "./money.ts";

const like = { problem: "Enter an amount like 6900 or 6900.50." };

test("parseAmount", () => {
  assert.deepEqual(parseAmount("6,900"), { amount: "6900.00" });
  assert.deepEqual(parseAmount(" 6900.5 "), { amount: "6900.50" });
  assert.deepEqual(parseAmount("6900.55"), { amount: "6900.55" });
  assert.deepEqual(parseAmount("0.05"), { amount: "0.05" });
  assert.deepEqual(parseAmount(""), { problem: "Enter an amount." });
  assert.deepEqual(parseAmount("   "), { problem: "Enter an amount." });
  assert.deepEqual(parseAmount("0"), { problem: "Enter an amount more than 0." });
  assert.deepEqual(parseAmount("0.00"), { problem: "Enter an amount more than 0." });
  for (const text of ["-5", "1e3", "6900.555", "abc", "6,9,00", ".5", "6900.", "1 000"]) {
    assert.deepEqual(parseAmount(text), like, text);
  }
});

test("toCents and fromCents", () => {
  assert.equal(toCents("6900.50"), 690050);
  assert.equal(toCents("0.05"), 5);
  assert.equal(fromCents(690050), "6900.50");
  assert.equal(fromCents(5), "0.05");
  assert.equal(fromCents(0), "0.00");
});
