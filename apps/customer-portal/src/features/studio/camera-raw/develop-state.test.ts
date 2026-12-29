import assert from "node:assert/strict";
import test from "node:test";
import type { EditingJob, JobStatus, StudioImage } from "../api.ts";
import { catchUpJob, developFailure, developSequence, rawStage, shownDevelopParams } from "./develop-state.ts";
import { DEFAULT_RECIPE, developParams } from "./recipe.ts";

const raw: StudioImage = {
  id: "p1", kind: "original", displayName: "a.dng", width: 1, height: 1, previewUrl: "", downloadUrl: null,
  format: "DNG", raw: { camera: { make: "", model: "" }, profiles: [], provisional: true },
};
const jpeg: StudioImage = { ...raw, format: "JPEG", raw: null };

function job(status: JobStatus, original = raw): EditingJob {
  return {
    id: "j1", operationId: "o", operationCode: "DEVELOP_RAW", operationName: "Develop", creditCost: 0, isSimulated: false,
    status, original, reference: null, output: null, createdAt: "2026-12-22T10:00:00Z", resultDetails: {},
  };
}

test("rawStage follows the upload and the develop job", () => {
  assert.equal(rawStage({ uploading: false, job: undefined }), null);
  assert.equal(rawStage({ uploading: false, job: job("completed", jpeg) }), null);
  assert.equal(rawStage({ uploading: false, job: undefined, photo: jpeg }), null);
  assert.equal(rawStage({ uploading: true, job: undefined }), "uploading");
  assert.equal(rawStage({ uploading: false, job: undefined, photo: raw }), "developing");
  assert.equal(rawStage({ uploading: false, job: job("queued") }), "developing");
  assert.equal(rawStage({ uploading: false, job: job("processing") }), "developing");
  assert.equal(rawStage({ uploading: false, job: job("completed") }), "ready");
  assert.equal(rawStage({ uploading: false, job: job("failed") }), "failed");
  assert.equal(rawStage({ uploading: false, job: job("cancelled") }), "failed");
});

test("developFailure words", () => {
  assert.deepEqual(developFailure("raw_unsupported"), { text: "Ultimate Retoucher can’t develop this RAW file yet.", retry: false });
  assert.deepEqual(developFailure("raw_corrupt"), { text: "This RAW file is damaged or incomplete.", retry: false });
  assert.deepEqual(developFailure("raw_too_large"), { text: "This RAW file is larger than Studio can develop.", retry: false });
  assert.deepEqual(developFailure("raw_profile"), { text: "This profile isn’t made for this camera. Neutral is used.", retry: true });
  assert.deepEqual(developFailure("anything"), { text: "Developing failed. Try again.", retry: true });
  assert.deepEqual(developFailure(null), { text: "Developing failed. Try again.", retry: true });
  assert.deepEqual(developFailure(undefined), { text: "Developing failed. Try again.", retry: true });
});

test("developSequence drops results of older requests", () => {
  const sequence = developSequence();
  assert.equal(sequence.isCurrent(0), true);
  const first = sequence.next();
  assert.equal(sequence.isCurrent(first), true);
  const second = sequence.next();
  assert.equal(first, 1);
  assert.equal(second, 2);
  assert.equal(sequence.isCurrent(1), false);
  assert.equal(sequence.isCurrent(2), true);
});

test("a superseded development is replaced, not ready", () => {
  const superseded = { ...job("completed"), resultDetails: { superseded: true } };
  assert.equal(rawStage({ uploading: false, job: superseded }), "replaced");
  assert.equal(rawStage({ uploading: false, job: { ...job("completed"), resultDetails: { superseded: false } } }), "ready");
});

test("the controls show the page's, the asked or the development's recipe before the default", () => {
  const bright = developParams({ ...DEFAULT_RECIPE, exposure: 1 }, "adobe-rgb");
  const warm = developParams({ ...DEFAULT_RECIPE, wb: { mode: "asShot", warmth: 20, tint: 0 } }, "srgb");
  const asked = developParams({ ...DEFAULT_RECIPE, exposure: -0.5 }, "prophoto");
  const develop = (params: unknown) => ({ ...job("completed"), params } as EditingJob);
  const tool = { ...job("completed"), operationCode: "SKIN_RETOUCH", params: undefined } as EditingJob;
  // A tool version after a reload: no session, the development's settings.
  assert.deepEqual(shownDevelopParams({ askedNewer: false, asked: null, page: tool, development: develop(bright) }), bright);
  assert.deepEqual(shownDevelopParams({ askedNewer: false, asked: null, page: undefined, development: undefined }),
    developParams(DEFAULT_RECIPE, "srgb"));
  // The page's own develop wins over the development, a newer request over both.
  assert.deepEqual(shownDevelopParams({ askedNewer: false, asked: null, page: develop(warm), development: develop(bright) }), warm);
  assert.deepEqual(shownDevelopParams({ askedNewer: true, asked, page: develop(warm), development: develop(bright) }), asked);
  assert.deepEqual(shownDevelopParams({ askedNewer: false, asked, page: tool, development: develop(bright) }), asked);
});

test("a stale develop page catches up with the newest answered develop", () => {
  const answered = { latest: 3, answered: 3, answeredJob: "j3", failed: false };
  assert.equal(catchUpJob(answered, { jobId: "j1", sequence: 1 }), "j3");
  // Not while the newest is on its way, not after it failed, not on the newest's own page, not on a page asked elsewhere.
  assert.equal(catchUpJob({ ...answered, latest: 4 }, { jobId: "j1", sequence: 1 }), null);
  assert.equal(catchUpJob({ ...answered, failed: true }, { jobId: "j1", sequence: 1 }), null);
  assert.equal(catchUpJob(answered, { jobId: "j3", sequence: 3 }), null);
  assert.equal(catchUpJob(answered, { jobId: "j0", sequence: undefined }), null);
  assert.equal(catchUpJob({ ...answered, answeredJob: null }, { jobId: "j1", sequence: 1 }), null);
});
