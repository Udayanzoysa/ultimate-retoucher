import assert from "node:assert/strict";
import { test } from "node:test";
import { focusIsLost, MAIN_CONTENT_ID } from "./return-focus.ts";

test("focus is lost when it is on nothing, on the page or on the main area", () => {
  const body = { id: "" };
  assert.equal(focusIsLost({ activeElement: null, body }), true);
  assert.equal(focusIsLost({ activeElement: body, body }), true);
  assert.equal(focusIsLost({ activeElement: { id: MAIN_CONTENT_ID }, body }), true);
  assert.equal(focusIsLost({ activeElement: { id: "a-button" }, body }), false);
});
