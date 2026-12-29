import assert from "node:assert/strict";
import test from "node:test";
import { engineChoice, offersRealRun } from "./engine-choice.ts";

const open = { allowed: true, reason: null };
const free = { allowed: false, reason: "Retouch4me Cloud is part of Pro." };
const both = ["local", "retouch4me"] as const;
const rawWords = "Retouch4me Cloud takes JPEG and PNG photos, not Camera RAW.";

test("no choice means our engine", () => {
  assert.deepEqual(engineChoice({ providers: [...both], chosen: null, rawPhoto: false, cloud: open }),
    { provider: "local", cloudOffered: true, cloudAllowed: true, cloudReason: null });
  assert.equal(engineChoice({ providers: ["retouch4me", "local"], chosen: null, rawPhoto: false, cloud: open }).provider, "local");
  assert.equal(engineChoice({ providers: [...both], chosen: "local", rawPhoto: false, cloud: open }).provider, "local");
});

test("the cloud is used only when chosen and allowed", () => {
  assert.equal(engineChoice({ providers: [...both], chosen: "retouch4me", rawPhoto: false, cloud: open }).provider, "retouch4me");
  const notListed = engineChoice({ providers: ["local"], chosen: "retouch4me", rawPhoto: false, cloud: open });
  assert.equal(notListed.provider, "local");
  assert.equal(notListed.cloudOffered, false);
});

test("a free account's choice of the cloud stays on our engine and gives the reason", () => {
  assert.deepEqual(engineChoice({ providers: [...both], chosen: "retouch4me", rawPhoto: false, cloud: free }),
    { provider: "local", cloudOffered: true, cloudAllowed: false, cloudReason: "Retouch4me Cloud is part of Pro." });
});

test("a tool with no path on our engine starts nowhere until the cloud is chosen", () => {
  const cloudOnly = { providers: ["retouch4me" as const], rawPhoto: false };
  assert.equal(engineChoice({ ...cloudOnly, chosen: null, cloud: open }).provider, null);
  assert.equal(engineChoice({ ...cloudOnly, chosen: "local", cloud: open }).provider, null);
  assert.equal(engineChoice({ ...cloudOnly, chosen: "retouch4me", cloud: free }).provider, null);
  assert.equal(engineChoice({ ...cloudOnly, chosen: "retouch4me", cloud: open }).provider, "retouch4me");
  assert.equal(engineChoice({ providers: [], chosen: "retouch4me", rawPhoto: false, cloud: open }).provider, null);
});

test("a RAW photo never goes to the cloud", () => {
  assert.deepEqual(engineChoice({ providers: [...both], chosen: "retouch4me", rawPhoto: true, cloud: open }),
    { provider: "local", cloudOffered: true, cloudAllowed: false, cloudReason: rawWords });
  assert.equal(engineChoice({ providers: ["retouch4me"], chosen: "retouch4me", rawPhoto: true, cloud: open }).provider, null);
  assert.equal(engineChoice({ providers: [...both], chosen: null, rawPhoto: true, cloud: free }).cloudReason, free.reason,
    "the account's own reason comes first");
});

test("a real run is offered for a simulated result only when the cloud is not simulated itself", () => {
  const job = { status: "completed" as const, isSimulated: true, operationId: "heal" };
  const asked = { job, operationId: "heal", provider: "retouch4me" as const, cloudSimulated: false };
  assert.equal(offersRealRun(asked), true);
  assert.equal(offersRealRun({ ...asked, cloudSimulated: true }), false, "the new version would be simulated too");
  assert.equal(offersRealRun({ ...asked, provider: "local" }), false);
  assert.equal(offersRealRun({ ...asked, operationId: "other" }), false);
  assert.equal(offersRealRun({ ...asked, job: { ...job, isSimulated: false } }), false);
  assert.equal(offersRealRun({ ...asked, job: { ...job, status: "failed" } }), false);
  assert.equal(offersRealRun({ ...asked, job: undefined }), false);
});
