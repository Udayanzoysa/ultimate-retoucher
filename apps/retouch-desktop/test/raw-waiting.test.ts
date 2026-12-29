import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Result } from "../src/shared/contract.ts";
import { DEFAULT_RECIPE, type RawRecipe } from "../src/shared/raw.ts";
import type { RawEdit } from "../src/renderer/raw-state.ts";
import { RawEdits } from "../src/renderer/raw-waiting.ts";

const OK: Result<void> = { ok: true, value: undefined };
const REFUSED: Result<void> = { ok: false, code: "invalid", message: "That request isn’t valid." };
const lit = (exposure: number): RawRecipe => ({ ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure } });
const edit = (exposure: number, photoId = "p1"): RawEdit => ({ photoId, recipe: lit(exposure) });

/** RawEdits whose sends are recorded; each is answered with OK, or by the test with `answers` when `held`. */
function setup(held = false) {
  const sent: RawEdit[] = [];
  const answers: ((result: Result<void>) => void)[] = [];
  let changes = 0;
  const edits = new RawEdits({
    send: (made) => {
      sent.push(made);
      return held ? new Promise((resolve) => { answers.push(resolve); }) : Promise.resolve(OK);
    },
    changed: () => { changes += 1; }, ms: 300,
  });
  return { edits, sent, answers, changes: () => changes, exposure: () => (edits.edit?.recipe as { light: { exposure: number } } | undefined)?.light.exposure ?? null };
}
/** Lets every answer that is there be heard. */
const heard = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
const timed = (run: () => Promise<void>) => async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try { await run(); } finally { mock.timers.reset(); }
};

test("a held arrow key sends one recipe, the last, 300 ms after it stops, or at once when the control is left (Review Focus 2)", timed(async () => {
  const { edits, sent, exposure } = setup();
  for (let i = 1; i <= 30; i += 1) {
    edits.move(edit(i / 20));
    assert.equal(exposure(), i / 20); // shown at once
    mock.timers.tick(33);
  }
  assert.deepEqual(sent, []);
  mock.timers.tick(266);
  assert.deepEqual(sent, []);
  mock.timers.tick(1);
  assert.deepEqual(sent, [edit(1.5)]);
  edits.move(edit(2));
  edits.settle();
  assert.deepEqual(sent, [edit(1.5), edit(2)]);
  mock.timers.tick(1000);
  edits.settle(); // nothing waits
  assert.equal(sent.length, 2);
}));

test("a change to keep is sent at once and takes the place of the waiting move", timed(async () => {
  const { edits, sent } = setup();
  edits.move(edit(1));
  edits.now(edit(2));
  assert.deepEqual(sent, [edit(2)]);
  mock.timers.tick(1000);
  assert.equal(sent.length, 1);
}));

test("answer, key press, state: both steps are kept", timed(async () => {
  const { edits, sent, exposure } = setup();
  edits.now(edit(1));
  await heard(); // answered
  assert.equal(exposure(), 1); // the state is not there yet: the old value must not show
  edits.move(edit(1.05)); // the next key starts from what is shown
  edits.stateArrived(lit(1));
  assert.equal(exposure(), 1.05);
  mock.timers.tick(300);
  await heard();
  assert.deepEqual(sent, [edit(1), edit(1.05)]);
  edits.stateArrived(lit(1)); // sent before the second change was stored, seen late
  assert.equal(exposure(), 1.05);
  edits.stateArrived(lit(1.05));
  assert.equal(exposure(), null); // over: values that come back from the main process show again
}));

test("a state that comes before the answer does not end the edit", timed(async () => {
  const { edits, answers, exposure } = setup(true);
  edits.now(edit(1));
  edits.stateArrived(lit(0));
  edits.stateArrived(lit(1));
  assert.equal(exposure(), 1);
  answers[0]!(OK);
  await heard();
  edits.stateArrived(lit(1));
  assert.equal(exposure(), null);
}));

test("a refused edit is shown no more, but a newer one stays", timed(async () => {
  const { edits, answers, exposure } = setup(true);
  edits.now(edit(1));
  answers[0]!(REFUSED);
  await heard();
  assert.equal(exposure(), null);
  edits.now(edit(2));
  edits.move(edit(3));
  answers[1]!(REFUSED);
  await heard();
  assert.equal(exposure(), 3);
}));

test("a flush sends the waiting edit once, before what comes after it", timed(async () => {
  const { edits, sent } = setup();
  edits.move(edit(1));
  assert.deepEqual(await edits.flush(), OK);
  assert.deepEqual(sent, [edit(1)]);
  mock.timers.tick(1000);
  assert.deepEqual(await edits.flush(), OK); // nothing waits: it answers at once and sends nothing
  assert.equal(sent.length, 1);
}));

test("a flush waits for an edit already on its way too, and gives its refusal", timed(async () => {
  const { edits, sent, answers } = setup(true);
  edits.now(edit(1));
  edits.move(edit(2));
  let done: Result<void> | null = null;
  const flushed = edits.flush().then((result) => { done = result; });
  assert.deepEqual(sent, [edit(1), edit(2)]);
  answers[1]!(OK);
  await heard();
  assert.equal(done, null);
  answers[0]!(REFUSED);
  await flushed;
  assert.deepEqual(done, REFUSED);
  assert.deepEqual(await edits.flush(), OK); // told once
}));

test("a send that fails outright counts as refused, in the customer's words", timed(async () => {
  const edits = new RawEdits({ send: () => Promise.reject(new Error("boom")), changed: () => {} });
  edits.move(edit(1));
  assert.deepEqual(await edits.flush(), { ok: false, code: "unexpected", message: "Something went wrong. Please try again." });
  assert.equal(edits.edit, null);
}));

test("leaving the photo sends the waiting edit and shows it no more; an answer that comes later changes nothing", timed(async () => {
  const { edits, sent, answers, exposure } = setup(true);
  edits.move(edit(1, "p1"));
  edits.leave();
  assert.deepEqual([sent, exposure()], [[edit(1, "p1")], null]);
  edits.move(edit(2, "p2"));
  answers[0]!(REFUSED);
  await heard();
  assert.equal(exposure(), 2);
  edits.move(edit(3, "p3")); // another photo without a leave: still nothing is lost
  assert.deepEqual(sent, [edit(1, "p1"), edit(2, "p2")]);
}));

test("changed is called only when another edit is shown", timed(async () => {
  const { edits, changes } = setup();
  edits.settle();
  edits.leave();
  edits.stateArrived(lit(0));
  assert.equal(changes(), 0);
  edits.now(edit(1));
  assert.equal(changes(), 1);
  await heard();
  edits.stateArrived(lit(1));
  assert.equal(changes(), 2);
}));
