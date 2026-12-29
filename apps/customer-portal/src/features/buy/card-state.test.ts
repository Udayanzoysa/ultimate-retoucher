import assert from "node:assert/strict";
import test from "node:test";
import type { Order } from "./buy-data.ts";
import { cancelDialogWords, cancelHidden, cardState, cardWords } from "./card-state.ts";

const started = "2026-12-19T10:00:00.000Z";
const t0 = Date.parse(started);
const order = (cardPayment: Order["cardPayment"], method: Order["method"] = "card") => ({ method, cardPayment });

test("no card try: the Pay by card panel as before", () => {
  assert.deepEqual(cardState(order(null), t0, null), { kind: "pay" });
});

test("a started try is watched for 60 seconds from when the page first saw it", () => {
  const o = order({ status: "started", startedAt: started });
  assert.deepEqual(cardState(o, t0, null), { kind: "watching" });
  assert.deepEqual(cardState(o, t0 + 59_999, t0), { kind: "watching" });
  assert.deepEqual(cardState(o, t0 + 60_000, t0), { kind: "stale" });
  assert.deepEqual(cardState(o, t0 + 600_000, t0), { kind: "stale" });
});

test("a failed try turns Pay by card back on at once", () => {
  assert.deepEqual(cardState(order({ status: "failed", startedAt: started }), t0, t0), { kind: "failed" });
  assert.deepEqual(cardState(order({ status: "failed", startedAt: started }), t0, null), { kind: "failed" });
});

test("a paid or refunded latest try does not hold the page", () => {
  assert.deepEqual(cardState(order({ status: "paid", startedAt: started }), t0, null), { kind: "pay" });
  assert.deepEqual(cardState(order({ status: "refunded", startedAt: started }), t0, null), { kind: "pay" });
});

test("the words for each state", () => {
  assert.equal(cardWords({ kind: "pay" }), null);
  assert.equal(cardWords({ kind: "watching" }), "Waiting for the card company…");
  assert.equal(cardWords({ kind: "stale" }), "We haven’t heard from the card company yet. If money left your account, wait a few minutes before you pay again.");
  assert.equal(cardWords({ kind: "failed" }), "That card payment didn’t go through. You can try again.");
});

test("Cancel is hidden for 30 minutes after a card try started", () => {
  const o = order({ status: "started", startedAt: started });
  const min = 60_000;
  assert.equal(cancelHidden(o, t0), true);
  assert.equal(cancelHidden(o, t0 + 30 * min - 1), true);
  assert.equal(cancelHidden(o, t0 + 30 * min), false);
  assert.equal(cancelHidden(o, t0 + 90 * min), false);
});

test("Cancel stays when there is no try or the try is not started", () => {
  assert.equal(cancelHidden(order(null), t0), false);
  assert.equal(cancelHidden(order({ status: "failed", startedAt: started }), t0), false);
  assert.equal(cancelHidden(order({ status: "paid", startedAt: started }), t0), false);
});

test("the cancel dialog promises a refund on a card order with a try, and keeps today’s words otherwise", () => {
  assert.equal(cancelDialogWords(order({ status: "failed", startedAt: started })), "If a card payment for this order still goes through, we refund it. You can place a new order any time.");
  assert.equal(cancelDialogWords(order(null)), "No money is taken. You can place a new order any time.");
  assert.equal(cancelDialogWords(order(null, "bank_slip")), "No money is taken. You can place a new order any time.");
});
