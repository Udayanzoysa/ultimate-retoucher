import assert from "node:assert/strict";
import { test } from "node:test";
import { rovingTarget, tabStop, type KeyPress } from "./roving.ts";

const press = (key: string, held: Partial<KeyPress> = {}): KeyPress => ({ key, altKey: false, ctrlKey: false, metaKey: false, ...held });

test("arrow keys move along a row and wrap at both ends", () => {
  assert.equal(rovingTarget(press("ArrowRight"), 0, 3, "horizontal"), 1);
  assert.equal(rovingTarget(press("ArrowRight"), 2, 3, "horizontal"), 0);
  assert.equal(rovingTarget(press("ArrowLeft"), 0, 3, "horizontal"), 2);
  assert.equal(rovingTarget(press("ArrowDown"), 0, 3, "horizontal"), null);
  assert.equal(rovingTarget(press("ArrowUp"), 0, 3, "horizontal"), null);
});

test("arrow keys move along a column, or both ways where the set can be a row or a column", () => {
  assert.equal(rovingTarget(press("ArrowDown"), 0, 3, "vertical"), 1);
  assert.equal(rovingTarget(press("ArrowUp"), 0, 3, "vertical"), 2);
  assert.equal(rovingTarget(press("ArrowRight"), 0, 3, "vertical"), null);
  assert.equal(rovingTarget(press("ArrowDown"), 2, 3, "both"), 0);
  assert.equal(rovingTarget(press("ArrowRight"), 1, 3, "both"), 2);
  assert.equal(rovingTarget(press("ArrowUp"), 1, 3, "both"), 0);
  assert.equal(rovingTarget(press("ArrowLeft"), 1, 3, "both"), 0);
});

test("Home and End go to the first and the last item", () => {
  assert.equal(rovingTarget(press("Home"), 2, 3, "vertical"), 0);
  assert.equal(rovingTarget(press("End"), 0, 3, "horizontal"), 2);
});

test("other keys, held modifier keys and an empty set are left alone", () => {
  assert.equal(rovingTarget(press("Enter"), 0, 3, "both"), null);
  assert.equal(rovingTarget(press("Escape"), 0, 3, "both"), null);
  assert.equal(rovingTarget(press("ArrowLeft", { altKey: true }), 1, 3, "both"), null);
  assert.equal(rovingTarget(press("ArrowRight", { ctrlKey: true }), 1, 3, "both"), null);
  assert.equal(rovingTarget(press("Home", { metaKey: true }), 1, 3, "both"), null);
  assert.equal(rovingTarget(press("ArrowRight"), 0, 0, "both"), null);
});

test("from an item that is not in the set, forward goes to the first and back to the last", () => {
  assert.equal(rovingTarget(press("ArrowRight"), -1, 3, "horizontal"), 0);
  assert.equal(rovingTarget(press("ArrowLeft"), -1, 3, "horizontal"), 2);
  assert.equal(rovingTarget(press("ArrowRight"), 5, 3, "horizontal"), 0);
  assert.equal(rovingTarget(press("ArrowLeft"), 5, 3, "horizontal"), 2);
});

test("the one Tab stop is the last focused item, else the active one, else the first", () => {
  assert.equal(tabStop(["a", "b", "c"], "b", "c"), "b");
  assert.equal(tabStop(["a", "b", "c"], "gone", "c"), "c");
  assert.equal(tabStop(["a", "b", "c"], null, "gone"), "a");
  assert.equal(tabStop(["a", "b", "c"], null, null), "a");
  assert.equal(tabStop([], "a", "b"), null);
});
