import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import { runUploads, type UploadState } from "./upload-queue.ts";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const names = (count: number) => Array.from({ length: count }, (_, index) => `photo-${index}`);
const options = { atOnce: 3, tries: 3, wait: async () => {}, onChange: () => {} };

test("never more than three uploads at once", async () => {
  let running = 0;
  let most = 0;
  const seen: UploadState<string>[] = [];
  const end = await runUploads(names(20), async (file) => {
    running += 1;
    most = Math.max(most, running);
    await tick();
    running -= 1;
    return `id-${file}`;
  }, { ...options, onChange: (state) => seen.push(state) });
  assert.equal(most, 3);
  assert.equal(Math.max(...seen.map((state) => state.running)), 3);
  assert.ok(seen.every((state) => state.waiting + state.running + state.done.length + state.failed.length === 20));
  assert.deepEqual([end.waiting, end.running, end.done.length, end.failed.length], [0, 0, 20, 0]);
  assert.deepEqual(end.done.find((entry) => entry.file === "photo-7"), { file: "photo-7", imageId: "id-photo-7" });
});

test("a failed upload is tried three times then listed", async () => {
  const tries: number[] = [];
  const waits: number[] = [];
  const end = await runUploads(["good", "bad", "later"], async (file, attempt) => {
    if (file === "bad") {
      tries.push(attempt);
      throw new ApiError(502, "request_failed", "Try later.");
    }
    return file;
  }, { ...options, atOnce: 1, wait: async (ms) => { waits.push(ms); } });
  assert.deepEqual(tries, [1, 2, 3]);
  assert.deepEqual(waits, [1_000, 3_000]);
  assert.deepEqual(end.failed, [{ file: "bad", message: "Try later." }]);
  assert.deepEqual(end.done.map((entry) => entry.file), ["good", "later"], "the others go on");
});

test("an upload that works the second time is not listed", async () => {
  const end = await runUploads(["photo"], async (_file, attempt) => {
    if (attempt === 1) throw new Error("lost");
    return "id";
  }, options);
  assert.deepEqual(end.done, [{ file: "photo", imageId: "id" }]);
  assert.deepEqual(end.failed, []);
});

test("an aborted queue starts nothing new", async () => {
  const leaving = new AbortController();
  const started: string[] = [];
  const end = await runUploads(names(10), async (file) => {
    started.push(file);
    if (started.length === 3) leaving.abort();
    await tick();
    throw new Error("aborted");
  }, { ...options, signal: leaving.signal });
  assert.equal(started.length, 3);
  assert.deepEqual([end.waiting, end.running, end.done.length, end.failed.length], [10, 0, 0, 0], "what was cut off is still to do");
});

test("an abort does not wait for the next try", async () => {
  const leaving = new AbortController();
  const run = runUploads(["photo"], async () => { throw new Error("lost"); },
    { ...options, wait: () => new Promise(() => {}), signal: leaving.signal });
  await tick();
  leaving.abort();
  assert.equal((await run).waiting, 1);
});

test("a photo the server refuses for itself is sent once and listed", async () => {
  for (const [status, message] of [[400, "The file could not be read as a valid image."], [413, "The file is too large."]] as const) {
    const sent: string[] = [];
    const end = await runUploads(["bad", "good"], async (file) => {
      sent.push(file);
      if (file === "bad") throw new ApiError(status, "validation_error", message);
      return file;
    }, { ...options, atOnce: 1 });
    assert.deepEqual(sent, ["bad", "good"], `HTTP ${status}`);
    assert.deepEqual(end.failed, [{ file: "bad", message }]);
  }
});

test("no answer and a busy server are tried three times", async () => {
  for (const error of [new ApiError(0, "network_error", "Could not connect."), new ApiError(500, "request_failed", "Try later.")]) {
    let tries = 0;
    await runUploads(["photo"], async () => { tries += 1; throw error; }, options);
    assert.equal(tries, 3, error.code);
  }
});
