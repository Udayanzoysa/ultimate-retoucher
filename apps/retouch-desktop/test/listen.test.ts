import assert from "node:assert/strict";
import type { Server } from "node:http";
import { test } from "node:test";
import { listen } from "./listen.mjs";

test("a test's server never keeps a port that fetch refuses", async () => {
  const ports = [6000, 10080, 50_000];
  const seen: string[] = [];
  const server = {
    listen: (_port: number, _host: string, done: () => void) => { seen.push(`listen ${ports[0]}`); done(); },
    address: () => ({ port: ports[0]!, address: "127.0.0.1", family: "IPv4" }),
    close: (done: () => void) => { seen.push(`close ${ports.shift()}`); done(); },
  };
  assert.equal(await listen(server as unknown as Server), "http://127.0.0.1:50000");
  assert.deepEqual(seen, ["listen 6000", "close 6000", "listen 10080", "close 10080", "listen 50000"]);
});
