import assert from "node:assert/strict";
import test from "node:test";
import { jobName, processingLabel } from "./api.ts";

test("processingLabel words", () => {
  assert.equal(processingLabel({ isSimulated: true, processingProvider: "retouch4me" }), "Premium (simulated)");
  assert.equal(processingLabel({ isSimulated: false, processingProvider: "retouch4me" }), "Premium");
  assert.equal(processingLabel({ isSimulated: true, processingProvider: "local" }), "Simulated");
  assert.equal(processingLabel({ isSimulated: false, processingProvider: "local" }), "Standard");
});

test("an older job of several Premium tools is named as a Premium retouch", () => {
  assert.equal(jobName({ operationCode: "CLOUD_RETOUCH", operationName: "Cloud Retouch" }), "Premium Retouch");
  assert.equal(jobName({ operationName: "Cloud Retouch" }), "Premium Retouch", "a summary without the code");
  assert.equal(jobName({ operationCode: "RETOUCH_SELECTION", operationName: "Retouch" }), "Retouch");
});
