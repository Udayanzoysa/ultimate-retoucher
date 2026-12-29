import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { pendingChange } from "./pending-change.ts";

test("a change is sent once after the quiet time, with the last value", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent: number[] = [];
  const change = pendingChange<number>(300, (value) => sent.push(value));
  change.soon(1);
  t.mock.timers.tick(200);
  change.soon(2);
  t.mock.timers.tick(299);
  assert.deepEqual(sent, []);
  t.mock.timers.tick(1);
  assert.deepEqual(sent, [2]);
  assert.equal(change.isWaiting(), false);
});

test("now sends at once and drops what waited", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent: string[] = [];
  const change = pendingChange<string>(300, (value) => sent.push(value));
  change.soon("slider");
  change.now("select");
  t.mock.timers.tick(1000);
  assert.deepEqual(sent, ["select"]);
});

test("flush sends a waiting change at once, and nothing when none waits", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const send = mock.fn<(value: number) => void>();
  const change = pendingChange<number>(300, send);
  change.flush();
  assert.equal(send.mock.callCount(), 0);
  change.soon(7);
  change.flush();
  t.mock.timers.tick(1000);
  assert.deepEqual(send.mock.calls.map((call) => call.arguments[0]), [7]);
});

test("cancel drops a waiting change", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent: number[] = [];
  const change = pendingChange<number>(300, (value) => sent.push(value));
  change.soon(3);
  change.cancel();
  change.flush();
  t.mock.timers.tick(1000);
  assert.deepEqual(sent, []);
});
