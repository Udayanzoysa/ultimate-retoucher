import assert from "node:assert/strict";
import { test } from "node:test";
import {
  anyOn, CHANGE_CHANNELS, copyTools, DEFAULT_RETOUCH, factors, FABRIC_MARKS, HAND_LARGEST, HAND_SPOTS, MARK_LARGEST, MARK_SMALLEST,
  MASK_NAME, newerSettingsLog, parseRetouch, PIECE_1_TOOLS, rangeOf, readRetouch, roundCircle, TOOL_NAMES, TOOL_ORDER,
  turnsToolOn, type RetouchSettings,
} from "../src/shared/retouch.ts";

const HEAL = { on: false, amount: 100, sensitivity: 50, evenTone: 0, hand: [] };
const V1_HEAL = { on: false, amount: 100, sensitivity: 50, evenTone: 0 };
const FABRIC = { on: false, amount: 100, creases: 60, colour: 30, marks: [] };
const EYES = { on: false, amount: 100 };
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

test("the tools, their names and the change channels are fixed", () => {
  assert.deepEqual(TOOL_ORDER, ["heal", "skinTone", "dodgeBurn", "volume", "fabric", "eyeVessels", "eyeBrilliance"]);
  assert.deepEqual(PIECE_1_TOOLS, ["heal", "skinTone", "dodgeBurn", "volume"]);
  assert.deepEqual(TOOL_NAMES, {
    heal: "Heal", skinTone: "Skin Tone", dodgeBurn: "Dodge & Burn", volume: "Portrait Volume", fabric: "Fabric",
    eyeVessels: "Eye Vessels", eyeBrilliance: "Eye Brilliance",
  });
  assert.deepEqual(CHANGE_CHANNELS, {
    heal: 4, healScore: 1, even: 3, skinTone: 3, dodgeBurn: 1, volume: 1, hand: 4, fabric: 4,
    eyeVessels: 3, eyeBrilliance: 3, eyesBase: 3, eyesEyeVessels: 3, eyesEyeBrilliance: 3,
  });
  assert.equal(Object.keys(CHANGE_CHANNELS).length, 13);
  assert.deepEqual(DEFAULT_RETOUCH, {
    v: 2, heal: HEAL, skinTone: { on: false, amount: 100 }, dodgeBurn: { on: false, amount: 100 },
    volume: { on: false, amount: 100, framing: "auto", mask: null }, fabric: FABRIC, eyeVessels: EYES, eyeBrilliance: EYES,
  });
  assert.deepEqual(
    [HAND_SPOTS, HAND_LARGEST, FABRIC_MARKS, MARK_SMALLEST, MARK_LARGEST], [500, 0.05, 64, 0.002, 0.05],
  );
  assert.ok(MASK_NAME.test("0123456789abcdef"));
  assert.ok(!MASK_NAME.test("0123456789ABCDEF"));
});

test("a photo with no stored heal values starts with even tone 0", () => {
  assert.equal(readRetouch(undefined).settings.heal.evenTone, 0);
  assert.equal(readRetouch({ v: 2, skinTone: { on: true, amount: 70 } }).settings.heal.evenTone, 0);
  assert.equal(readRetouch({ v: 1 }).settings.heal.evenTone, 0);
});

test("a stored photo keeps its even tone 50", () => {
  assert.equal(readRetouch({ v: 2, heal: { on: true, amount: 100, sensitivity: 50, evenTone: 50, hand: [] } }).settings.heal.evenTone, 50);
  assert.equal(readRetouch({ v: 1, heal: { on: false, amount: 100, sensitivity: 50, evenTone: 50 } }).settings.heal.evenTone, 50);
});

test("copyTools copies every value but the target's own spots, marks and mask", () => {
  const from = parseRetouch({
    v: 2, heal: { ...HEAL, on: true, evenTone: 7, hand: [[0.1, 0.1, 0.01]] }, volume: { on: true, amount: 5, framing: "full", mask: "aaaaaaaaaaaaaaaa" },
    fabric: { ...FABRIC, creases: 1, marks: [[0.2, 0.2, 0.01]] },
  });
  const onto = parseRetouch({ v: 2, heal: { ...HEAL, hand: [[0.9, 0.9, 0.02]] } });
  const copy = copyTools(from, onto);
  assert.deepEqual(copy, {
    ...from, heal: { ...from.heal, hand: [[0.9, 0.9, 0.02]] }, volume: { ...from.volume, mask: null }, fabric: { ...from.fabric, marks: [] },
  });
  copy.heal.hand.push([0.3, 0.3, 0.01]);
  assert.equal(onto.heal.hand.length, 1);
});

test("parseRetouch fills defaults and rejects what the engine rejects", () => {
  // Missing tools come from the defaults; the order of keys is v, then the tools.
  const some = parseRetouch({ v: 2, heal: { ...HEAL } });
  assert.deepEqual(some.volume, { on: false, amount: 100, framing: "auto", mask: null });
  assert.deepEqual(some.heal, HEAL);
  assert.deepEqual(Object.keys(some), ["v", ...TOOL_ORDER]);

  // Version 1 is read as version 2 with the new keys at their defaults.
  const old = parseRetouch({
    v: 1, heal: { ...V1_HEAL, on: true }, volume: { on: true, amount: 70, framing: "full" },
  });
  assert.deepEqual(old, {
    ...DEFAULT_RETOUCH, heal: { ...HEAL, on: true }, volume: { on: true, amount: 70, framing: "full", mask: null },
  });
  assert.deepEqual(parseRetouch({ v: 1 }), DEFAULT_RETOUCH);
  // The result shares no lists with the defaults.
  old.heal.hand.push([0.5, 0.5, 0.01]);
  assert.deepEqual(DEFAULT_RETOUCH.heal.hand, []);

  // An empty settings object gives the defaults, input is not changed, and the result shares nothing with the defaults.
  const input = { v: 2 };
  const empty = parseRetouch(input);
  assert.deepEqual(input, { v: 2 });
  assert.deepEqual(empty, DEFAULT_RETOUCH);
  empty.heal.on = true;
  assert.equal(DEFAULT_RETOUCH.heal.on, false);

  // The limits are accepted.
  const limits = parseRetouch({
    v: 2, heal: { ...HEAL, amount: 200, sensitivity: 0, evenTone: 100 },
    volume: { on: true, amount: 0, framing: "full", mask: "0123456789abcdef" },
    fabric: { on: true, amount: 0, creases: 100, colour: 0, marks: [[0, 1, MARK_SMALLEST], [1, 0, MARK_LARGEST]] },
  });
  assert.equal(limits.heal.amount, 200);
  assert.equal(limits.volume.framing, "full");
  assert.equal(limits.volume.mask, "0123456789abcdef");
  assert.equal(limits.fabric.creases, 100);
  assert.equal(parseRetouch({ v: 1, volume: { on: true, amount: 5, framing: "portrait" } }).volume.framing, "portrait");
  const hand = (list: unknown) => ({ v: 2, heal: { ...HEAL, hand: list } });
  const marks = (list: unknown) => ({ v: 2, fabric: { ...FABRIC, marks: list } });
  const spots = Array.from({ length: HAND_SPOTS }, () => [0.5, 0.5, HAND_LARGEST]);
  assert.equal(parseRetouch(hand(spots)).heal.hand.length, 500);
  assert.equal(parseRetouch(hand([[0, 0, 0.00001], [1, 1, 1e-300]])).heal.hand.length, 2);
  assert.equal(parseRetouch(hand([])).heal.hand.length, 0);
  const areas = Array.from({ length: FABRIC_MARKS }, () => [0.5, 0.5, 0.01]);
  assert.equal(parseRetouch(marks(areas)).fabric.marks.length, 64);
  // Lists are copied, and whole numbers are accepted.
  const given = [[1, 0, 0.01]];
  const copied = parseRetouch(marks(given));
  assert.deepEqual(copied.fabric.marks, given);
  assert.notEqual(copied.fabric.marks, given);

  const bad: unknown[] = [
    { v: 3 }, { v: 0 }, {}, { v: true }, { v: 1.5 }, { v: "1" }, { v: "2" }, "settings", null, undefined, 1, [], [1],
    // Version 1 has no fabric and no new keys; version 2 needs every key of a tool it names.
    { v: 1, fabric: { ...FABRIC } },
    { v: 1, heal: { ...HEAL } },
    { v: 1, volume: { on: true, amount: 100, framing: "auto", mask: null } },
    { v: 2, heal: { ...V1_HEAL } },
    { v: 2, volume: { on: true, amount: 100, framing: "auto" } },
    { v: 2, fabric: { on: true, amount: 100, creases: 60, colour: 30 } },
    { v: 2, fabric: { ...FABRIC, extra: 1 } },
    { v: 2, fabric: { ...FABRIC, creases: 101 } },
    { v: 2, fabric: { ...FABRIC, creases: -1 } },
    { v: 2, fabric: { ...FABRIC, colour: 101 } },
    { v: 2, fabric: { ...FABRIC, colour: 1.5 } },
    { v: 2, fabric: { ...FABRIC, amount: 201 } },
    { v: 2, fabric: { ...FABRIC, on: 1 } },
    { v: 2, fabric: null },
    // Mask names: 16 lowercase hex digits only.
    ...[undefined, "", "0123456789abcde", "0123456789abcdef0", "0123456789ABCDEF", "0123456789abcdeg", "0123456789abcde\n", 5, true, []]
      .map((mask) => ({ v: 2, volume: { on: true, amount: 100, framing: "auto", mask } })),
    // Lists and circles, each limit just past it.
    hand({}), hand(null), hand("x"), hand(Array.from({ length: HAND_SPOTS + 1 }, () => [0.5, 0.5, 0.01])),
    hand([[0.5, 0.5]]), hand([[0.5, 0.5, 0.01, 0]]), hand([[0.5, 0.5, 0.01], "x"]), hand([{ x: 0.5 }]),
    hand([[0.5, 0.5, 0]]), hand([[0.5, 0.5, -0.01]]), hand([[0.5, 0.5, 0.0500001]]),
    hand([[-0.0001, 0.5, 0.01]]), hand([[1.0001, 0.5, 0.01]]), hand([[0.5, -0.0001, 0.01]]), hand([[0.5, 1.0001, 0.01]]),
    hand([[Number.NaN, 0.5, 0.01]]), hand([[0.5, Number.POSITIVE_INFINITY, 0.01]]), hand([[0.5, 0.5, Number.NaN]]),
    hand([[1e999, 0.5, 0.01]]), hand([[true, 0.5, 0.01]]), hand([[0.5, 0.5, true]]), hand([["0.5", 0.5, 0.01]]),
    hand([[null, 0.5, 0.01]]), hand([[0.5, 0.5, 1n]]),
    marks({}), marks(Array.from({ length: FABRIC_MARKS + 1 }, () => [0.5, 0.5, 0.01])),
    marks([[0.5, 0.5, 0.0019999]]), marks([[0.5, 0.5, 0]]), marks([[0.5, 0.5, 0.0500001]]),
    marks([[0.5, 1.0001, 0.01]]), marks([[-0.0001, 0.5, 0.01]]), marks([[0.5, 0.5, Number.NaN]]),
    marks([[false, 0.5, 0.01]]), marks([[0.5, 0.5]]),
    { v: 1, heal: { on: 1, amount: 100, sensitivity: 50, evenTone: 50 } },
    { v: 1, skinTone: { on: true, amount: 201 } },
    { v: 1, skinTone: { on: true, amount: -1 } },
    { v: 1, skinTone: { on: true, amount: true } },
    { v: 1, skinTone: { on: true, amount: 1.5 } },
    { v: 1, skinTone: { on: true, amount: "5" } },
    { v: 1, skinTone: { on: true, amount: Number.NaN } },
    { v: 1, skinTone: { on: true, amount: Number.POSITIVE_INFINITY } },
    { v: 1, skinTone: { on: true } },
    { v: 1, skinTone: { on: true, amount: 5, extra: 1 } },
    { v: 1, skinTone: [] },
    { v: 1, skinTone: null },
    { v: 1, heal: { on: true, amount: 100, sensitivity: 101, evenTone: 50 } },
    { v: 1, heal: { on: true, amount: 100, sensitivity: 50, evenTone: -1 } },
    { v: 1, volume: { on: true, amount: 100, framing: "half" } },
    { v: 1, volume: { on: true, amount: 100 } },
    { v: 1, glow: {} },
    { v: 1, extra: 1 },
  ];
  for (const value of bad) {
    assert.throws(() => parseRetouch(value), Error, `should refuse ${JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? "bigint" : v))}`);
  }
  // A tool with another tool's keys is not accepted either.
  assert.throws(() => parseRetouch({ v: 1, skinTone: { on: true, amount: 5, framing: "auto" } }));
});

test("the eye tools’ Strength is 0–100, the other amounts stay 0–200", () => {
  assert.equal(parseRetouch({ v: 2, eyeVessels: { on: true, amount: 100 } }).eyeVessels.amount, 100);
  assert.throws(() => parseRetouch({ v: 2, eyeBrilliance: { on: true, amount: 101 } }));
  assert.equal(parseRetouch({ v: 2, skinTone: { on: true, amount: 200 } }).skinTone.amount, 200);
  assert.deepEqual(rangeOf("eyeVessels", "amount"), [0, 100]);
  assert.deepEqual(rangeOf("heal", "amount"), [0, 200]);
  assert.deepEqual(parseRetouch({ v: 2 }).eyeBrilliance, { on: false, amount: 100 }); // a missing tool is its defaults (R4)
  const kept = { ...clone(DEFAULT_RETOUCH), eyeVessels: { on: true, amount: 60 }, eyeBrilliance: { on: true, amount: 0 } };
  assert.deepEqual(parseRetouch(clone(kept)), kept); // the settings round trip, version 2 unchanged
});

test("roundCircle rounds each number to 5 decimals, half away from zero", () => {
  assert.deepEqual(roundCircle(0.123456, 0.5, 0.0042), [0.12346, 0.5, 0.0042]);
  assert.deepEqual(roundCircle(0.000004, 1, 0.000005), [0, 1, 0.00001]);
  assert.deepEqual(roundCircle(0.333333333, 0.666666666, 0.05), [0.33333, 0.66667, 0.05]);
  for (let i = 0; i <= 1000; i++) {
    const v = i / 1000 + 1 / 3e6;
    const [x] = roundCircle(v, 0, 0);
    assert.equal(x, Math.round(v * 1e5) / 1e5);
  }
});

test("anyOn is true when any tool is on", () => {
  assert.equal(anyOn(DEFAULT_RETOUCH), false);
  assert.equal(anyOn(parseRetouch({ v: 1, dodgeBurn: { on: true, amount: 0 } })), true);
});

test("factors match the engine", () => {
  const s = parseRetouch({
    v: 1, heal: { on: true, amount: 150, sensitivity: 80, evenTone: 100 }, dodgeBurn: { on: true, amount: 200 },
  });
  const f = factors(s);
  assert.deepEqual(f, {
    heal: 1, healGate: 0.2, even: 3, skinTone: 0, dodgeBurn: 1, volume: 0, fabricColour: 0, fabricCrease: 0,
    eyeVessels: 0, eyeBrilliance: 0,
  });

  const off = factors(DEFAULT_RETOUCH);
  assert.deepEqual(off, {
    heal: 0, healGate: 0.5, even: 0, skinTone: 0, dodgeBurn: 0, volume: 0, fabricColour: 0, fabricCrease: 0,
    eyeVessels: 0, eyeBrilliance: 0,
  });

  const on: RetouchSettings = clone(DEFAULT_RETOUCH);
  for (const tool of TOOL_ORDER) on[tool].on = true;
  on.heal.evenTone = 50; // the engine's full strength; the default is 0
  assert.deepEqual(factors(on), {
    heal: 1, healGate: 0.5, even: 1, skinTone: 0.4, dodgeBurn: 0.5, volume: 0.5, fabricColour: 0.3, fabricCrease: 0.6,
    eyeVessels: 1, eyeBrilliance: 1,
  });

  // The eye tools: Strength / 100, and 0 when off.
  const eyes = clone(DEFAULT_RETOUCH);
  eyes.eyeVessels = { on: true, amount: 40 };
  eyes.eyeBrilliance = { on: false, amount: 40 };
  assert.equal(factors(eyes).eyeVessels, 0.4);
  assert.equal(factors(eyes).eyeBrilliance, 0);

  // Fabric: colour and creases are each scaled by its amount, and are 0 when it is off.
  const fabric = clone(DEFAULT_RETOUCH);
  fabric.fabric = { on: true, amount: 200, creases: 50, colour: 100, marks: [] };
  assert.equal(factors(fabric).fabricColour, 2);
  assert.equal(factors(fabric).fabricCrease, 1);
  fabric.fabric.on = false;
  assert.equal(factors(fabric).fabricColour, 0);
  assert.equal(factors(fabric).fabricCrease, 0);

  // Even tone follows heal's amount, and is 0 when heal is off.
  const noHeal: RetouchSettings = clone(on);
  noHeal.heal.on = false;
  assert.equal(factors(noHeal).even, 0);
  assert.equal(factors(noHeal).heal, 0);
  const half: RetouchSettings = clone(on);
  half.heal.amount = 50;
  assert.equal(factors(half).heal, 0.5);
  assert.equal(factors(half).even, 0.5);
});

test("readRetouch: v 3 is newer and gives defaults; broken JSON gives defaults; v 1 and v 2 are read", () => {
  const good = { v: 1, volume: { on: true, amount: 70, framing: "full" } };
  const read = readRetouch(good);
  assert.equal(read.newer, false);
  assert.equal(read.settings.v, 2);
  assert.equal(read.settings.volume.amount, 70);
  assert.equal(read.settings.volume.mask, null);
  const two = readRetouch({ ...DEFAULT_RETOUCH, volume: { on: true, amount: 70, framing: "full", mask: "0123456789abcdef" } });
  assert.equal(two.newer, false);
  assert.equal(two.settings.volume.mask, "0123456789abcdef");

  for (const value of [undefined, null, "text", 7, [], { v: 1, glow: 1 }, { v: 1, skinTone: { on: true } }, { v: 0 }, {}, { v: 1, fabric: { ...FABRIC } }]) {
    const got = readRetouch(value);
    assert.equal(got.newer, false, JSON.stringify(value));
    assert.deepEqual(got.settings, DEFAULT_RETOUCH);
  }
  const newer = readRetouch({ v: 3, heal: { on: true, whatever: 1 } });
  assert.equal(newer.newer, true);
  assert.deepEqual(newer.settings, DEFAULT_RETOUCH);
  assert.equal(readRetouch({ v: 99 }).newer, true);
  assert.equal(readRetouch({ v: "3" }).newer, false);
  assert.equal(readRetouch({ v: 2, heal: { on: true, whatever: 1 } }).newer, false);
});

test("newerSettingsLog says once per photo that its settings come from a newer version, with that version only", () => {
  const lines: string[] = [];
  const note = newerSettingsLog((line) => lines.push(line));
  note("p1", { v: 1, heal: { on: true } });
  note("p1", { v: 4, heal: { on: true, amount: 77 }, client: "Zoë" });
  note("p1", { v: 4, heal: { on: true, amount: 77 }, client: "Zoë" });
  note("p2", { v: 3 });
  note("p2b", { v: 2 });
  note("p3", "{broken");
  note("p4", null);
  assert.equal(lines.length, 2);
  assert.equal(
    lines[0],
    "Photo p1: its retouch settings come from a newer version of Ultimate Retoucher (settings version 4); its tools are off here.",
  );
  assert.match(lines[1]!, /^Photo p2: .*\(settings version 3\)/);
});

test("turnsToolOn: only a tool going from off to on counts", () => {
  const set = (on: Partial<Record<(typeof TOOL_ORDER)[number], boolean>>): RetouchSettings => {
    const s = clone(DEFAULT_RETOUCH);
    for (const tool of TOOL_ORDER) s[tool].on = on[tool] ?? false;
    return s;
  };
  assert.equal(turnsToolOn(set({ heal: true }), set({ heal: true, volume: true })), true); // off → on
  assert.equal(turnsToolOn(set({ heal: true }), set({})), false); // on → off
  assert.equal(turnsToolOn(set({ heal: true, volume: true }), set({ volume: true })), false); // one off, another stays on
  assert.equal(turnsToolOn(set({ heal: true }), set({ heal: true })), false); // unchanged
  assert.equal(turnsToolOn(set({}), set({ skinTone: true })), true); // first tool on from all off
  assert.equal(turnsToolOn(set({ heal: true }), set({ heal: true, eyeVessels: true })), true); // an eye tool counts too
});
