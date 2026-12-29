import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { dropOpened, openUrxm, sweepOpened } from "../src/main/urxm-open.ts";
import { encryptFile, type UrxmHeader } from "../src/main/urxm.ts";

const KEY = Buffer.alloc(32, 0x5a); // A test key, never the real one.

let dir: string;
let urxm: string;
let folder: string;
let plain: Buffer;
let header: UrxmHeader;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ur-urxm-open-"));
  urxm = join(dir, "photo.urxm");
  folder = join(dir, "cache", "photo");
  await make();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

/** Writes a new photo.urxm made from 64 KB of random bytes. */
async function make(): Promise<void> {
  plain = randomBytes(65_536);
  header = { profile: "adobe-rgb", width: 60, height: 50, bits: 16, sha256: createHash("sha256").update(plain).digest("hex"), app: "9.9.9-test" };
  const tiff = join(dir, "plain.tif");
  await writeFile(tiff, plain);
  await rm(urxm, { force: true });
  await encryptFile(tiff, urxm, { key: KEY, header });
}

async function flipCiphertextByte(): Promise<void> {
  const bytes = await readFile(urxm);
  bytes[bytes.length - 100]! ^= 1;
  await writeFile(urxm, bytes);
}

test("openUrxm decrypts once and uses the TIFF again while nothing changed", async () => {
  const first = await openUrxm(urxm, folder, KEY);
  assert.equal(first.path, join(folder, "opened.tif"));
  assert.deepEqual(first.header, header);
  assert.deepEqual(await readFile(first.path), plain);
  assert.deepEqual((await readdir(folder)).sort(), ["opened.json", "opened.tif"]);
  const before = await stat(first.path, { bigint: true });

  assert.deepEqual(await openUrxm(urxm, folder, KEY), first);
  const after = await stat(first.path, { bigint: true });
  assert.deepEqual([after.mtimeNs, after.ino], [before.mtimeNs, before.ino]);
});

test("a cut-off TIFF is decrypted again", async () => {
  const { path } = await openUrxm(urxm, folder, KEY);
  await truncate(path, 100);
  await openUrxm(urxm, folder, KEY);
  assert.deepEqual(await readFile(path), plain);
});

test("a changed .urxm is decrypted again", async () => {
  const { path } = await openUrxm(urxm, folder, KEY);
  await make();
  assert.deepEqual((await openUrxm(urxm, folder, KEY)).header, header);
  assert.deepEqual(await readFile(path), plain);
});

test("without a key nothing is made", async () => {
  await assert.rejects(openUrxm(urxm, folder, null), { name: "UrxmError", code: "no-key" });
  assert.equal(existsSync(folder), false);
});

test("a damaged .urxm leaves no file, not even the TIFF of an earlier open", async () => {
  await flipCiphertextByte();
  await assert.rejects(openUrxm(urxm, folder, KEY), { name: "UrxmError", code: "damaged" });
  assert.deepEqual(await readdir(folder), []);

  await make();
  await openUrxm(urxm, folder, KEY);
  await flipCiphertextByte();
  await truncate(join(folder, "opened.tif"), 100); // Not fresh, whatever the clock's resolution.
  await assert.rejects(openUrxm(urxm, folder, KEY), { code: "damaged" });
  assert.deepEqual(await readdir(folder), []);
});

test("a .urxm that is not there gives the system's error", async () => {
  await rm(urxm);
  await assert.rejects(openUrxm(urxm, folder, KEY), { code: "ENOENT" });
});

test("a part file left by a crash is gone after the next decryption", async () => {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, ".opened.11111111-1111-4111-8111-111111111111.part"), "plaintext");
  await writeFile(join(folder, "screen.jpg"), "keep");
  await openUrxm(urxm, folder, KEY);
  assert.deepEqual((await readdir(folder)).sort(), ["opened.json", "opened.tif", "screen.jpg"]);
});

test("dropOpened deletes the TIFF, its record and part files, and nothing else; a folder that is not there is no error", async () => {
  await dropOpened(folder);
  await openUrxm(urxm, folder, KEY);
  await writeFile(join(folder, ".opened.11111111-1111-4111-8111-111111111111.part"), "plaintext");
  await writeFile(join(folder, "screen.jpg"), "keep");
  await dropOpened(folder);
  assert.deepEqual(await readdir(folder), ["screen.jpg"]);
});

test("dropOpened: a TIFF that cannot be deleted does not save the record or the part files, and its error is thrown", async () => {
  await mkdir(join(folder, "opened.tif"), { recursive: true }); // A folder of that name: rm refuses it.
  for (const name of ["opened.json", ".opened.11111111-1111-4111-8111-111111111111.part", ".opened.22222222-2222-4222-8222-222222222222.part"]) {
    await writeFile(join(folder, name), "plaintext");
  }
  await assert.rejects(dropOpened(folder), /opened\.tif/);
  assert.deepEqual(await readdir(folder), ["opened.tif"]);
});

test("dropOpened and openUrxm for one folder at the same time run one after another", async () => {
  // Drops that start a little later each, so that one without its turn would meet an open at every step of its work.
  const wait = async (turns: number) => {
    for (let i = 0; i < turns; i++) await new Promise((done) => setImmediate(done));
  };
  for (let round = 0; round < 40; round++) {
    const early = openUrxm(urxm, folder, KEY);
    const drops = Array.from({ length: 10 }, (_, i) => wait(i * 2 + (round % 2)).then(() => dropOpened(folder)));
    const { path, header: read } = await early; // A drop out of turn deletes the file it is making.
    assert.deepEqual([path, read], [join(folder, "opened.tif"), header]);
    await Promise.all(drops);
    assert.deepEqual(await readdir(folder), []);
    // Asked for in this order, the last call wins: the TIFF is there, whole.
    const [, last] = await Promise.all([dropOpened(folder), openUrxm(urxm, folder, KEY)]);
    assert.deepEqual(await readFile(last.path), plain);
    assert.deepEqual((await readdir(folder)).sort(), ["opened.json", "opened.tif"]);
    await dropOpened(folder);
  }
});

test("calls for one folder at the same moment all resolve and leave one TIFF with its record", async () => {
  // Two at once, then more that start a little later each, so that they meet the others at every step of their work.
  const later = async (turns: number) => {
    for (let i = 0; i < turns; i++) await new Promise((done) => setImmediate(done));
    return openUrxm(urxm, folder, KEY);
  };
  for (let round = 0; round < 20; round++) {
    await rm(folder, { recursive: true, force: true });
    const [first, ...others] = await Promise.all([openUrxm(urxm, folder, KEY), openUrxm(urxm, folder, KEY), ...Array.from({ length: 10 }, (_, i) => later(i * 3))]);
    for (const other of others) assert.deepEqual(other, first);
    assert.deepEqual((await readdir(folder)).sort(), ["opened.json", "opened.tif"]);
    assert.deepEqual(await readFile(first.path), plain);
    const [file, tif] = [await stat(urxm), await stat(first.path)];
    assert.deepEqual(JSON.parse(await readFile(join(folder, "opened.json"), "utf8")), { urxmBytes: file.size, urxmMtimeMs: file.mtimeMs, tifBytes: tif.size });
  }
});

test("a call that fails does not stop the next one for its folder", async () => {
  const failed = openUrxm(urxm, folder, null);
  const opened = openUrxm(urxm, folder, KEY);
  await assert.rejects(failed, { code: "no-key" });
  assert.deepEqual(await readFile((await opened).path), plain);
});

const STALE = ".opened.11111111-1111-4111-8111-111111111111.part";

/** Makes a photo's cache folder holding files with these names. */
async function cached(id: string, names: string[]): Promise<string> {
  const made = join(dir, "cache", id);
  await mkdir(made, { recursive: true });
  for (const name of names) await writeFile(join(made, name), name);
  return made;
}

test("sweepOpened: a kept photo loses only its part file", async () => {
  await openUrxm(urxm, folder, KEY);
  await writeFile(join(folder, STALE), "plaintext");
  await sweepOpened(join(dir, "cache"), new Set(["photo"]));
  assert.deepEqual((await readdir(folder)).sort(), ["opened.json", "opened.tif"]);
  assert.deepEqual(await readFile(join(folder, "opened.tif")), plain);
});

test("sweepOpened: a photo that is not kept loses its TIFF, its record and its part file, and nothing else", async () => {
  const gone = await cached("gone", ["opened.tif", "opened.json", STALE, "screen.jpg"]);
  await sweepOpened(join(dir, "cache"), new Set(["photo"]));
  assert.deepEqual(await readdir(gone), ["screen.jpg"]);
});

test("sweepOpened: a RAW's working copy and record stay as they are", async () => {
  const raw = await cached("raw", ["developed.tif", "developed.json"]);
  await sweepOpened(join(dir, "cache"), new Set());
  assert.deepEqual((await readdir(raw)).sort(), ["developed.json", "developed.tif"]);
  for (const name of await readdir(raw)) assert.equal(await readFile(join(raw, name), "utf8"), name);
});

test("sweepOpened: a cache that is not there is no error", async () => {
  await sweepOpened(join(dir, "nowhere"), new Set());
  assert.equal(existsSync(join(dir, "nowhere")), false);
});

test("sweepOpened: a folder that fails is logged, and the others are still swept", async () => {
  const bad = await cached("a-bad", []);
  await mkdir(join(bad, "opened.tif")); // A folder of that name: rm refuses it.
  const gone = await cached("b-gone", ["opened.tif", "opened.json"]);
  const logs: unknown[][] = [];
  await sweepOpened(join(dir, "cache"), new Set(), (...args) => logs.push(args));
  assert.equal(logs.length, 1);
  assert.deepEqual(await readdir(gone), []);
});

test("the start-up sweep is waited for before anything can open a photo", async () => {
  const source = await readFile(new URL("../src/main/main.ts", import.meta.url), "utf8");
  const sweep = source.indexOf("await sweepOpened(cacheDir, copies.kept())");
  assert.ok(sweep > 0, "main.ts must await sweepOpened");
  // Sessions are checked, and photos opened, only on the window's requests, for files that arrive, or by an export.
  for (const later of ["await exporter.recover()", "lightroom = startingLightroom", 'main.loadURL("retouch://app/")']) {
    assert.ok(sweep < source.indexOf(later), `the sweep comes before ${later}`);
  }
});
