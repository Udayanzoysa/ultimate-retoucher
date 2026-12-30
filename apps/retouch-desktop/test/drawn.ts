import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { build } from "esbuild";

export type Drawn = { type: unknown; props: Record<string, any> };
type Component = (props: Record<string, unknown>) => unknown;
type Bundle = {
  createElement: (type: unknown, props: object) => unknown; flushSync: (run: () => void) => void;
  createRoot: (box: unknown) => { render: (element: unknown) => void };
} & Record<string, unknown>;

/** The text a customer reads in `node`. */
export function textOf(node: any): string {
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  return node && typeof node === "object" ? textOf(node.props.children) : "";
}

/** Every element of this tag in `node`, outermost first. */
export function elementsIn(node: any, tag: string): Drawn[] {
  if (Array.isArray(node)) return node.flatMap((one) => elementsIn(one, tag));
  if (!node || typeof node !== "object") return [];
  return [...(node.type === tag ? [node] : []), ...elementsIn(node.props.children, tag)];
}

/**
 * One component of a .tsx file, run by the real React without a DOM: a test reads the elements the component returned and
 * calls their handlers. Components inside it are not run. `retouch` is the bridge it finds on `window`.
 */
export async function drawnOf(file: string, name: string): Promise<(props: Record<string, unknown>, retouch?: object) => { tree(): unknown; act(run: () => void): void }> {
  const contents = `export { createElement } from "react"; export { flushSync } from "react-dom"; export { createRoot } from "react-dom/client"; export * from ${JSON.stringify(`./${file}`)};`;
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: join(import.meta.dirname, ".."), loader: "ts" }, bundle: true, write: false, format: "cjs", platform: "node", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
  });
  return (props, retouch = {}) => {
    const view = Object.assign(new EventTarget(), { retouch, HTMLIFrameElement: class {} });
    const page = Object.assign(new EventTarget(), { nodeType: 9, defaultView: view, activeElement: null, querySelector: () => null });
    const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: page, textContent: "" });
    const module = { exports: {} as Bundle };
    new Function("module", "exports", "require", "window", "document", outputFiles[0]!.text)(module, module.exports, createRequire(import.meta.url), view, page);
    const { createElement, createRoot, flushSync } = module.exports;
    assert.equal(typeof module.exports[name], "function", `${file} exports ${name}`);
    let tree: unknown = null;
    const Shown: Component = (given) => {
      tree = (module.exports[name] as Component)(given);
      return null;
    };
    flushSync(() => createRoot(box).render(createElement(Shown, props)));
    return { tree: () => tree, act: (run) => flushSync(run) };
  };
}
