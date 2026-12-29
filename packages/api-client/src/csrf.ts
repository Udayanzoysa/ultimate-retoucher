/** One token per page load, shared by every write: many writes that start together wait for the same request. */
export class CsrfCache {
  private readonly fetchToken: () => Promise<string>;
  private token: Promise<string> | null = null;

  constructor(fetchToken: () => Promise<string>) {
    this.fetchToken = fetchToken;
  }

  get(): Promise<string> {
    if (this.token) return this.token;
    const token = this.fetchToken();
    this.token = token;
    // A failed request is not kept: the next write asks again.
    token.catch(() => { if (this.token === token) this.token = null; });
    return token;
  }

  clear(): void {
    this.token = null;
  }
}

/** Whether the server refused the token itself. A 403 that names any other reason is the answer to the request. */
async function tokenRefused(response: Response): Promise<boolean> {
  if (response.status !== 403) return false;
  const code = await response.clone().json().then((body) => body?.code, () => undefined);
  return code === undefined || code === "csrf_rejected";
}

function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const leave = () => reject(signal.reason);
    if (signal.aborted) return leave();
    signal.addEventListener("abort", leave, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", leave));
  });
}

/** Sends a write with the page's token. When the server refuses the token, a new one is fetched and the write sent once more. */
export async function sendWrite(
  cache: CsrfCache, send: (token: string) => Promise<Response>, signal?: AbortSignal,
): Promise<Response> {
  const asked = cache.get();
  const response = await send(await unlessAborted(asked, signal));
  if (!await tokenRefused(response)) return response;
  // Another write may have replaced it already; that one is used then.
  if (cache.get() === asked) cache.clear();
  return send(await unlessAborted(cache.get(), signal));
}
