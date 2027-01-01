export class ServerError extends Error {
  readonly code: string;
  readonly status: number;
  readonly extras: Record<string, unknown>;
  /** The seconds of the answer's `Retry-After` header, or null when it had none that can be read. */
  readonly retryAfter: number | null;

  constructor(code: string, message: string, status: number, extras: Record<string, unknown> = {}, retryAfter: number | null = null) {
    super(message);
    this.name = "ServerError";
    this.code = code;
    this.status = status;
    this.extras = extras;
    this.retryAfter = retryAfter;
  }
}

/** `date` is the HTTP `Date` header in ms, or null when it is missing or unreadable. */
export type ServerAnswer<T> = { data: T; date: number | null };

export type RequestOptions = { body?: unknown; headers?: Record<string, string>; sessionKey?: string | null; timeoutMs?: number; signal?: AbortSignal };

export interface ServerLike {
  request<T>(method: "GET" | "POST", path: string, o?: RequestOptions): Promise<ServerAnswer<T>>;
}

/** What a request gives to `fetch`. One that takes a streamed body whole before it goes out calls `moved` each time more of it has left. */
export type SendInit = { method: "GET" | "POST"; headers: Record<string, string>; body?: string | ReadableStream<Uint8Array>; signal: AbortSignal; duplex: "half"; moved?: () => void };
export type Fetch = (url: string, init: SendInit) => Promise<Response>;

const GENERIC = "The server couldn’t answer. Try again later.";
const OFFLINE_MESSAGE = "The server can’t be reached.";
const DEFAULT_TIMEOUT_MS = 10_000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Every failure of the network, a time-out included. */
export const offline = () => new ServerError("offline", OFFLINE_MESSAGE, 0);

const textOf = (response: Response): Promise<string> => response.text().catch(() => { throw offline(); });

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The answer's JSON. An answer that is cut short is a lost connection, one that is no JSON the server's fault. */
export async function jsonOf(response: Response): Promise<unknown> {
  const data = parsed(await textOf(response));
  if (data === undefined) throw new ServerError("server_error", GENERIC, response.status);
  return data;
}

/** `Retry-After` as seconds from now: it is a number of seconds or a date. */
function retryAfterOf(headers: Headers): number | null {
  const value = headers.get("retry-after")?.trim() ?? "";
  if (/^\d+$/.test(value)) return Number(value);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/** Thin client for the server's app API. Never puts the session key in an error. */
export class ServerClient implements ServerLike {
  readonly #origin: string;
  readonly #appVersion: string;
  readonly #fetch: Fetch;
  readonly #timeoutMs: number;

  constructor(o: { origin: string; appVersion: string; fetch?: Fetch; timeoutMs?: number }) {
    this.#origin = o.origin.replace(/\/+$/, "");
    this.#appVersion = o.appVersion;
    this.#fetch = o.fetch ?? fetch;
    this.#timeoutMs = o.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async request<T>(method: "GET" | "POST", path: string, o: RequestOptions = {}): Promise<ServerAnswer<T>> {
    const timeout = AbortSignal.timeout(o.timeoutMs ?? this.#timeoutMs);
    const json = o.body !== undefined;
    const response = await this.send(method, path, {
      headers: { ...(json ? { "Content-Type": "application/json" } : {}), ...o.headers },
      body: json ? JSON.stringify(o.body) : undefined,
      sessionKey: o.sessionKey,
      signal: o.signal ? AbortSignal.any([timeout, o.signal]) : timeout,
    });
    const data = await jsonOf(response);
    const date = Date.parse(response.headers.get("date") ?? "");
    return { data: data as T, date: Number.isNaN(date) ? null : date };
  }

  /** One request. Gives the answer with its body unread; an answer that is not a success is thrown as a `ServerError`. */
  async send(
    method: "GET" | "POST",
    path: string,
    o: { headers?: Record<string, string>; body?: string | ReadableStream<Uint8Array>; sessionKey?: string | null; signal: AbortSignal; moved?: () => void },
  ): Promise<Response> {
    const headers: Record<string, string> = { Accept: "application/json", "X-App-Version": this.#appVersion, ...o.headers };
    if (o.sessionKey) headers.Authorization = `AppSession ${o.sessionKey}`;
    // `duplex` is what fetch asks for with a stream as the body.
    const init: SendInit = { method, headers, body: o.body, signal: o.signal, duplex: "half", moved: o.moved };
    const response = await this.#fetch(`${this.#origin}/api/v1/${path}`, init).catch(() => { throw offline(); });
    if (!response.ok) throw this.#errorFor(response, asRecord(parsed(await textOf(response))));
    return response;
  }

  #errorFor(response: Response, body: Record<string, unknown> | null): ServerError {
    const { status } = response;
    const retryAfter = retryAfterOf(response.headers);
    const code = typeof body?.code === "string" && body.code !== "" ? body.code : null;
    if (!body || !code) {
      const fallback = status === 401 ? "app_session_invalid" : status === 400 ? "invalid" : "server_error";
      return new ServerError(fallback, GENERIC, status, {}, retryAfter);
    }
    const { code: _code, message, ...extras } = body;
    return new ServerError(code, typeof message === "string" && message !== "" ? message : GENERIC, status, extras, retryAfter);
  }
}
