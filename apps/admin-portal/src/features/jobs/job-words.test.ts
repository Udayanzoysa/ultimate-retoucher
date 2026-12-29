import assert from "node:assert/strict";
import { test } from "node:test";
import { batchWords, engineName, jobCostWords, jobErrorCode, jobErrorWords, jobStatusFilters, jobStatusLabels, jobsPath, parseVendorJobId, reconcileActions, reconcileDoneWords, reconcileWords, settleWords } from "./job-words.ts";

const review = (errorCode: string | null) => ({ status: "needs_review" as const, errorCode });

test("needs review has its own words and filter value", () => {
  assert.deepEqual(jobStatusFilters, ["all", "queued", "processing", "needs_review", "completed", "failed", "cancelled"]);
  assert.equal(jobStatusLabels.needs_review, "Needs review");
  assert.equal(jobsPath(1, "needs_review"), "/admin/jobs/?page=1&status=needs_review");
  assert.equal(jobsPath(2, "all"), "/admin/jobs/?page=2&status=all");
  assert.equal(jobsPath(1, "a&b"), "/admin/jobs/?page=1&status=a%26b");
});

test("engines are shown by their product names", () => {
  assert.equal(engineName("local"), "Ultimate Retoucher");
  assert.equal(engineName("retouch4me"), "Retouch4me Cloud");
  assert.equal(engineName(null), "—");
  assert.equal(engineName(undefined), "—");
});

test("a batch is written short, and nothing as a dash", () => {
  assert.equal(batchWords("0f8fad5b-d9cb-469f-a165-70867728950e"), "0f8fad5b");
  assert.equal(batchWords(null), "—");
});

test("only owner and support settle a job that needs review", () => {
  assert.deepEqual(reconcileActions("owner", review("retouch4me_submit_uncertain")), ["attach", "resend", "release"]);
  assert.deepEqual(reconcileActions("support", review("retouch4me_submit_uncertain")), ["attach", "resend", "release"]);
  assert.deepEqual(reconcileActions("finance", review("retouch4me_submit_uncertain")), []);
});

test("send again is offered only for an uncertain submission", () => {
  assert.deepEqual(reconcileActions("owner", review("retouch4me_result_overdue")), ["attach", "release"]);
  assert.deepEqual(reconcileActions("owner", review(null)), ["attach", "release"]);
  assert.deepEqual(reconcileActions("owner", { status: "processing", errorCode: "retouch4me_submit_uncertain" }), []);
});

test("each action has its button words, and the answer is named", () => {
  assert.equal(reconcileWords.attach.button, "Attach a vendor job id");
  assert.equal(reconcileWords.resend.button, "Send again with the same key");
  assert.equal(reconcileWords.release.button, "Fail and return the credits");
  assert.equal(reconcileDoneWords("attach", { status: "processing" }), "The vendor job id is attached. The job is now: Processing.");
  assert.equal(reconcileDoneWords("resend", { status: "queued" }), "The job will be sent again with the same key. The job is now: Queued.");
  assert.equal(reconcileDoneWords("release", { status: "failed" }), "The job is failed and the credits are returned. The job is now: Failed.");
  assert.equal(reconcileDoneWords("release", undefined), "The job is failed and the credits are returned.");
});

test("a vendor job id is trimmed and must not be empty", () => {
  assert.deepEqual(parseVendorJobId("  abc-123 "), { id: "abc-123" });
  assert.deepEqual(parseVendorJobId("   "), { problem: "Write the vendor job id." });
});

test("a vendor job id that can’t be right is refused, never cut", () => {
  const longest = "aZ0_-".repeat(51);
  assert.equal(longest.length, 255);
  assert.deepEqual(parseVendorJobId(longest), { id: longest });
  assert.deepEqual(parseVendorJobId(`${longest}a`), { problem: "This id is too long. A vendor job id has at most 255 characters." });
  for (const bad of ["abc 123", "abc/123", "abc.123", "id:1", "é1"]) {
    assert.deepEqual(parseVendorJobId(bad), { problem: "A vendor job id has only letters, digits, _ and -." });
  }
});

test("a job has one error code, the older field only when the new one is empty", () => {
  assert.equal(jobErrorCode({ errorCode: "new_code", failureCode: "old_code" }), "new_code");
  assert.equal(jobErrorCode({ errorCode: null, failureCode: "old_code" }), "old_code");
  assert.equal(jobErrorCode({ errorCode: "", failureCode: null }), "—");
});

test("the settle text fits the reason the job needs review", () => {
  const held = " The customer’s credits stay held until this is settled.";
  assert.equal(settleWords("retouch4me_submit_uncertain"), `Retouch4me Cloud may or may not have this job: its answer never arrived.${held}`);
  assert.equal(settleWords("retouch4me_result_overdue"), `Retouch4me Cloud accepted this job, but its result is late.${held}`);
  assert.equal(settleWords("retouch4me_result_unreadable"), `Retouch4me Cloud accepted this job, but its result could not be read.${held}`);
  assert.equal(settleWords("something_new"), `This job stopped and a person has to settle it.${held}`);
  assert.equal(settleWords(null), `This job stopped and a person has to settle it.${held}`);
});

test("a job’s cost carries Simulated billing only while the server says so", () => {
  assert.equal(jobCostWords(2, { billingSimulated: true }), "2 credits · Simulated billing");
  assert.equal(jobCostWords(1, { billingSimulated: false }), "1 credit");
  assert.equal(jobCostWords(0, {}), "0 credits", "the field is not there yet");
  assert.equal(jobCostWords(2, undefined), "2 credits", "while the answer loads, or this role may not read it");
});

test("a release that could not return the credits says so, never that they were returned", () => {
  const words = "The job ended, but its credits were not released: they need a check by hand.";
  assert.equal(reconcileDoneWords("release", { status: "failed", errorCode: "settlement_mismatch" }), `${words} The job is now: Failed.`);
  assert.equal(reconcileDoneWords("release", { failureCode: "settlement_mismatch" }), words);
  assert.equal(jobErrorWords("settlement_mismatch"), words);
  assert.equal(jobErrorWords("processing_failed"), null);
  assert.equal(jobErrorWords("—"), null);
});
