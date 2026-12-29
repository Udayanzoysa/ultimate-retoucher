import assert from "node:assert/strict";
import { test } from "node:test";
import { batchProgress, batchState, countsLine, creditsWords, defaultBatchName, pickedLine, retryableFailed, retryBlocked, uploadedCount } from "./batch-words.ts";
import { summary } from "./fixtures/summary.ts";

test("the picked photos are counted and weighed", () => {
  assert.equal(pickedLine(1_000, 1_000 * 10_500_000), "1,000 photos · 9.8 GB");
  assert.equal(pickedLine(1, 3_500_000), "1 photo · 3.3 MB");
  assert.equal(pickedLine(1, 900), "1 photo · 0.1 MB");
});

test("a new batch is named by its day", () => {
  assert.equal(defaultBatchName(new Date(2026, 11, 27, 15)), "Batch 27 Dec 2026");
});

test("credits say what is held, charged and returned, and that billing is simulated", () => {
  const credits = { held: 1_200, charged: 1, released: 0 };
  assert.equal(creditsWords({ credits, billingSimulated: true }), "1,200 held · 1 charged · 0 returned · Simulated billing");
  assert.equal(creditsWords({ credits, billingSimulated: false }), "1,200 held · 1 charged · 0 returned");
});

test("uploaded photos never go backwards when the same files are picked again", () => {
  assert.equal(uploadedCount({ total: 0, here: 0, of: 1_000 }), 0);
  assert.equal(uploadedCount({ total: 580, here: 600, of: 1_000 }), 600, "the uploaded ones that wait to be added included");
  assert.equal(uploadedCount({ total: 600, here: 30, of: 1_000 }), 600);
  assert.equal(uploadedCount({ total: 600, here: 600, of: 600 }), 600);
  assert.equal(uploadedCount({ total: 999, here: 1_000, of: 999 }), 999, "two identical pictures are one photo of the batch");
});

test("after a reload only the photos in the batch count as uploaded", () => {
  assert.equal(uploadedCount({ total: 800, here: 0, of: 1_000 }), 800);
});

test("the progress counts every photo that ended, out of all that were chosen", () => {
  const { counts } = summary({ queued: 3, processing: 1, completed: 4, failed: 1, needs_review: 1 });
  assert.deepEqual(batchProgress(counts, 20), { ended: 6, of: 20 });
  assert.deepEqual(batchProgress(counts, 0), { ended: 6, of: 10 });
});

test("the state says what the batch is doing", () => {
  assert.equal(batchState(summary({ queued: 2 }), false), "In progress");
  assert.equal(batchState({ ...summary({ queued: 2 }), paused: true }, false), "Paused. Photos already started still finish.");
  assert.equal(batchState({ ...summary({ queued: 2 }), paused: true }, true),
    "Paused. Photos already started still finish. This page keeps uploading; uploaded photos wait until you resume.");
  assert.equal(batchState({ ...summary({ cancelled: 2 }), cancelled: true }, false), "Cancelled");
  assert.equal(batchState(summary({ completed: 2 }), false), "Finished");
  assert.equal(batchState(summary({ completed: 2 }), true), "In progress");
  assert.equal(batchState(summary({}), false), "No photos yet");
  assert.equal(batchState(summary({ completed: 800 }), false, true), "Some photos are not in the batch yet", "not Finished while photos wait for credits");
  assert.equal(batchState(summary({ queued: 2 }), false, true), "In progress");
});

test("a list row names only the counts there are", () => {
  assert.equal(countsLine(summary({ completed: 1_990, failed: 8, needs_review: 2 }).counts), "2,000 photos · 1,990 finished · 8 failed · 2 need review");
  assert.equal(countsLine(summary({ queued: 5, processing: 1, cancelled: 1 }).counts), "7 photos · 5 queued · 1 processing · 1 cancelled");
});

test("failed photos are retried only when the others are done", () => {
  const wait = "You can retry the failed photos when the others are done.";
  assert.equal(retryBlocked(summary({ failed: 3, completed: 5, needs_review: 1 })), null);
  assert.equal(retryBlocked(summary({ failed: 3, queued: 1 })), wait);
  assert.equal(retryBlocked(summary({ failed: 3, processing: 1 })), wait);
});

test("only a batch that is not cancelled has failed photos to retry", () => {
  assert.equal(retryableFailed(summary({ failed: 3 })), 3);
  assert.equal(retryableFailed({ ...summary({ failed: 3 }), cancelled: true }), 0);
});
