import assert from "node:assert/strict";
import { test } from "node:test";
import { overviewCards, overviewPanels } from "./overview-words.ts";

const stats = {
  salesToday: { amount: "6900.5", currency: "LKR" },
  creditsUsedToday: 12,
  activeComputers7d: 3,
  bankSlipsWaiting: 2,
  customers: 1500,
  pendingTopUps: 2,
  queuedJobs: 0,
  processingJobs: 0,
  reviewJobs: 4,
};
const byLabel = (role: "owner" | "finance" | "support") =>
  Object.fromEntries(overviewCards(stats, role).map((card) => [card.label, card]));

test("overviewCards shows the numbers in words", () => {
  const cards = overviewCards(stats, "owner");
  assert.deepEqual(cards.map((card) => [card.label, card.value]), [
    ["Sales today", "LKR 6,900.50"],
    ["Credits used today", "12"],
    ["Active computers (7 days)", "3"],
    ["Bank slips waiting", "2"],
    ["Customers", "1,500"],
    ["Needs review", "4"],
  ]);
});

test("credits used today carry Simulated billing only while the server says so", () => {
  const notes = (billingSimulated?: boolean) =>
    overviewCards({ ...stats, billingSimulated }, "owner").filter((card) => card.note).map((card) => [card.label, card.note]);
  assert.deepEqual(notes(true), [["Credits used today", "Simulated billing"]]);
  assert.deepEqual(notes(false), []);
  assert.deepEqual(notes(), []);
});

test("the Needs review count is for the roles that see jobs", () => {
  assert.equal(byLabel("owner")["Needs review"].to, "/jobs?status=needs_review");
  assert.equal(byLabel("support")["Needs review"].to, "/jobs?status=needs_review");
  assert.equal(byLabel("finance")["Needs review"], undefined);
});

test("overviewCards links only to pages the role can open", () => {
  const owner = byLabel("owner");
  assert.equal(owner["Sales today"].to, "/reports");
  assert.equal(owner["Credits used today"].to, "/credits");
  assert.equal(owner["Active computers (7 days)"].to, "/licences");
  assert.equal(owner["Bank slips waiting"].to, "/payments/bank-slips?status=pending");
  assert.equal(owner["Customers"].to, "/customers");

  const finance = byLabel("finance");
  assert.equal(finance["Sales today"].to, "/reports");
  assert.equal(finance["Bank slips waiting"].to, "/payments/bank-slips?status=pending");
  assert.equal(finance["Active computers (7 days)"].to, null);

  const support = byLabel("support");
  assert.equal(support["Sales today"].to, null);
  assert.equal(support["Credits used today"].to, null);
  assert.equal(support["Bank slips waiting"].to, null);
  assert.equal(support["Active computers (7 days)"].to, "/licences");
  assert.equal(support["Customers"].to, "/customers");
});

test("overviewPanels follow the role", () => {
  assert.deepEqual(overviewPanels("owner"), ["bankSlips", "errorReports", "jobs"]);
  assert.deepEqual(overviewPanels("finance"), ["bankSlips"]);
  assert.deepEqual(overviewPanels("support"), ["errorReports", "jobs"]);
});
