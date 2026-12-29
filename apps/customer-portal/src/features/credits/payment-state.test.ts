import assert from "node:assert/strict";
import test from "node:test";
import { oldTopUps, paymentNext } from "./payment-state.ts";

test("pending", () => assert.deepEqual(paymentNext({ status: "pending", credits: 50, decisionNote: "" }),
  { line: "We’re checking your payment. Credits are added when it’s approved.", retryHref: null }));
test("approved", () => assert.deepEqual(paymentNext({ status: "approved", credits: 50, decisionNote: "" }),
  { line: "50 credits added to your balance.", retryHref: null }));
test("rejected with a note", () => assert.deepEqual(paymentNext({ status: "rejected", credits: 50, decisionNote: "  Reference not found " }),
  { line: "Not approved: Reference not found", retryHref: "/buy" }));
test("rejected without a note", () => assert.deepEqual(paymentNext({ status: "rejected", credits: 50, decisionNote: "" }),
  { line: "Not approved. No credits were added.", retryHref: "/buy" }));
test("approved with a staff note", () => assert.deepEqual(paymentNext({ status: "approved", credits: 50, decisionNote: "  Thanks, paid in full " }),
  { line: "50 credits added to your balance. Note: Thanks, paid in full", retryHref: null }));
test("approved with a blank note", () => assert.equal(paymentNext({ status: "approved", credits: 50, decisionNote: "   " }).line, "50 credits added to your balance."));
test("approved with one credit", () => assert.ok(paymentNext({ status: "approved", credits: 1, decisionNote: "" }).line.startsWith("1 credit added to your balance.")));
test("rejected with a blank note", () => assert.equal(paymentNext({ status: "rejected", credits: 50, decisionNote: "  " }).line, "Not approved. No credits were added."));
test("paymentNext sends Try again to the buy page", () => {
  assert.equal(paymentNext({ status: "rejected", credits: 50, decisionNote: "" }).retryHref, "/buy");
  assert.equal(paymentNext({ status: "pending", credits: 50, decisionNote: "" }).retryHref, null);
  assert.equal(paymentNext({ status: "approved", credits: 50, decisionNote: "" }).retryHref, null);
});
test("oldTopUps drops the slips that belong to orders", () => {
  const rows = [{ id: "1", orderId: null }, { id: "2", orderId: "o1" }, { id: "3", orderId: null }];
  assert.deepEqual(oldTopUps(rows).map((row) => row.id), ["1", "3"]);
});
