import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import { endIfSignedOut, errorWords, fieldError, isNoAccess, isNotFound, isSignedOut } from "./api-errors.ts";

test("isSignedOut treats not_authenticated and two_step_required as signed out", () => {
  assert.equal(isSignedOut(new ApiError(403, "not_authenticated", "x")), true);
  assert.equal(isSignedOut(new ApiError(403, "two_step_required", "x")), true);
  assert.equal(isSignedOut(new ApiError(403, "permission_denied", "x")), false);
  assert.equal(isSignedOut(new ApiError(401, "invalid_code", "x")), false);
  assert.equal(isSignedOut(new Error("x")), false);
  assert.equal(isSignedOut(null), false);
});

test("isNoAccess", () => {
  assert.equal(isNoAccess(new ApiError(403, "permission_denied", "x")), true);
  assert.equal(isNoAccess(new ApiError(403, "not_authenticated", "x")), false);
  assert.equal(isNoAccess(new ApiError(404, "permission_denied", "x")), false);
  assert.equal(isNoAccess(new Error("x")), false);
});

test("errorWords", () => {
  assert.equal(errorWords(new ApiError(409, "conflict", "Server words"), { conflict: "Already done." }), "Already done.");
  assert.equal(errorWords(new ApiError(400, "validation_error", "Invalid", { reason: ["Too long.", "Other."] })), "Too long.");
  assert.equal(errorWords(new ApiError(400, "validation_error", "Invalid", { reason: "Required." })), "Required.");
  assert.equal(errorWords(new ApiError(400, "validation_error", "Invalid")), "Invalid");
  assert.equal(errorWords(new ApiError(0, "network_error", "x")), "Can’t reach the server. Check your connection and try again.");
  assert.equal(errorWords(new ApiError(429, "throttled", "x")), "Too many tries. Wait a minute and try again.");
  assert.equal(errorWords(new ApiError(404, "not_found", "Not found.")), "This item no longer exists.");
  assert.equal(errorWords(new ApiError(404, "not_found", "Not found."), { not_found: "Already free." }), "Already free.");
  assert.equal(errorWords(new ApiError(500, "server_error", "Broke")), "Broke");
  assert.equal(errorWords(new Error("x")), "Something went wrong. Try again.");
  assert.equal(errorWords("x"), "Something went wrong. Try again.");
});

test("isNotFound", () => {
  assert.equal(isNotFound(new ApiError(404, "not_found", "x")), true);
  assert.equal(isNotFound(new ApiError(404, "other", "x")), true);
  assert.equal(isNotFound(new ApiError(500, "server_error", "x")), false);
  assert.equal(isNotFound(new Error("x")), false);
});

test("fieldError", () => {
  const error = new ApiError(400, "validation_error", "Invalid", { reason: ["First.", "Second."], note: "Plain." });
  assert.equal(fieldError(error, "reason"), "First.");
  assert.equal(fieldError(error, "note"), "Plain.");
  assert.equal(fieldError(error, "other"), null);
  assert.equal(fieldError(new Error("x"), "reason"), null);
});

test("endIfSignedOut ends the session only for a signed-out error", () => {
  let ended = 0;
  const expire = () => { ended += 1; };
  assert.equal(endIfSignedOut(new ApiError(403, "not_authenticated", "x"), expire), true);
  assert.equal(ended, 1);
  assert.equal(endIfSignedOut(new ApiError(403, "permission_denied", "x"), expire), false);
  assert.equal(endIfSignedOut(new Error("x"), undefined), false);
  assert.equal(endIfSignedOut(new ApiError(403, "two_step_required", "x"), undefined), false);
  assert.equal(ended, 1);
});

test("a vendor job id the vendor does not know shows the server's message", () => {
  const message = "Retouch4me Cloud does not know this job id.";
  assert.equal(errorWords(new ApiError(409, "provider_job_id_unknown", message)), message);
  assert.equal(isSignedOut(new ApiError(409, "provider_job_id_unknown", message)), false);
});

test("a refusal the console does not know by code is shown in the server’s words", () => {
  const attach = "Retouch4me Cloud says this job failed. Use Release if this is the right job.";
  assert.equal(errorWords(new ApiError(409, "provider_job_failed", attach)), attach);
  assert.equal(errorWords(new ApiError(409, "vendor_unreachable", "Retouch4me Cloud can’t be reached.")), "Retouch4me Cloud can’t be reached.");
  assert.equal(errorWords(new ApiError(409, "some_new_code", "Not now.")), "Not now.");
});
