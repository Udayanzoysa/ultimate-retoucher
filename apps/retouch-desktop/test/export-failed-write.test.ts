import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ExportChange, ExportRow } from "../src/main/library.ts";
import { failingWrites, jpeg, parts, queueWorld, statuses, until, type QueueWorld } from "./export-world.ts";

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const rowOf = (w: QueueWorld, batchId: string, at = 0): ExportRow => w.library.batchExports(batchId)[at]!;

/** Lightroom's copy and the snapshot the app reads. */
function lightroomPhoto(w: QueueWorld): string {
  const id = w.photo("IMG_1-Edit.tif");
  const path = join(w.folder, "IMG_1-Edit.tif");
  const snapshot = join(w.dir, "snapshot.tif");
  writeFileSync(snapshot, "snapshot");
  w.library.updatePhoto(id, { format: "tiff", bits: 16, sha256: sha256(path), snapshotPath: snapshot });
  return id;
}

test("a done write that fails once is made again: the row is done, with its file and hash", queueWorld(async (w) => {
  const writes = failingWrites(w);
  writes.refuse = (change) => change.status === "done" && writes.refused === 0;
  const batchId = w.exporter.exportPhotos([w.photo("A.jpg")], jpeg({ after: "folder" }), "local");
  await w.exporter.idle();
  const row = rowOf(w, batchId);
  const file = join(w.folder, "A_Final.jpg");
  assert.equal(writes.refused, 1);
  assert.deepEqual([row.status, row.message, row.targetPath, row.sha256], ["done", null, file, sha256(file)]);
  assert.deepEqual(w.after, [["folder", [file]]]);
  await w.exporter.retry(row.id);
  await w.exporter.idle();
  assert.deepEqual(readdirSync(w.folder).sort(), ["A.jpg", "A_Final.jpg"]);
}));

test("a finished file whose done write keeps failing is never made a second time by a retry", queueWorld(async (w) => {
  const writes = failingWrites(w);
  writes.refuse = (change) => change.status !== undefined && change.status !== "working";
  const batchId = w.exporter.exportPhotos([w.photo("A.jpg")], jpeg({ after: "folder" }), "local");
  await w.exporter.idle();
  const file = join(w.folder, "A_Final.jpg");
  const left = rowOf(w, batchId);
  assert.deepEqual([left.targetPath, left.sha256], [file, sha256(file)]);

  writes.refuse = () => false;
  await w.exporter.retry(left.id);
  await w.exporter.idle();
  const row = rowOf(w, batchId);
  assert.deepEqual([row.status, row.message, row.targetPath, row.sha256, row.attempts], ["done", null, file, sha256(file), 1]);
  assert.deepEqual(readdirSync(w.folder).sort(), ["A.jpg", "A_Final.jpg"]);
  assert.deepEqual(w.started(), ["A.jpg"]);
  // The batch is over now, and its action runs.
  assert.deepEqual(w.after, [["folder", [file]]]);
}));

test("a Save back whose done write fails is done, and the next one still knows Lightroom’s copy", queueWorld(async (w) => {
  const id = lightroomPhoto(w);
  const writes = failingWrites(w);
  writes.refuse = (change) => change.status !== undefined && change.status !== "working";
  const first = w.exporter.saveBack([id]);
  await w.exporter.idle();
  writes.refuse = () => false;
  w.exporter.resume();
  await w.exporter.idle();
  assert.equal(rowOf(w, first).status, "done");
  assert.equal(w.library.photo(id)!.savedBackSha256, sha256(join(w.folder, "IMG_1-Edit.tif")));
  const second = w.exporter.saveBack([id]);
  await w.exporter.idle();
  assert.deepEqual([rowOf(w, second).status, rowOf(w, second).message], ["done", null]);
}));

/** A row that is `working` although no exporter runs it. */
function stuckRow(w: QueueWorld, change: ExportChange = {}, name = "A.jpg"): ExportRow {
  const [row] = w.library.addExports(randomUUID(), [{
    photoId: w.photo(name), kind: "export", templateId: "ready-client-jpeg", template: jpeg().body, retouch: null, raw: null,
  }]);
  w.library.updateExport(row!.id, { status: "working", startedAt: "2026-12-26T10:00:00.000Z", attempts: 1, ...change });
  return row!;
}
const partOf = (w: QueueWorld) => {
  const part = join(w.folder, `.A_Final.jpg.${randomUUID()}.part`);
  writeFileSync(part, "half");
  return part;
};

for (const [how, act] of [
  ["cancel", (w, row) => w.exporter.cancel(row.id)],
  ["cancel all", (w, row) => w.exporter.cancelBatch(row.batchId)],
] as [string, (w: QueueWorld, row: ExportRow) => Promise<void>][]) {
  test(`${how} settles a row that is working with nothing running`, queueWorld(async (w) => {
    const row = stuckRow(w, { partPath: partOf(w) });
    await act(w, row);
    await w.exporter.idle();
    const now = w.library.export(row.id)!;
    assert.deepEqual([now.status, now.message, now.partPath], ["stopped", "Cancelled.", null]);
    assert.deepEqual([parts(w.folder), w.started()], [[], []]);
  }));
}

for (const [how, act] of [
  ["retry", (w, row) => w.exporter.retry(row.id)],
  ["retry failed", (w, row) => w.exporter.retryBatch(row.batchId)],
  ["resume", async (w) => w.exporter.resume()],
  ["the next export", async (w) => void w.exporter.exportPhotos([w.photo("B.jpg")], jpeg(), "local")],
] as [string, (w: QueueWorld, row: ExportRow) => Promise<void>][]) {
  test(`${how} settles a row that is working with nothing running, and it is exported`, queueWorld(async (w) => {
    const row = stuckRow(w, { partPath: partOf(w) });
    await act(w, row);
    await w.exporter.idle();
    assert.equal(w.library.export(row.id)!.status, "done");
    assert.equal(w.started().filter((name) => name === "A.jpg").length, 1);
    assert.deepEqual(parts(w.folder), []);
  }));
}

test("a stuck row whose file is there is done, not exported again", queueWorld(async (w) => {
  const file = join(w.folder, "A_Final.jpg");
  writeFileSync(file, "finished");
  const row = stuckRow(w, { targetPath: file, sha256: sha256(file) });
  await w.exporter.cancel(row.id);
  assert.equal(w.library.export(row.id)!.status, "done");
  assert.deepEqual(w.started(), []);
}));

test("when every write fails for a moment the queue goes on without a restart, and what was cancelled stays cancelled", queueWorld(async (w) => {
  const writes = failingWrites(w);
  const batchId = w.exporter.exportPhotos([w.photo("A.jpg", { sleep: 60_000 }), w.photo("B.jpg")], jpeg(), "local");
  await until(() => w.started().length === 1);
  writes.refuse = () => true;
  await w.exporter.cancel(rowOf(w, batchId).id);
  await w.exporter.idle();
  assert.equal(rowOf(w, batchId).status, "working");
  assert.equal(w.exporter.busy, false);
  writes.refuse = () => false;
  w.exporter.resume();
  await w.exporter.idle();
  assert.deepEqual(statuses(w.library.batchExports(batchId)), ["stopped", "done"]);
  assert.deepEqual(w.started(), ["A.jpg", "B.jpg"]);
}));

test("rows that cannot be settled are not tried again and again by themselves", queueWorld(async (w) => {
  const writes = failingWrites(w);
  writes.refuse = (change) => change.status === "failed";
  w.exporter.exportPhotos([w.photo("A.jpg", { fail: { code: "refused", message: "No." } }), w.photo("B.jpg")], jpeg(), "local");
  await w.exporter.idle();
  assert.deepEqual(w.started(), ["A.jpg", "B.jpg"]);
  assert.ok(writes.refused < 20, `${writes.refused} tries`);
}));

/** Lets the library be asked 200 times what is unfinished, so a loop that never ends fails the test, not hangs it. */
function countRounds(w: QueueWorld) {
  const ask = w.library.unfinishedExports.bind(w.library);
  let rounds = 0;
  w.library.unfinishedExports = () => {
    if ((rounds += 1) > 200) throw new Error("clearSession is still looping");
    return ask();
  };
}

test("removing a session ends when one of its rows is working with nothing running", queueWorld(async (w) => {
  const row = stuckRow(w, { partPath: partOf(w) });
  countRounds(w);
  assert.equal(await w.exporter.clearSession(w.sessionId), true);
  assert.deepEqual([w.library.export(row.id)!.status, parts(w.folder)], ["stopped", []]);
}));

test("removing a session ends also when a row can never be changed: it says so, and the session stays", queueWorld(async (w) => {
  const row = stuckRow(w);
  countRounds(w);
  const write = w.library.updateExport.bind(w.library);
  w.library.updateExport = (id, change) => { if (id !== row.id) write(id, change); }; // Nothing is written, and nothing is said.
  await assert.rejects(w.exporter.clearSession(w.sessionId), /could not be settled/);
}));

test("a row that recover marks done finished when its file was written, not at the restart", queueWorld(async (w) => {
  const file = join(w.folder, "A_Final.jpg");
  writeFileSync(file, "finished");
  utimesSync(file, new Date("2026-12-26T10:00:07.000Z"), new Date("2026-12-26T10:00:07.000Z"));
  const row = stuckRow(w, { targetPath: file, sha256: sha256(file) });
  // A clock that disagrees: the file looks older than the export's start, so the time it took is not known.
  const other = join(w.folder, "B_Final.jpg");
  writeFileSync(other, "finished");
  utimesSync(other, new Date("2026-12-26T09:00:00.000Z"), new Date("2026-12-26T09:00:00.000Z"));
  const odd = stuckRow(w, { targetPath: other, sha256: sha256(other) }, "B.jpg");
  await w.restart().recover();
  const times = (id: string) => [w.library.export(id)!.status, w.library.export(id)!.startedAt, w.library.export(id)!.finishedAt];
  assert.deepEqual(times(row.id), ["done", "2026-12-26T10:00:00.000Z", "2026-12-26T10:00:07.000Z"]);
  assert.deepEqual(times(odd.id), ["done", null, "2026-12-26T09:00:00.000Z"]);
}));
