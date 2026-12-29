import { test } from "node:test";
import assert from "node:assert/strict";
import {
  APPEARANCES,
  PAGE_COLOR,
  applyTheme,
  browserStore,
  isAppearance,
  pageStorage,
  resolveTheme,
  startTheme,
} from "../src/theme.ts";
import type { AppearanceStore, ThemeMedia } from "../src/theme.ts";

function fakeRoot() {
  const attrs: Record<string, string> = {};
  return {
    attrs,
    setAttribute(name: string, value: string) {
      attrs[name] = value;
    },
  };
}

function fakeMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  const media: ThemeMedia & { matches: boolean; fire(): void; count(): number } = {
    matches,
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
    fire() {
      for (const l of [...listeners]) l();
    },
    count() {
      return listeners.size;
    },
  };
  return media;
}

function memoryStore(initial: "system" | "light" | "dark" = "system") {
  const writes: string[] = [];
  let value = initial;
  const store: AppearanceStore = {
    read: () => value,
    write(a) {
      value = a;
      writes.push(a);
    },
  };
  return { store, writes };
}

test("APPEARANCES lists system, light, dark and isAppearance checks them", () => {
  assert.deepEqual([...APPEARANCES], ["system", "light", "dark"]);
  assert.equal(isAppearance("dark"), true);
  assert.equal(isAppearance("blue"), false);
  assert.equal(isAppearance(null), false);
  assert.equal(isAppearance(undefined), false);
});

test("PAGE_COLOR holds the two page colours", () => {
  assert.deepEqual(PAGE_COLOR, { light: "#F6F6FA", dark: "#161618" });
});

test("resolveTheme covers all six input pairs", () => {
  assert.equal(resolveTheme("system", true), "dark");
  assert.equal(resolveTheme("system", false), "light");
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("light", false), "light");
  assert.equal(resolveTheme("dark", true), "dark");
  assert.equal(resolveTheme("dark", false), "dark");
});

test("applyTheme sets data-theme", () => {
  const root = fakeRoot();
  applyTheme(root, "dark");
  assert.equal(root.attrs["data-theme"], "dark");
});

test("browserStore reads system for a missing value, an invalid value and a throwing getItem", () => {
  const make = (get: () => string | null) =>
    browserStore({ getItem: get, setItem() {}, removeItem() {} }, "k");
  assert.equal(make(() => null).read(), "system");
  assert.equal(make(() => "blue").read(), "system");
  assert.equal(
    make(() => {
      throw new Error("blocked");
    }).read(),
    "system",
  );
  assert.equal(make(() => "dark").read(), "dark");
  assert.equal(make(() => "light").read(), "light");
});

test("browserStore write(system) removes the key, other values are saved, errors are swallowed", () => {
  const calls: string[] = [];
  const store = browserStore(
    {
      getItem: () => null,
      setItem: (k, v) => void calls.push(`set ${k}=${v}`),
      removeItem: (k) => void calls.push(`remove ${k}`),
    },
    "ur-appearance",
  );
  store.write("system");
  store.write("dark");
  assert.deepEqual(calls, ["remove ur-appearance", "set ur-appearance=dark"]);

  const throwing = browserStore(
    {
      getItem: () => null,
      setItem() {
        throw new Error("full");
      },
      removeItem() {
        throw new Error("blocked");
      },
    },
    "k",
  );
  assert.doesNotThrow(() => throwing.write("light"));
  assert.doesNotThrow(() => throwing.write("system"));
});

test("startTheme applies at once", () => {
  const root = fakeRoot();
  const { store } = memoryStore("dark");
  const c = startTheme({ store, root, media: fakeMedia(false) });
  assert.equal(root.attrs["data-theme"], "dark");
  assert.equal(c.appearance(), "dark");
  assert.equal(c.theme(), "dark");
  c.stop();
});

test("a media change re-applies on system and not on light", () => {
  const root = fakeRoot();
  const media = fakeMedia(false);
  const { store } = memoryStore("system");
  const c = startTheme({ store, root, media });
  assert.equal(root.attrs["data-theme"], "light");
  let notified = 0;
  c.subscribe(() => notified++);
  media.matches = true;
  media.fire();
  assert.equal(root.attrs["data-theme"], "dark");
  assert.equal(c.theme(), "dark");
  assert.equal(notified, 1);

  c.set("light");
  assert.equal(root.attrs["data-theme"], "light");
  const before = notified;
  media.matches = false;
  media.fire();
  media.matches = true;
  media.fire();
  assert.equal(root.attrs["data-theme"], "light");
  assert.equal(notified, before);
  c.stop();
});

test("set writes the store, applies and notifies; unsubscribe works", () => {
  const root = fakeRoot();
  const { store, writes } = memoryStore("system");
  const c = startTheme({ store, root, media: fakeMedia(false) });
  let n = 0;
  const off = c.subscribe(() => n++);
  c.set("dark");
  assert.deepEqual(writes, ["dark"]);
  assert.equal(root.attrs["data-theme"], "dark");
  assert.equal(c.appearance(), "dark");
  assert.equal(n, 1);
  off();
  c.set("light");
  assert.equal(n, 1);
  c.stop();
});

test("stop removes the media listener", () => {
  const media = fakeMedia(false);
  const { store } = memoryStore();
  const c = startTheme({ store, root: fakeRoot(), media });
  assert.equal(media.count(), 1);
  c.stop();
  assert.equal(media.count(), 0);
});

test("set applies and notifies even when the store write throws", () => {
  const root = fakeRoot();
  const store: AppearanceStore = {
    read: () => "system",
    write() {
      throw new Error("ipc down");
    },
  };
  const c = startTheme({ store, root, media: fakeMedia(false) });
  let n = 0;
  c.subscribe(() => n++);
  assert.doesNotThrow(() => c.set("dark"));
  assert.equal(root.attrs["data-theme"], "dark");
  assert.equal(c.appearance(), "dark");
  assert.equal(n, 1);
  c.stop();
});

test("pageStorage is null when reading storage throws or gives nothing", () => {
  assert.equal(pageStorage(() => { throw new Error("blocked"); }), null);
  assert.equal(pageStorage(() => undefined as never), null);
  const storage = { getItem: () => null, setItem() {}, removeItem() {} };
  assert.equal(pageStorage(() => storage), storage);
});

test("browserStore with null storage reads system, ignores writes, and startTheme still applies the choice", () => {
  const store = browserStore(null, "k");
  assert.equal(store.read(), "system");
  assert.doesNotThrow(() => store.write("dark"));
  const root = fakeRoot();
  const c = startTheme({ store, root, media: fakeMedia(false) });
  c.set("dark");
  assert.equal(root.attrs["data-theme"], "dark");
  assert.equal(c.appearance(), "dark");
  c.stop();
});
