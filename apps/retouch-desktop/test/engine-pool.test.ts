import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { defaultWorkers, EnginePool } from "../src/main/engine-pool.ts";
import type { RetouchError } from "../src/main/errors.ts";
import { fakeEngines, jpeg, parts, queueWorld, statuses, until, type Noted } from "./export-world.ts";

const failure = (work: Promise<unknown>): Promise<RetouchError> =>
  work.then(() => { throw new Error("expected a rejection"); }, (error: RetouchError) => error);

/** A pool of fake engines, stopped at the end. */
const withPool = (size: number, run: (pool: EnginePool, made: ReturnType<typeof fakeEngines>) => Promise<void>) => async () => {
  const made = fakeEngines();
  const pool = new EnginePool(made.make, size);
  try {
    await run(pool, made);
  } finally {
    await pool.close();
  }
};
/** A piece of work that ends when it is told to, and says when it runs. */
function held() {
  let finish!: () => void;
  const over = new Promise<void>((resolve) => { finish = resolve; });
  const work = { running: false, finish, run: async () => { work.running = true; await over; work.running = false; } };
  return work;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** The most exports that ran at once, and the photos that ever ran on two engines at once. */
function overlap(notes: Noted[]): { most: number; twice: string[] } {
  const now: string[] = [];
  const twice: string[] = [];
  let most = 0;
  for (const { event, source } of notes) {
    if (event === "end") now.splice(now.indexOf(source), 1);
    else {
      if (now.includes(source)) twice.push(basename(source));
      now.push(source);
      most = Math.max(most, now.length);
    }
  }
  return { most, twice };
}

test("the pool runs as many photos at once as its size, and makes engines only when they are needed", withPool(2, async (pool, made) => {
  assert.equal(made.engines.length, 0);
  const [a, b, c] = [held(), held(), held()];
  const all = [pool.run("a", a.run), pool.run("b", b.run), pool.run("c", c.run)];
  await tick();
  assert.deepEqual([a.running, b.running, c.running, made.engines.length], [true, true, false, 2]);
  a.finish();
  await all[0];
  await tick();
  assert.equal(c.running, true);
  b.finish();
  c.finish();
  await Promise.all(all);
  assert.equal(made.engines.length, 2);
}));

test("a photo that is running waits for its own turn, and does not hold up another photo", withPool(3, async (pool) => {
  const [first, second, other] = [held(), held(), held()];
  const all = [pool.run("a", first.run), pool.run("a", second.run), pool.run("b", other.run)];
  await tick();
  assert.deepEqual([first.running, second.running, other.running], [true, false, true]);
  first.finish();
  await all[0];
  await tick();
  assert.equal(second.running, true);
  second.finish();
  other.finish();
  await Promise.all(all);
}));

test("work gives its answer or its error, and its engine is free again after both", withPool(1, async (pool, made) => {
  assert.equal(await pool.run("a", async () => 7), 7);
  assert.equal((await failure(pool.run("a", async () => { throw new Error("no"); }))).message, "no");
  assert.equal((await failure(pool.run("a", () => { throw new Error("at once"); }))).message, "at once");
  assert.equal((await pool.run("a", (engine) => engine.request<{ echo: number }>("ingest", { echo: 1 }))).echo, 1);
  assert.equal(made.engines.length, 1);
}));

test("a smaller size closes idle engines now and busy ones when they are done", withPool(3, async (pool, made) => {
  // Two engines are busy until the test lets them go.
  const dir = mkdtempSync(join(tmpdir(), "ur-pool-"));
  const go = join(dir, "go");
  const hello = (id: string, args: object = {}) => pool.run(id, (engine) => engine.request("ingest", args));
  const all = [hello("a"), hello("b", { hold: go }), hello("c", { hold: go })];
  try {
    await all[0];
    pool.resize(1);
    await until(() => made.children[0]!.exitCode !== null);
    assert.deepEqual(made.children.slice(1).map((child) => child.exitCode), [null, null]);
    writeFileSync(go, "");
    await Promise.all(all);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await until(() => made.children.filter((child) => child.exitCode !== null).length === 2);
  await hello("d");
  assert.equal(made.children.length, 3); // The engine that was kept runs the next one.
}));

test("cancel ends only the engine of that photo, and drops the photo's waiting work", withPool(2, async (pool, made) => {
  const slow = pool.run("a", (engine) => engine.request("ingest", { sleep: 5000 }));
  const waiting = pool.run("a", async () => "never");
  const other = pool.run("b", (engine) => engine.request<{ echo: string }>("ingest", { sleep: 100, echo: "b" }));
  const errors = Promise.all([failure(slow), failure(waiting)]);
  await until(() => made.children.length === 2);
  pool.cancel("a");
  assert.deepEqual((await errors).map((error) => error.code), ["cancelled", "cancelled"]);
  assert.equal((await other).echo, "b");
  assert.equal(made.children[1]!.exitCode, null);
  pool.cancel("nobody");
}));

test("an engine that keeps stopping gets no more photos while another one works", withPool(2, async (pool, made) => {
  const crash = (id: string) => failure(pool.run(id, (engine) => engine.request("ingest", { crash: true })));
  for (let i = 0; i < 4; i += 1) assert.equal((await crash("a")).code, "engine_stopped");
  assert.equal(made.engines[0]!.keepsStopping, true);
  for (let i = 0; i < 3; i += 1) assert.equal(await pool.run("b", (engine) => engine.request("ingest", {}).then(() => "ok")), "ok");
  assert.equal(made.engines.length, 2);
  // Once every engine keeps stopping, the reason is given.
  assert.equal(pool.keepsStopping, false);
  for (let i = 0; i < 4; i += 1) await crash("b");
  assert.equal((await crash("c")).message, "The image engine keeps stopping. Restart Ultimate Retoucher.");
  assert.equal(pool.keepsStopping, true);
  // New ones are made in their place only when it is told to.
  pool.renew();
  assert.equal(pool.keepsStopping, false);
  assert.equal(await pool.run("c", (engine) => engine.request("ingest", {}).then(() => "ok")), "ok");
  assert.equal(made.engines.length, 3);
}));

test("a closed pool ends its engines and refuses work", withPool(2, async (pool, made) => {
  const running = failure(pool.run("a", (engine) => engine.request("ingest", { sleep: 60_000 })));
  await until(() => made.children.length === 1);
  await pool.close();
  assert.equal((await running).code, "engine_stopped");
  assert.equal((await failure(pool.run("b", async () => 1))).code, "engine_stopped");
}));

test("an engine that cannot be made fails that work only", async () => {
  const pool = new EnginePool(() => { throw new Error("no engine"); }, 1);
  assert.equal((await failure(pool.run("a", async () => 1))).message, "no engine");
  assert.equal((await failure(pool.run("a", async () => 1))).message, "no engine");
  await pool.close();
});

test("defaultWorkers follows the computer, from 1 to 4", () => {
  const GB = 1024 ** 3;
  assert.equal(defaultWorkers({ cores: 4, memory: 8 * GB }), 1);
  assert.equal(defaultWorkers({ cores: 16, memory: 4 * GB }), 1);
  assert.equal(defaultWorkers({ cores: 16, memory: 8 * GB }), 2);
  assert.equal(defaultWorkers({ cores: 8, memory: 64 * GB }), 2);
  assert.equal(defaultWorkers({ cores: 32, memory: 64 * GB }), 4);
});

// ---------------------------------------------------------------- the queue on several engines

test("two workers run two photos at the same time and never one photo twice", queueWorld(async (w) => {
  const [a, b, c] = ["A.jpg", "B.jpg", "C.jpg"].map((name) => w.photo(name, { sleep: 200 }));
  // A is queued three times, in two batches.
  const first = w.exporter.exportPhotos([a!, b!, c!], jpeg(), "local");
  const second = w.exporter.exportPhotos([a!], jpeg({ suffix: "_Two" }), "local");
  const third = w.exporter.exportPhotos([a!, c!], jpeg({ suffix: "_Three" }), "local");
  await w.exporter.idle();

  const rows = [first, second, third].flatMap((id) => w.library.batchExports(id));
  assert.deepEqual(statuses(rows), Array(6).fill("done"));
  assert.deepEqual(overlap(w.noted()), { most: 2, twice: [] });
  assert.equal(w.engines.length, 2);
  for (const row of rows) {
    assert.equal(row.attempts, 1);
    assert.ok(row.createdAt <= row.startedAt! && row.startedAt! <= row.finishedAt!);
    // The time it waited for its own photo or for an engine is not processing time.
    assert.ok(Date.parse(row.finishedAt!) - Date.parse(row.startedAt!) >= 190);
  }
}, 2));

test("the same output name is never given to two rows", queueWorld(async (w) => {
  const chosen = join(w.dir, "out");
  const folders = Array.from({ length: 8 }, (_, i) => join(w.dir, `card${i}`));
  // Names that differ only in case are one name on Windows and macOS.
  const ids = folders.map((folder, i) => w.photo(i % 2 ? "IMG_1.jpg" : "img_1.jpg", { sleep: 20 }, folder));
  mkdirSync(chosen);
  const batchId = w.exporter.exportPhotos(ids, jpeg({ folder: { mode: "chosen", path: chosen } }), "local");
  await w.exporter.idle();

  const rows = w.library.batchExports(batchId);
  assert.deepEqual(statuses(rows), Array(8).fill("done"));
  const low = (names: string[]) => new Set(names.map((name) => name.toLowerCase()));
  assert.equal(low(rows.map((row) => row.targetPath!)).size, 8);
  assert.equal(readdirSync(chosen).length, 8);
  // The names were different before the engine began: a part file is named after the output it is for.
  assert.equal(low(w.noted().filter((n) => n.event === "start").map((n) => basename(n.part).replace(/\.[0-9a-f-]{36}\.part$/, ""))).size, 8);
  for (const [i, row] of rows.entries()) assert.equal(readFileSync(row.targetPath!, "utf8"), `out:${readFileSync(join(folders[i]!, i % 2 ? "IMG_1.jpg" : "img_1.jpg"), "utf8")}`);
}, 4));

test("one crashed engine fails one row and the others finish", queueWorld(async (w) => {
  const ids = [w.photo("A.jpg", { sleep: 60 }), w.photo("B.jpg", { crash: true }), w.photo("C.jpg", { sleep: 60 }), w.photo("D.jpg")];
  const batchId = w.exporter.exportPhotos(ids, jpeg(), "local");
  await w.exporter.idle();

  const rows = w.library.batchExports(batchId);
  assert.deepEqual(statuses(rows), ["done", "failed", "done", "done"]);
  assert.equal(rows[1]!.message, "The image engine stopped. Try again.");
  assert.deepEqual([rows[1]!.targetPath, rows[1]!.sha256], [null, null]);
  assert.deepEqual(parts(w.folder), []);
}, 2));

test("setWorkers(1) drains what runs and then goes one at a time", queueWorld(async (w) => {
  // The first three run long enough to overlap, however slowly their processes start.
  const ids = Array.from({ length: 6 }, (_, i) => w.photo(`IMG_${i}.jpg`, { sleep: i < 3 ? 1500 : 30 }));
  const batchId = w.exporter.exportPhotos(ids, jpeg(), "local");
  await until(() => w.started().length === 3);
  w.exporter.setWorkers(1);
  assert.equal(w.exporter.workers, 1);
  await w.exporter.idle();

  assert.deepEqual(statuses(w.library.batchExports(batchId)), Array(6).fill("done"));
  const notes = w.noted();
  assert.equal(overlap(notes).most, 3);
  assert.equal(overlap(notes.slice(notes.findIndex((n) => n.source.endsWith("IMG_3.jpg")))).most, 1);
  // The three that ran are done before the next one starts.
  assert.deepEqual(notes.slice(0, 6).map((n) => n.event), ["start", "start", "start", "end", "end", "end"]);
}, 3));

test("setWorkers keeps 1 to 4, saves the choice, and more workers start at once", queueWorld(async (w) => {
  const ids = Array.from({ length: 4 }, (_, i) => w.photo(`IMG_${i}.jpg`, { sleep: 150 }));
  w.exporter.exportPhotos(ids, jpeg(), "local");
  assert.equal(w.library.nextWaiting(9).length, 3);
  w.exporter.setWorkers(9);
  assert.equal(w.exporter.workers, 4);
  assert.equal(w.library.nextWaiting(9).length, 0);
  assert.equal(w.restart().workers, 4);
  w.exporter.setWorkers(0);
  assert.deepEqual([w.exporter.workers, w.library.setting("exportWorkers")], [1, "1"]);
  await w.exporter.idle();
}));

test("cancel kills only the engines of that batch", queueWorld(async (w) => {
  const mine = [w.photo("A.jpg", { sleep: 60_000 }), w.photo("B.jpg", { sleep: 60_000 }), w.photo("C.jpg")];
  const other = w.photo("D.jpg", { sleep: 2000 });
  const kept = w.exporter.exportPhotos([other], jpeg(), "local");
  const batchId = w.exporter.exportPhotos(mine, jpeg(), "local");
  await until(() => w.started().length === 3);
  w.exporter.cancelBatch(batchId);
  assert.equal(w.library.batchExports(batchId)[2]!.status, "stopped");
  await w.exporter.idle();

  assert.deepEqual(w.library.batchExports(batchId).map((row) => [row.status, row.message, row.partPath]), Array(3).fill(["stopped", "Cancelled.", null]));
  assert.equal(w.library.batchExports(kept)[0]!.status, "done");
  // The other batch's engine never stopped: one process ran that photo from start to end.
  assert.equal(w.noted().filter((n) => n.source.endsWith("D.jpg")).length, 2);
  assert.equal(w.children.length, 3);
  assert.deepEqual(parts(w.folder), []);
}, 3));

test("a name in use when the export is queued is still never written over, with several workers", queueWorld(async (w) => {
  const ids = ["A.jpg", "B.jpg"].map((name) => w.photo(name));
  writeFileSync(join(w.folder, "A_Final.jpg"), "old");
  w.exporter.exportPhotos(ids, jpeg(), "local");
  await w.exporter.idle();
  assert.equal(readFileSync(join(w.folder, "A_Final.jpg"), "utf8"), "old");
  assert.deepEqual(readdirSync(w.folder).sort(), ["A.jpg", "A_Final-2.jpg", "A_Final.jpg", "B.jpg", "B_Final.jpg"]);
}, 2));
