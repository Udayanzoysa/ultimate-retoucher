import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { EMPTY_LICENCE_FILE, LicenceStore, type LedgerItem } from "../src/main/licence/licence-store.ts";
import { fakeBox } from "./licence-fixtures.ts";

let dir: string;
let lines: unknown[][];
let store: LicenceStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ur-licstore-"));
  lines = [];
  store = new LicenceStore(dir, fakeBox(), (...a) => lines.push(a));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function item(spentAt: string, n = 1): LedgerItem {
  return {
    holdKey: `h${n}`, photoKey: `p${n}`, settingsKey: `s${n}`, exportId: `e${n}`,
    tools: ["heal"], spentAt, email: "a@b.test", sub: "sub", iid: "iid",
  };
}

test("the store round-trips and is encrypted on disk", async () => {
  const file = { ...EMPTY_LICENCE_FILE, token: "t.o.k", sessionKey: "secret-session", email: "a@b.test" };
  await store.write(file);
  assert.deepEqual(await store.read(), file);
  assert.ok(!readFileSync(join(dir, "licence.bin")).toString("latin1").includes("secret-session"));
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith(".tmp")), []);
});

test("a missing licence.bin reads as empty", async () => {
  assert.deepEqual(await store.read(), EMPTY_LICENCE_FILE);
});

test("a corrupt, short or foreign licence.bin reads as empty and does not throw", async () => {
  for (const bytes of [
    Buffer.from("junk"),
    Buffer.alloc(0),
    fakeBox({ owner: "other" }).encrypt("{}"),
    fakeBox().encrypt(JSON.stringify({ v: 9 })),
    fakeBox().encrypt("not json"),
  ]) {
    writeFileSync(join(dir, "licence.bin"), bytes);
    assert.deepEqual(await store.read(), EMPTY_LICENCE_FILE);
  }
  assert.equal(lines.length, 5);
  assert.ok(lines.every((l) => l.length === 1 && typeof l[0] === "string"));
});

test("ledger items older than 90 days are dropped and paid keys are capped at 5,000", async () => {
  const old = new Date(Date.now() - 91 * 86400_000).toISOString();
  const fresh = new Date().toISOString();
  const paidPhotos = Array.from({ length: 5001 }, (_, i) => `k${i}`);
  await store.write({ ...EMPTY_LICENCE_FILE, ledger: [item(old, 1), item(fresh, 2)], paidPhotos });
  const back = await store.read();
  assert.equal(back.ledger.length, 1);
  assert.equal(back.ledger[0]!.holdKey, "h2");
  assert.equal(back.paidPhotos.length, 5000);
  assert.ok(!back.paidPhotos.includes("k0"));
  assert.ok(back.paidPhotos.includes("k5000"));
});

test("a failed rename leaves the previous file whole and no part file", async () => {
  const a = { ...EMPTY_LICENCE_FILE, token: "A" };
  await store.write(a);
  const failing = new LicenceStore(dir, fakeBox(), undefined, {
    rename: async () => {
      throw new Error("disk locked");
    },
  });
  await assert.rejects(failing.write({ ...EMPTY_LICENCE_FILE, token: "B" }), /disk locked/);
  assert.deepEqual(await store.read(), a);
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith(".tmp")), []);
});

test("write uses the real rename by default and creates the folder", async () => {
  const sub = join(dir, "nested");
  const s = new LicenceStore(sub, fakeBox(), undefined, { rename });
  await s.write({ ...EMPTY_LICENCE_FILE, token: "X" });
  assert.equal((await s.read()).token, "X");
});

test("a result can be changed without changing later reads", async () => {
  const first = await store.read();
  first.ledger.push(item(new Date().toISOString()));
  first.paidPhotos.push("x");
  first.token = "changed";
  assert.deepEqual(await store.read(), EMPTY_LICENCE_FILE);
  assert.deepEqual(EMPTY_LICENCE_FILE.ledger, []);
  assert.equal(EMPTY_LICENCE_FILE.token, null);
});

test("a read error other than 'missing' throws with only the code", async () => {
  await store.write({ ...EMPTY_LICENCE_FILE, token: "secret-token" });
  const busy = new LicenceStore(dir, fakeBox(), undefined, {
    rename,
    readFile: async () => {
      throw Object.assign(new Error("secret-token in message"), { code: "EBUSY" });
    },
  });
  await assert.rejects(busy.read(), (e: Error) => e.message.includes("EBUSY") && !e.message.includes("secret"));
});

test("a missing file still reads as empty without a log line", async () => {
  const gone = new LicenceStore(dir, fakeBox(), (...a) => lines.push(a), {
    rename,
    readFile: async () => {
      throw Object.assign(new Error("nope"), { code: "ENOENT" });
    },
  });
  assert.deepEqual(await gone.read(), EMPTY_LICENCE_FILE);
  assert.equal(lines.length, 0);
});
