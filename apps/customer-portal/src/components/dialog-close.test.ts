import assert from "node:assert/strict";
import { test } from "node:test";
import { closeHandlers } from "./dialog-close.ts";

function dialog() {
  const calls: string[] = [];
  return {
    calls,
    close: () => { calls.push("closed"); },
    event: { preventDefault: () => { calls.push("prevented"); }, currentTarget: { showModal: () => { calls.push("shown again"); } } },
  };
}

test("Escape closes a dialog that sends nothing, through its owner only", () => {
  const { calls, close, event } = dialog();
  closeHandlers(false, close).onCancel(event);
  assert.deepEqual(calls, ["prevented", "closed"]);
});

test("Escape does nothing while a request runs", () => {
  const { calls, close, event } = dialog();
  closeHandlers(true, close).onCancel(event);
  assert.deepEqual(calls, ["prevented"]);
});

test("a dialog the browser closed anyway is shown again while a request runs", () => {
  const { calls, close, event } = dialog();
  closeHandlers(true, close).onClose(event);
  assert.deepEqual(calls, ["shown again"]);
});

test("a dialog the browser closed with nothing running is closed for its owner too", () => {
  const { calls, close, event } = dialog();
  closeHandlers(false, close).onClose(event);
  assert.deepEqual(calls, ["closed"]);
});

test("Escape pressed twice while a start runs leaves the dialog open", () => {
  const { calls, close, event } = dialog();
  closeHandlers(true, close).onCancel(event);
  closeHandlers(true, close).onClose(event);
  assert.deepEqual(calls, ["prevented", "shown again"]);
});
