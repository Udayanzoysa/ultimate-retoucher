import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import type { AccountState, AppState, MenuState, PhotoView, Result } from "../src/shared/contract.ts";
import { defaultCloudTools } from "../src/shared/cloud-tools.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, type RawRecipe } from "../src/shared/raw.ts";
import { DEFAULT_RETOUCH, type RetouchSettings, type ToolId } from "../src/shared/retouch.ts";
import { DEFAULT_SKIN_MASK } from "../src/shared/skin-mask.ts";
import { withTick, type ToolValues } from "../src/renderer/cloud-state.ts";
import { until } from "./until.ts";

// The session view with its Retouch panel, the Camera RAW row and the Export box, run by the real React with the props they
// give each other. Nothing is drawn: a test finds a control in what each component returns and calls its handlers.
type Props = Record<string, any>;
type Component = (props: Props) => unknown;
type Bundle = {
  createElement: (type: unknown, props: object) => unknown; flushSync: (run: () => void) => void;
  createRoot: (box: unknown) => { render: (element: unknown) => void };
  SessionView: Component; RetouchPanel: Component; RawSection: Component; RawSlider: Component; ExportDialog: Component;
};
const { outputFiles } = await build({
  stdin: {
    contents: `export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client";
      export { SessionView } from "./src/renderer/session-view.tsx"; export { RetouchPanel } from "./src/renderer/retouch-panel.tsx";
      export { RawSection } from "./src/renderer/raw-panel.tsx"; export { RawSlider } from "./src/renderer/raw-slider.tsx"; export { ExportDialog } from "./src/renderer/export-dialog.tsx";`,
    resolveDir: join(import.meta.dirname, ".."), loader: "ts",
  },
  bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
});

const OK: Result<void> = { ok: true, value: undefined };
const REFUSED: Result<void> = { ok: false, code: "invalid", message: "That request isn’t valid." };
/** A developed RAW photo; the session has it twice, as p1 and p2. */
const PHOTO = {
  id: "p1", name: "camera.dng", folder: "", status: "ready", message: null, format: "raw", width: 188, height: 248, bits: 16, profile: "ProPhoto RGB",
  thumbUrl: null, screenUrl: "retouch://media/x", fromLightroom: false, exportStatus: null, exportEngine: null, paid: false, retouch: DEFAULT_RETOUCH,
  cloudTools: defaultCloudTools(), skinMask: DEFAULT_SKIN_MASK, takesTools: true,
  rawWorkspace: { editing: true, hasApplied: false },
  raw: { ...NOTHING_REPORTED, recipe: DEFAULT_RECIPE, recipeKey: "0123456789abcdef", camera: { make: "", model: "" }, profiles: [], state: "ready", message: null,
    wb: { temp: 5122, tint: -3, source: "camera" }, asShot: { temp: 5122, tint: -3 } },
} as PhotoView;
const TEMPLATE = { id: "t", name: "T", readyMade: true, summary: "", body: { fileType: "tiff", bits: 16, compression: "none", colourSpace: "adobe-rgb",
  size: { mode: "full" }, folder: { mode: "beside" } } };
const stateOf = (account: AccountState, photos: PhotoView[]) => ({
  sessions: [], exports: {}, templates: [TEMPLATE], tools: null, account: { state: account, offlineCredits: null, balance: null },
  current: { id: "s", name: "S", kind: "folder", engine: "local", photos },
}) as unknown as AppState;

/** The props of the first element that fits, in what a component returned. */
function propsWith(node: any, fits: (props: Props) => boolean): Props | undefined {
  if (Array.isArray(node)) return node.map((one) => propsWith(one, fits)).find(Boolean);
  if (!node || typeof node !== "object") return undefined;
  return fits(node.props) ? node.props : propsWith(node.props.children, fits);
}
/** Every element that fits, in what a component returned. */
function elementsWith(node: any, fits: (props: Props) => boolean): { key: string | null; props: Props }[] {
  if (Array.isArray(node)) return node.flatMap((one) => elementsWith(one, fits));
  if (!node || typeof node !== "object") return [];
  return fits(node.props) ? [node] : elementsWith(node.props.children, fits);
}
const named = (name: string) => (props: Props) => props["aria-label"] === name;
const says = (text: string) => (props: Props) => props.children === text;
/** The button that opens and closes the row or group with this name. */
const heading = (name: string) => (props: Props) => props.className === "tool-name" && propsWith(props.children, says(name)) !== undefined;

/**
 * The session on screen with its photo `open` (null: the photos), a new RAW with the Camera RAW row open. `calls`: what the
 * window asked the main process for, and the answers.
 */
function setup(account: AccountState = "ok", { photos = [PHOTO, { ...PHOTO, id: "p2" }], open = "p1" as string | null } = {}) {
  const calls: string[] = [];
  const sent: RawRecipe[] = [];
  const answers: ((result: Result<void>) => void)[] = [];
  const view = new EventTarget();
  let menu: MenuState | null = null;
  let command: (name: string) => void = () => {};
  const retouch = new Proxy({
    setMenuState: async (now: MenuState) => { menu = now; return OK; },
    onMenuCommand: (run: typeof command) => { command = run; return () => {}; },
    setRetouch: async (id: string, settings: RetouchSettings) => { calls.push(`${id}: Heal ${settings.heal.on ? "on" : "off"}`); return OK; },
    beginRawWorkspace: (id: string) => new Promise<Result<void>>((resolve) => { calls.push(`${id}: Camera RAW`); answers.push(resolve); }),
    setRaw: async (_id: string, recipe: RawRecipe) => {
      calls.push("setRaw");
      sent.push(recipe);
      const result = await new Promise<Result<void>>((resolve) => { answers.push(resolve); });
      calls.push("setRaw answered");
      return result;
    },
    finishRawWorkspace: async (_id: string, discard: boolean) => { calls.push(discard ? "discard" : "finish"); return OK; },
  } as Record<string, unknown>, { get: (known, name: string) => known[name] ?? (async () => REFUSED) }); // the rest is not looked at
  Object.assign(view, { retouch, HTMLIFrameElement: class {} });
  const page = Object.assign(new EventTarget(), { nodeType: 9, defaultView: view, activeElement: null, querySelector: () => null });
  const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: page, textContent: "" });
  const module = { exports: {} as Bundle };
  new Function("module", "exports", "require", "window", "document", "Element", "HTMLInputElement", outputFiles[0]!.text)(
    module, module.exports, createRequire(import.meta.url), view, page, class {}, class {}); // no key of a test comes from an element
  const { createElement, createRoot, flushSync, SessionView, RetouchPanel, RawSection, RawSlider, ExportDialog } = module.exports;

  /** What each component returned last. */
  const drawn: Record<"session" | "panel" | "row" | "dialog", unknown> = { session: null, panel: null, row: null, dialog: null };
  /** Runs `component` in a place of its own, and in it the ones `inside` finds in what it returned. */
  const run = (place: keyof typeof drawn, component: Component, inside: (tree: unknown) => unknown[] = () => []) => (props: Props) => {
    drawn[place] = component(props);
    return inside(drawn[place]);
  };
  const part = (type: unknown, props: Props | undefined) => (props ? createElement(type, props) : null);
  /** The sliders of the row by their control, each with the key the row gave it. */
  const sliders: Record<string, unknown> = {};
  const Slider = (props: Props) => {
    sliders[props.control] = RawSlider(props);
    return null;
  };
  const Row = run("row", RawSection, (tree) => elementsWith(tree, (props) => "control" in props).map(({ key, props }) => createElement(Slider, { ...props, key })));
  const Dialog = run("dialog", ExportDialog);
  const Panel = run("panel", RetouchPanel);
  const Session = run("session", SessionView, (tree) => [
    part(Row, propsWith(tree, (props) => "raw" in props && "pick" in props)),
    part(Panel, propsWith(tree, (props) => "processing" in props && "tools" in props)),
    part(Dialog, propsWith(tree, (props) => "flush" in props)),
  ]);
  const root = createRoot(box);
  /** A state from the main process, with these photos. */
  const show = (now: PhotoView[]) => {
    const state = stateOf(account, now);
    flushSync(() => root.render(createElement(Session, { state, session: state.current, act: (call: unknown) => call, children: null })));
  };
  show(photos);
  const find = (place: keyof typeof drawn, fits: (props: Props) => boolean) => {
    const props = propsWith(drawn[place], fits);
    assert.ok(props, `${place}: no ${fits}`);
    return props;
  };
  const use = (place: keyof typeof drawn, fits: (props: Props) => boolean, handler: string, ...given: unknown[]) =>
    flushSync(() => find(place, fits)[handler](...given));
  const openPhoto = (id: string) => use("session", (props) => "onOpen" in props && "gridRef" in props, "onOpen", id);
  if (open !== null) openPhoto(open);
  return {
    calls, sent, answers, find, use, openPhoto, show,
    /** What the app's menus can do, and one of their commands. */
    menu: () => menu!,
    command: (name: string) => flushSync(() => command(name)),
    /** Ctrl and a letter, pressed on the photos. */
    press: (key: string) => flushSync(() => void page.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }),
      { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }))),
    /** The id of the open photo, and its Retouch panel as the session view gives it. */
    openId: () => find("session", (props) => "onMaskMissing" in props).photo.id,
    panel: () => find("session", (props) => "processing" in props && "tools" in props),
    has: (place: keyof typeof drawn, fits: (props: Props) => boolean) => !!propsWith(drawn[place], fits),
    /** The number box of this control, as it is drawn now. */
    box: (control: string) => propsWith(sliders[control], (props) => props.type === "text")!,
    act: (run: () => void) => flushSync(run),
    eyedropper: () => use("row", named("Pick a neutral point"), "onClick", { detail: 1, currentTarget: { blur: () => {} } }),
    /** Whether a click on the photo is a pick now. */
    picking: () => find("session", (props) => "onMaskMissing" in props).pick !== null,
  };
}

const slider = (control: string) => (props: Props) => props.control === control;
/** Hands off right after Exposure was moved. */
function finishNow() {
  const w = setup();
  w.use("row", slider("exposure"), "onMove", 0.5);
  assert.deepEqual(w.calls, []); // the change waits for its quiet
  w.use("session", says("Open in Retoucher"), "onClick");
  return w;
}

test("Open in Retoucher flushes the pending Camera RAW edit before handing off", async () => {
  const w = finishNow();
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(w.calls, ["setRaw"]);
  assert.deepEqual(w.sent, [{ ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure: 0.5 } }]);
  w.answers[0]!(OK);
  await until(() => w.calls.includes("finish"), "the handoff");
  assert.deepEqual(w.calls, ["setRaw", "setRaw answered", "finish"]);
});

test("a refused RAW edit leaves the photo in Camera RAW", async () => {
  const w = finishNow();
  w.answers[0]!(REFUSED);
  await until(() => w.has("session", says("Open in Retoucher")), "the handoff button to return");
  assert.deepEqual(w.calls, ["setRaw", "setRaw answered"]);
});

test("pick mode ends when the Camera RAW row closes, the inspector is hidden, or another photo opens", () => {
  const ways: Record<string, (w: ReturnType<typeof setup>) => void> = {
    "the row closes": (w) => w.use("row", heading("Camera RAW"), "onClick"),
    "the panel is hidden": (w) => w.use("session", (props) => "onPanel" in props, "onPanel"),
    "another photo opens": (w) => w.openPhoto("p2"),
  };
  for (const [way, go] of Object.entries(ways)) {
    const w = setup();
    w.eyedropper();
    assert.equal(w.picking(), true, way);
    go(w);
    assert.equal(w.picking(), false, way);
  }
});

test("a locked licence leaves the Camera RAW workspace usable", () => {
  const w = setup("expired");
  assert.equal(w.find("session", (props) => props.className === "tool-list").disabled, false);
  assert.equal(w.has("session", (props) => "processing" in props && "tools" in props), false);
  w.eyedropper();
  assert.equal(w.picking(), true);
});

test("a number typed in a box and not entered is gone when another photo opens", () => {
  const w = setup();
  w.act(() => w.box("contrast").onChange({ currentTarget: { value: "5" } }));
  assert.equal(w.box("contrast").value, "5");
  w.openPhoto("p2");
  assert.equal(w.find("row", heading("Camera RAW"))["aria-expanded"], true);
  assert.equal(w.box("contrast").value, "0");
});

// ---------------------------------------------------------------- Undo and Redo beside Camera RAW

/** The same photo after "Open in Retoucher"; with Heal on; and in Camera RAW again. */
const APPLIED = { ...PHOTO, rawWorkspace: { editing: false, hasApplied: true } } as PhotoView;
const HEALED: PhotoView = { ...APPLIED, retouch: { ...DEFAULT_RETOUCH, heal: { ...DEFAULT_RETOUCH.heal, on: true } } };
const inRaw = (photo: PhotoView, dirty = false): PhotoView => ({ ...photo, rawWorkspace: { editing: true, hasApplied: true, dirty } });
const second = (photo: PhotoView): PhotoView => ({ ...photo, id: "p2" });
const answered = () => new Promise((resolve) => { setImmediate(resolve); });

/** Two applied RAW photos, Heal just switched on for the first: one Undo step. */
async function withHeal() {
  const w = setup("ok", { photos: [APPLIED, second(APPLIED)] });
  w.act(() => w.panel().onChange(HEALED.retouch, null));
  assert.deepEqual(w.calls.splice(0), ["p1: Heal on"]);
  await answered();
  w.show([HEALED, second(APPLIED)]);
  return w;
}

test("Undo and Redo inside Camera RAW change no retouch; the step is still there in Retoucher", async () => {
  const w = await withHeal();
  w.show([inRaw(HEALED), second(APPLIED)]);
  w.press("z");
  w.press("y");
  assert.deepEqual(w.calls, []);
  w.show([HEALED, second(APPLIED)]);
  w.press("z");
  assert.deepEqual(w.calls, ["p1: Heal off"]);
});

test("Undo beside a Camera RAW draft asks nothing and leaves the other photo as it is; later it opens that photo first", async () => {
  const w = await withHeal();
  w.openPhoto("p2");
  w.show([HEALED, second(inRaw(APPLIED, true))]);
  w.press("z");
  assert.deepEqual([w.calls, w.openId(), w.has("session", says("Apply Camera RAW changes?"))], [[], "p2", false]);
  w.show([HEALED, second(APPLIED)]);
  w.press("z");
  assert.deepEqual([w.calls, w.openId()], [["p1: Heal off"], "p1"]);
});

test("Undo of a photo that is in Camera RAW shows that photo and keeps the step", async () => {
  const w = await withHeal();
  w.openPhoto("p2");
  w.show([inRaw(HEALED), second(APPLIED)]);
  w.press("z");
  assert.deepEqual([w.calls, w.openId()], [[], "p1"]);
  w.show([HEALED, second(APPLIED)]);
  w.press("z");
  assert.deepEqual(w.calls, ["p1: Heal off"]);
});

test("after a crop is applied in Camera RAW, Undo and Redo bring no hand spot back; every other step stays, also when the crop was not applied", async () => {
  const placed: PhotoView = { ...HEALED, retouch: { ...HEALED.retouch, heal: { ...HEALED.retouch.heal, hand: [[0.5, 0.5, 0.01]] } } };
  const jpeg = (photo: PhotoView) => ({ ...second(photo), format: "jpeg", raw: null, rawWorkspace: undefined }) as PhotoView;
  const cropped = (photo: PhotoView): PhotoView => ({ ...photo, raw: { ...photo.raw!, recipe: { ...DEFAULT_RECIPE, geometry: { top: 30 } } } });
  const w = setup("ok", { photos: [APPLIED, jpeg(placed)] });
  const spots = () => w.panel().settings.heal.hand.length;
  /** A change of the open photo in the panel: one Undo step. */
  const change = async (to: PhotoView, then: PhotoView[]) => {
    w.act(() => w.panel().onChange(to.retouch, null));
    await answered();
    w.show(then);
  };
  /** Presses Ctrl + Z or Y and says how many spots the open photo has then; the main process answers with these photos. */
  const press = async (key: "z" | "y", then: PhotoView[]) => {
    w.press(key);
    const now = spots();
    await answered();
    w.show(then);
    return now;
  };
  w.openPhoto("p2");
  await change(HEALED, [APPLIED, jpeg(HEALED)]);
  w.openPhoto("p1");
  await change(HEALED, [HEALED, jpeg(HEALED)]); // no spot yet: right with any crop
  await change(placed, [placed, jpeg(HEALED)]);
  await change(HEALED, [HEALED, jpeg(HEALED)]);

  w.show([inRaw(HEALED), jpeg(HEALED)]);
  w.show([inRaw(cropped(HEALED), true), jpeg(HEALED)]); // the crop is chosen
  w.show([HEALED, jpeg(HEALED)]); // and left with Return without applying
  assert.equal(await press("z", [placed, jpeg(HEALED)]), 1, "nothing was cropped: Undo brings the spot back");
  assert.equal(await press("y", [HEALED, jpeg(HEALED)]), 0);

  w.show([inRaw(HEALED), jpeg(HEALED)]);
  w.show([inRaw(cropped(HEALED), true), jpeg(HEALED)]);
  w.show([cropped(HEALED), jpeg(HEALED)]); // applied
  w.calls.length = 0;
  assert.equal(await press("z", [cropped(APPLIED), jpeg(HEALED)]), 0);
  assert.equal(await press("z", [cropped(APPLIED), jpeg(placed)]), 1, "the other photo was not cropped");
  assert.deepEqual([w.openId(), w.calls.splice(0)], ["p2", ["p1: Heal off", "p2: Heal on"]]);
  assert.equal(await press("y", [cropped(APPLIED), jpeg(HEALED)]), 0);
  assert.equal(await press("y", [cropped(HEALED), jpeg(HEALED)]), 0);
  w.press("y");
  assert.deepEqual([w.openId(), spots(), w.calls.splice(0)], ["p1", 0, ["p2: Heal on", "p1: Heal on"]]);

  await change(placed, [cropped(placed), jpeg(HEALED)]); // a spot on the cropped picture; removed, undone, and the crop taken back
  await change(HEALED, [cropped(HEALED), jpeg(HEALED)]);
  assert.equal(await press("z", [cropped(placed), jpeg(HEALED)]), 1);
  assert.equal(await press("z", [cropped(HEALED), jpeg(HEALED)]), 0);
  w.show([inRaw(HEALED, true), jpeg(HEALED)]);
  w.show([HEALED, jpeg(HEALED)]);
  w.calls.length = 0;
  w.press("y");
  assert.deepEqual([w.openId(), spots(), w.calls], ["p1", 0, []], "its spots are left out of Redo too");
  assert.equal(await press("z", [APPLIED, jpeg(HEALED)]), 0);
  assert.deepEqual(w.calls, ["p1: Heal off"]);
});

test("after a crop, one press of Undo or Redo is still one change, also of the steps made beside a spot, a mark or a painted mask", async () => {
  const set = (tool: ToolId, part: object) => (now: ToolValues): ToolValues => ({ ...now, retouch: { ...now.retouch, [tool]: { ...now.retouch[tool], ...part } } });
  const work: [(now: ToolValues) => ToolValues, "places"?][] = [
    [set("heal", { on: true })],
    [set("heal", { hand: [[0.5, 0.5, 0.01]] }), "places"],
    [set("dodgeBurn", { on: true, amount: 40 })],
    [(now) => withTick(now, "mattifier", true)], // only Retouch4me Cloud has it
    [set("fabric", { on: true })],
    [set("fabric", { marks: [[0.4, 0.6, 0.02]] }), "places"],
    [set("volume", { on: true })],
    [set("volume", { mask: "0123456789abcdef" }), "places"],
    [set("eyeBrilliance", { on: true, amount: 70 })],
    [set("heal", { hand: [] }), "places"], // ✕ and ↺ All, as the app asks before a crop
    [set("fabric", { marks: [] }), "places"],
    [set("volume", { mask: null }), "places"],
  ];
  const start: ToolValues = { retouch: DEFAULT_RETOUCH, cloud: defaultCloudTools() };
  const photo = ({ retouch, cloud }: ToolValues, recipe: RawRecipe = DEFAULT_RECIPE): PhotoView => ({ ...APPLIED, retouch, cloudTools: cloud, raw: { ...APPLIED.raw!, recipe } });
  const w = setup("ok", { photos: [APPLIED] });
  let now = start;
  for (const [change] of work) {
    now = change(now);
    w.act(() => w.panel().onCloudChange(now, null));
    await answered();
    w.show([photo(now)]);
  }
  const crop: RawRecipe = { ...DEFAULT_RECIPE, geometry: { top: 30 } };
  w.show([inRaw(photo(now))]);
  w.show([inRaw(photo(now, crop), true)]);
  w.show([photo(now, crop)]);

  // What the photo had after each change, as if nothing had been placed on it: a tool that was ticked stays ticked.
  const had = work.filter(([, places]) => !places).reduce((all, [change]) => [...all, change(all.at(-1)!)], [start]);
  const press = async (key: "z" | "y") => {
    w.press(key);
    const shown: ToolValues = { retouch: w.panel().settings, cloud: w.panel().cloud };
    await answered();
    w.show([photo(shown, crop)]);
    return shown;
  };
  assert.deepEqual(now, had.at(-1));
  for (const before of [...had.slice(0, -1).reverse(), start]) assert.deepEqual(await press("z"), before);
  for (const after of [...had.slice(1), had.at(-1)]) assert.deepEqual(await press("y"), after);
});

test("Undo does nothing while Camera RAW is being opened", async () => {
  const w = await withHeal();
  w.act(() => w.find("session", (props) => "hasRaw" in props).onSelect("raw"));
  w.press("z");
  assert.deepEqual(w.calls, ["p1: Camera RAW"]);
  w.answers[0]!(REFUSED);
  await answered();
  w.press("z");
  assert.deepEqual(w.calls, ["p1: Camera RAW", "p1: Heal off"]);
});

// ---------------------------------------------------------------- RAW photos that were never opened in Retoucher

const submit = (props: Props) => props.type === "submit";

test("Export opens for new RAW photos alone, says what to do first, and exports nothing", () => {
  const w = setup("ok", { open: null });
  assert.deepEqual([w.menu().canExport, w.menu().canSaveBack], [true, false]);
  w.command("export");
  assert.ok(w.has("dialog", says("2 RAW photos are left out. Open each one and press Open in Retoucher first.")));
  assert.deepEqual([w.find("dialog", submit).disabled, w.find("dialog", submit).children], [true, "Export"]);
  assert.equal(w.has("dialog", named("This export")), false, "no facts of an export of no photos");
});

test("an export of other photos says how many RAW photos are left out; with none left out it says nothing", () => {
  const w = setup("ok", { open: null, photos: [PHOTO, second(APPLIED)] });
  w.command("export");
  assert.ok(w.has("dialog", says("1 RAW photo is left out. Open it and press Open in Retoucher first.")));
  assert.deepEqual([w.find("dialog", submit).disabled, w.find("dialog", submit).children], [false, "Export 1 photo"]);
  assert.ok(w.has("dialog", named("This export")));
  w.show([APPLIED, second(APPLIED)]);
  assert.equal(w.find("dialog", submit).children, "Export 2 photos");
  assert.equal(w.has("dialog", (props) => typeof props.children === "string" && props.children.includes("left out")), false);
});

test("the Export box and the Apply line tell a RAW photo that could not be developed to press Try again, which it has", () => {
  const failed = { ...PHOTO, takesTools: false, raw: { ...PHOTO.raw!, state: "failed" as const } };
  const line = "1 RAW photo is left out. It could not be developed: open it and press Try again.";
  const w = setup("ok", { open: null, photos: [APPLIED, second(failed)] });
  w.command("export");
  assert.ok(w.has("dialog", says(line)));
  assert.ok(setup("ok", { photos: [APPLIED, second(failed)] }).has("panel", (props) => props.className === "tool-note" && props.children === line));
  const opened = setup("ok", { photos: [failed] });
  assert.equal(opened.find("session", says("Open in Retoucher")).disabled, true);
  assert.ok(opened.has("row", says("Try again")));
});

test("Export stays off while Camera RAW is open", () => {
  assert.equal(setup().menu().canExport, false);
});

test("the Apply buttons say why a new RAW photo is left out, also when that leaves none", () => {
  const w = setup("ok", { photos: [APPLIED, { ...second(PHOTO), takesTools: false }] });
  const line = "1 RAW photo is left out. Open it and press Open in Retoucher first.";
  const button = w.find("panel", says("Apply to all photos"));
  assert.deepEqual([button.disabled, button.title], [true, line]);
  assert.ok(w.has("panel", (props) => props.className === "tool-note" && props.children === line));
  w.show([APPLIED, second(APPLIED)]);
  assert.equal(w.find("panel", says("Apply to all photos")).title, undefined);
  assert.equal(w.has("panel", (props) => props.children === line), false);
});

// ---------------------------------------------------------------- the way on from Camera RAW

test("the Camera RAW buttons stand first in the panel, above the part that scrolls", () => {
  const w = setup();
  const [top, body] = w.find("session", named("Camera RAW workspace")).children;
  assert.ok(propsWith(top, says("Open in Retoucher")));
  assert.equal(body.props.className, "raw-panel-body");
  assert.ok(propsWith(body, (props) => props.className === "tool-list"));
  assert.ok(propsWith(body, (props) => Object.keys(props).join() === "url"), "the histogram scrolls with the controls");
  assert.equal(propsWith(body, says("Open in Retoucher")), undefined);
  const css = readFileSync(join(import.meta.dirname, "../src/renderer/styles.css"), "utf8");
  assert.match(css, /\.info\.raw-panel \{[^}]*overflow: hidden/);
  assert.match(css, /\.raw-panel-body \{[^}]*min-height: 0[^}]*overflow-y: auto/);
});
