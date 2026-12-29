import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { DeviceKey } from "../src/main/licence/device-key.ts";
import { fakeBox } from "./licence-fixtures.ts";

let dir: string;
let empty: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ur-devkey-"));
  empty = mkdtempSync(join(tmpdir(), "ur-devkey-empty-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(empty, { recursive: true, force: true });
});

test("a device key is made once, kept encrypted and loaded again", async () => {
  const key = await DeviceKey.create(dir, fakeBox());
  assert.match(key.publicKey(), /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!readFileSync(join(dir, "device-key.bin")).toString("latin1").includes("PRIVATE KEY"));
  assert.equal((await DeviceKey.load(dir, fakeBox()))!.publicKey(), key.publicKey());
});

test("its signature verifies with its public key", async () => {
  const key = await DeviceKey.create(dir, fakeBox());
  const text = "ur-licence-v1:n:c";
  const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: key.publicKey() }, format: "jwk" });
  const sig = Buffer.from(key.sign(text), "base64url");
  assert.equal(sig.length, 64);
  assert.equal(verify(null, Buffer.from(text), pub, sig), true);
});

test("no file, a broken file or another user's file means no device key", async () => {
  assert.equal(await DeviceKey.load(empty, fakeBox()), null);
  writeFileSync(join(empty, "device-key.bin"), "junk");
  assert.equal(await DeviceKey.load(empty, fakeBox()), null);
  await DeviceKey.create(dir, fakeBox());
  assert.equal(await DeviceKey.load(dir, fakeBox({ owner: "someone else" })), null);
});

test("a file that holds a key of another kind means no device key", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  const pem = rsa.export({ type: "pkcs8", format: "pem" }).toString();
  writeFileSync(join(empty, "device-key.bin"), fakeBox().encrypt(pem));
  assert.equal(await DeviceKey.load(empty, fakeBox()), null);
});

test("a failed create leaves no part file", async () => {
  const { mkdirSync, readdirSync } = await import("node:fs");
  mkdirSync(join(empty, "device-key.bin")); // a folder in the way makes the rename fail
  await assert.rejects(DeviceKey.create(empty, fakeBox()));
  assert.deepEqual(readdirSync(empty).filter((n) => n.endsWith(".tmp")), []);
});
