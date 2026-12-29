import assert from "node:assert/strict";
import test from "node:test";
import type { Capabilities } from "./capabilities.ts";
import { modeOptions } from "./mode-options.ts";

const pro: Capabilities = {
  catalogueVersion: 1, selectionVersion: 1, mappingVersion: 1, plan: "pro",
  engines: [
    { id: "local", name: "Ultimate Retoucher", isDefault: true, allowed: true, reason: null, simulated: false },
    { id: "retouch4me", name: "Retouch4me Cloud", isDefault: false, allowed: true, reason: null, simulated: false },
  ],
  tools: [], pricing: { version: "p1", simulated: false, unit: "photo", credits: { local: 0, retouch4me: 1 } }, limits: { batchPhotos: 2000 },
};

test("the choice is always Standard then Premium, with where the photo goes and the server's price", () => {
  assert.deepEqual(modeOptions({ capabilities: pro, cloudAllowed: true, cloudReason: null }), [
    { value: "local", name: "Standard", detail: "On our servers · No charge", reason: null, disabled: false },
    { value: "retouch4me", name: "Premium", detail: "Third-party processor · 1 credit a photo", reason: null, disabled: false },
  ]);
});

test("a Free account sees Premium with the reason it is closed", () => {
  const [standard, premium] = modeOptions({ capabilities: { ...pro, plan: "free" }, cloudAllowed: false, cloudReason: "Premium is part of Pro." });
  assert.equal(standard.disabled, false);
  assert.deepEqual([premium.name, premium.disabled, premium.reason], ["Premium", true, "Premium is part of Pro."]);
});

test("no price is shown until the server gives one, or where the tool has its own", () => {
  const places = ["On our servers", "Third-party processor"];
  assert.deepEqual(modeOptions({ capabilities: undefined, cloudAllowed: false, cloudReason: null }).map((option) => option.detail), places);
  assert.deepEqual(modeOptions({ capabilities: { ...pro, pricing: null }, cloudAllowed: true, cloudReason: null }).map((option) => option.detail), places);
  assert.deepEqual(modeOptions({ capabilities: pro, cloudAllowed: true, cloudReason: null, prices: false }).map((option) => option.detail), places);
});

test("a simulated Premium is marked, and a tool Standard can't run says so", () => {
  const simulated = { ...pro, engines: [pro.engines[0], { ...pro.engines[1], simulated: true }] };
  const [standard, premium] = modeOptions({ capabilities: simulated, cloudAllowed: true, cloudReason: null, localAvailable: false });
  assert.equal(premium.name, "Premium (simulated)");
  assert.deepEqual([standard.disabled, standard.reason], [true, "This tool is not available with Standard yet."]);
});
