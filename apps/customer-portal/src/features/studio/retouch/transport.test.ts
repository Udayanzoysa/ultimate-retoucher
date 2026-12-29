import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { apiBinary } from "@founders/api-client";

// The layers endpoint stores bundles gzip-compressed and sends them with
// Content-Encoding: gzip. fetch (browsers, and Node's undici here) inflates the
// body itself, so apiBinary must hand decodeBundle the original bytes.
test("apiBinary receives the decoded bytes of a gzip-encoded bundle", async (context) => {
  const bundle = new Uint8Array(64 * 1024);
  for (let index = 0; index < bundle.length; index += 1) bundle[index] = (index * 31 + (index >> 7)) & 0xff;
  const seen: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    seen.push(request);
    if (request.url === "/api/v1/auth/csrf/") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ csrfToken: "token" }));
      return;
    }
    const body = gzipSync(bundle);
    response.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Encoding": "gzip",
      "Content-Length": String(body.length),
      Vary: "Accept-Encoding",
    });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => realFetch(origin + String(input), init);
  context.after(() => {
    globalThis.fetch = realFetch;
    server.close();
  });

  const buffer = await apiBinary("/images/abc/retouch-layers/", { method: "POST", body: { operation: "SKIN_RETOUCHING" } });

  assert.deepEqual(new Uint8Array(buffer), bundle);
  const layers = seen.find((request) => request.url === "/api/v1/images/abc/retouch-layers/");
  assert.match(String(layers?.headers["accept-encoding"]), /gzip/);
});
