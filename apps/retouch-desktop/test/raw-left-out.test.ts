import assert from "node:assert/strict";
import { test } from "node:test";
import { leftOutLine, newRaw } from "../src/renderer/raw-left-out.ts";
import type { RawSettings } from "../src/shared/raw.ts";

const raw = (hasApplied: boolean, status: "ready" | "missing" = "ready", state: RawSettings["state"] = "ready") =>
  ({ status, rawWorkspace: { editing: true, hasApplied }, raw: { state } as RawSettings });
const failed = (hasApplied: boolean) => raw(hasApplied, "ready", "failed");

test("a RAW photo is new until Open in Retoucher was pressed on it; other photos never are", () => {
  assert.equal(newRaw(raw(false)), true);
  assert.equal(newRaw(raw(true)), false);
  assert.equal(newRaw(raw(false, "missing")), false); // its own chip says what is wrong
  assert.equal(newRaw({ status: "ready" }), false);
});

test("the line says how many RAW photos are left out and what to do", () => {
  assert.equal(leftOutLine([]), null);
  assert.equal(leftOutLine([raw(false)]), "1 RAW photo is left out. Open it and press Open in Retoucher first.");
  assert.equal(leftOutLine([raw(false), raw(false), raw(false)]), "3 RAW photos are left out. Open each one and press Open in Retoucher first.");
  // One that is in Camera RAW again has other buttons there: Apply RAW changes, or Return without applying.
  assert.equal(leftOutLine([raw(true)]), "1 RAW photo is left out. Open it and finish its Camera RAW changes first.");
  assert.equal(leftOutLine([raw(true), raw(false)]), "2 RAW photos are left out. Open each one and finish its Camera RAW changes first.");
});

test("a RAW photo that could not be developed is told to press Try again: its Open in Retoucher is switched off", () => {
  assert.equal(leftOutLine([failed(false)]), "1 RAW photo is left out. It could not be developed: open it and press Try again.");
  assert.equal(leftOutLine([failed(false), failed(true), failed(false)]), "3 RAW photos are left out. They could not be developed: open each one and press Try again.");
  // Beside photos that need another button the line names none.
  for (const other of [raw(false), raw(true)]) {
    assert.equal(leftOutLine([other, failed(false), raw(false)]), "3 RAW photos are left out. Open each one and finish its Camera RAW step first.");
  }
});
