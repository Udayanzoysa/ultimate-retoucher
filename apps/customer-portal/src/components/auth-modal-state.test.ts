import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  authRedirectPath,
  clearAuthQuery,
  closesOnNavigation,
  parseAuthQuery,
  passwordStrengthHint,
  passwordStrengthScore,
  readApiFieldErrors,
} from "./auth-modal-state.ts";

const ORIGIN = "https://ultimateretoucher.com";

test("parseAuthQuery maps sign-in, register, and forgot aliases with safe next", () => {
  assert.deepEqual(parseAuthQuery("?auth=signin", ORIGIN), { mode: "signin", next: null });
  assert.deepEqual(parseAuthQuery("?auth=login&next=%2Fcredits", ORIGIN), {
    mode: "signin",
    next: "/credits",
  });
  assert.deepEqual(parseAuthQuery("?auth=register&next=%2Fworkspace", ORIGIN), {
    mode: "register",
    next: "/workspace",
  });
  assert.deepEqual(parseAuthQuery("?auth=signup", ORIGIN), { mode: "register", next: null });
  assert.deepEqual(parseAuthQuery("?auth=forgot", ORIGIN), { mode: "forgot", next: null });
  assert.equal(parseAuthQuery("", ORIGIN), null);
  assert.equal(parseAuthQuery("?auth=unknown", ORIGIN), null);
});

test("parseAuthQuery blocks external open redirects in next", () => {
  assert.deepEqual(parseAuthQuery("?auth=signin&next=https%3A%2F%2Fevil.test%2F", ORIGIN), {
    mode: "signin",
    next: "/dashboard",
  });
  assert.deepEqual(parseAuthQuery("?auth=register&next=%2F%2Fevil.test", ORIGIN), {
    mode: "register",
    next: "/dashboard",
  });
});

test("authRedirectPath forwards valid protected paths and drops untrusted ones", () => {
  assert.equal(authRedirectPath("signin", null), "/?auth=signin");
  assert.equal(authRedirectPath("signin", "/credits"), "/?auth=signin&next=%2Fcredits");
  assert.equal(
    authRedirectPath("register", "/app/sign-in?challenge=abc&state=1"),
    "/?auth=register&next=%2Fapp%2Fsign-in%3Fchallenge%3Dabc%26state%3D1",
  );
  assert.equal(authRedirectPath("signin", "https://evil.test/"), "/?auth=signin");
  assert.equal(authRedirectPath("forgot", null), "/?auth=forgot");
});

test("clearAuthQuery strips only auth parameters", () => {
  assert.equal(clearAuthQuery("/", "?auth=signin&next=%2Fcredits"), "/");
  assert.equal(clearAuthQuery("/tools", "?auth=register&filter=standard", "#tools-grid"), "/tools?filter=standard#tools-grid");
});

test("clearAuthQuery leaves the address of a page that did not ask for the window as it is", () => {
  // The sign-in ends on the code page that /buy has opened: the window over it must not take the way back to /buy.
  assert.equal(clearAuthQuery("/verify-email", "?next=%2Fbuy"), "/verify-email?next=%2Fbuy");
  assert.equal(clearAuthQuery("/history", "?find=a%20b", "#list"), "/history?find=a%20b#list");
});

test("password strength helpers report progressive hints", () => {
  assert.equal(passwordStrengthScore("abc"), 0);
  assert.equal(passwordStrengthScore("abcdefgh"), 1);
  assert.equal(passwordStrengthScore("Abcdefgh123!"), 4);
  assert.equal(passwordStrengthHint(""), "Use 8+ characters with a number or symbol");
  assert.equal(passwordStrengthHint("12345"), "3 more characters needed");
  assert.equal(passwordStrengthHint("1234567"), "1 more character needed");
  assert.equal(passwordStrengthHint("abcdefgh"), "Password length looks good. Add a number or symbol for strength.");
  assert.equal(passwordStrengthHint("Abcdefgh123!"), "Strong password");
});

test("readApiFieldErrors normalizes array and string values", () => {
  assert.deepEqual(
    readApiFieldErrors({ fieldErrors: { email: ["Enter a valid email."], whatsappNumber: "Required." } }),
    { email: "Enter a valid email.", whatsappNumber: "Required." },
  );
  assert.deepEqual(readApiFieldErrors(null), {});
});

test("the window stays open when the new address asks for it, and closes on every other page", () => {
  // A signed-out visitor presses Buy: /buy sends them to /?auth=signin&next=%2Fbuy.
  assert.equal(closesOnNavigation("?auth=signin&next=%2Fbuy", ORIGIN), false);
  assert.equal(closesOnNavigation("?auth=register", ORIGIN), false);
  assert.equal(closesOnNavigation("", ORIGIN), true);
  assert.equal(closesOnNavigation("?filter=standard", ORIGIN), true);
  assert.equal(closesOnNavigation("?auth=unknown", ORIGIN), true);
});

test("a change of page asks that rule before it closes the window", () => {
  const source = readFileSync(new URL("./auth-modal.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(closesOnNavigation\(window\.location\.search, window\.location\.origin\)\)/);
});
