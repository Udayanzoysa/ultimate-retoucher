import assert from "node:assert/strict";
import { test } from "node:test";
import { actionDone, customerActions, customersPath, statusFilter } from "./customer-words.ts";

test("customersPath trims the search and leaves out empty values", () => {
  assert.equal(customersPath({ search: " ana ", status: "suspended", page: 2 }), "/admin/customers/?page=2&search=ana&status=suspended");
  assert.equal(customersPath({ search: "  ", status: "all", page: 1 }), "/admin/customers/?page=1");
  assert.equal(customersPath({ search: "a b&c", status: "active", page: 3 }), "/admin/customers/?page=3&search=a%20b%26c&status=active");
});

test("statusFilter accepts only the known words", () => {
  assert.equal(statusFilter("active"), "active");
  assert.equal(statusFilter("suspended"), "suspended");
  assert.equal(statusFilter("all"), "all");
  assert.equal(statusFilter("nonsense"), "all");
  assert.equal(statusFilter(null), "all");
});

test("customerActions follow the role and the status", () => {
  assert.deepEqual(customerActions("owner", "active"), ["suspend", "freeLicence"]);
  assert.deepEqual(customerActions("owner", "suspended"), ["reactivate", "freeLicence"]);
  assert.deepEqual(customerActions("support", "active"), ["suspend"]);
  assert.deepEqual(customerActions("support", "suspended"), ["reactivate"]);
  assert.deepEqual(customerActions("finance", "active"), []);
  assert.deepEqual(customerActions("finance", "suspended"), []);
});

test("actionDone has the words shown after each change", () => {
  assert.equal(actionDone.suspend, "Account suspended.");
  assert.equal(actionDone.reactivate, "Account reactivated.");
  assert.equal(actionDone.freeLicence, "Free licence given.");
});
