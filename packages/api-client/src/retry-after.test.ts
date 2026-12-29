import assert from "node:assert/strict";
import { test } from "node:test";
import { api, ApiError } from "./index.ts";

const caught = (promise: Promise<unknown>) => promise.then(() => assert.fail("it should be refused"), (error: ApiError) => error);

test("a limited request says how many seconds the server asks to wait", async (t) => {
  let headers: Record<string, string> = {};
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ code: "throttled", message: "Slow down." }), {
    status: 429, headers: { "content-type": "application/json", ...headers },
  }));
  headers = { "retry-after": "42" };
  const error = await caught(api("/jobs/"));
  assert.deepEqual([error.status, error.code, error.retryAfterSeconds], [429, "throttled", 42]);
  headers = {};
  assert.equal((await caught(api("/jobs/"))).retryAfterSeconds, null);
  headers = { "retry-after": "Sun, 27 Dec 2026 10:00:00 GMT" };
  assert.equal((await caught(api("/jobs/"))).retryAfterSeconds, null, "only seconds are read");
  assert.equal(new ApiError(0, "network_error", "Offline.").retryAfterSeconds, null);
});
