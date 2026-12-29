import assert from "node:assert/strict";
import test from "node:test";
import { acceptList, isRawName, MAX_RAW_BYTES, RAW_EXTENSIONS, RAW_WORDS } from "./raw-file.ts";

test("isRawName knows the RAW extensions, whatever the case", () => {
  assert.equal(isRawName("IMG.CR3"), true);
  assert.equal(isRawName("a.dng"), true);
  assert.equal(isRawName("a.NeF"), true);
  assert.equal(isRawName("a.tif"), false);
  assert.equal(isRawName("a.jpg"), false);
  assert.equal(isRawName("cr3"), false);
});

test("acceptList keeps the image types and adds the RAW ones", () => {
  const list = acceptList().split(",");
  for (const entry of ["image/jpeg", "image/png", "image/webp", ".jpg", ".cr3", ".dng", "image/x-adobe-dng"]) {
    assert.ok(list.includes(entry), entry);
  }
  for (const extension of RAW_EXTENSIONS) assert.ok(list.includes(extension), extension);
});

test("the limit and the words are the plan's", () => {
  assert.equal(MAX_RAW_BYTES, 536870912);
  assert.equal(RAW_WORDS.dropHint, "JPEG, PNG, WebP or Camera RAW (CR3, CR2, NEF, ARW, RAF, DNG) · Up to 64 MB, Camera RAW up to 512 MB");
  assert.equal(RAW_WORDS.chooseError, "Choose a JPEG, PNG, WebP or Camera RAW photo.");
  assert.equal(RAW_WORDS.sizeError, "Choose a non-empty Camera RAW file up to 512 MB.");
});
