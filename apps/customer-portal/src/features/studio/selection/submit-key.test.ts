import assert from "node:assert/strict";
import { test } from "node:test";
import { clearSubmitKey, submitKey } from "./submit-key.ts";

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); },
  };
}
const heal = (amount: number) => ({ v: 1, engine: "local", tools: [{ id: "heal", amount }] });

test("the same photo and selection give the same key", () => {
  const storage = memory();
  const key = submitKey(storage, "photo-1", heal(100));
  assert.match(key, /^[0-9a-f-]{36}$/);
  assert.equal(submitKey(storage, "photo-1", heal(100)), key);
});

test("another amount gives another key", () => {
  const storage = memory();
  const key = submitKey(storage, "photo-1", heal(100));
  assert.notEqual(submitKey(storage, "photo-1", heal(90)), key);
  assert.equal(submitKey(storage, "photo-1", heal(100)), key, "the first request keeps its own key");
});

test("another photo gives another key", () => {
  const storage = memory();
  assert.notEqual(submitKey(storage, "photo-1", heal(100)), submitKey(storage, "photo-2", heal(100)));
});

test("the key is forgotten after success", () => {
  const storage = memory();
  const key = submitKey(storage, "photo-1", heal(100));
  const other = submitKey(storage, "photo-2", heal(100));
  clearSubmitKey(storage, "photo-1", heal(100));
  assert.notEqual(submitKey(storage, "photo-1", heal(100)), key);
  assert.equal(submitKey(storage, "photo-2", heal(100)), other);
});

test("another development gives another key", () => {
  const storage = memory();
  const key = submitKey(storage, "raw-1", heal(100), "develop-1");
  assert.equal(submitKey(storage, "raw-1", heal(100), "develop-1"), key);
  assert.notEqual(submitKey(storage, "raw-1", heal(100), "develop-2"), key);
  assert.notEqual(submitKey(storage, "raw-1", heal(100)), key);
  clearSubmitKey(storage, "raw-1", heal(100), "develop-1");
  assert.notEqual(submitKey(storage, "raw-1", heal(100), "develop-1"), key);
});

test("a photo that is not RAW keeps the entry it had", () => {
  const storage = memory();
  const key = submitKey(storage, "photo-1", heal(100));
  assert.equal(storage.getItem(`studio-submit:photo-1:${JSON.stringify(heal(100))}`), key);
});
