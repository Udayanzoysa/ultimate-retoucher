import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { build } from "esbuild";

const APP = join(import.meta.dirname, "..");
type Bundle = { createElement: (type: unknown, props: object) => unknown; renderToStaticMarkup: (element: unknown) => string } & Record<string, unknown>;

/**
 * The static markup of one component of a .tsx file, for node:test. The file is bundled in memory together with React, so
 * component and renderer share one React; `window.retouch` is empty.
 */
export async function markupOf(file: string, name: string): Promise<(props: Record<string, unknown>) => string> {
  const contents = `export { createElement } from "react"; export { renderToStaticMarkup } from "react-dom/server"; export * from ${JSON.stringify(`./${file}`)};`;
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: APP, loader: "ts" }, bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
  });
  const module = { exports: {} as Bundle };
  new Function("module", "exports", "require", "window", outputFiles[0]!.text)(module, module.exports, createRequire(import.meta.url), { retouch: {} });
  const { createElement, renderToStaticMarkup } = module.exports;
  assert.equal(typeof module.exports[name], "function", `${file} exports ${name}`);
  return (props) => renderToStaticMarkup(createElement(module.exports[name], props));
}

/** The first opening tag in `html` that contains `part`; fails the test when there is none. */
export function tagWith(html: string, part: string): string {
  const tag = html.match(/<[^>]+>/g)?.find((one) => one.includes(part));
  assert.ok(tag, `no tag with ${part} in ${html}`);
  return tag;
}

/** React's part of a component without a DOM: hooks kept by their order, and elements as plain objects. */
const STAND_IN = `
  let slots = [], at = 0, changed = false, effects = [];
  const slot = (make) => { const i = at++; if (!(i in slots)) slots[i] = make(); return i; };
  export function useState(initial) {
    const i = slot(() => initial);
    return [slots[i], (next) => { if (!Object.is(next, slots[i])) { slots[i] = next; changed = true; } }];
  }
  export function useRef(initial) { return slots[slot(() => ({ current: initial }))]; }
  export function useEffect(effect) { slot(() => effects.push(effect)); }
  export const useLayoutEffect = useEffect;
  export function useId() { return "id"; }
  export const jsx = (type, props) => ({ type, props }), jsxs = jsx, Fragment = "fragment";
  export function mount(component, initial) {
    slots = []; effects = [];
    let props = initial, cleanups = [];
    const draw = () => {
      let tree;
      do { changed = false; at = 0; tree = component(props); } while (changed);
      cleanups.push(...effects.splice(0).map((effect) => effect()));
      return tree;
    };
    draw();
    return {
      draw,
      update: (more) => { props = { ...props, ...more }; draw(); },
      unmount: () => { for (const clean of cleanups.splice(0)) clean?.(); },
    };
  }
`;

export type Element = { type: unknown; props: Record<string, any> };
export type Mounted = {
  /** The first element of this tag that fits, drawn now; undefined when there is none. */
  find(tag: string, fits?: (props: Record<string, any>) => boolean): Element | undefined;
  update(props: Record<string, unknown>): void;
  unmount(): void;
};

/**
 * One component of a .tsx file, mounted without a DOM, so a test can call its handlers as React would. Refs to elements
 * stay empty unless the test sets them; `window` and `requestAnimationFrame` are the ones given.
 */
export async function mounterOf(file: string, name: string): Promise<(props: Record<string, unknown>, window: EventTarget) => Mounted> {
  const contents = `export { mount } from "react"; export * from ${JSON.stringify(`./${file}`)};`;
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: APP, loader: "ts" }, bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic", logLevel: "error",
    plugins: [{
      name: "react-stand-in",
      setup(plugin) {
        plugin.onResolve({ filter: /^react(\/jsx-runtime)?$/ }, () => ({ path: "react", namespace: "stand-in" }));
        plugin.onLoad({ filter: /.*/, namespace: "stand-in" }, () => ({ contents: STAND_IN, loader: "js" }));
      },
    }],
  });
  return (props, window) => {
    const module = { exports: {} as any };
    new Function("module", "exports", "window", "requestAnimationFrame", outputFiles[0]!.text)(module, module.exports, window, (run: () => void) => run());
    assert.equal(typeof module.exports[name], "function", `${file} exports ${name}`);
    const mounted = module.exports.mount(module.exports[name], props);
    const search = (node: any, tag: string, fits: (props: Record<string, any>) => boolean): Element | undefined => {
      if (Array.isArray(node)) return node.map((one) => search(one, tag, fits)).find(Boolean);
      if (!node || typeof node !== "object") return undefined;
      return node.type === tag && fits(node.props) ? node : search(node.props.children, tag, fits);
    };
    return { find: (tag, fits = () => true) => search(mounted.draw(), tag, fits), update: mounted.update, unmount: mounted.unmount };
  };
}
