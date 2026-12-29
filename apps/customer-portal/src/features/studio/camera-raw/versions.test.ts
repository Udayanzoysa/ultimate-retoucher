import assert from "node:assert/strict";
import test from "node:test";
import type { EditingJob, JobStatus, StudioImage } from "../api.ts";
import { DEFAULT_RECIPE, developParams } from "./recipe.ts";
import { collapseDevelops, currentDevelop, developName, isDevelopJob } from "./versions.ts";

const photo = (id: string): StudioImage => ({
  id, kind: "original", displayName: id, width: 1, height: 1, previewUrl: "", downloadUrl: null, format: "DNG",
  raw: { camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [{ id: "neutral", name: "Neutral" }, { id: "portrait", name: "Portrait" }], provisional: false },
});

function job(id: string, over: Partial<EditingJob> = {}, photoId = "p1"): EditingJob {
  return {
    id, operationId: "o", operationCode: "DEVELOP_RAW", operationName: "Develop", creditCost: 0, isSimulated: false,
    status: "completed" as JobStatus, original: photo(photoId), reference: null, output: null,
    createdAt: "2026-12-22T10:00:00Z", resultDetails: {}, params: developParams(DEFAULT_RECIPE, "srgb"), ...over,
  };
}

test("collapseDevelops keeps the newest develop, the mask and the retouch, in order", () => {
  const older = job("d1", { createdAt: "2026-12-22T10:00:00Z" });
  const newer = job("d2", { createdAt: "2026-12-22T10:05:00Z" });
  const failed = job("d3", { status: "failed", createdAt: "2026-12-22T10:06:00Z" });
  const superseded = job("d4", { createdAt: "2026-12-22T10:07:00Z", resultDetails: { superseded: true } });
  const mask = job("m1", { operationCode: "SKIN_MASK", params: undefined });
  const retouch = job("r1", { operationCode: "MANUAL_ADJUSTMENTS", params: { exposure: 10 } });
  const other = job("d5", { createdAt: "2026-12-22T10:01:00Z" }, "p2");
  const list = [older, mask, newer, failed, superseded, other, retouch];
  assert.deepEqual(collapseDevelops(list).map((j) => j.id), ["m1", "d2", "d5", "r1"]);
  assert.deepEqual(collapseDevelops([]), []);
});

test("a photo whose only develop is running keeps that card", () => {
  const running = job("d2", { status: "processing", createdAt: "2026-12-22T10:05:00Z" });
  const cancelled = job("d1", { status: "cancelled", createdAt: "2026-12-22T10:00:00Z" });
  const ready = job("d3", { createdAt: "2026-12-22T10:01:00Z" }, "p2");
  assert.deepEqual(collapseDevelops([running, cancelled, ready]).map((j) => j.id), ["d2", "d3"]);
  assert.deepEqual(collapseDevelops([job("q1", { status: "queued" }), job("q2", { status: "cancelled" })]).map((j) => j.id), ["q1"]);
});

test("a photo whose only develop failed keeps that card", () => {
  const failed = job("d2", { status: "failed", createdAt: "2026-12-22T10:05:00Z" });
  const older = job("d1", { status: "failed", createdAt: "2026-12-22T10:00:00Z" });
  assert.deepEqual(collapseDevelops([older, failed]).map((j) => j.id), ["d2"]);
  // A completed develop wins over a newer running or failed one.
  const done = job("d0", { createdAt: "2026-12-22T09:00:00Z" });
  assert.deepEqual(collapseDevelops([failed, done, job("d9", { status: "processing", createdAt: "2026-12-22T11:00:00Z" })]).map((j) => j.id), ["d0"]);
});

test("currentDevelop is the newest completed, not superseded develop of the photo", () => {
  const a = job("a", { createdAt: "2026-12-22T10:00:00Z" });
  const b = job("b", { createdAt: "2026-12-22T10:02:00Z", resultDetails: { superseded: true } });
  const c = job("c", { createdAt: "2026-12-22T10:01:00Z" });
  assert.equal(currentDevelop([a, b, c], "p1")?.id, "c");
  assert.equal(currentDevelop([a, b, c], "p2"), undefined);
  assert.equal(isDevelopJob(a), true);
  assert.equal(isDevelopJob(job("x", { operationCode: "SPOT_HEALING" })), false);
});

test("developName", () => {
  assert.equal(developName(job("a")), "Camera RAW · Neutral");
  assert.equal(developName(job("b", { params: developParams({ ...DEFAULT_RECIPE, profile: "portrait" }, "srgb") })), "Camera RAW · Portrait");
  assert.equal(developName(job("c", { params: developParams({ ...DEFAULT_RECIPE, profile: "gone" }, "srgb") })), "Camera RAW · gone");
});

test("a page whose only completed develop is superseded has no card for that photo", () => {
  const superseded = job("d1", { createdAt: "2026-12-22T10:00:00Z", resultDetails: { superseded: true } });
  const older = job("d0", { createdAt: "2026-12-22T09:00:00Z", resultDetails: { superseded: true } });
  const other = job("d2", {}, "p2");
  assert.deepEqual(collapseDevelops([superseded, older, other]).map((j) => j.id), ["d2"]);
  // A failed develop newer than the superseded ones still keeps its card.
  const failed = job("d3", { status: "failed", createdAt: "2026-12-22T11:00:00Z" });
  assert.deepEqual(collapseDevelops([failed, superseded]).map((j) => j.id), ["d3"]);
});
