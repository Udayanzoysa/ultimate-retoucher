import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { connect } from "node:net";
import { test } from "node:test";
import { signIn } from "../src/main/licence/sign-in.ts";
import { ServerError } from "../src/main/licence/server.ts";
import type { ServerAnswer, ServerLike } from "../src/main/licence/server.ts";
import { RetouchError } from "../src/main/errors.ts";
import { OFFLINE_SIGN_IN, SIGN_IN_DENIED, SIGN_IN_TIMEOUT } from "../src/main/licence/words.ts";

const DEV = "D".repeat(43);
const sha256b64url = (v: string) => createHash("sha256").update(v).digest("base64url");

type Call = { method: string; path: string; body: unknown };
class FakeServer implements ServerLike {
  calls: Call[] = [];
  failure: Error | null = null;
  async request<T>(method: "GET" | "POST", path: string, o: { body?: unknown } = {}): Promise<ServerAnswer<T>> {
    this.calls.push({ method, path, body: o.body });
    if (this.failure) throw this.failure;
    const data = {
      sessionKey: "s3cret",
      account: { email: "a@b.test" },
      computer: { id: "6f1c2a9e-1111-4222-8333-944455556666", name: "StudioPC" },
    };
    return { data: data as T, date: null };
  }
}

let server: FakeServer;
let opened: URL;

function base() {
  server = new FakeServer();
  return {
    websiteOrigin: "http://127.0.0.1:5183",
    server,
    devicePublicKey: DEV,
    machineId: async () => "ur1-guid-0000000000000",
    hostname: "StudioPC",
    platform: "win32" as NodeJS.Platform,
    appVersion: "0.7.0",
  };
}
const redirectOf = (url: string) => {
  opened = new URL(url);
  return opened.searchParams.get("redirect")!;
};

test("sign-in opens the website page and trades the code with the device key", async () => {
  const result = await signIn({
    ...base(),
    openExternal: async (url) => {
      const redirect = redirectOf(url);
      queueMicrotask(() => void fetch(`${redirect}?code=c1&state=${opened.searchParams.get("state")}`));
    },
  });
  assert.equal(opened.origin + opened.pathname, "http://127.0.0.1:5183/app/sign-in");
  assert.match(opened.searchParams.get("challenge")!, /^[A-Za-z0-9_-]{43}$/);
  assert.match(opened.searchParams.get("state")!, /^[A-Za-z0-9_-]{43}$/);
  assert.match(opened.searchParams.get("redirect")!, /^http:\/\/127\.0\.0\.1:\d{4,5}\/callback$/);
  assert.equal(opened.searchParams.get("computer"), "StudioPC");
  const body = server.calls[0].body as Record<string, string>;
  assert.equal(server.calls[0].path, "app/sign-in/token/");
  assert.equal(server.calls[0].method, "POST");
  assert.match(body.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(sha256b64url(body.codeVerifier), opened.searchParams.get("challenge"));
  assert.deepEqual(
    { ...body, codeVerifier: "-" },
    { code: "c1", codeVerifier: "-", machineId: "ur1-guid-0000000000000", computerName: "StudioPC", os: "windows", appVersion: "0.7.0", devicePublicKey: DEV },
  );
  assert.deepEqual(result, { sessionKey: "s3cret", email: "a@b.test", computerId: "6f1c2a9e-1111-4222-8333-944455556666", computerName: "StudioPC" });
});

test("an answer that names no computer is a sign-in without one", async () => {
  const o = base();
  const nameless: ServerLike = {
    request: async <T>() => ({ data: { sessionKey: "s3cret", account: { email: "a@b.test" } } as T, date: null }),
  };
  const result = await signIn({
    ...o,
    server: nameless,
    openExternal: async (url) => {
      const redirect = redirectOf(url);
      queueMicrotask(() => void fetch(`${redirect}?code=c1&state=${opened.searchParams.get("state")}`));
    },
  });
  assert.deepEqual([result.sessionKey, result.computerId], ["s3cret", null]);
});

test("the browser gets the signed-in page, and a second callback finds the port closed", async () => {
  let page = "";
  let redirect = "";
  await signIn({
    ...base(),
    openExternal: async (url) => {
      redirect = redirectOf(url);
      queueMicrotask(async () => {
        const res = await fetch(`${redirect}?code=c1&state=${opened.searchParams.get("state")}`);
        page = await res.text();
      });
    },
  });
  await new Promise((r) => setTimeout(r, 50));
  assert.match(page, /You’re signed in\. You can close this tab and go back to Ultimate Retoucher\./);
  await assert.rejects(fetch(`${redirect}?code=c2&state=${opened.searchParams.get("state")}`));
});

test("a request with the wrong state is refused and sign-in keeps waiting", async () => {
  const statuses: number[] = [];
  const result = await signIn({
    ...base(),
    openExternal: async (url) => {
      const redirect = redirectOf(url);
      queueMicrotask(async () => {
        statuses.push((await fetch(`${redirect}?code=evil&state=x`)).status);
        statuses.push((await fetch(`${redirect.replace("/callback", "/other")}?code=evil&state=${opened.searchParams.get("state")}`)).status);
        statuses.push((await fetch(`${redirect}?state=${opened.searchParams.get("state")}`)).status);
        await fetch(`${redirect}?code=good&state=${opened.searchParams.get("state")}`);
      });
    },
  });
  assert.deepEqual(statuses, [400, 400, 400]);
  assert.equal((server.calls[0].body as Record<string, string>).code, "good");
  assert.equal(result.sessionKey, "s3cret");
});

test("access_denied refuses with the message; no answer times out; the port is closed after", async () => {
  let redirect = "";
  await assert.rejects(
    signIn({
      ...base(),
      openExternal: async (url) => {
        redirect = redirectOf(url);
        queueMicrotask(() => void fetch(`${redirect}?error=access_denied&state=${opened.searchParams.get("state")}`));
      },
    }),
    { code: "sign_in_denied", message: SIGN_IN_DENIED },
  );
  await assert.rejects(fetch(`${redirect}?code=c&state=${opened.searchParams.get("state")}`));
  assert.equal(server.calls.length, 0);

  await assert.rejects(
    signIn({ ...base(), timeoutMs: 50, openExternal: async (url) => void (redirect = redirectOf(url)) }),
    { code: "sign_in_timeout", message: SIGN_IN_TIMEOUT },
  );
  await assert.rejects(fetch(`${redirect}?code=c&state=${opened.searchParams.get("state")}`));
});

test("a browser that cannot be opened closes the listener", async () => {
  let redirect = "";
  await assert.rejects(
    signIn({ ...base(), openExternal: async (url) => { redirect = redirectOf(url); throw new Error("no browser"); } }),
  );
  await assert.rejects(fetch(redirect));
});

test("an offline exchange says the server can’t be reached; other server errors pass through", async () => {
  const run = async (failure: ServerError) => {
    const o = base();
    server.failure = failure;
    return signIn({
      ...o,
      openExternal: async (url) => {
        const redirect = redirectOf(url);
        queueMicrotask(() => void fetch(`${redirect}?code=c1&state=${opened.searchParams.get("state")}`));
      },
    });
  };
  await assert.rejects(run(new ServerError("offline", "x", 0)), { code: "offline", message: OFFLINE_SIGN_IN });
  await assert.rejects(run(new ServerError("invalid_code", "That code is no longer valid.", 400)), { code: "invalid_code", message: "That code is no longer valid." });
});

const rawRequest = (port: number, target: string, destroyAfterWrite = false) =>
  new Promise<string>((resolve) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`);
      if (destroyAfterWrite) { socket.destroy(); resolve(""); }
    });
    let data = "";
    socket.on("data", (c) => (data += c));
    socket.on("close", () => resolve(data));
    socket.on("error", () => resolve(data));
  });

test("malformed request targets get 400 and sign-in keeps waiting", async () => {
  const answers: string[] = [];
  const result = await signIn({
    ...base(),
    openExternal: async (url) => {
      const redirect = redirectOf(url);
      const port = Number(new URL(redirect).port);
      queueMicrotask(async () => {
        for (const target of ["//", "//[", "//a:b"]) answers.push(await rawRequest(port, target));
        await fetch(`${redirect}?code=good&state=${opened.searchParams.get("state")}`);
      });
    },
  });
  for (const a of answers) assert.match(a, /^HTTP\/1\.1 400/);
  assert.equal(result.sessionKey, "s3cret");
});

test("a connection dropped right after the callback does not hang sign-in", async () => {
  const result = await signIn({
    ...base(),
    timeoutMs: 3000,
    openExternal: async (url) => {
      const redirect = redirectOf(url);
      queueMicrotask(() => void rawRequest(Number(new URL(redirect).port), `/callback?code=c1&state=${opened.searchParams.get("state")}`, true));
    },
  });
  assert.equal(result.email, "a@b.test");
});

test("a hung browser opener still times out", async () => {
  await assert.rejects(signIn({ ...base(), timeoutMs: 50, openExternal: () => new Promise<void>(() => undefined) }), { code: "sign_in_timeout" });
});

test("an unreadable machine id passes through and nothing is sent", async () => {
  const failure = new RetouchError("no_machine_id", "nope");
  await assert.rejects(
    signIn({
      ...base(),
      machineId: async () => { throw failure; },
      openExternal: async (url) => {
        const redirect = redirectOf(url);
        queueMicrotask(() => void fetch(`${redirect}?code=c1&state=${opened.searchParams.get("state")}`));
      },
    }),
    (e) => e === failure,
  );
  assert.equal(server.calls.length, 0);
});

test("the browser receives the whole signed-in page before the listener closes", async () => {
  let body = "";
  let status = 0;
  let fetched: Promise<void> = Promise.resolve();
  const result = await signIn({
    ...base(),
    openExternal: async (url) => {
      const redirect = redirectOf(url);
      fetched = (async () => {
        const res = await fetch(`${redirect}?code=c1&state=${opened.searchParams.get("state")}`);
        status = res.status;
        body = await res.text();
      })();
    },
  });
  await fetched;
  assert.equal(result.sessionKey, "s3cret");
  assert.equal(status, 200);
  assert.match(body, /You’re signed in\. You can close this tab and go back to Ultimate Retoucher\.<\/p>/);
});
