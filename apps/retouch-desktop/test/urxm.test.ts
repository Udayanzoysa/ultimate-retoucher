import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { decryptFile, encryptFile, keyFromBase64, readHeader, UrxmError, verifyFile } from "../src/main/urxm.ts";
import type { UrxmErrorCode, UrxmHeader } from "../src/main/urxm.ts";

const KEY = Buffer.alloc(32, 0x5a);
const OTHER_KEY = Buffer.alloc(32, 0x33);

let dir: string;
let plain: string;
let urxm: string;
let out: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ur-urxm-"));
  plain = join(dir, "plain.tif");
  urxm = join(dir, "photo.urxm");
  out = join(dir, "out.tif");
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const headerFor = (data: Buffer, over: Partial<UrxmHeader> = {}): UrxmHeader => ({
  profile: "adobe-rgb",
  width: 6000,
  height: 4000,
  bits: 16,
  sha256: createHash("sha256").update(data).digest("hex"),
  app: "0.8.0",
  ...over,
});

/** Writes `data` as the plain file and encrypts it. */
async function make(data: Buffer, over: Partial<UrxmHeader> = {}): Promise<UrxmHeader> {
  const header = headerFor(data, over);
  await writeFile(plain, data);
  await encryptFile(plain, urxm, { key: KEY, header });
  return header;
}

/** Rewrites the .urxm file with a change to its bytes. */
async function change(edit: (bytes: Buffer) => Buffer | void): Promise<void> {
  const bytes = await readFile(urxm);
  await writeFile(urxm, edit(bytes) ?? bytes);
}

const failsWith = (work: Promise<unknown>, code: UrxmErrorCode) =>
  assert.rejects(work, (error) => error instanceof UrxmError && error.code === code);

/** Neither way of opening the file works, and no plaintext is left behind. */
async function refused(code: UrxmErrorCode, key = KEY): Promise<void> {
  await failsWith(verifyFile(urxm, { key }), code);
  await failsWith(decryptFile(urxm, out, { key }), code);
  assert.deepEqual((await readdir(dir)).sort(), ["photo.urxm", "plain.tif"]);
}

test("a file of about 3 MB makes the round trip", async () => {
  const data = randomBytes(3 * 1024 * 1024 + 123);
  const header = await make(data);
  const info = await readHeader(urxm);
  assert.deepEqual(info.header, header);
  assert.equal(info.keyId, 1);
  assert.equal(info.ciphertextLength, data.length);
  assert.deepEqual(await verifyFile(urxm, { key: KEY }), header);
  assert.deepEqual((await readdir(dir)).sort(), ["photo.urxm", "plain.tif"]);
  assert.deepEqual(await decryptFile(urxm, out, { key: KEY }), header);
  assert.ok((await readFile(out)).equals(data));
});

test("the bytes on disk follow format v1", async () => {
  const data = Buffer.from("a tiny picture");
  const h = await make(data);
  const bytes = await readFile(urxm);
  const json = `{"profile":"adobe-rgb","width":6000,"height":4000,"bits":16,"sha256":"${h.sha256}","app":"0.8.0"}`;
  assert.equal(bytes.toString("latin1", 0, 4), "URXM");
  assert.deepEqual([bytes[4], bytes[5]], [1, 1]);
  assert.equal(bytes.readUInt32LE(18), json.length);
  assert.equal(bytes.toString("utf8", 22, 22 + json.length), json);
  assert.equal(bytes.length, 22 + json.length + data.length + 16);
  const info = await readHeader(urxm);
  assert.ok(info.aad.equals(bytes.subarray(0, 22 + json.length)));
  assert.ok(info.nonce.equals(bytes.subarray(6, 18)));
  assert.ok(info.tag.equals(bytes.subarray(-16)));
  assert.equal(info.ciphertextStart, 22 + json.length);
});

test("the same picture encrypted twice gives different bytes, and both open", async () => {
  const data = randomBytes(5000);
  const header = await make(data);
  const second = join(dir, "second.urxm");
  await encryptFile(plain, second, { key: KEY, header });
  const [a, b] = [await readHeader(urxm), await readHeader(second)];
  assert.ok(!a.nonce.equals(b.nonce));
  const start = a.ciphertextStart;
  assert.ok(!(await readFile(urxm)).subarray(start).equals((await readFile(second)).subarray(start)));
  for (const [i, path] of [urxm, second].entries()) {
    const target = join(dir, `out-${i}.tif`);
    await decryptFile(path, target, { key: KEY });
    assert.ok((await readFile(target)).equals(data));
  }
});

test("a wrong key is refused", async () => {
  await make(randomBytes(5000));
  await refused("damaged", OTHER_KEY);
});

test("one changed byte in the picture is found", async () => {
  await make(randomBytes(2 * 1024 * 1024));
  const { ciphertextStart } = await readHeader(urxm);
  await change((b) => { b[ciphertextStart + 1000]! ^= 1; });
  await refused("damaged");
});

test("one changed digit in the header is found", async () => {
  await make(randomBytes(5000));
  await change((b) => { b[b.indexOf("6000")] = "7".charCodeAt(0); });
  assert.equal((await readHeader(urxm)).header.width, 7000); // still a well-formed header
  await refused("damaged");
});

test("a changed nonce or tag is found", async () => {
  await make(randomBytes(5000));
  await change((b) => { b[6]! ^= 1; });
  await refused("damaged");
  await change((b) => { b[6]! ^= 1; b[b.length - 1]! ^= 1; });
  await refused("damaged");
});

test("a file without its last byte is refused", async () => {
  await make(randomBytes(5000));
  await change((b) => b.subarray(0, -1));
  await refused("damaged");
});

test("other files, newer versions and unknown keys each have their own error", async () => {
  await make(randomBytes(5000));
  const good = await readFile(urxm);
  const cases: [UrxmErrorCode, (b: Buffer) => Buffer | void][] = [
    ["not-urxm", (b) => { b[0] = 0x49; }],
    ["not-urxm", (b) => b.subarray(0, 37)],
    ["not-urxm", () => Buffer.alloc(0)],
    ["newer-version", (b) => { b[4] = 2; }],
    ["damaged", (b) => { b[4] = 0; }],
    ["unknown-key", (b) => { b[5] = 9; }],
  ];
  for (const [code, edit] of cases) {
    await writeFile(urxm, good);
    await change(edit);
    await failsWith(readHeader(urxm), code);
    await refused(code);
  }
});

test("a malformed header is damaged", async () => {
  const good = headerFor(Buffer.alloc(0));
  const { app: _, ...noApp } = good;
  const file = (json: Buffer, length = json.length) => {
    const fixed = Buffer.alloc(22);
    fixed.write("URXM", "ascii");
    fixed[4] = 1;
    fixed[5] = 1;
    fixed.writeUInt32LE(length, 18);
    return Buffer.concat([fixed, json, Buffer.alloc(16)]);
  };
  const text = (value: unknown) => file(Buffer.from(JSON.stringify(value)));
  await writeFile(urxm, text(good));
  await readHeader(urxm); // the hand-made file itself is well-formed
  const bad = [
    text(noApp),
    text({ ...good, extra: 1 }),
    text({ ...noApp, other: "0.8.0" }),
    text({ ...good, width: "6000" }),
    text({ ...good, height: 0 }),
    text({ ...good, bits: 12 }),
    text({ ...good, profile: "bogus" }),
    text(null),
    text([1, 2, 3, 4, 5, 6]),
    file(Buffer.from("not json")),
    file(Buffer.from(JSON.stringify({ ...good, app: "\u00e9" }), "latin1")), // not UTF-8
    file(Buffer.from(JSON.stringify(good)), 5000), // longer than the file
    file(Buffer.from(JSON.stringify(good).padEnd(65537))), // valid JSON, but over the limit
  ];
  for (const bytes of bad) {
    await writeFile(urxm, bytes);
    await failsWith(readHeader(urxm), "damaged");
  }
});

test("a header hash that does not match the picture is refused", async () => {
  await make(randomBytes(5000), { sha256: "0".repeat(64) });
  await refused("damaged");
});

test("a missing source file leaves no .urxm file", async () => {
  await assert.rejects(encryptFile(plain, urxm, { key: KEY, header: headerFor(Buffer.alloc(0)) }), { code: "ENOENT" });
  assert.deepEqual(await readdir(dir), []);
});

test("a source that fails while it is read leaves no .urxm file", async () => {
  await assert.rejects(encryptFile(dir, urxm, { key: KEY, header: headerFor(Buffer.alloc(0)) }));
  assert.deepEqual(await readdir(dir), []);
});

test("a bad key or header is a TypeError and creates no file", async () => {
  const data = randomBytes(100);
  await writeFile(plain, data);
  const bad: Record<string, unknown>[] = [
    { profile: "bogus" }, { bits: 12 }, { sha256: "abc" }, { sha256: "A".repeat(64) },
    { width: 0 }, { width: 1.5 }, { height: 2147483648 }, { app: "" }, { app: "x".repeat(65) },
  ];
  for (const over of bad) await assert.rejects(encryptFile(plain, urxm, { key: KEY, header: headerFor(data, over) }), TypeError);
  await assert.rejects(encryptFile(plain, urxm, { key: KEY.subarray(1), header: headerFor(data) }), TypeError);
  assert.deepEqual(await readdir(dir), ["plain.tif"]);
});

test("a file that is already there is neither overwritten nor deleted", async () => {
  const header = await make(randomBytes(100));
  await writeFile(out, "mine");
  await assert.rejects(decryptFile(urxm, out, { key: KEY }), { code: "EEXIST" });
  await assert.rejects(encryptFile(plain, out, { key: KEY, header }), { code: "EEXIST" });
  assert.equal(await readFile(out, "utf8"), "mine");
});

test("an empty file makes the round trip", async () => {
  const header = await make(Buffer.alloc(0));
  assert.deepEqual(await verifyFile(urxm, { key: KEY }), header);
  assert.deepEqual(await decryptFile(urxm, out, { key: KEY }), header);
  assert.equal((await readFile(out)).length, 0);
});

test("keyFromBase64 takes exactly 32 bytes of base64", () => {
  assert.ok(keyFromBase64(KEY.toString("base64")).equals(KEY));
  assert.ok(keyFromBase64(`${KEY.toString("base64")}\r\n`).equals(KEY)); // as read from a key file
  for (const text of [KEY.subarray(1).toString("base64"), "", "not base64!", `!${KEY.toString("base64")}`]) {
    assert.throws(() => keyFromBase64(text), (error) => error instanceof UrxmError && error.code === "no-key");
  }
});

test("every error has its exact user text", () => {
  const texts: Record<UrxmErrorCode, string> = {
    "not-urxm": "This file is not an Ultimate Retoucher .urxm file.",
    "newer-version": "This .urxm file was made by a newer version of Ultimate Retoucher.",
    "unknown-key": "This .urxm file needs a different version of Ultimate Retoucher.",
    damaged: "This .urxm file is damaged or was changed, so it cannot be opened.",
    "no-key": "This version of Ultimate Retoucher cannot write or open .urxm files.",
  };
  for (const [code, text] of Object.entries(texts)) assert.equal(new UrxmError(code as UrxmErrorCode).message, text);
});
