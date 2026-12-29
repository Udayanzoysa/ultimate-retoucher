import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTHING, only, opened, picked, type Selection } from "../src/renderer/photo-selection.ts";

const PHOTOS = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
const PLAIN = { toggle: false, range: false, again: false };
const three: Selection = { ...only("a"), ids: new Set(["a", "b", "c"]) };
const ids = (selection: Selection) => [...selection.ids].sort().join("");

test("a photo opened out of the selection keeps it, another photo becomes the selection", () => {
  assert.deepEqual([ids(opened(three, "b")), opened(three, "b").focus], ["abc", "b"]);
  assert.deepEqual(opened(three, "d"), only("d"));
  assert.deepEqual(opened(NOTHING, "d"), only("d"));
});

test("a double-click on a selected photo keeps the selection its first click took away", () => {
  const first = picked(three, PHOTOS, "b", PLAIN);
  assert.equal(ids(first), "b");
  const second = picked(first, PHOTOS, "b", { ...PLAIN, again: true });
  assert.equal(ids(opened(second, "b", true)), "abc");
  // Not when the double-click came later, or on another photo, or the photo is opened with the keys.
  const later = picked(picked(first, PHOTOS, "b", PLAIN), PHOTOS, "b", { ...PLAIN, again: true });
  assert.equal(ids(opened(later, "b", true)), "b");
  assert.equal(ids(opened(picked(three, PHOTOS, "d", PLAIN), "d", true)), "d");
  assert.equal(ids(opened(second, "b")), "b");
});

test("Ctrl adds and takes away, Shift selects a range, both add the range", () => {
  assert.equal(ids(picked(only("a"), PHOTOS, "c", { ...PLAIN, toggle: true })), "ac");
  assert.equal(ids(picked(three, PHOTOS, "b", { ...PLAIN, toggle: true })), "ac");
  const range = picked(only("d"), PHOTOS, "b", { ...PLAIN, range: true });
  assert.deepEqual([ids(range), range.anchor, range.focus], ["bcd", "d", "b"]);
  assert.equal(ids(picked({ ...only("d"), ids: new Set(["a", "d"]) }, PHOTOS, "e", { ...PLAIN, range: true, toggle: true })), "ade");
});
