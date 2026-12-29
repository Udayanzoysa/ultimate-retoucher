import assert from "node:assert/strict";
import { test } from "node:test";
import { firstPageIsOld, nextPollMs } from "./batch-poll.ts";
import { summary } from "./fixtures/summary.ts";

const working = (completed: number) => summary({ queued: 10 - completed, completed });

test("the poll slows down when nothing changes and speeds up again", () => {
  let ms = nextPollMs(null, working(0), 0);
  assert.equal(ms, 2_000);
  const steps = [];
  for (let index = 0; index < 6; index += 1) steps.push(ms = nextPollMs(working(0), working(0), ms));
  assert.deepEqual(steps, [3_000, 4_500, 6_750, 10_000, 10_000, 10_000]);
  assert.equal(nextPollMs(working(0), working(1), ms), 2_000);
});

test("the poll stops when the batch is finished", () => {
  assert.equal(nextPollMs(working(9), working(10), 2_000), 0);
  assert.equal(nextPollMs(null, summary({ failed: 1, needs_review: 1 }), 2_000), 0);
  assert.equal(nextPollMs(null, summary({}), 0), 0, "an empty batch with nothing on its way");
});

test("the poll goes on while photos are uploading or the batch is paused", () => {
  assert.equal(nextPollMs(null, summary({}), 0, true), 2_000);
  assert.equal(nextPollMs(working(10), working(10), 2_000, true), 3_000);
  assert.equal(nextPollMs(working(2), { ...working(2), paused: true }, 10_000), 10_000);
});

test("a poll that had stopped starts at two seconds", () => {
  assert.equal(nextPollMs(working(3), working(3), 0), 2_000);
});

test("the first page of photos is read again only when its counts are old", () => {
  const old = { page: 1, busy: false, readAt: "a", counts: "b", asked: "", filter: "all" };
  assert.equal(firstPageIsOld(old), true);
  assert.equal(firstPageIsOld({ ...old, readAt: "b" }), false, "it was just read, as on coming back from page 2");
  assert.equal(firstPageIsOld({ ...old, page: 2 }), false);
  assert.equal(firstPageIsOld({ ...old, busy: true }), false);
  assert.equal(firstPageIsOld({ ...old, readAt: undefined }), false, "nothing is read yet");
  assert.equal(firstPageIsOld({ ...old, asked: "all:b" }), false, "a read that failed is not asked for again and again");
  assert.equal(firstPageIsOld({ ...old, asked: "failed:b" }), true, "another filter has its own page");
});
