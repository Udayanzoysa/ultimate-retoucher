import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { RetouchError } from "../errors.ts";
import { ServerError } from "./server.ts";
import type { ServerLike } from "./server.ts";
import { computerNameOf } from "./machine-id.ts";
import { OFFLINE_SIGN_IN, SIGN_IN_DENIED, SIGN_IN_TIMEOUT } from "./words.ts";

/** `computerId`: null when the server's answer named no computer. */
export type SignInResult = { sessionKey: string; email: string; computerId: string | null; computerName: string };

export type SignInOptions = {
  websiteOrigin: string;
  server: ServerLike;
  devicePublicKey: string;
  machineId: () => Promise<string>;
  hostname: string;
  platform: NodeJS.Platform;
  appVersion: string;
  openExternal: (url: string) => Promise<void>;
  timeoutMs?: number;
};

type TokenAnswer = { sessionKey: string; account: { email: string }; computer?: { id: string; name: string } };
type Callback = { kind: "code"; code: string } | { kind: "denied" };

const DEFAULT_TIMEOUT_MS = 300_000;
const SIGNED_IN_PAGE = "You’re signed in. You can close this tab and go back to Ultimate Retoucher.";
const DENIED_PAGE = "Sign-in was cancelled. You can close this tab and go back to Ultimate Retoucher.";

const page = (text: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Ultimate Retoucher</title></head>` +
  `<body style="font-family:system-ui,sans-serif;margin:3rem"><p>${text}</p></body></html>`;

/**
 * Listens on 127.0.0.1 for the single browser redirect. Resolves with the first request that has the right
 * path and `state`; every other request gets 400 and the wait goes on. `close` is safe to call twice.
 */
async function listenOnce(state: string): Promise<{ port: number; callback: Promise<Callback>; close: () => void }> {
  let settle!: (value: Callback) => void;
  const callback = new Promise<Callback>((resolve) => (settle = resolve));
  let done = false;

  const http: Server = createServer((req, res) => {
    const refuse = () => {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      res.end("Not found.");
    };
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      return refuse();
    }
    if (done || req.method !== "GET" || url.pathname !== "/callback" || url.searchParams.get("state") !== state) return refuse();
    const code = url.searchParams.get("code");
    const denied = url.searchParams.get("error") === "access_denied";
    if (!denied && !code) return refuse();
    done = true;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Connection: "close" });
    // Settle once, when the page is flushed (finish) or the browser dropped the connection (close).
    let settled = false;
    const answered = () => {
      if (settled) return;
      settled = true;
      settle(denied ? { kind: "denied" } : { kind: "code", code: code! });
    };
    res.once("finish", answered);
    res.once("close", answered);
    res.end(page(denied ? DENIED_PAGE : SIGNED_IN_PAGE));
  });

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(0, "127.0.0.1", resolve);
  });
  const address = http.address();
  if (!address || typeof address === "string") {
    http.close();
    throw new RetouchError("sign_in_failed", "Sign-in couldn’t start. Try again.");
  }
  return {
    port: address.port,
    callback,
    close: () => {
      done = true;
      http.close();
      http.closeAllConnections();
    },
  };
}

export async function signIn(o: SignInOptions): Promise<SignInResult> {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(32).toString("base64url");
  const computerName = computerNameOf(o.hostname);

  const listener = await listenOnce(state);
  let timer: NodeJS.Timeout | undefined;
  let outcome: Callback | "timeout";
  try {
    const query = new URLSearchParams({
      challenge,
      computer: computerName,
      state,
      redirect: `http://127.0.0.1:${listener.port}/callback`,
    });
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), o.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    });
    const opened = o.openExternal(`${o.websiteOrigin.replace(/\/+$/, "")}/app/sign-in?${query}`);
    outcome = await Promise.race([opened.then(() => listener.callback), listener.callback, timeout]);
  } finally {
    clearTimeout(timer);
    listener.close();
  }

  if (outcome === "timeout") throw new RetouchError("sign_in_timeout", SIGN_IN_TIMEOUT);
  if (outcome.kind === "denied") throw new RetouchError("sign_in_denied", SIGN_IN_DENIED);

  const machineId = await o.machineId();
  try {
    const { data } = await o.server.request<TokenAnswer>("POST", "app/sign-in/token/", {
      body: {
        code: outcome.code,
        codeVerifier: verifier,
        machineId,
        computerName,
        os: o.platform === "darwin" ? "mac" : "windows",
        appVersion: o.appVersion,
        devicePublicKey: o.devicePublicKey,
      },
    });
    return { sessionKey: data.sessionKey, email: data.account.email, computerId: data.computer?.id ?? null, computerName: data.computer?.name ?? computerName };
  } catch (error) {
    if (error instanceof ServerError) {
      throw error.code === "offline" ? new RetouchError("offline", OFFLINE_SIGN_IN) : new RetouchError(error.code, error.message);
    }
    throw error;
  }
}
