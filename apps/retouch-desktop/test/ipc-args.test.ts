import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { RetouchError } from "../src/main/errors.ts";
import {
  appearanceArg, changeNameArg, cloudToolsArg, engineArg, exportArgs, exportStatusArg, idArg, idsArg, nameArg, offsetArg, pathsArg, rawNeutralArgs, rawRecipeArg, retouchArg, saveBackArg, templateArg, templateIdArg, toolArg, workersArg,
} from "../src/main/ipc-args.ts";
import { READY_MADE } from "../src/main/templates.ts";
import { defaultCloudTools } from "../src/shared/cloud-tools.ts";
import { DEFAULT_RECIPE, DEFAULT_RECIPE_V1 } from "../src/shared/raw.ts";

const ID = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";

/** Every refusal is the same error, so the window learns nothing about which rule failed. */
function refused(run: () => unknown): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof RetouchError);
    assert.equal(error.code, "invalid");
    assert.equal(error.message, "That request isn’t valid.");
    return true;
  });
}

const PHOTOS = [ID];

test("exportArgs checks the photos, the template and the engine the Export box showed", () => {
  const template = READY_MADE[0]!.id;
  for (const engine of ["local", "retouch4me"] as const) {
    assert.deepEqual(exportArgs(PHOTOS, template, engine, null), { photoIds: PHOTOS, templateId: template, expectedEngine: engine, unitCredits: null });
  }
  for (const engine of [undefined, null, "", "cloud", "Local", ["local"], { id: "local" }]) refused(() => exportArgs(PHOTOS, template, engine, 2));
  refused(() => exportArgs([], template, "local", null));
  refused(() => exportArgs(PHOTOS, "ready", "local", null));
});

test("exportArgs checks the price the Export box showed; our own engine has none", () => {
  const template = READY_MADE[0]!.id;
  for (const price of [0, 2, 1.5, null]) assert.equal(exportArgs(PHOTOS, template, "retouch4me", price).unitCredits, price);
  for (const price of [undefined, "2", -1, NaN, Infinity, [2], {}, true]) refused(() => exportArgs(PHOTOS, template, "retouch4me", price));
  for (const price of [undefined, null, 2]) assert.equal(exportArgs(PHOTOS, template, "local", price).unitCredits, null);
});

test("an export and a Save back of more than 5,000 photos say the limit", () => {
  const template = READY_MADE[0]!.id;
  const says = (error: unknown) => error instanceof RetouchError && error.message === "At most 5,000 photos at a time. Select fewer photos.";
  const many = ids(5001);
  assert.throws(() => exportArgs(many, template, "local", null), says);
  assert.throws(() => saveBackArg(many), says);
  assert.equal(exportArgs(many.slice(1), template, "local", null).photoIds.length, 5000);
  assert.deepEqual(saveBackArg(PHOTOS), PHOTOS);
  for (const value of [undefined, [], ["nope"], { length: 5001 }]) refused(() => saveBackArg(value));
});

const ids = (count: number) => Array.from({ length: count }, () => randomUUID());

test("idArg accepts a UUID and returns it", () => {
  assert.equal(idArg(ID), ID);
  const fresh = randomUUID();
  assert.equal(idArg(fresh), fresh);
});

test("idArg refuses anything that is not a UUID", () => {
  for (const value of [
    undefined, null, 42, {}, [ID], "", "not-an-id", ID.slice(1), `${ID}0`, `${ID}\n`, ` ${ID}`, ID.replaceAll("-", ""),
    ID.toUpperCase(), "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6g", "../../../etc/passwd", "ready-web-srgb-2048",
  ]) refused(() => idArg(value));
});

test("idsArg accepts 1 to 5,000 different UUIDs, in order", () => {
  assert.deepEqual(idsArg([ID]), [ID]);
  const many = ids(5000);
  assert.deepEqual(idsArg(many), many);
});

test("idsArg refuses an empty list, more than 5,000, duplicates and bad items", () => {
  refused(() => idsArg([]));
  refused(() => idsArg(ids(5001)));
  refused(() => idsArg([ID, randomUUID(), ID]));
  refused(() => idsArg([ID, "nope"]));
  refused(() => idsArg([ID, 7]));
  // A hole in the list is not an id.
  const holey: unknown[] = [ID];
  holey[2] = randomUUID();
  refused(() => idsArg(holey));
  for (const value of [undefined, null, ID, { 0: ID, length: 1 }]) refused(() => idsArg(value));
});

test("templateIdArg accepts a UUID or a ready-made template id", () => {
  assert.equal(templateIdArg(ID), ID);
  for (const template of READY_MADE) assert.equal(templateIdArg(template.id), template.id);
});

test("templateIdArg refuses other ids", () => {
  for (const value of [undefined, null, 3, "", "ready-unknown", "READY-WEB-SRGB-2048", "ready-web-srgb-2048 ", "__proto__", "toString"]) {
    refused(() => templateIdArg(value));
  }
});

test("pathsArg accepts 1 to 5,000 absolute paths of up to 4,096 characters", () => {
  const windows = ["C:\\Photos\\a.jpg", "D:/Shoot/b.tif", "\\\\server\\share\\c.psd", "C:\\Zoë Зоя 写真\\d.png"];
  assert.deepEqual(pathsArg(windows, "win32"), windows);
  const mac = ["/Users/zoe/Pictures/a.jpg", "/Volumes/Shoot/Зоя 写真/b.tif"];
  assert.deepEqual(pathsArg(mac, "darwin"), mac);
  const longest = `C:\\${"a".repeat(4093)}`;
  assert.equal(longest.length, 4096);
  assert.deepEqual(pathsArg([longest], "win32"), [longest]);
  const many = Array.from({ length: 5000 }, (_, i) => `/Photos/${i}.jpg`);
  assert.deepEqual(pathsArg(many, "darwin"), many);
});

test("pathsArg uses this computer's rule when no platform is given", () => {
  const path = process.platform === "win32" ? "C:\\Photos\\a.jpg" : "/Photos/a.jpg";
  assert.deepEqual(pathsArg([path]), [path]);
});

test("pathsArg refuses relative paths by the platform's rule", () => {
  for (const path of ["a.jpg", "Photos\\a.jpg", "\\Photos\\a.jpg", "/Photos/a.jpg", "C:a.jpg", ".\\a.jpg"]) {
    refused(() => pathsArg([path], "win32"));
  }
  for (const path of ["a.jpg", "Photos/a.jpg", "./a.jpg", "C:\\Photos\\a.jpg", "~/a.jpg"]) {
    refused(() => pathsArg([path], "darwin"));
  }
});

test("pathsArg refuses an empty list, more than 5,000, long paths and bad items", () => {
  refused(() => pathsArg([], "darwin"));
  refused(() => pathsArg(Array.from({ length: 5001 }, (_, i) => `/Photos/${i}.jpg`), "darwin"));
  refused(() => pathsArg([`C:\\${"a".repeat(4094)}`], "win32"));
  refused(() => pathsArg(["/Photos/a.jpg", ""], "darwin"));
  refused(() => pathsArg(["/Photos/a.jpg", 5], "darwin"));
  refused(() => pathsArg(["/Photos/a\0.jpg"], "darwin"));
  const holey: unknown[] = ["/a.jpg"];
  holey[2] = "/b.jpg";
  refused(() => pathsArg(holey, "darwin"));
  for (const value of [undefined, null, "/Photos/a.jpg", { 0: "/a.jpg", length: 1 }]) refused(() => pathsArg(value, "darwin"));
});

test("nameArg trims the name and accepts 1 to 60 characters", () => {
  assert.equal(nameArg("  Wedding  "), "Wedding");
  assert.equal(nameArg("\tZoë Зоя 写真\n"), "Zoë Зоя 写真");
  const sixty = "a".repeat(60);
  assert.equal(nameArg(` ${sixty} `), sixty);
  // Characters, not UTF-16 units: 60 emoji are 120 units.
  const emoji = "📷".repeat(60);
  assert.equal(nameArg(emoji), emoji);
});

test("nameArg refuses an empty or blank name, more than 60 characters, and non-text", () => {
  for (const value of ["", "   ", "\n\t", "a".repeat(61), "📷".repeat(61), undefined, null, 12, ["a"], { name: "a" }]) {
    refused(() => nameArg(value));
  }
});

const web = READY_MADE[0]!.body;
/** A chosen folder that is absolute on this computer, by the engine's rule. */
const EXPORTS = process.platform === "win32" ? "C:\\Exports" : "/Exports";
const chosen = (path: string) => ({ ...web, folder: { mode: "chosen", path } });

test("templateArg checks the id, the name and the body", () => {
  assert.deepEqual(templateArg({ id: null, name: " Mine ", body: web }), { id: null, name: "Mine", body: web });
  assert.deepEqual(templateArg({ id: ID, name: "Mine", body: web, summary: "ignored" }), { id: ID, name: "Mine", body: web });
  // checkTemplate's own words, so the template editor can show them.
  assert.throws(() => templateArg({ id: null, name: "Mine", body: { ...web, quality: 101 } }), {
    code: "invalid", message: "Quality must be a whole number from 0 to 100.",
  });
  assert.throws(() => templateArg({ id: null, name: "Mine", body: undefined }), {
    code: "invalid", message: "The template must be an object.",
  });
});

test("templateArg checks a chosen folder's path like any path", () => {
  const folder = `${EXPORTS}\\${"a".repeat(4096 - EXPORTS.length - 1)}`.slice(0, 4096);
  assert.equal(folder.length, 4096);
  assert.deepEqual(templateArg({ id: null, name: "Mine", body: chosen(folder) }).body.folder, { mode: "chosen", path: folder });
  refused(() => templateArg({ id: null, name: "Mine", body: chosen(`${folder}a`) }));
  refused(() => templateArg({ id: null, name: "Mine", body: chosen(`${EXPORTS}\0x`) }));
  // A folder that is not absolute, or none at all, keeps checkTemplate's words.
  for (const path of ["", "Exports"]) {
    assert.throws(() => templateArg({ id: null, name: "Mine", body: chosen(path) }), {
      code: "invalid", message: "Choose a folder for this template.",
    });
  }
});

test("templateArg refuses a ready-made or bad id, a bad name, and non-objects", () => {
  const body = web;
  refused(() => templateArg({ id: READY_MADE[0]!.id, name: "Mine", body }));
  refused(() => templateArg({ name: "Mine", body }));
  refused(() => templateArg({ id: "x", name: "Mine", body }));
  refused(() => templateArg({ id: null, name: "", body }));
  refused(() => templateArg({ id: null, body }));
  for (const value of [undefined, null, "Mine", [ID, "Mine", body]]) refused(() => templateArg(value));
});

test("appearanceArg accepts System, Light and Dark", () => {
  for (const value of ["system", "light", "dark"]) assert.equal(appearanceArg(value), value);
});

test("appearanceArg refuses anything else", () => {
  for (const value of ["blue", null, 1, undefined, "", "Dark", " dark", "dark ", ["dark"], { appearance: "dark" }]) {
    refused(() => appearanceArg(value));
  }
});

test("retouchArg accepts valid settings and fills missing tools", () => {
  const got = retouchArg({ v: 1, skinTone: { on: true, amount: 40 } });
  assert.equal(got.skinTone.amount, 40);
  assert.deepEqual(got.volume, { on: false, amount: 100, framing: "auto", mask: null });
});

test("retouchArg refuses a bad value with the invalid request error", () => {
  const bad = [undefined, null, "x", 1, [], {}, { v: 3 }, { v: 1, glow: {} }, { v: 1, skinTone: { on: true, amount: 201 } },
    { v: 1, skinTone: { on: 1, amount: 5 } }, { v: 1, skinTone: { on: true } }];
  for (const value of bad) refused(() => retouchArg(value));
});

test("the eye tools and their atlases are accepted by name; Strength above 100 is refused", () => {
  assert.equal(changeNameArg("eyesBase"), "eyesBase");
  assert.equal(toolArg("eyeBrilliance"), "eyeBrilliance");
  refused(() => retouchArg({ v: 2, eyeVessels: { on: true, amount: 101 } }));
});

test("maskArg takes {width, height, data} with data as long as width × height", async () => {
  const { maskArg, maskNameArg } = await import("../src/main/ipc-args.ts");
  const ok = maskArg({ width: 3, height: 2, data: new ArrayBuffer(6) });
  assert.equal(ok.width, 3);
  assert.equal(ok.data.byteLength, 6);
  const bad = [undefined, null, 1, [], {}, { width: 3, height: 2 }, { width: 3, height: 2, data: new ArrayBuffer(5) },
    { width: 3, height: 2, data: new Uint8Array(6) }, { width: 0, height: 2, data: new ArrayBuffer(0) },
    { width: 1.5, height: 2, data: new ArrayBuffer(3) }, { width: -3, height: -2, data: new ArrayBuffer(6) },
    { width: 100000, height: 100000, data: new ArrayBuffer(6) }];
  for (const value of bad) refused(() => maskArg(value));
  assert.equal(maskNameArg("0123456789abcdef"), "0123456789abcdef");
  for (const value of [null, 5, "", "0123456789ABCDEF", "0123456789abcde", "../0123456789abcd", "0123456789abcdef0"]) refused(() => maskNameArg(value));
});

test("rawRecipeArg accepts a canonical recipe of either version and refuses a wrong one", () => {
  const custom = { ...DEFAULT_RECIPE, wb: { mode: "custom", temp: 5122, tint: -3 }, light: { ...DEFAULT_RECIPE.light, exposure: 0.35, highlights: -40 } };
  for (const good of [DEFAULT_RECIPE, DEFAULT_RECIPE_V1, custom]) assert.deepEqual(rawRecipeArg(good), good);
  const bad = [
    { ...DEFAULT_RECIPE_V1, exposure: 0.25 }, { ...DEFAULT_RECIPE_V1, v: 2 }, { ...DEFAULT_RECIPE, v: 1 }, { ...DEFAULT_RECIPE, v: 3 },
    { ...DEFAULT_RECIPE, profile: "Neutral" }, { ...DEFAULT_RECIPE, extra: 1 }, { ...DEFAULT_RECIPE, wb: { mode: "custom" } },
    { ...DEFAULT_RECIPE, light: { ...DEFAULT_RECIPE.light, exposure: 0.333 } }, null,
  ];
  for (const value of bad) refused(() => rawRecipeArg(value));
});

test("rawNeutralArgs takes a photo and a point inside the picture", () => {
  for (const [x, y] of [[0, 0], [1, 1], [0.5, 0.25]] as const) assert.deepEqual(rawNeutralArgs(ID, x, y), { photoId: ID, x, y });
  for (const bad of [-0.01, 1.01, NaN, Infinity, "0.5", null, undefined, true, [0.5]]) {
    refused(() => rawNeutralArgs(ID, bad, 0.5));
    refused(() => rawNeutralArgs(ID, 0.5, bad));
  }
  refused(() => rawNeutralArgs("not-an-id", 0.5, 0.5));
});

test("cloudToolsArg accepts the cloud tools and refuses anything else", () => {
  const value = { ...defaultCloudTools(), mattifier: { on: true, amount: 200 } };
  assert.deepEqual(cloudToolsArg(value), value);
  for (const bad of [undefined, null, [], {}, { ...value, v: 2 }, { ...value, heal: {} }, { ...value, mattifier: { on: true, amount: 201 } }]) {
    refused(() => cloudToolsArg(bad));
  }
});

test("workersArg accepts 1 to 4 and refuses anything else", () => {
  for (const n of [1, 2, 3, 4]) assert.equal(workersArg(n), n);
  for (const value of [0, 5, -1, 1.5, "2", null, undefined, Number.NaN, Infinity, [2]]) refused(() => workersArg(value));
});

test("offsetArg accepts whole numbers from 0", () => {
  for (const n of [0, 200, 1_000_000]) assert.equal(offsetArg(n), n);
  for (const value of [-1, 0.5, "0", null, undefined, Number.NaN, Infinity, 2 ** 53, {}]) refused(() => offsetArg(value));
});

test("exportStatusArg accepts nothing or one of the five states", () => {
  assert.equal(exportStatusArg(undefined), undefined);
  for (const status of ["waiting", "working", "done", "failed", "stopped"]) assert.equal(exportStatusArg(status), status);
  for (const value of [null, "", "paused", "Failed", "' OR 1=1", 1, ["failed"], "toString"]) refused(() => exportStatusArg(value));
});

test("engineArg accepts the two engine ids and nothing else", () => {
  assert.equal(engineArg("local"), "local");
  assert.equal(engineArg("retouch4me"), "retouch4me");
  for (const value of [undefined, null, "", "LOCAL", "cloud", "Retouch4me Cloud", 1, ["retouch4me"], { id: "retouch4me" }]) refused(() => engineArg(value));
});
