import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptResult, initialLoad, nextLoad } from "./load-state.ts";

test("only the latest request's result is accepted", () => {
  let state = initialLoad;
  state = nextLoad(state, 1);
  state = nextLoad(state, 2);
  assert.equal(acceptResult(state, 1), false, "a superseded request must be rejected");
  assert.equal(acceptResult(state, 2), true, "the latest request must be accepted");
});

test("no result is accepted before any request starts", () => {
  assert.equal(acceptResult(initialLoad, 0), false);
  assert.equal(acceptResult(initialLoad, 1), false);
});

test("a late start for an older request never rolls the latest request back", () => {
  const state = nextLoad(nextLoad(initialLoad, 3), 2);
  assert.equal(acceptResult(state, 2), false);
  assert.equal(acceptResult(state, 3), true);
});
