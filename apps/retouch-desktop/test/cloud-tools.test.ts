import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Library } from "../src/main/library.ts";
import { defaultCloudTools, parseCloudTools, readCloudTools, turnsCloudToolOn, type CloudTools } from "../src/shared/cloud-tools.ts";
import { DEFAULT_RETOUCH } from "../src/shared/retouch.ts";

const DEFAULTS = {
  v: 1, mattifier: { on: false, amount: 100 }, whiteTeeth: { on: false, amount: 100 }, cleanBackdrop: { on: false, amount: 100 },
  dodgeBurnWarmth: 20, eyeBrillianceAmount: null,
};

test("the cloud tools start off, at the catalogue's defaults, and share nothing", () => {
  const one = defaultCloudTools();
  assert.deepEqual(one, DEFAULTS);
  one.mattifier.on = true;
  assert.deepEqual(defaultCloudTools(), DEFAULTS);
});

test("parseCloudTools gives a copy of what is valid, the limits included", () => {
  const value: CloudTools = {
    v: 1, mattifier: { on: true, amount: 200 }, whiteTeeth: { on: true, amount: 0 }, cleanBackdrop: { on: false, amount: 100 }, dodgeBurnWarmth: 100,
    eyeBrillianceAmount: 200,
  };
  const parsed = parseCloudTools(value);
  assert.deepEqual(parsed, value);
  assert.notEqual(parsed.mattifier, value.mattifier);
});

const BROKEN: unknown[] = [
  undefined, null, 1, "x", [], {}, { ...DEFAULTS, v: 2 }, { ...DEFAULTS, extra: 1 },
  { v: 1, mattifier: DEFAULTS.mattifier }, { ...DEFAULTS, mattifier: null }, { ...DEFAULTS, mattifier: [] },
  { ...DEFAULTS, mattifier: { on: 1, amount: 100 } }, { ...DEFAULTS, mattifier: { on: true } },
  { ...DEFAULTS, mattifier: { on: true, amount: 201 } }, { ...DEFAULTS, mattifier: { on: true, amount: -1 } },
  { ...DEFAULTS, mattifier: { on: true, amount: 1.5 } }, { ...DEFAULTS, mattifier: { on: true, amount: "5" } },
  { ...DEFAULTS, mattifier: { on: true, amount: 5, warmth: 1 } }, { ...DEFAULTS, whiteTeeth: { on: true, amount: 101 } },
  { ...DEFAULTS, cleanBackdrop: { on: true, amount: 101 } }, { ...DEFAULTS, dodgeBurnWarmth: 101 },
  { ...DEFAULTS, eyeBrillianceAmount: 201 }, { ...DEFAULTS, eyeBrillianceAmount: 1.5 }, { ...DEFAULTS, eyeBrillianceAmount: "5" },
  { ...DEFAULTS, dodgeBurnWarmth: Number.NaN }, { ...DEFAULTS, dodgeBurnWarmth: true },
];

test("parseCloudTools throws on a wrong shape, readCloudTools gives the defaults", () => {
  for (const value of BROKEN) {
    assert.throws(() => parseCloudTools(value), Error, JSON.stringify(value));
    assert.deepEqual(readCloudTools(value), DEFAULTS, JSON.stringify(value));
  }
  const kept = { ...DEFAULTS, dodgeBurnWarmth: 35 };
  assert.deepEqual(readCloudTools(kept), kept);
});

test("cloud tools stored before Eye Brilliance had a cloud amount keep their values", () => {
  const { eyeBrillianceAmount: _, ...before } = { ...DEFAULTS, mattifier: { on: true, amount: 60 } };
  assert.deepEqual(parseCloudTools(before), { ...before, eyeBrillianceAmount: null });
});

test("turnsCloudToolOn: only a tool going from off to on counts", () => {
  const off = defaultCloudTools();
  const on: CloudTools = { ...defaultCloudTools(), whiteTeeth: { on: true, amount: 100 } };
  assert.equal(turnsCloudToolOn(off, on), true);
  assert.equal(turnsCloudToolOn(on, off), false);
  assert.equal(turnsCloudToolOn(on, { ...on, whiteTeeth: { on: true, amount: 5 } }), false);
  assert.equal(turnsCloudToolOn(off, { ...off, dodgeBurnWarmth: 50 }), false);
});

test("setCloudTools stores the value beside the photo's other settings", () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-cloud-tools-"));
  const library = new Library(join(dir, "sessions.sqlite"));
  try {
    const photo = library.addPhoto(library.addSession("S", "folder").id, "C:/p/1.jpg", "1.jpg");
    library.setRetouch(photo.id, DEFAULT_RETOUCH);
    const value: CloudTools = { ...defaultCloudTools(), mattifier: { on: true, amount: 60 } };
    assert.equal(library.setCloudTools(photo.id, value), true);
    assert.deepEqual(library.photo(photo.id)!.settings, { retouch: DEFAULT_RETOUCH, cloudTools: value });
    assert.equal(library.setCloudTools("00000000-0000-4000-8000-000000000000", value), false);
  } finally {
    library.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
