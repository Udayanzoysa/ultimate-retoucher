import type { Readable } from "node:stream";
import type { IncomingMessage, Net, Session } from "electron";
import type { Fetch, SendInit } from "./server.ts";

/** No cookie and no answer is kept or sent along. A redirect is refused: Chromium would take the session key to the other address. */
const RULES = { credentials: "omit", cache: "no-store", redirect: "error" } as const;
/** How often an upload is asked how many of its bytes have gone out. */
const LOOK_MS = 250;
/** The statuses of answers that have no body, not even an empty one. */
const NO_BODY: readonly number[] = [204, 205, 304];

async function responseOf(message: IncomingMessage): Promise<Response> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of message as unknown as Readable) chunks.push(chunk as Uint8Array);
  const headers = Object.entries(message.headers).map(([name, value]): [string, string] =>
    // As bytes, which is all that `Headers` takes: a proxy may add any letters.
    [name, Buffer.from(String(value), "utf8").toString("latin1")]);
  return new Response(NO_BODY.includes(message.statusCode) ? null : Buffer.concat(chunks), { status: message.statusCode, headers });
}

/**
 * Sends a streamed body. Chromium states the length itself (it refuses a request that does) and can only do so with the
 * whole body at hand: it is held in memory until it has gone out. So reading the file says nothing about the line, and
 * `moved` is called for the bytes that have left.
 */
async function upload(session: Session, net: Pick<Net, "request">, url: string, init: SendInit, body: ReadableStream<Uint8Array>): Promise<Response> {
  const { signal } = init;
  const headers = Object.fromEntries(Object.entries(init.headers).filter(([name]) => name.toLowerCase() !== "content-length"));
  const request = net.request({ url, method: init.method, headers, session, ...RULES });
  let gone = 0;
  const look = setInterval(() => {
    const { current } = request.getUploadProgress();
    if (current > gone) init.moved?.();
    gone = current;
  }, LOOK_MS);
  let stop = () => {};
  const fill = async () => {
    for await (const chunk of body as unknown as Readable) {
      signal.throwIfAborted();
      request.write(chunk as Buffer);
    }
    request.end();
  };
  try {
    return await new Promise<Response>((resolve, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener("abort", stop);
      request.on("error", reject);
      request.on("response", (message) => void responseOf(message).then(resolve, reject));
      fill().catch(reject);
    });
  } catch (error) {
    request.abort();
    throw error;
  } finally {
    clearInterval(look);
    signal.removeEventListener("abort", stop);
  }
}

/**
 * `fetch` by Chromium's network, which knows the proxy settings and the trusted certificates of this computer. Node's own
 * knows neither: behind a company's proxy, or an antivirus that signs the traffic anew, no one could sign in.
 * `session` must be one that is not written to disk and that no window uses.
 */
export function systemFetch(session: Session, net: Pick<Net, "request">): Fetch {
  return async (url, init) =>
    init.body instanceof ReadableStream ? upload(session, net, url, init, init.body) : session.fetch(url, { ...init, ...RULES });
}
