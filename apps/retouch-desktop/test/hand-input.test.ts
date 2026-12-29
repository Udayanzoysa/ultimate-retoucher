import assert from "node:assert/strict";
import { test } from "node:test";
import {
  brushRadius, circleRadius, claims, cursorSize, HAND_TOOL, isDrag, isShowChangesKey, maskPoint, paintedOn, pixelUnder,
  planMask, showModeOf, sizeKey, spaceShowsBefore, stepSize, StrokeQueue, takenBack, withCircle, withoutCircle, type KeyLike, type MaskData,
  type Paint, type StrokeJob,
} from "../src/renderer/hand-input.ts";
import { EMPTY_HISTORY, push, redo, undo, type History } from "../src/renderer/retouch-history.ts";
import { START_SIZES } from "../src/renderer/marks.ts";
import { DEFAULT_RETOUCH, FABRIC_MARKS, HAND_SPOTS, type Circle, type RetouchSettings } from "../src/shared/retouch.ts";
import type { Result } from "../src/shared/contract.ts";

const settings = (): RetouchSettings => structuredClone(DEFAULT_RETOUCH);
const key = (over: Partial<KeyLike>): KeyLike => ({ key: "", code: "", ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...over });

test("a press is a click until it has moved 4 screen pixels from where it began", () => {
  const from = { x: 100, y: 100 };
  assert.equal(isDrag(from, { x: 100, y: 100 }), false);
  assert.equal(isDrag(from, { x: 103.9, y: 100 }), false);
  assert.equal(isDrag(from, { x: 102, y: 103 }), false); // 3.6 px
  assert.equal(isDrag(from, { x: 104, y: 100 }), true);
  assert.equal(isDrag(from, { x: 97, y: 97 }), true); // 4.2 px
});

test("pixelUnder gives the screen-copy pixel under the pointer, through any zoom and pan", () => {
  // A 400 × 200 screen copy shown 200 × 100 CSS pixels at (100, 50).
  const box = { left: 100, top: 50, width: 200, height: 100 };
  assert.deepEqual(pixelUnder(100, 50, box, 400, 200), [0, 0]);
  assert.deepEqual(pixelUnder(200, 100, box, 400, 200), [200, 100]);
  assert.deepEqual(pixelUnder(299.99, 149.99, box, 400, 200), [399, 199]);
  // The far edges themselves are still on the photo: the last pixel.
  assert.deepEqual(pixelUnder(300, 150, box, 400, 200), [399, 199]);
  // Zoomed in to 4 CSS px per pixel and panned so the photo starts far off to the left and top.
  const zoomed = { left: -1000, top: -300, width: 1600, height: 800 };
  assert.deepEqual(pixelUnder(0, 0, zoomed, 400, 200), [250, 75]);
  assert.deepEqual(pixelUnder(599, 499, zoomed, 400, 200), [399, 199]);
});

test("pixelUnder is null outside the photo or for an empty box", () => {
  const box = { left: 100, top: 50, width: 200, height: 100 };
  assert.equal(pixelUnder(99.5, 60, box, 400, 200), null);
  assert.equal(pixelUnder(150, 150.5, box, 400, 200), null);
  assert.equal(pixelUnder(301, 60, box, 400, 200), null);
  assert.equal(pixelUnder(120, 60, { left: 0, top: 0, width: 0, height: 0 }, 400, 200), null);
  assert.equal(pixelUnder(Number.NaN, 60, box, 400, 200), null);
});

test("maskPoint gives continuous mask coordinates, also off the photo (a dab there may still reach it)", () => {
  const box = { left: 100, top: 50, width: 200, height: 100 };
  assert.deepEqual(maskPoint(100, 50, box, 400, 200), [0, 0]);
  assert.deepEqual(maskPoint(150.25, 75, box, 400, 200), [100.5, 50]);
  assert.deepEqual(maskPoint(90, 40, box, 400, 200), [-20, -20]);
});

test("brushRadius is half the Size in screen pixels, in mask pixels", () => {
  // 2 mask pixels per CSS pixel: a 60 px brush is 60 mask pixels across its radius × 2.
  assert.equal(brushRadius(60, 200, 400), 60);
  // Zoomed in: 4 CSS px per mask pixel, so a finer brush.
  assert.equal(brushRadius(60, 1600, 400), 7.5);
});

test("HAND_TOOL names the tool each hand mode belongs to", () => {
  assert.deepEqual(HAND_TOOL, { heal: "heal", brush: "volume", erase: "volume", fabric: "fabric" });
});

test("circleRadius gives a spot or mark radius as a fraction, from the size or the starting size", () => {
  assert.equal(circleRadius("heal", START_SIZES, 4000, 3000), 0.006); // 18 px of 3000
  assert.equal(circleRadius("heal", { ...START_SIZES, spot: 50 }, 4000, 3000), 0.01667);
  assert.equal(circleRadius("fabric", START_SIZES, 4000, 3000), 0.01); // 30 px of 3000
  assert.equal(circleRadius("fabric", { ...START_SIZES, mark: 150 }, 4000, 3000), 0.05);
});

test("cursorSize is the circle's diameter in CSS pixels on the photo as shown", () => {
  // Shown 1000 × 750 CSS px: a 0.006 radius is 4.5 px, so 9 across.
  assert.ok(Math.abs(cursorSize("heal", START_SIZES, 4000, 3000, 1000, 750) - 9) < 1e-9);
  assert.ok(Math.abs(cursorSize("fabric", START_SIZES, 4000, 3000, 1000, 750) - 15) < 1e-9);
  assert.equal(cursorSize("brush", START_SIZES, 4000, 3000, 1000, 750), 60);
  assert.equal(cursorSize("erase", { ...START_SIZES, brush: 12 }, 4000, 3000, 1000, 750), 12);
});

test("[ and ] change the current mode's size by 15%, by at least one pixel, within its range", () => {
  // Spots on a 4000 × 3000 photo: 2..120 px, starting at 18.
  assert.equal(stepSize("heal", START_SIZES, 4000, 3000, "larger").spot, 21);
  assert.equal(stepSize("heal", START_SIZES, 4000, 3000, "smaller").spot, 16);
  assert.equal(stepSize("heal", { ...START_SIZES, spot: 2 }, 4000, 3000, "larger").spot, 3);
  assert.equal(stepSize("heal", { ...START_SIZES, spot: 2 }, 4000, 3000, "smaller").spot, 2);
  assert.equal(stepSize("heal", { ...START_SIZES, spot: 120 }, 4000, 3000, "larger").spot, 120);
  // Marks: 6..150 px, starting at 30.
  assert.equal(stepSize("fabric", START_SIZES, 4000, 3000, "larger").mark, 35);
  assert.equal(stepSize("fabric", START_SIZES, 4000, 3000, "smaller").mark, 26);
  // The brush (Brush and Erase share it): 2..400 screen px.
  assert.equal(stepSize("brush", START_SIZES, 4000, 3000, "larger").brush, 69);
  assert.equal(stepSize("erase", START_SIZES, 4000, 3000, "smaller").brush, 52);
  assert.equal(stepSize("brush", { ...START_SIZES, brush: 3 }, 4000, 3000, "smaller").brush, 2);
  assert.equal(stepSize("erase", { ...START_SIZES, brush: 400 }, 4000, 3000, "larger").brush, 400);
  // Only the mode's own size changes.
  const after = stepSize("brush", START_SIZES, 4000, 3000, "larger");
  assert.deepEqual({ ...after, brush: 60 }, START_SIZES);
});

test("withCircle adds a rounded spot or mark and leaves the input alone", () => {
  const before = settings();
  const healed = withCircle(before, "heal", 0.1234567, 0.5, 0.006);
  assert.deepEqual(healed?.heal.hand, [[0.12346, 0.5, 0.006]]);
  assert.deepEqual(before.heal.hand, []);
  const marked = withCircle(before, "fabric", 1, 0, 0.01);
  assert.deepEqual(marked?.fabric.marks, [[1, 0, 0.01]]);
  assert.deepEqual(marked?.heal, before.heal);
});

test("withCircle is null at 500 spots and at 64 marks", () => {
  const full = settings();
  full.heal.hand = Array.from({ length: HAND_SPOTS }, (): Circle => [0.5, 0.5, 0.01]);
  full.fabric.marks = Array.from({ length: FABRIC_MARKS }, (): Circle => [0.5, 0.5, 0.01]);
  assert.equal(withCircle(full, "heal", 0.1, 0.1, 0.01), null);
  assert.equal(withCircle(full, "fabric", 0.1, 0.1, 0.01), null);
});

test("withoutCircle removes the nearest circle under the point, or is null when none is there", () => {
  const before = settings();
  before.heal.hand = [[0.5, 0.5, 0.05], [0.52, 0.5, 0.05], [0.1, 0.1, 0.01]];
  const after = withoutCircle(before, "heal", 0.515, 0.5, 101, 101);
  assert.deepEqual(after?.heal.hand, [[0.5, 0.5, 0.05], [0.1, 0.1, 0.01]]);
  assert.equal(before.heal.hand.length, 3);
  assert.equal(withoutCircle(before, "heal", 0.9, 0.9, 101, 101), null);
  assert.equal(withoutCircle(before, "fabric", 0.5, 0.5, 101, 101), null);
});

test("sizeKey reads [ and ], also by their place on a layout without them", () => {
  assert.equal(sizeKey(key({ key: "[", code: "BracketLeft" })), "smaller");
  assert.equal(sizeKey(key({ key: "]", code: "BracketRight" })), "larger");
  // A layout that types [ with AltGr (Ctrl + Alt on Windows).
  assert.equal(sizeKey(key({ key: "[", code: "Digit8", ctrlKey: true, altKey: true })), "smaller");
  // A layout whose bracket keys type letters.
  assert.equal(sizeKey(key({ key: "х", code: "BracketLeft" })), "smaller");
  assert.equal(sizeKey(key({ key: "ъ", code: "BracketRight" })), "larger");
  assert.equal(sizeKey(key({ key: "х", code: "BracketLeft", ctrlKey: true })), null);
  assert.equal(sizeKey(key({ key: "[", code: "BracketLeft", metaKey: true })), null);
  assert.equal(sizeKey(key({ key: "a", code: "KeyA" })), null);
});

test("the Show changes key is C alone, also by its place on a layout without Latin letters", () => {
  assert.equal(isShowChangesKey(key({ key: "c", code: "KeyC" })), true);
  assert.equal(isShowChangesKey(key({ key: "с", code: "KeyC" })), true);
  assert.equal(isShowChangesKey(key({ key: "C", code: "KeyC", shiftKey: true })), false);
  assert.equal(isShowChangesKey(key({ key: "c", code: "KeyC", ctrlKey: true })), false);
  assert.equal(isShowChangesKey(key({ key: "c", code: "KeyC", metaKey: true })), false);
  assert.equal(isShowChangesKey(key({ key: "c", code: "KeyC", altKey: true })), false);
  assert.equal(isShowChangesKey(key({ key: "b", code: "KeyB" })), false);
});

test("held Space shows Before, except where text is typed, and on a control Space presses unless a hand mode is on", () => {
  assert.equal(spaceShowsBefore("other", false), true, "a slider, the photo, nothing focused");
  assert.equal(spaceShowsBefore("presses", false), false, "a button keeps its Space without a hand mode");
  assert.equal(spaceShowsBefore("presses", true), true,
    "in a hand mode the mouse works on the photo: the tool's name, its switch or a mode button clicked last doesn't take Space");
  assert.equal(spaceShowsBefore("types", false), false);
  assert.equal(spaceShowsBefore("types", true), false, "typed text keeps its Space");
});

test("showModeOf tints the expanded tool (all when none is), and darkens painted areas in Brush and Erase", () => {
  assert.equal(showModeOf(false, "volume", "erase"), null);
  assert.deepEqual(showModeOf(true, null, null), { tool: null, brush: false });
  assert.deepEqual(showModeOf(true, "heal", "heal"), { tool: "heal", brush: false });
  assert.deepEqual(showModeOf(true, "volume", "erase"), { tool: "volume", brush: true });
  assert.deepEqual(showModeOf(true, "volume", "brush"), { tool: "volume", brush: true });
  assert.deepEqual(showModeOf(true, "fabric", "fabric"), { tool: "fabric", brush: false });
});

// ------------------------------------------------------------------ StrokeQueue

const mask = (value: number): MaskData => ({ width: 2, height: 1, data: new Uint8Array([value, value]) });
const job = (photoId: string, from: number | null, to: number): Omit<StrokeJob, "id"> => ({ photoId, from: from === null ? null : mask(from), mask: mask(to) });
/** A save that answers only when the test says so. */
function controlledSave() {
  const calls: { photoId: string; value: number; answer: (result: Result<string | null>) => void }[] = [];
  const save = (photoId: string, m: MaskData) => new Promise<Result<string | null>>((answer) => {
    calls.push({ photoId, value: m.data[0]!, answer });
  });
  return { calls, save };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("StrokeQueue saves strokes one after another, in order, and reports each name", async () => {
  const { calls, save } = controlledSave();
  const done: string[] = [];
  const queue = new StrokeQueue(save, (j, outcome) => done.push(`${j.mask.data[0]} ${outcome.ok ? outcome.name : "failed"}`));
  queue.add(job("p", null, 10));
  queue.add(job("p", 10, 20));
  await tick();
  assert.equal(calls.length, 1, "the second stroke waits for the first");
  calls[0]!.answer({ ok: true, value: "aaaaaaaaaaaaaaaa" });
  await tick();
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.value, 20);
  calls[1]!.answer({ ok: true, value: null });
  await tick();
  assert.deepEqual(done, ["10 aaaaaaaaaaaaaaaa", "20 null"]);
});

test("StrokeQueue: a failed save is reported once and the strokes painted on it are never saved", async () => {
  const { calls, save } = controlledSave();
  const done: string[] = [];
  const queue = new StrokeQueue(save, (j, outcome) => done.push(`${j.mask.data[0]} ${outcome.ok ? outcome.name : "failed"}`));
  queue.add(job("p", null, 10));
  queue.add(job("p", 10, 20));
  await tick();
  calls[0]!.answer({ ok: false, code: "io", message: "disk full" });
  await tick();
  await tick();
  assert.equal(calls.length, 1, "the stroke painted on the failed one is dropped");
  assert.deepEqual(done, ["10 failed"]);
  // A new stroke after the failure is saved as usual.
  queue.add(job("p", null, 30));
  await tick();
  assert.equal(calls.length, 2);
  calls[1]!.answer({ ok: true, value: "bbbbbbbbbbbbbbbb" });
  await tick();
  assert.deepEqual(done, ["10 failed", "30 bbbbbbbbbbbbbbbb"]);
});

test("StrokeQueue: a save that throws is a failure", async () => {
  const done: string[] = [];
  const queue = new StrokeQueue(() => Promise.reject(new Error("gone")), (_j, outcome) => done.push(outcome.ok ? "ok" : "failed"));
  queue.add(job("p", null, 10));
  await tick();
  await tick();
  assert.deepEqual(done, ["failed"]);
});

test("StrokeQueue.drop forgets one photo's strokes: the save in flight is not reported, the queued ones are not saved", async () => {
  const { calls, save } = controlledSave();
  const done: string[] = [];
  const queue = new StrokeQueue(save, (j, outcome) => done.push(`${j.photoId} ${j.mask.data[0]} ${outcome.ok ? outcome.name : "failed"}`));
  queue.add(job("p", null, 10));
  queue.add(job("p", 10, 20));
  queue.add(job("q", null, 40));
  await tick();
  queue.drop("p");
  calls[0]!.answer({ ok: true, value: "aaaaaaaaaaaaaaaa" });
  await tick();
  await tick();
  assert.deepEqual(calls.map((c) => `${c.photoId} ${c.value}`), ["p 10", "q 40"], "p's queued stroke is not saved; q's is");
  calls[1]!.answer({ ok: true, value: "cccccccccccccccc" });
  await tick();
  assert.deepEqual(done, ["q 40 cccccccccccccccc"]);
});

test("StrokeQueue gives each stroke an id and keeps the strokes still to be saved, per photo, in order", async () => {
  const { calls, save } = controlledSave();
  const queue = new StrokeQueue(save, () => undefined);
  const first = queue.add(job("p", null, 10));
  const second = queue.add(job("p", 10, 20));
  const other = queue.add(job("q", null, 40));
  assert.ok(first.id < second.id && second.id < other.id, "ids grow");
  assert.equal(queue.pending(), 3);
  assert.equal(queue.pending("p"), 2);
  assert.deepEqual(queue.queued("p").map((j) => j.id), [first.id, second.id]);
  await tick();
  calls[0]!.answer({ ok: true, value: "aaaaaaaaaaaaaaaa" });
  await tick();
  assert.deepEqual(queue.queued("p").map((j) => j.id), [second.id], "a saved stroke is no longer queued");
  queue.drop("p");
  assert.equal(queue.pending("p"), 0, "dropped strokes are no longer queued");
  assert.equal(queue.pending(), 1);
});

test("StrokeQueue: listeners hear each outcome before the owner's done, until they stop listening", async () => {
  const { calls, save } = controlledSave();
  const heard: string[] = [];
  const queue = new StrokeQueue(save, (j) => heard.push(`done ${j.mask.data[0]}`));
  const stop = queue.listen((j) => heard.push(`canvas ${j.mask.data[0]}`));
  queue.add(job("p", null, 10));
  await tick();
  calls[0]!.answer({ ok: true, value: null });
  await tick();
  stop();
  queue.add(job("p", 10, 20));
  await tick();
  calls[1]!.answer({ ok: true, value: null });
  await tick();
  assert.deepEqual(heard, ["canvas 10", "done 10", "done 20"]);
});

test("StrokeQueue.whenIdle runs at once with nothing to save, else after the last save is reported, in order", async () => {
  const { calls, save } = controlledSave();
  const ran: string[] = [];
  const queue = new StrokeQueue(save, (j) => ran.push(`done ${j.mask.data[0]}`));
  queue.whenIdle(() => ran.push("now"));
  assert.deepEqual(ran, ["now"]);
  queue.add(job("p", null, 10));
  queue.add(job("p", 10, 20));
  queue.whenIdle(() => ran.push("first"));
  queue.whenIdle(() => ran.push("second"));
  await tick();
  calls[0]!.answer({ ok: true, value: null });
  await tick();
  assert.deepEqual(ran, ["now", "done 10"], "still waiting for the second stroke");
  calls[1]!.answer({ ok: true, value: null });
  await tick();
  assert.deepEqual(ran, ["now", "done 10", "done 20", "first", "second"]);
});

test("StrokeQueue.whenIdle: a failed save, or strokes dropped for a mask from elsewhere, cancel what waits for them", async () => {
  const { calls, save } = controlledSave();
  const ran: string[] = [];
  const queue = new StrokeQueue(save, () => undefined);
  queue.add(job("p", null, 10));
  queue.whenIdle(() => ran.push("after the failure"));
  await tick();
  calls[0]!.answer({ ok: false, code: "io", message: "disk full" });
  await tick();
  assert.equal(ran.length, 0, "the failure took the stroke back already: the Undo waiting for it is not done");
  queue.add(job("p", null, 20));
  queue.whenIdle(() => ran.push("after the drop"));
  await tick();
  queue.drop("p"); // while its save is in flight
  calls[1]!.answer({ ok: true, value: null });
  await tick();
  assert.equal(ran.length, 0, "the drop cancelled it");
  queue.whenIdle(() => ran.push("later"));
  assert.deepEqual(ran, ["later"], "nothing waits any more: a new Undo runs at once");
});

/**
 * The session view in small: a saved stroke becomes an Undo step naming its mask, and Undo and Redo wait for the
 * strokes still being saved (`whenIdle`), as `goBack` does.
 */
function sessionModel(first: RetouchSettings) {
  const { calls, save } = controlledSave();
  let now = first;
  let history: History = EMPTY_HISTORY;
  const change = (after: RetouchSettings) => {
    history = push(history, { photoId: "p", before: now, after, key: null, at: 0 });
    now = after;
  };
  const queue = new StrokeQueue(save, (_j, outcome) => {
    if (outcome.ok) change({ ...now, volume: { ...now.volume, mask: outcome.name } });
  });
  const goBack = (way: "undo" | "redo") => queue.whenIdle(() => {
    const { history: next, step } = (way === "undo" ? undo : redo)(history);
    history = next;
    if (step) now = way === "undo" ? step.before : step.after;
  });
  return { calls, queue, change, goBack, settings: () => now, history: () => history };
}
const volumeOn = (): RetouchSettings => ({ ...settings(), volume: { ...settings().volume, on: true } });

test("Undo pressed while a stroke is being saved waits for it, then takes back that stroke alone (review case a)", async () => {
  const m = sessionModel(volumeOn());
  m.queue.add(job("p", null, 10));
  await tick();
  m.calls[0]!.answer({ ok: true, value: "aaaaaaaaaaaaaaaa" });
  await tick();
  m.queue.add(job("p", 10, 20));
  await tick();
  m.goBack("undo");
  assert.equal(m.settings().volume.mask, "aaaaaaaaaaaaaaaa", "the Undo waits while the second stroke is being saved");
  assert.equal(m.history().done.length, 1);
  m.calls[1]!.answer({ ok: true, value: "bbbbbbbbbbbbbbbb" });
  await tick();
  assert.equal(m.settings().volume.mask, "aaaaaaaaaaaaaaaa", "the second stroke is taken back, the first stays");
  assert.equal(m.history().done.length, 1);
  assert.equal(m.history().undone.length, 1);
  m.goBack("redo");
  assert.equal(m.settings().volume.mask, "bbbbbbbbbbbbbbbb", "Redo brings the second stroke back");
  m.goBack("undo");
  m.goBack("undo");
  assert.equal(m.settings().volume.mask, null, "each stroke is one Undo");
});

test("Undo pressed while a stroke is being saved, after a click: the stroke is taken back, the click stays, Redo works (review case b)", async () => {
  const m = sessionModel(volumeOn());
  m.change(withCircle(m.settings(), "heal", 0.5, 0.5, 0.01)!);
  m.queue.add(job("p", null, 10));
  await tick();
  m.goBack("undo");
  assert.equal(m.settings().heal.hand.length, 1, "the Undo waits: the click is not taken back meanwhile");
  m.calls[0]!.answer({ ok: true, value: "aaaaaaaaaaaaaaaa" });
  await tick();
  assert.equal(m.settings().volume.mask, null, "the stroke is taken back");
  assert.equal(m.settings().heal.hand.length, 1, "the click stays");
  m.goBack("redo");
  assert.equal(m.settings().volume.mask, "aaaaaaaaaaaaaaaa", "the stroke can be redone");
  m.goBack("undo");
  m.goBack("undo");
  assert.equal(m.settings().heal.hand.length, 0, "then the click is undone by its own Undo");
});

// ------------------------------------------------------------------ what the drawer shows (lineage)

const paint = (photoId: string, m: MaskData | null, strokes: number[], loading = false): Paint => ({ photoId, mask: m, loading, strokes });

test("claims: a saved stroke names the drawer's mask only when the drawer shows that stroke or one painted on it", () => {
  const queue = new StrokeQueue(() => new Promise(() => undefined), () => undefined);
  const s1 = queue.add(job("A", null, 10));
  const s2 = queue.add(job("A", 10, 20));
  const shown = paintedOn(paintedOn(paint("A", null, []), s1), s2);
  assert.deepEqual(shown, paint("A", s2.mask, [s1.id, s2.id]), "each stroke paints on the one before");
  assert.equal(claims(shown, s1), true, "a stroke with one painted on it");
  assert.equal(claims(shown, s2), true);
  assert.equal(claims(paint("A", null, []), s1), false, "a mask loaded from the settings does not show the stroke");
  assert.equal(claims(paint("A", s2.mask, [s1.id, s2.id], true), s1), false, "nor does a drawer still loading");
  assert.equal(claims(paint("B", s2.mask, [s1.id, s2.id]), s1), false, "nor another photo");
  assert.equal(claims(null, s1), false);
});

test("takenBack: a failed stroke and those painted on it go back to its `from`; nothing when the drawer shows something else", () => {
  const queue = new StrokeQueue(() => new Promise(() => undefined), () => undefined);
  const s0 = queue.add(job("A", null, 5));
  const s1 = queue.add(job("A", 5, 10));
  const s2 = queue.add(job("A", 10, 20));
  const shown = paint("A", s2.mask, [s0.id, s1.id, s2.id]);
  assert.deepEqual(takenBack(shown, s1), paint("A", s1.from, [s0.id]));
  assert.deepEqual(takenBack(shown, s2), paint("A", s2.from, [s0.id, s1.id]));
  assert.equal(takenBack(paint("A", mask(99), []), s1), null, "the drawer shows a mask from elsewhere: nothing to take back");
});

test("planMask: coming back to a photo whose strokes are still being saved shows the newest of them, and the save then claims (review Important 2)", () => {
  const queue = new StrokeQueue(() => new Promise(() => undefined), () => undefined);
  const s1 = queue.add(job("A", null, 10));
  const s2 = queue.add(job("A", 10, 20));
  queue.add(job("B", null, 40));
  // The drawer stood for B; A's settings still name no mask (its strokes are not saved yet).
  const plan = planMask({ photoId: "B", name: null, round: 1 }, "A", null, 1, queue.queued("A"));
  assert.deepEqual(plan, { kind: "show", drop: false, paint: paint("A", s2.mask, [s1.id, s2.id]) });
  assert.ok(plan.kind === "show");
  assert.equal(claims(plan.paint, s1), true, "the first save may name the mask: the drawer shows it, with the second on it");
  assert.equal(claims(plan.paint, s2), true);
  // A new stroke paints on the newest queued one.
  const s3 = queue.add({ photoId: "A", from: plan.paint.mask, mask: mask(30) });
  assert.deepEqual(paintedOn(plan.paint, s3).strokes, [s1.id, s2.id, s3.id]);
  // Nothing queued: the settings' mask is loaded, as it is when the photo opens.
  assert.deepEqual(planMask({ photoId: "B", name: null, round: 1 }, "A", "aaaaaaaaaaaaaaaa", 1, []), { kind: "load", drop: false });
  assert.deepEqual(planMask(null, "A", null, 1, []), { kind: "load", drop: false });
});

test("planMask keeps what the drawer stands for, drops the strokes for a name from elsewhere, and reloads for a new drawer", () => {
  const queue = new StrokeQueue(() => new Promise(() => undefined), () => undefined);
  const s1 = queue.add(job("A", null, 10));
  const held = { photoId: "A", name: "aaaaaaaaaaaaaaaa", round: 1 };
  assert.deepEqual(planMask(held, "A", "aaaaaaaaaaaaaaaa", 1, queue.queued("A")), { kind: "keep" });
  assert.deepEqual(planMask(held, "A", null, 1, queue.queued("A")), { kind: "load", drop: true },
    "Undo, Redo, ↺ All or a refused change: the queued strokes are dropped and the name is loaded");
  assert.deepEqual(planMask(held, "A", "aaaaaaaaaaaaaaaa", 2, []), { kind: "load", drop: false }, "a new drawer loads the name again");
  assert.deepEqual(planMask(held, "A", "aaaaaaaaaaaaaaaa", 2, queue.queued("A")),
    { kind: "show", drop: false, paint: paint("A", s1.mask, [s1.id]) }, "or shows the strokes still being saved");
});
