import assert from "node:assert/strict";
import { test } from "node:test";
import { actionLabel, actionValues, actorRoleLabel, auditPath } from "./audit-words.ts";

test("actorRoleLabel names staff roles and customers, in any case", () => {
  assert.equal(actorRoleLabel("OWNER"), "Owner");
  assert.equal(actorRoleLabel("support"), "Support");
  assert.equal(actorRoleLabel("CUSTOMER"), "Customer");
  assert.equal(actorRoleLabel("Customer"), "Customer");
  assert.equal(actorRoleLabel(""), "—");
  assert.equal(actorRoleLabel(null), "—");
  assert.equal(actorRoleLabel("system"), "—");
});

test("actionLabel names every action", () => {
  const expected: Record<string, string> = {
    TOPUP_APPROVED: "Bank slip approved",
    TOPUP_REJECTED: "Bank slip rejected",
    LOGIN_FAILED: "Sign-in failed",
    USER_SUSPENDED: "Customer suspended",
    PRICE_CHANGED: "Price changed",
    ADMIN_VIEWED_IMAGE: "Staff opened a private image",
    PASSWORD_RESET: "Password reset",
    PASSWORD_CHANGED: "Password changed",
    STAFF_ADDED: "Staff added",
    STAFF_ROLE_CHANGED: "Staff role changed",
    STAFF_SUSPENDED: "Staff suspended",
    STAFF_REACTIVATED: "Staff reactivated",
    STAFF_TWO_STEP_RESET: "Staff two-step reset",
    CUSTOMER_REACTIVATED: "Customer reactivated",
    CREDITS_ADJUSTED: "Credits added or removed",
    ORDER_REFUNDED: "Refund made",
    LICENCE_PLACE_FREED: "Licence place freed",
    LICENCE_GIVEN: "Free licence given",
    COMPUTER_BLOCKED: "Computer blocked",
    COMPUTER_UNBLOCKED: "Computer unblocked",
    APP_SESSION_REVOKED: "App sign-in ended",
    LICENCE_ISSUED: "Licence issued to a device",
    OFFLINE_SETTLED: "Offline credits settled",
    DEVICE_KEY_REPLACED: "Device key replaced",
    RELEASE_PUBLISHED: "Release published",
    RELEASE_WITHDRAWN: "Release withdrawn",
    MINIMUM_VERSION_SET: "Oldest version changed",
    NOTICE_CHANGED: "Notice changed",
    TWO_STEP_FAILED: "Two-step sign-in failed",
  };
  assert.equal(Object.keys(expected).length, 29);
  for (const [action, label] of Object.entries(expected)) assert.equal(actionLabel(action), label, action);
  assert.deepEqual([...actionValues].sort(), Object.keys(expected).sort());
});

test("actionLabel spaces out an unknown action in sentence case", () => {
  assert.equal(actionLabel("SOMETHING_NEW_HAPPENED"), "Something new happened");
  assert.equal(actionLabel(""), "—");
});

test("auditPath leaves out empty filters", () => {
  assert.equal(auditPath({ action: "", actor: "", from: "", to: "", page: 1 }), "/admin/audit/?page=1");
  assert.equal(
    auditPath({ action: "PRICE_CHANGED", actor: "abc", from: "2026-12-01", to: "2026-12-20", page: 3 }),
    "/admin/audit/?page=3&action=PRICE_CHANGED&actor=abc&from=2026-12-01&to=2026-12-20",
  );
  assert.equal(auditPath({ action: "", actor: "", from: "", to: "2026-12-20", page: 2 }), "/admin/audit/?page=2&to=2026-12-20");
});
