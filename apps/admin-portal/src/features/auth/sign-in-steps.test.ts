import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import type { SessionUser } from "../../shared/contracts.ts";
import { cleanCode, cleanRecoveryCode, isActiveStaff, isRecoveryCodeComplete, recoveryCodesText, signInErrorWords } from "./sign-in-steps.ts";

const user = (role: SessionUser["role"], status: SessionUser["status"]): SessionUser =>
  ({ id: "1", fullName: "A", email: "a@example.test", role, emailVerified: true, status });

test("cleanCode keeps six digits", () => {
  assert.equal(cleanCode(" 123 456 7"), "123456");
  assert.equal(cleanCode("12a-34"), "1234");
  assert.equal(cleanCode(""), "");
});

test("cleanRecoveryCode gives the form the server stores: lowercase, one dash after four", () => {
  assert.equal(cleanRecoveryCode(" ABCD-EFGH "), "abcd-efgh");
  assert.equal(cleanRecoveryCode("abcdefgh"), "abcd-efgh");
  assert.equal(cleanRecoveryCode("abcd efgh"), "abcd-efgh");
  assert.equal(cleanRecoveryCode("  abcd - efgh \n"), "abcd-efgh");
  assert.equal(cleanRecoveryCode("Code: abcd-efgh."), "code-abcd");
  assert.equal(cleanRecoveryCode("abcd"), "abcd");
  assert.equal(cleanRecoveryCode("abcd-"), "abcd");
  assert.equal(cleanRecoveryCode("abcd-e"), "abcd-e");
  assert.equal(cleanRecoveryCode("a".repeat(30)), "aaaa-aaaa");
  assert.equal(cleanRecoveryCode(""), "");
});

test("isRecoveryCodeComplete wants the whole abcd-efgh form", () => {
  assert.equal(isRecoveryCodeComplete("abcd-efgh"), true);
  assert.equal(isRecoveryCodeComplete("abcd-efg"), false);
  assert.equal(isRecoveryCodeComplete("abcdefgh"), false);
  assert.equal(isRecoveryCodeComplete(""), false);
});

test("signInErrorWords gives plain lines and says when to restart", () => {
  const words = (code: string, message = "server words", status = 401) => signInErrorWords(new ApiError(status, code, message));
  assert.deepEqual(words("invalid_credentials"), { line: "The email or password is not right.", restart: false });
  assert.deepEqual(words("sign_in_expired"), { line: "This sign-in has expired. Start again with your password.", restart: true });
  assert.deepEqual(words("two_step_state", "Two-step is already set up. Enter a code instead.", 409), { line: "Your sign-in step ran out. Sign in again.", restart: true });
  assert.deepEqual(words("invalid_code"), { line: "That code is not right. Check your authenticator app and try again.", restart: false });
  assert.deepEqual(signInErrorWords(new ApiError(401, "invalid_code", "x"), true),
    { line: "That recovery code is not right, or it was already used. Check it and try again.", restart: false });
  assert.equal(signInErrorWords(new ApiError(401, "sign_in_expired", "x"), true).restart, true);
  assert.deepEqual(words("two_step_unavailable", "x", 503), { line: "Two-step sign-in isn’t working on the server. Contact the owner.", restart: false });
  assert.deepEqual(words("throttled", "x", 429), { line: "Too many tries. Wait a minute and try again.", restart: false });
  assert.equal(signInErrorWords(new Error("x")).restart, false);
});

test("recoveryCodesText lists each code on its own line", () => {
  const text = recoveryCodesText(["aaaa-bbbb", "cccc-dddd"], "owner@example.test");
  assert.equal(text, "Ultimate Retoucher Admin Console recovery codes for owner@example.test\nEach code works once.\n\naaaa-bbbb\ncccc-dddd\n");
});

test("isActiveStaff", () => {
  assert.equal(isActiveStaff(user("owner", "active")), true);
  assert.equal(isActiveStaff(user("support", "suspended")), false);
  assert.equal(isActiveStaff(user("customer", "active")), false);
  assert.equal(isActiveStaff(null), false);
  assert.equal(isActiveStaff(undefined), false);
});
