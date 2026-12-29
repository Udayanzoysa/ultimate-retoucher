import assert from "node:assert/strict";
import { test } from "node:test";
import { roleDescription, staffActions, staffErrorWords } from "./staff-words.ts";

const active = { id: "a", status: "active" as const };
const suspended = { id: "b", status: "suspended" as const };

test("staffActions offers nothing on your own row", () => {
  assert.deepEqual(staffActions("a", active), []);
  assert.deepEqual(staffActions("b", suspended), []);
});

test("staffActions for another member", () => {
  assert.deepEqual(staffActions("me", active), ["role", "suspend", "resetTwoStep"]);
  assert.deepEqual(staffActions("me", suspended), ["role", "reactivate", "resetTwoStep"]);
});

test("staffErrorWords", () => {
  assert.equal(staffErrorWords.own_role, "You can’t change your own role or suspend yourself.");
  assert.equal(staffErrorWords.last_owner, "There must always be one active owner. Make someone else an owner first.");
});

test("roleDescription", () => {
  assert.equal(roleDescription("owner"), "Everything, including prices, releases and staff.");
  assert.equal(roleDescription("finance"), "Payments, credits, reports, and prices to read.");
  assert.equal(roleDescription("support"), "Customers, licences and computers, notices and error reports.");
});
