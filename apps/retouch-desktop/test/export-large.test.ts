import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { Exporter } from "../src/main/exporter.ts";
import { exportState, rowsPage } from "../src/main/export-view.ts";
import { Library } from "../src/main/library.ts";
import { StatePusher } from "../src/main/state-pusher.ts";
import { BatchRows } from "../src/renderer/queue-rows.ts";
import { unfinished } from "../src/renderer/queue-batches.ts";
import type { ExportsView, ExportStatus, QueueItem } from "../src/shared/contract.ts";
import { clock, jpeg, OPEN_GATE, poolOf, queueWorld, statuses } from "./export-world.ts";

const MANY = 1200;
const NAMES = new Map([["ready-client-jpeg", "Client JPEG"]]);

type Large = { library: Library; exporter: Exporter; sessionId: string; batchId: string; ids: string[]; changes: string[] };

const paused = (library: Library, dir: string, changes: string[]) => {
  const exporter = new Exporter({
    library, pool: poolOf({ request: () => Promise.reject(new Error("nothing runs here")) }), cacheDir: dir, licence: OPEN_GATE,
    onChange: (id) => changes.push(id), afterExport: async () => "done", notify: () => {},
  });
  exporter.pause();
  return exporter;
};

/** The library file of `large`, made once for all these tests: each works on its own copy. */
const seedDir = mkdtempSync(join(tmpdir(), "ur-large-"));
after(() => rmSync(seedDir, { recursive: true, force: true }));
const seed = (() => {
  const library = new Library(join(seedDir, "sessions.sqlite"));
  try {
    // Thousands of single writes: they need not reach the disk one by one here.
    (library as unknown as { db: DatabaseSync }).db.exec("PRAGMA synchronous = OFF");
    const sessionId = library.addSession("Large", "folder").id;
    const photos = Array.from({ length: MANY }, (_, i) => library.addPhoto(sessionId, join(seedDir, `IMG_${i}.jpg`), `IMG_${i}.jpg`).id);
    const batchId = paused(library, seedDir, []).exportPhotos(photos, jpeg({ addNumber: true }), "local");
    const ids = library.batchIds(batchId);
    for (const [i, id] of ids.entries()) {
      if (i % 4 === 1) library.updateExport(id, { status: "failed", message: "No." });
      else if (i % 4 === 2) library.updateExport(id, { status: "done", targetPath: join(seedDir, `IMG_${i}_Final.jpg`) });
      else if (i % 4 === 3 && i < 40) library.updateExport(id, { status: "stopped", message: "Cancelled." });
    }
    return { sessionId, batchId, ids };
  } finally {
    library.close();
  }
})();

/** A paused exporter with a batch of 1,200 photos: photo i is failed when i % 4 is 1, stopped when 3 of 10, done when i % 4 is 2, else waiting. */
function large(run: (w: Large) => Promise<void>) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-large-"));
    copyFileSync(join(seedDir, "sessions.sqlite"), join(dir, "sessions.sqlite"));
    const library = new Library(join(dir, "sessions.sqlite"));
    const changes: string[] = [];
    try {
      await run({ library, exporter: paused(library, dir, changes), ...seed, changes });
    } finally {
      library.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test("a 1,200-row batch reports exact counts", large(async ({ library, exporter, sessionId, batchId, ids }) => {
  const small = exporter.exportPhotos([library.export(ids[0]!)!.photoId], jpeg(), "local");
  const state = exportState(library, exporter, sessionId, NAMES);
  assert.deepEqual([state.paused, state.workers], [true, 1]);
  assert.deepEqual(state.batches.map(({ createdAt, ...batch }) => batch), [
    { batchId: small, name: "Client JPEG", engine: "local", total: 1, canOpenFolder: false, counts: { waiting: 1, working: 0, done: 0, failed: 0, stopped: 0 } },
    { batchId, name: "Client JPEG", engine: "local", total: 1200, canOpenFolder: true, counts: { waiting: 590, working: 0, done: 300, failed: 300, stopped: 10 } },
  ]);
  // Only the newest 200 rows go with it.
  assert.equal(state.recent.length, 200);
  assert.deepEqual(state.recent.map((row) => row.id), [library.batchIds(small)[0], ...ids.slice(-199).reverse()]);
  assert.equal(state.recent[1]!.photoName, "IMG_1199.jpg");
}));

test("no session gives no batches, and the pause is still known", large(async ({ library, exporter }) => {
  const { changes, ...state } = exportState(library, exporter, null, NAMES);
  assert.deepEqual(state, { batches: [], paused: true, workers: 1, left: 590, leftEngines: ["local"], toCloud: { photos: 0, credits: 0 }, recent: [] });
}));

test("retry failed re-queues every failed row of a 1,200-row batch, not only the loaded ones", large(async ({ library, exporter, batchId, ids, changes }) => {
  await exporter.retryBatch(batchId);
  const [counts] = library.batchCounts(library.photo(library.export(ids[0]!)!.photoId)!.sessionId);
  assert.deepEqual(counts!.counts, { waiting: 900, working: 0, done: 300, failed: 0, stopped: 0 });
  assert.deepEqual([library.export(ids[1]!)!.message, library.export(ids[1]!)!.finishedAt], [null, null]);
  assert.equal(new Set(changes).size, 310);
}));

test("cancel stops every waiting row of a 1,200-row batch", large(async ({ library, exporter, batchId }) => {
  exporter.cancelBatch(batchId);
  const rows = library.batchExports(batchId);
  assert.equal(statuses(rows).filter((status) => status === "stopped").length, 600);
  assert.equal(statuses(rows).filter((status) => status === "waiting").length, 0);
  assert.equal(statuses(rows).filter((status) => status === "done").length, 300);
}));

test("rows page in order without gaps or repeats", large(async ({ library, batchId, ids }) => {
  const read = (status?: ExportStatus, limit = 200) => {
    const pages: string[][] = [];
    for (let offset = 0; ; offset += limit) {
      const page = library.exportsPage(batchId, offset, limit, status).map((row) => row.id);
      if (page.length === 0) return pages;
      pages.push(page);
    }
  };
  assert.deepEqual(read().map((page) => page.length), Array(6).fill(200));
  assert.deepEqual(read().flat(), ids);
  assert.deepEqual(read(undefined, 7).flat(), ids);
  assert.deepEqual(read("failed").map((page) => page.length), [200, 100]);
  assert.deepEqual(read("failed").flat(), ids.filter((_, i) => i % 4 === 1));
  // Never more than 200 at once, whatever is asked.
  assert.equal(library.exportsPage(batchId, 0, 100_000).length, 200);
  assert.deepEqual(library.exportsPage(randomUUID(), 0, 200), []);
  // The page the window gets has the names it shows.
  const page = rowsPage(library, NAMES, batchId, 400);
  assert.deepEqual([page.length, page[0]!.id, page[0]!.photoName, page[0]!.batchName], [200, ids[400], "IMG_400.jpg", "Client JPEG"]);
}));

test("the state counts what is left in every session", large(async ({ library, exporter, sessionId }) => {
  const other = library.addSession("Other", "folder").id;
  exporter.exportPhotos([library.addPhoto(other, "C:/other/B.jpg", "B.jpg").id], jpeg(), "local");
  // 590 rows wait in the large session, one in the other.
  for (const [id, own] of [[sessionId, 590], [other, 1], [library.addSession("Empty", "folder").id, 0]] as const) {
    const state = exportState(library, exporter, id, NAMES);
    assert.deepEqual([state.left, unfinished(state.batches)], [591, own]);
  }
}));

/** A window that shows the large batch: its rows, and what it asked the main process for. */
function windowOn({ library, exporter, sessionId, batchId }: Large, failedOnly = false) {
  const state = () => exportState(library, exporter, sessionId, NAMES);
  const it = {
    asked: [] as number[], atOnce: 0, most: 0, rows: [] as QueueItem[], fail: false,
    push: (exports: ExportsView = state()) => list.update(exports.changes),
    state,
    /** The rows as the library has them now. */
    truth: (count: number, status?: ExportStatus) => library.batchIds(batchId).map((id) => library.export(id)!)
      .filter((row) => status === undefined || row.status === status).slice(0, count).map((row) => [row.id, row.status]),
    shown: () => it.rows.map((row) => [row.id, row.status]),
    quiet: async () => { for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve)); },
  };
  const list = new BatchRows({
    batchId, failedOnly, changes: state().changes,
    fetch: async (offset, status) => {
      it.asked.push(offset);
      it.most = Math.max(it.most, (it.atOnce += 1));
      const value = rowsPage(library, NAMES, batchId, offset, status);
      await new Promise((resolve) => setImmediate(resolve));
      it.atOnce -= 1;
      return it.fail ? { ok: false, code: "x", message: "No." } : { ok: true, value };
    },
    onRows: (rows) => { it.rows = rows; },
  });
  return { it, list };
}

test("with five pages shown, a change of a row asks for no page again", large(async (large) => {
  const { library, exporter, ids } = large;
  const { it, list } = windowOn(large);
  await it.quiet();
  assert.deepEqual([it.asked, it.rows.length], [[0], 200]);
  for (const count of [400, 600, 800, 1000]) {
    list.more();
    await it.quiet();
    assert.equal(it.rows.length, count);
  }
  assert.deepEqual(it.asked, [0, 200, 400, 600, 800]);
  assert.deepEqual(it.shown(), it.truth(1000));

  // Rows end one after another, a push after each; a row of page 4 is cancelled and one of page 3 is tried again.
  for (let i = 0; i < 40; i += 4) {
    library.updateExport(ids[i]!, { status: "done" });
    exporter.changes.note(ids[i]!);
    it.push();
  }
  await exporter.cancel(ids[700]!);
  await exporter.retry(ids[501]!);
  it.push();
  await it.quiet();
  assert.deepEqual(it.asked, [0, 200, 400, 600, 800]);
  assert.deepEqual(it.shown(), it.truth(1000));
  assert.deepEqual([it.rows[0]!.status, it.rows[700]!.status, it.rows[501]!.status], ["done", "stopped", "waiting"]);
}));

test("when more changed than the state carries, the pages are read again once, and never two at once", large(async (large) => {
  const { exporter, batchId, ids } = large;
  const { it, list } = windowOn(large);
  await it.quiet();
  list.more();
  await it.quiet();
  it.asked.length = 0;
  await exporter.retryBatch(batchId);
  it.push();
  it.push();
  await exporter.cancelBatch(batchId);
  it.push();
  await exporter.retry(ids[3]!);
  it.push();
  await it.quiet();
  assert.deepEqual(it.shown(), it.truth(400));
  assert.equal(it.most, 1);
  // What came while they were read is one more reading, not one for each push.
  assert.ok(it.asked.length <= 4, `asked for ${it.asked.join(", ")}`);
}));

test("a change that comes while a page is read is not lost under the older page", large(async (large) => {
  const { exporter, ids } = large;
  const { it } = windowOn(large);
  void exporter.cancel(ids[0]!);
  it.push(); // The page was read before this, and arrives after it.
  await it.quiet();
  assert.equal(it.rows[0]!.status, "stopped");
  assert.deepEqual(it.asked, [0]);
}));

test("the failed rows stay in queue order as rows fail and are tried again", large(async (large) => {
  const { library, exporter, ids } = large;
  const { it, list } = windowOn(large, true);
  await it.quiet();
  list.more();
  await it.quiet();
  assert.deepEqual([it.asked, it.rows.length], [[0, 200], 300]); // A short page is the last one.
  const fail = (at: number) => {
    library.updateExport(ids[at]!, { status: "failed" });
    exporter.changes.note(ids[at]!);
    it.push();
  };
  for (const at of [0, 4, 600, 1196]) fail(at);
  await it.quiet();
  assert.deepEqual(it.shown(), it.truth(1200, "failed"));
  assert.equal(it.asked.length, 2);
  // One that leaves the list moves the rows of the later pages: they are read again.
  await exporter.retry(ids[1]!);
  it.push();
  await it.quiet();
  assert.deepEqual(it.shown(), it.truth(1200, "failed"));

  // Another list starts when the page being read has come, never beside it.
  list.show(false);
  list.show(true);
  list.show(false);
  await it.quiet();
  assert.deepEqual(it.shown(), it.truth(200));
  assert.equal(it.most, 1);
}));

test("a row that fails after the shown pages is not put at their end", large(async (large) => {
  const { library, exporter, ids } = large;
  const { it } = windowOn(large, true);
  await it.quiet();
  library.updateExport(ids[1196]!, { status: "failed" });
  exporter.changes.note(ids[1196]!);
  it.push();
  assert.deepEqual(it.shown(), it.truth(200, "failed"));
}));

test("a page that cannot be read is asked for again at the next push, and a list that is gone asks for nothing", large(async (large) => {
  const { exporter, ids } = large;
  const { it, list } = windowOn(large);
  it.fail = true;
  await it.quiet();
  assert.deepEqual([it.asked, it.rows], [[0], []]);
  it.fail = false;
  await exporter.cancel(ids[0]!);
  it.push();
  await it.quiet();
  assert.deepEqual(it.shown(), it.truth(200));
  list.stop();
  list.more();
  await it.quiet();
  assert.deepEqual(it.asked, [0, 0]);
}));

test("pushes are limited while a batch runs", () => {
  const { now, later, pass } = clock();
  let busy = true;
  const sent: number[] = [];
  const pusher = new StatePusher({ send: () => sent.push(now()), busy: () => busy, now, later });
  // A change every 10 ms for 2 seconds.
  for (let i = 0; i < 200; i += 1) {
    pusher.changed();
    pass(10);
  }
  assert.ok(sent.length >= 7 && sent.length <= 9, `${sent.length} pushes in 2 seconds`);
  assert.ok(sent.slice(1).every((at, i) => at - sent[i]! >= 250));
  // The last change always arrives.
  pass(250);
  const last = sent.length;
  pass(5000);
  assert.equal(sent.length, last);

  // The first change after a quiet time is sent at once, and nothing holds pushes back once no export runs.
  pusher.changed();
  pass(16);
  assert.equal(sent.length, last + 1);
  busy = false;
  for (let i = 0; i < 10; i += 1) {
    pusher.changed();
    pass(16);
  }
  assert.equal(sent.length, last + 11);
  pusher.changed();
  pusher.stop();
  pass(1000);
  assert.equal(sent.length, last + 11);
});

test("the end of a batch is not held back by a push planned while it ran", () => {
  const { now, later, pass } = clock();
  let busy = true;
  const sent: number[] = [];
  const pusher = new StatePusher({ send: () => sent.push(now()), busy: () => busy, now, later });
  pusher.changed();
  pass(16);
  pusher.changed();
  busy = false;
  pusher.changed();
  pass(16);
  assert.equal(sent.length, 2);
  pass(1000);
  assert.equal(sent.length, 2);
});

for (const [what, orders, changes] of [["fast exports", {}, 3], ["exports that fail at once", { fail: { code: "refused", message: "No." } }, 3]] as const) {
  // Each change takes 20 ms on a clock of its own, so the count does not depend on the computer.
  test(`the push limit holds at every row start with one worker: ${what}`, async () => {
    const { now, later, pass } = clock();
    const sent: number[] = [];
    let changed = 0;
    let busy = () => false;
    const pusher = new StatePusher({ send: () => sent.push(now()), busy: () => busy(), now, later });
    await queueWorld(async (w) => {
      busy = () => w.exporter.busy;
      w.exporter.pause();
      const batchId = w.exporter.exportPhotos(Array.from({ length: 40 }, (_, i) => w.photo(`IMG_${i}.jpg`, orders)), jpeg(), "local");
      pass(1000);
      [sent.length, changed] = [0, 0];
      const from = now();
      w.exporter.resume();
      await w.exporter.idle();
      assert.equal(statuses(w.library.batchExports(batchId)).filter((status) => status === ("fail" in orders ? "failed" : "done")).length, 40);
      assert.ok(changed >= 40 * changes);
      const seconds = (now() - from) / 1000;
      assert.ok(sent.length <= 4 * seconds + 1, `${sent.length} pushes in ${seconds} seconds`);
      assert.ok(sent.slice(1).every((at, i) => at - sent[i]! >= 250));
    }, 1, { onChange: () => { changed += 1; pusher.changed(); pass(20); } })();
  });
}
