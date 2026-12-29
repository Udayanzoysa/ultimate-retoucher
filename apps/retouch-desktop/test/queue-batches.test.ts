import assert from "node:assert/strict";
import { test } from "node:test";
import type { BatchSummary, ExportStatus, QueueItem } from "../src/shared/contract.ts";
import { batchLine, inState, pausedLine, queueCounts, resumeLabel, retryLabel, shownTotal, stateWord, toRetry, unfinished } from "../src/renderer/queue-batches.ts";

const NONE: Record<ExportStatus, number> = { waiting: 0, working: 0, done: 0, failed: 0, stopped: 0 };
const batch = (name: string, counts: Partial<Record<ExportStatus, number>>, batchId = "b"): BatchSummary => ({
  batchId, name, createdAt: "2026-12-27T10:00:00.000Z", engine: "local", counts: { ...NONE, ...counts },
  total: Object.values(counts).reduce((sum, n) => sum + n, 0), canOpenFolder: false,
});
const item = (id: string, batchId: string, status: ExportStatus): QueueItem =>
  ({ id, place: 1, batchId, batchName: "Name", photoId: id, photoName: `${id}.jpg`, kind: "export", status, message: null, targetPath: null });

test("batchLine counts photos and states", () => {
  assert.equal(batchLine(batch("Web sRGB 2048 px", { done: 5, failed: 1 })), "Web sRGB 2048 px · Ultimate Retoucher · 6 photos · 5 done · 1 failed");
  assert.equal(batchLine(batch("Web", { working: 1 })), "Web · Ultimate Retoucher · 1 photo · 1 exporting");
  assert.equal(batchLine(batch("Web", { waiting: 1200 })), "Web · Ultimate Retoucher · 1,200 photos · 1,200 waiting");
});

test("the batch line and the controls that run it again name its engine", () => {
  const cloud = { ...batch("Web", { failed: 2 }), engine: "retouch4me" as const };
  assert.equal(batchLine(cloud), "Web · Retouch4me Cloud · 2 photos · 2 failed");
  assert.equal(retryLabel("Retry failed", "retouch4me"), "Retry failed with Retouch4me Cloud");
  assert.equal(retryLabel("Retry", "local"), "Retry with Ultimate Retoucher");
});

test("Resume names the engines it starts, and the photos it sends to the cloud with the most they cost", () => {
  const none = { photos: 0, credits: 0 };
  assert.equal(resumeLabel([], none), "Resume");
  assert.equal(resumeLabel(["local"], none), "Resume with Ultimate Retoucher");
  assert.equal(resumeLabel(["retouch4me"], none), "Resume with Retouch4me Cloud"); // the jobs of all are there already
  assert.equal(resumeLabel(["retouch4me"], { photos: 1, credits: 1 }), "Resume with Retouch4me Cloud (1 photo, up to 1 credit)");
  assert.equal(resumeLabel(["local", "retouch4me"], { photos: 1200, credits: 2400 }),
    "Resume with Ultimate Retoucher and Retouch4me Cloud (1,200 photos, up to 2,400 credits)");
});

test("a cloud row that runs is not called Exporting: it is with Retouch4me Cloud", () => {
  assert.deepEqual([stateWord("working", "local"), stateWord("working", "retouch4me")], ["Exporting", "In cloud"]);
  assert.deepEqual([stateWord("waiting", "retouch4me"), stateWord("failed", "retouch4me")], ["Waiting", "Failed"]);
});

test("batchLine orders the counts exporting, waiting, done, failed, stopped", () => {
  assert.equal(batchLine(batch("X", { stopped: 1, failed: 2, done: 3, waiting: 4, working: 5 })),
    "X · Ultimate Retoucher · 15 photos · 5 exporting · 4 waiting · 3 done · 2 failed · 1 stopped");
});

test("queueCounts adds the batches up for the header, zero counts left out", () => {
  assert.equal(queueCounts([batch("A", { working: 3, done: 2 }), batch("B", { done: 1010 })]), "3 exporting · 1,012 done");
  assert.equal(queueCounts([]), "");
});

test("unfinished counts the waiting and working rows, and pausedLine says how many are left", () => {
  assert.equal(unfinished([batch("A", { working: 1, waiting: 2, done: 4 }), batch("B", { waiting: 995, failed: 1 })]), 998);
  assert.equal(pausedLine(998, 998), "Export paused: 998 photos left.");
  assert.equal(pausedLine(1, 1), "Export paused: 1 photo left.");
});

test("pausedLine counts every session, and says how many are in others", () => {
  assert.equal(pausedLine(1001, 1), "Export paused: 1,001 photos left, 1,000 of them in other sessions.");
  assert.equal(pausedLine(3, 2), "Export paused: 3 photos left, 1 of them in another session.");
  assert.equal(pausedLine(1000, 0), "Export paused: 1,000 photos left, all in other sessions.");
  assert.equal(pausedLine(1, 0), "Export paused: 1 photo left, in another session.");
});

test("toRetry and shownTotal count over the whole batch", () => {
  const b = batch("E", { failed: 300, stopped: 10, done: 5 });
  assert.equal(toRetry(b), 310);
  assert.equal(shownTotal(b, false), 315);
  assert.equal(shownTotal(b, true), 300);
});

test("inState gives a batch's rows in queue order, only when the state has all of them", () => {
  const recent = [item("c", "b", "failed"), item("x", "other", "done"), item("b", "b", "done"), item("a", "b", "failed")]; // newest first
  const whole = batch("E", { failed: 2, done: 1 });
  assert.deepEqual(inState(whole, recent, false)?.map((i) => i.id), ["a", "b", "c"]);
  assert.deepEqual(inState(whole, recent, true)?.map((i) => i.id), ["a", "c"]);
  assert.equal(inState({ ...whole, total: 4 }, recent, false), null);
});
