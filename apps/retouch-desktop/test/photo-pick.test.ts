import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import type { PhotoView, Result } from "../src/shared/contract.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, RAW_WORDS, type RawRecipe, type WbValue } from "../src/shared/raw.ts";
import { DEFAULT_RETOUCH } from "../src/shared/retouch.ts";

// Pick mode on the open photo: `useRaw`, `useRawPick` and `OpenPhoto`, joined as the session joins them and run by the real
// React in a window with just the parts they ask for. A test presses on the stage by calling its handlers.
type Props = Record<string, any>;
const { outputFiles } = await build({
  stdin: {
    contents: `export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client";
      export { useRaw } from "./src/renderer/raw-panel.tsx"; export { useRawPick } from "./src/renderer/use-raw-pick.ts";
      export { OpenPhoto } from "./src/renderer/photo-view.tsx";`,
    resolveDir: join(import.meta.dirname, ".."), loader: "ts",
  },
  bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
});

const OK: Result<void> = { ok: true, value: undefined };
const FOUND: Result<WbValue> = { ok: true, value: { temp: 4800, tint: 6 } };
const DARK = "That point is too dark to read. Pick a brighter grey or white area.";
/** The stage on the screen; its padding is 16 px, so the box for the photo is 600 × 400 around (616, 256). */
const STAGE = { left: 300, top: 40, width: 632, height: 432 };
const CENTRE = { x: 616, y: 256 };
const FIT = 0.125; // the 4000 × 3000 photo is 500 × 375 on the screen
const STROKES = { listen: () => () => {} };
const photoOf = (id: string): PhotoView => ({
  id, name: "a.cr3", status: "ready", screenUrl: `retouch://media/${id}`, width: 4000, height: 3000,
  raw: { ...NOTHING_REPORTED, recipe: DEFAULT_RECIPE, recipeKey: "0123456789abcdef", camera: { make: "", model: "" }, profiles: [], state: "ready", message: null,
    wb: { temp: 5122, tint: -3, source: "camera" }, asShot: { temp: 5122, tint: -3 } },
}) as unknown as PhotoView;

function propsWith(node: any, fits: (props: Props) => boolean): Props | undefined {
  if (Array.isArray(node)) return node.map((one) => propsWith(one, fits)).find(Boolean);
  if (!node || typeof node !== "object") return undefined;
  return fits(node.props) ? node.props : propsWith(node.props.children, fits);
}

function setup(over: { id?: string; scale?: number; before?: boolean; pan?: { x: number; y: number } } = {}) {
  const now = { id: "p1", scale: FIT, before: false, allowed: true, ...over };
  let pan = { id: now.id, scale: now.scale, x: 0, y: 0, ...over.pan };
  const asked: [string, number, number][] = [];
  const answers: ((result: Result<WbValue>) => void)[] = [];
  const sent: [string, RawRecipe][] = [];
  let zooms = 0;
  let stage: { props: Props } = { props: {} };
  let pick: Props = {};
  const view = Object.assign(new EventTarget(), {
    devicePixelRatio: 1, HTMLIFrameElement: class {},
    retouch: {
      setRaw: async (id: string, recipe: RawRecipe) => { sent.push([id, recipe]); return OK; },
      rawNeutral: (id: string, x: number, y: number) => new Promise((resolve) => { asked.push([id, x, y]); answers.push(resolve); }),
    },
  });
  const page = Object.assign(new EventTarget(), { nodeType: 9, defaultView: view, activeElement: null });
  const box = Object.assign(new EventTarget(), {
    nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: page, textContent: "",
  });
  const held = new Set<number>();
  const section = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => STAGE, setPointerCapture: (id: number) => held.add(id), hasPointerCapture: (id: number) => held.has(id),
    releasePointerCapture: (id: number) => held.delete(id),
  });
  const imageProps = () => propsWith(stage, (props) => String(props.className).startsWith("stage-image"))!;
  // The picture is where the style that was drawn puts it: its middle is the stage's, moved by the pan.
  const img = {
    getBoundingClientRect: () => {
      const { width, height, transform } = imageProps().style;
      const [x, y] = [...transform.matchAll(/\+ (-?[\d.]+)px/g)].map((one: string[]) => Number(one[1])) as [number, number];
      return { left: CENTRE.x + x - width / 2, top: CENTRE.y + y - height / 2, width, height };
    },
  };
  const module = { exports: {} as any };
  const given = {
    module, exports: module.exports, require: createRequire(import.meta.url), window: view, document: page, cancelAnimationFrame: () => {},
    ResizeObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ paddingLeft: "16px", paddingRight: "16px", paddingTop: "16px", paddingBottom: "16px" }),
  };
  new Function(...Object.keys(given), outputFiles[0]!.text)(...Object.values(given));
  const { createElement, createRoot, flushSync, OpenPhoto, useRaw, useRawPick } = module.exports;
  const photos: Record<string, PhotoView> = { p1: photoOf("p1"), p2: photoOf("p2") };
  const Probe = () => {
    const photo = photos[now.id]!;
    pick = useRawPick(photo, useRaw(photo, (call: unknown) => call), now.allowed);
    stage = OpenPhoto({
      photo, onFind: null, scale: now.scale, onBox: () => {}, onStep: () => {}, onToggle: () => { zooms += 1; }, tools: null, settings: DEFAULT_RETOUCH,
      before: now.before, act: (call: unknown) => call, strokes: STROKES, pan, onPan: (next: typeof pan) => { pan = next; again(); },
      pick: pick.on ? { line: pick.line, onPoint: pick.point } : null,
    });
    stage.props.ref.current = section;
    imageProps().ref.current = img;
    return null;
  };
  const root = createRoot(box);
  let drawing = false;
  const again = () => { if (!drawing) draw(); };
  const draw = () => {
    drawing = true;
    // Twice: an effect may have moved the pan, which the session holds.
    try { for (let i = 0; i < 2; i += 1) flushSync(() => root.render(createElement(Probe, {}))); } finally { drawing = false; }
  };
  draw();
  const send = (handler: string, type: string, x: number, y: number, button = 0) =>
    flushSync(() => stage.props[handler]?.({ type, button, clientX: x, clientY: y, pointerId: 1, altKey: false, currentTarget: section }));
  const w = {
    asked, sent, zooms: () => zooms, pan: () => [pan.x, pan.y], on: () => pick.on as boolean, className: () => stage.props.className as string,
    line: () => propsWith(stage, (props) => String(props.className).includes("raw-pick-line"))?.children as string | undefined,
    toggle: () => { flushSync(() => pick.toggle()); draw(); },
    end: () => { flushSync(() => pick.end()); draw(); },
    set: (more: Partial<typeof now>) => { Object.assign(now, more); draw(); },
    down: (x: number, y: number, button = 0) => send("onPointerDown", "pointerdown", x, y, button),
    move: (x: number, y: number) => send("onPointerMove", "pointermove", x, y),
    up: (x: number, y: number) => send("onPointerUp", "pointerup", x, y),
    cancel: (x: number, y: number) => send("onPointerCancel", "pointercancel", x, y),
    click: (x: number, y: number) => { w.down(x, y); w.up(x, y); },
    doubleClick: () => send("onDoubleClick", "dblclick", CENTRE.x, CENTRE.y),
    /** The engine's answer to the last question, and React's work after it. */
    answer: async (result: Result<WbValue>) => {
      answers.at(-1)!(result);
      for (let i = 0; i < 3; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
      draw();
    },
  };
  return w;
}

test("a click in pick mode asks for its point, in Before and After, at Fit and zoomed and panned, and the answer is stored as Custom", async () => {
  for (const before of [false, true]) {
    // Zoomed in, the picture is 2000 × 1500 with its left top corner at (616 + 300 − 1000, 256 − 200 − 750).
    for (const [scale, pan, x, y] of [[FIT, { x: 0, y: 0 }, 491, 349.75], [0.5, { x: 300, y: -200 }, 416, 431]] as const) {
      const w = setup({ before, scale, pan });
      w.toggle();
      assert.ok(w.className().split(" ").includes("in-pick"));
      assert.equal(w.line(), RAW_WORDS.pickLine);
      w.click(x, y);
      assert.deepEqual(w.asked, [["p1", 0.25, 0.75]]);
      assert.equal(w.line(), RAW_WORDS.pickReading);
      await w.answer(FOUND);
      assert.deepEqual(w.sent, [["p1", { ...DEFAULT_RECIPE, wb: { mode: "custom", temp: 4800, tint: 6 } }]]);
      assert.deepEqual([w.on(), w.line(), w.className().includes("in-pick")], [false, undefined, false]);
    }
  }
});

test("a refused point shows its message, stores nothing, and pick mode stays", async () => {
  const w = setup();
  w.toggle();
  w.click(CENTRE.x, CENTRE.y);
  await w.answer({ ok: false, code: "refused", message: DARK });
  assert.deepEqual([w.on(), w.line(), w.sent], [true, DARK, []]);
});

test("in pick mode a drag pans and does not pick, also when it comes back to where it began", () => {
  const w = setup({ scale: 0.5 });
  w.toggle();
  w.down(600, 250);
  w.move(602, 252); // still a click
  assert.deepEqual(w.pan(), [0, 0]);
  w.move(640, 230);
  assert.deepEqual(w.pan(), [40, -20]);
  w.move(600, 250);
  w.up(600, 250);
  assert.deepEqual([w.asked, w.pan(), w.on()], [[], [0, 0], true]);
  w.down(600, 250);
  w.move(602, 252);
  w.up(602, 252);
  assert.equal(w.asked.length, 1);
});

test("no pick: off the picture, with another button, cancelled, begun before pick mode, after it ended, or on another photo", () => {
  const { x, y } = CENTRE;
  const ways: Record<string, (w: ReturnType<typeof setup>) => void> = {
    "off the picture": (w) => { w.toggle(); w.click(CENTRE.x - 260, y); },
    "another button": (w) => { w.toggle(); w.down(x, y, 2); w.up(x, y); },
    cancelled: (w) => { w.toggle(); w.down(x, y); w.cancel(x, y); },
    "begun before pick mode": (w) => { w.set({ scale: 0.5 }); w.down(x, y); w.toggle(); w.up(x, y); },
    "ended while pressed": (w) => { w.toggle(); w.down(x, y); w.end(); w.up(x, y); },
    "not allowed any more": (w) => { w.toggle(); w.down(x, y); w.set({ allowed: false }); w.up(x, y); },
    "another photo": (w) => { w.toggle(); w.down(x, y); w.set({ id: "p2" }); w.toggle(); assert.ok(w.on()); w.up(x, y); },
    "no pick mode": (w) => w.click(x, y),
  };
  for (const [name, go] of Object.entries(ways)) {
    const w = setup();
    go(w);
    assert.deepEqual(w.asked, [], name);
  }
});

test("a double-click in pick mode does not zoom, also when the answer comes between its clicks; the next one zooms", async () => {
  const { x, y } = CENTRE;
  const waiting = setup();
  waiting.toggle();
  waiting.click(x, y);
  waiting.click(x, y);
  waiting.doubleClick();
  assert.deepEqual([waiting.zooms(), waiting.asked.length], [0, 1]);
  const w = setup();
  w.toggle();
  w.click(x, y);
  await w.answer(FOUND);
  assert.equal(w.on(), false);
  w.click(x, y);
  w.doubleClick();
  assert.equal(w.zooms(), 0);
  w.click(x, y);
  w.click(x, y);
  w.doubleClick();
  assert.equal(w.zooms(), 1);
});

test("without pick mode a press pans at once and a double-click zooms, as before", () => {
  const w = setup({ scale: 0.5 });
  w.down(600, 250);
  w.move(602, 251);
  assert.deepEqual(w.pan(), [2, 1]);
  w.up(602, 251);
  w.click(600, 250);
  w.click(600, 250);
  w.doubleClick();
  assert.deepEqual([w.asked, w.zooms()], [[], 1]);
});
