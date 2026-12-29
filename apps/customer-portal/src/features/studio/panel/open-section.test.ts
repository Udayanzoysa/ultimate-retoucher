import assert from "node:assert/strict";
import test from "node:test";
import { clickHead, initialSection, type Section } from "./open-section.ts";

const open = (section: Section) => ({ section, selectTool: true, closeTool: false });
test("clicking a closed tool's head opens its section and selects it", () => {
  assert.deepEqual(clickHead(null, { head: "tool", same: false }), open("tool"));
  assert.deepEqual(clickHead(null, { head: "tool", same: true }), open("tool"));
  assert.deepEqual(clickHead("tool", { head: "tool", same: false }), open("tool"));
  assert.deepEqual(clickHead("adjust", { head: "tool", same: true }), open("tool"));
});
test("clicking the open tool's head collapses it and closes the tool", () => {
  assert.deepEqual(clickHead("tool", { head: "tool", same: true }),
    { section: null, selectTool: false, closeTool: true });
});
test("opening Adjust closes the open tool, and clicking it again collapses it", () => {
  assert.deepEqual(clickHead("tool", { head: "adjust" }), { section: "adjust", selectTool: false, closeTool: true });
  assert.deepEqual(clickHead(null, { head: "adjust" }), { section: "adjust", selectTool: false, closeTool: false });
  assert.deepEqual(clickHead("adjust", { head: "adjust" }), { section: null, selectTool: false, closeTool: false });
});
test("a job page opens its own section", () => {
  assert.equal(initialSection({ jobPage: false, manualJob: false, retouchJob: false, jobLoaded: false, developJob: false }), null);
  assert.equal(initialSection({ jobPage: true, manualJob: false, retouchJob: false, jobLoaded: true, developJob: false }), "tool");
  assert.equal(initialSection({ jobPage: true, manualJob: true, retouchJob: false, jobLoaded: true, developJob: false }), "adjust");
});
test("no section is open while a job page's job loads", () => {
  assert.equal(initialSection({ jobPage: true, manualJob: false, retouchJob: false, jobLoaded: false, developJob: false }), null);
  assert.equal(initialSection({ jobPage: false, manualJob: false, retouchJob: false, jobLoaded: true, developJob: false }), null);
});
test("while blocked, the in-use tool's collapsed head only opens its section", () => {
  const opens = { section: "tool", selectTool: false, closeTool: false };
  assert.deepEqual(clickHead(null, { head: "tool", same: true }, true), opens);
  assert.deepEqual(clickHead("adjust", { head: "tool", same: true }, true), opens);
  assert.deepEqual(clickHead("tool", { head: "tool", same: true }, true),
    { section: null, selectTool: false, closeTool: true });
  assert.deepEqual(clickHead(null, { head: "tool", same: true }), open("tool"));
  assert.deepEqual(clickHead("adjust", { head: "tool", same: true }), open("tool"));
});
test("while blocked, another tool's head selects nothing", () => {
  for (const section of [null, "tool", "adjust"] as const) {
    assert.deepEqual(clickHead(section, { head: "tool", same: false }, true),
      { section, selectTool: false, closeTool: false });
  }
  assert.deepEqual(clickHead("tool", { head: "tool", same: false }), open("tool"));
});
test("clicking the Retouch head toggles it and closes an open tool", () => {
  assert.deepEqual(clickHead("tool", { head: "retouch" }), { section: "retouch", selectTool: false, closeTool: true });
  assert.deepEqual(clickHead(null, { head: "retouch" }), { section: "retouch", selectTool: false, closeTool: false });
  assert.deepEqual(clickHead("adjust", { head: "retouch" }), { section: "retouch", selectTool: false, closeTool: false });
  assert.deepEqual(clickHead("retouch", { head: "retouch" }), { section: null, selectTool: false, closeTool: false });
});
test("a job of several tools opens the Retouch section, never a tool’s own", () => {
  assert.equal(initialSection({ jobPage: true, manualJob: false, retouchJob: true, jobLoaded: true, developJob: false }), "retouch");
  assert.equal(initialSection({ jobPage: true, manualJob: false, retouchJob: true, jobLoaded: false, developJob: false }), null);
});
test("clicking the Camera RAW head toggles it and closes an open tool", () => {
  assert.deepEqual(clickHead("tool", { head: "raw" }), { section: "raw", selectTool: false, closeTool: true });
  assert.deepEqual(clickHead(null, { head: "raw" }), { section: "raw", selectTool: false, closeTool: false });
  assert.deepEqual(clickHead("adjust", { head: "raw" }), { section: "raw", selectTool: false, closeTool: false });
  assert.deepEqual(clickHead("raw", { head: "raw" }), { section: null, selectTool: false, closeTool: false });
  assert.deepEqual(clickHead("raw", { head: "adjust" }), { section: "adjust", selectTool: false, closeTool: false });
});
test("a develop job page opens the Camera RAW section", () => {
  assert.equal(initialSection({ jobPage: true, manualJob: false, retouchJob: false, jobLoaded: true, developJob: true }), "raw");
  assert.equal(initialSection({ jobPage: true, manualJob: false, retouchJob: false, jobLoaded: false, developJob: true }), null);
});
