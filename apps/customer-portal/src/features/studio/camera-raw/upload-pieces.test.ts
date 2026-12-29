import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "@founders/api-client";
import type { StudioImage } from "../api.ts";
import { uploadInPieces, type PieceTransport } from "./upload-pieces.ts";

const done = { id: "p1" } as StudioImage;

function blob(size: number) {
  return Object.assign(new Blob([new Uint8Array(size)]), { name: "a.cr3" });
}

function fake(script: (offset: number, call: number) => number | ApiError = (offset, call) => offset + 4) {
  const sent: { offset: number; length: number }[] = [];
  let completed = 0;
  const transport: PieceTransport = {
    start: async (_name, size) => ({ id: "u1", size, received: 0, chunkSize: 4 }),
    send: async (_id, offset, chunk) => {
      sent.push({ offset, length: chunk.size });
      const answer = script(offset, sent.length);
      if (answer instanceof ApiError) throw answer;
      return { received: Math.min(answer, 10) };
    },
    complete: async () => {
      completed += 1;
      return done;
    },
  };
  return { transport, sent, completed: () => completed };
}

const outOfStep = (received: number) => new ApiError(409, "upload_out_of_step", "out of step", { received });

test("sends the pieces in order, reports progress and completes once", async () => {
  const { transport, sent, completed } = fake();
  const progress: number[] = [];
  const image = await uploadInPieces(blob(10), transport, (s, total) => {
    assert.equal(total, 10);
    progress.push(s);
  });
  assert.equal(image, done);
  assert.deepEqual(sent, [{ offset: 0, length: 4 }, { offset: 4, length: 4 }, { offset: 8, length: 2 }]);
  assert.deepEqual(progress, [4, 8, 10]);
  assert.equal(completed(), 1);
});

test("a 409 with received resumes from there and still completes", async () => {
  const { transport, sent, completed } = fake((offset, call) => (call === 2 ? outOfStep(8) : offset + 4));
  const image = await uploadInPieces(blob(10), transport, () => {});
  assert.equal(image, done);
  assert.deepEqual(sent.map((s) => s.offset), [0, 4, 8]);
  assert.equal(completed(), 1);
});

test("an abort before the third piece rejects and sends nothing more", async () => {
  const { transport, sent, completed } = fake();
  const controller = new AbortController();
  const reason = new Error("stopped");
  await assert.rejects(
    uploadInPieces(blob(10), transport, (s) => { if (s === 8) controller.abort(reason); }, controller.signal),
    (error) => error === reason,
  );
  assert.equal(sent.length, 2);
  assert.equal(completed(), 0);
});

test("four 409s in a row reject", async () => {
  const { transport, sent, completed } = fake(() => outOfStep(4));
  await assert.rejects(uploadInPieces(blob(10), transport, () => {}), (error) => error instanceof ApiError && error.status === 409);
  assert.equal(sent.length, 4);
  assert.equal(completed(), 0);
});

test("three 409s in a row are survived, and the count starts again after a good piece", async () => {
  const { transport, completed } = fake((offset, call) => (call <= 3 || call === 5 ? outOfStep(offset) : offset + 4));
  assert.equal(await uploadInPieces(blob(10), transport, () => {}), done);
  assert.equal(completed(), 1);
});

test("other errors pass through", async () => {
  const boom = new ApiError(500, "request_failed", "no");
  const { transport } = fake(() => boom);
  await assert.rejects(uploadInPieces(blob(10), transport, () => {}), (error) => error === boom);
});
