import assert from "node:assert/strict";
import test from "node:test";
import { verifyLicence } from "../src/main/licence/licence-verify.ts";
import { b64url as b64, deviceKeyPair, goodClaims, makeToken, testKeyPair } from "./licence-fixtures.ts";

const k = testKeyPair();
const dev = deviceKeyPair().publicKey;
const now = Date.UTC(2026, 11, 23);
const claims = goodClaims({ dev, exp: now / 1000 + 30 * 86400, iat: now / 1000 });
const keys = [{ kid: k.kid, publicKey: k.publicKey }];

function reason(token: string): string | undefined {
  const v = verifyLicence(token, { keys, devicePublicKey: dev, now });
  return v.ok ? undefined : v.reason;
}

test("a good token is accepted with its claims", () => {
  assert.deepEqual(verifyLicence(makeToken(claims, k), { keys, devicePublicKey: dev, now }), { ok: true, claims });
});

test("refuses a wrong alg, a wrong typ and an unknown kid", () => {
  assert.equal(reason(makeToken(claims, { ...k, header: { alg: "none", kid: k.kid, typ: "ur-licence" } })), "header");
  assert.equal(reason(makeToken(claims, { ...k, header: { alg: "HS256", kid: k.kid, typ: "ur-licence" } })), "header");
  assert.equal(reason(makeToken(claims, { ...k, header: { alg: "EdDSA", kid: k.kid, typ: "JWT" } })), "header");
  assert.equal(reason(makeToken(claims, { ...k, kid: "other" })), "kid");
});

test("refuses a changed claim, another signer and a malformed token", () => {
  const [h, , s] = makeToken(claims, k).split(".");
  assert.equal(reason(`${h}.${b64(JSON.stringify({ ...claims, budget: 200 }))}.${s}`), "signature");
  assert.equal(reason(makeToken(claims, { ...testKeyPair(), kid: k.kid })), "signature");
  for (const bad of ["", "a.b", "a.b.c.d", "!!.!!.!!", `${h}.${b64("not json")}.${s}`]) assert.equal(reason(bad), "malformed");
});

test("refuses another product, version or issuer", () => {
  for (const over of [{ prod: "ur-web" }, { v: 2 }, { iss: "someone" }, { budget: -1 }, { place: 3 }, { budget: 1.5 }, { kind: "full" }])
    assert.equal(reason(makeToken({ ...claims, ...over }, k)), "claims");
});

test("refuses a token with a missing claim", () => {
  const { sub: _sub, ...rest } = claims;
  assert.equal(reason(makeToken(rest, k)), "claims");
});

test("refuses a licence of another device", () => {
  assert.deepEqual(
    verifyLicence(makeToken(claims, k), { keys, devicePublicKey: deviceKeyPair().publicKey, now }),
    { ok: false, reason: "device" },
  );
});

test("an expired token says expired, at exp exactly too", () => {
  assert.deepEqual(verifyLicence(makeToken(claims, k), { keys, devicePublicKey: dev, now: claims.exp * 1000 }), { ok: false, reason: "expired" });
});

test("an expired token of another device says device, not expired", () => {
  const v = verifyLicence(makeToken(claims, k), { keys, devicePublicKey: deviceKeyPair().publicKey, now: claims.exp * 1000 });
  assert.deepEqual(v, { ok: false, reason: "device" });
});

test("a shipped key that does not import is skipped: kid when alone, ignored when a good key shares its kid", () => {
  const token = makeToken(claims, k);
  for (const bad of ["A".repeat(42), "!".repeat(43), ""]) {
    const badKey = { kid: k.kid, publicKey: bad };
    assert.deepEqual(verifyLicence(token, { keys: [badKey], devicePublicKey: dev, now }), { ok: false, reason: "kid" });
    assert.deepEqual(verifyLicence(token, { keys: [badKey, keys[0]], devicePublicKey: dev, now }), { ok: true, claims });
  }
});

test("refuses a number sent as a string", () => {
  assert.equal(reason(makeToken({ ...claims, budget: "100" }, k)), "claims");
  assert.equal(reason(makeToken({ ...claims, exp: String(claims.exp) }, k)), "claims");
  assert.equal(reason(makeToken({ ...claims, iat: String(claims.iat) }, k)), "claims");
});

test("refuses padding and standard base64 characters", () => {
  const [h, c, s] = makeToken(claims, k).split(".");
  assert.equal(reason(`${h}=.${c}.${s}`), "malformed");
  assert.equal(reason(`${h}.${c}.${s}==`), "malformed");
  assert.equal(reason(`${h}.${c}+.${s}`), "malformed");
  assert.equal(reason(`${h}.${c}.${s}/`), "malformed");
});

test("refuses a tampered header with the original signature", () => {
  const [, c, s] = makeToken(claims, k).split(".");
  for (const header of [{ alg: "EdDSA", kid: k.kid, typ: "ur-licence", x: 1 }, { alg: "EdDSA", kid: "other", typ: "ur-licence" }]) {
    assert.equal(reason(`${b64(JSON.stringify(header))}.${c}.${s}`), header.kid === "other" ? "kid" : "signature");
  }
  assert.equal(reason(`${b64(JSON.stringify({ alg: "none", kid: k.kid, typ: "ur-licence" }))}.${c}.${s}`), "header");
});

test("refuses a truncated, extended or empty-looking signature", () => {
  const [h, c, s] = makeToken(claims, k).split(".");
  for (const sig of [s.slice(0, 40), s + "AAAA", "A", "A".repeat(86)]) assert.equal(reason(`${h}.${c}.${sig}`), "signature");
});

test("refuses claims that are not an object", () => {
  for (const body of ["null", "[]", "5", '"x"']) assert.equal(reason(makeToken(JSON.parse(body), k)), "malformed");
});

test("an expired and forged token says signature, not expired", () => {
  const [h, , s] = makeToken(claims, k).split(".");
  const forged = `${h}.${b64(JSON.stringify({ ...claims, budget: 1 }))}.${s}`;
  assert.deepEqual(verifyLicence(forged, { keys, devicePublicKey: dev, now: claims.exp * 1000 + 1 }), { ok: false, reason: "signature" });
  assert.deepEqual(
    verifyLicence(makeToken(claims, { ...testKeyPair(), kid: k.kid }), { keys, devicePublicKey: dev, now: claims.exp * 1000 + 1 }),
    { ok: false, reason: "signature" },
  );
});

test("a licence without a plan claim is free", () => {
  const { plan: _plan, ...old } = claims;
  assert.deepEqual(verifyLicence(makeToken(old, k), { keys, devicePublicKey: dev, now }), { ok: true, claims: { ...old, plan: "free" } });
});

test("a licence with plan pro is pro", () => {
  const v = verifyLicence(makeToken({ ...claims, plan: "pro" }, k), { keys, devicePublicKey: dev, now });
  assert.equal(v.ok && v.claims.plan, "pro");
});

test("a plan this app does not know is read as free, and one that is no name is refused", () => {
  for (const plan of ["studio", "PRO", ""]) {
    const v = verifyLicence(makeToken({ ...claims, plan }, k), { keys, devicePublicKey: dev, now });
    assert.equal(v.ok && v.claims.plan, "free", plan);
  }
  for (const plan of [null, true, 1, ["pro"]]) assert.equal(reason(makeToken({ ...claims, plan }, k)), "claims");
});
