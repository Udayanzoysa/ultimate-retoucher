import assert from "node:assert/strict";
import test from "node:test";
import { waitingPress } from "./waiting-press.ts";

/** Whether a key press goes on to press the button. */
function goesOn(key: string, repeat: boolean) {
  let stopped = false;
  waitingPress(false, () => {}).onKeyDown({ key, repeat, preventDefault: () => { stopped = true; } });
  return !stopped;
}

test("a press does its work, and is not marked disabled", () => {
  let pressed = 0;
  const button = waitingPress(false, () => { pressed += 1; });
  button.onClick({ detail: 1 });
  assert.equal(pressed, 1);
  assert.equal(button["aria-disabled"], undefined);
});

test("a key press counts as a press, the second click of a double click does not", () => {
  let pressed = 0;
  const button = waitingPress(false, () => { pressed += 1; });
  button.onClick({ detail: 0 });
  assert.equal(pressed, 1);
  button.onClick({ detail: 2 });
  assert.equal(pressed, 1);
});

test("while it waits it is marked disabled and a press does nothing", () => {
  let pressed = 0;
  const button = waitingPress(true, () => { pressed += 1; });
  button.onClick({ detail: 1 });
  assert.equal(pressed, 0);
  assert.equal(button["aria-disabled"], true);
});

test("Enter presses once however long it is held", () => {
  assert.equal(goesOn("Enter", false), true);
  assert.equal(goesOn("Enter", true), false);
});

test("a held Tab still leaves the button, and a held Space still presses it when let go", () => {
  assert.equal(goesOn("Tab", true), true);
  assert.equal(goesOn(" ", true), true);
});
