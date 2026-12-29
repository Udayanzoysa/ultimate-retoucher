import assert from "node:assert/strict";
import test from "node:test";
import type { Order } from "../buy/buy-data.ts";
import { billingNext, billingStatusWords, hasReceipt, receiptNote, receiptRows } from "./billing-words.ts";

const order = (extra: Partial<Order> = {}): Order => ({
  id: "o1", number: "UR-0001", status: "paid", method: "card", currency: "LKR", subtotal: "6900.00", taxRate: "0.00", taxAmount: "0.00", total: "6900.00",
  createdAt: "2026-12-19T10:00:00Z", paidAt: "2026-12-31T20:00:00Z", bankSlip: null, cardPayment: null,
  lines: [{ id: "l1", code: "lite", kind: "credit_pack", name: "Lite plan", quantity: 1, unitAmount: "6900.00", lineTotal: "6900.00", credits: 150 }],
  ...extra,
});

test("receiptRows hides a zero tax line", () => {
  const labels = receiptRows(order()).map((row) => row.label);
  assert.deepEqual(labels, ["Lite plan", "Subtotal", "Total", "Paid with", "Paid on"]);
  assert.equal(receiptRows(order())[1].value, "LKR 6,900");
});

test("receiptRows shows a tax line when it is not zero", () => {
  const rows = receiptRows(order({ taxAmount: "690.50", total: "7590.50", subtotal: "6900.00" }));
  assert.deepEqual(rows.map((row) => [row.label, row.value]).slice(1, 4), [["Subtotal", "LKR 6,900"], ["Tax", "LKR 690.50"], ["Total", "LKR 7,590.50"]]);
});

test("receiptRows shows the paid date in Colombo", () => {
  const rows = receiptRows(order());
  assert.equal(rows.at(-1)?.value, "1 Jan 2027");
  assert.equal(rows.find((row) => row.label === "Paid with")?.value, "Card");
});

test("receiptRows shows quantities and the bank slip method", () => {
  const rows = receiptRows(order({ method: "bank_slip", lines: [{ ...order().lines[0], quantity: 2, lineTotal: "13800.00" }] }));
  assert.equal(rows[0].label, "Lite plan × 2");
  assert.equal(rows[0].value, "LKR 13,800");
  assert.equal(rows.find((row) => row.label === "Paid with")?.value, "Bank slip");
});

test("hasReceipt is false for an unpaid order", () => {
  assert.equal(hasReceipt(order({ number: null, paidAt: null, status: "awaiting_payment" })), false);
  assert.equal(hasReceipt(order({ paidAt: null })), false);
  assert.equal(hasReceipt(order({ number: null })), false);
  assert.equal(hasReceipt(order()), true);
});

test("receiptNote explains a refund", () => {
  assert.equal(receiptNote("refunded"), "This order was refunded.");
  assert.equal(receiptNote("part_refunded"), "Part of this order was refunded.");
  assert.equal(receiptNote("paid"), null);
});

test("billingNext offers Pay for an open order and Receipt for a paid one", () => {
  assert.deepEqual(billingNext(order({ number: null, paidAt: null, status: "awaiting_payment" })), { label: "Pay", href: "/orders/o1" });
  assert.deepEqual(billingNext(order()), { label: "Receipt", href: "/billing/o1/receipt" });
  assert.equal(billingNext(order({ status: "cancelled", number: null, paidAt: null })), null);
});

const slip = (status: "pending" | "approved" | "rejected") => ({ id: "s1", reference: "R1", status, createdAt: "2026-12-19T10:00:00Z", decidedAt: null, decisionNote: "" });

test("an order whose bank slip is being checked says so and offers View, not Pay", () => {
  const checking = order({ status: "awaiting_payment", paidAt: null, number: null, method: "bank_slip", bankSlip: slip("pending") });
  assert.equal(billingStatusWords(checking), "Checking your slip");
  assert.deepEqual(billingNext(checking), { label: "View", href: "/orders/o1" });
});

test("an unpaid order without a pending slip still says Waiting for payment and offers Pay", () => {
  const waiting = order({ status: "awaiting_payment", paidAt: null, number: null, method: "bank_slip", bankSlip: null });
  assert.equal(billingStatusWords(waiting), "Waiting for payment");
  assert.deepEqual(billingNext(waiting), { label: "Pay", href: "/orders/o1" });
  const rejected = order({ status: "awaiting_payment", paidAt: null, number: null, bankSlip: slip("rejected") });
  assert.equal(billingStatusWords(rejected), "Waiting for payment");
  assert.equal(billingStatusWords(order()), "Paid");
});
