import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import type { EditingJob } from "../api.ts";
import type { Selection } from "./draft.ts";
import { startJob } from "./start-job.ts";
import { submitKey, submitStorage } from "./submit-key.ts";

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); },
  };
}
const selection: Selection = { v: 1, engine: "local", tools: [{ id: "heal", amount: 100 }] };
const request = { operationId: "op", imageId: "photo-1", quoteId: "quote-1", selection };
const job = { id: "job-1" } as EditingJob;

test("a rejected submit keeps the key", async () => {
  const storage = memory();
  const keys: string[] = [];
  const lost = new ApiError(0, "network_error", "Could not connect.");
  const start = () => startJob(storage, request, async ({ key }) => {
    keys.push(key);
    assert.equal(submitKey(storage, "photo-1", selection), key, "the key is stored before anything is sent");
    throw lost;
  });
  await assert.rejects(start, lost);
  await assert.rejects(start, lost);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test("a returned job clears it", async () => {
  const storage = memory();
  const keys: string[] = [];
  const start = () => startJob(storage, request, async ({ key }) => {
    keys.push(key);
    return job;
  });
  assert.equal(await start(), job);
  await start();
  assert.notEqual(keys[0], keys[1]);
});

test("the request is sent as it was priced, with the development of a Camera RAW photo", async () => {
  const sent: object[] = [];
  const raw = { ...request, baseJobId: "develop-1" };
  await startJob(memory(), raw, async ({ key, ...rest }) => {
    assert.match(key, /^[0-9a-f-]{36}$/);
    sent.push(rest);
    return job;
  });
  assert.deepEqual(sent, [raw]);
});

test("a browser that blocks its storage still starts, with one key for one request", async (t) => {
  const known = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => known ? Object.defineProperty(globalThis, "window", known) : Reflect.deleteProperty(globalThis, "window"));
  Object.defineProperty(globalThis, "window", {
    configurable: true, value: { get sessionStorage() { throw new DOMException("blocked", "SecurityError"); } },
  });
  const keys: string[] = [];
  await assert.rejects(startJob(submitStorage, request, async ({ key }) => {
    keys.push(key);
    throw new Error("lost");
  }), /lost/);
  await startJob(submitStorage, request, async ({ key }) => {
    keys.push(key);
    return job;
  });
  assert.equal(keys[0], keys[1]);
  assert.notEqual(submitKey(submitStorage, "photo-1", selection), keys[0]);
});
