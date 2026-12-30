import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { readFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { DeviceKey } from "../src/main/licence/device-key.ts";
import { Licence, spendKeys } from "../src/main/licence/licence.ts";
import { LicenceStore, type LedgerItem, type LicenceFile, type SpendEntry } from "../src/main/licence/licence-store.ts";
import type { SecretBox } from "../src/main/licence/secret-box.ts";
import { DEFAULT_RETOUCH, type RetouchSettings } from "../src/shared/retouch.ts";
import {
  CLOCK_BACK,
  CREDITS_USED,
  EXPIRED,
  NO_KEY_STORE,
  OFFLINE_SIGN_IN,
  OFFLINE_SIGN_OUT,
  REVOKED,
  STORE_UNREADABLE,
} from "../src/main/licence/words.ts";
import { FakeLicenceServer, fakeBox, goodClaims, makeToken, testKeyPair } from "./licence-fixtures.ts";

const CMP = "6f1c2a9e-1111-4222-8333-944455556666";
const MIN = 60_000;
const DAY = 86_400_000;
const P1 = "photo-key-1";
const P2 = "photo-key-2";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type World = {
  dir: string;
  t: number;
  email: string;
  server: FakeLicenceServer;
  store: LicenceStore;
  licence: Licence;
  logs: unknown[][];
  waits: number[];
  /** Store writes, counted by `onChange`. */
  changes: number;
  signInAs(email: string): void;
};

const dirs: string[] = [];
const worlds: World[] = [];

async function worldOn(
  dir: string,
  o: {
    server?: FakeLicenceServer;
    freshDeviceKey?: boolean;
    box?: SecretBox;
    readFile?: typeof readFile;
    store?: (log: (...a: unknown[]) => void) => LicenceStore;
  } = {},
): Promise<World> {
  const box = o.box ?? fakeBox();
  if (o.freshDeviceKey) await DeviceKey.create(dir, box);
  const logs: unknown[][] = [];
  const log = (...a: unknown[]) => logs.push(a);
  const w = { dir, t: Date.now(), email: "a@b.test", logs, waits: [] as number[], changes: 0 } as World;
  w.server = o.server ?? new FakeLicenceServer({ clock: () => w.t });
  w.store = o.store ? o.store(log) : new LicenceStore(dir, box, log, { rename, readFile: o.readFile });
  w.signInAs = (email) => {
    w.email = email;
  };
  w.licence = new Licence({
    store: w.store,
    box,
    deviceKey: { load: () => DeviceKey.load(dir, box), create: () => DeviceKey.create(dir, box) },
    server: w.server,
    keys: w.server.keys,
    signIn: async (devicePublicKey) => {
      w.server.devicePublicKey = devicePublicKey;
      return { sessionKey: "session-secret-1", email: w.email, computerId: w.server.computerId, computerName: "StudioPC" };
    },
    onChange: () => {
      w.changes += 1;
    },
    now: () => w.t,
    wait: async (ms) => {
      w.waits.push(ms);
    },
    log,
  });
  worlds.push(w);
  return w;
}

async function world(o: { box?: SecretBox; readFile?: typeof readFile } = {}): Promise<World> {
  const dir = mkdtempSync(join(tmpdir(), "ur-licence-"));
  dirs.push(dir);
  const w = await worldOn(dir, o);
  await w.licence.load();
  return w;
}

async function signedIn(x: World, o: { budget?: number } = {}): Promise<void> {
  x.server.budget = o.budget ?? 20;
  await x.licence.signIn();
}

async function signedInWorld(): Promise<World> {
  const x = await world();
  await signedIn(x);
  return x;
}

const SETTINGS: RetouchSettings = { ...DEFAULT_RETOUCH, heal: { ...DEFAULT_RETOUCH.heal, on: true } };

function entryAt(photoKey: string, exportId: string, at: number): SpendEntry {
  const keys = spendKeys(photoKey, SETTINGS, exportId);
  return { ...keys, photoKey, exportId, spentAt: new Date(at).toISOString() };
}

function entry(photoKey: string, exportId = "export-1"): SpendEntry {
  return entryAt(photoKey, exportId, w.t);
}

async function spend(x: World, photoKey: string): Promise<void> {
  await x.licence.ensureForExport("retouch", photoKey);
  await x.licence.recordSpend(entryAt(photoKey, "export-1", x.t));
}

/** A spend with no sync after it: the entry waits in the ledger. */
const spendOffline = spend;

function expOf(token: string): number {
  const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")) as { exp: number };
  return claims.exp * 1000;
}

const renewCalls = (x: World) => x.server.calls.filter((c) => c.path === "app/licence/renew/");

let w: World;
beforeEach(async () => {
  w = await world();
});
afterEach(() => {
  for (const x of worlds.splice(0)) x.licence.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

test("signed out until sign-in; sign-in activates and stores the token", async () => {
  assert.equal(w.licence.state().state, "signedOut");
  await w.licence.signIn();
  assert.deepEqual(w.server.calls.map((c) => c.path), ["app/licence/challenge/", "app/licence/activate/"]);
  const s = w.licence.state(); assert.equal(s.state, "ok"); assert.deepEqual(s.offlineCredits, { left: 20, total: 20 }); assert.equal(s.devicesUsed, 1);
  assert.ok(!JSON.stringify(s).includes(w.server.lastToken) && !JSON.stringify(s).includes("session-secret-1"));
});

test("the activate signature covers the nonce and computer id with the device key", async () => {
  await signedIn(w);
  const challenge = w.server.calls[0]!;
  const activate = w.server.calls[1]!;
  assert.equal(challenge.path, "app/licence/challenge/");
  assert.deepEqual(challenge.body, {});
  assert.match(activate.body.signature, /^[A-Za-z0-9_-]{86}$/);
  assert.match(activate.body.requestKey, UUID);
  assert.match(activate.body.nonce, /^[A-Za-z0-9_-]{43}$/);
  const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: w.server.devicePublicKey! }, format: "jwk" });
  const signed = Buffer.from("ur-licence-v1:" + activate.body.nonce + ":" + CMP, "utf8");
  assert.equal(verify(null, signed, publicKey, Buffer.from(activate.body.signature, "base64url")), true);
  assert.equal(activate.sessionKey, "session-secret-1");
});

test("clock moved back more than 5 minutes is clockBack, 4 minutes is not", async () => {
  await signedIn(w); w.t -= 4 * MIN; assert.equal(w.licence.state().state, "ok");
  w.t -= 2 * MIN; assert.equal(w.licence.state().state, "clockBack");
  w.server.fail("app/licence/", "offline"); await assert.rejects(w.licence.ensureForExport("develop", P1), { code: "clock_back", message: CLOCK_BACK });
  assert.throws(() => w.licence.requireValid(), { code: "clock_back", message: CLOCK_BACK });
});

test("after a good online check the clock-back state clears", async () => {
  await signedIn(w);
  w.server.date = w.t; // the server keeps the real time
  w.t -= 6 * MIN;
  assert.equal(w.licence.state().state, "clockBack");
  await w.licence.ensureForExport("develop", P1);
  assert.equal(w.server.calls.at(-1)!.path, "app/licence/");
  assert.equal(w.licence.state().state, "ok");
});

test("a PC clock 10 minutes slow: an offline restart a minute after sign-in is ok, not clockBack", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-licence-"));
  dirs.push(dir);
  let x!: World;
  const server = new FakeLicenceServer({ clock: () => x.t + 10 * MIN }); // the server is 10 minutes ahead of the PC
  x = await worldOn(dir, { server });
  await x.licence.load();
  await signedIn(x);
  assert.equal(x.licence.state().state, "ok");
  x.licence.stop();
  const again = await worldOn(dir, { server });
  again.t = x.t + MIN;                 // restarted a minute later, offline: no server answer this run
  await again.licence.load();
  assert.equal(again.licence.state().state, "ok");
  again.licence.requireValid();
  assert.equal(server.calls.length, 2);
});

test("an old store without lastLocalAt loads without clockBack", async () => {
  await signedIn(w);
  const { lastLocalAt: _, ...old } = await w.store.read();
  await w.store.write({ ...old, lastTrustedAt: w.t + 10 * MIN } as LicenceFile);
  const x = await worldOn(w.dir, { server: w.server });
  x.t = w.t;
  await x.licence.load();
  assert.equal(x.licence.state().state, "ok");
  assert.equal((await x.store.read()).lastLocalAt, x.t);
});

test("expiring 7 days before exp, expired at exp: develop and tools refused with the words", async () => {
  await signedIn(w);
  const expMs = expOf(w.server.lastToken);
  w.t = expMs - 7 * DAY - 1; assert.equal(w.licence.state().state, "ok");
  w.t = expMs - 7 * DAY; assert.equal(w.licence.state().state, "expiring");
  w.t = expMs; w.server.fail("app/licence/renew/", "offline"); assert.equal(w.licence.state().state, "expired");
  assert.throws(() => w.licence.requireValid(), { code: "licence_expired", message: EXPIRED });
  await assert.rejects(w.licence.ensureForExport("develop", P1), { code: "licence_expired", message: EXPIRED });
});

test("retouch needs budget or a paid photo; develop needs the licence only", async () => {
  await signedIn(w, { budget: 1 }); await w.licence.ensureForExport("retouch", P1); await w.licence.recordSpend(entry(P1));
  assert.deepEqual(w.licence.state().offlineCredits, { left: 0, total: 1 }); assert.equal(w.licence.state().pending, 1);
  await w.licence.ensureForExport("retouch", P1);                      // paid now: free
  await w.licence.recordSpend(entry(P1, "export-2")); assert.equal(w.licence.state().pending, 1);
  await w.licence.ensureForExport("develop", P2);
  w.server.fail("app/licence/challenge/", "offline");
  await assert.rejects(w.licence.ensureForExport("retouch", P2), { code: "offline_credits_used", message: CREDITS_USED });
});

test("budget used up while online: one sync, then the export goes ahead", async () => {
  await signedIn(w, { budget: 1 }); await spend(w, P1); w.server.budget = 20;
  await w.licence.ensureForExport("retouch", P2);
  assert.deepEqual(w.server.calls.at(-1)!.body.ledger.map((e) => e.photoKey), [P1]); assert.equal(w.licence.state().pending, 0);
  assert.equal(renewCalls(w).length, 1);
});

test("the ledger survives a restart", async () => {
  await signedIn(w); await spendOffline(w, P1);
  const again = await worldOn(w.dir, { server: w.server });
  await again.licence.load();
  assert.equal(again.licence.state().state, "ok");
  assert.equal(again.licence.state().pending, 1);
  await again.licence.sync();
  assert.equal(w.server.calls.at(-1)!.path, "app/licence/renew/");
  assert.deepEqual(w.server.calls.at(-1)!.body.ledger.map((e) => e.photoKey), [P1]);
  assert.equal(again.licence.state().pending, 0);
});

test("a 401 keeps the ledger, signs out, and sends it only after the same account signs in again", async () => {
  await signedIn(w); await spendOffline(w, P1); w.server.fail("app/licence/renew/", { code: "app_session_invalid", status: 401 });
  await w.licence.sync(); assert.equal(w.licence.state().state, "signedOut"); assert.equal(w.licence.state().pending, 1);
  w.signInAs("other@b.test"); await w.licence.signIn(); assert.deepEqual(w.server.calls.at(-1)!.body.ledger, []);
  w.signInAs("a@b.test"); await w.licence.signIn(); assert.deepEqual(w.server.calls.at(-1)!.body.ledger.map((e) => e.photoKey), [P1]);
  assert.equal(w.licence.state().pending, 0);
});

test("paidPhotos from the server are merged into the local paid set", async () => {
  w.server.paidPhotos = [P2]; await signedIn(w, { budget: 0 }); await w.licence.ensureForExport("retouch", P2);
  await assert.rejects(w.licence.ensureForExport("retouch", P1), { code: "offline_credits_used" });
});

test("a copied store with another device key is refused", async () => {
  await signedIn(w); const other = await worldOn(w.dir, { freshDeviceKey: true, server: w.server });   // same licence.bin, new device-key.bin
  await other.licence.load(); assert.equal(other.licence.state().state, "signedOut");
  await assert.rejects(other.licence.ensureForExport("develop", P1), { code: "licence_required" });
});

test("revocation codes drop the token and say revoked; a revoked device is not re-activated by itself", async () => {
  for (const code of ["licence_revoked", "no_free_place", "computer_blocked", "device_key_mismatch"]) {
    const w = await signedInWorld(); w.server.fail("app/licence/renew/", { code, status: 409, message: "Gone." });
    await w.licence.sync({ manual: true }); assert.equal(w.licence.state().state, "revoked");
    const n = w.server.calls.length; await w.licence.sync(); assert.equal(w.server.calls.length, n);
    assert.throws(() => w.licence.requireValid(), { code: "licence_required" });
  }
});

const EVERY_PLACE = "Every place on your licence is in use. Free one under Manage devices. You can sign in here 24 hours later.";
const FREE_FROM = "A place on your licence is free from 24 Dec, 09:05. Sign in again then.";
const BLOCKED = "This computer is blocked. Contact Ultimate Retoucher support.";
const WRONG_KEY = "This computer’s sign-in no longer matches the licence. Sign in again.";
const REFUSED_AT = new Date(2026, 11, 23, 12, 0).getTime();
/** Half a minute past 09:04: a sign-in at 09:04 would be refused again, so the words say 09:05. */
const WAIT = { cooldownUntil: new Date(2026, 11, 24, 9, 4, 30).toISOString() };
const WAIT_OVER = { cooldownUntil: new Date(2026, 11, 23, 11, 59).toISOString() };

for (const [step, code, extras, words] of [
  // At its sign-in this computer asks for a place it never had.
  ["activate", "no_free_place", {}, EVERY_PLACE],
  ["activate", "no_free_place", WAIT, FREE_FROM],
  ["activate", "no_free_place", WAIT_OVER, EVERY_PLACE],
  ["activate", "no_free_place", { cooldownUntil: "soon" }, EVERY_PLACE],
  ["activate", "computer_blocked", {}, BLOCKED],
  ["activate", "device_key_mismatch", {}, WRONG_KEY],
  // A renewal never asks for a new place: with "no_free_place" this computer's own place was freed. The time in the answer
  // is the wait of the licence it was on, perhaps an old one: the next sign-in brings the right one.
  ["renew", "no_free_place", {}, REVOKED],
  ["renew", "no_free_place", WAIT, REVOKED],
  ["renew", "licence_revoked", {}, REVOKED],
  ["renew", "computer_blocked", {}, BLOCKED],
  ["renew", "device_key_mismatch", {}, WRONG_KEY],
] as const) {
  test(`refused at ${step} with ${code} ${JSON.stringify(extras)}: the true reason, also after a restart, until a good sign-in`, async () => {
    w.t = REFUSED_AT;
    if (step === "renew") await signedIn(w);
    w.server.fail(`app/licence/${step}/`, { code, status: 409, message: "The server’s words.", extras });
    await (step === "renew" ? w.licence.sync({ manual: true }) : w.licence.signIn());
    const again = await worldOn(w.dir, { server: w.server });
    again.t = w.t;
    await again.licence.load();
    for (const { licence } of [w, again]) {
      assert.equal(licence.state().state, "revoked");
      assert.equal(licence.state().message ?? REVOKED, words);
      assert.throws(() => licence.requireValid(), { code: "licence_required", message: words });
    }
    await again.licence.signIn();
    assert.deepEqual([again.licence.state().state, again.licence.state().message], ["ok", null]);
  });
}

test("a computer refused by an app from before the reasons were kept still says it was removed", async () => {
  await signedIn(w);
  await w.store.write({ ...(await w.store.read()), token: null, revoked: true, message: null });
  const again = await worldOn(w.dir, { server: w.server });
  await again.licence.load();
  assert.deepEqual([again.licence.state().state, again.licence.state().message], ["revoked", null]);
  assert.throws(() => again.licence.requireValid(), { code: "licence_required", message: REVOKED });
});

test("a lost renew answer is retried with the same requestKey", async () => {   // Review Focus 1
  await signedIn(w); w.server.fail("app/licence/renew/", "lost");
  await assert.rejects(w.licence.sync({ manual: true }), { code: "offline", message: OFFLINE_SIGN_IN });
  await w.licence.sync({ manual: true });
  const keys = renewCalls(w).map((c) => c.body.requestKey);
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.equal(w.server.issued, 2 /* activate + one renew */);
  assert.equal(w.licence.state().state, "ok");
});

test("a lost activate answer is retried with the same requestKey", async () => {   // Review Focus 1
  w.server.fail("app/licence/activate/", "lost");
  await assert.rejects(w.licence.signIn(), { code: "offline" });
  await w.licence.sync({ manual: true });
  const keys = w.server.calls.filter((c) => c.path === "app/licence/activate/").map((c) => c.body.requestKey);
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.equal(w.server.issued, 1);
  assert.equal(w.licence.state().state, "ok");
});

test("two syncs at once make one request", async () => {   // Review Focus 4
  await signedIn(w); await Promise.all([w.licence.sync({ manual: true }), w.licence.sync({ manual: true })]);
  assert.equal(renewCalls(w).length, 1);
});

test("sign out frees the place, sends the ledger and forgets the session", async () => {
  await signedIn(w); await spendOffline(w, P1); await w.licence.signOutAndFree();
  assert.equal(w.server.calls.at(-1)!.path, "app/licence/deactivate/"); assert.equal(w.server.calls.at(-1)!.body.ledger.length, 1);
  assert.equal(w.licence.state().state, "signedOut"); assert.equal(w.licence.state().pending, 0);
  const n = w.server.calls.length; await w.licence.sync({ manual: true }); assert.equal(w.server.calls.length, n);
});

test("sign out offline refuses with the words and keeps everything", async () => {
  await signedIn(w); await spendOffline(w, P1); w.server.fail("app/licence/deactivate/", "offline");
  await assert.rejects(w.licence.signOutAndFree(), { code: "offline", message: OFFLINE_SIGN_OUT });
  assert.equal(w.licence.state().state, "ok"); assert.equal(w.licence.state().pending, 1);
});

test("no protected storage is noKeyStore and sign-in refuses", async () => {
  const x = await world({ box: fakeBox({ available: false }) });
  assert.equal(x.licence.state().state, "noKeyStore");
  await assert.rejects(x.licence.signIn(), { code: "no_key_store", message: NO_KEY_STORE });
  assert.throws(() => x.licence.requireValid(), { code: "licence_required", message: NO_KEY_STORE });
  assert.equal(x.server.calls.length, 0);
});

test("nothing secret is logged", async () => {
  await signedIn(w);
  const tokens = [w.server.lastToken];
  await w.licence.sync({ manual: true }); tokens.push(w.server.lastToken);
  w.server.fail("app/licence/renew/", "offline"); await assert.rejects(w.licence.sync({ manual: true }));
  w.server.badToken = true; await w.licence.sync({ manual: true }); tokens.push(w.server.lastToken);
  w.server.fail("app/licence/renew/", { code: "server_error", status: 500 }); await assert.rejects(w.licence.sync({ manual: true }));
  w.server.fail("app/licence/renew/", { code: "app_session_invalid", status: 401 }); await w.licence.sync({ manual: true });
  assert.ok(w.logs.length > 0);
  const text = JSON.stringify(w.logs.map((l) => l.map(String)));
  for (const t of tokens) assert.ok(!text.includes(t));
  assert.ok(!text.includes("session-secret-1") && !text.includes("PRIVATE KEY"));
});

test("a token that does not verify is logged and the old file is kept", async () => {
  await signedIn(w); const before = w.licence.state();
  w.server.badToken = true; await w.licence.sync({ manual: true });
  assert.ok(w.logs.some((l) => l.includes("The server sent a licence this app can’t check.")));
  assert.deepEqual(w.licence.state(), before);
});

test("a malformed activate or renew answer is handled like a token that does not verify", async () => {
  const good = { licence: null, balance: 30, paidPhotos: [], token: "x", expiresAt: "", budget: 20 };
  const bodies: unknown[] = [
    null, "text", {}, { ...good, token: undefined }, { ...good, token: "" }, { ...good, token: 7 },
    { ...good, paidPhotos: undefined }, { ...good, paidPhotos: "p" }, { ...good, paidPhotos: [1] },
    { ...good, licence: undefined }, { ...good, licence: "full" }, { ...good, licence: [] },
  ];
  await signedIn(w); await spend(w, P1);
  for (const body of bodies) {
    const before = w.licence.state(); const n = w.logs.length;
    w.server.malformedNext = { body };
    await w.licence.sync({ manual: true });
    assert.deepEqual(w.licence.state(), before, JSON.stringify(body));
    assert.equal((await w.store.read()).requestKey, null);
    assert.equal(w.licence.state().pending, 1);
    assert.ok(w.logs.slice(n).some((l) => l.includes("malformed_answer") && l.every((part) => typeof part === "string")));
  }
  await w.licence.sync({ manual: true });
  const keys = renewCalls(w).map((c) => c.body.requestKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(w.licence.state().pending, 0);
  assert.equal(w.licence.state().state, "ok");
});

test("licence_busy keeps the token and retries the same requestKey", async () => {
  await signedIn(w); w.server.fail("app/licence/renew/", { code: "licence_busy", status: 409 });
  await w.licence.sync({ manual: true });          // one wait (injected `wait`, 0 ms in tests), then the same key again
  const keys = renewCalls(w).map((c) => c.body.requestKey);
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.equal(w.licence.state().state, "ok");
  assert.deepEqual(w.waits, [3_000]);
  assert.equal(w.server.calls.filter((c) => c.path === "app/licence/challenge/").length, 3);
});

test("challenge_expired is repeated once with a new challenge", async () => {
  await signedIn(w); w.server.fail("app/licence/renew/", { code: "challenge_expired", status: 409 });
  await w.licence.sync({ manual: true });
  const renews = renewCalls(w);
  assert.equal(renews.length, 2); assert.notEqual(renews[0]!.body.nonce, renews[1]!.body.nonce);
  assert.equal(renews[0]!.body.requestKey, renews[1]!.body.requestKey);
  assert.equal(w.licence.state().state, "ok");
});

test("a ledger over 500 entries goes in batches of 500, oldest first, and clears only on settled answers", async () => {
  await signedIn(w, { budget: 2000 });
  const iid = (JSON.parse(Buffer.from(w.server.lastToken.split(".")[1]!, "base64url").toString("utf8")) as { iid: string }).iid;
  const file = await w.store.read();
  const start = w.t - 1201 * 1000;
  const items: LedgerItem[] = Array.from({ length: 1201 }, (_, i) => ({
    ...entryAt(`bulk-${i}`, "export-1", start + i * 1000), email: "a@b.test", sub: "sub", iid,
  }));
  await w.store.write({ ...file, ledger: items });
  const x = await worldOn(w.dir, { server: w.server });
  await x.licence.load();
  assert.equal(x.licence.state().pending, 1201);
  await x.licence.sync({ manual: true });
  const renews = renewCalls(w);
  assert.deepEqual(renews.map((c) => c.body.ledger.length), [500, 500, 201]);
  assert.equal(renews[0]!.body.ledger[0]!.spentAt, new Date(start).toISOString());
  assert.equal(renews[0]!.body.ledger[0]!.photoKey, "bulk-0");
  assert.deepEqual(Object.keys(renews[0]!.body.ledger[0]!).sort(), ["exportId", "holdKey", "photoKey", "settingsKey", "spentAt", "tools"]);
  assert.equal(new Set(renews.map((c) => c.body.requestKey)).size, 3);
  assert.equal(x.licence.state().pending, 0);

  await spend(x, "late-1"); await spend(x, "late-2");
  w.server.noSettled = true;
  await x.licence.sync({ manual: true });
  assert.equal(renewCalls(w).length, 4);
  assert.equal(x.licence.state().pending, 2);
});

test("a server message for no_licence or cooldown shows as the account message", async () => {
  for (const code of ["no_licence", "cooldown"]) {
    const x = await world();
    x.server.fail("app/licence/activate/", { code, status: 409, message: "Words from the server." });
    await x.licence.signIn();
    assert.equal(x.licence.state().message, "Words from the server.");
    assert.equal(x.licence.state().state, "signedOut");
  }
});

test("Renew now offline says the server can’t be reached; a background sync does not throw", async () => {
  await signedIn(w); const before = w.licence.state();
  w.server.fail("app/licence/challenge/", "offline");
  await assert.rejects(w.licence.sync({ manual: true }), { code: "offline", message: OFFLINE_SIGN_IN });
  w.server.fail("app/licence/", "offline");
  await w.licence.sync();
  assert.deepEqual(w.licence.state(), before);
});

test("GET app/licence/ with licence null counts as revoked", async () => {
  await signedIn(w); w.server.licenceNull = true;
  await w.licence.sync();
  assert.equal(w.server.calls.at(-1)!.path, "app/licence/");
  assert.equal(w.licence.state().state, "revoked");
});

test("ensureForQueue: the licence first, then credits only when none are left for an unpaid photo", async () => {
  await assert.rejects(w.licence.ensureForQueue([{ kind: "develop", photoKey: P1 }]), { code: "licence_required" });
  await signedIn(w, { budget: 1 });
  await w.licence.ensureForQueue([{ kind: "retouch", photoKey: P1 }, { kind: "retouch", photoKey: P2 }]);
  await w.licence.recordSpend(entry(P1));
  await w.licence.ensureForQueue([{ kind: "retouch", photoKey: P1 }, { kind: "develop", photoKey: P2 }]);
  w.server.fail("app/licence/challenge/", "offline");
  await assert.rejects(w.licence.ensureForQueue([{ kind: "retouch", photoKey: P2 }]), { code: "offline_credits_used", message: CREDITS_USED });
});

test("spendKeys: one settings key whatever the key order, the tools that are on", () => {
  const a = spendKeys(P1, SETTINGS, "export-1");
  const shuffled = JSON.parse(JSON.stringify({ fabric: SETTINGS.fabric, heal: SETTINGS.heal, v: 2, volume: SETTINGS.volume, dodgeBurn: SETTINGS.dodgeBurn, skinTone: SETTINGS.skinTone, eyeBrilliance: SETTINGS.eyeBrilliance, eyeVessels: SETTINGS.eyeVessels })) as RetouchSettings;
  const b = spendKeys(P1, shuffled, "export-1");
  assert.equal(a.settingsKey, b.settingsKey);
  assert.match(a.settingsKey, /^[0-9a-f]{64}$/);
  assert.match(a.holdKey, /^[0-9a-f]{64}$/);
  assert.notEqual(spendKeys(P1, SETTINGS, "export-2").holdKey, a.holdKey);
  assert.deepEqual(a.tools, ["heal"]);
  assert.deepEqual(spendKeys(P1, { ...SETTINGS, eyeVessels: { on: true, amount: 100 } }, "export-1").tools, ["heal", "eyeVessels"]);
});

test("an unreadable store starts signed out and nothing is written over it", async () => {
  const busy = (async () => {
    throw Object.assign(new Error("busy"), { code: "EBUSY" });
  }) as unknown as typeof readFile;
  const x = await world({ readFile: busy });
  assert.equal(x.licence.state().state, "signedOut");
  assert.equal(x.licence.state().message, STORE_UNREADABLE);
  await assert.rejects(x.licence.signIn(), { code: "store_unreadable", message: STORE_UNREADABLE });
  await assert.rejects(x.licence.sync({ manual: true }), { code: "store_unreadable" });
  await assert.rejects(x.licence.recordSpend(entryAt(P1, "export-1", x.t)), { code: "store_unreadable" });
  await assert.rejects(x.licence.ensureForExport("develop", P1), { code: "licence_required" });
  assert.equal(existsSync(join(x.dir, "licence.bin")), false);
  assert.deepEqual(readdirSync(x.dir), []);
  assert.equal(x.server.calls.length, 0);
  assert.ok(x.logs.some((l) => l.join(" ").includes("EBUSY")));
});

test("spends recorded after a lost renew wait for a new requestKey; the retry resends exactly the first items", async () => {
  await signedIn(w); await spend(w, P1);
  w.server.fail("app/licence/renew/", "lost");
  await assert.rejects(w.licence.sync({ manual: true }), { code: "offline" });
  await spend(w, P2);
  assert.equal(w.licence.state().pending, 2);
  await w.licence.sync();
  const renews = renewCalls(w);
  assert.equal(renews.length, 3);
  assert.equal(renews[1]!.body.requestKey, renews[0]!.body.requestKey);
  assert.deepEqual(renews[0]!.body.ledger.map((e) => e.photoKey), [P1]);
  assert.deepEqual(renews[1]!.body.ledger.map((e) => e.photoKey), [P1]);
  assert.notEqual(renews[2]!.body.requestKey, renews[0]!.body.requestKey);
  assert.deepEqual(renews[2]!.body.ledger.map((e) => e.photoKey), [P2]);
  assert.equal(w.server.replayMismatches, 0);
  assert.deepEqual(w.server.paidPhotos, [P1, P2]);
  assert.equal(w.licence.state().pending, 0);
});

test("the fake server refuses a replayed requestKey with other ledger entries", async () => {
  await signedIn(w);
  const activate = w.server.calls[1]!;
  await assert.rejects(
    w.server.request("POST", "app/licence/activate/", { body: { ...activate.body, ledger: [entry(P2)] }, sessionKey: "session-secret-1" }),
    { code: "invalid", status: 400 },
  );
  assert.equal(w.server.replayMismatches, 1);
});

test("a good online answer trusts the server time even when lastTrustedAt is ahead of it", async () => {
  await signedIn(w);
  const expMs = expOf(w.server.lastToken);
  for (const ahead of [w.t + DAY, expMs + DAY]) {
    const file = await w.store.read();
    await w.store.write({ ...file, lastTrustedAt: ahead, lastLocalAt: ahead }); // a clock that ran fast, then corrected
    const x = await worldOn(w.dir, { server: w.server });
    x.t = w.t;
    await x.licence.load();
    assert.equal(x.licence.state().state, "clockBack");
    await x.licence.sync();
    assert.equal(x.licence.state().state, "ok");
    assert.ok(!x.logs.some((l) => l.includes("The server sent a licence this app can’t check.")));
    assert.equal((await x.store.read()).lastTrustedAt, x.t);
    assert.equal((await x.store.read()).lastLocalAt, x.t);
  }
});

test("local time is recorded at load, so setting the clock back after expiry is clockBack", async () => {
  await signedIn(w);
  const expMs = expOf(w.server.lastToken);
  const later = await worldOn(w.dir, { server: w.server });
  later.t = expMs + DAY;
  await later.licence.load();
  assert.equal(later.licence.state().state, "expired");
  assert.equal((await later.store.read()).lastTrustedAt, expMs + DAY);
  const back = await worldOn(w.dir, { server: w.server });
  back.t = expMs - DAY;
  await back.licence.load();
  assert.equal(back.licence.state().state, "clockBack");
});

test("export checks record local time, at most one write a minute", async () => {
  await signedIn(w); const n = w.changes;
  w.t += 2 * MIN; await w.licence.ensureForExport("develop", P1);
  assert.equal(w.changes, n + 1);
  assert.equal((await w.store.read()).lastTrustedAt, w.t);
  w.t += 10_000; await w.licence.ensureForExport("develop", P1); w.licence.requireValid();
  await w.licence.ensureForQueue([{ kind: "develop", photoKey: P1 }]);
  assert.equal(w.changes, n + 1);
  w.t += MIN; await w.licence.ensureForQueue([{ kind: "develop", photoKey: P1 }]);
  assert.equal(w.changes, n + 2);
  assert.equal((await w.store.read()).lastTrustedAt, w.t);
});

/** A store whose next write fails once when told to. */
class FlakyStore extends LicenceStore {
  failNext = false;
  override async write(file: LicenceFile): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    }
    await super.write(file);
  }
}

test("a failed lowering write leaves no flag behind: a later local write never lowers lastTrustedAt", async () => {
  await signedIn(w);
  const ahead = w.t + DAY;
  await w.store.write({ ...(await w.store.read()), lastTrustedAt: ahead });
  let flaky!: FlakyStore;
  const x = await worldOn(w.dir, {
    server: w.server,
    store: (log) => (flaky = new FlakyStore(w.dir, fakeBox(), log)),
  });
  x.t = w.t;
  await x.licence.load();
  flaky.failNext = true;               // the write that would store the server time fails
  await x.licence.sync();
  assert.equal(w.server.calls.at(-1)!.path, "app/licence/");
  assert.equal((await x.store.read()).lastTrustedAt, ahead);
  x.t = w.t - 10 * MIN;                // offline, clock set back while the app is open
  await x.licence.recordSpend(entryAt(P1, "export-1", x.t));
  assert.equal((await x.store.read()).lastTrustedAt, ahead);
  assert.equal(x.licence.state().state, "clockBack");
});

test("a 400 invalid drops the request key, keeps the entries, and the next sync sends them under a new key", async () => {
  await signedIn(w); await spend(w, P1);
  w.server.fail("app/licence/renew/", { code: "invalid", status: 400 });
  await w.licence.sync();
  assert.equal((await w.store.read()).requestKey, null);
  assert.equal(w.licence.state().pending, 1);
  assert.ok(w.logs.some((l) => l.includes("invalid") && l.every((part) => typeof part === "string")));
  await w.licence.sync();
  const renews = renewCalls(w);
  assert.equal(renews.length, 2);
  assert.notEqual(renews[0]!.body.requestKey, renews[1]!.body.requestKey);
  assert.deepEqual(renews[1]!.body.ledger.map((e) => e.photoKey), [P1]);
  assert.equal(w.licence.state().pending, 0);
});

test("the account state has the licence's plan, and none without a licence", async () => {
  const w = await world();
  assert.equal(w.licence.state().plan, null);
  await signedIn(w);
  assert.equal(w.licence.state().plan, "free");
  w.server.plan = "pro";
  await w.licence.sync({ manual: true });
  assert.equal(w.licence.state().plan, "pro");
  await w.licence.signOutAndFree();
  assert.equal(w.licence.state().plan, null);
});

test("paid tells which photos were paid already", async () => {
  const w = await signedInWorld();
  assert.equal(w.licence.paid(P1), false);
  await spend(w, P1);
  assert.deepEqual([w.licence.paid(P1), w.licence.paid(P2)], [true, false]);
});

// ---------------------------------------------------------------- the account's id

const ACCOUNT = "11111111-1111-4111-8111-111111111111";

/** Another account and its computer: the server keeps one per account and machine. */
const OTHER = { accountId: "99999999-9999-4999-8999-999999999999", computerId: "7a2d3b0f-1111-4222-8333-944455556666" };
const NO_PLACE = { code: "no_free_place", status: 409 };

test("the account's id comes with the licence, and only while someone is signed in", async () => {
  const x = await world();
  assert.equal(x.licence.accountId, null);
  await signedIn(x);
  assert.equal(x.licence.accountId, ACCOUNT);
  // Another account signs in without an answer: the old licence's account is not taken for the new one's.
  x.server.fail("app/licence/challenge/", "offline");
  x.signInAs("b@b.test");
  Object.assign(x.server, OTHER);
  await x.licence.signIn().catch(() => undefined);
  assert.deepEqual([x.licence.sessionKey !== null, x.licence.accountId], [true, null]);
  await x.licence.sync();
  assert.equal(x.licence.accountId, OTHER.accountId);
  await x.licence.signOutAndFree();
  assert.equal(x.licence.accountId, null);
});

test("the account's id stays when its licence is taken away, also one a file has only in the licence", async () => {
  const x = await signedInWorld();
  const { accounts: _accounts, ...older } = await x.store.read();
  await x.store.write(older as LicenceFile);
  const y = await worldOn(x.dir, { server: x.server });
  y.t = x.t; // no time has passed, so nothing is written before the licence is taken away
  await y.licence.load();
  assert.equal(y.licence.accountId, ACCOUNT);
  x.server.fail("app/licence/renew/", { code: "licence_revoked", status: 403 });
  await y.licence.sync({ manual: true });
  assert.deepEqual([y.licence.state().state, y.licence.accountId], ["revoked", ACCOUNT]);
});

for (const [why, path, how] of [
  ["has no free place", "app/licence/activate/", NO_PLACE],
  ["loses the connection", "app/licence/challenge/", "offline"],
] as const) {
  test(`an account that signs in again is known although its activation ${why}`, async () => {
    const x = await signedInWorld();
    const { computerId } = x.server;
    // Kept by itself: ids only, and also while another account is signed in.
    assert.deepEqual((await x.store.read()).accounts, { [computerId]: ACCOUNT });
    await x.licence.signOutAndFree();
    Object.assign(x.server, OTHER);
    x.server.fail(path, how);
    await x.licence.signIn().catch(() => undefined);
    assert.deepEqual([x.licence.sessionKey !== null, x.licence.accountId], [true, null]);
    await x.licence.signOutAndFree();

    Object.assign(x.server, { accountId: ACCOUNT, computerId });
    x.server.fail(path, how);
    await x.licence.signIn().catch(() => undefined);
    assert.deepEqual([(await x.store.read()).token, x.licence.accountId], [null, ACCOUNT]);
    // At the next start too, with a session and no licence.
    const y = await worldOn(x.dir, { server: x.server });
    await y.licence.load();
    assert.deepEqual([y.licence.state().plan, y.licence.accountId], [null, ACCOUNT]);
  });
}

test("the computer is licensed only while its licence is valid, also when the account is known", async () => {
  const x = await world();
  assert.equal(x.licence.licensed, false);
  await signedIn(x);
  assert.equal(x.licence.licensed, true);
  x.t += 31 * DAY;
  assert.deepEqual([x.licence.state().state, x.licence.accountId, x.licence.licensed], ["expired", ACCOUNT, false]);
  await x.licence.sync();
  assert.equal(x.licence.licensed, true);
  await x.licence.signOutAndFree();
  x.server.fail("app/licence/activate/", { code: "cooldown", status: 409 });
  await x.licence.signIn().catch(() => undefined);
  assert.deepEqual([x.licence.accountId, x.licence.licensed], [ACCOUNT, false]);
  await x.licence.sync();
  assert.equal(x.licence.licensed, true);
});

test("the account id that an older build kept leaves the file at the first write", async () => {
  const x = await signedInWorld();
  await x.store.write({ ...(await x.store.read()), accountId: ACCOUNT } as LicenceFile);
  const kept = async () => Object.hasOwn(JSON.parse(fakeBox().decrypt(await readFile(join(x.dir, "licence.bin")))), "accountId");
  assert.equal(await kept(), true);
  const y = await worldOn(x.dir, { server: x.server });
  await y.licence.load();
  Object.assign(x.server, OTHER);
  x.server.fail("app/licence/activate/", NO_PLACE);
  await y.licence.signIn().catch(() => undefined);
  assert.deepEqual([await kept(), y.licence.accountId], [false, null]);
});

test("no account is learned from a licence that can't be checked", async () => {
  const x = await world();
  x.server.badToken = true;
  await signedIn(x);
  assert.equal(x.licence.accountId, null);
  // Nor from one that is in the file already.
  const unknown = testKeyPair();
  const claims = goodClaims({ cmp: x.server.computerId, dev: x.server.devicePublicKey! });
  await x.store.write({ ...(await x.store.read()), token: makeToken(claims, { privateKey: unknown.privateKey, kid: x.server.signing.kid }) });
  const y = await worldOn(x.dir, { server: x.server });
  await y.licence.load();
  await y.licence.signOutAndFree();
  y.server.fail("app/licence/activate/", NO_PLACE);
  y.server.devicePublicKey = x.server.devicePublicKey;
  await y.licence.signIn();
  assert.deepEqual([y.licence.sessionKey !== null, y.licence.accountId, (await y.store.read()).accounts], [true, null, {}]);
});

test("a valid licence's own account wins over the stored one, and puts it right", async () => {
  const x = await signedInWorld();
  await x.store.write({ ...(await x.store.read()), accounts: { [CMP]: OTHER.accountId } });
  const y = await worldOn(x.dir, { server: x.server });
  y.t = x.t; // no time has passed, so the start writes nothing
  await y.licence.load();
  assert.equal(y.licence.accountId, ACCOUNT);
  await y.licence.signOutAndFree();
  assert.deepEqual((await y.store.read()).accounts, { [CMP]: ACCOUNT });
});

test("a sign-in that names no computer gives no account", async () => {
  const x = await signedInWorld();
  await x.licence.signOutAndFree();
  Object.assign(x.server, { computerId: null });
  await x.licence.signIn();
  assert.deepEqual([x.licence.sessionKey !== null, x.licence.accountId], [true, null]);
});
