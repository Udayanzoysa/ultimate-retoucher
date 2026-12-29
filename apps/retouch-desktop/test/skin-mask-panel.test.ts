import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChangeData, Result, SkinMaskStatus } from "../src/shared/contract.ts";
import { DEFAULT_SKIN_MASK, SKIN_WORDS, type SkinMaskSettings } from "../src/shared/skin-mask.ts";
import {
  answerFor, canSave, focusBack, heard, NO_SAVES, savedLine, settingsShown, skinDrawing, skinLine, viewOf, withoutLine, withSave,
  type SkinAnswer, type SkinFound, type SkinMaps,
} from "../src/renderer/skin-state.ts";

const FAILED = "Couldn’t prepare this tool.";
const NO_FACE = "No face found in this photo.";
const map = (channels: number): ChangeData => ({ width: 2, height: 1, channels, data: new ArrayBuffer(2 * channels * 2) });
const maps: SkinMaps = { score: map(4), cut: map(1) };
const A = { id: "a", screenUrl: "retouch://media/screen/a?v=1" };
const B = { id: "b", screenUrl: "retouch://media/screen/b?v=1" };
const asked = (photo: { id: string; screenUrl: string | null }) => ({ photoId: photo.id, screenUrl: photo.screenUrl });
const finding: SkinAnswer = { ...asked(A), found: { state: "finding" } };
const ready: SkinAnswer = { ...asked(A), found: { state: "ready", maps } };
const readyStatus: SkinMaskStatus = { photoId: "a", state: "ready", width: 2, height: 1 };

// ---------------------------------------------------------------- the status line and Save

test("the status gives the status line and whether Save is enabled, in the exact words", () => {
  const cases: [SkinFound, string | null, boolean, boolean][] = [
    [{ state: "finding" }, "Finding skin…", false, false],
    [{ state: "ready", maps }, null, false, true],
    [{ state: "none", message: NO_FACE }, NO_FACE, false, false],
    [{ state: "failed", message: FAILED }, FAILED, true, false],
  ];
  for (const [found, text, problem, saves] of cases) {
    assert.deepEqual(skinLine(found, null), text === null ? null : { text, problem }, found.state);
    assert.equal(canSave(found, null), saves, found.state);
    assert.equal(canSave(found, { text: SKIN_WORDS.saved, problem: false }), saves, `${found.state} after a save`);
    assert.equal(canSave(found, "saving"), false, `${found.state} while the photo's mask is being saved`);
  }
});

test("each answer of the main process gives its state", () => {
  assert.equal(heard(finding, asked(A), { photoId: "a", state: "working" }, null), finding); // the photo is still being read
  assert.deepEqual(heard(finding, asked(A), readyStatus, maps), ready);
  assert.deepEqual(heard(finding, asked(A), { photoId: "a", state: "none", message: NO_FACE }, null)!.found, { state: "none", message: NO_FACE });
  assert.deepEqual(heard(finding, asked(A), { photoId: "a", state: "failed", message: FAILED }, null)!.found, { state: "failed", message: FAILED });
  // The skin was found, but a map could not be read.
  assert.deepEqual(heard(finding, asked(A), readyStatus, null)!.found, { state: "failed", message: FAILED });
});

test("a stale answer, or one for another photo or another screen copy, leaves the state unchanged", () => {
  const none = (photoId: string): SkinMaskStatus => ({ photoId, state: "none", message: NO_FACE });
  for (const now of [finding, ready]) {
    assert.equal(heard(now, asked(A), { photoId: "a", state: "stale" }, null), now);
    assert.equal(heard(now, asked(B), none("b"), null), now, "asked for another photo");
    assert.equal(heard(now, asked(A), none("b"), null), now, "an answer about another photo");
    assert.equal(heard(now, { photoId: "a", screenUrl: "retouch://media/screen/a?v=0" }, readyStatus, maps), now, "an older screen copy");
    assert.equal(heard(now, { photoId: "a", screenUrl: null }, readyStatus, maps), now);
  }
  assert.equal(heard(null, asked(A), readyStatus, maps), null, "the section has closed");
});

test("the state belongs to one photo and its screen copy; for any other the skin is still being found", () => {
  assert.equal(answerFor(ready, A), ready.found);
  assert.deepEqual(answerFor(ready, B), { state: "finding" });
  assert.deepEqual(answerFor(ready, { ...A, screenUrl: null }), { state: "finding" });
  assert.deepEqual(answerFor(ready, { ...A, screenUrl: "retouch://media/screen/a?v=2" }), { state: "finding" });
  assert.deepEqual(answerFor(null, A), { state: "finding" });
});

// ---------------------------------------------------------------- what the photo shows

const settings: SkinMaskSettings = { coverage: "all", sensitivity: 60, edgeRefine: true };

test("the view follows the look and the settings", () => {
  assert.deepEqual(viewOf(settings, "overlay"), { look: "overlay", channel: 3, sensitivity: 60 });
  assert.deepEqual(viewOf({ coverage: "face", sensitivity: 0, edgeRefine: false }, "mask"), { look: "mask", channel: 0, sensitivity: 0 });
});

test("the maps are drawn only over their own photo's screen copy; no face draws the view without maps", () => {
  const view = viewOf(settings, "overlay");
  const base = { url: A.screenUrl, ok: true };
  assert.deepEqual(skinDrawing({ answer: ready, view }, A, base), { maps, view });
  const none: SkinAnswer = { ...asked(A), found: { state: "none", message: NO_FACE } };
  assert.deepEqual(skinDrawing({ answer: none, view }, A, base), { maps: null, view });
  // The section is closed, or the skin is not found yet, or it failed: the photo itself.
  assert.equal(skinDrawing(null, A, base), null);
  assert.equal(skinDrawing({ answer: null, view }, A, base), null);
  assert.equal(skinDrawing({ answer: finding, view }, A, base), null);
  assert.equal(skinDrawing({ answer: { ...asked(A), found: { state: "failed", message: FAILED } }, view }, A, base), null);
  // Another photo, or a base that is not the photo's current screen copy.
  assert.equal(skinDrawing({ answer: ready, view }, B, { url: B.screenUrl, ok: true }), null, "late maps of A over B");
  assert.equal(skinDrawing({ answer: ready, view }, B, base), null, "A's base while B is shown");
  assert.equal(skinDrawing({ answer: ready, view }, A, { url: B.screenUrl, ok: true }), null, "B's base while A is shown again");
  assert.equal(skinDrawing({ answer: ready, view }, { ...A, screenUrl: "retouch://media/screen/a?v=2" }, base), null, "a new screen copy");
  assert.equal(skinDrawing({ answer: ready, view }, A, null), null);
  assert.equal(skinDrawing({ answer: ready, view }, A, { ...base, ok: false }), null);
  const unread = { id: "a", screenUrl: null };
  assert.equal(skinDrawing({ answer: { ...ready, screenUrl: null }, view }, unread, { url: "", ok: true }), null);
});

// ---------------------------------------------------------------- the settings on screen, and a save's line

test("the settings on screen are the newest move of this photo, else what is saved with it", () => {
  const photo = { id: "a", skinMask: DEFAULT_SKIN_MASK };
  assert.equal(settingsShown(null, photo), DEFAULT_SKIN_MASK);
  assert.equal(settingsShown({ photoId: "a", settings }, photo), settings);
  assert.equal(settingsShown({ photoId: "b", settings }, photo), DEFAULT_SKIN_MASK);
});

test("a finished save says so, a failed one gives its reason, a cancelled dialog says nothing", () => {
  const line = (value: { saved: string } | { cancelled: true } | { error: string }) => savedLine({ ok: true, value });
  assert.deepEqual(line({ saved: "C:/x/a_SkinMask.png" }), { text: "Mask saved.", problem: false });
  assert.deepEqual(line({ error: "There isn’t enough free space." }), { text: "Couldn’t save the mask: There isn’t enough free space.", problem: true });
  assert.equal(line({ cancelled: true }), null);
  const lost: Result<never> = { ok: false, code: "unexpected", message: "Something went wrong. Please try again." };
  assert.deepEqual(savedLine(lost), { text: "Couldn’t save the mask: Something went wrong. Please try again.", problem: true });
});

test("a save's line shows while the skin is ready; where the skin stands goes first", () => {
  const saved = { text: SKIN_WORDS.saved, problem: false };
  assert.deepEqual(skinLine({ state: "ready", maps }, saved), saved);
  assert.deepEqual(skinLine({ state: "finding" }, saved), { text: "Finding skin…", problem: false });
  assert.deepEqual(skinLine({ state: "none", message: NO_FACE }, saved), { text: NO_FACE, problem: false });
  assert.deepEqual(skinLine(null, saved), saved, "the section is closed");
  assert.equal(skinLine(null, null), null);
});

test("while a photo's mask is being saved its line says so", () => {
  const line = { text: "Saving mask…", problem: false };
  assert.deepEqual(skinLine({ state: "ready", maps }, "saving"), line);
  assert.deepEqual(skinLine(null, "saving"), line, "the section is closed");
  assert.deepEqual(skinLine({ state: "finding" }, "saving"), { text: "Finding skin…", problem: false });
});

test("a save belongs to its photo: nothing done on another photo clears its line or keeps the other from being saved", () => {
  const failed = savedLine({ ok: true, value: { error: "The disk is full." } })!;
  let saves = withSave(NO_SAVES, "a", "saving");
  assert.equal(canSave({ state: "ready", maps }, saves.get("b") ?? null), true, "B can be saved while A is");
  saves = withSave(saves, "a", failed); // A's save fails while B is open
  saves = withoutLine(saves, "b"); // a control moves on B
  assert.deepEqual(saves.get("a"), failed);
  saves = withSave(withSave(saves, "b", "saving"), "b", null); // B's dialog is cancelled
  assert.equal(saves.has("b"), false);
  assert.deepEqual(saves.get("a"), failed);
  saves = withoutLine(saves, "a"); // back on A, a control moves
  assert.equal(saves.has("a"), false);
});

test("a move takes the photo's line away, never a save that still runs; nothing to take away changes nothing", () => {
  const saving = withSave(NO_SAVES, "a", "saving");
  assert.equal(withoutLine(saving, "a"), saving);
  assert.equal(withoutLine(saving, "b"), saving);
  assert.equal(withoutLine(NO_SAVES, "a"), NO_SAVES);
  withSave(saving, "a", { text: SKIN_WORDS.saved, problem: false });
  assert.equal(saving.get("a"), "saving", "a state is never changed in place");
  assert.equal(NO_SAVES.size, 0);
});

test("Save gets the keyboard focus back only on the photo whose save had it, once that save is over and focus went nowhere", () => {
  // The focus was on A's Save when its save began.
  assert.equal(focusBack("a", "a", false, true), true, "A's save finished, A is shown, nothing has focus");
  assert.equal(focusBack("a", "a", true, true), false, "A's save still runs");
  assert.equal(focusBack("a", "b", false, true), false, "B is shown now: B's Save does not take the focus");
  assert.equal(focusBack("a", null, false, true), false, "no photo");
  assert.equal(focusBack("a", "a", false, false), false, "the focus went somewhere else");
  assert.equal(focusBack(null, "a", false, true), false, "Save did not have the focus when the save began");
});
