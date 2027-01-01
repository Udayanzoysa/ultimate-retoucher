import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { approvedWords, buyErrorWords, buyIntroWords, checkedBeforeWords, failureWords, firstFieldError, isNotFound, isOrderId, orderStatusWords, proofProblem, rejectedWords } from "./buy-words.ts";

test("buyErrorWords explains price_changed", () =>
  assert.deepEqual(buyErrorWords("price_changed"), { line: "A price changed. Check the new total, then place the order again." }));
test("buyErrorWords for email_not_verified says what comes first and that nothing is lost", () => {
  const words = buyErrorWords("email_not_verified");
  assert.equal(words.verify, true);
  assert.equal(words.line, "Please confirm your email address first, then place your order. What you chose stays here.");
});
test("buyErrorWords for plan_required uses the cart words", () =>
  assert.equal(buyErrorWords("plan_required").line, "Extra credits need a plan. Add a plan pack, or buy a plan first."));
test("buyErrorWords for idempotency_conflict says the order may exist", () =>
  assert.equal(buyErrorWords("idempotency_conflict").line, "We couldn’t tell if your order was made. Check your orders before you place it again."));
test("buyErrorWords for card_payments_unavailable", () =>
  assert.equal(buyErrorWords("card_payments_unavailable").line, "Card payments aren’t available yet. Choose bank slip."));
test("buyErrorWords shows the server message for any other code", () => {
  assert.deepEqual(buyErrorWords("order_not_payable", "This order can’t be paid."), { line: "This order can’t be paid." });
  assert.equal(buyErrorWords("whatever").line, "We could not complete this. Please try again.");
});
test("orderStatusWords", () => {
  assert.equal(orderStatusWords("awaiting_payment"), "Waiting for payment");
  assert.equal(orderStatusWords("paid"), "Paid");
  assert.equal(orderStatusWords("cancelled"), "Cancelled");
  assert.equal(orderStatusWords("refunded"), "Refunded");
  assert.equal(orderStatusWords("part_refunded"), "Partly refunded");
  assert.equal(orderStatusWords("odd_new_status"), "Odd new status");
});
test("proofProblem", () => {
  const mb = 1024 * 1024;
  assert.equal(proofProblem({ size: 6 * mb, type: "image/png" }), "The file is larger than 5 MB.");
  assert.equal(proofProblem({ size: 1000, type: "image/gif" }), "Use a JPG or PNG file.");
  assert.equal(proofProblem({ size: 1000, type: "application/pdf" }), "Use a JPG or PNG file.");
  assert.equal(proofProblem({ size: 0, type: "image/png" }), "The file is empty.");
  assert.equal(proofProblem({ size: 5 * mb, type: "image/png" }), null);
  assert.equal(proofProblem({ size: 1000, type: "image/jpeg" }), null);
  assert.equal(proofProblem({ size: 1000, type: "image/png" }), null);
});

test("isNotFound is true only for the not_found error code", () => {
  assert.equal(isNotFound(Object.assign(new Error("Not found."), { status: 404, code: "not_found" })), true);
  assert.equal(isNotFound(Object.assign(new Error("Slow down."), { status: 429, code: "throttled" })), false);
  assert.equal(isNotFound(new Error("not_found")), false);
  assert.equal(isNotFound(null), false);
  assert.equal(isNotFound("not_found"), false);
});

test("isOrderId accepts only a UUID", () => {
  assert.equal(isOrderId("3f2b8c1e-5d4a-4b7e-9a10-0c2d3e4f5a6b"), true);
  assert.equal(isOrderId("3F2B8C1E-5D4A-4B7E-9A10-0C2D3E4F5A6B"), true);
  for (const bad of ["", "abc", "../credits", "3f2b8c1e-5d4a-4b7e-9a10-0c2d3e4f5a6b/cancel", "3f2b8c1e5d4a4b7e9a100c2d3e4f5a6b", "3f2b8c1e-5d4a-4b7e-9a10-0c2d3e4f5a6b\n", "%2e%2e"]) assert.equal(isOrderId(bad), false, bad);
});

test("card_payments_unavailable on an order says to cancel and place a new one with bank slip", () => {
  assert.equal(buyErrorWords("card_payments_unavailable", undefined, "order").line, "Card payments aren’t available right now. Cancel this order and place a new one with bank slip.");
  assert.equal(buyErrorWords("card_payments_unavailable").line, "Card payments aren’t available yet. Choose bank slip.");
});

test("firstFieldError finds the first text the server sent", () => {
  assert.equal(firstFieldError({ proof: ["Upload a real JPG or PNG."] }), "Upload a real JPG or PNG.");
  assert.equal(firstFieldError({ lines: ["Choose products that are on sale."], other: ["x"] }), "Choose products that are on sale.");
  assert.equal(firstFieldError({ lines: [{ code: ["Unknown product."] }] }), "Unknown product.");
  assert.equal(firstFieldError({ a: "Plain text." }), "Plain text.");
  assert.equal(firstFieldError({}), null);
  assert.equal(firstFieldError(undefined), null);
  assert.equal(firstFieldError({ a: [] , b: [""] }), null);
});

test("failureWords shows the server’s field text on validation_error and reloads products for a lines error", () => {
  assert.deepEqual(
    failureWords({ code: "validation_error", message: "Check the submitted fields.", fieldErrors: { lines: ["Choose products that are on sale."] } }),
    { line: "Choose products that are on sale.", reloadProducts: true },
  );
  assert.deepEqual(
    failureWords({ code: "validation_error", message: "Check the submitted fields.", fieldErrors: { proof: ["Upload a real JPG or PNG."] } }),
    { line: "Upload a real JPG or PNG.", reloadProducts: false },
  );
  assert.deepEqual(failureWords({ code: "validation_error", message: "Check the submitted fields." }), { line: "Check the submitted fields.", reloadProducts: false });
  assert.deepEqual(failureWords({ code: "validation_error", message: "", fieldErrors: {} }), { line: "Check the submitted fields.", reloadProducts: false });
  assert.deepEqual(failureWords({ code: "price_changed", message: "x" }), { line: "A price changed. Check the new total, then place the order again.", reloadProducts: false });
  assert.equal(failureWords({ code: "card_payments_unavailable", message: "x" }, "order").line, "Card payments aren’t available right now. Cancel this order and place a new one with bank slip.");
});

const credits = { kind: "credit_pack" as const, credits: 50 };
const licence = { kind: "licence" as const, credits: 0 };

test("approvedWords and checkedBeforeWords follow what the order holds", () => {
  assert.equal(approvedWords([credits]), "Credits are added when it’s approved.");
  assert.equal(approvedWords([licence]), "Your licence is added when it’s approved.");
  assert.equal(approvedWords([licence, credits]), "Your licence and credits are added when it’s approved.");
  assert.equal(approvedWords([]), "Credits are added when it’s approved.");
  assert.equal(checkedBeforeWords([credits]), "We check it before credits are added.");
  assert.equal(checkedBeforeWords([licence]), "We check it before your licence is added.");
  assert.equal(checkedBeforeWords([licence, credits]), "We check it before your licence and credits are added.");
});

test("rejectedWords adds a full stop only when the staff note has none", () => {
  assert.equal(rejectedWords("Wrong amount"), "Not approved: Wrong amount. Place a new order.");
  assert.equal(rejectedWords("Wrong amount."), "Not approved: Wrong amount. Place a new order.");
  assert.equal(rejectedWords("Is that your slip?"), "Not approved: Is that your slip? Place a new order.");
  assert.equal(rejectedWords("Blurry!"), "Not approved: Blurry! Place a new order.");
  assert.equal(rejectedWords("  "), "Not approved. Place a new order.");
  assert.equal(rejectedWords(" Too dark. "), "Not approved: Too dark. Place a new order.");
});

test("the buy page names only the ways to pay that are open", () => {
  assert.equal(buyIntroWords({ card: true }), "Choose what you need, then pay by card or bank slip.");
  assert.equal(buyIntroWords({ card: false }), "Choose what you need, then pay by bank slip.");
  assert.equal(buyIntroWords(undefined), "Choose what you need, then pay."); // the server has not answered yet
});

// Only the server knows whether cards are taken, and only the buy page and an order ask it.
test("no page outside the buy pages promises payment by card", () => {
  const src = join(import.meta.dirname, "..", "..");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).map((name) => name.replaceAll("\\", "/"))
    .filter((name) => /\.tsx?$/.test(name) && !name.endsWith(".test.ts") && !name.startsWith("features/buy/"));
  assert.ok(files.includes("app/help/page.tsx") && files.includes("features/credits/credits.tsx") && files.includes("features/marketing/subpages-data.ts"));
  const promises = /\b(by|with|your|credit|debit|bank) cards?\b(?!-)|\bcard (or|and|payments?)\b|\b(visa|mastercard)\b/i;
  assert.deepEqual(files.filter((name) => promises.test(readFileSync(join(src, name), "utf8"))), []);
});

// A customer without a confirmed address must read why, and must not lose what was chosen.
test("the buy page stays when the address is not confirmed yet, and leads to the code page and back", () => {
  const page = readFileSync(join(import.meta.dirname, "buy.tsx"), "utf8");
  assert.deepEqual([...page.matchAll(/router\.\w+\([^\n]*/g)].map(([call]) => call.trim()), ["router.push(`/orders/${order.id}`);"]);
  assert.match(page, /\{verify\}\{" "\}<Link className="text-link" href=\{verifyPath\("\/buy"\)\}>Enter code<\/Link>/);
  assert.ok(page.indexOf('{verify}{" "}') > page.indexOf('"Place order"'), "under the button");
});

test("the buy page brings the kept order back, and never makes a second one of it", () => {
  const page = readFileSync(join(import.meta.dirname, "buy.tsx"), "utf8");
  assert.match(page, /setCart\(kept\.cart\);\s+setMethod\(kept\.method\);/);
  assert.match(page, /key\.current = null;\s+setVerify\(words\.line\);/, "no order was made, so it is kept for the way to the code page and back");
  assert.match(page, /keyAfterFailure\(failure\.code, sent === earlier\)/, "an order that was sent before may exist");
});

test("the buy page does not keep what may be an order already: after a reload it would be a second one", () => {
  const page = readFileSync(join(import.meta.dirname, "buy.tsx"), "utf8");
  assert.match(page, /if \(pending \|\| mayExist \|\| key\.current\?\.signature === cartSignature\(cart, chosen\)\) forgetOrder\(orderStorage, user\.id\);\s+else keepOrder\(/);
  assert.equal(page.match(/keepOrder\(orderStorage/g)?.length, 1);
  assert.match(page, /description=\{buyIntroWords\(methods\.data\)\}/, "the way to pay is the server’s to say");
});
