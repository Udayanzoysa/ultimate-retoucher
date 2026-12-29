import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import type { BatchSummary } from "./batch-api.ts";
import { mostRetryCalls, priceRetry, retryAnswer, runRetry } from "./batch-retry.ts";
import { heldForCheck, retryProgressLine, retryStoppedLine, someStartedAgain } from "./batch-words.ts";
import { summary } from "./fixtures/summary.ts";

const moreFailed = "More photos failed since this price was shown. Check the price again.";

test("a price that changed is asked for again, with the server’s message", () => {
  assert.deepEqual(retryAnswer(new ApiError(409, "quote_changed", moreFailed)), { again: moreFailed });
});

test("every other answer to Start is handled as for any start", () => {
  assert.deepEqual(retryAnswer(new ApiError(403, "pro_required", "Part of Pro.")), { problem: "Part of Pro.", close: true });
  assert.deepEqual(retryAnswer(new ApiError(0, "network_error", "No answer.")), { problem: "No answer.", close: false });
});

test("the new price is for the photos that are failed now", async () => {
  const priced: number[] = [];
  const price = async (batch: ReturnType<typeof summary>) => { priced.push(batch.counts.failed); return "quote"; };
  assert.equal(await priceRetry(async () => summary({ failed: 7, completed: 3 }), price), "quote");
  assert.deepEqual(priced, [7]);
});

test("no price is asked for while photos run again, or when none is failed", async () => {
  const price = async () => { throw new Error("not asked"); };
  assert.equal(await priceRetry(async () => summary({ failed: 2, queued: 1 }), price), null);
  assert.equal(await priceRetry(async () => summary({ completed: 2 }), price), null);
  assert.equal(await priceRetry(async () => ({ ...summary({ failed: 2 }), cancelled: true }), price), null);
});

type Retry = NonNullable<BatchSummary["retry"]>;
const step = (started: number, left: number, refusal: Retry["refusal"] = null): BatchSummary => ({ ...summary({ queued: started, failed: left }), retry: { started, left, refusal } });

/** The retry route answering these, in turn: an error is thrown, a batch returned. The last one repeats. */
function server(...answers: (BatchSummary | Error)[]) {
  const fresh = summary({ queued: 1, failed: 9 });
  const seen = { calls: 0, reads: 0, started: [] as number[], fresh };
  const run = () => runRetry({
    call: async () => {
      const answer = answers[Math.min(seen.calls++, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return answer;
    },
    read: async () => { seen.reads++; return fresh; },
    onStep: async (_, started) => { seen.started.push(started); },
  });
  return { seen, run };
}

test("the call is repeated until no failed photo is left to try", async () => {
  const last = step(63, 0);
  const { seen, run } = server(step(100, 163), step(100, 63), last);
  assert.deepEqual(await run(), { end: "done", batch: last });
  assert.deepEqual([seen.calls, seen.reads, seen.started], [3, 0, [100, 200]]);
});

test("a call that starts nothing ends the repeats", async () => {
  const { seen, run } = server(step(100, 50), step(0, 50));
  assert.equal((await run()).end, "done");
  assert.equal(seen.calls, 2);
});

test("when the server starts nothing and failed photos remain, the page is told they are held back", async () => {
  const held: BatchSummary = { ...summary({ failed: 2, completed: 1 }), retry: { started: 0, left: 0, refusal: null } };
  const { seen, run } = server(held);
  assert.deepEqual(await run(), { end: "held", batch: held });
  assert.equal(seen.calls, 1);
  assert.equal(heldForCheck, "These photos can’t be started again yet: their credits need a check by our team.");
});

test("photos held back after others were started, or with none failed, end as usual", async () => {
  const rest: BatchSummary = { ...summary({ queued: 100, failed: 2 }), retry: { started: 0, left: 0, refusal: null } };
  assert.deepEqual(await server(step(100, 5), rest).run(), { end: "done", batch: rest });
  const none = step(0, 0);
  assert.deepEqual(await server(none).run(), { end: "done", batch: none });
});

test("a refusal in an answer stops the repeats, keeps its message and reads the batch again", async () => {
  const refusal = { code: "no_credits", message: "Not enough credits." };
  const { seen, run } = server(step(100, 900), step(100, 800, refusal), step(100, 700));
  assert.deepEqual(await run(), { end: "refused", batch: seen.fresh, code: "no_credits", why: "200 photos were started again. Not enough credits." });
  assert.deepEqual([seen.calls, seen.reads], [2, 1]);
});

test("a later call refused with its own status is a refusal too, so a changed price is asked for again", async () => {
  const { seen, run } = server(step(100, 900), new ApiError(409, "quote_changed", moreFailed));
  assert.deepEqual(await run(), { end: "refused", batch: seen.fresh, code: "quote_changed", why: `100 photos were started again. ${moreFailed}` });
  assert.equal(seen.reads, 1);
});

test("a call without an answer in the middle stops the repeats and asks for the summary", async () => {
  const lost = [new ApiError(0, "network_error", "No answer."), new ApiError(502, "request_failed", "Bad gateway."),
    new ApiError(408, "request_failed", "Time-out."), new Error("aborted")];
  for (const error of lost) {
    const { seen, run } = server(step(100, 900), error, step(100, 700));
    assert.deepEqual(await run(), { end: "lost", batch: seen.fresh }, error.message);
    assert.deepEqual([seen.calls, seen.reads], [2, 1]);
  }
});

test("when the summary can’t be read either, the last answer stands", async () => {
  const first = step(100, 900);
  let calls = 0;
  const end = await runRetry({
    call: async () => { if (calls++) throw new ApiError(0, "network_error", "No answer."); return first; },
    read: async () => { throw new ApiError(0, "network_error", "No answer."); },
    onStep: async () => {},
  });
  assert.deepEqual(end, { end: "lost", batch: first });
});

test("a first call that fails is answered as any start", async () => {
  const error = new ApiError(403, "pro_required", "Part of Pro.");
  const { seen, run } = server(error);
  await assert.rejects(run(), (thrown) => thrown === error);
  assert.deepEqual([seen.calls, seen.reads], [1, 0]);
});

test("an older server’s answer makes one call", async () => {
  const answer = summary({ queued: 5 });
  const { seen, run } = server(answer);
  assert.deepEqual(await run(), { end: "done", batch: answer });
  assert.deepEqual([seen.calls, seen.reads], [1, 0]);
});

test("no more than 40 calls are made; then the summary is read", async () => {
  const { seen, run } = server(step(1, 5));
  assert.deepEqual(await run(), { end: "done", batch: seen.fresh });
  assert.equal(mostRetryCalls, 40);
  assert.deepEqual([seen.calls, seen.reads], [40, 1]);
});

test("the sentences of a retry in steps", () => {
  assert.equal(retryProgressLine(0, 1), "Starting again: 0 of 1 photo");
  assert.equal(retryProgressLine(100, 300), "Starting again: 100 of 300 photos");
  assert.equal(retryProgressLine(300, 1000), "Starting again: 300 of 1,000 photos");
  assert.equal(retryStoppedLine(1, "No."), "1 photo was started again. No.");
  assert.equal(retryStoppedLine(1000, "No."), "1,000 photos were started again. No.");
  assert.equal(retryStoppedLine(0, "No."), "No.");
  assert.equal(someStartedAgain, "Some photos were started again. Check the list, then press Retry failed for the rest.");
});
