import assert from "node:assert/strict";
import { test } from "node:test";
import { detailsText, firstLine, reportActions, reportStatusLabel } from "./report-words.ts";

test("reportStatusLabel", () => {
  assert.equal(reportStatusLabel("new"), "New");
  assert.equal(reportStatusLabel("seen"), "Seen");
  assert.equal(reportStatusLabel("closed"), "Closed");
});

test("reportActions by status", () => {
  assert.deepEqual(reportActions("new"), [{ to: "seen", label: "Mark as seen" }, { to: "closed", label: "Close" }]);
  assert.deepEqual(reportActions("seen"), [{ to: "closed", label: "Close" }, { to: "new", label: "Mark as new" }]);
  assert.deepEqual(reportActions("closed"), [{ to: "new", label: "Reopen" }]);
});

test("detailsText", () => {
  assert.equal(detailsText({}), "No details.");
  assert.equal(detailsText(null), "No details.");
  assert.equal(detailsText(undefined), "No details.");
  assert.equal(detailsText({ a: 1 }), '{\n  "a": 1\n}');
});

test("firstLine takes the first line of the message", () => {
  assert.equal(firstLine("one\ntwo"), "one");
  assert.equal(firstLine("\r\n  hello \r\nmore"), "hello");
  assert.equal(firstLine(""), "—");
});
