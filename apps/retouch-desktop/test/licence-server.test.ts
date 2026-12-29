import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { afterEach, test } from "node:test";
import { ServerClient, ServerError } from "../src/main/licence/server.ts";
import { listen } from "./listen.mjs";

let server: Server | null = null;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => { server!.closeAllConnections(); server!.close(() => resolve()); });
  server = null;
});

async function serve(handler: (req: IncomingMessage, res: ServerResponse, body: string) => void): Promise<string> {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => handler(req, res, body));
  });
  return listen(server);
}

test("sends the session key and version, and maps an error body", async () => {
  const seen: { url: string; auth: string | undefined; version: string | undefined; type: string | undefined; accept: string | undefined; body: string }[] = [];
  const origin = await serve((req, res, body) => {
    seen.push({ url: req.url ?? "", auth: req.headers.authorization, version: req.headers["x-app-version"] as string | undefined, type: req.headers["content-type"], accept: req.headers.accept, body });
    res.writeHead(409, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: "no_free_place", message: "Both places are in use.", cooldownUntil: null }));
  });
  const client = new ServerClient({ origin, appVersion: "0.7.0" });
  await assert.rejects(client.request("POST", "app/licence/activate/", { body: { a: 1 }, sessionKey: "k" }),
    (e: ServerError) => e instanceof ServerError && e.code === "no_free_place" && e.status === 409 && e.message === "Both places are in use."
      && "cooldownUntil" in e.extras && !("code" in e.extras) && !("message" in e.extras));
  assert.equal(seen[0].url, "/api/v1/app/licence/activate/");
  assert.equal(seen[0].auth, "AppSession k");
  assert.equal(seen[0].version, "0.7.0");
  assert.equal(seen[0].accept, "application/json");
  assert.equal(seen[0].type, "application/json");
  assert.equal(seen[0].body, '{"a":1}');
});

test("a GET without a body or session key sends neither header", async () => {
  let headers: IncomingMessage["headers"] = {};
  const origin = await serve((req, res) => {
    headers = req.headers;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
  await new ServerClient({ origin, appVersion: "1" }).request("GET", "app/licence/");
  assert.equal(headers.authorization, undefined);
  assert.equal(headers["content-type"], undefined);
});

test("a refused connection and a timeout are offline", async () => {
  const refused = new ServerClient({ origin: "http://127.0.0.1:1", appVersion: "1" });
  await assert.rejects(refused.request("GET", "app/licence/"), { code: "offline", status: 0 });

  const origin = await serve(() => { /* never answers */ });
  const slow = new ServerClient({ origin, appVersion: "1", timeoutMs: 50 });
  await assert.rejects(slow.request("GET", "app/licence/"), { code: "offline", status: 0 });
  // a per-call timeout wins over the client default
  const patient = new ServerClient({ origin, appVersion: "1", timeoutMs: 60_000 });
  await assert.rejects(patient.request("GET", "app/licence/", { timeoutMs: 50 }), { code: "offline", status: 0 });
});

test("a 2xx answer gives its data and the Date header", async () => {
  const origin = await serve((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json", Date: "Wed, 23 Dec 2026 10:00:00 GMT" });
    res.end(JSON.stringify({ balance: 5 }));
  });
  const answer = await new ServerClient({ origin, appVersion: "1" }).request<{ balance: number }>("GET", "app/licence/");
  assert.deepEqual(answer.data, { balance: 5 });
  assert.equal(answer.date, Date.UTC(2026, 11, 23, 10));
});

test("a 2xx answer with no Date header has date null", async () => {
  const client = new ServerClient({ origin: "http://127.0.0.1:9", appVersion: "1",
    fetch: async () => new Response("{}", { status: 200 }) });
  assert.equal((await client.request("GET", "x/")).date, null);
});

test("a 401 with no code is app_session_invalid; HTML 502 is server_error", async () => {
  let n = 0;
  const origin = await serve((_req, res) => {
    n += 1;
    if (n === 1) { res.writeHead(401, { "Content-Type": "application/json" }); res.end("{}"); }
    else if (n === 2) { res.writeHead(502, { "Content-Type": "text/html" }); res.end("<html>Bad gateway</html>"); }
    else { res.writeHead(400, { "Content-Type": "text/html" }); res.end("<html>nope</html>"); }
  });
  const client = new ServerClient({ origin, appVersion: "1" });
  await assert.rejects(client.request("GET", "a/", { sessionKey: "secret-key" }),
    (e: ServerError) => e.code === "app_session_invalid" && e.status === 401 && !e.message.includes("secret-key"));
  await assert.rejects(client.request("GET", "a/"),
    (e: ServerError) => e.code === "server_error" && e.status === 502 && e.message === "The server couldn’t answer. Try again later.");
  await assert.rejects(client.request("GET", "a/"), (e: ServerError) => e.code === "invalid" && e.status === 400);
});

test("licence_busy is a typed error the caller can match", async () => {
  const origin = await serve((_req, res) => {
    res.writeHead(409, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ code: "licence_busy", message: "Busy." }));
  });
  await assert.rejects(new ServerClient({ origin, appVersion: "1" }).request("POST", "app/licence/renew/", { body: {} }),
    (e: ServerError) => e instanceof ServerError && e.code === "licence_busy" && e.status === 409);
});

test("a 2xx answer that is not JSON is server_error", async () => {
  const origin = await serve((_req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end("<html></html>"); });
  await assert.rejects(new ServerClient({ origin, appVersion: "1" }).request("GET", "a/"), { code: "server_error", status: 200 });
});
