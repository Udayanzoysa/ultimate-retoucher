import assert from "node:assert/strict";
import { test } from "node:test";
import { grantEnd, grantSourceLabel, grantState, parseEndDay, planAction, planLabel } from "./plan-words.ts";

const now = new Date("2026-12-27T06:00:00Z");
const grant = (over: Partial<{ startsAt: string; endsAt: string | null; revokedAt: string | null }>) =>
  ({ startsAt: "2026-12-01T00:00:00Z", endsAt: null, revokedAt: null, ...over });

test("the plan is written Free or Pro", () => {
  assert.equal(planLabel("free"), "Free");
  assert.equal(planLabel("pro"), "Pro");
});

test("only the owner gets a plan button, the one that fits the plan", () => {
  assert.equal(planAction("owner", "free"), "give");
  assert.equal(planAction("owner", "pro"), "end");
  assert.equal(planAction("support", "free"), null);
  assert.equal(planAction("support", "pro"), null);
  assert.equal(planAction("finance", "pro"), null);
});

test("a grant says whether it counts now", () => {
  assert.equal(grantState(grant({}), now), "Active");
  assert.equal(grantState(grant({ endsAt: "2027-01-01T00:00:00Z" }), now), "Active");
  assert.equal(grantState(grant({ endsAt: "2026-12-20T00:00:00Z" }), now), "Ended");
  assert.equal(grantState(grant({ startsAt: "2027-02-01T00:00:00Z" }), now), "Starts later");
  assert.equal(grantState(grant({ revokedAt: "2026-12-05T00:00:00Z" }), now), "Ended by staff");
});

test("the end of a grant and where it came from", () => {
  assert.equal(grantEnd(grant({})), "No end date");
  assert.equal(grantEnd(grant({ endsAt: "2027-01-01T06:30:00Z" })), "1 Jan 2027, 12:00");
  assert.equal(grantEnd(grant({ endsAt: "2027-01-01T06:30:00Z", revokedAt: "2026-12-05T00:00:00Z" })), "5 Dec 2026, 05:30");
  assert.equal(grantSourceLabel("staff"), "Staff");
  assert.equal(grantSourceLabel("order"), "Order");
  assert.equal(grantSourceLabel("seed"), "Set up");
});

test("an end day is optional and means the end of that Sri Lanka day", () => {
  assert.deepEqual(parseEndDay("", now), { endsAt: null });
  assert.deepEqual(parseEndDay("2027-01-31", now), { endsAt: "2027-01-31T23:59:59+05:30" });
  assert.deepEqual(parseEndDay("2026-12-27", now), { endsAt: "2026-12-27T23:59:59+05:30" });
  assert.deepEqual(parseEndDay("2026-12-26", now), { problem: "The end date must be today or later." });
  assert.deepEqual(parseEndDay("2027-02-30", now), { problem: "Choose a real end date, or leave it empty." });
});
