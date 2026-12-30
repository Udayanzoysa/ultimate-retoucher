import assert from "node:assert/strict";
import { test } from "node:test";
import { jobProblem, releasedWords } from "./failures.ts";

const failed = (failureCode: string | null) => jobProblem({ status: "failed", failureCode });

test("a job that Premium processing did not take or confirm says what happens next", () => {
  assert.equal(failed("pro_required"), "Premium is part of Pro. This photo was not processed and not charged.");
  for (const code of ["retouch4me_submit_uncertain", "retouch4me_result_overdue", "retouch4me_result_unreadable"]) {
    assert.equal(failed(code), "Premium processing did not confirm this photo. It was not charged.", code);
  }
  assert.equal(failed("retouch4me_submit_unconfirmed"), "Premium processing did not take this photo. It was not charged. Start it again.");
  assert.equal(failed("worker_retry_exhausted"), "This photo could not be processed. It was not charged.");
});

test("our own engine is not called Studio", () => {
  assert.equal(failed("no_face_found"), "No clear face was found in this photo.");
  assert.equal(failed("no_blemishes_found"), "No blemishes were found to heal. Open Advanced mode to mark spots with Spot Heal.");
});

test("the other reasons keep their words", () => {
  assert.equal(failed("no_face"), "No face found in this photo.");
  assert.equal(failed("nothing_to_retouch"), "The tools you switched on found nothing to change in this photo.");
  assert.equal(failed("some_new_code"), "Processing failed.");
  assert.equal(failed(null), "Processing failed.");
  assert.equal(jobProblem({ status: "cancelled" }), "This edit was cancelled.");
});

test("a job whose credits need a check says so, and never that they were released", () => {
  assert.equal(failed("settlement_mismatch"), "This photo was not finished. Its credits need a check by our team, so please contact support.");
  assert.equal(releasedWords({ creditCost: 2, failureCode: "settlement_mismatch" }), "");
});

test("any other ended job with a price says its credits were released", () => {
  assert.equal(releasedWords({ creditCost: 2, failureCode: "processing_failed" }), " Your reserved credits were released.");
  assert.equal(releasedWords({ creditCost: 2, failureCode: null }), " Your reserved credits were released.");
  assert.equal(releasedWords({ creditCost: 0, failureCode: "processing_failed" }), "");
});
