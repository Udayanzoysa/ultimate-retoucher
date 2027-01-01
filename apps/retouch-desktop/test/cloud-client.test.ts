import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CloudClient } from "../src/main/cloud/cloud-client.ts";
import { ServerClient, ServerError } from "../src/main/licence/server.ts";
import { clock, until } from "./export-world.ts";
import { FakeCloud } from "./fake-cloud-server.mjs";

const SELECTION = { v: 1 as const, engine: "retouch4me" as const, tools: [{ id: "heal", amount: 100 }] };
const says = (code: string, message?: string) => (error: unknown) =>
  error instanceof ServerError && error.code === code && (message === undefined || error.message === message);

type World = { cloud: FakeCloud; client: CloudClient; account: { sessionKey: string | null; accountId: string | null; licensed: boolean }; time: ReturnType<typeof clock>; dir: string };

/** A client of the fake server; the wait after a 429 goes by a clock that only the test moves. */
function world(run: (w: World) => Promise<void>, timeoutMs?: number) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-cloud-"));
    const cloud = await new FakeCloud().start();
    const account = { sessionKey: "session-1" as string | null, accountId: "account-1" as string | null, licensed: true };
    const time = clock();
    const client = new CloudClient({
      server: new ServerClient({ origin: cloud.origin, appVersion: "0.8.0" }), account, timeoutMs,
      now: time.now, sleep: (ms) => new Promise<void>((resolve) => { time.later(resolve, ms); }),
    });
    try {
      await run({ cloud, client, account, time, dir });
    } finally {
      await cloud.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test("upload sends the file as multipart", world(async ({ cloud, client, dir }) => {
  const bytes = Buffer.alloc(300_000, "photo\r\n--");
  const path = join(dir, "a.jpg");
  writeFileSync(path, bytes);
  const { id } = await client.upload(path, "Zoë \"1\".jpg");
  const [request] = cloud.requests;
  assert.equal(request!.auth, "AppSession session-1");
  assert.equal(request!.headers["x-app-version"], "0.8.0");
  // The server reads a body only by its length: it is never sent in chunks of unknown number.
  assert.ok(Number(request!.headers["content-length"]) > bytes.length);
  assert.equal(request!.headers["transfer-encoding"], undefined);
  const image = cloud.images.get(id)!;
  assert.deepEqual([image.name, image.type], ["Zoë %221%22.jpg", "image/jpeg"]);
  assert.ok(image.bytes.equals(bytes));
  const png = await client.upload(path, "b.PNG");
  assert.equal(cloud.images.get(png.id)!.type, "image/png");
}));

test("a file that cannot be read is not called a lost connection", world(async ({ client, dir }) => {
  await assert.rejects(client.upload(join(dir, "none.jpg"), "none.jpg"), { code: "ENOENT" });
}));

test("submit sends the idempotency key", world(async ({ cloud, client, dir }) => {
  writeFileSync(join(dir, "a.jpg"), "photo");
  const image = await client.upload(join(dir, "a.jpg"), "a.jpg");
  const quote = await client.quote(SELECTION, 1);
  assert.deepEqual([quote.unitCredits, quote.enough], [2, true]);
  const job = await client.submit("export:row-1", image.id, quote.id, SELECTION);
  assert.equal(job.status, "queued");
  const request = cloud.requests.at(-1)!;
  assert.equal(request.key, "export:row-1");
  assert.deepEqual(request.body, { operationId: "RETOUCH_SELECTION", imageId: image.id, quoteId: quote.id, params: { selection: SELECTION } });
  // The same key again is the same job.
  assert.equal((await client.submit("export:row-1", image.id, quote.id, SELECTION)).id, job.id);
  assert.equal((await client.job(job.id)).status, "processing");
}));

test("a job is found by its key, or there is none", world(async ({ cloud, client, dir }) => {
  writeFileSync(join(dir, "a.jpg"), "photo");
  const image = await client.upload(join(dir, "a.jpg"), "a.jpg");
  const quote = await client.quote(SELECTION, 1);
  // The time that is left goes by the server's clock, to the second its answer has.
  assert.ok(quote.endsIn! >= 1_800_000 - 100 && quote.endsIn! <= 1_801_100, String(quote.endsIn));
  assert.equal(await client.jobByKey("export:a b:r2"), null);
  assert.deepEqual([cloud.requests.at(-1)!.route, cloud.requests.at(-1)!.key], ["find", "export:a b:r2"]);
  const job = await client.submit("export:a b:r2", image.id, quote.id, SELECTION);
  assert.deepEqual(await client.jobByKey("export:a b:r2"), job);
  for (const status of [400, 500]) {
    cloud.script("find", cloud.refusal(status, "x", "No."));
    await assert.rejects(client.jobByKey("k"), says("x"));
  }
}));

test("a 404 is no job only when our server says so", world(async ({ cloud, client }) => {
  cloud.script("find", cloud.refusal(404, "not_found", "No such job."));
  assert.equal(await client.jobByKey("k"), null);
  // A server without the route, or what stands before it, answers with a page of its own.
  for (const body of [{}, { code: "other", message: "No." }, { detail: "Not found." }] as object[]) {
    cloud.script("find", { status: 404, body, headers: {} });
    await assert.rejects(client.jobByKey("k"), (error: unknown) => error instanceof ServerError && error.status === 404);
  }
}));

test("without a licence no new work is sent, not even after a wait; the rest is", world(async ({ cloud, client, account, time, dir }) => {
  const path = join(dir, "a.jpg");
  writeFileSync(path, "photo");
  const mine = client.forAccount("account-1");
  const { id: quoteId } = await mine.quote(SELECTION, 1);
  const { id: imageId } = await mine.upload(path, "a.jpg");
  const { id } = await mine.submit("k", imageId, quoteId, SELECTION);
  cloud.script("quote", cloud.refusal(429, "throttled", "Too many requests.", { "Retry-After": "7" }));
  const waiting = mine.quote(SELECTION, 1);
  await until(() => cloud.requests.length === 4);
  account.licensed = false;
  await new Promise((resolve) => setTimeout(resolve, 50)); // the 429 has come back
  time.pass(7000);
  const refused = { code: "unlicensed" };
  await assert.rejects(waiting, refused);
  await assert.rejects(mine.quote(SELECTION, 1), refused);
  await assert.rejects(mine.upload(path, "a.jpg"), refused);
  await assert.rejects(mine.submit("k2", imageId, quoteId, SELECTION), refused);
  assert.equal(cloud.requests.length, 4);
  assert.equal((await mine.jobByKey("k"))!.id, id);
  while ((await mine.job(id)).status !== "completed");
  await mine.download((await mine.job(id)).outputId!, join(dir, "b.jpg"));
  await assert.rejects(mine.cancel(id), says("job_finished"));
}));

test("a client for one account sends nothing under another, not even after a wait", world(async ({ cloud, client, account, time }) => {
  const mine = client.forAccount("account-1");
  assert.equal((await mine.quote(SELECTION, 1)).unitCredits, 2);
  cloud.script("quote", cloud.refusal(429, "throttled", "Too many requests.", { "Retry-After": "7" }));
  const waiting = mine.quote(SELECTION, 1);
  await until(() => cloud.requests.length === 2);
  Object.assign(account, { sessionKey: "session-2", accountId: "account-2" });
  await new Promise((resolve) => setTimeout(resolve, 50)); // the 429 has come back
  time.pass(7000);
  await assert.rejects(waiting, { code: "other_account" });
  for (const who of ["account-1", null]) await assert.rejects(client.forAccount(who).cancel("job"), { code: "other_account" });
  // Signed in, but no licence has said yet who it is.
  account.accountId = null;
  await assert.rejects(client.forAccount("account-2").cancel("job"), says("signed_out"));
  assert.equal(cloud.requests.length, 2);
  // A wait that one client was told of holds for all.
  account.accountId = "account-2";
  cloud.script("quote", cloud.refusal(429, "throttled", "Too many requests.", { "Retry-After": "7" }));
  void client.forAccount("account-2").quote(SELECTION, 1);
  await until(() => cloud.requests.length === 3);
  await new Promise((resolve) => setTimeout(resolve, 50));
  const other = client.quote(SELECTION, 1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(cloud.requests.length, 3);
  time.pass(7000);
  await other;
}));

test("download writes the file and refuses a short body", world(async ({ cloud, client, dir }) => {
  const bytes = Buffer.alloc(300_000, "result");
  cloud.images.set("out", { name: "out.jpg", bytes });
  const path = join(dir, "result");
  cloud.script("download", "short");
  await assert.rejects(client.download("out", path), says("offline"));
  assert.deepEqual(readdirSync(dir), []);
  await client.download("out", path);
  assert.ok(readFileSync(path).equals(bytes));
  assert.deepEqual(readdirSync(dir), ["result"]);
}));

test("no way out of a download or an upload leaves its request open: Chromium would hold an unread answer for ever", world(async ({ cloud, account, dir }) => {
  const requests: AbortSignal[] = [];
  const server = new ServerClient({ origin: cloud.origin, appVersion: "1", fetch: (url, init) => { requests.push(init.signal); return fetch(url, init); } });
  const client = new CloudClient({ server, account });
  const ended = async (what: string, run: Promise<unknown>, code?: string) => {
    if (code) await assert.rejects(run, { code }, what);
    else await run;
    assert.deepEqual(requests.splice(0).map((signal) => signal.aborted), [true], what);
  };
  const [path, to] = [join(dir, "a.jpg"), join(dir, "result")];
  writeFileSync(path, "photo");
  cloud.images.set("out", { name: "out.jpg", bytes: Buffer.alloc(3_000_000, "result") });

  mkdirSync(`${to}.part`);
  await ended("the picture's file cannot be opened", client.download("out", to), "EISDIR");
  rmdirSync(`${to}.part`);
  const open = fs.open;
  fs.open = async (...args) => {
    const file = await open(...args);
    file.appendFile = async () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); };
    return file;
  };
  await ended("the disk is full", client.download("out", to), "ENOSPC").finally(() => { fs.open = open; });
  assert.deepEqual(readdirSync(dir), ["a.jpg"]);
  cloud.script("download", "short");
  await ended("the line is cut", client.download("out", to), "offline");
  await ended("there is no such picture", client.download("none", to), "not_found");
  await ended("all is well", client.download("out", to));
  cloud.script("upload", cloud.refusal(409, "no_place", "No."), "drop");
  await ended("the file is refused", client.upload(path, "a.jpg"), "no_place");
  await ended("the line is cut while it is sent", client.upload(path, "a.jpg"), "offline");
  await ended("it is sent", client.upload(path, "a.jpg"));
}));

test("a body that ends before its stated length is refused although the line was not cut", async () => {
  const answer = new Response("half", { headers: { "Content-Length": "8" } });
  const client = new CloudClient({
    server: new ServerClient({ origin: "http://127.0.0.1:1", appVersion: "1", fetch: async () => answer }), account: { sessionKey: "s", accountId: "a", licensed: true },
  });
  const path = join(tmpdir(), "ur-cloud-short");
  await assert.rejects(client.download("out", path), says("offline"));
  assert.equal(existsSync(path), false);
});

test("a 403 pro_required comes back as its code and message", world(async ({ cloud, client }) => {
  cloud.plan = "free";
  await assert.rejects(client.quote(SELECTION, 1), (error: unknown) =>
    says("pro_required", "Retouch4me Cloud is part of Pro.")(error) && (error as ServerError).status === 403);
}));

test("no network and a server that never answers are offline", world(async ({ cloud, client }) => {
  cloud.script("quote", "silent");
  await assert.rejects(client.quote(SELECTION, 1), says("offline"));
  await cloud.stop();
  await assert.rejects(client.quote(SELECTION, 1), says("offline"));
}, 100));

test("the light question is answered by anything but silence and 502, 503 and 504", world(async ({ cloud, client, account }) => {
  assert.equal(await client.answers(), true);
  assert.deepEqual([cloud.requests[0]!.route, cloud.requests[0]!.auth], ["question", "AppSession session-1"]);
  for (const [status, answered] of [[401, true], [403, true], [429, true], [500, true], [502, false], [503, false], [504, false]] as const) {
    cloud.script("question", cloud.refusal(status, "x", "No."));
    assert.equal(await client.answers(), answered, String(status));
  }
  for (const lost of ["drop", "silent"] as const) {
    cloud.script("question", lost);
    assert.equal(await client.answers(), false, lost);
  }
  account.sessionKey = null;
  assert.equal(await client.answers(), true);
}, 200));

test("an answer to an upload that is cut short is a lost connection", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-cloud-"));
  writeFileSync(join(dir, "a.jpg"), "photo");
  const cut = new Response(new ReadableStream({ start: (c) => { c.enqueue(new TextEncoder().encode('{"id"')); c.error(new Error("cut")); } }), { status: 201 });
  const client = new CloudClient({
    server: new ServerClient({ origin: "http://127.0.0.1:1", appVersion: "1", fetch: async () => cut }), account: { sessionKey: "s", accountId: "a", licensed: true },
  });
  await assert.rejects(client.upload(join(dir, "a.jpg"), "a.jpg"), says("offline"));
  rmSync(dir, { recursive: true });
});

test("signed out, nothing is asked", world(async ({ cloud, client, account }) => {
  account.sessionKey = null;
  await assert.rejects(client.quote(SELECTION, 1), says("signed_out"));
  assert.equal(cloud.requests.length, 0);
}));

test("an answer in another shape is an error, never a job", async () => {
  for (const body of [null, {}, { id: 5, status: "completed" }, { id: "x", status: "ready" }]) {
    const client = new CloudClient({
      server: new ServerClient({ origin: "http://127.0.0.1:1", appVersion: "1", fetch: async () => Response.json(body) }), account: { sessionKey: "s", accountId: "a", licensed: true },
    });
    await assert.rejects(client.job("x"), says("server_error"), JSON.stringify(body));
    await assert.rejects(client.quote(SELECTION, 1), says("server_error"));
  }
});

for (const [name, header, seconds] of [
  ["Retry-After is waited for", "7", 7], ["without Retry-After it is 15 seconds", null, 15], ["it is never more than 90 seconds", "600", 90],
] as const) {
  test(`after a 429 every request waits: ${name}`, world(async ({ cloud, client, time }) => {
    cloud.script("quote", cloud.refusal(429, "throttled", "Too many requests.", header === null ? {} : { "Retry-After": header }));
    const first = client.quote(SELECTION, 1);
    await until(() => cloud.requests.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 50)); // the 429 has come back
    const second = client.quote(SELECTION, 1);
    time.pass(seconds * 1000 - 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(cloud.requests.length, 1);
    time.pass(1);
    assert.equal((await first).unitCredits, 2);
    await second;
    assert.equal(cloud.requests.length, 3);
  }));
}
