import assert from "node:assert/strict";
import { test } from "node:test";
import { markupOf, mounterOf, tagWith } from "./markup.ts";

const slider = await markupOf("src/renderer/raw-slider.tsx", "RawSlider");
const none = () => {};
const drawn = (props: Record<string, unknown>) => slider({ changed: false, onMove: none, onSettle: none, onReset: none, ...props });

test("Exposure: a range named by its label, a number box and no reset button at the default", () => {
  const html = drawn({ control: "exposure", label: "Exposure", value: 0 });
  const range = tagWith(html, 'type="range"');
  for (const part of ['min="-500"', 'max="500"', 'step="1"', 'value="0"', 'aria-valuetext="0.00"']) assert.ok(range.includes(part), `${part}: ${range}`);
  const id = /id="([^"]+)"/.exec(range)![1];
  assert.ok(html.includes(`<label for="${id}">Exposure</label>`), html);
  const box = tagWith(html, 'aria-label="Exposure value"');
  assert.ok(box.includes('type="text"') && box.includes('value="0.00"'), box);
  assert.ok(!html.includes("Reset Exposure"));
});

test("a changed control has its reset button; numbers have a real minus sign", () => {
  const html = drawn({ control: "highlights", label: "Highlights", value: -40, changed: true });
  assert.ok(tagWith(html, 'aria-label="Reset Highlights"').startsWith("<button"));
  assert.ok(tagWith(html, 'aria-label="Highlights value"').includes('value="\u221240"'));
  assert.ok(tagWith(html, 'type="range"').includes('value="-40"'));
});

test("Temperature sits on its logarithmic scale and says Kelvin", () => {
  const range = tagWith(drawn({ control: "temp", label: "Temperature", value: 10000 }), 'type="range"');
  for (const part of ['min="0"', 'max="10000"', 'value="5000"', 'aria-valuetext="10000"']) assert.ok(range.includes(part), `${part}: ${range}`);
});

test("an unknown value: both inputs are off and say —, and there is nothing to reset", () => {
  const html = drawn({ control: "temp", label: "Temperature", value: null, changed: true });
  const range = tagWith(html, 'type="range"');
  assert.ok(range.includes("disabled") && range.includes('value="0"'), range);
  const box = tagWith(html, 'aria-label="Temperature value"');
  assert.ok(box.includes("disabled") && box.includes('value="—"'), box);
  assert.ok(!html.includes("Reset Temperature"));
});

const mount = await mounterOf("src/renderer/raw-slider.tsx", "RawSlider");

/** A mounted slider that records what it tells and, like its owner, shows every value it was told. */
function live(props: Record<string, unknown> = {}) {
  const told: unknown[] = [];
  const boxes = new Set<() => void>();
  const window = new EventTarget();
  const view = mount({
    control: "exposure", label: "Exposure", value: 0, changed: false,
    onMove: (value: number) => { told.push(value); view.update({ value }); },
    onSettle: () => told.push("settle"),
    onReset: () => told.push("reset"),
    onBox: (take: () => void) => { boxes.add(take); return () => boxes.delete(take); },
    ...props,
  }, window);
  const range = () => view.find("input", (p) => p.type === "range")!.props;
  const box = () => view.find("input", (p) => p.type === "text")!.props;
  return { view, told, window, range, box, boxes };
}
const used: string[] = [];
/** A key or change event, as far as the handlers read one. */
function event(more: Record<string, unknown> = {}, value = "") {
  const note = (what: string) => () => { used.push(what); };
  return {
    key: "", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: note("prevent"), stopPropagation: note("stop"),
    currentTarget: { value, select: note("select"), focus: note("focus") }, ...more,
  };
}

test("a drag settles once, when the pointer is let go anywhere or the window loses the focus", () => {
  for (const release of ["pointerup", "pointercancel", "blur"]) {
    const { told, window, range } = live();
    range().onPointerDown();
    range().onChange(event({}, "50"));
    range().onChange(event({}, "75"));
    assert.deepEqual(told, [0.5, 0.75], release);
    window.dispatchEvent(new Event(release));
    window.dispatchEvent(new Event(release));
    assert.deepEqual(told, [0.5, 0.75, "settle"], release);
  }
});

test("a drag ends when the slider goes away; a change without a drag settles at once", () => {
  const { view, told, window, range } = live();
  range().onChange(event({}, "50"));
  assert.deepEqual(told.splice(0), [0.5, "settle"]);
  range().onPointerDown();
  view.unmount();
  window.dispatchEvent(new Event("pointerup"));
  assert.deepEqual(told, ["settle"]);
});

test("an arrow key moves at every repeat and its release settles nothing: leaving the slider does; Alt, Ctrl and Meta are left alone", () => {
  const { told, range } = live();
  used.length = 0;
  for (const modifier of ["altKey", "ctrlKey", "metaKey"]) range().onKeyDown(event({ key: "ArrowRight", [modifier]: true }));
  assert.deepEqual([told, used], [[], []]);
  for (let repeat = 0; repeat < 3; repeat++) range().onKeyDown(event({ key: "ArrowRight" }));
  range().onKeyUp(event({ key: "ArrowRight" }));
  assert.deepEqual(told, [0.05, 0.1, 0.15]);
  assert.deepEqual(used, ["prevent", "prevent", "prevent"]);
  range().onBlur();
  assert.deepEqual(told.slice(3), ["settle"]);
});

test("a change the browser makes with a key (Ctrl and an arrow) settles nothing either; the next one without a key does", () => {
  const { told, range } = live();
  range().onKeyDown(event({ key: "ArrowRight", ctrlKey: true }));
  range().onChange(event({}, "1"));
  assert.deepEqual(told, [0.01]);
  range().onKeyUp(event({ key: "ArrowRight" }));
  range().onChange(event({}, "2"));
  assert.deepEqual(told, [0.01, 0.02, "settle"]);
  range().onKeyDown(event({ key: "Tab" })); // its release goes to the next control
  range().onBlur();
  range().onChange(event({}, "3"));
  assert.deepEqual(told.slice(3), ["settle", 0.03, "settle"]);
});

test("the box selects its text on focus; Enter takes the number and settles", () => {
  const { told, box } = live();
  used.length = 0;
  box().onFocus(event());
  box().onChange(event({}, "1.5"));
  assert.equal(box().value, "1.5");
  box().onKeyDown(event({ key: "Enter" }));
  assert.deepEqual(told, [1.5, "settle"]);
  assert.equal(box().value, "+1.50");
  assert.deepEqual(used, ["select", "prevent"]);
});

test("Escape, empty text and text that is no number bring the old value back; Escape is used up by the box", () => {
  const { told, box } = live({ value: 1 });
  used.length = 0;
  box().onChange(event({}, "2"));
  box().onKeyDown(event({ key: "Escape" }));
  assert.equal(box().value, "+1.00");
  assert.deepEqual(used, ["prevent", "stop", "select"]);
  for (const typed of ["", "abc"]) {
    box().onChange(event({}, typed));
    box().onBlur();
    assert.equal(box().value, "+1.00", typed);
  }
  assert.deepEqual(told, ["settle", "settle"], "nothing was moved");
});

test("Up and Down in the box step from the typed number, else from the value", () => {
  const { told, box } = live();
  box().onChange(event({}, "1"));
  box().onKeyDown(event({ key: "ArrowUp" }));
  box().onKeyDown(event({ key: "ArrowDown", shiftKey: true }));
  box().onKeyUp?.(event({ key: "ArrowDown" }));
  assert.deepEqual(told, [1.05, 0.55]);
  box().onBlur();
  assert.deepEqual(told.slice(2), ["settle"]);
});

test("reset: a double-click or the button, only when changed; the button leaves the focus on the slider", () => {
  const { view, told, range } = live();
  const label = () => view.find("label")!.props;
  range().onDoubleClick();
  label().onDoubleClick();
  assert.deepEqual(told, []);
  view.update({ changed: true });
  used.length = 0;
  range().ref.current = { focus: () => used.push("focus") };
  range().onDoubleClick();
  label().onDoubleClick();
  view.find("button")!.props.onClick();
  assert.deepEqual(told, ["reset", "reset", "reset"]);
  assert.deepEqual(used, ["focus"]);
});

test("a number typed and not entered is taken when the slider goes away or its owner asks, once", () => {
  const typed = live();
  typed.box().onChange(event({}, "1.5"));
  typed.view.unmount();
  assert.deepEqual(typed.told, [1.5, "settle"]);
  assert.equal(typed.boxes.size, 0);

  const asked = live();
  asked.box().onChange(event({}, "1.5"));
  for (const take of asked.boxes) { take(); take(); }
  assert.equal(asked.box().value, "+1.50");
  asked.view.unmount();
  assert.deepEqual(asked.told, [1.5, "settle"]);
});

test("a slider that goes away tells nothing after Escape or Enter, for no number, the same number, or a control that is off", () => {
  const goes = (use: (one: ReturnType<typeof live>) => void) => {
    const one = live({ value: 1 });
    one.box().onChange(event({}, "2"));
    use(one);
    one.told.length = 0;
    for (const take of one.boxes) take();
    one.view.unmount();
    return one.told;
  };
  assert.deepEqual(goes(({ box }) => box().onKeyDown(event({ key: "Escape" }))), []);
  assert.deepEqual(goes(({ box }) => box().onKeyDown(event({ key: "Enter" }))), []);
  for (const text of ["", "abc", "1.00"]) assert.deepEqual(goes(({ box }) => box().onChange(event({}, text))), [], text);
  for (const off of [{ value: null }, { disabled: true }]) assert.deepEqual(goes(({ view }) => view.update(off)), []);
});

test("text typed into a control that goes off is dropped: the box says — and does not bring the text back", () => {
  const { view, told, box } = live();
  box().onChange(event({}, "2"));
  view.update({ value: null });
  assert.equal(box().value, "—");
  view.update({ value: 0 });
  assert.equal(box().value, "0.00");
  box().onChange(event({}, "2"));
  view.update({ disabled: true });
  assert.equal(box().value, "0.00");
  view.update({ disabled: false });
  box().onBlur();
  assert.deepEqual(told, ["settle"], "the dropped text is never sent");
});
