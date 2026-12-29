import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditingJob, StudioImage } from "./api.ts";
import {
  currentMask, isMaskJob, maskSaveError, maskSaveStatus, maskSettings, maskState, maskToFollow, newestMask, photoVersions, shownMask,
} from "./masks.ts";

function image(id: string, kind: StudioImage["kind"]): StudioImage {
  return { id, kind, displayName: id, width: 100, height: 80, previewUrl: `/media/${id}`, downloadUrl: kind === "output" ? `/download/${id}` : null, format: "JPEG", raw: null };
}

function job(id: string, minute: number, overrides: Partial<EditingJob> = {}): EditingJob {
  return {
    id, operationId: "op-skin", operationCode: "SKIN_RETOUCHING", operationName: "Skin Retouch",
    creditCost: 2, isSimulated: false, processingProvider: "local", status: "completed",
    original: image("photo", "original"), reference: null, output: image(`${id}-output`, "output"),
    createdAt: `2026-12-22T00:${String(minute).padStart(2, "0")}:00Z`, resultDetails: {},
    ...overrides,
  };
}

function mask(id: string, minute: number, overrides: Partial<EditingJob> = {}): EditingJob {
  return job(id, minute, { operationId: "op-mask", operationCode: "SKIN_MASK", operationName: "Skin Mask", creditCost: 0, ...overrides });
}

const other = image("another-photo", "original");

test("mask jobs are not versions", () => {
  assert.equal(isMaskJob(mask("mask-1", 1)), true);
  assert.equal(isMaskJob(job("skin-1", 1)), false);
  assert.equal(isMaskJob(undefined), false);
  const jobs = [
    mask("mask-3", 5), job("tone-1", 4, { operationCode: "DODGE_BURN" }), mask("mask-2", 3, { status: "failed", output: null }),
    mask("mask-1", 2, { status: "processing", output: null }), job("skin-1", 1), job("elsewhere", 6, { original: other }),
  ];
  assert.deepEqual(photoVersions(jobs, "photo").map((version) => version.id), ["tone-1", "skin-1"]);
  assert.deepEqual(photoVersions(jobs, undefined), []);
});

test("photoVersions keeps a develop job: a development is a version", () => {
  const develop = job("develop-1", 1, { operationId: "op-develop", operationCode: "DEVELOP_RAW", operationName: "Camera RAW", creditCost: 0 });
  const jobs = [job("tone-1", 3, { operationCode: "DODGE_BURN", baseJobId: "develop-1" }), mask("mask-1", 2, { baseJobId: "develop-1" }), develop];
  assert.deepEqual(photoVersions(jobs, "photo").map((version) => version.id), ["tone-1", "develop-1"]);
  assert.equal(currentMask(jobs, "photo")?.id, "mask-1");
});

test("newest completed mask job is current", () => {
  const jobs = [
    mask("older", 2), mask("newest-finished", 7), mask("oldest", 1), job("skin", 9),
    mask("running", 10, { status: "processing", output: null }), mask("failed", 8, { status: "failed", output: null }),
    mask("without-picture", 9, { output: null }), mask("elsewhere", 11, { original: other }),
  ];
  assert.equal(currentMask(jobs, "photo")?.id, "newest-finished");
  assert.equal(currentMask([job("skin", 1)], "photo"), undefined);
  assert.equal(currentMask(jobs, undefined), undefined);
});

test("the newest mask job is the one whose progress shows, finished or not", () => {
  const running = mask("running", 10, { status: "processing", output: null });
  assert.equal(newestMask([mask("finished", 7), running, job("skin", 11)], "photo"), running);
  assert.equal(newestMask([mask("elsewhere", 11, { original: other })], "photo"), undefined);
  // A fresher copy is listed first; the job list may still hold an older one.
  const finished = mask("running", 10);
  assert.equal(newestMask([finished, running], "photo"), finished);
  assert.equal(newestMask([mask("whole-second", 5), mask("later", 5, { createdAt: "2026-12-22T00:05:00.250000Z" })], "photo")?.id, "later");
});

test("a mask's settings are its job's params", () => {
  assert.deepEqual(maskSettings(mask("mask-1", 1, { params: { sensitivity: 40, coverage: 0 } as EditingJob["params"] })), { sensitivity: 40, coverage: 0 });
  assert.deepEqual(maskSettings(mask("mask-1", 1)), {});
  assert.deepEqual(maskSettings(undefined), {});
  assert.deepEqual(maskSettings(job("fabric", 1, { params: { spots: [] } })), {});
});

test("a page opened by a mask's own link shows that mask, not the photo's newest", () => {
  const older = mask("older", 2);
  const jobs = [mask("newer", 7), older, job("skin", 9)];
  assert.equal(shownMask(jobs, "photo", older, undefined), older);
  // Still running or failed, it shows its own settings and no other mask's picture.
  for (const status of ["processing", "failed"] as const) {
    const unfinished = mask("older", 2, { status, output: null });
    assert.equal(shownMask([mask("newer", 7), unfinished], "photo", unfinished, undefined), unfinished, status);
  }
  // Its own end on this page is no new save.
  assert.equal(shownMask([mask("newer", 7), older], "photo", older, mask("older", 2)), older);
});

test("a mask saved on a mask's own page takes its place once it has finished", () => {
  const older = mask("older", 2);
  const saved = mask("saved", 12);
  assert.equal(shownMask([mask("newer", 7), older], "photo", older, saved), saved);
  // The job list may still hold an older copy of it, and a later save that runs or fails changes nothing.
  const jobs = [mask("later", 14, { status: "failed", output: null }), mask("saved", 12, { status: "queued", output: null }), older];
  assert.equal(shownMask(jobs, "photo", older, saved), saved);
});

test("everywhere else the mask shown is the photo's newest finished one", () => {
  const newer = mask("newer", 7);
  const jobs = [mask("running", 10, { status: "processing", output: null }), newer, mask("older", 2)];
  assert.equal(shownMask(jobs, "photo", undefined, undefined), newer);
  const saved = mask("saved", 12);
  assert.equal(shownMask(jobs, "photo", undefined, saved), saved);
  assert.equal(shownMask([job("skin", 1)], "photo", undefined, undefined), undefined);
});

const running = mask("running", 10, { status: "processing", output: null });

test("a page follows the photo's newest mask while it is still running", () => {
  assert.equal(maskToFollow(undefined, undefined, [running, mask("older", 2)], "photo"), running);
  assert.equal(maskToFollow(undefined, undefined, [mask("newer", 12), running], "photo"), undefined);
  assert.equal(maskToFollow(undefined, undefined, [mask("failed", 12, { status: "failed", output: null })], "photo"), undefined);
  assert.equal(maskToFollow(undefined, undefined, [running], "another-photo"), undefined);
});

test("a followed mask is followed to its end, and past it until another one runs", () => {
  const next = mask("next", 12, { status: "queued", output: null });
  assert.equal(maskToFollow(running, undefined, [next, running], "photo"), running);
  const finished = mask("running", 10);
  // The job list may still hold an older copy of it.
  assert.equal(maskToFollow(finished, undefined, [running], "photo"), finished);
  assert.equal(maskToFollow(finished, undefined, [next, running], "photo"), next);
});

test("a mask's own page follows that mask and the ones saved there, not another one of the photo", () => {
  const older = mask("older", 2);
  assert.equal(maskToFollow(undefined, older, [running, older], "photo"), undefined);
  for (const status of ["queued", "processing", "failed", "cancelled"] as const) {
    const unfinished = mask("older", 2, { status, output: null });
    assert.equal(maskToFollow(undefined, unfinished, [running, unfinished], "photo"), unfinished, status);
  }
  const saved = mask("saved", 9);
  assert.equal(maskToFollow(saved, older, [running, saved, older], "photo"), saved);
});

test("a finished save says so once, whatever became of the settings", () => {
  const state = (entry: EditingJob | undefined, told = false) => maskState(entry, { told, unreadable: false });
  assert.equal(state(mask("saved", 1, { params: { sensitivity: 40 } as EditingJob["params"] })), "saved");
  assert.equal(state(mask("saved", 1), true), undefined);
  assert.equal(state(undefined), undefined);
});

test("a failed mask says so until the customer moves on", () => {
  for (const status of ["failed", "cancelled"] as const) {
    const failed = mask("failed", 1, { status, output: null });
    assert.equal(maskState(failed, { told: false, unreadable: false }), "failed", status);
    assert.equal(maskState(failed, { told: true, unreadable: false }), undefined, status);
  }
});

test("a running mask whose status can't be read is lost, not running for good", () => {
  for (const status of ["queued", "processing"] as const) {
    const job = mask("running", 1, { status, output: null });
    assert.equal(maskState(job, { told: false, unreadable: false }), "running", status);
    assert.equal(maskState(job, { told: false, unreadable: true }), "lost", status);
  }
  // What it ended as is known, so a later unread status changes nothing.
  assert.equal(maskState(mask("saved", 1), { told: false, unreadable: true }), "saved");
});

test("a saved mask's settings come from what the server says it was made with", () => {
  const made = { sensitivity: 75, coverage: 100, edgeRefine: 100, version: 1 };
  // Saved at the defaults: the params are empty, the details hold every setting, and the view stays the job's own.
  assert.deepEqual(maskSettings(mask("mask-1", 1, { params: {} as EditingJob["params"], resultDetails: { skinMask: made } })),
    { sensitivity: 75, coverage: 100, edgeRefine: 100 });
  assert.deepEqual(maskSettings(mask("mask-1", 1, {
    params: { sensitivity: 40, look: 100 } as EditingJob["params"],
    resultDetails: { adjustment: "Found the skin.", skinMask: { sensitivity: 40, coverage: 0, edgeRefine: 0, version: 2 } },
  })), { sensitivity: 40, coverage: 0, edgeRefine: 0, look: 100 });
  // The details win over the params where both speak.
  assert.deepEqual(maskSettings(mask("mask-1", 1, {
    params: { sensitivity: 10 } as EditingJob["params"], resultDetails: { skinMask: made },
  })), { sensitivity: 75, coverage: 100, edgeRefine: 100 });
});

test("an older mask without the details keeps its params", () => {
  assert.deepEqual(maskSettings(mask("old", 1, { params: { coverage: 0, look: 100 } as EditingJob["params"], resultDetails: {} })),
    { coverage: 0, look: 100 });
  assert.deepEqual(maskSettings(mask("old", 1, { params: { coverage: 0 } as EditingJob["params"], resultDetails: { adjustment: "x" } })),
    { coverage: 0 });
});

test("a mask being saved says so, and a failure says why", () => {
  assert.equal(maskSaveStatus({ busy: true, saved: false }), "Saving mask…");
  assert.equal(maskSaveStatus({ busy: true, saved: true }), "Saving mask…");
  assert.equal(maskSaveStatus({ busy: false, saved: true }), "Mask saved.");
  assert.equal(maskSaveStatus({ busy: false, saved: false }), undefined);
  assert.equal(maskSaveError("No face found in this photo."), "Couldn’t save the mask: no face found in this photo.");
  assert.equal(maskSaveError("Processing failed."), "Couldn’t save the mask: processing failed.");
  assert.equal(maskSaveError("The edit couldn’t be submitted. Try again."), "Couldn’t save the mask: the edit couldn’t be submitted. Try again.");
  // A word in capitals keeps them, and a reason without a full stop gets one.
  assert.equal(maskSaveError("API limit reached"), "Couldn’t save the mask: API limit reached.");
  assert.equal(maskSaveError(undefined), undefined);
});

test("a saved mask's details are read field by field: only finite numbers win over the params", () => {
  const params = { sensitivity: 40, coverage: 0, look: 100 } as EditingJob["params"];
  const made = (skinMask: unknown) => mask("mask-1", 1, { params, resultDetails: { skinMask } as EditingJob["resultDetails"] });
  // A partial object: the fields it has win, the others stay as the params say (or unset).
  assert.deepEqual(maskSettings(made({ edgeRefine: 100, version: 1 })), { sensitivity: 40, coverage: 0, edgeRefine: 100, look: 100 });
  // A field that is not a finite number is ignored.
  assert.deepEqual(maskSettings(made({ sensitivity: "75", coverage: Number.NaN, edgeRefine: null, version: 1 })),
    { sensitivity: 40, coverage: 0, look: 100 });
  assert.deepEqual(maskSettings(made({ sensitivity: Number.POSITIVE_INFINITY, coverage: 100, edgeRefine: 0 })),
    { sensitivity: 40, coverage: 100, edgeRefine: 0, look: 100 });
  // No details at all.
  assert.deepEqual(maskSettings(made(null)), { sensitivity: 40, coverage: 0, look: 100 });
  assert.deepEqual(maskSettings(made("saved")), { sensitivity: 40, coverage: 0, look: 100 });
});
