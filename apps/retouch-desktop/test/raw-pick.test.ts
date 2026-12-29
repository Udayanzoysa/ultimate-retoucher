import assert from "node:assert/strict";
import { test } from "node:test";
import type { PhotoView, Result } from "../src/shared/contract.ts";
import { DEFAULT_RECIPE, DEFAULT_RECIPE_V1, NOTHING_REPORTED, type RawSettings, type WbValue } from "../src/shared/raw.ts";
import { isDrag } from "../src/renderer/hand-input.ts";
import { canPick, NeutralPick, pickAllowed, pickPoint } from "../src/renderer/raw-pick.ts";

const RECT = { left: 100, top: 50, width: 200, height: 400 };
const FOUND: Result<WbValue> = { ok: true, value: { temp: 4800, tint: 6 } };
const DARK = "That point is too dark to read. Pick a brighter grey or white area.";
const REFUSED: Result<WbValue> = { ok: false, code: "refused", message: DARK };

/** Pick mode whose questions are answered by the test, in any order. */
function setup() {
  const asked: { photoId: string; x: number; y: number; answer: (result: Result<WbValue>) => Promise<void> }[] = [];
  const picked: WbValue[] = [];
  let changes = 0;
  const pick = new NeutralPick({
    ask: (photoId, x, y) => new Promise((resolve) => {
      asked.push({ photoId, x, y, answer: async (result) => { resolve(result); for (let i = 0; i < 5; i += 1) await null; } });
    }),
    picked: (wb) => picked.push(wb), changed: () => { changes += 1; },
  });
  return { pick, asked, picked, changes: () => changes };
}

test("a click gives its place in the picture, also zoomed and panned outside the stage", () => {
  assert.deepEqual(pickPoint(100, 50, RECT), { x: 0, y: 0 });
  assert.deepEqual(pickPoint(150, 350, RECT), { x: 0.25, y: 0.75 });
  assert.deepEqual(pickPoint(300, 450, RECT), { x: 1, y: 1 });
  for (const [x, y] of [[99, 100], [301, 100], [150, 49], [150, 451]] as const) assert.equal(pickPoint(x, y, RECT), null);
  assert.equal(pickPoint(100, 50, { ...RECT, width: 0 }), null);
  assert.deepEqual(pickPoint(0, 0, { left: -500, top: -1000, width: 1000, height: 2000 }), { x: 0.5, y: 0.5 });
});

test("a press that travels less than 4 px is a pick, a longer one pans", () => {
  assert.equal(isDrag({ x: 10, y: 10 }, { x: 13, y: 12 }), false);
  assert.equal(isDrag({ x: 10, y: 10 }, { x: 14, y: 10 }), true);
});

test("the button turns pick mode on and off", () => {
  const { pick, changes } = setup();
  pick.toggle("p1");
  assert.deepEqual(pick.now, { photoId: "p1", asking: false, message: null });
  pick.toggle("p1");
  assert.deepEqual([pick.now, changes()], [null, 2]);
  pick.end();
  assert.equal(changes(), 2);
});

test("a pick asks once, gives its answer and ends pick mode; clicks while it asks are ignored", async () => {
  const { pick, asked, picked } = setup();
  void pick.point(0.1, 0.1); // pick mode is off
  pick.toggle("p1");
  void pick.point(0.25, 0.75);
  void pick.point(0.5, 0.5);
  assert.deepEqual(asked.map(({ photoId, x, y }) => [photoId, x, y]), [["p1", 0.25, 0.75]]);
  assert.deepEqual(pick.now, { photoId: "p1", asking: true, message: null });
  await asked[0]!.answer(FOUND);
  assert.deepEqual([picked, pick.now], [[{ temp: 4800, tint: 6 }], null]);
});

test("a refusal shows its message and pick mode stays; the next click clears the message", async () => {
  const { pick, asked, picked } = setup();
  pick.toggle("p1");
  void pick.point(0.1, 0.1);
  await asked[0]!.answer(REFUSED);
  assert.deepEqual([pick.now, picked], [{ photoId: "p1", asking: false, message: DARK }, []]);
  void pick.point(0.2, 0.2);
  assert.deepEqual([pick.now, asked.length], [{ photoId: "p1", asking: true, message: null }, 2]);
});

test("a late answer changes nothing: after Escape, after it was started again, or on another photo (Review Focus 5)", async () => {
  for (const [meanwhile, stays] of [[null, null], ["p1", { photoId: "p1", asking: false, message: null }], ["p2", { photoId: "p2", asking: false, message: null }]] as const) {
    for (const answer of [FOUND, REFUSED]) {
      const { pick, asked, picked } = setup();
      pick.toggle("p1");
      void pick.point(0.5, 0.5);
      pick.end();
      if (meanwhile) pick.toggle(meanwhile);
      await asked[0]!.answer(answer);
      assert.deepEqual([picked, pick.now], [[], stays]);
    }
  }
  // Two questions at once, answered in the wrong order: only the one asked last counts.
  const { pick, asked, picked } = setup();
  pick.toggle("p1");
  void pick.point(0.1, 0.1);
  pick.end();
  pick.toggle("p1");
  void pick.point(0.2, 0.2);
  await asked[1]!.answer(FOUND);
  await asked[0]!.answer({ ok: true, value: { temp: 9000, tint: 0 } });
  assert.deepEqual(picked, [{ temp: 4800, tint: 6 }]);
});

/** An open photo and its Camera RAW settings, as pick mode reads them: developed and ready. */
const photo = (over: object = {}) => ({ status: "ready", screenUrl: "retouch://media/x", ...over }) as unknown as PhotoView;
const raw = (over: Partial<RawSettings> = {}): RawSettings => ({ ...NOTHING_REPORTED, recipe: DEFAULT_RECIPE, recipeKey: "0123456789abcdef",
  camera: { make: "", model: "" }, profiles: [], state: "ready", message: null, ...over });

test("a point can be picked only in a developed picture whose controls work", () => {
  assert.equal(canPick(photo(), raw()), true);
  assert.equal(canPick(photo(), raw({ state: "developing" })), true); // the last developed picture is still there
  for (const bad of [raw({ recipeKey: null, state: "provisional" }), raw({ recipeKey: null, state: "developing" }), raw({ state: "failed" }), raw({ newer: true }),
    raw({ recipe: DEFAULT_RECIPE_V1 }), null]) assert.equal(canPick(photo(), bad), false);
  for (const bad of [null, photo({ status: "missing" }), photo({ screenUrl: null })]) assert.equal(canPick(bad, raw()), false);
});

test("the session allows pick mode while the Camera RAW row is open, with no hand mode and no Compare", () => {
  const view = { row: "raw", panelHidden: false, handMode: null, compare: false } as const;
  assert.equal(pickAllowed(view), true);
  for (const no of [{ row: null }, { row: "heal" }, { row: "skinMask" }, { panelHidden: true }, { handMode: "brush" }, { compare: true }] as const) {
    assert.equal(pickAllowed({ ...view, ...no }), false, JSON.stringify(no));
  }
});

test("pick mode by photo with the row open: ready and developed again yes; not a RAW, failed and still being read no", () => {
  const on = (one: PhotoView, shown: RawSettings | null) => canPick(one, shown) && pickAllowed({ row: "raw", panelHidden: false, handMode: null, compare: false });
  assert.deepEqual([on(photo(), raw()), on(photo(), raw({ state: "developing" }))], [true, true]);
  assert.deepEqual([on(photo(), null), on(photo(), raw({ state: "failed" })), on(photo({ status: "reading" }), raw())], [false, false, false]);
});
