import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditingJob, StudioImage } from "./api.ts";
import { editBase, fabricEditBase, manualEditBase, spotEditBase, toolEditBase } from "./edit-base.ts";

function image(id: string, kind: StudioImage["kind"]): StudioImage {
  return { id, kind, displayName: id, width: 100, height: 80, previewUrl: `/media/${id}`, downloadUrl: null, format: "JPEG", raw: null };
}

const original = image("original", "original");
const output = image("output", "output");

function job(overrides: Partial<EditingJob> = {}): EditingJob {
  return {
    id: "job-1", operationId: "op-skin", operationCode: "SKIN_RETOUCHING", operationName: "Skin Retouch",
    creditCost: 2, isSimulated: false, processingProvider: "local", status: "completed",
    original, reference: null, output, createdAt: "2026-12-10T00:00:00Z", resultDetails: {},
    ...overrides,
  };
}

test("a completed local edit on screen is the base: its output is the image to edit", () => {
  assert.deepEqual(editBase(job(), false), { baseJobId: "job-1", image: output });
});

test("a queued, processing, failed or cancelled edit is not a base", () => {
  for (const status of ["queued", "processing", "failed", "cancelled"] as const) {
    assert.deepEqual(editBase(job({ status, output: status === "failed" ? null : output }), false), { image: original }, status);
  }
});

test("a completed edit without an output is not a base", () => {
  assert.deepEqual(editBase(job({ output: null }), false), { image: original });
});

test("a Retouch4me edit is not a base", () => {
  assert.deepEqual(editBase(job({ processingProvider: "retouch4me" }), false), { image: original });
});

test("a simulated edit is not a base", () => {
  assert.deepEqual(editBase(job({ isSimulated: true }), false), { image: original });
});

test("start from original drops the base", () => {
  const result = editBase(job(), true);
  assert.deepEqual(result, { image: original });
  assert.equal("baseJobId" in result, false);
});

test("no job on screen has no base and no image", () => {
  assert.deepEqual(editBase(undefined, false), { image: undefined });
});

test("Manual Adjustments on a manual version re-edits it from that version's own base", () => {
  const base = image("base-output", "output");
  const manual = job({ id: "manual-1", operationCode: "MANUAL_ADJUSTMENTS", baseJobId: "job-0", editBase: base });
  assert.deepEqual(manualEditBase(manual, false), { baseJobId: "job-0", image: base });
  assert.deepEqual(manualEditBase(manual, true), { image: original });
});

test("Manual Adjustments on an unchained manual version edits the original", () => {
  const manual = job({ id: "manual-1", operationCode: "MANUAL_ADJUSTMENTS", baseJobId: null, editBase: null });
  assert.deepEqual(manualEditBase(manual, false), { image: original });
});

test("Manual Adjustments on a chained version whose base image is missing has no image", () => {
  const manual = job({ id: "manual-1", operationCode: "MANUAL_ADJUSTMENTS", baseJobId: "job-0", editBase: null });
  assert.deepEqual(manualEditBase(manual, false), { baseJobId: "job-0", image: undefined });
});

test("Manual Adjustments on another tool's version builds on it", () => {
  assert.deepEqual(manualEditBase(job(), false), { baseJobId: "job-1", image: output });
});

test("a failed or cancelled chained edit keeps its own base, so a retry processes the same input", () => {
  const base = image("base-output", "output");
  for (const status of ["failed", "cancelled"] as const) {
    assert.deepEqual(editBase(job({ status, output: null, baseJobId: "job-0", editBase: base }), false), { baseJobId: "job-0", image: base }, status);
    assert.deepEqual(editBase(job({ status, output: null, baseJobId: "job-0", editBase: base }), true), { image: original }, status);
  }
});

test("a failed unchained edit starts from the original", () => {
  assert.deepEqual(editBase(job({ status: "failed", output: null, baseJobId: null, editBase: null }), false), { image: original });
});

test("a job with no processing provider is treated as local", () => {
  const { processingProvider: _unused, ...local } = job();
  assert.deepEqual(editBase(local, false), { baseJobId: "job-1", image: output });
});

test("Spot Heal on a Skin version builds on the Skin result", () => {
  assert.deepEqual(spotEditBase(job(), false), { baseJobId: "job-1", image: output });
});

test("Spot Heal on a Blemish version builds on the Blemish result", () => {
  const blemish = job({ id: "blemish-1", operationCode: "PIMPLE_BLEMISH_REMOVAL" });
  assert.deepEqual(spotEditBase(blemish, false), { baseJobId: "blemish-1", image: output });
});

test("Spot Heal on a Spot Heal version keeps refining that version's own base", () => {
  const base = image("blemish-output", "output");
  const spot = job({ id: "spot-1", operationCode: "SPOT_HEALING", baseJobId: "blemish-1", editBase: base });
  assert.deepEqual(spotEditBase(spot, false), { baseJobId: "blemish-1", image: base });
  const unchained = job({ id: "spot-1", operationCode: "SPOT_HEALING", baseJobId: null, editBase: null });
  assert.deepEqual(spotEditBase(unchained, false), { image: original });
});

test("Spot Heal on a queued or failed unchained version starts from the original", () => {
  assert.deepEqual(spotEditBase(job({ status: "queued", output: null }), false), { image: original });
  assert.deepEqual(spotEditBase(job({ status: "failed", output: null }), false), { image: original });
});

test("Spot Heal with start from original drops every base, its own included", () => {
  assert.deepEqual(spotEditBase(job(), true), { image: original });
  const spot = job({ id: "spot-1", operationCode: "SPOT_HEALING", baseJobId: "blemish-1", editBase: image("b", "output") });
  assert.deepEqual(spotEditBase(spot, true), { image: original });
});

test("Spot Heal refines a completed Retouch4me Blemish version from its result", () => {
  const blemish = job({ id: "blemish-r4m", operationCode: "PIMPLE_BLEMISH_REMOVAL", processingProvider: "retouch4me" });
  assert.deepEqual(spotEditBase(blemish, false), { baseJobId: "blemish-r4m", image: output });
  assert.deepEqual(spotEditBase(blemish, true), { image: original });
});

test("Retouch4me Blemish is still not a base for other tools", () => {
  const blemish = job({ id: "blemish-r4m", operationCode: "PIMPLE_BLEMISH_REMOVAL", processingProvider: "retouch4me" });
  assert.deepEqual(editBase(blemish, false), { image: original });
});

test("Fabric on a Fabric version re-edits from that version's own base", () => {
  const base = image("base-output", "output");
  const fabric = job({ id: "fabric-1", operationCode: "FABRIC_RETOUCHING", baseJobId: "job-0", editBase: base });
  assert.deepEqual(fabricEditBase(fabric, false), { baseJobId: "job-0", image: base });
  const unchained = job({ id: "fabric-1", operationCode: "FABRIC_RETOUCHING", baseJobId: null, editBase: null });
  assert.deepEqual(fabricEditBase(unchained, false), { image: original });
});

test("Fabric on a Skin version builds on the Skin result", () => {
  assert.deepEqual(fabricEditBase(job(), false), { baseJobId: "job-1", image: output });
});

test("Fabric with start from original drops every base, its own included", () => {
  const fabric = job({ id: "fabric-1", operationCode: "FABRIC_RETOUCHING", baseJobId: "job-0", editBase: image("b", "output") });
  assert.deepEqual(fabricEditBase(fabric, true), { image: original });
  assert.deepEqual(fabricEditBase(job(), true), { image: original });
});

test("SKIN_MASK job is never a base", () => {
  const mask = job({ id: "mask-1", operationCode: "SKIN_MASK", creditCost: 0 });
  for (const start of [editBase, manualEditBase, spotEditBase, fabricEditBase]) {
    assert.deepEqual(start(mask, false), { image: original }, start.name);
  }
  const chained = { id: "mask-1", operationCode: "SKIN_MASK", output: null, baseJobId: "job-0", editBase: image("b", "output") };
  for (const status of ["completed", "failed", "cancelled"] as const) {
    assert.deepEqual(editBase(job({ ...chained, status }), false), { image: original }, status);
  }
});

test("the Skin Mask looks at the original upload, whatever version is on screen", () => {
  assert.deepEqual(toolEditBase("SKIN_MASK", job(), false), { image: original });
  assert.equal("baseJobId" in toolEditBase("SKIN_MASK", job(), false), false);
  const failed = job({ status: "failed", output: null, baseJobId: "job-0", editBase: image("b", "output") });
  assert.deepEqual(toolEditBase("SKIN_MASK", failed, false), { image: original });
  assert.deepEqual(toolEditBase("SKIN_MASK", undefined, false), { image: undefined });
});

test("every other tool starts from the version on screen, and Fabric re-edits its own", () => {
  assert.deepEqual(toolEditBase("DODGE_BURN", job(), false), { baseJobId: "job-1", image: output });
  assert.deepEqual(toolEditBase("DODGE_BURN", job(), true), { image: original });
  assert.deepEqual(toolEditBase(undefined, job(), false), { baseJobId: "job-1", image: output });
  const base = image("base-output", "output");
  const fabric = job({ id: "fabric-1", operationCode: "FABRIC_RETOUCHING", baseJobId: "job-0", editBase: base });
  assert.deepEqual(toolEditBase("FABRIC_RETOUCHING", fabric, false), { baseJobId: "job-0", image: base });
});

const rawOriginal: StudioImage = {
  ...image("raw-original", "original"), format: "DNG",
  raw: { camera: { make: "Canon", model: "EOS R6" }, profiles: [], provisional: false },
};
const developed = image("developed", "output");
const develop = job({
  id: "develop-1", operationId: "op-develop", operationCode: "DEVELOP_RAW", operationName: "Camera RAW", creditCost: 0,
  original: rawOriginal, output: developed,
});

test("a RAW original with no job on screen builds on its develop", () => {
  const based = { baseJobId: "develop-1", image: developed };
  for (const start of [editBase, manualEditBase, spotEditBase, fabricEditBase]) {
    assert.deepEqual(start(undefined, false, develop), based, start.name);
  }
  assert.deepEqual(toolEditBase("DODGE_BURN", undefined, false, develop), based);
  assert.deepEqual(editBase(job({ original: rawOriginal, status: "queued", output: null }), false, develop), based);
  assert.deepEqual(editBase(job({ original: rawOriginal, status: "failed", output: null, baseJobId: null, editBase: null }), false, develop), based);
  assert.deepEqual(editBase(job({ original: rawOriginal, processingProvider: "retouch4me" }), false, develop), based);
  assert.deepEqual(editBase(develop, false, develop), based);
  assert.deepEqual(editBase(undefined, false, { ...develop, output: null }), { baseJobId: "develop-1", image: undefined });
});

test("start from original on a RAW still builds on the develop", () => {
  const based = { baseJobId: "develop-1", image: developed };
  for (const start of [editBase, manualEditBase, spotEditBase, fabricEditBase]) {
    assert.deepEqual(start(undefined, true, develop), based, start.name);
    assert.deepEqual(start(develop, true, develop), based, start.name);
  }
  assert.deepEqual(toolEditBase("DODGE_BURN", develop, true, develop), based);
  const tool = job({ id: "tool-1", original: rawOriginal, baseJobId: "develop-1", editBase: developed });
  assert.deepEqual(editBase(tool, true, develop), { baseJobId: "tool-1", image: output });
  const manual = job({ id: "manual-1", operationCode: "MANUAL_ADJUSTMENTS", original: rawOriginal, baseJobId: "develop-1", editBase: developed });
  assert.deepEqual(manualEditBase(manual, true, develop), { baseJobId: "develop-1", image: developed });
});

test("a completed local edit on a RAW stays the base", () => {
  const tool = job({ id: "tool-1", original: rawOriginal, baseJobId: "develop-1", editBase: developed });
  assert.deepEqual(editBase(tool, false, develop), { baseJobId: "tool-1", image: output });
  assert.deepEqual(toolEditBase("DODGE_BURN", tool, false, develop), { baseJobId: "tool-1", image: output });
  const failed = job({ id: "tool-2", original: rawOriginal, status: "failed", output: null, baseJobId: "tool-1", editBase: output });
  assert.deepEqual(editBase(failed, false, develop), { baseJobId: "tool-1", image: output });
});

test("a mask tool on a RAW is made from the development", () => {
  const tool = job({ id: "tool-1", original: rawOriginal, baseJobId: "develop-1", editBase: developed });
  assert.deepEqual(toolEditBase("SKIN_MASK", tool, false, develop), { baseJobId: "develop-1", image: developed });
  assert.deepEqual(toolEditBase("SKIN_MASK", undefined, false, develop), { baseJobId: "develop-1", image: developed });
  const mask = job({ id: "mask-1", operationCode: "SKIN_MASK", original: rawOriginal, baseJobId: "develop-1", editBase: developed });
  assert.deepEqual(editBase(mask, false, develop), { baseJobId: "develop-1", image: developed });
});

test("a superseded develop on screen is not a base: the current develop is", () => {
  const older = job({ ...develop, id: "develop-0", output: image("gone", "output"), resultDetails: { superseded: true } });
  assert.deepEqual(editBase(older, false, develop), { baseJobId: "develop-1", image: developed });
  assert.deepEqual(editBase(older, false), { image: undefined });
  assert.deepEqual(toolEditBase("DODGE_BURN", older, true, develop), { baseJobId: "develop-1", image: developed });
});

test("a RAW with no develop has no image to edit", () => {
  for (const raw of [
    job({ original: rawOriginal, status: "queued", output: null }), job({ ...develop, status: "processing", output: null }),
    job({ ...develop, status: "failed", output: null }), job({ original: rawOriginal, processingProvider: "retouch4me" }),
  ]) {
    for (const start of [editBase, manualEditBase, spotEditBase, fabricEditBase]) {
      assert.deepEqual(start(raw, false), { image: undefined }, `${start.name} ${raw.status}`);
      assert.deepEqual(start(raw, true), { image: undefined }, `${start.name} ${raw.status}`);
    }
    assert.deepEqual(toolEditBase("SKIN_MASK", raw, false), { image: undefined });
  }
});

test("a JPEG with a develop given behaves as today", () => {
  const jpegDevelop = job({ ...develop, original });
  for (const given of [develop, jpegDevelop]) {
    assert.deepEqual(editBase(job(), false, given), { baseJobId: "job-1", image: output });
    assert.deepEqual(editBase(job(), true, given), { image: original });
    assert.deepEqual(editBase(job({ status: "queued", output: null }), false, given), { image: original });
    assert.deepEqual(manualEditBase(job({ id: "manual-1", operationCode: "MANUAL_ADJUSTMENTS" }), true, given), { image: original });
    assert.deepEqual(spotEditBase(job({ operationCode: "PIMPLE_BLEMISH_REMOVAL" }), true, given), { image: original });
    assert.deepEqual(fabricEditBase(job({ operationCode: "FABRIC_RETOUCHING", baseJobId: null, editBase: null }), false, given), { image: original });
    assert.deepEqual(toolEditBase("SKIN_MASK", job(), false, given), { image: original });
  }
  assert.deepEqual(editBase(undefined, false, jpegDevelop), { image: undefined });
  assert.deepEqual(toolEditBase("SKIN_MASK", undefined, false, jpegDevelop), { image: undefined });
});
