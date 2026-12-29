import assert from "node:assert/strict";
import { test } from "node:test";
import { barLabel, menuPathFor } from "./bar-label.ts";

test("barLabel names the page in the top bar", () => {
  assert.equal(barLabel("/workspace"), "Studio");
  assert.equal(barLabel("/workspace/new"), "Studio");
  assert.equal(barLabel("/billing/abc/receipt"), "Billing");
  assert.equal(barLabel("/orders/abc"), "Billing");
  assert.equal(barLabel("/buy"), "Buy");
  assert.equal(barLabel("/buy/checkout"), "Buy");
  assert.equal(barLabel("/app/sign-in"), "App sign-in");
  assert.equal(barLabel("/somewhere"), "Ultimate Retoucher");
  assert.equal(barLabel("/workspaces"), "Ultimate Retoucher");
});

test("menuPathFor marks Billing on order pages and nothing outside the menu", () => {
  assert.equal(menuPathFor("/orders/abc"), "/billing");
  assert.equal(menuPathFor("/licences"), "/licences");
  assert.equal(menuPathFor("/buy"), null);
  assert.equal(menuPathFor("/somewhere"), null);
});
