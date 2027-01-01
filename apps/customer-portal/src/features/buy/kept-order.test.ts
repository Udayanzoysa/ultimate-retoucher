import assert from "node:assert/strict";
import { test } from "node:test";
import { guarded } from "../studio/key-store.ts";
import { forgetStudioEntries } from "../studio/sign-out.ts";
import type { Product } from "./buy-data.ts";
import { forgetOrder, keepOrder, keptOrder } from "./kept-order.ts";

const price = { amount: "5000.00", currency: "LKR" };
const licence: Product = { code: "licence", kind: "licence", name: "Licence", credits: 0, planKind: null, price };
const lite: Product = { code: "lite", kind: "credit_pack", name: "Lite", credits: 500, planKind: "plan", price };
const unpriced: Product = { code: "heavy", kind: "credit_pack", name: "Heavy", credits: 9000, planKind: "plan", price: null };
const products = [licence, lite, unpriced];

function storage(entries: Record<string, string> = {}) {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); },
    all: () => Object.fromEntries(values),
  };
}

test("what was chosen and the payment way come back for the same customer only", () => {
  const store = storage();
  keepOrder(store, "u1", { cart: { licence: 2, lite: 1 }, method: "card" });
  assert.deepEqual(keptOrder(store, "u1", products), { cart: { licence: 2, lite: 1 }, method: "card" });
  assert.equal(keptOrder(store, "u2", products), null);
});

test("only codes, quantities and the payment way are kept: no price and no order key", () => {
  const store = storage();
  keepOrder(store, "u1", { cart: { licence: 2, lite: 0 }, method: "bank_slip" });
  assert.deepEqual(store.all(), { "buy-order:u1": '{"items":{"licence":2},"method":"bank_slip"}' });
});

test("nothing is kept of an empty order", () => {
  const store = storage();
  keepOrder(store, "u1", { cart: { licence: 1 }, method: "card" });
  keepOrder(store, "u1", { cart: { licence: 0 }, method: "card" });
  assert.deepEqual(store.all(), {});
});

test("products that are not on sale and impossible quantities are dropped", () => {
  const kept = (items: unknown) => keptOrder(storage({ "buy-order:u1": JSON.stringify({ items, method: "card" }) }), "u1", products);
  assert.deepEqual(kept({ licence: 10, lite: 1, gone: 2, heavy: 1, constructor: 1 }), { cart: { licence: 10, lite: 1 }, method: "card" });
  for (const bad of [0, -1, 11, 1.5, "2", null, true, [1]]) assert.deepEqual(kept({ licence: bad, lite: 1 }), { cart: { lite: 1 }, method: "card" }, String(bad));
  assert.equal(kept({ gone: 2 }), null);
});

test("wrong or old content is ignored", () => {
  for (const text of ["", "no json", "null", "3", '"card"', "[]", "{}", '{"items":null,"method":"card"}', '{"items":"licence","method":"card"}', '{"items":{"licence":1}}', '{"items":{"licence":1},"method":"cash"}']) {
    assert.equal(keptOrder(storage({ "buy-order:u1": text }), "u1", products), null, text);
  }
});

test("a browser that blocks its storage is no fault: what was chosen stays until the tab is loaded again", () => {
  const store = guarded(() => { throw new DOMException("blocked", "SecurityError"); });
  assert.equal(keptOrder(store, "u1", products), null);
  keepOrder(store, "u1", { cart: { lite: 1 }, method: "bank_slip" });
  assert.deepEqual(keptOrder(store, "u1", products)?.cart, { lite: 1 });
  forgetOrder(store, "u1");
  assert.equal(keptOrder(store, "u1", products), null);
});

test("a placed order and signing out forget it", () => {
  const store = storage({ theme: "dark" });
  keepOrder(store, "u1", { cart: { lite: 1 }, method: "bank_slip" });
  forgetOrder(store, "u1");
  assert.deepEqual(store.all(), { theme: "dark" });
  keepOrder(store, "u1", { cart: { lite: 1 }, method: "bank_slip" });
  forgetStudioEntries(() => store);
  assert.deepEqual(store.all(), { theme: "dark" });
});
