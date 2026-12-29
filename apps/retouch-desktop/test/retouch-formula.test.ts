import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { EyeFact } from "../src/shared/eyes.ts";
import {
  combinePixels, factorsKey, featherWeight, halfToFloat, stretchMask, sumTerms, tintOf, tintTerms, TINT_COLOURS,
  windowPixels,
} from "../src/shared/retouch-formula.ts";
import type { EyeAtlases, Window } from "../src/shared/retouch-formula.ts";
import type { ChangeName, Factors } from "../src/shared/retouch.ts";

type Fixture = {
  width: number;
  height: number;
  base: number[][][];
  changes: Record<ChangeName | "volumeMask", number[][][]>;
  cases: { name: string; settings: unknown; factors: Factors; window?: Window; eyes?: EyeFact[]; result: number[][][] }[];
  photo: { width: number; height: number };
  eyes: EyeFact[];
  atlases: { eyesBase: number[][][]; eyesEyeVessels: number[][][]; eyesEyeBrilliance: number[][][] };
};

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/retouch-formula-i1.json", import.meta.url), "utf8"),
) as Fixture;
const flat = (nested: number[][][]) => Float32Array.from(nested.flat(2));
const ZERO: Factors = {
  heal: 0, healGate: 0.5, even: 0, skinTone: 0, dodgeBurn: 0, volume: 0, fabricColour: 0, fabricCrease: 0,
  eyeVessels: 0, eyeBrilliance: 0,
};
const size = { width: fixture.width, height: fixture.height };

test("combinePixels matches every case of the engine fixture within 1/255", () => {
  const base = flat(fixture.base);
  const { volumeMask, ...pictures } = fixture.changes;
  const changes = Object.fromEntries(
    Object.entries(pictures).map(([name, data]) => [name, flat(data)]),
  ) as Partial<Record<ChangeName, Float32Array>>;
  // The mask is an 8-bit picture in the app, read as /255.
  const mask = Uint8Array.from(flat(volumeMask), (v) => Math.round(v * 255));
  assert.equal(mask.length, fixture.width * fixture.height);
  assert.deepEqual(Object.keys(pictures).sort(), [
    "dodgeBurn", "even", "eyeBrilliance", "eyeVessels", "fabric", "hand", "heal", "healScore", "skinTone", "volume",
  ]);
  assert.deepEqual(fixture.cases.map((c) => c.name).slice(-3), [
    "eyes at 50 in the box", "all on at 100 at step 2", "reduced eye at 50 at step 0.5",
  ]);
  assert.equal(fixture.cases.length, 11);
  // The cases with a window are the Compare view's (windowPixels, checked with the atlases elsewhere).
  for (const item of fixture.cases.filter((c) => !("window" in c))) {
    const got = combinePixels(base, size, changes, item.factors, mask);
    const want = flat(item.result);
    assert.equal(got.length, want.length, item.name);
    for (let i = 0; i < want.length; i++) {
      assert.ok(Math.abs(got[i]! - want[i]!) <= 1 / 255, `${item.name} at ${i}: ${got[i]} vs ${want[i]}`);
    }
  }
});

test("halfToFloat decodes 0, 1, -2, the smallest subnormal and 65504", () => {
  const out = halfToFloat(Uint16Array.of(0x0000, 0x3c00, 0xc000, 0x0001, 0x7bff, 0x8000, 0x7c00, 0xfc00, 0x7e00));
  assert.equal(out[0], 0);
  assert.equal(out[1], 1);
  assert.equal(out[2], -2);
  assert.equal(out[3], 2 ** -24);
  assert.equal(out[4], 65504);
  assert.ok(Object.is(out[5], -0));
  assert.equal(out[6], Infinity);
  assert.equal(out[7], -Infinity);
  assert.ok(Number.isNaN(out[8]));
});

test("one-channel changes are added to all three channels", () => {
  const base = Float32Array.of(0.2, 0.3, 0.4);
  const one = { width: 1, height: 1 };
  const dodge = combinePixels(base, one, { dodgeBurn: Float32Array.of(0.5) }, { ...ZERO, dodgeBurn: 0.5 });
  assert.deepEqual(Array.from(dodge), [0.2 + 0.25, 0.3 + 0.25, 0.4 + 0.25].map(Math.fround));
  const volume = combinePixels(base, one, { volume: Float32Array.of(-1) }, { ...ZERO, volume: 0.5 });
  assert.deepEqual(Array.from(volume), [0, 0, 0]);
});

test("heal needs its score, is gated by step(healGate, score) and is rgb * a", () => {
  const base = Float32Array.of(0.5, 0.5, 0.5);
  const one = { width: 1, height: 1 };
  const heal = Float32Array.of(0.2, 0.1, -0.2, 0.5);
  const f = { ...ZERO, heal: 1, healGate: 0.5 };
  const near = (got: Float32Array, want: number[]) =>
    want.forEach((value, i) => assert.ok(Math.abs(got[i]! - value) < 1e-6, `${i}: ${got[i]}`));
  near(combinePixels(base, one, { heal, healScore: Float32Array.of(0.5) }, f), [0.6, 0.55, 0.4]);
  near(combinePixels(base, one, { heal, healScore: Float32Array.of(0.49) }, f), [0.5, 0.5, 0.5]);
  near(combinePixels(base, one, { heal }, f), [0.5, 0.5, 0.5]);
  near(combinePixels(base, one, {}, f), [0.5, 0.5, 0.5]);
  assert.deepEqual(Array.from(base), [0.5, 0.5, 0.5]);
});

test("with no hand picture and no mask the result is piece 1's formula", () => {
  const base = Float32Array.of(0.5, 0.4, 0.3, 0.2, 0.9, 0.1);
  const two = { width: 2, height: 1 };
  const changes = {
    heal: Float32Array.of(0.2, 0.1, -0.2, 0.5, 0.1, 0.1, 0.1, 1),
    healScore: Float32Array.of(0.8, 0.8),
    even: Float32Array.of(0.01, 0.02, 0.03, -0.01, -0.02, -0.03),
    skinTone: Float32Array.of(0.05, 0, -0.05, 0.1, 0.1, 0.1),
    dodgeBurn: Float32Array.of(0.1, -0.3),
    volume: Float32Array.of(0.2, 0.4),
  };
  const f: Factors = { ...ZERO, heal: 0.8, healGate: 0.5, even: 2, skinTone: 0.4, dodgeBurn: 0.5, volume: 0.5 };
  // Piece 1's sum, written out.
  const want = new Float32Array(6);
  for (let p = 0; p < 2; p++) {
    for (let c = 0; c < 3; c++) {
      const sum = base[p * 3 + c]!
        + changes.heal[p * 4 + c]! * changes.heal[p * 4 + 3]! * f.heal
        + changes.even[p * 3 + c]! * f.even + changes.skinTone[p * 3 + c]! * f.skinTone
        + changes.dodgeBurn[p]! * f.dodgeBurn + changes.volume[p]! * f.volume;
      want[p * 3 + c] = Math.min(1, Math.max(0, sum));
    }
  }
  const got = combinePixels(base, two, changes, f);
  want.forEach((value, i) => assert.ok(Math.abs(got[i]! - value) < 1e-6, `${i}: ${got[i]} vs ${value}`));
  // A full mask changes nothing; a zero mask removes only Portrait Volume.
  const full = combinePixels(base, two, changes, f, Uint8Array.of(255, 255));
  full.forEach((value, i) => assert.ok(Math.abs(value - got[i]!) < 1e-6));
  const none = combinePixels(base, two, changes, f, Uint8Array.of(0, 0));
  const noVolume = combinePixels(base, two, { ...changes, volume: undefined }, f);
  none.forEach((value, i) => assert.ok(Math.abs(value - noVolume[i]!) < 1e-6));
});

test("hand spots take over from automatic heal, and Fabric adds its two terms", () => {
  const base = Float32Array.of(0.5, 0.5, 0.5);
  const one = { width: 1, height: 1 };
  const near = (got: Float32Array, want: number[]) =>
    want.forEach((value, i) => assert.ok(Math.abs(got[i]! - value) < 1e-6, `${i}: ${got[i]}`));
  const heal = Float32Array.of(0.2, 0.2, 0.2, 1);
  const hand = Float32Array.of(-0.1, 0, 0.1, 0.5);
  const f = { ...ZERO, heal: 1, healGate: 0.5 };
  // hw = 0.5: heal * (1 - 0.5) + hand * 0.5
  near(combinePixels(base, one, { heal, healScore: Float32Array.of(1), hand }, f), [0.5 + 0.1 - 0.05, 0.6, 0.5 + 0.1 + 0.05]);
  // Heal off (factor 0): hw = 0, nothing is added.
  near(combinePixels(base, one, { heal, healScore: Float32Array.of(1), hand }, { ...f, heal: 0 }), [0.5, 0.5, 0.5]);
  // Hand without any automatic heal.
  near(combinePixels(base, one, { hand }, f), [0.45, 0.5, 0.55]);
  const fabric = Float32Array.of(0.1, 0.2, -0.1, 0.3);
  near(combinePixels(base, one, { fabric }, { ...ZERO, fabricColour: 0.5, fabricCrease: 2 }), [0.5 + 0.05 + 0.6, 0.5 + 0.1 + 0.6, 0.5 - 0.05 + 0.6].map((v) => Math.min(1, v)));
});

test("combinePixels refuses a mask that is not the base's size", () => {
  const base = new Float32Array(4 * 2 * 3);
  assert.throws(() => combinePixels(base, { width: 4, height: 2 }, {}, ZERO, new Uint8Array(2)), /mask/);
  assert.doesNotThrow(() => combinePixels(base, { width: 4, height: 2 }, {}, ZERO, new Uint8Array(8)));
});

test("stretchMask stretches a 2 x 1 mask to 4 x 2 bilinearly and keeps a mask of the right size", () => {
  const out = stretchMask({ width: 2, height: 1, data: Uint8Array.of(0, 255) }, 4, 2);
  assert.deepEqual([...out], [0, 64, 191, 255, 0, 64, 191, 255]);
  const same = Uint8Array.of(1, 2, 3, 4);
  assert.equal(stretchMask({ width: 2, height: 2, data: same }, 2, 2), same);
});

test("the eye terms are 3-channel terms scaled by their factor, and tint orange and teal", () => {
  const base = Float32Array.of(0.5, 0.5, 0.5);
  const one = { width: 1, height: 1 };
  const changes = { eyeVessels: Float32Array.of(0.2, 0, 0), eyeBrilliance: Float32Array.of(0, 0.1, 0) };
  const f: Factors = { ...ZERO, eyeVessels: 0.5, eyeBrilliance: 1 };
  const got = combinePixels(base, one, changes, f);
  [0.6, 0.6, 0.5].forEach((value, i) => assert.ok(Math.abs(got[i]! - value) < 1e-6, `${i}: ${got[i]}`));
  const terms = tintTerms(0, changes, f, 1);
  assert.ok(Math.abs(terms.eyeVessels - 0.1) < 1e-6, String(terms.eyeVessels));
  assert.ok(Math.abs(terms.eyeBrilliance - 0.1) < 1e-6, String(terms.eyeBrilliance));
  assert.equal(tintTerms(0, {}, f, 1).eyeVessels, 0);
  assert.equal(tintTerms(0, {}, f, 1).eyeBrilliance, 0);
  assert.deepEqual(TINT_COLOURS.eyeVessels, [1, 0.5, 0]);
  assert.deepEqual(TINT_COLOURS.eyeBrilliance, [0, 0.6, 0.5]);
});

const NO_TERMS = { heal: 0, hand: 0, skinTone: 0, dodgeBurn: 0, volume: 0, fabric: 0, eyeVessels: 0, eyeBrilliance: 0 };

test("tintOf: cyan for automatic heal only, magenta for hand only, nothing where every term is 0", () => {
  const auto = tintOf({ ...NO_TERMS, heal: 0.1 }, null, false, 1);
  assert.deepEqual(auto.rgb, [0, 1, 1]);
  assert.ok(Math.abs(auto.alpha - 0.6) < 1e-9); // 0.1·255/8 > 1, so capped at 1, times 0.6
  const hand = tintOf({ ...NO_TERMS, hand: 0.1 }, "heal", false, 1);
  assert.deepEqual(hand.rgb, [1, 0, 1]);
  const none = tintOf(NO_TERMS, null, false, 1);
  assert.equal(none.alpha, 0);
  const weak = tintOf({ ...NO_TERMS, heal: 4 / 255 }, null, false, 1);
  assert.ok(Math.abs(weak.alpha - 0.5 * 0.6) < 1e-9);
});

test("tintOf: a tool shows only its own terms; no tool sums them; the brush darkens where M < 1", () => {
  const terms = { ...NO_TERMS, heal: 0.1, skinTone: 0.1 };
  assert.equal(tintOf(terms, "dodgeBurn", false, 1).alpha, 0);
  assert.deepEqual(tintOf(terms, "heal", false, 1).rgb, [0, 1, 1]);
  tintOf(terms, "skinTone", false, 1).rgb.forEach((v, i) => assert.ok(Math.abs(v - TINT_COLOURS.skinTone[i]!) < 1e-9));
  const mixed = tintOf(terms, null, false, 1);
  assert.ok(mixed.rgb[0] > 0 && mixed.rgb[1] > 0 && mixed.rgb[2] > 0);
  assert.equal(tintOf(terms, null, false, 0.25).dark, 0);
  assert.ok(Math.abs(tintOf(terms, null, true, 0.25).dark - 0.45 * 0.75) < 1e-9);
  assert.equal(tintOf(terms, null, true, 1).dark, 0);
});

test("factorsKey changes when any single factor changes, fabricColour and fabricCrease included", () => {
  const key = factorsKey(ZERO);
  for (const name of Object.keys(ZERO) as (keyof Factors)[]) {
    assert.notEqual(factorsKey({ ...ZERO, [name]: ZERO[name] + 0.25 }), key, name);
  }
  assert.equal(factorsKey({ ...ZERO }), key);
});

/** The fixture's change pictures as floats and its Portrait Volume mask as the app's 8-bit picture. */
function fixtureInputs() {
  const { volumeMask, ...pictures } = fixture.changes;
  const changes = Object.fromEntries(
    Object.entries(pictures).map(([name, data]) => [name, flat(data)]),
  ) as Partial<Record<ChangeName, Float32Array>>;
  const mask = Uint8Array.from(flat(volumeMask), (v) => Math.round(v * 255));
  return { base: flat(fixture.base), changes, mask };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

test("combinePixels is clamp(base + sumTerms)", () => {
  const { base, changes, mask } = fixtureInputs();
  const cases = fixture.cases.filter((c) => !("window" in c));
  assert.equal(cases.length, 8);
  for (const item of cases) {
    const got = combinePixels(base, size, changes, item.factors, mask);
    const terms = sumTerms(size, changes, item.factors, mask);
    assert.equal(terms.length, size.width * size.height * 3, item.name);
    for (let i = 0; i < got.length; i++) {
      assert.equal(got[i], Math.fround(clamp01(base[i]! + terms[i]!)), `${item.name} at ${i}`);
    }
  }
});

test("windowPixels without eyes is combinePixels at the nearest screen texel", () => {
  const screen = { width: 2, height: 2 };
  const photo = { width: 4, height: 4 };
  const base = Float32Array.of(0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.2, 0.4, 0.6);
  const changes = { dodgeBurn: Float32Array.of(0.2, 0.2, 0.2, 0.2) };
  const f: Factors = { ...ZERO, dodgeBurn: 0.5 };
  const combined = combinePixels(base, screen, changes, f);
  const got = windowPixels(base, screen, photo, changes, f, undefined, null, [], { x: 0, y: 0, step: 1, width: 4, height: 4 });
  assert.equal(got.length, 4 * 4 * 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const at = (Math.floor(y / 2) * 2 + Math.floor(x / 2)) * 3;
      const o = (y * 4 + x) * 4;
      for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(got[o + c]! - combined[at + c]!) < 1e-6, `(${x}, ${y}) ${c}: ${got[o + c]} vs ${combined[at + c]}`);
      }
      assert.equal(got[o + 3], 1);
    }
  }
  const edge = windowPixels(base, screen, photo, changes, f, undefined, null, [], { x: -2, y: 0, step: 1, width: 3, height: 1 });
  assert.deepEqual(Array.from(edge.subarray(0, 8)), [0, 0, 0, 0, 0, 0, 0, 0]);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(edge[8 + c]! - combined[c]!) < 1e-6, `${c}: ${edge[8 + c]}`);
  assert.equal(edge[11], 1);
});

test("inside an eye box the atlas gives the base and the eye terms, feathered", () => {
  const screen = { width: 4, height: 4 };
  const photo = { width: 8, height: 8 };
  const fill = (count: number, rgb: number[]) => Float32Array.from({ length: count * 3 }, (_, i) => rgb[i % 3]!);
  const base = fill(16, [0.5, 0.5, 0.5]);
  const changes = { even: fill(16, [0.1, 0, 0]), eyeVessels: fill(16, [0.1, 0, 0]) };
  const f: Factors = { ...ZERO, even: 1, eyeVessels: 0.5 };
  const eye: EyeFact = {
    face: 0, side: 0, box: [0.25, 0.25, 0.5, 0.5], ring: [], openness: 0.3, irisCentre: [0.5, 0.5], irisRadius: 0.05,
    gate: 1, atlas: [0, 0, 4, 4], scale: 1,
  };
  const atlases: EyeAtlases = {
    width: 4, height: 4, base: fill(16, [0.2, 0.2, 0.2]), eyeVessels: fill(16, [0.3, 0, 0]), eyeBrilliance: fill(16, [0, 0, 0]),
  };
  const window = { x: 0, y: 0, step: 1, width: 8, height: 8 };
  const near = (got: Float32Array, x: number, y: number, want: number[]) =>
    want.forEach((value, c) => {
      const v = got[(y * 8 + x) * 4 + c]!;
      assert.ok(Math.abs(v - value) < 1e-6, `(${x}, ${y}) ${c}: ${v} vs ${value}`);
    });
  const got = windowPixels(base, screen, photo, changes, f, undefined, atlases, [eye], window);
  near(got, 4, 4, [0.63125, 0.471875, 0.471875, 1]);
  near(got, 0, 0, [0.65, 0.5, 0.5, 1]);
  const before = windowPixels(base, screen, photo, changes, ZERO, undefined, atlases, [eye], window);
  near(before, 4, 4, [0.471875, 0.471875, 0.471875, 1]);
  near(before, 0, 0, [0.5, 0.5, 0.5, 1]);
  assert.equal(featherWeight(4.5, 4.5, [2, 2, 4, 4]), 0.09375);
  assert.equal(featherWeight(2, 4, [2, 2, 4, 4]), 0);
  assert.equal(featherWeight(50, 50, [0, 0, 100, 100]), 1);
});

test("the fixture’s in-box cases match within 1/255", () => {
  const { base, changes, mask } = fixtureInputs();
  const atlasesOf = (a: Fixture["atlases"]): EyeAtlases => ({
    width: a.eyesBase[0]!.length, height: a.eyesBase.length,
    base: flat(a.eyesBase), eyeVessels: flat(a.eyesEyeVessels), eyeBrilliance: flat(a.eyesEyeBrilliance),
  });
  assert.deepEqual(fixture.photo, { width: 10, height: 8 });
  assert.equal(fixture.eyes.length, 1);
  const cases = fixture.cases.filter((c) => c.window !== undefined);
  assert.deepEqual(cases.map((c) => c.name), [
    "eyes at 50 in the box", "all on at 100 at step 2", "reduced eye at 50 at step 0.5",
  ]);
  assert.equal(fixture.eyes[0]!.scale, 1);
  assert.equal(cases[2]!.eyes?.[0]?.scale, 0.5);
  for (const item of cases) {
    const window = item.window!;
    const got = windowPixels(
      base, size, fixture.photo, changes, item.factors, mask, atlasesOf(fixture.atlases), item.eyes ?? fixture.eyes, window,
    );
    assert.equal(got.length, window.width * window.height * 4, item.name);
    assert.equal(item.result.length, window.height, item.name);
    for (let y = 0; y < window.height; y++) {
      assert.equal(item.result[y]!.length, window.width, item.name);
      for (let x = 0; x < window.width; x++) {
        for (let c = 0; c < 3; c++) {
          const v = got[(y * window.width + x) * 4 + c]!;
          const want = item.result[y]![x]![c]!;
          assert.ok(Math.abs(v - want) <= 1 / 255, `${item.name} (${x}, ${y}) ${c}: ${v} vs ${want}`);
        }
      }
    }
  }
});

test("a reduced eye (scale 0.5) reads its atlas linearly, a scale 1 eye nearest", () => {
  // A 64 x 64 photo, a 1 x 1 screen copy of 0.5, no changes. The eye's box is [16, 16, 32, 32] in photo pixels and its
  // place is the whole 4 x 4 atlas, whose base texel (column k, row r) is 0.1·k + 0.2·r.
  const screen = { width: 1, height: 1 };
  const photo = { width: 64, height: 64 };
  const base = Float32Array.of(0.5, 0.5, 0.5);
  const texel = (k: number, r: number) => 0.1 * k + 0.2 * r;
  const atlases: EyeAtlases = {
    width: 4, height: 4,
    base: Float32Array.from({ length: 48 }, (_, i) => texel(Math.floor(i / 3) % 4, Math.floor(i / 12))),
    eyeVessels: new Float32Array(48), eyeBrilliance: new Float32Array(48),
  };
  const eye = (scale: number): EyeFact => ({
    face: 0, side: 0, box: [0.25, 0.25, 0.5, 0.5], ring: [], openness: 0.3, irisCentre: [0.5, 0.5], irisRadius: 0.05,
    gate: 1, atlas: [0, 0, 4, 4], scale,
  });
  // One window pixel whose centre is (28.5, 30.5).
  const window = { x: 28, y: 30, step: 1, width: 1, height: 1 };
  const weight = 12.5 / 16; // the nearest edge is the left one, 12.5 px away
  // Linear: u = 12.5·4/32 = 1.5625, v = 14.5·4/32 = 1.8125; the taps are columns 1, 2 and rows 1, 2 at tx = 0.0625,
  // ty = 0.3125.
  const tx = 0.0625;
  const ty = 0.3125;
  const upper = texel(1, 1) * (1 - tx) + texel(2, 1) * tx;
  const lower = texel(1, 2) * (1 - tx) + texel(2, 2) * tx;
  const linear = upper * (1 - ty) + lower * ty; // 0.36875
  const wantLinear = 0.5 + (linear - 0.5) * weight;
  // Nearest: floor(28.5) − 16 = 12 and floor(30.5) − 16 = 14, both clamped to 3.
  const wantNearest = 0.5 + (texel(3, 3) - 0.5) * weight;
  const reduced = windowPixels(base, screen, photo, {}, ZERO, undefined, atlases, [eye(0.5)], window);
  const full = windowPixels(base, screen, photo, {}, ZERO, undefined, atlases, [eye(1)], window);
  for (let c = 0; c < 3; c++) {
    assert.ok(Math.abs(reduced[c]! - wantLinear) < 1e-6, `linear ${c}: ${reduced[c]} vs ${wantLinear}`);
    assert.ok(Math.abs(full[c]! - wantNearest) < 1e-6, `nearest ${c}: ${full[c]} vs ${wantNearest}`);
  }
  assert.ok(Math.abs(wantLinear - wantNearest) > 0.1);
});
