import assert from "node:assert/strict";
import { test } from "node:test";
import type { ImportFile, ImportFileState } from "../src/shared/contract.ts";
import { importCounts, importHeadline, importNotice, NO_PHOTOS_LINE, openSessionLabel, orderedFiles } from "../src/renderer/import-summary.ts";

const files = (state: ImportFileState, n: number, prefix = state): ImportFile[] =>
  Array.from({ length: n }, (_, i) => ({ name: `${prefix}-${i}.jpg`, state, message: null }));

test("importCounts adds up to the files", () => {
  const all = [...files("ready", 7), ...files("reading", 2), ...files("cant-open", 1), ...files("not-supported", 1), ...files("already", 1)];
  assert.deepEqual(importCounts(all), { added: 9, reading: 2, cantOpen: 1, notSupported: 1, already: 1 });
  assert.equal(importCounts(files("ready", 500)).added, 500);
});

test("importHeadline", () => {
  const twelve = [...files("ready", 10), ...files("cant-open", 1), ...files("not-supported", 1)];
  assert.equal(importHeadline(twelve), "12 files: 10 added · 1 can’t open · 1 not supported");
  assert.equal(importHeadline(files("ready", 1)), "1 file: 1 added");
  assert.equal(importHeadline(files("already", 2)), "2 files: 2 already in this session");
});

test("importHeadline for no files", () => {
  assert.equal(importHeadline([]), "No photos found");
  assert.equal(NO_PHOTOS_LINE, "Ultimate Retoucher reads the photos at the top of a folder, not in its subfolders.");
});

test("importNotice: a clean import has nothing to report, also while photos are read", () => {
  assert.equal(importNotice(files("ready", 4)), null);
  assert.equal(importNotice([...files("ready", 1), ...files("reading", 3)]), null);
  assert.equal(importNotice([...files("ready", 1), ...files("already", 1)]), null);
});

test("importNotice: a partial import lists and counts only the failures", () => {
  const cantOpen = files("cant-open", 1);
  const notSupported = files("not-supported", 1);
  assert.deepEqual(importNotice([...files("ready", 5), ...cantOpen, ...files("reading", 2), ...notSupported]),
    { headline: "2 files didn’t import", line: null, problems: [...cantOpen, ...notSupported] });
  assert.equal(importNotice([...files("ready", 5), ...cantOpen])?.headline, "1 file didn’t import");
  assert.equal(importNotice([...files("already", 2), ...cantOpen])?.headline, "1 file didn’t import");
});

test("importNotice: nothing was added", () => {
  assert.deepEqual(importNotice([]), { headline: "No photos found", line: NO_PHOTOS_LINE, problems: [] });
  assert.deepEqual(importNotice(files("already", 2)), { headline: "2 files: 2 already in this session", line: null, problems: [] });
  assert.equal(importNotice(files("not-supported", 3))?.headline, "3 files didn’t import");
});

test("orderedFiles keeps names exactly", () => {
  const long = "Zoë Зоя 写真 " + "x".repeat(120) + ".jpg";
  const input: ImportFile[] = [
    { name: "a.jpg", state: "ready", message: null },
    { name: long, state: "cant-open", message: "Broken." },
    { name: "b.jpg", state: "reading", message: null },
    { name: "c.gif", state: "not-supported", message: "No." },
    { name: "d.jpg", state: "already", message: null },
    { name: "e.jpg", state: "cant-open", message: "Broken." },
  ];
  const out = orderedFiles(input);
  assert.deepEqual(out.map((f) => f.name), [long, "c.gif", "e.jpg", "a.jpg", "b.jpg", "d.jpg"]);
  assert.equal(out[0]?.name, long);
});

test("openSessionLabel", () => {
  assert.equal(openSessionLabel([...files("ready", 4), ...files("reading", 2), ...files("cant-open", 1)]), "Open session · 6 photos");
  assert.equal(openSessionLabel(files("ready", 1)), "Open session · 1 photo");
  assert.equal(openSessionLabel([...files("cant-open", 2), ...files("already", 1)]), "Open session");
});
