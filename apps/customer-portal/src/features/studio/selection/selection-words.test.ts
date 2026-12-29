import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@founders/api-client";
import type { CloudParams } from "../api.ts";
import { pro } from "./fixtures/capabilities.ts";
import {
  billingNote, creditsLine, priceNote, quoteCostLine, quoteTitle, engineLine, jobCreditsLine, jobMode, oldCloudTools, photosLine, shownEngine, skippedLine,
  startProblem, toolsLine,
} from "./selection-words.ts";

const quote = { totalCredits: 2, simulated: false, enough: true, balance: 10 };

test("the billing note shows only while the server says billing is simulated", () => {
  const priced = (simulated: boolean) => ({ ...pro, pricing: { ...pro.pricing!, simulated } });
  assert.equal(billingNote(priced(true)), "Simulated billing");
  assert.equal(billingNote(priced(false)), null);
  assert.equal(billingNote({ ...pro, pricing: null }), null);
  assert.equal(billingNote(undefined), null, "while the answer loads or failed");
});

test("a tool’s price carries the billing note only when it is a number of credits", () => {
  assert.equal(priceNote(2, pro), "Simulated billing");
  assert.equal(priceNote(0, pro), null, "“No charge” is no credit number");
  assert.equal(priceNote(2, undefined), null);
});

test("the quote dialog’s title says what starts", () => {
  assert.equal(quoteTitle("photo"), "Start this retouch?");
  assert.equal(quoteTitle("batch"), "Start this batch?");
  assert.equal(quoteTitle("batch", true), "Retry the failed photos?");
});

test("a tool set to 0 is explained with the server’s sentence", () => {
  assert.equal(skippedLine([{ id: "heal", reason: "amount_zero" }], pro), "Heal (This tool is set to 0, so it is not applied)");
});

test("the engine line names where the photo goes", () => {
  assert.equal(engineLine("local"), "Standard is processed on our servers.");
  assert.equal(engineLine("retouch4me"), "Premium sends your photo to a third-party processor (Retouch4me Cloud) after you confirm.");
});

test("a simulated vendor is named as simulated, and only the vendor", () => {
  assert.equal(shownEngine("retouch4me", true), "Premium (simulated)");
  assert.equal(shownEngine("retouch4me", false), "Premium");
  assert.equal(shownEngine("local", true), "Standard");
});

test("a batch quote says how many photos it is for, the price of one and the balance", () => {
  assert.equal(photosLine({ photoCount: 1000, unitCredits: 1, balance: 1200 }), "1,000 photos · 1 credit a photo · Your balance: 1,200 credits");
  assert.equal(photosLine({ photoCount: 1, unitCredits: 0, balance: 1 }), "1 photo · No charge · Your balance: 1 credit");
});

test("tools are named as the catalogue names them", () => {
  assert.equal(toolsLine(["heal", "dodgeBurn", "newTool"], pro), "Heal, Dodge & Burn, newTool");
});

test("tools that do not run say why", () => {
  assert.equal(skippedLine([{ id: "heal", reason: "amount_zero" }, { id: "eyeVessels", reason: "no_face_found" }], pro),
    "Heal (This tool is set to 0, so it is not applied), Eye Vessels (no face found)");
  assert.equal(skippedLine([{ id: "heal", reason: "no_blemishes_found" }, { id: "dodgeBurn", reason: "nothing_found" }], pro),
    "Heal (nothing to heal found), Dodge & Burn (nothing to change found)");
  assert.equal(skippedLine([{ id: "heal", reason: "Too small to retouch." }], pro), "Heal (Too small to retouch)");
  assert.equal(skippedLine([{ id: "heal", reason: "some_new_code" }], pro), "Heal");
});

test("the credits line says when billing is simulated and when there are not enough credits", () => {
  assert.equal(creditsLine(quote), "2 credits");
  assert.equal(creditsLine({ ...quote, simulated: true }), "2 credits · Simulated billing");
  assert.equal(creditsLine({ ...quote, totalCredits: 0, simulated: true }), "No charge · Simulated billing");
  assert.equal(creditsLine({ ...quote, simulated: true, enough: false, balance: 1 }),
    "2 credits · Simulated billing · Not enough credits: you have 1.");
});

test("a job's credits carry Simulated billing when the job says so", () => {
  assert.equal(jobCreditsLine({ creditCost: 1, billingSimulated: true }), "1 credit · Simulated billing");
  assert.equal(jobCreditsLine({ creditCost: 1 }), "1 credit");
});

test("an old Cloud Retouch job lists its tools with their settings", () => {
  const specs = [{ id: "DODGE_BURN", name: "Dodge & Burn", strength: { default: 100 }, extras: [{ key: "warmth", label: "Warmth", default: 20 }] }];
  const params: CloudParams = { tools: [{ id: "DODGE_BURN", strength: 80, warmth: 20 }, { id: "SKIN_TONE", strength: 75 }] };
  assert.deepEqual(oldCloudTools({ params }, specs), [
    { name: "Dodge & Burn", settings: "Strength 80 · Warmth 20" }, { name: "Skin Tone", settings: "Strength 75" },
  ]);
  assert.deepEqual(oldCloudTools({}, specs), []);
});

test("a changed quote asks for another review", () => {
  assert.deepEqual(startProblem(new ApiError(409, "quote_changed", "The quote no longer fits.")),
    { text: "The price or the tools changed. Review again.", close: true });
});

test("a refused start shows the server's reason", () => {
  assert.deepEqual(startProblem(new ApiError(403, "pro_required", "Retouch4me Cloud is part of Pro.")),
    { text: "Premium is part of Pro.", close: true });
});

test("a start that got no answer can be sent again from the same dialog", () => {
  assert.deepEqual(startProblem(new ApiError(0, "network_error", "Could not connect.")), { text: "Could not connect.", close: false });
  assert.deepEqual(startProblem(new ApiError(502, "request_failed", "Try later.")), { text: "Try later.", close: false });
  assert.deepEqual(startProblem(new Error("x")), { text: "The edit couldn’t be started. Try again.", close: false });
});

test("the confirmation shows the credits the server quoted and the balance they come from", () => {
  assert.equal(quoteCostLine({ totalCredits: 1, simulated: false, balance: 12 }), "Cost: 1 credit · Your balance: 12 credits");
  assert.equal(quoteCostLine({ totalCredits: 0, simulated: false, balance: 1 }), "Cost: No charge · Your balance: 1 credit");
  assert.equal(quoteCostLine({ totalCredits: 2, simulated: true, balance: 5 }), "Cost: 2 credits · Simulated billing · Your balance: 5 credits");
});

test("a job says the mode it really ran with, whatever is chosen for the next edit", () => {
  assert.equal(jobMode({ engine: "retouch4me", processingProvider: "retouch4me", isSimulated: false }), "Premium");
  assert.equal(jobMode({ processingProvider: "retouch4me", isSimulated: true }), "Premium (simulated)", "an older job has no engine field");
  assert.equal(jobMode({ engine: "local", processingProvider: "local", isSimulated: false }), "Standard");
  assert.equal(jobMode({ isSimulated: false }), "Standard");
});
