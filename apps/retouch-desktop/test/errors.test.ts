import assert from "node:assert/strict";
import { test } from "node:test";
import { RetouchError, toResult } from "../src/main/errors.ts";

test("a RetouchError carries a code and a message for the customer, and nothing else", async () => {
  const error = new RetouchError("refused", "Plain words.");
  assert.deepEqual({ ...error }, { name: "RetouchError", code: "refused" });
  assert.equal(error.message, "Plain words.");
  assert.deepEqual(await toResult(() => { throw error; }), { ok: false, code: "refused", message: "Plain words." });
});
