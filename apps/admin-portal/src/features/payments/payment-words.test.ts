import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvalDoneWords, bankSlipFilter, bankSlipsPath, cardPaymentsPath, cardStatusLabel, methodLabel, orderStatusFilter, ordersPath,
  orderStatusLabel, partRefundWarning, refundableLines, refundDoneWords, rejectionDoneWords, refundErrorWords, refundLimit, refundProblem, refundSignature, slipSummary,
  type RefundableOrder,
} from "./payment-words.ts";

const line = (id: string, refunded = false, lineTotal = "6900.00", name = "Pro credits", quantity = 1) =>
  ({ id, name, quantity, lineTotal, taxAmount: "0.00", refunded });
const refund = (id: string, lineId: string | null, amount: string) => ({ id, lineId, amount });
const order = (over: Partial<RefundableOrder> = {}): RefundableOrder => ({
  status: "paid", total: "13800.00", lines: [line("a"), line("b", false, "6900.00", "Licence")], refunds: [], ...over,
});

test("the three label maps", () => {
  assert.equal(orderStatusLabel("awaiting_payment"), "Waiting for payment");
  assert.equal(orderStatusLabel("paid"), "Paid");
  assert.equal(orderStatusLabel("cancelled"), "Cancelled");
  assert.equal(orderStatusLabel("refunded"), "Refunded");
  assert.equal(orderStatusLabel("part_refunded"), "Partly refunded");
  assert.equal(orderStatusLabel("odd_one"), "Odd one");
  assert.equal(cardStatusLabel("started"), "Waiting for the card company");
  assert.equal(cardStatusLabel("paid"), "Paid");
  assert.equal(cardStatusLabel("failed"), "Didn’t go through");
  assert.equal(cardStatusLabel("refunded"), "Refunded");
  assert.equal(methodLabel("bank_slip"), "Bank slip");
  assert.equal(methodLabel("card"), "Card");
});

test("refundLimit never goes above what’s left", () => {
  assert.equal(refundLimit(order(), null), "13800.00");
  assert.equal(refundLimit(order(), "a"), "6900.00");
  // line a refunded: the whole order is what is left, line a is 0, line b is its own total
  const afterLine = order({ status: "part_refunded", lines: [line("a", true), line("b")], refunds: [refund("r1", "a", "6900.00")] });
  assert.equal(refundLimit(afterLine, null), "6900.00");
  assert.equal(refundLimit(afterLine, "a"), "0.00");
  assert.equal(refundLimit(afterLine, "b"), "6900.00");
  // a whole-order refund: every limit is 0.00
  const afterWhole = order({ status: "refunded", lines: [line("a", true), line("b", true)], refunds: [refund("r1", null, "13800.00")] });
  assert.equal(refundLimit(afterWhole, null), "0.00");
  assert.equal(refundLimit(afterWhole, "a"), "0.00");
  assert.equal(refundLimit(afterWhole, "b"), "0.00");
  // even if the lines still say not refunded, a whole-order refund blocks everything
  const stale = order({ refunds: [refund("r1", null, "100.00")] });
  assert.equal(refundLimit(stale, null), "0.00");
  assert.equal(refundLimit(stale, "a"), "0.00");
});

test("partRefundWarning says a smaller amount still closes the line or order", () => {
  assert.equal(partRefundWarning("a", "6900.00", "6900.00"), null);
  assert.equal(partRefundWarning("a", "6,900", "6900.00"), null);
  assert.equal(partRefundWarning(null, "13800", "13800.00"), null);
  assert.match(partRefundWarning("a", "100", "6900.00") ?? "", /^This is less than the line’s price, but it still closes the line/);
  assert.match(partRefundWarning(null, "100.50", "13800.00") ?? "", /^This is less than what’s left, but it still closes the order/);
  assert.equal(partRefundWarning("a", "", "6900.00"), null);
  assert.equal(partRefundWarning("a", "abc", "6900.00"), null);
  assert.equal(partRefundWarning("a", "0", "6900.00"), null);
  assert.equal(partRefundWarning("a", "7000", "6900.00"), null);
});

test("refundLimit is the smaller of a line and what’s left, in cents", () => {
  // a part refund on line a (LKR 0.10 of it) leaves 13799.90 for the whole order; line b is still capped at its own total
  const small = order({ status: "part_refunded", lines: [line("a", true), line("b")], refunds: [refund("r1", "a", "0.10")] });
  assert.equal(refundLimit(small, null), "13799.90");
  assert.equal(refundLimit(small, "b"), "6900.00");
  // when little is left, the line limit drops to what is left
  const little = order({ status: "part_refunded", total: "100.00", lines: [line("a", false, "100.00"), line("b", true, "0.00")], refunds: [refund("r1", "b", "99.90")] });
  assert.equal(refundLimit(little, "a"), "0.10");
  assert.equal(refundLimit(little, null), "0.10");
  // 0.1 + 0.2 style sums stay exact
  const sums = order({ total: "0.30", lines: [line("a", true, "0.10"), line("b", true, "0.20"), line("c", false, "0.30")], refunds: [refund("r1", "a", "0.10"), refund("r2", "b", "0.20")] });
  assert.equal(refundLimit(sums, null), "0.00");
  assert.equal(refundLimit(sums, "c"), "0.00");
});

test("refundLimit is 0.00 for an order that is not paid, and for an unknown line", () => {
  assert.equal(refundLimit(order({ status: "awaiting_payment" }), null), "0.00");
  assert.equal(refundLimit(order({ status: "cancelled" }), "a"), "0.00");
  assert.equal(refundLimit(order(), "zzz"), "0.00");
});

test("refundableLines leaves out refunded lines", () => {
  assert.deepEqual(refundableLines(order()).map((item) => item.id), ["a", "b"]);
  const afterLine = order({ lines: [line("a", true), line("b")], refunds: [refund("r1", "a", "6900.00")] });
  assert.deepEqual(refundableLines(afterLine).map((item) => item.id), ["b"]);
  // refunded by a refund row even when the line flag is missing or false
  const byRow = order({ lines: [line("a"), line("b")], refunds: [refund("r1", "a", "6900.00")] });
  assert.deepEqual(refundableLines(byRow).map((item) => item.id), ["b"]);
  const afterWhole = order({ lines: [line("a"), line("b")], refunds: [refund("r1", null, "13800.00")] });
  assert.deepEqual(refundableLines(afterWhole), []);
  assert.deepEqual(refundableLines(order({ status: "refunded" })), []);
});

test("refundProblem", () => {
  assert.equal(refundProblem("7000", "6900.00"), "Refund at most LKR 6,900.00.");
  assert.equal(refundProblem("6900.01", "6900.00"), "Refund at most LKR 6,900.00.");
  assert.equal(refundProblem("0", "6900.00"), "Enter an amount more than 0.");
  assert.equal(refundProblem("", "6900.00"), "Enter an amount.");
  assert.equal(refundProblem("6900.555", "6900.00"), "Enter an amount like 6900 or 6900.50.");
  assert.equal(refundProblem("1e3", "6900.00"), "Enter an amount like 6900 or 6900.50.");
  assert.equal(refundProblem("6900", "6900.00"), null);
  assert.equal(refundProblem("6,900.00", "6900.00"), null);
  assert.equal(refundProblem("0.01", "6900.00"), null);
  assert.equal(refundProblem("1", "0.00"), "Refund at most LKR 0.00.");
});

test("refundSignature includes the order, line, amount, reason and card company number", () => {
  const base = refundSignature("o1", "a", "6900.00", "Wrong item", "");
  assert.equal(base, "o1|a|6900.00|Wrong item|");
  assert.equal(refundSignature("o1", null, "6900.00", "Wrong item", "R-1"), "o1||6900.00|Wrong item|R-1");
  assert.notEqual(refundSignature("o2", "a", "6900.00", "Wrong item", ""), base);
  assert.notEqual(refundSignature("o1", "b", "6900.00", "Wrong item", ""), base);
  assert.notEqual(refundSignature("o1", "a", "6900.01", "Wrong item", ""), base);
  assert.notEqual(refundSignature("o1", "a", "6900.00", "Other", ""), base);
  assert.notEqual(refundSignature("o1", "a", "6900.00", "Wrong item", "R-1"), base);
});

test("slipSummary", () => {
  const slip = { packageName: "Pro credits" };
  const full = order({ lines: [line("a", false, "6900.00", "Pro credits", 1), line("b", false, "6900.00", "Licence", 1)] });
  assert.equal(slipSummary(slip, full), "Pro credits × 1, Licence × 1");
  assert.equal(slipSummary(slip, null), "Pro credits");
  assert.equal(slipSummary({ packageName: "Old pack" }, null), "Old pack");
  assert.equal(slipSummary(slip, order({ lines: [] })), "Pro credits");
});

test("refundErrorWords", () => {
  assert.equal(refundErrorWords.order_not_refundable, "Only a paid order that isn’t fully refunded can be refunded.");
  assert.equal(refundErrorWords.already_refunded, "That line is already refunded.");
  assert.ok(refundErrorWords.idempotency_conflict);
});

test("bank slip filter defaults to pending and the list address leaves out nothing it needs", () => {
  assert.equal(bankSlipFilter(null), "pending");
  assert.equal(bankSlipFilter("approved"), "approved");
  assert.equal(bankSlipFilter("all"), "all");
  assert.equal(bankSlipFilter("nonsense"), "pending");
  assert.equal(bankSlipsPath("pending", 2), "/admin/top-ups/?status=pending&page=2");
  assert.equal(bankSlipsPath("all", 1), "/admin/top-ups/?status=all&page=1");
});

test("orders and card payments addresses", () => {
  assert.equal(orderStatusFilter(null), "all");
  assert.equal(orderStatusFilter("part_refunded"), "part_refunded");
  assert.equal(orderStatusFilter("nonsense"), "all");
  assert.equal(ordersPath("all", "", 1), "/admin/orders/?page=1");
  assert.equal(ordersPath("paid", "", 3), "/admin/orders/?page=3&status=paid");
  const id = "0b8f3c1e-5d6a-4f7e-9a10-2c3d4e5f6a7b";
  assert.equal(ordersPath("all", id, 1), `/admin/orders/?page=1&customer=${id}`);
  assert.equal(ordersPath("all", "not an id", 1), "/admin/orders/?page=1");
  assert.equal(cardPaymentsPath("all", 1), "/admin/card-payments/?page=1");
  assert.equal(cardPaymentsPath("failed", 2), "/admin/card-payments/?page=2&status=failed");
});

test("approval and refund words", () => {
  assert.equal(approvalDoneWords({ orderId: "o1", credits: 500 }), "Approved. The order is paid and its credits and licences are added.");
  assert.equal(approvalDoneWords({ orderId: null, credits: 1 }), "Approved. 1 credit is added.");
  assert.equal(approvalDoneWords({ orderId: null, credits: 500 }), "Approved. 500 credits are added.");
  assert.equal(rejectionDoneWords({ orderId: "o1" }), "Bank slip rejected. The order is cancelled.");
  assert.equal(rejectionDoneWords({ orderId: null }), "Bank slip rejected.");
  assert.equal(refundDoneWords({ creditsTakenBack: 500, licenceEnded: false }), "Refund recorded. 500 credits taken back.");
  assert.equal(refundDoneWords({ creditsTakenBack: 1, licenceEnded: true }), "Refund recorded. 1 credit taken back. The licence ended.");
  assert.equal(refundDoneWords({ creditsTakenBack: 0, licenceEnded: false }), "Refund recorded. 0 credits taken back.");
});
