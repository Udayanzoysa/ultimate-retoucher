import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { extname } from "node:path";
import { Readable } from "node:stream";
import { setTimeout as sleepFor } from "node:timers/promises";
import type { selectionRequest } from "../../shared/selection.ts";
import { RetouchError } from "../errors.ts";
import { jsonOf, offline, ServerError, type RequestOptions, type ServerAnswer, type ServerClient } from "../licence/server.ts";
import { NEEDS_SIGN_IN } from "../licence/words.ts";

export type Selection = ReturnType<typeof selectionRequest>;
/** `endsIn`: for how many ms from its answer the quote holds, by the server's clock; null when the server did not say. */
export type Quote = { id: string; unitCredits: number; enough: boolean; endsIn: number | null };
export type JobStatus = "queued" | "processing" | "completed" | "failed" | "cancelled" | "needs_review";
export type Job = { id: string; status: JobStatus; outputId: string | null; failureCode: string | null; failureMessage: string | null };

/** Waits `ms`, and rejects at once when the signal is aborted. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<unknown>;
export const sleep: Sleep = (ms, signal) => sleepFor(ms, undefined, { signal });

export type CloudClientOptions = {
  server: Pick<ServerClient, "request" | "send">;
  /**
   * The signed-in account, as it is when each request is sent. `accountId` is null too while no licence has ever named it.
   * `licensed`: whether this computer has a valid licence, without which the server takes no new work from it.
   * `settled` resolves when a sign-out or sign-in that is on its way is over.
   */
  account: { readonly sessionKey: string | null; readonly accountId: string | null; readonly licensed: boolean; settled?(): Promise<void> };
  /** How long a request may take; a file that is sent or received may take longer while its bytes move. */
  timeoutMs?: number;
  /** A clock in ms that never goes back. */
  now?: () => number;
  sleep?: Sleep;
};

/** No request before this time. A server that asks to slow down means all the clients made from one. */
type Pace = { until: number };

/** Said of what another account than the signed-in one queued. */
export const OTHER_ACCOUNT = "This photo was started with another account. Sign in with that account, then press Retry.";
const TIMEOUT_MS = 60_000;
/** The largest file the server takes. A larger one is not sent: `systemFetch` holds a file whole, and the refusal could be lost. */
const MOST_BYTES = 64 * 1024 * 1024;
/** How long the light question whether the server answers may take. */
const QUESTION_MS = 10_000;
/** After a 429, in seconds: without a `Retry-After`, the least and the most. */
const WAIT = 15;
const LEAST_WAIT = 1;
const MOST_WAIT = 90;
const STATUSES: readonly unknown[] = ["queued", "processing", "completed", "failed", "cancelled", "needs_review"] satisfies JobStatus[];

/** Whether a request got no answer from our server: the network lost it, or what stands before the server answered for it. */
export const isNoAnswer = (error: unknown): boolean =>
  error instanceof ServerError && (error.code === "offline" || error.status === 502 || error.status === 503 || error.status === 504);

/** Whether our server itself says that what was asked for is not there, and not something that stands before it. */
export const saysNotFound = (error: unknown): boolean => error instanceof ServerError && error.status === 404 && error.code === "not_found";

const noAnswer = () => new ServerError("server_error", "The server couldn’t answer. Try again later.", 200);
const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
const textOr = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
/** A file name inside the quotes of a multipart header, as browsers write it. */
const quoted = (name: string) => name.replace(/"/g, "%22").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

function idOf(body: Record<string, unknown>): string {
  const id = textOr(body.id);
  if (id === null) throw noAnswer();
  return id;
}

function jobOf(data: unknown): Job {
  const body = record(data);
  if (!STATUSES.includes(body.status)) throw noAnswer();
  return {
    id: idOf(body), status: body.status as JobStatus, outputId: textOr(body.outputId),
    failureCode: textOr(body.failureCode), failureMessage: textOr(body.failureMessage),
  };
}

/**
 * Aborts `ms` after the last `moved()`, or when `outer` does, and always at `over()`: Chromium holds an answer that was not
 * read to its end for ever, and after a few of them no request of the app gets through.
 */
function patience(ms: number, outer?: AbortSignal) {
  const late = new AbortController();
  let timer: NodeJS.Timeout;
  const moved = () => {
    clearTimeout(timer);
    timer = setTimeout(() => late.abort(), ms);
  };
  moved();
  const over = () => {
    clearTimeout(timer);
    late.abort();
  };
  return { signal: outer ? AbortSignal.any([late.signal, outer]) : late.signal, moved, over };
}

/**
 * The server's routes for a photo that goes to Retouch4me Cloud. Files are streamed here (`systemFetch` holds an upload
 * whole). A server that asks to slow down (429) is never an error here: every request of this client then waits, and is sent again. An aborted
 * signal ends a request with Cancelled. What belongs to an account is asked for with `forAccount` only. New work (an
 * upload, a quote, a submit) is refused unsent (`unlicensed`) while this computer has no valid licence; the rest is not.
 */
export class CloudClient {
  readonly #options: CloudClientOptions;
  readonly #server: CloudClientOptions["server"];
  readonly #account: CloudClientOptions["account"];
  readonly #timeoutMs: number;
  readonly #now: () => number;
  readonly #sleep: Sleep;
  readonly #pace: Pace;
  /** The one account it sends for; undefined: whichever is signed in. */
  readonly #owner: string | null | undefined;

  constructor(o: CloudClientOptions, bound: { owner?: string | null; pace: Pace } = { pace: { until: -Infinity } }) {
    this.#options = o;
    this.#owner = bound.owner;
    this.#pace = bound.pace;
    this.#server = o.server;
    this.#account = o.account;
    this.#timeoutMs = o.timeoutMs ?? TIMEOUT_MS;
    this.#now = o.now ?? (() => performance.now());
    this.#sleep = o.sleep ?? sleep;
  }

  /** The id of the signed-in account; null when no one is. */
  get accountId(): string | null {
    return this.#options.account.accountId;
  }

  /** Whether this computer has a valid licence, so that new work may be sent. */
  get licensed(): boolean {
    return this.#options.account.licensed;
  }

  /**
   * This client for what `owner` queued: each request is refused unsent (`other_account`) when another account is signed
   * in at the moment it would be sent. Null, for what has no account: that is refused under every one.
   */
  forAccount(owner: string | null): CloudClient {
    return new CloudClient(this.#options, { owner, pace: this.#pace });
  }

  async upload(path: string, name: string, signal?: AbortSignal): Promise<{ id: string }> {
    const { size } = await fs.stat(path);
    const boundary = `ur-${randomUUID()}`;
    const type = extname(name).toLowerCase() === ".png" ? "image/png" : "image/jpeg";
    const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${quoted(name)}"\r\nContent-Type: ${type}\r\n\r\n`);
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    return this.#ask(signal, async (sessionKey) => {
      if (size > MOST_BYTES) throw new ServerError("request_too_large", "Request too large.", 413); // as the server says it
      const { signal: ends, moved, over } = patience(this.#timeoutMs, signal);
      /** Why the file could not be read: fetch reports it like a lost connection. */
      let unread: unknown = null;
      async function* body() {
        yield head;
        try {
          let sent = 0;
          for await (const chunk of createReadStream(path)) {
            moved();
            sent += (chunk as Buffer).length;
            if (sent > size) break;
            yield chunk as Buffer;
          }
          if (sent !== size) throw new Error("The photo’s file changed while it was sent.");
        } catch (error) {
          unread = error;
          throw error;
        }
        yield tail;
      }
      try {
        const response = await this.#server.send("POST", "app/images/", {
          sessionKey, signal: ends, moved, body: Readable.toWeb(Readable.from(body())) as ReadableStream<Uint8Array>,
          // The length is stated: a server that reads by it would take a body without one for an empty one.
          headers: { "Content-Type": `multipart/form-data; boundary=${boundary}`, "Content-Length": String(head.length + size + tail.length) },
        });
        return { id: idOf(record(await jsonOf(response))) };
      } catch (error) {
        throw unread ?? error;
      } finally {
        over();
      }
    }, true);
  }

  async quote(selection: Selection, photoCount: number, signal?: AbortSignal): Promise<Quote> {
    const { data, date } = await this.#answer("POST", "app/quotes/", { body: { selection, photoCount } }, signal, true);
    const body = record(data);
    const { unitCredits, enough } = body;
    if (typeof unitCredits !== "number" || typeof enough !== "boolean") throw noAnswer();
    const ends = Date.parse(textOr(body.expiresAt) ?? "");
    return { id: idOf(body), unitCredits, enough, endsIn: date === null || Number.isNaN(ends) ? null : ends - date };
  }

  /**
   * Makes the job of this key, or gives the one it made before. The signal ends only a wait before it is sent: once it
   * is sent the answer is waited for, because only the answer has the job's id, which a cancel needs.
   */
  async submit(key: string, imageId: string, quoteId: string, selection: Selection, signal?: AbortSignal): Promise<Job> {
    const body = { operationId: "RETOUCH_SELECTION", imageId, quoteId, params: { selection } };
    return this.#ask(signal, async (sessionKey) => jobOf((await this.#server.request("POST", "app/jobs/", {
      sessionKey, timeoutMs: this.#timeoutMs, headers: { "Idempotency-Key": key }, body,
    })).data), true);
  }

  async job(id: string, signal?: AbortSignal): Promise<Job> {
    return jobOf(await this.#json("GET", `app/jobs/${encodeURIComponent(id)}/`, {}, signal));
  }

  /**
   * The job that was made with this idempotency key, or null when our server says that there is none: any other 404, such
   * as that of a server without this route, is no answer. Asking never makes one.
   */
  async jobByKey(key: string, signal?: AbortSignal): Promise<Job | null> {
    try {
      return jobOf(await this.#json("GET", `app/jobs/by-key/?key=${encodeURIComponent(key)}`, {}, signal));
    } catch (error) {
      if (saysNotFound(error)) return null;
      throw error;
    }
  }

  /** As with `submit`, the signal ends only a wait before it is sent. */
  async cancel(id: string, signal?: AbortSignal): Promise<void> {
    await this.#ask(signal, async (sessionKey) => {
      await this.#server.request("POST", `app/jobs/${encodeURIComponent(id)}/cancel/`, { sessionKey, timeoutMs: this.#timeoutMs });
    });
  }

  /** The light question: whether the server answers at all, whatever it says. Never rejects; an aborted one is false. */
  async answers(signal?: AbortSignal): Promise<boolean> {
    try {
      const { sessionKey } = this.#account;
      await this.#server.request("GET", "app/capabilities/", { sessionKey, signal, timeoutMs: Math.min(QUESTION_MS, this.#timeoutMs) });
      return true;
    } catch (error) {
      return !isNoAnswer(error);
    }
  }

  /** Writes the picture to `toPath`, which is there only when all of it has come. */
  async download(imageId: string, toPath: string, signal?: AbortSignal): Promise<void> {
    const part = `${toPath}.part`;
    await this.#ask(signal, async (sessionKey) => {
      const { signal: ends, moved, over } = patience(this.#timeoutMs, signal);
      try {
        const response = await this.#server.send("GET", `app/images/${encodeURIComponent(imageId)}/download/`, {
          sessionKey, signal: ends, headers: { Accept: "*/*", "Accept-Encoding": "identity" },
        });
        const file = await fs.open(part, "w");
        try {
          const reader = response.body?.getReader();
          let bytes = 0;
          for (;;) {
            // Only the reading is the network's: a disk that is full keeps its own error.
            const next = await reader?.read().catch(() => { throw offline(); });
            if (!next || next.done) break;
            moved();
            bytes += next.value.length;
            await file.appendFile(next.value);
          }
          const length = response.headers.get("content-length");
          if (length !== null && Number(length) !== bytes) throw offline();
        } finally {
          await file.close();
        }
        await fs.rename(part, toPath);
      } catch (error) {
        await fs.rm(part, { force: true }).catch(() => undefined);
        throw error;
      } finally {
        over();
      }
    });
  }

  /**
   * Whether the session that the server refused has gone here too. At a sign-out the server ends it before the app has the
   * answer, so what is on its way is waited for.
   */
  async #hasGone(sessionKey: string, signal?: AbortSignal): Promise<boolean> {
    if (!signal?.aborted) {
      const aborted = new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
      await Promise.race([this.#account.settled?.(), aborted]);
    }
    return this.#account.sessionKey !== sessionKey;
  }

  #answer(method: "GET" | "POST", path: string, o: RequestOptions, signal?: AbortSignal, newWork = false): Promise<ServerAnswer<unknown>> {
    return this.#ask(signal, (sessionKey) => this.#server.request(method, path, { ...o, sessionKey, signal, timeoutMs: this.#timeoutMs }), newWork);
  }

  async #json(method: "GET" | "POST", path: string, o: RequestOptions, signal?: AbortSignal): Promise<unknown> {
    return (await this.#answer(method, path, o, signal)).data;
  }

  async #ask<T>(signal: AbortSignal | undefined, send: (sessionKey: string) => Promise<T>, newWork = false): Promise<T> {
    const stop = () => {
      if (signal?.aborted) throw new RetouchError("cancelled", "Cancelled.");
    };
    for (;;) {
      for (let left; (left = this.#pace.until - this.#now()) > 0;) {
        stop();
        await this.#sleep(left, signal).catch((error: unknown) => { stop(); throw error; });
      }
      stop();
      const { sessionKey, accountId } = this.#account;
      if (sessionKey === null) throw new ServerError("signed_out", NEEDS_SIGN_IN, 401);
      if (this.#owner !== undefined) {
        if (accountId === null) throw new ServerError("signed_out", NEEDS_SIGN_IN, 401);
        if (accountId !== this.#owner) throw new RetouchError("other_account", OTHER_ACCOUNT);
      }
      if (newWork && !this.licensed) throw new RetouchError("unlicensed", NEEDS_SIGN_IN);
      try {
        return await send(sessionKey);
      } catch (error) {
        if (error instanceof ServerError && error.status === 429) {
          const seconds = Math.min(MOST_WAIT, Math.max(LEAST_WAIT, error.retryAfter ?? WAIT));
          this.#pace.until = Math.max(this.#pace.until, this.#now() + seconds * 1000);
          continue;
        }
        if (error instanceof ServerError && error.code === "offline") stop(); // an abort looks like a lost connection
        if (error instanceof ServerError && error.code === "app_session_invalid" && (await this.#hasGone(sessionKey, signal))) {
          throw new ServerError("signed_out", NEEDS_SIGN_IN, 401);
        }
        throw error;
      }
    }
  }
}
