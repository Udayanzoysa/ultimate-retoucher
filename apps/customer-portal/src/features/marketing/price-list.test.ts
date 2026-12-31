import assert from "node:assert/strict";
import { test } from "node:test";
import type { Product } from "../buy/buy-data.ts";
import { faqEntries } from "./catalog-data.ts";
import { priceList } from "./price-list.ts";
import { helpGuides } from "./subpages-data.ts";

const pack = (code: string, name: string, credits: number, amount: string | null, planKind: Product["planKind"] = "plan"): Product => ({
  code, kind: "credit_pack", name, credits, planKind, price: amount === null ? null : { amount, currency: "LKR" },
});
// What the server sells (GET /api/v1/products/, 30 Dec 2026).
const sold: Product[] = [
  pack("credits-lite", "Studio Lite", 50, "6900.00"),
  pack("credits-pro", "Studio Pro", 150, "17900.00"),
  pack("credits-heavy", "Studio Heavy", 500, "54900.00"),
  pack("credits-extra", "Extra credits", 25, "3900.00", "add_on"),
];

test("the homepage shows the server’s packs, in its order, with its names and prices", () => {
  const list = priceList(sold);
  assert.deepEqual(list.plans.map((item) => [item.code, item.name, item.credits, item.price]), [
    ["credits-lite", "Studio Lite", "50 credits", "LKR 6,900"],
    ["credits-pro", "Studio Pro", "150 credits", "LKR 17,900"],
    ["credits-heavy", "Studio Heavy", "500 credits", "LKR 54,900"],
  ]);
  assert.deepEqual(list.extras.map((item) => [item.code, item.name, item.credits, item.price]), [
    ["credits-extra", "Extra credits", "25 credits", "LKR 3,900"],
  ]);
});

test("a new price on the server is the new price on the homepage", () => {
  assert.equal(priceList([pack("credits-lite", "Studio Lite", 50, "7250.50")]).plans[0].price, "LKR 7,250.50");
});

test("the price of one credit is worked out from the pack, to the cent", () => {
  assert.deepEqual([...priceList(sold).plans, ...priceList(sold).extras].map((item) => item.perCredit),
    ["LKR 138 per credit", "LKR 119.33 per credit", "LKR 109.80 per credit", "LKR 156 per credit"]);
});

test("the plan with the cheapest credits is the best value, and only one is", () => {
  assert.deepEqual(priceList(sold).plans.map((item) => item.bestValue), [false, false, true]);
  assert.deepEqual(priceList(sold).extras.map((item) => item.bestValue), [false]);
});

test("nothing is called best value when there is no cheaper plan to compare with", () => {
  assert.deepEqual(priceList([sold[0]]).plans.map((item) => item.bestValue), [false]);
  const same = [pack("a", "A", 50, "5000.00"), pack("b", "B", 100, "10000.00")];
  assert.deepEqual(priceList(same).plans.map((item) => item.bestValue), [false, false]);
});

test("what the server gives no price for, licences and packs without credits are left out", () => {
  const licence: Product = { code: "licence", kind: "licence", name: "Licence", credits: 0, planKind: null, price: { amount: "9000.00", currency: "LKR" } };
  const list = priceList([pack("later", "Later", 10, null), licence, pack("none", "None", 0, "10.00")]);
  assert.deepEqual(list, { plans: [], extras: [] });
});

test("the questions and the help guide say the same as the shop: no monthly subscription", () => {
  assert.equal(faqEntries.length, 4);
  assert.match(faqEntries.map((entry) => `${entry.question} ${entry.answer}`).join("\n"), /Is there a monthly subscription\? No\./);
  assert.equal(/month/i.test(helpGuides.map((guide) => guide.description).join(" ")), false);
});
