import assert from "node:assert/strict";
import { test } from "node:test";
import { safeNext, withNext } from "./safe-next.ts";

const o = "https://example.test";

test("safeNext keeps the buy page", () => {
  assert.equal(safeNext("/buy?pack=credits-pro", o), "/buy?pack=credits-pro");
});

test("safeNext keeps the app sign-in request", () => {
  const search = "/app/sign-in?challenge=abc123&state=xyz%20789&redirect=http%3A%2F%2F127.0.0.1%3A5000%2Fcb";
  assert.equal(safeNext(search, o), search);
});

test("safeNext refuses other places", () => {
  for (const bad of ["//evil.test", "https://evil.test/dashboard", "/\\evil", "/admin", "/app", "/\t/evil.test", null, ""]) {
    assert.equal(safeNext(bad, o), "/dashboard", String(bad));
  }
});

test("safeNext keeps every listed page", () => {
  for (const page of ["dashboard", "workspace", "history", "credits", "buy", "orders/7", "billing", "licences", "profile", "downloads", "resources", "verify-email"]) {
    assert.equal(safeNext(`/${page}`, o), `/${page}`);
  }
});

test("safeNext keeps the whole app sign-in query through sign-in", () => {
  const request = "/app/sign-in?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&computer=Anna%E2%80%99s+PC%2B1&redirect=http%3A%2F%2F127.0.0.1%3A5000%2Fcb%2Fdone&state=a_b-c";
  const next = new URLSearchParams(`next=${encodeURIComponent(request)}`).get("next");
  assert.equal(safeNext(next, o), request);
});

test("withNext carries a safe next to the other account page", () => {
  assert.equal(withNext("/register", "/app/sign-in?code=abc&x=1", o), "/register?next=%2Fapp%2Fsign-in%3Fcode%3Dabc%26x%3D1");
  assert.equal(withNext("/login", "/buy", o), "/login?next=%2Fbuy");
});

test("withNext leaves next out when there is none or it is not safe", () => {
  assert.equal(withNext("/login", null, o), "/login");
  assert.equal(withNext("/login", "", o), "/login");
  assert.equal(withNext("/login", "https://evil.test/", o), "/login");
  assert.equal(withNext("/login", "//evil.test", o), "/login");
  assert.equal(withNext("/login", "/admin", o), "/login");
});
