import assert from "node:assert/strict";
import { beforeEach, test, type TestContext } from "node:test";
import { CsrfCache } from "./csrf.ts";
import type { ApiError } from "./index.ts";

type Client = typeof import("./index.ts");
type Seen = { path: string; key: string | null; body: unknown };

let page = 0;
let client: Client;
// One module is one page load: every test starts with a page that has asked for nothing yet.
beforeEach(async () => { client = await import(`./index.ts?page=${page += 1}`) as Client; });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const rejected = () => json({ code: "csrf_rejected", message: "Refresh the page." }, 403);

/** A server whose csrf answers count up (key-1, key-2, …); `answer` decides the writes. */
function serve(t: TestContext, answer: (seen: Seen, write: number) => Response) {
  const writes: Seen[] = [];
  const counts = { csrf: 0 };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    await new Promise((resolve) => setImmediate(resolve));
    if (url.endsWith("/auth/csrf/")) return json({ csrfToken: `key-${counts.csrf += 1}` });
    init.signal?.throwIfAborted();
    const seen = { path: url, key: (init.headers as Headers).get("X-CSRFToken"), body: init.body };
    writes.push(seen);
    return answer(seen, writes.length);
  });
  return { writes, counts };
}

test("one token request for many writes started together", async (t) => {
  const { writes, counts } = serve(t, () => json({ ok: true }));
  await Promise.all(Array.from({ length: 10 }, (_, index) => client.api(`/jobs/${index}/`, { method: "POST" })));
  await client.apiUpload("/images/", new FormData());
  assert.equal(counts.csrf, 1);
  assert.deepEqual(new Set(writes.map((write) => write.key)), new Set(["key-1"]));
  assert.equal(writes.length, 11);
});

test("reading asks for no token", async (t) => {
  const { writes, counts } = serve(t, () => json({ ok: true }));
  await client.api("/jobs/");
  assert.equal(counts.csrf, 0);
  assert.equal(writes[0].key, null);
});

test("a 403 fetches a new token once and retries the write once", async (t) => {
  const { writes, counts } = serve(t, (seen) => seen.key === "key-1" ? rejected() : json({ ok: true }));
  const form = new FormData();
  assert.deepEqual(await client.apiUpload("/images/", form), { ok: true });
  assert.deepEqual(writes.map((write) => write.key), ["key-1", "key-2"]);
  assert.equal(writes[1].body, form, "the same body is sent again");
  await client.api("/jobs/", { method: "POST" });
  assert.equal(counts.csrf, 2, "the new one is kept");
});

test("many writes refused together share one new token", async (t) => {
  const { writes, counts } = serve(t, (seen) => seen.key === "key-1" ? rejected() : json({ ok: true }));
  await Promise.all([1, 2, 3].map((id) => client.api(`/jobs/${id}/`, { method: "POST" })));
  assert.equal(counts.csrf, 2);
  assert.equal(writes.length, 6);
});

test("a second 403 is returned as the error", async (t) => {
  const { writes, counts } = serve(t, rejected);
  await assert.rejects(client.api("/jobs/", { method: "POST" }), (error: ApiError) => error.status === 403 && error.code === "csrf_rejected");
  assert.equal(writes.length, 2);
  assert.equal(counts.csrf, 2);
});

test("a 403 that gives another reason is the answer, and the write is not sent again", async (t) => {
  const { writes } = serve(t, () => json({ code: "pro_required", message: "Retouch4me Cloud is part of Pro." }, 403));
  await assert.rejects(client.api("/quotes/", { method: "POST" }), (error: ApiError) =>
    error.code === "pro_required" && error.message === "Retouch4me Cloud is part of Pro.");
  assert.equal(writes.length, 1);
});

test("a write that is aborted does not stop the others waiting for the same token", async (t) => {
  const { writes, counts } = serve(t, () => json({ ok: true }));
  const leaving = new AbortController();
  const left = client.api("/jobs/1/", { method: "POST", signal: leaving.signal });
  const stays = client.api("/jobs/2/", { method: "POST" });
  leaving.abort();
  await assert.rejects(left, { name: "AbortError" });
  assert.deepEqual(await stays, { ok: true });
  assert.equal(counts.csrf, 1);
  assert.equal(writes.length, 1);
});

test("a token request that failed is asked again", async () => {
  let calls = 0;
  const cache = new CsrfCache(async () => {
    calls += 1;
    if (calls === 1) throw new Error("offline");
    return "key";
  });
  await assert.rejects(cache.get(), /offline/);
  assert.equal(await cache.get(), "key");
  assert.equal(await cache.get(), "key");
  assert.equal(calls, 2);
  cache.clear();
  await cache.get();
  assert.equal(calls, 3);
});
