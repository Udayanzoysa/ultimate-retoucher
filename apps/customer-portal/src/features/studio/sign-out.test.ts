import assert from "node:assert/strict";
import { test } from "node:test";
import { forgetStudioEntries } from "./sign-out.ts";

function storage(entries: Record<string, string>) {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (name: string) => { values.delete(name); },
    names: () => [...values.keys()],
  };
}

test("signing out forgets the batch counts and the start keys, and nothing else", () => {
  const local = storage({ "studio-batch-chosen:a": "3", theme: "dark", "studio-batch-chosen:b": "9" });
  const session = storage({ "studio-submit:photo:{}": "key" });
  forgetStudioEntries(() => local, () => session);
  assert.deepEqual(local.names(), ["theme"]);
  assert.deepEqual(session.names(), []);
});

test("a browser that blocks its storage doesn’t stop the sign-out", () => {
  const blocked = () => { throw new DOMException("blocked", "SecurityError"); };
  assert.doesNotThrow(() => forgetStudioEntries(blocked, blocked));
});
