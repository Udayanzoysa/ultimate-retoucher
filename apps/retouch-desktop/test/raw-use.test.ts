import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { build } from "esbuild";
import type { PhotoView, Result } from "../src/shared/contract.ts";
import { DEFAULT_RECIPE, DEFAULT_RECIPE_V1, NOTHING_REPORTED, type RawRecipe, type RawRecipeV1, type RawSettings, type WbValue } from "../src/shared/raw.ts";
import { exportWith } from "../src/renderer/export-start.ts";
import { mounterOf } from "./markup.ts";
import { until } from "./until.ts";

// `useRaw` and the row on it, run by the real React in a window with just the parts React asks for. The component draws
// nothing: a test finds a control in what the row returns and calls its handlers.
type RawControl = {
  shown: RawSettings | null; move: (recipe: RawRecipe) => void; change: (recipe: RawRecipe) => void; flush: () => Promise<Result<void>>;
};
type PickControl = { on: boolean; can: boolean; line: string; toggle: () => void; point: (x: number, y: number) => void; flush: () => Promise<Result<void>> };
type Bundle = {
  createElement: (type: unknown, props: object) => unknown; flushSync: (run: () => void) => void;
  createRoot: (box: unknown) => { render: (element: unknown) => void; unmount: () => void };
  useRawPick: (photo: PhotoView | null, raw: RawControl, allowed: boolean) => PickControl;
  useRaw: (photo: PhotoView | null, act: (call: Promise<Result<void>>) => Promise<Result<void>>) => RawControl;
  RawSection: (props: { raw: RawControl; pick: { on: boolean; can: boolean; onToggle: () => void }; open: boolean; onToggle: () => void }) => unknown;
};
type Props = Record<string, any>;
const { outputFiles } = await build({
  stdin: {
    contents: `export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client";
      export { RawSection, useRaw } from "./src/renderer/raw-panel.tsx"; export { useRawPick } from "./src/renderer/use-raw-pick.ts";`,
    resolveDir: join(import.meta.dirname, ".."), loader: "ts",
  },
  bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
});

/** One slider of the row, mounted by itself, for tests that go from its keys to what is sent. */
const mountSlider = await mounterOf("src/renderer/raw-slider.tsx", "RawSlider");

const OK: Result<void> = { ok: true, value: undefined };
const REFUSED: Result<void> = { ok: false, code: "invalid", message: "That request isn’t valid." };
const lit = (exposure: number): RawRecipe => ({ ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure } });
/** A new photo object, as each state from the main process has. */
const photo = (id: string, exposure = 0, over: Partial<RawSettings> = {}): PhotoView => {
  const raw: RawSettings = { ...NOTHING_REPORTED, recipe: lit(exposure), recipeKey: null, camera: { make: "", model: "" }, profiles: [], state: "ready", message: null, ...over };
  return { id, raw } as PhotoView; // `useRaw` reads nothing else
};

/** The props of the first element that fits, in what a component returned. */
function propsWith(node: any, fits: (props: Props) => boolean): Props | undefined {
  if (Array.isArray(node)) return node.map((one) => propsWith(one, fits)).find(Boolean);
  if (!node || typeof node !== "object") return undefined;
  return fits(node.props) ? node.props : propsWith(node.props.children, fits);
}

/** The hook on screen: `state` gives it the photo of a new state, `sent` is what went to the main process. */
function setup() {
  const sent: [string, RawRecipe][] = [];
  /** What the window asked the main process for, in order; `answers` are the eyedropper's questions. */
  const calls: string[] = [];
  const answers: ((result: Result<WbValue>) => void)[] = [];
  const reply = { now: OK };
  const view = new EventTarget();
  Object.assign(view, { retouch: { 
    setRaw: async (id: string, recipe: RawRecipe) => { calls.push("setRaw"); sent.push([id, recipe]); return reply.now; },
    rawNeutral: () => new Promise((resolve) => { calls.push("rawNeutral"); answers.push(resolve); }),
  }, HTMLIFrameElement: class {} });
  const page = Object.assign(new EventTarget(), { nodeType: 9, defaultView: view, activeElement: null });
  const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: page, textContent: "" });
  const module = { exports: {} as Bundle };
  new Function("module", "exports", "require", "window", "document", outputFiles[0]!.text)(module, module.exports, createRequire(import.meta.url), view, page);
  const { createElement, createRoot, flushSync, RawSection, useRaw, useRawPick } = module.exports;
  let raw: RawControl | null = null;
  let pick: PickControl | null = null;
  let row: unknown = null;
  const Probe = ({ open }: { open: PhotoView | null }) => {
    raw = useRaw(open, (call) => call);
    pick = useRawPick(open, raw, true);
    row = RawSection({ raw, pick: { on: pick.on, can: pick.can, onToggle: pick.toggle }, open: true, onToggle: () => {} });
    return null;
  };
  const root = createRoot(box);
  return {
    sent, reply, calls, answers, raw: () => raw!, pick: () => pick!,
    /** Starts an export as the Export box does; the answer is what the box says. */
    export: () => exportWith(async () => { calls.push("exportPhotos"); return OK; }, { photoIds: ["p1"], templateId: "t", engine: "local", unitCredits: null }, () => {}, () => pick!.flush()),
    state: (open: PhotoView | null) => flushSync(() => root.render(createElement(Probe, { open }))),
    act: (run: () => void) => flushSync(run),
    /** Calls one handler of the control with these props, as an event does: what it changes is drawn before the next one. */
    use: (fits: (props: Props) => boolean, handler: string, ...given: unknown[]) => {
      const props = propsWith(row, fits);
      assert.ok(props, `no control with ${fits}`);
      flushSync(() => props[handler](...given));
    },
    /** The slider with these props, really mounted: its range and its number box, with the props the row gives it now. */
    live: (fits: (props: Props) => boolean) => {
      const mounted = mountSlider(propsWith(row, fits)!, view);
      const part = (type: string) => (handler: string, ...given: unknown[]) => {
        mounted.update(propsWith(row, fits)!);
        const { props } = mounted.find("input", (one) => one.type === type)!;
        flushSync(() => props[handler]?.(...given));
      };
      return { range: part("range"), box: part("text"), unmount: () => flushSync(mounted.unmount) };
    },
    has: (fits: (props: Props) => boolean) => propsWith(row, fits) !== undefined,
    close: () => flushSync(() => root.unmount()),
    pagehide: () => view.dispatchEvent(new Event("pagehide")),
    pointerup: () => view.dispatchEvent(new Event("pointerup")),
    exposure: () => (raw!.shown?.recipe as { light: { exposure: number } } | undefined)?.light.exposure ?? null,
  };
}
const timed = (run: () => Promise<void>) => async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try { await run(); } finally { mock.timers.reset(); }
};

test("useRaw shows a move at once, sends it after 300 ms, and shows the stored recipe again when the state that has it is there", timed(async () => {
  const w = setup();
  w.state(photo("p1"));
  w.act(() => w.raw().move(lit(1)));
  assert.deepEqual([w.exposure(), w.sent], [1, []]);
  mock.timers.tick(300);
  assert.deepEqual(w.sent, [["p1", lit(1)]]);
  await w.raw().flush();
  w.state(photo("p1", 0)); // sent before the change was stored
  assert.equal(w.exposure(), 1);
  w.state(photo("p1", 1));
  assert.equal(w.exposure(), 1);
  w.state(photo("p1", 2)); // the edit is over: what the main process has now shows
  assert.equal(w.exposure(), 2);
}));

test("useRaw brings the stored recipe back when the main process refuses the change", timed(async () => {
  const w = setup();
  w.reply.now = REFUSED;
  w.state(photo("p1", 0.5));
  w.act(() => w.raw().change(lit(1)));
  assert.equal(w.exposure(), 1);
  assert.deepEqual(await w.raw().flush(), REFUSED);
  await until(() => w.exposure() === 0.5, "the stored recipe"); // React draws it in its own time
  assert.equal(w.exposure(), 0.5);
}));

test("useRaw sends a waiting move, for the photo it was made on, when another photo opens, none is open, or the session closes", timed(async () => {
  const leave: ((w: ReturnType<typeof setup>) => void)[] = [(w) => w.state(photo("p2", -1)), (w) => w.state(null), (w) => w.close()];
  for (const [i, go] of leave.entries()) {
    const w = setup();
    w.state(photo("p1"));
    w.act(() => w.raw().move(lit(1)));
    go(w);
    assert.deepEqual(w.sent, [["p1", lit(1)]], `way ${i}`);
    if (i === 0) assert.equal(w.exposure(), -1); // the other photo's own
    mock.timers.tick(1000);
    assert.equal(w.sent.length, 1, `way ${i}`);
  }
}));

test("useRaw sends a waiting move when the window goes away (pagehide), once", timed(async () => {
  const w = setup();
  w.state(photo("p1"));
  w.pagehide();
  assert.deepEqual(w.sent, []); // nothing waits
  w.act(() => w.raw().move(lit(1)));
  w.pagehide();
  assert.deepEqual(w.sent, [["p1", lit(1)]]);
  mock.timers.tick(1000);
  assert.equal(w.sent.length, 1);
}));

const OLD: RawRecipeV1 = { ...DEFAULT_RECIPE_V1, wb: { mode: "asShot", warmth: 20, tint: 0 }, exposure: 0.5 };
const REPORTED = { wb: { temp: 5900, tint: 4, source: "camera" }, asShot: { temp: 5122, tint: -3 }, upgradeExposure: 1.43 } as const;
/** An old photo with everything the engine reports about it. */
const oldPhoto = (over: Partial<RawSettings> = {}) => photo("p1", 0, { ...REPORTED, recipe: OLD, ...over });
/** What the first change of an old photo stores: its look in version 2, with this Light on top. */
const upgraded = (light: object = {}): RawRecipe =>
  ({ v: 2, profile: "neutral", wb: { mode: "custom", temp: 5900, tint: 4 }, light: { ...DEFAULT_RECIPE.light, exposure: 1.43, ...light } });
const slider = (control: string) => (props: Props) => props.control === control;
const named = (name: string) => (props: Props) => props.name === name;
const button = (text: string) => (props: Props) => props.children === text;
const list = (option: string) => (props: Props) => "onChange" in props && propsWith(props.children, (one) => one.value === option) !== undefined;
const chosen = (value: string) => ({ currentTarget: { value } });

test("a drag that comes back to its start before anything was sent is no edit: an old photo keeps its version 1 recipe", timed(async () => {
  const w = setup();
  w.state(oldPhoto());
  for (const value of [1, 6, 3, 0]) w.use(slider("contrast"), "onMove", value);
  assert.deepEqual(w.raw().shown?.recipe, OLD);
  w.use(slider("contrast"), "onSettle");
  mock.timers.tick(1000);
  w.pagehide();
  assert.deepEqual(w.sent, []);
  for (const value of [1, 0, 2]) w.use(slider("contrast"), "onMove", value); // the same drag may go on
  w.use(slider("contrast"), "onSettle");
  assert.deepEqual(w.sent, [["p1", upgraded({ contrast: 2 })]]);
}));

test("the same for Temperature: back at the number of As shot it is As shot again, not Custom", timed(async () => {
  const plain: RawRecipeV1 = { ...OLD, wb: { mode: "asShot", warmth: 0, tint: 0 } };
  for (const recipe of [plain, DEFAULT_RECIPE]) {
    const w = setup();
    w.state(oldPhoto({ recipe, upgradeExposure: recipe.v === 1 ? 1.43 : null }));
    for (const value of [5200, 5122]) w.use(slider("temp"), "onMove", value);
    w.use(slider("temp"), "onSettle");
    assert.deepEqual([w.raw().shown?.recipe, w.sent], [recipe, []]);
    w.use(list("custom"), "onChange", chosen("custom")); // chosen by hand it is an edit, with the same numbers
    assert.deepEqual((w.sent[0]?.[1] as { wb: object }).wb, { mode: "custom", temp: 5122, tint: -3 });
  }
}));

test("a drag that comes back to its start after something was sent is sent too, whether the new state is there or not", timed(async () => {
  for (const arrived of [false, true]) {
    const w = setup();
    w.state(oldPhoto());
    w.use(slider("contrast"), "onMove", 3);
    mock.timers.tick(300);
    await w.raw().flush();
    if (arrived) w.state(photo("p1", 0, { ...REPORTED, recipe: upgraded({ contrast: 3 }), upgradeExposure: null }));
    for (const value of [4, 0]) w.use(slider("contrast"), "onMove", value);
    w.use(slider("contrast"), "onSettle");
    assert.deepEqual(w.sent, [["p1", upgraded({ contrast: 3 })], ["p1", upgraded()]], `arrived: ${arrived}`);
  }
}));

test("Try again sends the stored recipe as it is, or the edit that is on its way", timed(async () => {
  const failed = { state: "failed", message: "boom" } as const;
  for (const recipe of [OLD, lit(1)]) {
    const w = setup();
    w.state(oldPhoto({ ...failed, recipe }));
    w.use(button("Try again"), "onClick");
    w.use(button("Try again"), "onClick");
    assert.deepEqual(w.sent, [["p1", recipe], ["p1", recipe]]);
    if (recipe !== OLD) continue;
    for (const value of [1, 0]) w.use(slider("contrast"), "onMove", value); // a try is no edit, so this drag is none either
    w.use(slider("contrast"), "onSettle");
    assert.equal(w.sent.length, 2);
  }
  const w = setup();
  w.state(oldPhoto(failed));
  w.use(slider("contrast"), "onMove", 7); // typed in a box, which the press on the button blurs
  w.use(slider("contrast"), "onSettle");
  w.use(button("Try again"), "onClick");
  assert.deepEqual(w.sent, [["p1", upgraded({ contrast: 7 })], ["p1", upgraded({ contrast: 7 })]]);
}));

test("every control of the row changes its own part of the recipe: sliders when let go, lists and Resets at once", timed(async () => {
  const start = { v: 2, profile: "neutral", wb: { mode: "custom", temp: 3000, tint: 9 }, light: { exposure: 1, contrast: 2, highlights: 3, shadows: 4, whites: 5, blacks: 6 } } as const;
  const soft = { id: "soft", name: "Soft" };
  const after = (use: (w: ReturnType<typeof setup>) => void) => {
    const w = setup();
    w.state(photo("p1", 0, { ...REPORTED, recipe: start, upgradeExposure: null, profiles: [{ id: "neutral", name: "Neutral" }, soft] }));
    use(w);
    return w.sent.map(([, recipe]) => recipe);
  };
  const moved = (control: string, value: number) => after((w) => {
    w.use(slider(control), "onMove", value);
    assert.deepEqual(w.sent, [], control);
    w.use(slider(control), "onSettle");
  });
  for (const key of Object.keys(start.light)) {
    assert.deepEqual(moved(key, -5), [{ ...start, light: { ...start.light, [key]: -5 } }]);
    assert.deepEqual(after((w) => w.use(slider(key), "onReset")), [{ ...start, light: { ...start.light, [key]: 0 } }]);
  }
  assert.deepEqual(moved("temp", 4000), [{ ...start, wb: { ...start.wb, temp: 4000 } }]);
  assert.deepEqual(moved("tint", -5), [{ ...start, wb: { ...start.wb, tint: -5 } }]);
  for (const reset of [slider("temp"), slider("tint"), named("Colour")]) {
    assert.deepEqual(after((w) => w.use(reset, "onReset")), [{ ...start, wb: { mode: "asShot" } }]);
  }
  assert.deepEqual(after((w) => w.use(named("Light"), "onReset")), [{ ...start, light: DEFAULT_RECIPE.light }]);
  assert.deepEqual(after((w) => w.use(button("Reset all"), "onClick")), [DEFAULT_RECIPE]);
  assert.deepEqual(after((w) => w.use(list("shade"), "onChange", chosen("shade"))), [{ ...start, wb: { mode: "shade" } }]);
  assert.deepEqual(after((w) => w.use(list("soft"), "onChange", chosen("soft"))), [{ ...start, profile: "soft" }]);
}));

const key = (name: string) => ({ key: name, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: () => {}, stopPropagation: () => {}, currentTarget: { value: "", select: () => {} } });
const typed = (value: string) => ({ currentTarget: { value } });
/** A tap: the key down and up again. */
const tap = (part: (handler: string, ...given: unknown[]) => void, name: string) => { part("onKeyDown", key(name)); part("onKeyUp", key(name)); };
const contrast = (value: number): RawRecipe => ({ ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, contrast: value } });

test("eight quick key steps are sent as one change, the last, 300 ms after them or when the control is left", timed(async () => {
  for (const part of ["range", "box"] as const) {
    const w = setup();
    w.state(photo("p1"));
    const control = w.live(slider("contrast"));
    for (let step = 1; step <= 8; step += 1) {
      tap(control[part], "ArrowUp");
      assert.deepEqual(w.raw().shown?.recipe, contrast(step), part); // shown at once
      mock.timers.tick(100);
    }
    assert.deepEqual(w.sent, [], part);
    mock.timers.tick(200);
    assert.deepEqual(w.sent, [["p1", contrast(8)]], part);
    mock.timers.tick(1000);
    control[part]("onBlur");
    assert.equal(w.sent.length, 1, part);
    tap(control[part], "ArrowUp");
    control[part]("onBlur");
    assert.deepEqual(w.sent.slice(1), [["p1", contrast(9)]], part);
    mock.timers.tick(1000);
    assert.equal(w.sent.length, 2, part);
  }
}));

test("Enter in the number box and the end of a drag are sent at once, and once", timed(async () => {
  const w = setup();
  w.state(photo("p1"));
  const { box, range } = w.live(slider("contrast"));
  box("onChange", typed("5"));
  box("onKeyDown", key("Enter"));
  assert.deepEqual(w.sent, [["p1", contrast(5)]]);
  range("onPointerDown");
  for (const value of ["10", "20"]) range("onChange", typed(value));
  assert.equal(w.sent.length, 1);
  w.pointerup();
  assert.deepEqual(w.sent.slice(1), [["p1", contrast(20)]]);
  mock.timers.tick(1000);
  assert.equal(w.sent.length, 2);
}));

test("a number typed and not entered is sent when the window goes away, the panel is hidden, or the photo is left first", timed(async () => {
  const ways: ((w: ReturnType<typeof setup>, unmount: () => void) => void)[] = [
    (w) => w.pagehide(), (_w, unmount) => unmount(),
    (w, unmount) => { w.state(photo("p2")); unmount(); }, (w, unmount) => { w.close(); unmount(); },
  ];
  for (const [i, go] of ways.entries()) {
    const w = setup();
    w.state(photo("p1"));
    const { box, unmount } = w.live(slider("contrast"));
    box("onChange", typed("5"));
    assert.deepEqual(w.sent, []);
    go(w, unmount);
    assert.deepEqual(w.sent, [["p1", contrast(5)]], `way ${i}`);
    mock.timers.tick(1000);
    assert.equal(w.sent.length, 1, `way ${i}`);
  }
}));

test("an export started with a number typed and not entered uses that number", async () => {
  const w = setup();
  w.state(photo("p1"));
  const { box } = w.live(slider("contrast"));
  box("onChange", typed("5"));
  assert.equal(await w.export(), null);
  assert.deepEqual([w.calls, w.sent], [["setRaw", "exportPhotos"], [["p1", contrast(5)]]]);
  box("onBlur");
  assert.equal(w.sent.length, 1);
});

/** The open photo as pick mode needs it: developed, with its picture. */
const pickable = (id = "p1") => ({ ...photo(id, 0, { recipeKey: "0123456789abcdef", ...REPORTED, upgradeExposure: null }), status: "ready", screenUrl: "retouch://media/x" }) as PhotoView;
const FOUND: Result<WbValue> = { ok: true, value: { temp: 4800, tint: 6 } };
const DARK = "That point is too dark to read. Pick a brighter grey or white area.";
const TOO_DARK: Result<WbValue> = { ok: false, code: "refused", message: DARK };
/** Some turns in which something that must not happen could happen. What must come is waited for with `until`. */
const aWhile = async () => { for (let i = 0; i < 3; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };
/** A photo with pick mode on and one point clicked: the engine has not answered. */
function asking() {
  const w = setup();
  w.state(pickable());
  w.act(() => w.pick().toggle());
  w.act(() => w.pick().point(0.5, 0.5));
  assert.deepEqual([w.pick().on, w.calls.splice(0)], [true, ["rawNeutral"]]);
  return w;
}

test("an export started while a neutral point is read waits for the answer and has it", async () => {
  const w = asking();
  const exported = w.export();
  await aWhile();
  assert.deepEqual(w.calls, []);
  w.answers[0]!(FOUND);
  assert.equal(await exported, null);
  assert.deepEqual(w.calls, ["setRaw", "exportPhotos"]);
  assert.deepEqual(w.sent, [["p1", { ...DEFAULT_RECIPE, wb: { mode: "custom", temp: 4800, tint: 6 } }]]);
});

test("a number typed meanwhile is in that export too", async () => {
  const w = asking();
  w.live(slider("contrast")).box("onChange", typed("5"));
  const exported = w.export();
  // The window draws the change before the submit event of the Export box is over; here the export is no event.
  await until(() => isDeepStrictEqual(w.raw().shown?.recipe, contrast(5)), "the number typed, drawn");
  await aWhile();
  assert.deepEqual(w.calls, ["setRaw"]);
  w.answers[0]!(FOUND);
  assert.equal(await exported, null);
  assert.deepEqual(w.calls, ["setRaw", "setRaw", "exportPhotos"]);
  assert.deepEqual(w.sent[1], ["p1", { ...contrast(5), wb: { mode: "custom", temp: 4800, tint: 6 } }]);
});

test("a refused or failed point does not stop the export, and its text shows", async () => {
  const w = asking();
  const exported = w.export();
  w.answers[0]!(TOO_DARK);
  assert.equal(await exported, null);
  assert.deepEqual(w.calls, ["exportPhotos"]);
  await until(() => w.pick().line === DARK, "the refusal's words");
  assert.deepEqual([w.pick().on, w.pick().line], [true, DARK]);
});

test("an export does not wait for a point whose pick mode has ended, before it or meanwhile", async () => {
  for (const before of [true, false]) {
    const w = asking();
    if (before) w.act(() => w.pick().toggle());
    const exported = w.export();
    await aWhile();
    if (!before) w.act(() => w.pick().toggle());
    assert.equal(await exported, null);
    w.answers[0]!(FOUND);
    await aWhile();
    assert.deepEqual(w.calls, ["exportPhotos"]);
  }
});

test("a change that is refused stops the export at once, also while a point is read", async () => {
  const w = asking();
  w.reply.now = REFUSED;
  w.act(() => w.raw().move(contrast(5)));
  assert.equal(await w.export(), "That request isn’t valid.");
  assert.deepEqual(w.calls, ["setRaw"]);
});

test("the session gives the Export box the flush that waits for the eyedropper too", () => {
  const source = readFileSync(new URL("../src/renderer/session-view.tsx", import.meta.url), "utf8");
  assert.match(source, /<ExportDialog [^>]*flush=\{rawPick\.flush\}/);
});

const GENERIC = "Temperature is approximate for this camera.";
test("the note about an approximate Temperature stays while the white balance changes, and is the photo's own", () => {
  const w = setup();
  const noted = () => w.has(button(GENERIC));
  const generic = (id: string, over: Partial<RawSettings> = {}) => photo(id, 0, { wb: { temp: 5122, tint: -3, source: "generic" }, asShot: { temp: 5122, tint: -3 }, ...over });
  w.state(generic("p1"));
  assert.equal(noted(), true);
  w.use(slider("temp"), "onMove", 6000);
  assert.deepEqual([w.raw().shown?.wb, noted()], [null, true]);
  w.use(slider("temp"), "onSettle");
  w.state(generic("p1", { recipe: w.sent[0]![1], wb: null, state: "developing" }));
  assert.equal(noted(), true);
  w.state(photo("p2", 0, REPORTED));
  assert.equal(noted(), false);
  w.state(photo("p3", 0, { wb: null })); // nothing known yet
  assert.equal(noted(), false);
  w.state(generic("p1", { wb: null, state: "developing" }));
  assert.equal(noted(), true);
});

const eyedropper = (props: Props) => props["aria-label"] === "Pick a neutral point";
/** A press of the eyedropper button, which has the focus then; whether it still has it afterwards. */
function press(w: ReturnType<typeof setup>, detail: number): boolean {
  let focused = true;
  w.use(eyedropper, "onClick", { detail, currentTarget: { blur: () => { focused = false; } } });
  return focused;
}

test("the eyedropper button gives the focus away after a mouse click, so Space does not press it again; a key keeps it", () => {
  const w = setup();
  w.state(pickable());
  if (press(w, 1)) press(w, 0); // Space presses the button that has the focus
  assert.equal(w.pick().on, true);
  assert.equal(press(w, 0), true);
  assert.equal(w.pick().on, false);
});

test("closing the Colour group ends pick mode; opening it, and the Light group, leave it alone", () => {
  const w = setup();
  w.state(pickable());
  press(w, 1);
  w.use(named("Light"), "onToggle");
  assert.equal(w.pick().on, true);
  w.use(named("Colour"), "onToggle");
  assert.equal(w.pick().on, false);
  w.use(named("Colour"), "onToggle");
  assert.equal(w.pick().on, false);
});
