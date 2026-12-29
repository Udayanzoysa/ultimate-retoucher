import assert from "node:assert/strict";
import test from "node:test";
import { capabilitiesKey, cloudGate, engineInfo, engineName, getCapabilities, type Capabilities } from "./capabilities.ts";

const proRequired = { code: "pro_required", message: "Retouch4me Cloud is part of Pro." };
const free: Capabilities = {
  catalogueVersion: 1, selectionVersion: 1, mappingVersion: 1, plan: "free",
  engines: [
    { id: "local", name: "Ultimate Retoucher", isDefault: true, allowed: true, reason: null, simulated: false },
    { id: "retouch4me", name: "Retouch4me Cloud", isDefault: false, allowed: false, reason: proRequired, simulated: true },
  ],
  tools: [], pricing: null, limits: { batchPhotos: 2000 },
};
const pro: Capabilities = {
  ...free, plan: "pro", engines: [free.engines[0], { ...free.engines[1], allowed: true, reason: null }],
};

test("engine names people see", () => {
  assert.equal(engineName("local"), "Ultimate Retoucher");
  assert.equal(engineName("retouch4me"), "Retouch4me Cloud");
});

test("engineInfo gives the server's answer for an engine", () => {
  assert.equal(engineInfo(free, "retouch4me"), free.engines[1]);
  assert.equal(engineInfo(free, "local"), free.engines[0]);
});

test("until the server says otherwise only our engine is allowed", () => {
  for (const unknown of [undefined, { ...free, engines: [] }]) {
    assert.deepEqual(engineInfo(unknown, "local"),
      { id: "local", name: "Ultimate Retoucher", isDefault: true, allowed: true, reason: null, simulated: false });
    assert.deepEqual(engineInfo(unknown, "retouch4me"),
      { id: "retouch4me", name: "Retouch4me Cloud", isDefault: false, allowed: false, reason: null, simulated: false });
  }
});

test("the cloud gate follows the server and says why it is closed", () => {
  assert.deepEqual(cloudGate(pro, false), { allowed: true, reason: null });
  assert.deepEqual(cloudGate(free, false), { allowed: false, reason: proRequired.message });
  assert.deepEqual(cloudGate(undefined, false), { allowed: false, reason: null }, "still loading");
  assert.deepEqual(cloudGate(undefined, true),
    { allowed: false, reason: "Retouch4me Cloud couldn’t be checked. Refresh the page to try again." });
  assert.deepEqual(cloudGate(free, true), { allowed: false, reason: proRequired.message }, "a failed refresh keeps the last answer");
});

test("getCapabilities reads the capabilities route", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return Response.json(free);
  });
  assert.deepEqual(await getCapabilities(), free);
  assert.deepEqual(calls, ["/api/v1/capabilities/"]);
  assert.deepEqual(capabilitiesKey, ["studio-capabilities"]);
});
