import assert from "node:assert/strict";
import test from "node:test";
import {
  capabilitiesKey, cloudGate, engineInfo, engineName, getCapabilities, modeWords, premiumDisclosure, reasonText, type Capabilities,
} from "./capabilities.ts";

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
  assert.equal(engineName("local"), "Standard");
  assert.equal(engineName("retouch4me"), "Premium");
});

test("engineInfo gives the server's answer for an engine", () => {
  assert.equal(engineInfo(free, "retouch4me"), free.engines[1]);
  assert.equal(engineInfo(free, "local"), free.engines[0]);
});

test("until the server says otherwise only our engine is allowed", () => {
  for (const unknown of [undefined, { ...free, engines: [] }]) {
    assert.deepEqual(engineInfo(unknown, "local"),
      { id: "local", name: "Standard", isDefault: true, allowed: true, reason: null, simulated: false });
    assert.deepEqual(engineInfo(unknown, "retouch4me"),
      { id: "retouch4me", name: "Premium", isDefault: false, allowed: false, reason: null, simulated: false });
  }
});

test("the cloud gate follows the server and says why it is closed", () => {
  assert.deepEqual(cloudGate(pro, false), { allowed: true, reason: null });
  assert.deepEqual(cloudGate(free, false), { allowed: false, reason: "Premium is part of Pro." });
  assert.deepEqual(cloudGate(undefined, false), { allowed: false, reason: null }, "still loading");
  assert.deepEqual(cloudGate(undefined, true),
    { allowed: false, reason: "Premium couldn’t be checked. Refresh the page to try again." });
  assert.deepEqual(cloudGate(free, true), { allowed: false, reason: "Premium is part of Pro." }, "a failed refresh keeps the last answer");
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

test("the server's sentences are shown in the words customers know", () => {
  assert.equal(reasonText(null), null);
  assert.equal(reasonText(proRequired), "Premium is part of Pro.");
  assert.equal(reasonText({ code: "cloud_off", message: "Retouch4me Cloud is not open yet." }), "Premium is not open yet.");
  assert.equal(reasonText({ code: "vendor_unconfigured", message: "Retouch4me Cloud is not set up on this server." }),
    "Premium is not available right now.");
  assert.equal(reasonText({ code: "not_on_engine", message: "Not available with Ultimate Retoucher processing yet." }),
    "Not available with Standard processing yet.");
  assert.equal(reasonText({ code: "new_code", message: "Retouch4me is busy." }), "Premium is busy.", "a code this page does not know");
  assert.equal(modeWords("Sign in to Ultimate Retoucher."), "Sign in to Ultimate Retoucher.", "the product keeps its name");
});

test("the Premium disclosure says the photo goes to a third party, and names it", () => {
  assert.equal(premiumDisclosure, "Premium sends your photo to a third-party processor (Retouch4me Cloud) after you confirm.");
});
