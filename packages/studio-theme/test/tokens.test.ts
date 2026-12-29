import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PAGE_COLOR } from "../src/theme.ts";

const css = readFileSync(new URL("../tokens.css", import.meta.url), "utf8").replace(
  /,\s+\[data-theme/g,
  ", [data-theme",
);

function block(selector: string): string {
  const start = css.indexOf(selector);
  assert.notEqual(start, -1, `selector ${selector} missing`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

function declarations(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+|color-scheme)\s*:\s*([^;]+);/g)) {
    assert.equal(out[m[1]], undefined, `${m[1]} defined twice in one block`);
    out[m[1]] = m[2].trim();
  }
  return out;
}

const light = declarations(block(':root, [data-theme="light"]'));
const dark = declarations(block('[data-theme="dark"]'));

const TABLE: Record<string, [string, string]> = {
  "--color-page": ["#161618", "#F6F6FA"],
  "--color-chrome": ["#1B1A1D", "#FFFFFF"],
  "--color-surface": ["#212025", "#FFFFFF"],
  "--color-surface-raised": ["#2A292E", "#F2F2F7"],
  "--color-border-subtle": ["#444452", "#D8D8E2"],
  "--color-accent": ["#9EB1FF", "#484D9D"],
  "--color-on-accent": ["#161618", "#FFFFFF"],
  "--color-text": ["#F3F2F8", "#20202A"],
  "--color-text-muted": ["#AEABB9", "#555568"],
  "--color-border-control": ["#747486", "#727383"],
  "--color-focus": ["#9EB1FF", "#484D9D"],
  "--color-photo-matte": ["#333333", "#333333"],
  "--color-success": ["#84DDB4", "#176348"],
  "--color-warning": ["#FFD492", "#805110"],
  "--color-danger": ["#FFA8B2", "#A13246"],
  "--color-info": ["#BDC8FF", "#40488C"],
  "--color-on-danger": ["#161618", "#FFFFFF"],
  "--color-overlay": ["rgb(0 0 0 / 0.55)", "rgb(0 0 0 / 0.55)"],
  "--shadow-pop": [
    "0 8px 24px rgb(0 0 0 / 0.4)",
    "0 8px 24px rgb(32 32 42 / 0.16)",
  ],
};

const SHARED: Record<string, string> = {
  "--font-ui": 'Inter, system-ui, "Segoe UI", sans-serif',
  "--font-display": "var(--font-ui)",
  "--text-meta": "0.75rem",
  "--text-ui": "0.875rem",
  "--text-body": "1rem",
  "--text-section": "1.25rem",
  "--text-title": "1.75rem",
  "--leading-meta": "1rem",
  "--leading-ui": "1.25rem",
  "--leading-body": "1.5rem",
  "--leading-section": "1.75rem",
  "--leading-title": "2.25rem",
  "--space-1": "4px",
  "--space-2": "8px",
  "--space-3": "12px",
  "--space-4": "16px",
  "--space-6": "24px",
  "--space-8": "32px",
  "--radius-control": "8px",
  "--radius-card": "12px",
};

test("every themed value matches the table, in both themes", () => {
  for (const [name, [d, l]] of Object.entries(TABLE)) {
    assert.equal(dark[name], d, `dark ${name}`);
    assert.equal(light[name], l, `light ${name}`);
  }
});

test("color-scheme is set per theme", () => {
  assert.equal(light["color-scheme"], "light");
  assert.equal(dark["color-scheme"], "dark");
});

test("both themes define the same set of names", () => {
  const strip = (o: Record<string, string>) => Object.keys(o).filter((k) => k.startsWith("--")).sort();
  const lightThemed = strip(light).filter((k) => !(k in SHARED));
  assert.deepEqual(lightThemed, strip(dark));
  assert.deepEqual(strip(dark), Object.keys(TABLE).sort());
});

test("shared tokens are defined once and carry the exact values", () => {
  for (const [name, value] of Object.entries(SHARED)) {
    assert.equal(light[name], value, name);
    assert.equal(dark[name], undefined, `${name} must not repeat in dark`);
  }
});

test("PAGE_COLOR equals the two page values", () => {
  assert.equal(PAGE_COLOR.light, light["--color-page"]);
  assert.equal(PAGE_COLOR.dark, dark["--color-page"]);
});

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const BACKGROUNDS = ["--color-page", "--color-chrome", "--color-surface", "--color-surface-raised"];

for (const [label, theme] of [["dark", dark], ["light", light]] as const) {
  test(`contrast in ${label}`, () => {
    for (const bg of BACKGROUNDS) {
      for (const fg of [
        "--color-text",
        "--color-text-muted",
        "--color-accent",
        "--color-success",
        "--color-warning",
        "--color-danger",
        "--color-info",
      ]) {
        const r = contrast(theme[fg], theme[bg]);
        assert.ok(r >= 4.5, `${label} ${fg} on ${bg} is ${r.toFixed(2)}`);
      }
      for (const fg of ["--color-border-control", "--color-focus"]) {
        const r = contrast(theme[fg], theme[bg]);
        assert.ok(r >= 3, `${label} ${fg} on ${bg} is ${r.toFixed(2)}`);
      }
    }
    assert.ok(contrast(theme["--color-on-danger"], theme["--color-danger"]) >= 4.5);
  });
}

test("exact contrast figures from the guide", () => {
  assert.equal(contrast(dark["--color-on-accent"], dark["--color-accent"]).toFixed(2), "8.77");
  assert.equal(contrast(light["--color-on-accent"], light["--color-accent"]).toFixed(2), "7.44");
  assert.equal(
    contrast(dark["--color-border-control"], dark["--color-surface-raised"]).toFixed(2),
    "3.15",
  );
  assert.equal(
    contrast(light["--color-border-control"], light["--color-surface-raised"]).toFixed(2),
    "4.19",
  );
});
