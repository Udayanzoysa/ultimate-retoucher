import assert from "node:assert/strict";
import { test } from "node:test";
import { signInEndedWords } from "../../components/auth-ended.ts";
import { cleanCode, codeInputLimit, verifyErrorWords, verifyPath } from "./verify-words.ts";

test("cleanCode keeps six digits", () => {
  assert.equal(cleanCode(" 12 34-56 7"), "123456");
  assert.equal(cleanCode("abc"), "");
});

test("verifyErrorWords explains each code", () => {
  assert.equal(verifyErrorWords("invalid_code"), "That code is not right. Check the email and try again.");
  assert.equal(verifyErrorWords("code_expired"), "That code has expired. Send a new code.");
  assert.equal(verifyErrorWords("throttled"), "Please wait a minute before you ask for another code.");
  assert.equal(verifyErrorWords("validation_error"), "Enter the 6-digit code from the email.");
  assert.equal(verifyErrorWords("something_else"), "We could not do that. Please try again.");
});

test("a code that is sent after the sign-in has ended is not called wrong", () => {
  assert.equal(verifyErrorWords("not_authenticated"), signInEndedWords);
});

test("verifyPath keeps where the customer was going", () => {
  assert.equal(verifyPath("/buy?item=1"), "/verify-email?next=%2Fbuy%3Fitem%3D1");
  assert.equal(verifyPath(null), "/verify-email");
});

test("cleanCode pulls the code out of a long pasted sentence", () => {
  assert.equal(cleanCode("Your code is 123456"), "123456");
  assert.equal(cleanCode("Hello! Your Ultimate Retoucher verification code is 4 8 1 5 9 2. It expires in 15 minutes."), "481592");
});

test("the code box lets a pasted sentence in whole, so cleanCode can find the digits", () => {
  const pasted = "Hello! Your Ultimate Retoucher verification code is 4 8 1 5 9 2. It expires in 15 minutes.";
  assert.ok(codeInputLimit >= pasted.length);
});
