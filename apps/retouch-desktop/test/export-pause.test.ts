import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { jpeg, parts, queueWorld, statuses, until, type QueueWorld } from "./export-world.ts";

const names = (count: number) => Array.from({ length: count }, (_, i) => `IMG_${i + 1}.jpg`);
/** What a crash in the middle of a batch leaves: rows of `ids` in the library, that no exporter knows. */
const left = (w: QueueWorld, ids: string[]) => w.library.addExports(randomUUID(), ids.map((photoId) => ({
  photoId, kind: "export" as const, templateId: "ready-client-jpeg", template: jpeg().body, retouch: null, raw: null,
})));
const partOf = (w: QueueWorld, name: string) => join(w.folder, `.${name}.${randomUUID()}.part`);

test("pause lets the running photo finish and starts no other", queueWorld(async (w) => {
  const batchId = w.exporter.exportPhotos(names(3).map((name) => w.photo(name, { sleep: 500 })), jpeg(), "local");
  await until(() => w.started().length === 1);
  w.exporter.pause();
  assert.equal(w.exporter.paused, true);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.library.batchExports(batchId)), ["done", "waiting", "waiting"]);
  assert.deepEqual(w.started(), ["IMG_1.jpg"]);

  // What is queued while it is paused waits too.
  const second = w.exporter.exportPhotos([w.photo("IMG_9.jpg")], jpeg(), "local");
  await w.exporter.idle();
  assert.deepEqual(statuses(w.library.batchExports(second)), ["waiting"]);
}));

test("resume continues with the remaining rows", queueWorld(async (w) => {
  const batchId = w.exporter.exportPhotos(names(4).map((name) => w.photo(name, { sleep: 500 })), jpeg({ after: "folder" }), "local");
  await until(() => w.started().length === 2);
  w.exporter.pause();
  await w.exporter.idle();
  assert.deepEqual(w.after, []);
  w.exporter.resume();
  assert.deepEqual([w.exporter.paused, w.library.setting("exportPaused")], [false, null]);
  await w.exporter.idle();
  assert.deepEqual(statuses(w.library.batchExports(batchId)), Array(4).fill("done"));
  assert.deepEqual([...w.started()].sort(), names(4));
  // One action for the whole batch, after its last photo.
  assert.deepEqual((w.after as [string, string[]][]).map(([action, files]) => [action, files.length]), [["folder", 4]]);
}, 2));

test("pause survives a new Exporter on the same library", queueWorld(async (w) => {
  w.exporter.pause();
  const next = w.restart();
  assert.equal(next.paused, true);
  const batchId = next.exportPhotos([w.photo("A.jpg")], jpeg(), "local");
  await next.idle();
  assert.deepEqual(statuses(w.library.batchExports(batchId)), ["waiting"]);
  next.resume();
  assert.equal(w.restart().paused, false);
  await next.idle();
}));

test("a paused queue can still be cancelled and retried", queueWorld(async (w) => {
  w.exporter.pause();
  const batchId = w.exporter.exportPhotos(names(2).map((name) => w.photo(name)), jpeg(), "local");
  w.exporter.cancelBatch(batchId);
  assert.deepEqual(statuses(w.library.batchExports(batchId)), ["stopped", "stopped"]);
  await w.exporter.retryBatch(batchId);
  assert.deepEqual(statuses(w.library.batchExports(batchId)), ["waiting", "waiting"]);
  assert.deepEqual(w.started(), []);
}));

test("after a restart working rows wait again and the queue is paused", queueWorld(async (w) => {
  const rows = left(w, names(3).map((name) => w.photo(name)));
  w.library.updateExport(rows[0]!.id, { status: "working", startedAt: "2026-12-27T10:00:00.000Z", attempts: 1 });
  const next = w.restart();
  await next.recover();
  await next.idle();

  const now = w.library.batchExports(rows[0]!.batchId);
  assert.deepEqual(now.map((r) => [r.status, r.message, r.startedAt, r.finishedAt, r.attempts]), [
    ["waiting", null, null, null, 1], ["waiting", null, null, null, 0], ["waiting", null, null, null, 0],
  ]);
  assert.deepEqual([next.paused, w.library.setting("exportPaused")], [true, "1"]);
  assert.deepEqual(w.started(), []);
}));

test("a restart with nothing left to do is not paused", queueWorld(async (w) => {
  const next = w.restart();
  await next.recover();
  assert.equal(next.paused, false);
}));

test("resume after a restart exports each remaining photo exactly once", queueWorld(async (w) => {
  // The first three end by themselves; every other one is held until the test lets it go.
  const go = join(w.dir, "go");
  const ids = names(8).map((name, i) => w.photo(name, i < 3 ? {} : { hold: go }));
  const batchId = w.exporter.exportPhotos(ids, jpeg({ addNumber: true }), "local");
  await until(() => w.started().length === 5);
  // The app quits in the middle: what runs is ended, and waits for the next start.
  await w.exporter.close(w.pool.close());
  const before = w.library.batchExports(batchId);
  const done = before.filter((row) => row.status === "done");
  assert.equal(done.length, 3);
  assert.ok(before.every((row) => row.status === "done" || row.status === "waiting"));
  assert.deepEqual(parts(w.folder), []);
  const bytes = new Map(done.map((row) => [row.targetPath!, readFileSync(row.targetPath!, "utf8")]));
  const endedBefore = w.noted().length;
  writeFileSync(go, "");

  const next = w.restart();
  await next.recover();
  await next.idle();
  assert.equal(w.noted().length, endedBefore);
  next.resume();
  await next.idle();

  const after = w.library.batchExports(batchId);
  assert.deepEqual(statuses(after), Array(8).fill("done"));
  // Each remaining photo was asked for once, none of the finished ones again, and nothing was written over.
  const again = w.noted().slice(endedBefore).filter((n) => n.event === "start").map((n) => n.source).sort();
  assert.deepEqual(again, before.filter((row) => row.status === "waiting").map((row) => w.library.photo(row.photoId)!.path).sort());
  for (const [path, text] of bytes) assert.equal(readFileSync(path, "utf8"), text);
  assert.deepEqual(readdirSync(w.folder).sort(), [...names(8), ...names(8).map((name, i) => name.replace(".jpg", `_Final_00${i + 1}.jpg`))].sort());
}, 2));

test("a part file left by the crash is removed", queueWorld(async (w) => {
  const [row] = left(w, [w.photo("A.jpg")]);
  const part = partOf(w, "A_Final.jpg");
  writeFileSync(part, "half");
  w.library.updateExport(row!.id, { status: "working", partPath: part });
  await w.restart().recover();
  assert.equal(existsSync(part), false);
  assert.deepEqual([w.library.export(row!.id)!.status, w.library.export(row!.id)!.partPath], ["waiting", null]);
}));

test("done rows are not touched", queueWorld(async (w) => {
  const rows = left(w, names(4).map((name) => w.photo(name)));
  w.library.updateExport(rows[0]!.id, { status: "done", targetPath: join(w.folder, "x.jpg"), attempts: 1, finishedAt: "2026-12-27T10:00:00.000Z" });
  w.library.updateExport(rows[1]!.id, { status: "stopped", message: "Ultimate Retoucher closed before this photo was exported." });
  w.library.updateExport(rows[2]!.id, { status: "failed", message: "No." });
  const before = w.library.batchExports(rows[0]!.batchId).slice(0, 3);
  const next = w.restart();
  await next.recover();
  next.resume();
  await next.idle();
  assert.deepEqual(w.library.batchExports(rows[0]!.batchId).slice(0, 3), before);
  assert.deepEqual(w.started(), ["IMG_4.jpg"]);
}));

test("a photo whose file was in place when the app crashed is done, not exported again", queueWorld(async (w) => {
  const rows = left(w, names(2).map((name) => w.photo(name)));
  const target = join(w.folder, "IMG_1_Final.jpg");
  const part = partOf(w, "IMG_1_Final.jpg");
  writeFileSync(target, "finished");
  writeFileSync(part, "finished");
  const sha256 = createHash("sha256").update("finished").digest("hex");
  // The row was told the name and the hash right before the file got its name; "done" was never written.
  w.library.updateExport(rows[0]!.id, { status: "working", partPath: part, targetPath: target, sha256 });
  // Here another file has the name: this photo is not finished.
  writeFileSync(join(w.folder, "IMG_2_Final.jpg"), "someone else’s");
  w.library.updateExport(rows[1]!.id, { status: "working", targetPath: join(w.folder, "IMG_2_Final.jpg"), sha256 });

  const next = w.restart();
  await next.recover();
  const [one, two] = w.library.batchExports(rows[0]!.batchId);
  assert.deepEqual([one!.status, one!.targetPath, one!.sha256, one!.partPath], ["done", target, sha256, null]);
  assert.ok(one!.finishedAt);
  assert.equal(existsSync(part), false);
  assert.deepEqual([two!.status, two!.targetPath, two!.sha256], ["waiting", null, null]);
  next.resume();
  await next.idle();
  assert.deepEqual(w.started(), ["IMG_2.jpg"]);
  assert.equal(readFileSync(join(w.folder, "IMG_2_Final.jpg"), "utf8"), "someone else’s");
}));
