import assert from "node:assert/strict";
import { test } from "node:test";
import { canOpenExport, cloudNote, exportFacts, resultNote, shownPrice, startRefusal, type ExportStart } from "../src/renderer/export-facts.ts";
import type { EngineId } from "../src/shared/catalogue.ts";
import { defaultCloudTools } from "../src/shared/cloud-tools.ts";
import type { EngineFacts, TemplateBody } from "../src/shared/contract.ts";
import { parseRetouch } from "../src/shared/retouch.ts";

const base: TemplateBody = {
  v: 1, fileType: "jpeg", quality: 85, bits: 8, compression: "zip", layers: "flat", colourSpace: "srgb",
  size: { mode: "long-edge", pixels: 2048 }, ppi: 72, sharpen: "screen", metadata: "copyright-contact",
  removeLocation: true, suffix: "_Web", addNumber: false, folder: { mode: "beside" }, after: "nothing",
};

const NO_PRICE = "The price is not available right now.";

type Photo = ExportStart["photos"][number];
/** A photo with these tools on, at these amounts. */
const photo = (tools: Record<string, object> = {}, over: Partial<Photo> = {}): Photo =>
  ({ retouch: parseRetouch({ v: 2, ...tools }), cloudTools: defaultCloudTools(), paid: false, ...over });
const many = (count: number, one: Photo): Photo[] => Array.from({ length: count }, () => one);
const HEAL = { heal: { on: true, amount: 100, sensitivity: 50, evenTone: 0, hand: [] } };
const DODGE_BURN = { dodgeBurn: { on: true, amount: 100 } };
const FABRIC = { fabric: { on: true, amount: 100, creases: 60, colour: 30, marks: [] } };
const MATTIFIER = { ...defaultCloudTools(), mattifier: { on: true, amount: 100 } };
const PRICED: EngineFacts = {
  plan: "pro", cloud: { allowed: true, reason: null, simulated: true }, fresh: true,
  pricing: { version: "staging-1", simulated: true, credits: { local: 1, retouch4me: 2 } },
};
const start = (photos: Photo[], over: Partial<ExportStart> = {}): ExportStart =>
  ({ engine: "local", photos, facts: null, online: true, account: { offlineCredits: { left: 18, total: 20 }, balance: 112 }, ...over });
/** The six facts about the files, without what is said about the start. */
const fileFacts = (body: TemplateBody, count: number) => exportFacts(body, start(many(count, photo()))).slice(3);
const fact = (label: string, given: ExportStart) => exportFacts(base, given).find((f) => f.label === label)!.value;
const tools = (photos: Photo[], engine: EngineId = "local") => fact("Tools", start(photos, { engine })).split("\n");

test("a JPEG template lists six facts in order", () => {
  assert.deepEqual(fileFacts(base, 6), [
    { label: "Folder", value: "Beside each original" },
    { label: "File type", value: "JPEG, quality 85" },
    { label: "Bit depth", value: "8-bit" },
    { label: "Colour profile", value: "sRGB" },
    { label: "Size", value: "2048 px long edge" },
    { label: "Photos", value: "6 photos" },
  ]);
});

test("a TIFF template names its compression, folder and full size", () => {
  const body: TemplateBody = {
    ...base, fileType: "tiff", bits: 16, compression: "zip", colourSpace: "adobe-rgb",
    size: { mode: "full" }, folder: { mode: "chosen", path: "D:\\Exports" },
  };
  assert.deepEqual(fileFacts(body, 1), [
    { label: "Folder", value: "D:\\Exports" },
    { label: "File type", value: "TIFF, ZIP" },
    { label: "Bit depth", value: "16-bit" },
    { label: "Colour profile", value: "Adobe RGB (1998)" },
    { label: "Size", value: "Full size" },
    { label: "Photos", value: "1 photo" },
  ]);
});

test("a PSD template in megapixels keeps the photo’s own profile", () => {
  const facts = fileFacts({ ...base, fileType: "psd", bits: 16, colourSpace: "source", size: { mode: "megapixels", megapixels: 24 } }, 2);
  assert.equal(facts[1]!.value, "PSD");
  assert.equal(facts[3]!.value, "the photo’s own profile");
  assert.equal(facts[4]!.value, "24 megapixels");
});

test("a URXM template names its compression and says that only Ultimate Retoucher opens it", () => {
  const facts = fileFacts({ ...base, fileType: "urxm", bits: 16, compression: "lzw" }, 2);
  assert.equal(facts[1]!.value, "URXM, LZW (opens only in Ultimate Retoucher)");
  assert.equal(facts[2]!.value, "16-bit");
});

test("the engine is the first fact, before the tools and the credits", () => {
  const facts = exportFacts(base, start([photo()]));
  assert.deepEqual(facts.slice(0, 4).map((f) => f.label), ["Processing", "Tools", "Credits", "Folder"]);
  assert.equal(facts[0]!.value, "Standard, on this computer");
});

test("the box and the panel say that Premium sends the photo to another company, but not where processing is simulated", () => {
  const box = (facts: EngineFacts | null) => fact("Processing", start([photo(HEAL)], { engine: "retouch4me", facts }));
  const real = { ...PRICED, cloud: { ...PRICED.cloud, simulated: false } };
  const sent = "Premium, sent to a third-party processor (Retouch4me Cloud) after you start";
  assert.deepEqual([box(real), box(PRICED)], [sent, "Premium, sent after you start"]);
  // Not known yet: it is said.
  assert.equal(box(null), sent);
  assert.equal(cloudNote(real, false), "Premium sends your photo to a third-party processor (Retouch4me Cloud) after you confirm the credit cost.");
  assert.equal(cloudNote(PRICED, false), "Confirm the Premium credit cost before your photo is uploaded.");
});

test("the box says that only photos with tools are sent, and that without any the export is made on this computer", () => {
  const real = { ...PRICED, cloud: { ...PRICED.cloud, simulated: false } };
  const box = (photos: Photo[], facts: EngineFacts | null) => fact("Processing", start(photos, { engine: "retouch4me", facts }));
  const still = photo({ skinTone: { on: true, amount: 0 } });
  const [some, none] = [[photo(HEAL), photo(), still], [photo(), still]];
  assert.equal(box(some, real), "Premium: only photos with tools are sent to a third-party processor (Retouch4me Cloud) after you start");
  assert.equal(box(some, null), box(some, real));
  assert.equal(box(some, PRICED), "Premium: only photos with tools are sent after you start");
  for (const facts of [real, null, PRICED]) assert.equal(box(none, facts), "Premium: no tools will run, so the export is made on this computer");
  // A tool that only Premium has does run there.
  assert.equal(box([photo({}, { cloudTools: MATTIFIER })], real), "Premium, sent to a third-party processor (Retouch4me Cloud) after you start");
  // With Standard nothing is sent, with tools or without.
  assert.equal(fact("Processing", start(some)), "Standard, on this computer");
});

test("the tools line groups the photos by the tools that will run", () => {
  assert.deepEqual(tools([...many(2, photo()), ...many(998, photo({ ...HEAL, ...DODGE_BURN }))]), ["Heal, Dodge & Burn on 998 photos", "No tools on 2 photos"]);
  assert.deepEqual(tools([photo(HEAL), ...many(3, photo(DODGE_BURN))]), ["Dodge & Burn on 3 photos", "Heal on 1 photo"]);
});

test("the tools that will not run are named with the reason", () => {
  assert.deepEqual(tools(many(1000, photo({ ...HEAL, ...FABRIC }))), ["Heal on 1,000 photos", "Fabric skipped on 1,000 photos: no clothes are marked"]);
  assert.deepEqual(tools([photo({ skinTone: { on: true, amount: 0 } })]), ["No tools on 1 photo", "Skin Tone skipped on 1 photo: it is set to 0"]);
  const still = photo({ ...HEAL, fabric: { ...FABRIC.fabric, creases: 0, colour: 0, marks: [[0.5, 0.5, 0.01]] } });
  assert.deepEqual(tools([still]), ["Heal on 1 photo", "Fabric skipped on 1 photo: it is set to 0"]);
  assert.deepEqual(tools(many(3, photo(HEAL, { cloudTools: MATTIFIER }))),
    ["Heal on 3 photos", "Mattifier is not available with Standard processing yet (ticked on 3 photos)"]);
  assert.deepEqual(tools(many(3, photo({ ...HEAL, ...FABRIC }, { cloudTools: MATTIFIER })), "retouch4me"), ["Heal, Mattifier, Fabric on 3 photos"]);
});

test("an amount above the engine's limit is named in the tools line", () => {
  const strong = photo({ heal: { ...HEAL.heal, amount: 150 } });
  assert.deepEqual(tools([strong, strong, photo(HEAL)], "retouch4me"),
    ["Heal on 3 photos", "Heal at 100, the most Premium takes (set higher on 2 photos)"]);
  assert.deepEqual(tools([strong]), ["Heal on 1 photo"]);
  // Eye Brilliance's cloud amount is one of its own: below our engine's it is not lowered.
  const eyes = photo({ eyeBrilliance: { on: true, amount: 90 } }, { cloudTools: { ...defaultCloudTools(), eyeBrillianceAmount: 40 } });
  assert.deepEqual(tools([eyes], "retouch4me"), ["Eye Brilliance on 1 photo"]);
});

test("our engine's credits count the retouched photos not exported before: up to, because copies of one photo are paid once", () => {
  const photos = [...many(3, photo(HEAL)), photo(HEAL, { paid: true }), photo(), photo(FABRIC)];
  const rule = "Uses 1 credit for each retouched photo you have not exported before: ";
  assert.equal(fact("Credits", start(photos)), `${rule}up to 3 credits. You have 130.`);
  const still = photo({ fabric: { ...FABRIC.fabric, creases: 0, colour: 0, marks: [[0.5, 0.5, 0.01]] } });
  assert.equal(fact("Credits", start([still])), `${rule}0 credits. You have 130.`);
  assert.equal(fact("Credits", start([photo(HEAL)])), `${rule}1 credit. You have 130.`);
  assert.equal(fact("Credits", start(photos, { account: { offlineCredits: null, balance: null } })), `${rule}up to 3 credits.`);
});

test("offline only the credits kept on this computer are what the customer has", () => {
  const account = { offlineCredits: { left: 20, total: 20 }, balance: 180 };
  const have = (over: Partial<ExportStart>) => /You have .*/.exec(fact("Credits", start([photo(HEAL)], { account, ...over })))?.[0];
  assert.deepEqual([have({}), have({ facts: PRICED })], ["You have 200.", "You have 200."]);
  const noAnswer: EngineFacts = { ...PRICED, pricing: null, fresh: false };
  // No answer from the server, or no network although an earlier answer is still kept.
  assert.deepEqual([have({ facts: noAnswer }), have({ facts: PRICED, online: false }), have({ online: false })], Array(3).fill("You have 20."));
  assert.equal(have({ facts: noAnswer, account: { ...account, offlineCredits: null } }), undefined);
});

test("the cloud's credits come from the server's price, or say when it is shown", () => {
  const photos = [...many(1200, photo(HEAL, { paid: true })), photo()];
  const cloud = { engine: "retouch4me" as const, facts: PRICED };
  assert.equal(fact("Credits", start(photos, cloud)), "Uses 2 credits for each retouched photo: 2,400 credits. You have 112. Simulated billing.");
  const real = { ...PRICED, pricing: { ...PRICED.pricing!, simulated: false } };
  assert.equal(fact("Credits", start(photos, { ...cloud, facts: real })), "Uses 2 credits for each retouched photo: 2,400 credits. You have 112.");
  assert.equal(fact("Credits", start(photos, { ...cloud, facts: null })), "The price is shown when you are online.");
  assert.equal(fact("Credits", start(photos, { ...cloud, facts: { ...PRICED, pricing: null } })), NO_PRICE);
});

test("the price that goes with the start is the one the credits line shows", () => {
  assert.equal(shownPrice("retouch4me", PRICED), 2);
  assert.deepEqual([shownPrice("retouch4me", { ...PRICED, pricing: null }), shownPrice("retouch4me", null), shownPrice("local", PRICED)], [null, null, null]);
});

test("the box says what a file from the cloud does not have", () => {
  const note = "Premium results are 8-bit sRGB and carry no camera data.";
  assert.equal(resultNote("retouch4me", [photo(HEAL)]), note);
  assert.equal(resultNote("retouch4me", [photo(HEAL), photo()]), note);
  assert.equal(resultNote("retouch4me", [photo()]), null, "with no tool to run this computer makes the file, as the template says");
  assert.equal(resultNote("local", [photo(HEAL)]), null);
});

test("a cloud export that is not allowed says why; our engine never waits for the server", () => {
  const off = { ...PRICED, cloud: { allowed: false, reason: "Retouch4me Cloud is part of Pro.", simulated: false } };
  assert.equal(startRefusal("local", null), null);
  assert.equal(startRefusal("local", off), null);
  assert.equal(startRefusal("retouch4me", PRICED), null);
  assert.equal(startRefusal("retouch4me", off), "Premium is part of Pro.");
  assert.equal(startRefusal("retouch4me", null), "Checking Premium…");
});

test("the cloud cannot be chosen or started while the server sends no price", () => {
  const unpriced = { ...PRICED, pricing: null };
  assert.equal(startRefusal("retouch4me", unpriced), NO_PRICE);
  assert.equal(cloudNote(unpriced, false), NO_PRICE);
  assert.equal(startRefusal("local", unpriced), null);
  // Why the account may not use it comes first.
  assert.equal(startRefusal("retouch4me", { ...unpriced, cloud: { allowed: false, reason: "Retouch4me Cloud is part of Pro.", simulated: false } }),
    "Premium is part of Pro.");
});

test("while a choice of the cloud is checked the panel says so and no export can start", () => {
  assert.equal(cloudNote(PRICED, true), "Checking Premium…");
  assert.equal(cloudNote(PRICED, false), "Confirm the Premium credit cost before your photo is uploaded.");
  assert.equal(cloudNote({ ...PRICED, cloud: { allowed: false, reason: "Retouch4me Cloud is part of Pro.", simulated: false } }, false), "Premium is part of Pro.");
  assert.deepEqual([canOpenExport(3, false), canOpenExport(3, true), canOpenExport(0, false)], [true, false, false]);
});
