import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { Capabilities } from "../src/main/cloud/capabilities.ts";
import { EngineChoice } from "../src/main/engine-choice.ts";
import type { EngineLike } from "../src/main/engine.ts";
import { RetouchError } from "../src/main/errors.ts";
import { ServerError, type ServerLike } from "../src/main/licence/server.ts";
import { defaultCloudTools } from "../src/shared/cloud-tools.ts";
import type { Plan } from "../src/shared/contract.ts";
import { DEFAULT_RETOUCH, parseRetouch, type RetouchSettings } from "../src/shared/retouch.ts";
import { capabilitiesBody } from "./cloud-fixtures.ts";
import { jpeg, poolOf, queueWorld, statuses, until, type QueueWorld } from "./export-world.ts";

const OFFLINE = "Connect to the internet to use Retouch4me Cloud.";
const PRO = "Retouch4me Cloud is part of Pro.";
const refusal = (message: string) => (error: unknown) => error instanceof RetouchError && error.message === message;

/** The engine choice as main makes it, on this account and server. */
function choiceOn(w: QueueWorld, plan: Plan = "free") {
  const o = {
    plan, offline: false, valid: true, asked: 0,
    /** Set to hold the server's answer back. */
    gate: Promise.resolve(),
  };
  const server: ServerLike = {
    request: async <T>() => {
      o.asked += 1;
      await o.gate;
      if (o.offline) throw new ServerError("offline", "The server can’t be reached.", 0);
      return { data: capabilitiesBody({ plan: o.plan, allowed: o.plan === "pro" }) as T, date: null };
    },
  };
  const capabilities = new Capabilities(server, { sessionKey: "s", state: () => ({ plan: o.plan }) });
  const requireValid = () => {
    if (!o.valid) throw new RetouchError("licence_expired", "expired");
  };
  return { o, choice: new EngineChoice({ library: w.library, licence: { requireValid }, capabilities }) };
}

const heal = (over: object = {}): RetouchSettings => parseRetouch({ v: 2, heal: { on: true, amount: 100, sensitivity: 50, evenTone: 0, hand: [] }, ...over });

/** An engine that notes the settings it is given and writes the file. */
class Noting implements EngineLike {
  settings: (RetouchSettings | null)[] = [];
  failNext = false;
  async request<T>(_cmd: string, args: object): Promise<T> {
    const { source, part, retouch } = args as { source: string; part: string; retouch?: { settings: RetouchSettings } };
    this.settings.push(retouch?.settings ?? null);
    if (this.failNext) {
      this.failNext = false;
      throw new RetouchError("engine_failed", "It failed.");
    }
    const bytes = readFileSync(source);
    writeFileSync(part, bytes);
    return { sha256: createHash("sha256").update(bytes).digest("hex") } as T;
  }
}

// ---------------------------------------------------------------- the choice

test("a free account cannot set the cloud engine through the bridge", queueWorld(async (w) => {
  const { choice } = choiceOn(w, "free");
  await assert.rejects(choice.choose(w.sessionId, "retouch4me"), refusal(PRO));
  assert.equal(w.library.sessionEngine(w.sessionId), "local");
  await assert.rejects(choice.requireAllowed("retouch4me"), refusal(PRO));
}));

test("an offline pro account cannot set the cloud engine", queueWorld(async (w) => {
  const { o, choice } = choiceOn(w, "pro");
  o.offline = true;
  await assert.rejects(choice.choose(w.sessionId, "retouch4me"), refusal(OFFLINE));
  assert.equal(w.library.sessionEngine(w.sessionId), "local");
}));

test("a pro account that went offline since the last answer can neither choose nor start the cloud", queueWorld(async (w) => {
  const { o, choice } = choiceOn(w, "pro");
  await choice.choose(w.sessionId, "retouch4me");
  o.offline = true;
  await assert.rejects(choice.requireAllowed("retouch4me"), refusal(OFFLINE));
  await assert.rejects(choice.choose(w.library.addSession("Other", "folder").id, "retouch4me"), refusal(OFFLINE));
}));

test("the engine choice is kept per session and defaults to our engine", queueWorld(async (w) => {
  const { o, choice } = choiceOn(w, "pro");
  const other = w.library.addSession("Other", "folder").id;
  await choice.choose(w.sessionId, "retouch4me");
  assert.deepEqual([w.library.sessionEngine(w.sessionId), w.library.sessionEngine(other)], ["retouch4me", "local"]);
  // Our own engine needs neither the server nor a licence.
  Object.assign(o, { offline: true, valid: false, asked: 0 });
  await choice.choose(w.sessionId, "local");
  await choice.requireAllowed("local");
  assert.equal(w.library.sessionEngine(w.sessionId), "local");
  assert.equal(o.asked, 0);
}));

test("without a valid licence the cloud is refused before the server is asked", queueWorld(async (w) => {
  const { o, choice } = choiceOn(w, "pro");
  o.valid = false;
  await assert.rejects(choice.choose(w.sessionId, "retouch4me"), refusal("expired"));
  await assert.rejects(choice.requireAllowed("retouch4me"), refusal("expired"));
  assert.equal(o.asked, 0);
}));

test("a wrong engine or session from the window is refused", queueWorld(async (w) => {
  const { choice } = choiceOn(w, "pro");
  for (const [sessionId, engine] of [[w.sessionId, "cloud"], [w.sessionId, undefined], [randomUUID(), "retouch4me"], ["x", "local"]]) {
    await assert.rejects(choice.choose(sessionId, engine), refusal("That request isn’t valid."));
  }
  assert.equal(w.library.sessionEngine(w.sessionId), "local");
}));

test("our engine chosen while the cloud is still being checked wins", queueWorld(async (w) => {
  const { o, choice } = choiceOn(w, "pro");
  let answer!: () => void;
  o.gate = new Promise((resolve) => { answer = resolve; });
  const cloud = choice.choose(w.sessionId, "retouch4me");
  await choice.choose(w.sessionId, "local");
  answer();
  await cloud;
  assert.equal(w.library.sessionEngine(w.sessionId), "local");
}));

// ---------------------------------------------------------------- the rows

test("rows carry the engine and the resolved selection they were queued with", queueWorld(async (w) => {
  const id = w.photo("a.jpg");
  w.library.setRetouch(id, heal({ fabric: { on: true, amount: 100, creases: 60, colour: 30, marks: [] } }));
  w.library.setCloudTools(id, { ...defaultCloudTools(), mattifier: { on: true, amount: 80 } });
  w.exporter.pause();
  const [row] = w.library.batchExports(w.exporter.exportPhotos([id, w.photo("b.jpg")], jpeg(), "local"));
  assert.equal(row!.engine, "local");
  assert.deepEqual(row!.selection!.tools, [{ id: "heal", amount: 100, sensitivity: 50, evenTone: 0 }]);
  assert.deepEqual(row!.selection!.skipped, [{ id: "fabric", reason: "no_marks" }]);
  assert.deepEqual(row!.selection!.unavailable, [{ id: "mattifier", reason: "not_on_engine" }]);
  assert.deepEqual(row!.retouch, row!.selection!.settings);
  // A change made afterwards does not reach the row.
  w.library.setRetouch(id, parseRetouch({ v: 2 }));
  assert.deepEqual(w.library.export(row!.id)!.selection, row!.selection);
}));

test("changing the session's engine afterwards does not change queued rows", queueWorld(async (w) => {
  w.exporter.pause();
  const batch = w.exporter.exportPhotos([w.photo("a.jpg"), w.photo("b.jpg")], jpeg(), "local");
  w.library.setSessionEngine(w.sessionId, "retouch4me");
  assert.deepEqual(w.library.batchExports(batch).map((row) => row.engine), ["local", "local"]);
  w.exporter.resume();
  await w.exporter.idle();
  const rows = w.library.batchExports(batch);
  assert.deepEqual(statuses(rows), ["done", "done"]);
  assert.deepEqual(rows.map((row) => row.engine), ["local", "local"]);
}));

const failing = new Noting();
test("retry keeps the row's engine", queueWorld(async (w) => {
  const id = w.photo("a.jpg");
  w.library.setRetouch(id, heal());
  failing.failNext = true;
  const batch = w.exporter.exportPhotos([id], jpeg(), "local");
  await w.exporter.idle();
  const [failed] = w.library.batchExports(batch);
  assert.equal(failed!.status, "failed");
  w.library.setSessionEngine(w.sessionId, "retouch4me");
  w.library.setRetouch(id, parseRetouch({ v: 2 }));
  await w.exporter.retry(failed!.id);
  await w.exporter.idle();
  const [done] = w.library.batchExports(batch);
  assert.deepEqual([done!.status, done!.engine, done!.selection], ["done", "local", failed!.selection]);
  assert.deepEqual(failing.settings, [failed!.selection!.settings, failed!.selection!.settings]);
}, 1, { pool: poolOf(failing) }));

const noting = new Noting();
test("a ticked tool the engine cannot run is not sent to the engine and the others are", queueWorld(async (w) => {
  const id = w.photo("a.jpg");
  w.library.setRetouch(id, heal({ fabric: { on: true, amount: 100, creases: 60, colour: 30, marks: [] }, skinTone: { on: true, amount: 0 } }));
  w.library.setCloudTools(id, { ...defaultCloudTools(), whiteTeeth: { on: true, amount: 100 } });
  const only = w.photo("b.jpg");
  w.library.setRetouch(only, parseRetouch({ v: 2, fabric: { on: true, amount: 100, creases: 60, colour: 30, marks: [] } }));
  // What the licence is asked for follows what runs: a photo with nothing to do spends no credit.
  assert.deepEqual(w.exporter.licenceItems([id, only]).map((item) => item.kind), ["retouch", "develop"]);
  const batch = w.exporter.exportPhotos([id, only], jpeg(), "local");
  await w.exporter.idle();
  assert.deepEqual(statuses(w.library.batchExports(batch)), ["done", "done"]);
  const [sent, none] = noting.settings;
  assert.deepEqual([sent!.heal.on, sent!.fabric.on, sent!.skinTone.on], [true, false, false]);
  assert.equal(none, null);
  assert.deepEqual(Object.keys(sent!).sort(), Object.keys(parseRetouch({ v: 2 })).sort());
}, 1, { pool: poolOf(noting) }));

// ---------------------------------------------------------------- rows of the cloud

test("photos of sessions with different engines are not exported together", queueWorld(async (w) => {
  const other = w.library.addSession("Other", "folder").id;
  const elsewhere = w.library.addPhoto(other, "C:/x/b.jpg", "b.jpg").id;
  w.library.setSessionEngine(other, "retouch4me");
  assert.throws(() => w.exporter.engineOf([w.photo("a.jpg"), elsewhere]), refusal("That request isn’t valid."));
}));

test("a cloud row never runs on our engine, also when there is no way to the server", queueWorld(async (w) => {
  const id = w.photo("a.jpg");
  const [row] = w.library.addExports(randomUUID(), [{
    photoId: id, kind: "export", templateId: null, template: jpeg().body, retouch: null, raw: null, engine: "retouch4me", selection: null,
  }]);
  w.exporter.resume();
  await until(() => w.library.export(row!.id)!.status === "failed");
  await w.exporter.idle();
  assert.equal(w.library.export(row!.id)!.message, "Retouch4me Cloud is not open yet.");
  assert.deepEqual(w.started(), []);
}));

test("Save back of a session set to the cloud is refused, never run on our engine instead", queueWorld(async (w) => {
  const id = w.photo("a.tif");
  w.library.updatePhoto(id, { format: "tiff", snapshotPath: "C:/snap/a.tif" });
  assert.equal(w.exporter.saveBackPhotos([id]).length, 1);
  assert.deepEqual(w.exporter.leftOut(w.exporter.saveBackPhotos([id])), []);
  w.library.setRetouch(id, { ...DEFAULT_RETOUCH, fabric: { ...DEFAULT_RETOUCH.fabric, on: true } });
  assert.deepEqual(w.exporter.leftOut(w.exporter.saveBackPhotos([id])), [{ id: "fabric", reason: "no_marks", photos: 1 }]);
  // A Fabric that changes nothing is said to be set to 0, and is neither run nor paid.
  w.library.setRetouch(id, { ...DEFAULT_RETOUCH, fabric: { on: true, amount: 100, creases: 0, colour: 0, marks: [[0.5, 0.5, 0.01]] } });
  assert.deepEqual(w.exporter.leftOut(w.exporter.saveBackPhotos([id])), [{ id: "fabric", reason: "amount_zero", photos: 1 }]);
  assert.equal(w.exporter.licenceItems([id])[0]!.kind, "develop");
  w.library.setSessionEngine(w.sessionId, "retouch4me");
  assert.throws(() => w.exporter.saveBack([id]), refusal("Save back works only with Ultimate Retoucher processing. Choose it under Processing first."));
  assert.deepEqual(w.library.unfinishedExports(), []);
}));
