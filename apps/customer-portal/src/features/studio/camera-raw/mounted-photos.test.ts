import assert from "node:assert/strict";
import test from "node:test";
import { isPhotoMounted, mountPhoto } from "./mounted-photos.ts";

test("a photo is on screen between its mount and its unmount", () => {
  assert.equal(isPhotoMounted("a"), false);
  const unmount = mountPhoto("a");
  assert.equal(isPhotoMounted("a"), true);
  assert.equal(isPhotoMounted("b"), false);
  unmount();
  assert.equal(isPhotoMounted("a"), false);
});

test("the next job page mounting before the last one unmounts keeps the photo on screen", () => {
  const first = mountPhoto("p");
  const second = mountPhoto("p");
  first();
  assert.equal(isPhotoMounted("p"), true);
  first();
  assert.equal(isPhotoMounted("p"), true);
  second();
  assert.equal(isPhotoMounted("p"), false);
});
