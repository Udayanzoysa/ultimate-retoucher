import assert from "node:assert/strict";
import { test } from "node:test";
import { priceErrorWords, priceRows, productKindLabel, samePrice } from "./price-words.ts";

test("productKindLabel names the four kinds", () => {
  assert.equal(productKindLabel("licence", null), "Licence");
  assert.equal(productKindLabel("credit_pack", "plan"), "Credit pack · plan");
  assert.equal(productKindLabel("credit_pack", "add_on"), "Credit pack · add-on");
  assert.equal(productKindLabel("credit_pack", null), "Credit pack");
});

test("priceRows keeps newest first, ends the open price with Now and shows — for no one", () => {
  const person = { id: "u1", displayName: "Asha Perera", email: "asha@example.com" };
  const rows = priceRows({
    prices: [
      { id: "2", amount: "7500.00", currency: "LKR", validFrom: "2026-12-19T08:35:00Z", validTo: null, setBy: person, reason: "New year price" },
      { id: "1", amount: "6900", currency: "LKR", validFrom: "2026-11-01T04:30:00Z", validTo: "2026-12-19T08:35:00Z", setBy: null, reason: "" },
    ],
  });
  assert.deepEqual(rows, [
    { amount: "LKR 7,500.00", from: "19 Dec 2026, 14:05", to: "Now", by: "Asha Perera", reason: "New year price" },
    { amount: "LKR 6,900.00", from: "1 Nov 2026, 10:00", to: "19 Dec 2026, 14:05", by: "—", reason: "—" },
  ]);
  assert.deepEqual(priceRows({ prices: [] }), []);
});

test("samePrice compares amounts, not spelling", () => {
  assert.equal(samePrice("6900.00", "6900"), true);
  assert.equal(samePrice("6900.50", "6900.5"), true);
  assert.equal(samePrice("6900.00", "6900.01"), false);
});

test("priceErrorWords explains a product with no price", () => {
  assert.equal(priceErrorWords.price_required, "Set a price before showing this product.");
});
