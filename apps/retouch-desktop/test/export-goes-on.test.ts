import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { RetouchError } from "../src/main/errors.ts";
import type { ExportGate, ExporterOptions } from "../src/main/exporter.ts";
import type { ExportChange, ExportRow } from "../src/main/library.ts";
import { DEFAULT_RETOUCH } from "../src/shared/retouch.ts";
import { clock, failingWrites, jpeg, parts, queueWorld, statuses, until, type QueueWorld } from "./export-world.ts";

/** How the export queue goes on, or stops and says so, when something around it fails for a while. */

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** A row that is `working` although no exporter runs it. */
function stuckRow(w: QueueWorld, photoId: string, change: ExportChange = {}): ExportRow {
  const row = waitingRow(w, photoId);
  w.library.updateExport(row.id, { status: "working", startedAt: "2026-12-26T10:00:00.000Z", attempts: 1, ...change });
  return row;
}
const waitingRow = (w: QueueWorld, photoId: string): ExportRow => w.library.addExports(randomUUID(), [{
  photoId, kind: "export", templateId: "ready-client-jpeg", template: jpeg().body, retouch: null, raw: null,
}])[0]!;

/** Runs `run` with an exporter whose timer the test moves. */
function timed(run: (w: QueueWorld, time: ReturnType<typeof clock>) => Promise<void>) {
  const time = clock();
  return queueWorld((w) => run(w, time), 1, { later: time.later });
}

/** Queues 8 photos, and makes the library unwritable while the second is exported, until nothing runs. */
async function outage(w: QueueWorld) {
  const go = join(w.dir, "go");
  const ids = Array.from({ length: 8 }, (_, i) => w.photo(`IMG_${i}.jpg`, i === 1 ? { hold: go } : {}));
  const batchId = w.exporter.exportPhotos(ids, jpeg(), "local");
  await until(() => w.started().length === 2);
  const writes = failingWrites(w);
  writes.refuse = () => true;
  writeFileSync(go, "");
  await w.exporter.idle();
  return { batchId, writes, rows: () => statuses(w.library.batchExports(batchId)) };
}

test("the queue goes on by itself after the library was unwritable for a moment", timed(async (w, time) => {
  const { writes, rows } = await outage(w);
  assert.deepEqual(rows().slice(0, 3), ["done", "working", "waiting"]);
  assert.deepEqual([w.exporter.busy, w.exporter.paused], [false, false]);

  // While it still can't be written it is tried now and then, not all the time.
  const before = writes.refused;
  time.pass(4999);
  await w.exporter.idle();
  assert.equal(writes.refused, before);
  for (let i = 0; i < 3; i += 1) {
    time.pass(5000);
    await w.exporter.idle();
  }
  assert.ok(writes.refused > before && writes.refused - before <= 12, `${writes.refused - before} tries`);

  writes.refuse = () => false;
  time.pass(5000);
  await w.exporter.idle();
  // The photo that was to get its name while nothing could be written failed, and made no file.
  assert.deepEqual(rows(), ["done", "failed", ...Array(6).fill("done")]);
  assert.equal(w.started().length, 8);
  assert.equal(readdirSync(w.folder).length, 8 + 7);
}));

test("a paused queue does not start by itself", timed(async (w, time) => {
  const { writes, rows } = await outage(w);
  w.exporter.pause();
  writes.refuse = () => false;
  time.pass(60_000);
  await w.exporter.idle();
  assert.equal(w.started().length, 2);
  assert.equal(rows().filter((status) => status === "waiting").length, 6);
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual(rows(), ["done", "failed", ...Array(6).fill("done")]);
}));

test("the queue goes on by itself after the library could not be read for a moment", timed(async (w, time) => {
  const go = join(w.dir, "go");
  const batchId = w.exporter.exportPhotos([w.photo("A.jpg", { hold: go }), w.photo("B.jpg")], jpeg(), "local");
  await until(() => w.started().length === 1);
  const { library } = w;
  const real = { next: library.nextWaiting, unfinished: library.batchUnfinished, working: library.workingExports, count: library.unfinishedCount };
  const locked = () => { throw new Error("database is locked"); };
  Object.assign(library, { nextWaiting: locked, batchUnfinished: locked, workingExports: locked, unfinishedCount: locked });
  writeFileSync(go, "");
  await w.exporter.idle();
  Object.assign(library, { nextWaiting: real.next, batchUnfinished: real.unfinished, workingExports: real.working, unfinishedCount: real.count });
  time.pass(5000);
  await w.exporter.idle();
  assert.deepEqual(statuses(library.batchExports(batchId)), ["done", "done"]);
}));

test("with nothing left to do no timer is set, and none is left when the app closes", async () => {
  let planned = 0;
  const later: ExporterOptions["later"] = () => { planned += 1; return () => { planned -= 1; }; };
  await queueWorld(async (w) => {
    w.exporter.exportPhotos([w.photo("A.jpg")], jpeg(), "local");
    await w.exporter.idle();
    assert.equal(planned, 0);
    await outage(w);
    assert.equal(planned, 1);
  }, 1, { later })();
  assert.equal(planned, 0);
});

for (const [how, cancel] of [
  ["cancel", (w, row) => w.exporter.cancel(row.id)],
  ["cancel all", (w, row) => w.exporter.cancelBatch(row.batchId)],
] as [string, (w: QueueWorld, row: ExportRow) => Promise<void>][]) {
  test(`${how} of a stuck row starts what it held back`, queueWorld(async (w) => {
    const photo = w.photo("A.jpg");
    const stuck = stuckRow(w, photo);
    const held = waitingRow(w, photo);
    await cancel(w, stuck);
    await w.exporter.idle();
    assert.deepEqual([w.library.export(stuck.id)!.status, w.library.export(held.id)!.status], ["stopped", "done"]);
  }));
}

test("a finished file whose time is later than now finished now, and its start is not known", queueWorld(async (w) => {
  const file = join(w.folder, "A_Final.jpg");
  writeFileSync(file, "finished");
  const ahead = new Date(Date.now() + 3_600_000);
  utimesSync(file, ahead, ahead);
  const row = stuckRow(w, w.photo("A.jpg"), { targetPath: file, sha256: sha256(file) });
  const before = new Date().toISOString();
  await w.restart().recover();
  const { status, startedAt, finishedAt } = w.library.export(row.id)!;
  assert.deepEqual([status, startedAt], ["done", null]);
  assert.ok(before <= finishedAt! && finishedAt! <= new Date().toISOString(), finishedAt!);
}));

test("how an item ended is written when the app closes, if it could not be before", queueWorld(async (w) => {
  const batchId = w.exporter.exportPhotos([w.photo("A.jpg", { sleep: 60_000 }), w.photo("B.jpg")], jpeg(), "local");
  await until(() => w.started().length === 1);
  const writes = failingWrites(w);
  writes.refuse = () => true;
  await w.exporter.cancel(w.library.batchExports(batchId)[0]!.id);
  await w.exporter.idle();
  assert.equal(w.library.batchExports(batchId)[0]!.status, "working");
  writes.refuse = () => false;
  await w.exporter.close(w.pool.close());
  assert.deepEqual(w.library.batchExports(batchId).map((row) => [row.status, row.message]), [["stopped", "Cancelled."], ["waiting", null]]);
}));

// ---------------------------------------------------------------- credits

/** A licence without internet and with this many credits left: it counts as `Licence` does. */
function credits(left: number) {
  const paid = new Set<string>();
  const gate = {
    asked: 0,
    ensureForExport: async (_kind, key, running) => {
      gate.asked += 1;
      await Promise.resolve();
      const kept = new Set(running.filter((other) => !paid.has(other) && other !== key)).size;
      if (!paid.has(key) && left <= kept) throw new RetouchError("offline_credits_used", "No credits.");
    },
    recordSpend: async ({ photoKey }) => {
      if (paid.has(photoKey)) return;
      paid.add(photoKey);
      left -= 1;
    },
    batchFinished: () => {},
  } as ExportGate & { asked: number };
  return gate;
}
/** Photos with Heal on, so each needs a credit. */
function paying(w: QueueWorld, orders: Parameters<QueueWorld["photo"]>[1][]): string[] {
  return orders.map((order, i) => {
    const id = w.photo(`IMG_${i}.jpg`, order);
    const retouch = structuredClone(DEFAULT_RETOUCH);
    retouch.heal.on = true;
    w.library.setRetouch(id, retouch);
    return id;
  });
}
const outcome = (w: QueueWorld, ...batchIds: string[]) => batchIds.flatMap((id) => w.library.batchExports(id)).map((row) => [row.status, row.message]);
/** Queues the photos as two batches: the others only when the first has started, so that it is the first to ask for a credit. */
async function firstThenRest(w: QueueWorld, [first, ...rest]: string[]): Promise<[string, string]> {
  const one = w.exporter.exportPhotos([first!], jpeg(), "local");
  await until(() => w.started().length === 1);
  return [one, w.exporter.exportPhotos(rest, jpeg(), "local")];
}

function withCredits(left: number, workers: number, run: (w: QueueWorld, gate: ReturnType<typeof credits>) => Promise<void>) {
  const gate = credits(left);
  return queueWorld((w) => run(w, gate), workers, { licence: gate });
}

test("a row waits for the running paying one before it is refused, and gets the credit that one did not use", withCredits(1, 2, async (w, gate) => {
  const go = join(w.dir, "go");
  const batches = await firstThenRest(w, paying(w, [{ hold: go, fail: { code: "refused", message: "No." } }, {}]));
  await until(() => w.started().length === 1 && gate.asked === 2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(outcome(w, ...batches)[1], ["working", null]);
  writeFileSync(go, "");
  await w.exporter.idle();
  assert.deepEqual(outcome(w, ...batches), [["failed", "No."], ["done", null]]);
}));

test("a row is refused for credits once the running paying one has used the last", withCredits(1, 2, async (w) => {
  const batches = await firstThenRest(w, paying(w, [{ sleep: 50 }, {}]));
  await w.exporter.idle();
  assert.deepEqual(outcome(w, ...batches), [["done", null], ["failed", "No credits."]]);
}));

test("rows that wait for the same credit do not wait for each other, or ask all the time", withCredits(1, 4, async (w, gate) => {
  const go = join(w.dir, "go");
  const batchId = w.exporter.exportPhotos(paying(w, [{ hold: go, fail: { code: "refused", message: "No." } }, {}, {}, {}]), jpeg(), "local");
  await until(() => w.started().length === 1 && gate.asked >= 4);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(gate.asked <= 16, `${gate.asked} times asked`);
  writeFileSync(go, "");
  await w.exporter.idle();
  assert.deepEqual(outcome(w, batchId).map(([status]) => status).sort(), ["done", "failed", "failed", "failed"]);
}));

test("a row that waits for a credit can be cancelled", withCredits(1, 2, async (w, gate) => {
  const go = join(w.dir, "go");
  const batches = await firstThenRest(w, paying(w, [{ hold: go }, {}]));
  await until(() => w.started().length === 1 && gate.asked === 2);
  const [second] = w.library.batchExports(batches[1]);
  await w.exporter.cancel(second!.id);
  await until(() => w.library.export(second!.id)!.status === "stopped");
  writeFileSync(go, "");
  await w.exporter.idle();
  assert.deepEqual(outcome(w, ...batches), [["done", null], ["stopped", "Cancelled."]]);
}));

// ---------------------------------------------------------------- engines that keep stopping

for (const workers of [1, 2]) {
  test(`when every engine keeps stopping the queue is paused, and Resume starts them afresh: ${workers} at once`, async () => {
    const notices: [string, string[]][] = [];
    await queueWorld(async (w) => {
      const crash = 4 * workers;
      const orders = [...Array(crash).fill({ crash: true }), ...Array(6).fill({})] as { crash?: boolean }[];
      const batchId = w.exporter.exportPhotos(orders.map((order, i) => w.photo(`IMG_${i}.jpg`, order)), jpeg(), "local");
      // With two engines one photo that is fine may still be done by the one that stops last.
      await w.exporter.idle();
      const rows = w.library.batchExports(batchId);
      assert.deepEqual(statuses(rows.slice(0, crash)), Array(crash).fill("failed"));
      assert.ok(rows.slice(crash).every((row) => row.message === null && row.partPath === null && (row.status === "waiting" || row.status === "done")));
      assert.ok(rows.slice(crash).filter((row) => row.status === "waiting").length >= 5);
      assert.equal(w.exporter.paused, true);
      assert.deepEqual(notices, [["Export paused", ["The retouch engine keeps stopping. The export is paused. Press Resume to try again."]]]);
      assert.deepEqual(parts(w.folder), []);

      w.exporter.resume();
      await w.exporter.idle();
      assert.deepEqual(statuses(w.library.batchExports(batchId).slice(crash)), Array(6).fill("done"));
      assert.equal(w.exporter.paused, false);
    }, workers, { notify: (title, lines) => notices.push([title, lines]) })();
  });
}
