import assert from "node:assert/strict";
import test from "node:test";
import { planWords } from "./plan-words.ts";

test("plan words", () => {
  assert.equal(planWords("free"), "Free");
  assert.equal(planWords("pro"), "Pro");
});
