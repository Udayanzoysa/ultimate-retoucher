import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";
import type { AccountState, AppState, PhotoView, Result } from "../src/shared/contract.ts";
import { defaultCloudTools } from "../src/shared/cloud-tools.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, type RawRecipe } from "../src/shared/raw.ts";
import { DEFAULT_RETOUCH } from "../src/shared/retouch.ts";
import { DEFAULT_SKIN_MASK } from "../src/shared/skin-mask.ts";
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
const stateOf = (account: AccountState) => ({
  sessions: [], exports: {}, templates: [TEMPLATE], tools: null, account: { state: account, offlineCredits: null, balance: null },
  current: { id: "s", name: "S", kind: "folder", engine: "local", photos: [PHOTO, { ...PHOTO, id: "p2" }] },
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

/** The session on screen with its photo open and the Camera RAW row open. `calls`: what the window asked the main process for, and the answers. */
function setup(account: AccountState = "ok") {
  const calls: string[] = [];
  const sent: RawRecipe[] = [];
  const answers: ((result: Result<void>) => void)[] = [];
  const view = new EventTarget();
  const retouch = new Proxy({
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
  new Function("module", "exports", "require", "window", "document", outputFiles[0]!.text)(module, module.exports, createRequire(import.meta.url), view, page);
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
  const state = stateOf(account);
  flushSync(() => createRoot(box).render(createElement(Session, { state, session: state.current, act: (call: unknown) => call, children: null })));
  const find = (place: keyof typeof drawn, fits: (props: Props) => boolean) => {
    const props = propsWith(drawn[place], fits);
    assert.ok(props, `${place}: no ${fits}`);
    return props;
  };
  const use = (place: keyof typeof drawn, fits: (props: Props) => boolean, handler: string, ...given: unknown[]) =>
    flushSync(() => find(place, fits)[handler](...given));
  const openPhoto = (id: string) => use("session", (props) => "onOpen" in props && "gridRef" in props, "onOpen", id);
  openPhoto("p1");
  return {
    calls, sent, answers, find, use, openPhoto,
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
