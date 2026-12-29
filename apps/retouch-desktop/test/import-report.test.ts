import assert from "node:assert/strict";
import { test } from "node:test";
import { importReport, type ImportRecord } from "../src/main/import-report.ts";
import type { PhotoRow } from "../src/main/library.ts";
import { importNotice } from "../src/renderer/import-summary.ts";
import { fileTypeNames, PHOTO_EXTENSIONS } from "../src/shared/file-types.ts";

const row = (id: string, name: string, status: PhotoRow["status"], message: string | null = null): PhotoRow => ({
  id, sessionId: "s1", path: `C:\\photos\\${name}`, name, format: null, width: null, height: null, bits: null, profile: null,
  sha256: null, size: null, mtimeMs: null, snapshotPath: null, savedBackSha256: null, settings: {}, status, message, position: 0,
});

const REFUSED_MESSAGE = "Only RGB JPEG files are supported. Save a copy as RGB.";

test("fileTypeNames gives the chips in a fixed order", () => {
  assert.deepEqual(fileTypeNames(PHOTO_EXTENSIONS), ["JPEG", "PNG", "TIFF", "PSD", "URXM", "WebP", "Camera RAW"]);
  assert.deepEqual(fileTypeNames([".tif"]), ["TIFF"]);
  assert.deepEqual(fileTypeNames([".urxm"]), ["URXM"]);
});

test("importReport maps photo states", () => {
  const rows = new Map([
    ["p1", row("p1", "one.jpg", "ready")],
    ["p2", row("p2", "two.jpg", "reading")],
    ["p3", row("p3", "three.jpg", "refused", REFUSED_MESSAGE)],
  ]);
  const record: ImportRecord = {
    sessionId: "s1",
    photoIds: ["p1", "p2", "p3"],
    already: ["a.jpg"],
    refused: [{ name: "x.CR3", message: "Camera RAW files can’t be opened yet." }],
  };
  const report = importReport(record, (id) => rows.get(id) ?? null, () => "Session one");
  assert.equal(report.sessionId, "s1");
  assert.equal(report.sessionName, "Session one");
  assert.deepEqual(report.files, [
    { name: "one.jpg", state: "ready", message: null },
    { name: "two.jpg", state: "reading", message: null },
    { name: "three.jpg", state: "cant-open", message: REFUSED_MESSAGE },
    { name: "a.jpg", state: "already", message: null },
    { name: "x.CR3", state: "not-supported", message: "Camera RAW files can’t be opened yet." },
  ]);
});

test("a photo that went missing after it was read is not an import failure; one never read, or refused, is", () => {
  const missing = "The original isn’t where it was.";
  const rows = new Map([
    ["p1", { ...row("p1", "one.jpg", "missing", missing), sha256: "a".repeat(64) }],
    ["p2", row("p2", "two.jpg", "refused", REFUSED_MESSAGE)],
    ["p3", row("p3", "three.jpg", "missing", missing)],
  ]);
  const files = (photoIds: string[]) =>
    importReport({ sessionId: "s1", photoIds, already: [], refused: [] }, (id) => rows.get(id) ?? null, () => "S").files;
  assert.deepEqual(files(["p1"]), [{ name: "one.jpg", state: "ready", message: null }]);
  assert.equal(importNotice(files(["p1"])), null);
  assert.deepEqual(files(["p2"]), [{ name: "two.jpg", state: "cant-open", message: REFUSED_MESSAGE }]);
  assert.deepEqual(files(["p3"]), [{ name: "three.jpg", state: "cant-open", message: missing }]);
  assert.notEqual(importNotice(files(["p3"])), null);
});

test("importReport counts only the record's own photos", () => {
  const rows = new Map([
    ["p1", row("p1", "mine.jpg", "ready")],
    ["other", row("other", "theirs.jpg", "reading")],
  ]);
  const lookup = (id: string) => rows.get(id) ?? null;
  const report = importReport({ sessionId: "s1", photoIds: ["p1", "gone"], already: [], refused: [] }, lookup, (id) => (id === "s1" ? "Mine" : null));
  assert.deepEqual(report.files.map((file) => file.name), ["mine.jpg"]);
  assert.equal(report.sessionName, "Mine");
  const none = importReport({ sessionId: null, photoIds: [], already: [], refused: [{ name: "a.psb", message: "no" }] }, lookup, () => "never");
  assert.equal(none.sessionId, null);
  assert.equal(none.sessionName, null);
  assert.deepEqual(none.files, [{ name: "a.psb", state: "not-supported", message: "no" }]);
});
