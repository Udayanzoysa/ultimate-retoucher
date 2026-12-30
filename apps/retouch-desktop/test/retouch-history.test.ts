import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_HISTORY, forget, push, redo, sameSettings, undo, undoOrRedo, type History, type Step } from "../src/renderer/retouch-history.ts";
import { DEFAULT_RETOUCH, type RetouchSettings } from "../src/shared/retouch.ts";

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
