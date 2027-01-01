import assert from "node:assert/strict";
import test from "node:test";
import type { Product } from "./buy-data.ts";
import { cartLines, cartProblem, cartSignature, cartTotalMinor, checkoutKey, keyAfterFailure, orderBody } from "./cart.ts";

const price = (amount: string) => ({ amount, currency: "LKR" });
const licence: Product = { code: "licence", kind: "licence", name: "Licence", credits: 0, planKind: null, price: price("6900.00") };
const lite: Product = { code: "lite", kind: "credit_pack", name: "Lite", credits: 500, planKind: "plan", price: price("3900.50") };
const extra: Product = { code: "extra", kind: "credit_pack", name: "Extra", credits: 200, planKind: "add_on", price: price("1500.00") };
const unpriced: Product = { code: "heavy", kind: "credit_pack", name: "Heavy", credits: 9000, planKind: "plan", price: null };
const products = [licence, lite, extra, unpriced];

test("cartTotalMinor adds in cents", () => {
  const lines = cartLines({ licence: 2, lite: 1 }, products);
  assert.equal(cartTotalMinor(lines), 1770050);
});
test("cartLines keeps product order and drops zero, unknown and unpriced items", () => {
  const lines = cartLines({ lite: 1, licence: 2, extra: 0, heavy: 1, gone: 3 }, products);
  assert.deepEqual(lines.map((line) => [line.product.code, line.quantity]), [["licence", 2], ["lite", 1]]);
});
test("orderBody sends codes, quantities and the expected total", () => {
  assert.deepEqual(orderBody({ licence: 2, lite: 1 }, products, "bank_slip"), {
    lines: [{ code: "licence", quantity: 2 }, { code: "lite", quantity: 1 }],
    method: "bank_slip",
    expectedTotal: "17700.50",
  });
});
test("cartProblem needs a plan for extra credits", () => {
  const words = "Extra credits need a plan. Add a plan pack, or buy a plan first.";
  assert.equal(cartProblem({ extra: 1 }, products, false), words);
  assert.equal(cartProblem({ extra: 1, lite: 1 }, products, false), null);
  assert.equal(cartProblem({ extra: 1 }, products, true), null);
});
test("cartProblem refuses an empty cart and more than 10", () => {
  assert.equal(cartProblem({}, products, true), "Add something to your order.");
  assert.equal(cartProblem({ licence: 0 }, products, true), "Add something to your order.");
  assert.equal(cartProblem({ licence: 11 }, products, true), "You can buy 1 to 10 of each item.");
  assert.equal(cartProblem({ licence: -1, lite: 1 }, products, true), "You can buy 1 to 10 of each item.");
  assert.equal(cartProblem({ licence: 1.5 }, products, true), "You can buy 1 to 10 of each item.");
  assert.equal(cartProblem({ licence: 10 }, products, true), null);
});
test("cartSignature lists every code and quantity in sorted order, and the method", () => {
  assert.equal(cartSignature({ lite: 1, licence: 2, extra: 0 }, "card"), cartSignature({ licence: 2, lite: 1 }, "card"));
  assert.notEqual(cartSignature({ licence: 2 }, "card"), cartSignature({ licence: 3 }, "card"));
  assert.notEqual(cartSignature({ licence: 2 }, "card"), cartSignature({ licence: 2 }, "bank_slip"));
  assert.notEqual(cartSignature({ licence: 2 }, "card"), cartSignature({ lite: 2 }, "card"));
});
test("checkoutKey keeps the key for the same cart and method", () => {
  let made = 0;
  const make = () => `key-${++made}`;
  const first = checkoutKey(null, "a", make, () => ({ total: "1.00" }));
  assert.deepEqual(first, { signature: "a", key: "key-1", body: { total: "1.00" } });
  assert.equal(checkoutKey(first, "a", make, () => ({ total: "2.00" })), first);
  assert.equal(made, 1);
  assert.deepEqual(checkoutKey(first, "b", make, () => ({ total: "3.00" })), { signature: "b", key: "key-2", body: { total: "3.00" } });
});
test("checkoutKey reuses the stored body for a retry with the same signature", () => {
  const first = checkoutKey(null, "a", () => "k", () => ({ expectedTotal: "100.00" }));
  const again = checkoutKey(first, "a", () => "other", () => ({ expectedTotal: "120.00" }));
  assert.deepEqual(again.body, { expectedTotal: "100.00" });
  assert.equal(again.key, "k");
});
test("keyAfterFailure keeps the key only when an order may exist", () => {
  assert.equal(keyAfterFailure("network_error"), true);
  assert.equal(keyAfterFailure("request_failed"), true);
  assert.equal(keyAfterFailure("price_changed"), false);
  assert.equal(keyAfterFailure("plan_required"), false);
  assert.equal(keyAfterFailure("idempotency_conflict"), false);
  assert.equal(keyAfterFailure("email_not_verified"), false);
  assert.equal(keyAfterFailure("validation_error"), false);
});

test("an ended sign-in says nothing about an earlier try with the same key", () => {
  // First try: no answer. Second try, same key: refused before the server looks for the order. The order of the first may exist.
  assert.equal(keyAfterFailure("not_authenticated", true), true);
  assert.equal(keyAfterFailure("not_authenticated"), false);
  assert.equal(keyAfterFailure("price_changed", true), false);
});
