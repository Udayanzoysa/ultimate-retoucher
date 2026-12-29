import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterEach, test } from "node:test";
import { Capabilities } from "../src/main/cloud/capabilities.ts";
import { ServerClient } from "../src/main/licence/server.ts";
import type { Plan } from "../src/shared/contract.ts";
import { capabilitiesBody } from "./cloud-fixtures.ts";
import { listen } from "./listen.mjs";

const OFFLINE = "Connect to the internet to use Retouch4me Cloud.";
const MINUTE = 60_000;

let server: Server | null = null;
const shut = async () => {
  const running = server;
  server = null;
  if (running) await new Promise<void>((resolve) => { running.closeAllConnections(); running.close(() => resolve()); });
};
afterEach(shut);

/** The product's server, answering `GET app/capabilities/` with `body` (and `status`), and a signed-in account. */
async function world(body: unknown, plan: Plan | null = "free") {
  const w = {
    body, status: 200, t: 1_800_000_000_000,
    seen: [] as { method: string | undefined; url: string | undefined; auth: string | undefined }[],
    account: { sessionKey: "session-1" as string | null, plan, state: () => ({ plan: w.account.plan }) },
    /** Runs when a request arrives, before its answer. */
    asked: () => {},
  };
  server = createServer((req, res) => {
    w.seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const answer = JSON.stringify(w.body);
    w.asked();
    res.writeHead(w.status, { "Content-Type": "application/json" });
    res.end(answer);
  });
  const client = new ServerClient({ origin: await listen(server), appVersion: "0.8.0" });
  return { ...w, w, capabilities: new Capabilities(client, w.account, () => w.t) };
}

test("free account: cloud not allowed with the server's reason", async () => {
  const { w, capabilities } = await world(capabilitiesBody());
  assert.deepEqual(await capabilities.get(), {
    plan: "free",
    cloud: { allowed: false, reason: "Retouch4me Cloud is part of Pro.", simulated: true },
    pricing: { version: "staging-1", simulated: true, credits: { local: 1, retouch4me: 2 } },
    fresh: true,
  });
  assert.deepEqual(w.seen, [{ method: "GET", url: "/api/v1/app/capabilities/", auth: "AppSession session-1" }]);
});

test("pro account: cloud allowed", async () => {
  const { capabilities } = await world(capabilitiesBody({ plan: "pro", allowed: true }));
  const facts = await capabilities.get();
  assert.equal(facts.plan, "pro");
  assert.deepEqual(facts.cloud, { allowed: true, reason: null, simulated: true });
});

test("a server without prices gives no price", async () => {
  const { capabilities } = await world(capabilitiesBody({ plan: "pro", allowed: true, pricing: null }));
  const facts = await capabilities.get();
  assert.equal(facts.pricing, null);
  assert.equal(facts.cloud.allowed, true);
});

test("offline: cloud not allowed, plan from the licence", async () => {
  const { capabilities } = await world(capabilitiesBody(), "pro");
  await shut();
  const offline = { plan: "pro", cloud: { allowed: false, reason: OFFLINE, simulated: false }, pricing: null, fresh: false };
  assert.deepEqual(capabilities.cached(), offline);
  assert.deepEqual(await capabilities.get(), offline);
  assert.deepEqual(capabilities.cached(), offline);
});

test("answers are reused for ten minutes", async () => {
  const { w, capabilities } = await world(capabilitiesBody());
  const first = await capabilities.get();
  w.body = capabilitiesBody({ plan: "pro", allowed: true });
  w.t += 10 * MINUTE - 1;
  assert.deepEqual(await capabilities.get(), first);
  assert.deepEqual(capabilities.cached(), first);
  assert.equal(w.seen.length, 1);
  w.t += 1;
  assert.equal(capabilities.cached().fresh, false);
  assert.equal((await capabilities.get()).cloud.allowed, true);
  assert.equal(w.seen.length, 2);
});

test("a recheck asks again within the ten minutes, and offline it forgets the kept answer", async () => {
  const { w, capabilities } = await world(capabilitiesBody({ plan: "pro", allowed: true }), "pro");
  assert.equal((await capabilities.get()).cloud.allowed, true);
  w.body = capabilitiesBody();
  assert.equal((await capabilities.get({ recheck: true })).cloud.allowed, false);
  w.body = capabilitiesBody({ plan: "pro", allowed: true });
  assert.equal((await capabilities.get({ recheck: true })).cloud.allowed, true);
  await shut();
  assert.equal((await capabilities.get({ recheck: true })).cloud.reason, OFFLINE);
  assert.equal((await capabilities.get()).cloud.allowed, false);
});

test("an offline answer is not kept: the next call asks again", async () => {
  const { w, capabilities } = await world(capabilitiesBody());
  w.status = 503;
  assert.equal((await capabilities.get()).fresh, false);
  w.status = 200;
  assert.equal((await capabilities.get()).fresh, true);
});

test("one account's answer is never used for another", async () => {
  const { w, capabilities } = await world(capabilitiesBody({ plan: "pro", allowed: true }), "pro");
  assert.equal((await capabilities.get()).cloud.allowed, true);
  w.body = capabilitiesBody();
  Object.assign(w.account, { sessionKey: "session-2", plan: "free" });
  assert.equal(capabilities.cached().cloud.allowed, false);
  assert.equal((await capabilities.get()).cloud.allowed, false);
  assert.equal(w.seen.at(-1)!.auth, "AppSession session-2");
});

test("the kept answer is dropped when the licence's plan changes", async () => {
  const { w, capabilities } = await world(capabilitiesBody({ plan: "pro", allowed: true }), "pro");
  assert.equal((await capabilities.get()).cloud.allowed, true);
  w.account.plan = "free";
  w.body = capabilitiesBody();
  assert.equal(capabilities.cached().cloud.allowed, false);
  assert.equal((await capabilities.get()).cloud.allowed, false);
  assert.equal(w.seen.length, 2);
  // Also when it changes while the server answers.
  w.asked = () => {
    w.asked = () => {};
    w.account.plan = "pro";
    w.body = capabilitiesBody({ plan: "pro", allowed: true });
  };
  assert.equal((await capabilities.get({ recheck: true })).plan, "pro");
});

test("a forgotten answer is asked for again", async () => {
  const { w, capabilities } = await world(capabilitiesBody({ plan: "pro", allowed: true }), "pro");
  await capabilities.get();
  w.body = capabilitiesBody();
  capabilities.forget();
  assert.equal((await capabilities.get()).cloud.allowed, false);
});

test("an account that changes while the server answers gets its own answer", async () => {
  const { w, capabilities } = await world(capabilitiesBody({ plan: "pro", allowed: true }), "pro");
  w.asked = () => {
    w.asked = () => {};
    w.body = capabilitiesBody();
    Object.assign(w.account, { sessionKey: "session-2", plan: "free" });
  };
  assert.equal((await capabilities.get()).cloud.allowed, false);
});

test("signed out: nothing is asked and the cloud is not allowed", async () => {
  const { w, capabilities } = await world(capabilitiesBody({ plan: "pro", allowed: true }), null);
  w.account.sessionKey = null;
  const facts = await capabilities.get();
  assert.deepEqual(facts, {
    plan: "free", cloud: { allowed: false, reason: "Sign in once online to use the retouch tools and export.", simulated: false }, pricing: null, fresh: false,
  });
  assert.equal(w.seen.length, 0);
});

test("a newer catalogue on the server turns the cloud choice off", async () => {
  for (const newer of [{ catalogueVersion: 2 }, { selectionVersion: 2 }]) {
    const { capabilities } = await world({ ...capabilitiesBody({ plan: "pro", allowed: true }), ...newer });
    const { cloud } = await capabilities.get();
    assert.deepEqual(cloud, { allowed: false, reason: "Update Ultimate Retoucher to use Retouch4me Cloud.", simulated: true });
    await shut();
  }
});

test("an answer in another shape never allows the cloud", async () => {
  const good = capabilitiesBody({ plan: "pro", allowed: true });
  const { w, capabilities } = await world(null, "pro");
  for (const body of [
    null, [], "yes", {}, { ...good, engines: undefined }, { ...good, engines: [] }, { ...good, engines: [null] }, { ...good, plan: "studio" },
    { ...good, catalogueVersion: "1" }, { ...good, engines: [{ id: "retouch4me", allowed: "true" }] },
  ]) {
    w.body = body;
    const facts = await capabilities.get({ recheck: true });
    assert.deepEqual([facts.cloud.allowed, facts.fresh, facts.plan], [false, false, "pro"], JSON.stringify(body));
    assert.equal(facts.cloud.reason, "The server couldn’t answer. Try again later.");
  }
  w.body = { ...good, pricing: { version: "x", simulated: false, credits: { local: 1 } } };
  assert.equal((await capabilities.get({ recheck: true })).pricing, null);
});
