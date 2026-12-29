import assert from "node:assert/strict";
import test from "node:test";
import { processingLabel } from "./api.ts";

test("processingLabel words", () => {
  assert.equal(processingLabel({ isSimulated: true, processingProvider: "retouch4me" }), "Retouch4me Cloud (simulated)");
  assert.equal(processingLabel({ isSimulated: false, processingProvider: "retouch4me" }), "Retouch4me Cloud");
  assert.equal(processingLabel({ isSimulated: true, processingProvider: "local" }), "Simulated");
  assert.equal(processingLabel({ isSimulated: false, processingProvider: "local" }), "Ultimate Retoucher");
});
