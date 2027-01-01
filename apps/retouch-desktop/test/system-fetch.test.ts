import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import type { Net, Session } from "electron";
import { CloudClient } from "../src/main/cloud/cloud-client.ts";
import { ServerClient, type ServerError } from "../src/main/licence/server.ts";
import { systemFetch } from "../src/main/licence/system-fetch.ts";

/** Stands in for Electron's `ClientRequest`: it takes the whole body first, as the real one does, and the test plays the line. */
class FakeRequest extends EventEmitter {
  readonly options: { url: string; method: string; headers: Record<string, string>; session: unknown; credentials: string; cache: string; redirect: string };
  readonly chunks: Uint8Array[] = [];
  ended = false;
  aborted = false;
  current = 0;
  constructor(options: FakeRequest["options"]) { super(); this.options = options; }
  write(chunk: Uint8Array) { this.chunks.push(chunk); return true; }
  end() { this.ended = true; this.emit("ended"); }
  abort() { this.aborted = true; }
  getUploadProgress() { return { active: this.ended, started: this.ended, current: this.current, total: 0 }; }
  /** The server's answer; `cut`: the line is lost in the middle of it. */
  answer(status: number, text: string, headers: Record<string, string | string[]> = {}, cut = false) {
    const message = Object.assign(new PassThrough(), { statusCode: status, headers });
    this.emit("response", message);
    message.write(text);
    if (cut) setImmediate(() => message.destroy(new Error("net::ERR_CONNECTION_RESET")));
    else message.end();
  }
}

type World = { client: CloudClient; path: string; asked: { url: string; init: RequestInit }[]; request: Promise<FakeRequest>; session: object };

/** The real clients over a fake of Electron: `request` is the first upload, once its whole body is in. */
function world(run: (w: World) => Promise<void>, o: { timeoutMs?: number; answer?: () => Promise<Response> } = {}) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-system-"));
    const path = join(dir, "a.jpg");
    writeFileSync(path, Buffer.alloc(200_000, "photo"));
    const asked: World["asked"] = [];
    const session = { fetch: (url: string, init: RequestInit) => { asked.push({ url, init }); return o.answer?.() ?? Promise.resolve(Response.json({})); } };
    let begun!: (request: FakeRequest) => void;
    const request = new Promise<FakeRequest>((resolve) => (begun = resolve));
    const net = { request: (options: FakeRequest["options"]) => { const made = new FakeRequest(options); made.once("ended", () => begun(made)); return made; } };
    const server = new ServerClient({ origin: "https://server.test", appVersion: "1.0.0", fetch: systemFetch(session as unknown as Session, net as unknown as Net) });
    const client = new CloudClient({ server, account: { sessionKey: "key", accountId: "a", licensed: true }, timeoutMs: o.timeoutMs });
    try {
      await run({ client, path, asked, request, session });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

const is = (code: string, status: number) => (error: unknown) => (error as ServerError).code === code && (error as ServerError).status === status;
const QUOTE = { id: "q", unitCredits: 2, enough: true };
const SELECTION = { v: 1 as const, engine: "retouch4me" as const, tools: [{ id: "heal", amount: 100 }] };

test("a request goes by the session, which keeps nothing and follows no redirect with the session key", world(async ({ client, asked }) => {
  assert.equal((await client.quote(SELECTION, 1)).unitCredits, 2);
  const [{ url, init }] = asked as [World["asked"][0]];
  assert.equal(url, "https://server.test/api/v1/app/quotes/");
  assert.deepEqual([init.method, init.credentials, init.cache, init.redirect], ["POST", "omit", "no-store", "error"]);
  assert.equal((init.headers as Record<string, string>).Authorization, "AppSession key");
  assert.equal(typeof init.body, "string");
  assert.ok(init.signal);
}, { answer: async () => Response.json(QUOTE) }));

test("no connection, a refused certificate and a proxy that does not answer are offline", world(async ({ client }) => {
  await assert.rejects(client.job("x"), is("offline", 0));
}, { answer: () => Promise.reject(new Error("net::ERR_CERT_AUTHORITY_INVALID")) }));

test("a file goes out by a request of the same session, without the length that Chromium itself states", world(async ({ client, path, asked, request, session }) => {
  const sent = client.upload(path, "a.jpg");
  const made = await request;
  const { url, method, headers, credentials, cache, redirect } = made.options;
  assert.deepEqual([url, method, credentials, cache, redirect], ["https://server.test/api/v1/app/images/", "POST", "omit", "no-store", "error"]);
  assert.equal(made.options.session, session);
  assert.equal(headers.Authorization, "AppSession key");
  assert.match(headers["Content-Type"]!, /^multipart\/form-data; boundary=/);
  assert.equal(Object.keys(headers).some((name) => name.toLowerCase() === "content-length"), false); // it would refuse the request
  const body = Buffer.concat(made.chunks).toString("latin1");
  assert.ok(body.includes("photo".repeat(40_000)) && body.endsWith("--\r\n"));
  made.answer(201, '{"id":"image-1"}', { "content-type": "application/json", "x-odd": "é→", "set-cookie": ["a=1", "b=2"] });
  assert.deepEqual(await sent, { id: "image-1" });
  assert.equal(asked.length, 0);
  assert.equal(made.aborted, false);
}));

test("a slow line has time while bytes go out, and none once they stand still", world(async ({ client, path, request }) => {
  const sent = client.upload(path, "a.jpg");
  let over = false;
  sent.catch(() => undefined).finally(() => { over = true; });
  const made = await request;
  for (let i = 1; i <= 6; i++) { // longer than twice the 800 ms it may stand still
    made.current = i * 1000;
    await wait(300);
    assert.equal(over, false, `after ${i * 300} ms`);
  }
  await assert.rejects(sent, is("offline", 0));
  assert.equal(made.aborted, true);
}, { timeoutMs: 800 }));

test("a stopped upload ends at once and lets go of the file", world(async ({ client, path, request }) => {
  const stop = new AbortController();
  const sent = client.upload(path, "a.jpg", stop.signal);
  const made = await request;
  stop.abort();
  await assert.rejects(sent, { code: "cancelled" });
  assert.equal(made.aborted, true);
}));

test("a line that is lost while a file goes out, or in its answer, is offline", async () => {
  await world(async ({ client, path, request }) => {
    const sent = client.upload(path, "a.jpg");
    (await request).emit("error", new Error("net::ERR_CONNECTION_RESET"));
    await assert.rejects(sent, is("offline", 0));
  })();
  await world(async ({ client, path, request }) => {
    const sent = client.upload(path, "a.jpg");
    (await request).answer(201, '{"id"', {}, true);
    await assert.rejects(sent, is("offline", 0));
  })();
});

test("the server's refusal of a file keeps its code, and an answer without one is the server's fault", async () => {
  await world(async ({ client, path, request }) => {
    const sent = client.upload(path, "a.jpg");
    (await request).answer(409, '{"code":"no_place","message":"This computer has no licence place."}', { "retry-after": "7" });
    await assert.rejects(sent, (error: unknown) => is("no_place", 409)(error) && (error as ServerError).retryAfter === 7);
  })();
  for (const [status, text] of [[413, "<html>Too large</html>"], [204, ""]] as const) {
    await world(async ({ client, path, request }) => {
      const sent = client.upload(path, "a.jpg");
      (await request).answer(status, text);
      await assert.rejects(sent, is("server_error", status));
    })();
  }
});

test("a file larger than the server takes is refused unread: its refusal could be lost, and the file would fill the memory", world(async ({ client, path }) => {
  truncateSync(path, 64 * 1024 * 1024 + 1);
  await assert.rejects(client.upload(path, "a.jpg"), is("request_too_large", 413));
}, { timeoutMs: 500 }));

test("the app itself sends by this way, on a session that is never written to disk", () => {
  const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
  assert.equal(main.match(/new ServerClient\(/g)?.length, 1);
  assert.match(main, /new ServerClient\(\{.*fetch: systemFetch\(session\.fromPartition\("(?!persist:)[^"]+"\), net\) \}\)/);
});

test("a file that cannot be read is not called a lost connection", world(async ({ client, path }) => {
  await assert.rejects(client.upload(`${path}.none`, "a.jpg"), { code: "ENOENT" });
}));
