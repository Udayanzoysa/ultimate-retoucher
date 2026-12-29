import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Capabilities } from "../src/main/cloud/capabilities.ts";
import { EngineChoice } from "../src/main/engine-choice.ts";
import { RetouchError } from "../src/main/errors.ts";
import { ExportStart } from "../src/main/export-start.ts";
import { ServerError, type ServerLike } from "../src/main/licence/server.ts";
import { NEEDS_SIGN_IN } from "../src/main/licence/words.ts";
import type { EngineId } from "../src/shared/catalogue.ts";
import type { Plan, Result } from "../src/shared/contract.ts";
import { DEFAULT_RECIPE } from "../src/shared/raw.ts";
import { exportWith } from "../src/renderer/export-start.ts";
import { RawEdits } from "../src/renderer/raw-waiting.ts";
import { capabilitiesBody } from "./cloud-fixtures.ts";
import { jpeg, queueWorld as anyQueue, type QueueWorld as AnyQueue } from "./export-world.ts";

const CHANGED = "The engine changed. Check the export box and start again.";
const refusal = (message: string) => (error: unknown) => error instanceof RetouchError && error.message === message;

/** `account`: who is signed in, by id. */
type QueueWorld = AnyQueue & { account: { accountId: string | null } };
/** A queue with the cloud's rows, for an account that is signed in. */
function queueWorld(run: (w: QueueWorld) => Promise<void>) {
  const account = { accountId: "account-1" as string | null };
  const client = Object.assign(account, { licensed: true, answers: async () => false, forAccount: () => assert.fail("nothing is sent") });
  return anyQueue((w) => run({ ...w, account }), 1, { cloud: { client } });
}

/** The export start as main makes it, on this account; the queue is paused, so what is queued stays to be seen. */
function startOn(w: QueueWorld, plan: Plan) {
  const o = { offline: false, signedOut: false, asked: 0, licensed: [] as string[][], meanwhile: () => {} };
  const server: ServerLike = {
    request: async <T>() => {
      o.asked += 1;
      o.meanwhile();
      if (o.offline) throw new ServerError("offline", "The server can’t be reached.", 0);
      return { data: capabilitiesBody({ plan, allowed: plan === "pro" }) as T, date: null };
    },
  };
  const licence = {
    requireValid: () => { if (o.signedOut) throw new RetouchError("licence_missing", NEEDS_SIGN_IN); },
    ensureForQueue: async (items: { kind: string }[]) => { o.licensed.push(items.map((item) => item.kind)); },
  };
  const capabilities = new Capabilities(server, { sessionKey: "s", state: () => ({ plan }) });
  const start = new ExportStart({
    exporter: w.exporter, licence, engineChoice: new EngineChoice({ library: w.library, licence, capabilities }),
    findTemplate: () => jpeg({ folder: { mode: "chosen", path: w.folder } }),
  });
  w.exporter.pause();
  return { o, run: (ids: string[], engine: unknown, price: unknown = null) => start.start(ids, "ready-client-jpeg", engine, price) };
}
const cloudSession = (w: QueueWorld) => w.library.setSessionEngine(w.sessionId, "retouch4me");
const queued = (w: QueueWorld): EngineId[] => w.library.unfinishedExports().map((row) => row.engine);

test("a free account's export in a cloud session queues nothing", queueWorld(async (w) => {
  const { run } = startOn(w, "free");
  cloudSession(w);
  await assert.rejects(run([w.photo("a.jpg")], "retouch4me"), refusal("Retouch4me Cloud is part of Pro."));
  assert.deepEqual(queued(w), []);
}));

test("an offline Pro account's export in a cloud session queues nothing", queueWorld(async (w) => {
  const { o, run } = startOn(w, "pro");
  cloudSession(w);
  o.offline = true;
  await assert.rejects(run([w.photo("a.jpg")], "retouch4me"), refusal("Connect to the internet to use Retouch4me Cloud."));
  assert.deepEqual(queued(w), []);
}));

test("a signed-out account's export in a cloud session queues nothing, and the server is not asked", queueWorld(async (w) => {
  const { o, run } = startOn(w, "pro");
  cloudSession(w);
  o.signedOut = true;
  await assert.rejects(run([w.photo("a.jpg")], "retouch4me"), refusal(NEEDS_SIGN_IN));
  assert.deepEqual([queued(w), o.asked], [[], 0]);
}));

test("an export whose shown engine differs from the session's is refused", queueWorld(async (w) => {
  const { o, run } = startOn(w, "pro");
  const id = w.photo("a.jpg");
  await assert.rejects(run([id], "retouch4me"), refusal(CHANGED));
  cloudSession(w);
  await assert.rejects(run([id], "local"), refusal(CHANGED));
  for (const forged of [undefined, "cloud"]) await assert.rejects(run([id], forged), refusal("That request isn’t valid."));
  assert.deepEqual([queued(w), o.asked, o.licensed], [[], 0, []]);
}));

test("an engine changed while the server is asked is refused too", queueWorld(async (w) => {
  const { o, run } = startOn(w, "pro");
  cloudSession(w);
  o.meanwhile = () => w.library.setSessionEngine(w.sessionId, "local");
  await assert.rejects(run([w.photo("a.jpg")], "retouch4me"), refusal(CHANGED));
  assert.deepEqual(queued(w), []);
}));

test("an allowed export is queued on the engine that was shown; only our own asks for local credits", queueWorld(async (w) => {
  const { o, run } = startOn(w, "pro");
  await run([w.photo("a.jpg")], "local");
  assert.deepEqual([queued(w), o.asked, o.licensed], [["local"], 0, [["develop"]]]);
  cloudSession(w);
  await run([w.photo("b.jpg")], "retouch4me", 2);
  assert.deepEqual([queued(w), o.asked, o.licensed.length], [["local", "retouch4me"], 1, 1]);
}));

test("the price the Export box showed is on every row of a cloud export, and on none of our own engine", queueWorld(async (w) => {
  const { run } = startOn(w, "pro");
  const prices = () => w.library.unfinishedExports().map((row) => row.remote);
  await run([w.photo("a.jpg")], "local", 2);
  assert.deepEqual(prices(), [null]);
  cloudSession(w);
  await run([w.photo("b.jpg"), w.photo("c.jpg")], "retouch4me", 2);
  assert.deepEqual(prices(), [null, ...Array(2).fill({ unitCredits: 2, account: "account-1" })]);
  await assert.rejects(run([w.photo("d.jpg")], "retouch4me", "2"), refusal("That request isn’t valid."));
}));

test("a cloud export for which the Export box showed no price queues nothing", queueWorld(async (w) => {
  const { run } = startOn(w, "pro");
  cloudSession(w);
  await assert.rejects(run([w.photo("a.jpg")], "retouch4me", null), refusal("The price is not available right now."));
  assert.deepEqual(queued(w), []);
}));

test("a cloud export whose account has gone while the server is asked queues nothing; our own engine's goes on", queueWorld(async (w) => {
  const { o, run } = startOn(w, "pro");
  cloudSession(w);
  o.meanwhile = () => { w.account.accountId = null; };
  await assert.rejects(run([w.photo("a.jpg")], "retouch4me", 2), refusal(NEEDS_SIGN_IN));
  assert.deepEqual(queued(w), []);
  w.library.setSessionEngine(w.sessionId, "local");
  await run([w.photo("b.jpg")], "local");
  assert.deepEqual(queued(w), ["local"]);
}));

test("a folder that is gone queues nothing", queueWorld(async (w) => {
  const { run } = startOn(w, "pro");
  w.folder = join(w.dir, "none");
  await assert.rejects(run([w.library.addPhoto(w.sessionId, "C:/x/a.jpg", "a.jpg").id], "local"), RetouchError);
  assert.deepEqual(queued(w), []);
  mkdirSync(w.folder);
}));

// ---------------------------------------------------------------- the window's side

test("the window sends the engine and the price it shows, and reads what the account may use again after a refusal", async () => {
  const sent: unknown[][] = [];
  let read = 0;
  const answer = (result: Result<void>) => async (...args: unknown[]) => { sent.push(args); return result; };
  const box = { photoIds: ["p"], templateId: "t", engine: "retouch4me" as const, unitCredits: 2 };
  assert.equal(await exportWith(answer({ ok: true, value: undefined }), box, () => { read += 1; }, still), null);
  assert.deepEqual([sent, read], [[[["p"], "t", "retouch4me", 2]], 0]);
  assert.equal(await exportWith(answer({ ok: false, code: "x", message: "No." }), box, () => { read += 1; }, still), "No.");
  assert.equal(read, 1);
});

/** No Camera RAW change waits. */
const still = async (): Promise<Result<void>> => ({ ok: true, value: undefined });

test("an export waits for the Camera RAW change that is still waiting, and queues nothing when it is refused", async () => {
  const order: string[] = [];
  let answer: Result<void> = { ok: true, value: undefined };
  const edits = new RawEdits({ send: async () => { order.push("setRaw"); await null; order.push("answered"); return answer; }, changed: () => {} });
  const start = async (): Promise<Result<void>> => { order.push("exportPhotos"); return { ok: true, value: undefined }; };
  const box = { photoIds: ["p1"], templateId: "t", engine: "local" as const, unitCredits: null };
  const refresh = () => { order.push("refresh"); };
  edits.move({ photoId: "p1", recipe: DEFAULT_RECIPE }); // a slider let go of nothing yet: the 300 ms are running
  assert.equal(await exportWith(start, box, refresh, () => edits.flush()), null);
  assert.deepEqual(order.splice(0), ["setRaw", "answered", "exportPhotos"]);

  answer = { ok: false, code: "invalid", message: "That request isn’t valid." };
  edits.now({ photoId: "p1", recipe: DEFAULT_RECIPE }); // already on its way when Export is pressed
  assert.equal(await exportWith(start, box, refresh, () => edits.flush()), "That request isn’t valid.");
  assert.deepEqual(order, ["setRaw", "answered"]);
});
