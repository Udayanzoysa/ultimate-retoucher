import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_HISTORY, forget, forgetPlaces, push, redo, reframed, sameSettings, undo, undoOrRedo, withoutPlaces, type History, type Step } from "../src/renderer/retouch-history.ts";
import { DEFAULT_RECIPE_V2, type RawRecipeV2 } from "../src/shared/raw.ts";
import { DEFAULT_RETOUCH, type Circle, type RetouchSettings } from "../src/shared/retouch.ts";

/** The defaults with Heal on at this Amount. */
const heal = (amount: number): RetouchSettings => ({ ...DEFAULT_RETOUCH, heal: { ...DEFAULT_RETOUCH.heal, on: true, amount } });
const step = (before: number, after: number, key: string | null, at: number, photoId = "a"): Step =>
  ({ photoId, before: heal(before), after: heal(after), key, at });
const amounts = (h: History) => ({
  done: h.done.map((s) => [s.before.heal.amount, s.after.heal.amount]),
  undone: h.undone.map((s) => [s.before.heal.amount, s.after.heal.amount]),
});

test("push merges steps with the same key within 600 ms and keeps the first before", () => {
  let h = push(EMPTY_HISTORY, step(100, 101, "heal.amount", 1000));
  h = push(h, step(101, 102, "heal.amount", 1400));
  h = push(h, step(102, 103, "heal.amount", 1999));
  assert.deepEqual(amounts(h), { done: [[100, 103]], undone: [] });
  // The merged step carries the newest time, so a held key keeps merging.
  assert.equal(h.done[0]!.at, 1999);
  assert.equal(h.done[0]!.key, "heal.amount");
  // The history given is never changed.
  assert.deepEqual(EMPTY_HISTORY, { done: [], undone: [] });
});

test("a step with another key or after 600 ms is its own step", () => {
  let h = push(EMPTY_HISTORY, step(100, 101, "heal.amount", 1000));
  h = push(h, step(101, 102, "heal.amount", 1601)); // after 600 ms
  h = push(h, step(102, 103, "heal.sensitivity", 1700)); // another key
  h = push(h, step(103, 104, null, 1750)); // no key never merges
  h = push(h, step(104, 105, null, 1760));
  h = push(h, step(105, 106, "heal.amount", 1800, "b")); // another photo
  h = push(h, step(106, 107, "heal.amount", 1810, "a"));
  assert.deepEqual(amounts(h).done, [[100, 101], [101, 102], [102, 103], [103, 104], [104, 105], [105, 106], [106, 107]]);
  assert.deepEqual(h.done.map((s) => s.photoId), ["a", "a", "a", "a", "a", "b", "a"]);
});

test("sameSettings compares every value of every tool", () => {
  assert.equal(sameSettings(heal(100), heal(100)), true);
  assert.equal(sameSettings(heal(100), heal(101)), false);
  assert.equal(sameSettings(DEFAULT_RETOUCH, { ...DEFAULT_RETOUCH, volume: { ...DEFAULT_RETOUCH.volume, framing: "full" } }), false);
  assert.equal(sameSettings(DEFAULT_RETOUCH, { ...DEFAULT_RETOUCH, skinTone: { on: true, amount: 100 } }), false);
});

test("sameSettings compares lists and masks by value, item by item", () => {
  const withHand = (hand: [number, number, number][]): RetouchSettings => ({ ...DEFAULT_RETOUCH, heal: { ...DEFAULT_RETOUCH.heal, hand } });
  const a = withHand([[0.4, 0.3, 0.01], [0.5, 0.6, 0.02]]);
  // Equal lists in new arrays are the same; 0.00001 apart is not; length and order count.
  assert.equal(sameSettings(a, withHand([[0.4, 0.3, 0.01], [0.5, 0.6, 0.02]])), true);
  assert.equal(sameSettings(a, withHand([[0.4, 0.3, 0.01], [0.50001, 0.6, 0.02]])), false);
  assert.equal(sameSettings(a, withHand([[0.4, 0.3, 0.01], [0.5, 0.6, 0.02], [0.1, 0.1, 0.01]])), false);
  assert.equal(sameSettings(a, withHand([[0.5, 0.6, 0.02], [0.4, 0.3, 0.01]])), false);
  assert.equal(sameSettings(a, DEFAULT_RETOUCH), false);

  const marks = (list: [number, number, number][]): RetouchSettings => ({ ...DEFAULT_RETOUCH, fabric: { ...DEFAULT_RETOUCH.fabric, marks: list } });
  assert.equal(sameSettings(marks([[0.5, 0.5, 0.01]]), marks([[0.5, 0.5, 0.01]])), true);
  assert.equal(sameSettings(marks([[0.5, 0.5, 0.01]]), marks([[0.5, 0.5, 0.01001]])), false);
  assert.equal(sameSettings(DEFAULT_RETOUCH, { ...DEFAULT_RETOUCH, fabric: { ...DEFAULT_RETOUCH.fabric, creases: 61 } }), false);

  const mask = (name: string | null): RetouchSettings => ({ ...DEFAULT_RETOUCH, volume: { ...DEFAULT_RETOUCH.volume, mask: name } });
  assert.equal(sameSettings(mask("0123456789abcdef"), mask("0123456789abcdef")), true);
  assert.equal(sameSettings(mask("0123456789abcdef"), mask("0123456789abcdee")), false);
  assert.equal(sameSettings(mask(null), mask("0123456789abcdef")), false);
});

test("undo then redo returns the same settings; a new push clears redo", () => {
  // Nothing to undo or redo.
  assert.deepEqual(undo(EMPTY_HISTORY), { history: EMPTY_HISTORY, step: null });
  assert.deepEqual(redo(EMPTY_HISTORY), { history: EMPTY_HISTORY, step: null });

  let h = push(EMPTY_HISTORY, step(100, 120, null, 1000));
  h = push(h, step(120, 150, null, 2000));
  const first = undo(h);
  assert.equal(first.step!.before.heal.amount, 120);
  assert.deepEqual(amounts(first.history), { done: [[100, 120]], undone: [[120, 150]] });
  const second = undo(first.history);
  assert.equal(second.step!.before.heal.amount, 100);
  assert.deepEqual(amounts(second.history), { done: [], undone: [[120, 150], [100, 120]] });
  assert.equal(undo(second.history).step, null);

  // Redo gives back the steps in the order they were undone from, and their `after` returns the same settings.
  const again = redo(second.history);
  assert.deepEqual(again.step!.after, heal(120));
  const back = redo(again.history);
  assert.deepEqual(back.step!.after, heal(150));
  assert.deepEqual(amounts(back.history), amounts(h));
  assert.equal(redo(back.history).step, null);

  // A new step after an undo clears what could be redone.
  const undone = undo(back.history).history;
  assert.equal(undone.undone.length, 1);
  const pushed = push(undone, step(120, 130, "heal.amount", 9000));
  assert.deepEqual(amounts(pushed), { done: [[100, 120], [120, 130]], undone: [] });
  assert.equal(redo(pushed).step, null);
});

test("forget drops the steps of the photos named, done and undone, and keeps the others", () => {
  let h = push(EMPTY_HISTORY, step(100, 101, null, 0, "a"));
  h = push(h, step(100, 102, null, 1, "b"));
  h = push(h, step(101, 103, null, 2, "a"));
  h = push(h, step(102, 104, null, 3, "b"));
  h = undo(undo(h).history).history;
  assert.deepEqual(amounts(forget(h, ["b", "c"])), { done: [[100, 101]], undone: [[101, 103]] });
});

test("after a crop, Undo and Redo leave out what was placed by hand on the photo as it was, and keep every other step", () => {
  const circle: Circle = [0.4, 0.5, 0.02];
  for (const placed of [
    { ...heal(80), heal: { ...heal(80).heal, hand: [circle] } }, // a Heal spot
    { ...heal(80), fabric: { ...DEFAULT_RETOUCH.fabric, marks: [circle] } }, // a mark on clothes
    { ...heal(80), volume: { ...DEFAULT_RETOUCH.volume, mask: "0123456789abcdef" } }, // the painted Volume mask
  ] satisfies RetouchSettings[]) {
    let h: History = push(EMPTY_HISTORY, step(100, 80, null, 0)); // a slider is right with any crop
    h = push(h, { photoId: "a", before: heal(80), after: placed, key: null, at: 1 });
    h = push(h, { photoId: "a", before: placed, after: heal(80), key: null, at: 2 });
    h = push(h, { photoId: "b", before: heal(80), after: placed, key: null, at: 3 }); // another photo, as it was
    h = push(h, step(80, 90, null, 4));
    const all = forgetPlaces(h, ["a"], withoutPlaces, sameSettings);
    assert.deepEqual(all.done.map((s) => [s.photoId, s.at]), [["a", 0], ["b", 3], ["a", 4]]);
    const undone = undo(undo(undo(undo(h).history).history).history).history; // everything but the first step is to redo
    assert.deepEqual(forgetPlaces(undone, ["a"], withoutPlaces, sameSettings).undone.map((s) => [s.photoId, s.at]), [["a", 4], ["b", 3]]);
  }
});

test("after a crop, a step made beside a hand spot loses only the spot: the steps still fit each other, and no later change merges into them", () => {
  const circle: Circle = [0.4, 0.5, 0.02];
  const spot = (amount: number, eyes = false): RetouchSettings =>
    ({ ...heal(amount), heal: { ...heal(amount).heal, hand: [circle] }, eyeBrilliance: { on: eyes, amount: 70 } });
  const clear = (amount: number, eyes: boolean): RetouchSettings => ({ ...spot(amount, eyes), heal: heal(amount).heal });
  const add = (h: History, before: RetouchSettings, after: RetouchSettings, key: string | null, at: number) => push(h, { photoId: "a", before, after, key, at });
  let h = push(EMPTY_HISTORY, { photoId: "b", before: heal(100), after: spot(100), key: null, at: 0 });
  h = add(h, clear(100, false), spot(100), null, 1);
  h = add(h, spot(100), spot(100, true), null, 2); // another tool, switched on beside the spot
  h = add(h, spot(100, true), spot(101, true), "heal.amount", 3); // an arrow press
  h = add(h, spot(101, true), clear(101, true), null, 4);
  const other = h.done[0]!;

  const all = forgetPlaces(h, ["a"], withoutPlaces, sameSettings);
  assert.equal(all.done[0], other, "another photo keeps its spots");
  assert.deepEqual(all.done.slice(1).map((s) => [s.before, s.after]), [
    [clear(100, false), clear(100, true)],
    [clear(100, true), clear(101, true)],
  ]);
  // An arrow press right after: the removed step stood between the two, and so did the crop.
  assert.deepEqual(add(all, clear(101, true), clear(102, true), "heal.amount", 5).done.slice(3).map((s) => [s.before, s.after]), [[clear(101, true), clear(102, true)]]);

  // The same with the two last steps taken back before the crop: they are still there to redo, in their order.
  const back = forgetPlaces(undo(undo(h).history).history, ["a"], withoutPlaces, sameSettings);
  assert.deepEqual([back.done.at(-1)!.after, back.undone.map((s) => [s.before, s.after])], [clear(100, true), [[clear(100, true), clear(101, true)]]]);
  assert.deepEqual(h.done.at(-1)!.before, spot(101, true), "the history given is never changed");
});

test("a photo is reframed once its new crop, turn or lens correction is applied: not while it is chosen, and not by light or colour", () => {
  const shown = (recipe: RawRecipeV2 | null, editing = false) =>
    [{ id: "a", raw: recipe && { recipe }, rawWorkspace: recipe ? { editing, hasApplied: true } : undefined }, { id: "b", raw: null }];
  const cropped: RawRecipeV2 = { ...DEFAULT_RECIPE_V2, geometry: { top: 25 } };
  const steps: [ReturnType<typeof shown>, string[]][] = [
    [shown(null), []], // the session opens
    [shown(DEFAULT_RECIPE_V2, true), []], // Light & colour is opened
    [shown(cropped, true), []], // the crop is being chosen
    [shown(cropped), ["a"]], // and applied
    [shown({ ...cropped, light: { ...cropped.light, exposure: 1 } }), []],
    [shown({ ...cropped, geometry: { top: 25, straighten: 2 } }), ["a"]],
    [shown({ ...cropped, geometry: { top: 25, straighten: 2 }, optics: { defringe: 10 } }), []], // only the colour of edges
    [shown({ ...cropped, geometry: { top: 25, straighten: 2 }, optics: { distortion: 10 } }), ["a"]],
    [shown(DEFAULT_RECIPE_V2, true), []], // Reset all, being looked at
    [shown({ ...cropped, geometry: { top: 25, straighten: 2 }, optics: { distortion: 10 } }), []], // left without applying
    [shown(null), ["a"]], // reset and applied: the photo is its file again
  ];
  let known: ReturnType<typeof reframed>["framings"] = new Map();
  for (const [photos, changed] of steps) {
    const now = reframed(known, photos);
    assert.deepEqual(now.changed, changed, JSON.stringify(photos[0]));
    known = now.framings;
  }
});

/** A photo of the session: in Camera RAW, in Retoucher, or no RAW at all. */
const inRaw = (id: string) => ({ id, rawWorkspace: { editing: true, hasApplied: true } });
const inRetoucher = (id: string) => ({ id, rawWorkspace: { editing: false, hasApplied: true } });
const jpeg = (id: string) => ({ id });

test("Undo and Redo take the step of the open photo, and open its photo first when it is another one", () => {
  const h = push(EMPTY_HISTORY, step(100, 120, null, 0, "a"));
  const photos = [inRetoucher("a"), jpeg("b")];
  const here = undoOrRedo(h, "undo", { photos, openId: "a", rawBusy: false });
  assert.deepEqual([here.open, here.step, amounts(here.history)], [null, h.done[0], { done: [], undone: [[100, 120]] }]);
  assert.deepEqual(undoOrRedo(here.history, "redo", { photos, openId: "a", rawBusy: false }), { open: null, history: h, step: h.done[0] });
  for (const openId of ["b", null]) {
    const there = undoOrRedo(h, "undo", { photos, openId, rawBusy: false });
    assert.deepEqual([there.open, there.step, amounts(there.history)], ["a", h.done[0], { done: [], undone: [[100, 120]] }], String(openId));
  }
  // Nothing to undo or redo, and a step whose photo has left the session: it goes, and changes nothing.
  assert.deepEqual(undoOrRedo(EMPTY_HISTORY, "undo", { photos, openId: "a", rawBusy: false }), { open: null, history: EMPTY_HISTORY, step: null });
  assert.deepEqual(undoOrRedo(h, "undo", { photos: [jpeg("b")], openId: "b", rawBusy: false }), { open: null, history: undo(h).history, step: null });
});

test("while the open photo is in Camera RAW, or a RAW step is on its way, Undo and Redo do nothing and use up no step", () => {
  const h = undo(push(push(EMPTY_HISTORY, step(100, 120, null, 0, "a")), step(120, 150, null, 1, "a"))).history; // one of each
  const nothing = { open: null, history: h, step: null };
  for (const way of ["undo", "redo"] as const) {
    assert.deepEqual(undoOrRedo(h, way, { photos: [inRaw("a"), jpeg("b")], openId: "a", rawBusy: false }), nothing, `${way}: its own step`);
    assert.deepEqual(undoOrRedo(h, way, { photos: [inRetoucher("a"), inRaw("b")], openId: "b", rawBusy: false }), nothing, `${way}: another photo's step`);
    assert.deepEqual(undoOrRedo(h, way, { photos: [inRetoucher("a")], openId: "a", rawBusy: true }), nothing, `${way}: a RAW step on its way`);
    assert.deepEqual(undoOrRedo(h, way, { photos: [inRetoucher("a")], openId: null, rawBusy: true }), nothing, `${way}: from the photos`);
  }
});

test("a step of a photo that is itself in Camera RAW only opens that photo: the step waits until it is back in Retoucher", () => {
  const h = push(EMPTY_HISTORY, step(100, 120, null, 0, "a"));
  assert.deepEqual(undoOrRedo(h, "undo", { photos: [inRaw("a"), jpeg("b")], openId: "b", rawBusy: false }), { open: "a", history: h, step: null });
});
