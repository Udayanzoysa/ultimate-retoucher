import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import type { PhotoView, Result } from "../src/shared/contract.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, RAW_WORDS, type RawRecipe, type RawRecipeV2, type RawSettings, type WbValue } from "../src/shared/raw.ts";
import { until } from "./until.ts";

// `useRawPick`, run by the real React in a window with just the parts React asks for, as raw-use.test.ts does.
type Pick = { on: boolean; can: boolean; line: string; toggle: () => void; end: () => void; point: (x: number, y: number) => void };
type Bundle = {
  createElement: (type: unknown, props: object) => unknown; flushSync: (run: () => void) => void;
  createRoot: (box: unknown) => { render: (element: unknown) => void; unmount: () => void };
  useRawPick: (photo: PhotoView | null, raw: { shown: RawSettings | null; change: (recipe: RawRecipe) => void }, allowed: boolean) => Pick;
};
const { outputFiles } = await build({
  stdin: {
    contents: `export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client";
      export { useRawPick } from "./src/renderer/use-raw-pick.ts";`,
    resolveDir: join(import.meta.dirname, ".."), loader: "ts",
  },
  bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
});

const FOUND: Result<WbValue> = { ok: true, value: { temp: 4800, tint: 6 } };
const DARK = "That point is too dark to read. Pick a brighter grey or white area.";
const lit = (exposure: number): RawRecipeV2 => ({ ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure } });
const picked = (exposure: number): RawRecipeV2 => ({ ...lit(exposure), wb: { mode: "custom", temp: 4800, tint: 6 } });
const settings = (exposure = 0, over: Partial<RawSettings> = {}): RawSettings => ({ ...NOTHING_REPORTED, recipe: lit(exposure),
  recipeKey: "0123456789abcdef", camera: { make: "", model: "" }, profiles: [], state: "ready", message: null, ...over });
const photo = (id: string) => ({ id, status: "ready", screenUrl: "retouch://media/x" }) as unknown as PhotoView; // nothing else is read
/** Some turns in which a late answer could still change something. What must come is waited for with `until`. */
const aWhile = async () => { for (let i = 0; i < 2; i += 1) await new Promise((resolve) => { setImmediate(resolve); }); };

type Screen = { open: PhotoView | null; shown: RawSettings | null; allowed: boolean };
const START: Screen = { open: photo("p1"), shown: settings(), allowed: true };

/** The hook on screen: `show` draws it with what changed, `changed` is what it gave to Camera RAW, `answer` the engine's reply to a click. */
function setup() {
  const asked: { photoId: string; answer: (result: Result<WbValue>) => void; fail: () => void }[] = [];
  const changed: RawRecipe[] = [];
  const view = new EventTarget();
  const rawNeutral = (photoId: string) => new Promise<Result<WbValue>>((answer, reject) => asked.push({ photoId, answer, fail: () => reject(new Error("x")) }));
  Object.assign(view, { retouch: { rawNeutral }, HTMLIFrameElement: class {} });
  const page = Object.assign(new EventTarget(), { nodeType: 9, defaultView: view, activeElement: null });
  const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: page, textContent: "" });
  const module = { exports: {} as Bundle };
  new Function("module", "exports", "require", "window", "document", outputFiles[0]!.text)(module, module.exports, createRequire(import.meta.url), view, page);
  const { createElement, createRoot, flushSync, useRawPick } = module.exports;
  let pick: Pick | null = null;
  const Probe = ({ open, shown, allowed }: Screen) => {
    pick = useRawPick(open, { shown, change: (recipe) => changed.push(recipe) }, allowed);
    return null;
  };
  const root = createRoot(box);
  let screen = START;
  const show = (more: Partial<Screen> = {}) => {
    screen = { ...screen, ...more };
    flushSync(() => root.render(createElement(Probe, screen)));
  };
  show();
  return {
    asked, changed, show, pick: () => pick!,
    act: (run: (control: Pick) => void) => flushSync(() => run(pick!)),
    close: () => flushSync(() => root.unmount()),
  };
}

test("useRawPick turns on and off for a photo it can pick from, and says what it is doing", () => {
  const w = setup();
  assert.deepEqual([w.pick().can, w.pick().on, w.pick().line], [true, false, RAW_WORDS.pickLine]);
  w.act((pick) => pick.toggle());
  assert.deepEqual([w.pick().on, w.pick().line], [true, RAW_WORDS.pickLine]);
  w.act((pick) => pick.point(0.5, 0.5));
  assert.deepEqual([w.asked.map((one) => one.photoId), w.pick().line], [["p1"], RAW_WORDS.pickReading]);
  w.act((pick) => pick.toggle());
  assert.equal(w.pick().on, false);
  w.act((pick) => pick.toggle());
  w.act((pick) => pick.end());
  assert.equal(w.pick().on, false);
});

test("useRawPick stays off for no photo and for one that can't be picked from", () => {
  for (const bad of [{ open: null, shown: null }, { shown: settings(0, { state: "failed" }) }]) {
    const w = setup();
    w.show(bad);
    w.act((pick) => pick.toggle());
    assert.deepEqual([w.pick().can, w.pick().on], [false, false]);
    w.show(START);
    assert.equal(w.pick().on, false); // nothing was kept for later
  }
});

test("useRawPick puts the answer on the recipe as it is then, and ends pick mode", async () => {
  const w = setup();
  w.act((pick) => pick.toggle());
  w.act((pick) => pick.point(0.5, 0.5));
  w.show({ shown: settings(1.5) }); // a slider moved while the engine was asked
  w.asked[0]!.answer(FOUND);
  await until(() => !w.pick().on, "the end of pick mode");
  assert.deepEqual([w.changed, w.pick().on], [[picked(1.5)], false]);
});

test("useRawPick shows why a point could not be used, also when the call itself fails, and stays on", async () => {
  const w = setup();
  w.act((pick) => pick.toggle());
  w.act((pick) => pick.point(0.1, 0.1));
  w.asked[0]!.answer({ ok: false, code: "refused", message: DARK });
  await until(() => w.pick().line === DARK, "the refusal's words");
  assert.deepEqual([w.pick().on, w.pick().line], [true, DARK]);
  w.act((pick) => pick.point(0.2, 0.2));
  w.asked[1]!.fail();
  await until(() => w.pick().line !== RAW_WORDS.pickReading, "the end of the question");
  assert.deepEqual([w.pick().on, w.pick().line, w.changed], [true, "Something went wrong. Please try again.", []]);
});

test("useRawPick ends pick mode by itself when the photo is left, can't be picked from or it is not allowed", async () => {
  const away: Partial<Screen>[] = [{ open: photo("p2") }, { open: null, shown: null }, { shown: settings(0, { state: "failed" }) }, { allowed: false }];
  for (const [i, go] of away.entries()) {
    const w = setup();
    w.act((pick) => pick.toggle());
    w.act((pick) => pick.point(0.5, 0.5));
    w.show(go);
    assert.equal(w.pick().on, false, `way ${i}`);
    w.show(START);
    assert.equal(w.pick().on, false, `way ${i}: it does not come back`);
    w.asked[0]!.answer(FOUND);
    await aWhile();
    assert.deepEqual(w.changed, [], `way ${i}: the late answer changes nothing`);
  }
});

test("useRawPick ends pick mode when the screen goes away: a late answer changes nothing", async () => {
  const w = setup();
  w.act((pick) => pick.toggle());
  w.act((pick) => pick.point(0.5, 0.5));
  w.close();
  w.asked[0]!.answer(FOUND);
  await aWhile();
  assert.deepEqual(w.changed, []);
});
