import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { RetouchError } from "../src/main/errors.ts";
import { skinMaskArg } from "../src/main/ipc-args.ts";
import { Library } from "../src/main/library.ts";
import { DEFAULT_RETOUCH, parseRetouch, readRetouch } from "../src/shared/retouch.ts";
import {
  DEFAULT_SKIN_MASK, parseSkinMask, SKIN_LUMA, SKIN_SOFTNESS, SKIN_WORDS, skinChannel, skinMaskValue, skinViewPixel,
  type SkinMaskSettings,
} from "../src/shared/skin-mask.ts";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-6, `${a} is not ${b}`);
const nearAll = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => near(v, b[i]!));

test("constants and words", () => {
  assert.deepEqual(DEFAULT_SKIN_MASK, { coverage: "all", sensitivity: 75, edgeRefine: true });
  assert.equal(SKIN_SOFTNESS, 0.08);
  assert.deepEqual([...SKIN_LUMA], [0.299, 0.587, 0.114]);
  assert.equal(SKIN_WORDS.section, "Skin Mask");
  assert.equal(SKIN_WORDS.saving, "Saving mask…");
  assert.equal(SKIN_WORDS.failed("disk full"), "Couldn’t save the mask: disk full");
});

test("shared table", () => {
  const rows: [number, number, number, number][] = [
    [0, 0, 100, 0], [1, 0, 0, 0], [0.5, 0, 75, 1], [0.33, 0, 75, 0.5],
    [0.33, 0.5, 75, 0.25], [0.29, 0, 75, 0.15625], [0.08, 0, 100, 0.5], [1, 1, 100, 0],
  ];
  for (const [score, cut, sens, want] of rows) near(skinMaskValue(score, cut, sens), want);
});

test("view table", () => {
  const base = [0.5, 0.5, 0.5] as const;
  nearAll(skinViewPixel(base, 0, "overlay"), [0.825, 0.175, 0.175]);
  nearAll(skinViewPixel(base, 1, "overlay"), [0.5, 0.5, 0.5]);
  nearAll(skinViewPixel(base, 0.5, "overlay"), [0.6625, 0.3375, 0.3375]);
  nearAll(skinViewPixel(base, 0.3, "mask"), [0.3, 0.3, 0.3]);
});

test("channel order", () => {
  const s = (coverage: "face" | "all", edgeRefine: boolean): SkinMaskSettings => ({ coverage, sensitivity: 75, edgeRefine });
  assert.equal(skinChannel(s("face", false)), 0);
  assert.equal(skinChannel(s("all", false)), 1);
  assert.equal(skinChannel(s("face", true)), 2);
  assert.equal(skinChannel(s("all", true)), 3);
});

test("parse falls back per field", () => {
  const ok = { coverage: "face", sensitivity: 40, edgeRefine: false };
  assert.deepEqual(parseSkinMask(ok), ok);
  assert.deepEqual(parseSkinMask({ ...ok, coverage: "x" }), { ...ok, coverage: "all" });
  assert.equal(parseSkinMask({ ...ok, sensitivity: 140 }).sensitivity, 100);
  assert.equal(parseSkinMask({ ...ok, sensitivity: -3 }).sensitivity, 0);
  assert.equal(parseSkinMask({ ...ok, sensitivity: 40.6 }).sensitivity, 41);
  assert.deepEqual(parseSkinMask({ ...ok, sensitivity: "40" }), { ...ok, sensitivity: 75 });
  assert.equal(parseSkinMask({ ...ok, sensitivity: NaN }).sensitivity, 75);
  assert.deepEqual(parseSkinMask({ ...ok, edgeRefine: "no" }), { ...ok, edgeRefine: true });
  for (const v of [null, "junk", undefined, 5, []]) assert.deepEqual(parseSkinMask(v), DEFAULT_SKIN_MASK);
});

test("stored settings with Infinity fall back to the default sensitivity, whichever way", () => {
  const ok = { coverage: "face", sensitivity: 40, edgeRefine: false };
  assert.equal(parseSkinMask({ ...ok, sensitivity: Infinity }).sensitivity, 75);
  assert.equal(parseSkinMask({ ...ok, sensitivity: -Infinity }).sensitivity, 75);
  assert.deepEqual(parseSkinMask({ ...ok, sensitivity: Infinity }), { ...ok, sensitivity: 75 });
});

test("stored settings with extra keys give the three fields only", () => {
  const ok = { coverage: "face", sensitivity: 40, edgeRefine: false };
  const got = parseSkinMask({ ...ok, extra: 1, nested: { a: [1] }, v: 2 });
  assert.deepEqual(got, ok);
  assert.deepEqual(Object.keys(got).sort(), ["coverage", "edgeRefine", "sensitivity"]);
});

test("unreadable stored settings give the defaults, and the text stays until something saves", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-skin-"));
  try {
    const file = join(dir, "sessions.sqlite");
    const first = new Library(file);
    const bad = first.addPhoto(first.addSession("S", "folder").id, "C:/p/1.jpg", "1.jpg");
    first.close();
    const raw = new DatabaseSync(file);
    raw.prepare("UPDATE photo SET settings = ? WHERE id = ?").run("{not json", bad.id);
    raw.close();
    const library = new Library(file);
    try {
      assert.deepEqual(parseSkinMask(library.photo(bad.id)!.settings.skinMask), DEFAULT_SKIN_MASK);
      // The stored skinMask itself is broken (not the whole text): defaults too.
      library.updatePhoto(bad.id, { settings: { skinMask: "{not json" } });
      assert.deepEqual(parseSkinMask(library.photo(bad.id)!.settings.skinMask), DEFAULT_SKIN_MASK);
    } finally {
      library.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("retouch survives skinMask key", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-skin-"));
  const library = new Library(join(dir, "sessions.sqlite"));
  try {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    const retouch = parseRetouch({ v: 2, skinTone: { on: true, amount: 80 } });
    assert.equal(library.setRetouch(p.id, retouch), true);
    const before = readRetouch(library.photo(p.id)!.settings.retouch).settings;
    const mask = { coverage: "face", sensitivity: 30, edgeRefine: false } as const;
    assert.equal(library.setSkinMask(p.id, mask), true);
    const mid = library.photo(p.id)!;
    assert.deepEqual(readRetouch(mid.settings.retouch).settings, before);
    assert.deepEqual(parseSkinMask(mid.settings.skinMask), mask);
    const again = parseRetouch({ v: 2, skinTone: { on: true, amount: 20 } });
    library.setRetouch(p.id, again);
    const end = library.photo(p.id)!;
    assert.deepEqual(readRetouch(end.settings.retouch).settings, again);
    assert.deepEqual(end.settings.skinMask, mask);
    assert.equal(library.setSkinMask("nope", mask), false);
    assert.deepEqual(parseSkinMask(undefined), DEFAULT_SKIN_MASK);
    assert.deepEqual(readRetouch(undefined).settings, DEFAULT_RETOUCH);
  } finally {
    library.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("setSkinMask keeps any other key", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-skin-"));
  const library = new Library(join(dir, "sessions.sqlite"));
  try {
    const s = library.addSession("S", "folder");
    const p = library.addPhoto(s.id, "C:/p/1.jpg", "1.jpg");
    library.updatePhoto(p.id, { settings: { other: { a: 1 } } });
    library.setSkinMask(p.id, DEFAULT_SKIN_MASK);
    assert.deepEqual(library.photo(p.id)!.settings, { other: { a: 1 }, skinMask: DEFAULT_SKIN_MASK });
  } finally {
    library.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("skinMaskArg is strict", () => {
  const ok = { coverage: "all", sensitivity: 75, edgeRefine: true };
  assert.deepEqual(skinMaskArg(ok), ok);
  const bad: unknown[] = [
    undefined, null, "x", 1, [], {},
    { ...ok, coverage: "x" }, { ...ok, coverage: undefined },
    { ...ok, sensitivity: 101 }, { ...ok, sensitivity: -1 }, { ...ok, sensitivity: 40.5 }, { ...ok, sensitivity: "40" },
    { ...ok, sensitivity: NaN }, { ...ok, edgeRefine: 1 }, { ...ok, edgeRefine: undefined },
  ];
  for (const v of bad) {
    assert.throws(() => skinMaskArg(v), (e: unknown) => e instanceof RetouchError && e.code === "invalid");
  }
});
