import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../theme-init.js", import.meta.url), "utf8");

interface Setup {
  key?: string | null;
  stored?: string | null;
  throwing?: boolean;
  prefersDark: boolean;
}

function run(s: Setup): string | undefined {
  let theme: string | undefined;
  const key = s.key === undefined ? "ur-appearance" : s.key;
  const context = {
    document: {
      currentScript: {
        getAttribute: (name: string) => (name === "data-key" ? key : null),
      },
      documentElement: {
        setAttribute: (name: string, value: string) => {
          if (name === "data-theme") theme = value;
        },
      },
    },
    localStorage: {
      getItem: () => {
        if (s.throwing) throw new Error("blocked");
        return s.stored ?? null;
      },
    },
    matchMedia: () => ({ matches: s.prefersDark }),
  };
  assert.doesNotThrow(() => vm.runInNewContext(source, context));
  return theme;
}

test("saved dark gives dark", () => {
  assert.equal(run({ stored: "dark", prefersDark: false }), "dark");
});

test("saved light with a dark computer gives light", () => {
  assert.equal(run({ stored: "light", prefersDark: true }), "light");
});

test("no key and a dark computer gives dark", () => {
  assert.equal(run({ key: null, stored: "light", prefersDark: true }), "dark");
});

test("no key and a light computer gives light", () => {
  assert.equal(run({ key: null, prefersDark: false }), "light");
});

test("nothing saved follows the computer", () => {
  assert.equal(run({ prefersDark: true }), "dark");
  assert.equal(run({ prefersDark: false }), "light");
});

test("a throwing localStorage gives the computer's theme", () => {
  assert.equal(run({ throwing: true, prefersDark: true }), "dark");
  assert.equal(run({ throwing: true, prefersDark: false }), "light");
});

test("a saved value that is not one of the choices gives the computer's theme", () => {
  assert.equal(run({ stored: "blue", prefersDark: true }), "dark");
  assert.equal(run({ stored: "blue", prefersDark: false }), "light");
});
