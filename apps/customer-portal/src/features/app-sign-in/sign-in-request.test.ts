import assert from "node:assert/strict";
import { test } from "node:test";
import { callbackUrl, parseSignInRequest, signInCanRetry, signInErrorWords } from "./sign-in-request.ts";

const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const good = { challenge, computer: "Studio PC", redirect: "http://127.0.0.1:5000/cb", state: "abc_DEF-123" };

function search(over: Record<string, string | null> = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...good, ...over })) if (value !== null) params.set(key, value);
  return params;
}

test("parseSignInRequest accepts a good request", () => {
  assert.deepEqual(parseSignInRequest(search()), { ok: true, ...good });
  assert.deepEqual(parseSignInRequest(search({ computer: "  Anna’s laptop  ", redirect: "http://127.0.0.1:65535/a/b" })), {
    ok: true, ...good, computer: "Anna’s laptop", redirect: "http://127.0.0.1:65535/a/b",
  });
  assert.equal(parseSignInRequest(search({ redirect: "http://127.0.0.1:1024/cb" })).ok, true);
});

test("parseSignInRequest refuses every unsafe redirect", () => {
  for (const redirect of [
    "https://127.0.0.1:5000/cb", "http://localhost:5000/cb", "http://127.0.0.2:5000/cb", "http://127.0.0.1/cb",
    "http://127.0.0.1:80/cb", "http://user:pw@127.0.0.1:5000/cb", "http://127.0.0.1:5000/cb?x=1", "http://127.0.0.1:5000/cb#x",
    "http://evil.test:5000/cb", "http://127.0.0.1:1023/cb", "http://127.0.0.1:65536/cb", "http://127.0.0.1:5000/cb?", "http://127.0.0.1:5000/cb#",
    "http://0x7f.0.0.1:5000/cb", "http://127.1:5000/cb", "http://127.0.0.1:5000\\@evil.test/", "http://127.0.0.1:5000@evil.test/",
    "http://127.0.0.1:5000/c\tb", " http://127.0.0.1:5000/cb", "//127.0.0.1:5000/cb", "/cb", "", "javascript:alert(1)",
  ]) {
    assert.equal(parseSignInRequest(search({ redirect })).ok, false, redirect);
  }
  assert.equal(parseSignInRequest(search({ redirect: null })).ok, false);
});

test("parseSignInRequest refuses a bad challenge, computer or state", () => {
  const cases: Record<string, string | null>[] = [
    { challenge: challenge.slice(0, 42) }, { challenge: challenge + "A" }, { challenge: `${challenge.slice(0, 42)}=` }, { challenge: null },
    { computer: "" }, { computer: "   " }, { computer: "Line\nbreak" }, { computer: "Tab\there" }, { computer: "Anna\u202Eexe" }, { computer: "Zero\u200Bwidth" }, { computer: "Line\u2028sep" }, { computer: "Para\u2029sep" }, { computer: "x".repeat(101) }, { computer: null },
    { state: "has space" }, { state: "" }, { state: "a".repeat(129) }, { state: null },
  ];
  for (const over of cases) {
    assert.equal(parseSignInRequest(search(over)).ok, false, JSON.stringify(over));
  }
  assert.equal(parseSignInRequest(search({ computer: "x".repeat(100), state: "a".repeat(128) })).ok, true);
});

test("callbackUrl adds encoded values and keeps the path", () => {
  assert.equal(callbackUrl("http://127.0.0.1:5000/cb/done", { code: "a b&c=d", state: "s-1" }), "http://127.0.0.1:5000/cb/done?code=a+b%26c%3Dd&state=s-1");
  assert.equal(callbackUrl("http://127.0.0.1:5000/cb", { error: "access_denied", state: "s" }), "http://127.0.0.1:5000/cb?error=access_denied&state=s");
});

test("signInErrorWords gives plain words", () => {
  assert.match(signInErrorWords("throttled", "x"), /Too many/);
  assert.equal(signInErrorWords("validation_error", "x"), "This sign-in link isn’t valid. Start signing in again from Ultimate Retoucher.");
  assert.equal(signInErrorWords("network_error", "No connection."), "No connection.");
  assert.equal(signInErrorWords("other", "Server said no."), "Server said no.");
});

test("signInCanRetry hides Try again only for an invalid request", () => {
  assert.equal(signInCanRetry("validation_error"), false);
  for (const code of ["throttled", "network_error", "server_error", ""]) assert.equal(signInCanRetry(code), true, code);
});
