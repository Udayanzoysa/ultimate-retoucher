import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { cropRect, cropTrims, drawCrop, FULL_CROP, lockCrop, moveCrop } from "../src/renderer/raw-crop.ts";
import { DEFAULT_RECIPE, parseRecipe } from "../src/shared/raw.ts";
import { hasRawCrop } from "../src/shared/raw-stage-c.ts";

test("crop accepts off-center selections and round trips as trims", () => {
  const rect = drawCrop({ x: 72, y: 54 }, { x: 92, y: 78 });
  const geometry = cropTrims(rect);
  assert.deepEqual(geometry, { left: 72, top: 54, right: 8, bottom: 22 });
  assert.deepEqual(cropRect(geometry), rect);
  assert.ok(hasRawCrop(parseRecipe({ ...DEFAULT_RECIPE, geometry })!));
  assert.equal(parseRecipe({ ...DEFAULT_RECIPE, geometry: { top: 54, bottom: 46 } }), null);
});
test("aspect lock and movement stay in the full-frame coordinates", () => {
  assert.deepEqual(lockCrop(FULL_CROP, 1, 2), { left: 25, right: 75, top: 0, bottom: 100 });
  assert.deepEqual(moveCrop({ left: 25, right: 75, top: 0, bottom: 100 }, 50, -50),
    { left: 50, right: 100, top: 0, bottom: 100 });
});
test("lens correction is optional and a known enum", () => {
  assert.deepEqual(parseRecipe({ ...DEFAULT_RECIPE, optics: { correction: 0 } }), DEFAULT_RECIPE);
  assert.deepEqual(parseRecipe({ ...DEFAULT_RECIPE, optics: { correction: 2 } }),
    { ...DEFAULT_RECIPE, optics: { correction: 2 } });
  assert.equal(parseRecipe({ ...DEFAULT_RECIPE, optics: { correction: 3 } }), null);
});

/** The value of `name` in the last rule whose selector is `selector`, spaces aside. */
function declared(css: string, selector: string, name: string): string {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((rule) => rule[1]!.replace(/\/\*[^]*?\*\//g, "").trim() === selector);
  const value = rules.flatMap((rule) => rule[2]!.split(";")).map((one) => one.split(/:(.*)/s)).findLast(([key]) => key!.trim() === name)?.[1];
  assert.ok(value, `${selector} sets ${name}`);
  return value.trim();
}
/** How light a colour is, for the contrast of two. */
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
/** `top` over `under`, as a switched-off button lies on the bar. */
const over = (top: string, under: string, opacity: number) => `#${[1, 3, 5].map((at) => Math.round(
  parseInt(top.slice(at, at + 2), 16) * opacity + parseInt(under.slice(at, at + 2), 16) * (1 - opacity)).toString(16).padStart(2, "0")).join("")}`;

test("the crop window's buttons and list have words that can be read in Light and in Dark", () => {
  const css = readFileSync(join(import.meta.dirname, "../src/renderer/raw.css"), "utf8");
  const tokens = readFileSync(join(import.meta.dirname, "../../../packages/studio-theme/tokens.css"), "utf8");
  // The window's own colour is white for its dark bar, and buttons and lists take over the colour around them.
  const own = ".raw-crop-toolbar :is(.button, select)";
  const token = (value: string) => value.match(/^var\((--[\w-]+)\)$/)![1]!;
  const [words, surface] = [token(declared(css, own, "color")), token(declared(css, own, "background"))];
  const bar = declared(css, ".raw-crop-toolbar", "background");
  const off = Number(declared(css, ".raw-crop-toolbar .button:disabled", "opacity"));
  for (const theme of [':root,\n[data-theme="light"]', '[data-theme="dark"]']) {
    const of = (name: string) => declared(tokens.replaceAll("\r\n", "\n"), theme, name);
    assert.ok(contrast(of(words), of(surface)) >= 4.5, theme);
    assert.ok(contrast(over(of(words), bar, off), over(of(surface), bar, off)) >= 4.5, `${theme}: switched off`);
    assert.ok(contrast(of("--color-focus"), of(surface)) >= 3, `${theme}: the focus ring, inside the button`);
  }
  assert.match(declared(css, ".raw-crop-toolbar :is(.button, select):focus-visible", "outline-offset"), /^-/);
});
