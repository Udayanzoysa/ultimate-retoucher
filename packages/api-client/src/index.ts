import { CsrfCache, sendWrite } from "./csrf.ts";

export type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  idempotencyKey?: string;
};

const apiBase = "/api/v1";

// Plain fields rather than constructor parameter properties, so Node's
// type stripping can load this module in the portal's node:test suites.
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors?: Record<string, unknown>;
  /** How long the server asks to wait before the next request, when it says so. */
  readonly retryAfterSeconds: number | null;

  constructor(
    status: number, code: string, message: string, fieldErrors?: Record<string, unknown>, retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Whether the server says that nobody is signed in any more. A wrong password is a 401 too, and no sign-in has ended there. */
export function isSignInEnded(error: unknown): boolean {
  return error instanceof ApiError
    && (error.code === "not_authenticated" || (error.status === 401 && error.code !== "invalid_credentials"));
}

type SignInEnded = { words: string; tell: () => void };
let signInEnded: SignInEnded | null = null;

/**
 * Calls `tell` for every answer that says the sign-in has ended, and puts `words` in place of the server's technical ones.
 * Only the customer website asks for it; the Admin Console handles the error itself. Returns the undo.
 */
export function onSignInEnded(page: SignInEnded): () => void {
  signInEnded = page;
  return () => { if (signInEnded === page) signInEnded = null; };
}

/** Every error made from an answer of the server goes through here, so no ended sign-in is missed. */
export function refused(error: ApiError): ApiError {
  if (!signInEnded || !isSignInEnded(error)) return error;
  signInEnded.tell();
  return new ApiError(error.status, error.code, signInEnded.words);
}

function retryAfter(response: Response): number | null {
  const value = response.headers.get("retry-after")?.trim() ?? "";
  return /^\d+$/.test(value) ? Number(value) : null;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const isJson = response.headers.get("content-type")?.includes("application/json");
  const payload = isJson ? await response.json() : undefined;
  if (!response.ok) {
    throw refused(new ApiError(
      response.status,
      payload?.code ?? "request_failed",
      payload?.message ?? "The request could not be completed. Please try again.",
      payload?.fieldErrors,
      retryAfter(response),
    ));
  }
  if (!isJson && response.status !== 204) {
    throw new ApiError(response.status, "unexpected_response", "The API returned an unexpected response.");
  }
  return payload as T;
}

async function send(path: string, init: RequestInit) {
  try {
    return await fetch(apiBase + path, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError(0, "network_error", "Could not connect to the studio API. Please try again.");
  }
}

const csrf = new CsrfCache(async () => {
  const response = await send("/auth/csrf/", { method: "GET" });
  return (await parseResponse<{ csrfToken: string }>(response)).csrfToken;
});

/** One request; a write carries the page's CSRF token. */
function deliver(path: string, init: RequestInit & { headers: Headers }, signal?: AbortSignal) {
  const url = path.startsWith("/") ? path : "/" + path;
  if (init.method === "GET") return send(url, { ...init, signal });
  return sendWrite(csrf, (token) => {
    init.headers.set("X-CSRFToken", token);
    return send(url, { ...init, signal });
  }, signal);
}

async function request<T>(path: string, options: RequestOptions, form?: FormData): Promise<T> {
  const { method = "GET", body, signal, idempotencyKey } = options;
  const headers = new Headers({ Accept: "application/json" });
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  if (!form && body !== undefined) headers.set("Content-Type", "application/json");
  const response = await deliver(path, {
    method,
    body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    headers,
  }, signal);
  return parseResponse<T>(response);
}

export async function apiBinary(path: string, options: RequestOptions = {}): Promise<ArrayBuffer> {
  const { method = "GET", body, signal, idempotencyKey } = options;
  const headers = new Headers({ Accept: "application/octet-stream, application/json" });
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await deliver(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers,
  }, signal);
  if (response.ok && response.headers.get("content-type")?.includes("application/octet-stream")) {
    return response.arrayBuffer();
  }
  // Error bodies are JSON and become ApiError; any other success type is unexpected.
  return parseResponse<ArrayBuffer>(response);
}

export function api<T>(path: string, options: RequestOptions = {}) {
  return request<T>(path, options);
}

export function apiUpload<T>(path: string, form: FormData, options: Omit<RequestOptions, "body"> = {}) {
  return request<T>(path, { method: "POST", ...options }, form);
}

export function newIdempotencyKey() {
  return crypto.randomUUID();
}
