import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOrigin, licenceKeys, originsFor } from "../src/main/licence/config.ts";
import { SHIPPED_KEYS } from "../src/main/licence/licence-keys.ts";

const build = { serverOrigin: "https://api.example.test", websiteOrigin: "https://www.example.test", testBuild: false };
test("an installed release build ignores the origin and key overrides", () => {
  const env = { UR_SERVER_ORIGIN: "http://127.0.0.1:1", UR_LICENCE_KEYS: JSON.stringify([{ kid: "t", publicKey: "A".repeat(43) }]) };
  assert.deepEqual(originsFor(build, { packaged: true, env }), { server: "https://api.example.test", website: "https://www.example.test" });
  assert.deepEqual(licenceKeys(build, { packaged: true, env }), SHIPPED_KEYS);
});
test("a dev run and a test build take the overrides", () => {
  const env = { UR_SERVER_ORIGIN: "http://127.0.0.1:1", UR_WEBSITE_ORIGIN: "http://127.0.0.1:5183", UR_LICENCE_KEYS: JSON.stringify([{ kid: "t", publicKey: "A".repeat(43) }]) };
  for (const o of [{ packaged: false, b: build }, { packaged: true, b: { ...build, testBuild: true } }]) {
    assert.deepEqual(originsFor(o.b, { packaged: o.packaged, env }), { server: "http://127.0.0.1:1", website: "http://127.0.0.1:5183" });
    assert.deepEqual(licenceKeys(o.b, { packaged: o.packaged, env }).at(-1), { kid: "t", publicKey: "A".repeat(43) });
  }
});
test("only https origins, or http on this computer, with no path", () => {
  assert.equal(checkOrigin("https://api.example.test"), "https://api.example.test");
  assert.equal(checkOrigin("http://localhost:8011"), "http://localhost:8011");
  for (const bad of ["http://example.test", "https://api.example.test/api", "ftp://x", "not a url", "https://u:p@x.test"]) assert.throws(() => checkOrigin(bad));
});
test("a broken UR_LICENCE_KEYS adds no key", () => {
  for (const value of ["{", "[1]", JSON.stringify([{ kid: "", publicKey: "x" }])])
    assert.deepEqual(licenceKeys(build, { packaged: false, env: { UR_LICENCE_KEYS: value } }), SHIPPED_KEYS);
});
test("a bad origin override is refused, not ignored", () => {
  assert.throws(() => originsFor(build, { packaged: false, env: { UR_SERVER_ORIGIN: "http://example.test" } }));
});
test("a bad baked origin fails when the origins are chosen, not at the first request", () => {
  for (const bad of [{ ...build, serverOrigin: "http://api.example.test" }, { ...build, websiteOrigin: "https://www.example.test/path" }]) {
    assert.throws(() => originsFor(bad, { packaged: true, env: {} }));
    assert.throws(() => originsFor(bad, { packaged: false, env: {} }));
  }
});
test("the release ships the production licence key prod-k1, and an installed release build uses it without overrides", () => {
  const prod = { kid: "prod-k1", publicKey: "pnNanww-f7gtovBXYlOZPsjsyxmLdjso2d9VaZ4FV7M" };
  assert.deepEqual(SHIPPED_KEYS, [prod]);
  assert.equal(Buffer.from(prod.publicKey, "base64url").length, 32);
  assert.deepEqual(licenceKeys(build, { packaged: true, env: {} }), [prod]);
});
