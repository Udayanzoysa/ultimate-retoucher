import assert from "node:assert/strict";
import { test } from "node:test";
import { adjustErrorWords, creditHistoryPath, creditSignature, kindLabel, parseCreditChange } from "./credit-words.ts";

test("kindLabel names every kind and spaces out an unknown one", () => {
  const expected: Record<string, string> = {
    order: "Order",
    top_up: "Top-up (old)",
    trial: "Free trial",
    staff_grant: "Added by staff",
    refund: "Refund",
    adjustment: "Changed by staff",
    app_hold: "Held for an app export",
    app_export: "App export",
    app_release: "App export cancelled",
    studio_hold: "Held for the website editor",
    studio_charge: "Website editor",
    studio_release: "Website editor job cancelled",
    offline_hold: "Held for offline exports",
    offline_release: "Offline credits given back",
  };
  for (const [kind, words] of Object.entries(expected)) assert.equal(kindLabel(kind), words);
  assert.equal(kindLabel("some_new_kind"), "some new kind");
});

test("parseCreditChange gives a signed whole number or a clear line", () => {
  assert.deepEqual(parseCreditChange("add", "50"), { delta: 50 });
  assert.deepEqual(parseCreditChange("remove", "1,250"), { delta: -1250 });
  const whole = { problem: "Enter a whole number of credits, like 50." };
  for (const text of ["0", "2.5", "", "  ", "-5", "1e3", "abc"]) assert.deepEqual(parseCreditChange("add", text), whole);
  const most = { problem: "Enter at most 1,000,000 credits." };
  assert.deepEqual(parseCreditChange("add", "1000001"), most);
  assert.deepEqual(parseCreditChange("remove", "1,000,001"), most);
  assert.deepEqual(parseCreditChange("add", "1000000"), { delta: 1000000 });
});

test("adjustErrorWords explains the two refusals", () => {
  assert.equal(adjustErrorWords.insufficient_credits, "They don’t have that many credits. Remove fewer.");
  assert.equal(adjustErrorWords.idempotency_conflict, "This change was already sent with other values. Close this window and start again.");
});

test("creditHistoryPath leaves out empty filters", () => {
  assert.equal(
    creditHistoryPath({ type: "ADJUSTMENT", customer: "", from: "2026-12-01", to: "", page: 1 }),
    "/admin/credit-transactions/?page=1&type=ADJUSTMENT&from=2026-12-01",
  );
  assert.equal(
    creditHistoryPath({ type: "", customer: "abc", from: "", to: "2026-12-20", page: 2 }),
    "/admin/credit-transactions/?page=2&customer=abc&to=2026-12-20",
  );
});

test("creditSignature includes the customer, the change and the reason", () => {
  const base = creditSignature("c1", 50, "Goodwill");
  assert.equal(base, "c1|50|Goodwill");
  assert.notEqual(creditSignature("c2", 50, "Goodwill"), base);
  assert.notEqual(creditSignature("c1", -50, "Goodwill"), base);
  assert.notEqual(creditSignature("c1", 50, "Other"), base);
});
