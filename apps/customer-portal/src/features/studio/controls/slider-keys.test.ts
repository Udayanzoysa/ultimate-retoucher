import assert from "node:assert/strict";
import test from "node:test";
import { keyedValue, resetValue, type SliderKeyEvent } from "./slider-keys.ts";

const press = (key: string, mods: Partial<SliderKeyEvent> = {}): SliderKeyEvent =>
  ({ key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...mods });
test("arrows move by 1, Shift arrows by 10", () => {
  assert.equal(keyedValue(press("ArrowRight"), 50, 0, 100), 51);
  assert.equal(keyedValue(press("ArrowUp"), 50, 0, 100), 51);
  assert.equal(keyedValue(press("ArrowLeft"), 50, 0, 100), 49);
  assert.equal(keyedValue(press("ArrowDown"), 50, 0, 100), 49);
  assert.equal(keyedValue(press("ArrowRight", { shiftKey: true }), 50, 0, 100), 60);
  assert.equal(keyedValue(press("ArrowDown", { shiftKey: true }), 50, 0, 100), 40);
});
test("Page keys move by 10, with or without Shift", () => {
  assert.equal(keyedValue(press("PageUp"), 50, 0, 100), 60);
  assert.equal(keyedValue(press("PageDown"), 50, 0, 100), 40);
  assert.equal(keyedValue(press("PageUp", { shiftKey: true }), 50, 0, 100), 60);
});
test("Home and End go to the ends", () => {
  assert.equal(keyedValue(press("Home"), 20, -100, 100), -100);
  assert.equal(keyedValue(press("End"), 20, -100, 100), 100);
});
test("moves stop at the ends", () => {
  assert.equal(keyedValue(press("PageUp"), 95, 0, 100), 100);
  assert.equal(keyedValue(press("ArrowLeft", { shiftKey: true }), 3, 0, 100), 0);
  assert.equal(keyedValue(press("ArrowRight"), 100, 0, 100), 100);
});
test("other keys and modified keys are left to the browser", () => {
  for (const event of [press("Tab"), press("a"), press(" "), press("ArrowRight", { ctrlKey: true }),
    press("Home", { altKey: true }), press("End", { metaKey: true })]) {
    assert.equal(keyedValue(event, 50, 0, 100), null, JSON.stringify(event));
  }
});
test("double-click puts the starting value back", () => {
  assert.equal(resetValue(30, 50, false), 50);
  assert.equal(resetValue(50, 50, false), null);
  assert.equal(resetValue(30, 50, true), null);
});
