import assert from "node:assert/strict";
import { beforeEach, test, type TestContext } from "node:test";
import type { ApiError } from "./index.ts";

type Client = typeof import("./index.ts");

const serverWords = "Authentication credentials were not provided.";
const words = "Sign in, then try again.";
let page = 0;
let client: Client;
// One module is one page load.
beforeEach(async () => { client = await import(`./index.ts?ended=${page += 1}`) as Client; });

const caught = (promise: Promise<unknown>) => promise.then(() => assert.fail("it should be refused"), (error: ApiError) => error);

function serve(t: TestContext, status: number, body: unknown) {
  t.mock.method(globalThis, "fetch", async (url: string) => url.endsWith("/auth/csrf/")
    ? new Response(JSON.stringify({ csrfToken: "key" }), { headers: { "content-type": "application/json" } })
    : new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

test("every kind of request tells the page that the sign-in has ended, and its error has the page’s words", async (t) => {
  let told = 0;
  client.onSignInEnded({ words, tell: () => { told += 1; } });
  serve(t, 403, { code: "not_authenticated", message: serverWords });
  const requests = [
    () => client.api("/credits/summary/"), () => client.api("/quotes/", { method: "POST", body: {} }),
    () => client.apiUpload("/images/", new FormData()), () => client.apiBinary("/previews/", { method: "POST", body: {} }),
  ];
  for (const [index, request] of requests.entries()) {
    const error = await caught(request());
    assert.deepEqual([error.status, error.code, error.message, told], [403, "not_authenticated", words, index + 1]);
    assert.ok(error instanceof client.ApiError);
  }
});

test("a 401 says the same, unless it is the answer to a wrong password", async (t) => {
  let told = 0;
  client.onSignInEnded({ words, tell: () => { told += 1; } });
  serve(t, 401, { message: "Unauthorized" });
  assert.deepEqual([(await caught(client.api("/jobs/"))).message, told], [words, 1]);
  serve(t, 401, { code: "invalid_credentials", message: "The email or password is incorrect for this portal." });
  const error = await caught(client.api("/auth/login/", { method: "POST", body: {} }));
  assert.deepEqual([error.message, told], ["The email or password is incorrect for this portal.", 1]);
});

test("no other refusal says it", async (t) => {
  client.onSignInEnded({ words, tell: () => assert.fail("the sign-in has not ended") });
  for (const [status, code] of [[403, "permission_denied"], [403, "csrf_rejected"], [403, "pro_required"], [404, "not_found"], [429, "throttled"], [500, "server_error"]] as const) {
    serve(t, status, { code, message: "Server words." });
    assert.equal((await caught(client.api("/jobs/"))).message, "Server words.", code);
  }
  t.mock.method(globalThis, "fetch", async () => { throw new TypeError("Failed to fetch"); });
  assert.equal((await caught(client.api("/jobs/"))).code, "network_error");
});

test("a page that does not ask to be told, such as the Admin Console, keeps the server’s words", async (t) => {
  serve(t, 403, { code: "not_authenticated", message: serverWords });
  assert.equal((await caught(client.api("/jobs/"))).message, serverWords);
  let told = 0;
  const stop = client.onSignInEnded({ words, tell: () => { told += 1; } });
  stop();
  assert.deepEqual([(await caught(client.api("/jobs/"))).message, told], [serverWords, 0]);
});

test("a page that closes late does not take the next page’s place", async (t) => {
  let told = 0;
  const stop = client.onSignInEnded({ words: "Old page.", tell: () => assert.fail("the old page is closed") });
  client.onSignInEnded({ words, tell: () => { told += 1; } });
  stop();
  serve(t, 403, { code: "not_authenticated", message: serverWords });
  assert.deepEqual([(await caught(client.api("/jobs/"))).message, told], [words, 1]);
});
