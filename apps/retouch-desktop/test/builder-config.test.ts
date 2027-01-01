import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const CONFIG = require.resolve("../electron-builder.config.cjs");
const SIGNING = ["UR_UNSIGNED", "UR_WIN_CERT_SHA1", "UR_WIN_TIMESTAMP", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER", "UR_SIDE_BY_SIDE"];

type Config = {
  appId: string; productName: string; extraMetadata?: { name: string; productName: string }; fileAssociations?: { ext: string }[];
  files: string[]; extraResources: { from: string; to: string }[]; artifactName: string; afterPack?: string; win: { signtoolOptions?: object; signExts?: string[] };
};

/** The licence notices the frozen engine holds: the face models' own, rawpy's and LibRaw's, and LightCraft's with the Camera RAW sources. */
const NOTICES = [
  "_internal/jobs/assets/LICENSE-MediaPipe.txt", "_internal/jobs/assets/LICENSE-YuNet.txt", "licenses/rawpy/LICENSE", "licenses/rawpy/LICENSE.LibRaw",
  "licenses/LightCraft-LICENSE-MIT.txt", "licenses/Camera-RAW-SOURCES.md",
];

type BuildSettings = { serverOrigin: string; websiteOrigin: string; testBuild: boolean; shippedKeys?: number; urxmKey?: boolean };
/** Settings a signed build accepts. */
const SETTINGS: BuildSettings = { serverOrigin: "https://a.test", websiteOrigin: "https://w.test", testBuild: false, shippedKeys: 1, urxmKey: true };

/**
 * The installer settings as electron-builder reads them, with these variables set (and the other signing ones unset).
 * The fake engine folder holds the `notices` given (all of them by default).
 * `settings` is written to a temp file named by UR_BUILD_SETTINGS; `null` points at a file that is missing.
 * `thirdParty`: whether the third-party notices are beside it, as scripts/build.mjs writes them.
 */
function load(env: Record<string, string>, notices = NOTICES, settings: BuildSettings | null = SETTINGS, thirdParty = true): Config {
  const engineDir = mkdtempSync(join(tmpdir(), "ur-builder-"));
  for (const name of ["ur-engine.exe", "ur-engine"]) writeFileSync(join(engineDir, name), "");
  for (const notice of notices) {
    mkdirSync(join(engineDir, notice, ".."), { recursive: true });
    writeFileSync(join(engineDir, notice), "");
  }
  const settingsFile = join(engineDir, "build-settings.json");
  if (settings) writeFileSync(settingsFile, JSON.stringify(settings));
  if (thirdParty) writeFileSync(join(engineDir, "THIRD-PARTY-NOTICES.txt"), "");
  const saved = Object.fromEntries(["UR_ENGINE_DIR", "UR_BUILD_SETTINGS", ...SIGNING].map((name) => [name, process.env[name]]));
  for (const name of SIGNING) delete process.env[name];
  Object.assign(process.env, { UR_ENGINE_DIR: engineDir, UR_BUILD_SETTINGS: settingsFile, ...env });
  delete require.cache[CONFIG];
  try {
    return require(CONFIG) as Config;
  } finally {
    delete require.cache[CONFIG];
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(engineDir, { recursive: true, force: true });
  }
}

test("an unsigned build's installer says UNSIGNED in its name, and nothing is signed", (t) => {
  t.mock.method(console, "warn", () => undefined); // the config's own warning about an unsigned build
  const config = load({ UR_UNSIGNED: "1" });
  assert.equal(config.artifactName, "Ultimate-Retoucher-${version}-${os}-${arch}-UNSIGNED.${ext}");
  assert.equal(config.win.signtoolOptions, undefined);
  assert.equal(config.win.signExts, undefined);
});

test("a signed build keeps its name and also signs the engine's .dll and .pyd files", () => {
  // Placeholders only: the config just checks that they are set.
  const config = load({ UR_WIN_CERT_SHA1: "0".repeat(40), APPLE_API_KEY: "key.p8", APPLE_API_KEY_ID: "id", APPLE_API_ISSUER: "issuer" });
  assert.equal(config.artifactName, "Ultimate-Retoucher-${version}-${os}-${arch}.${ext}");
  assert.deepEqual(config.win.signExts, [".dll", ".pyd"]);
  assert.ok(config.win.signtoolOptions);
});

test("after packing, the build checks the uninstaller's list of the app's own items", (t) => {
  t.mock.method(console, "warn", () => undefined);
  const config = load({ UR_UNSIGNED: "1" });
  assert.equal(config.afterPack, require.resolve("../scripts/uninstall-list.cjs"));
});

test("the build stops when the engine lacks a face model's licence notice", (t) => {
  t.mock.method(console, "warn", () => undefined);
  assert.throws(() => load({ UR_UNSIGNED: "1" }, []), /has no notice _internal\/jobs\/assets\/LICENSE-MediaPipe\.txt/);
});

test("the build stops when the engine lacks rawpy's, LibRaw's or LightCraft's licence notice, or the Camera RAW sources", (t) => {
  t.mock.method(console, "warn", () => undefined);
  for (const missing of ["licenses/rawpy/LICENSE", "licenses/rawpy/LICENSE.LibRaw", "licenses/LightCraft-LICENSE-MIT.txt", "licenses/Camera-RAW-SOURCES.md"]) {
    const message = new RegExp(`has no notice ${missing.replaceAll("/", "\\/").replaceAll(".", "\\.")}:`);
    assert.throws(() => load({ UR_UNSIGNED: "1" }, NOTICES.filter((notice) => notice !== missing)), message);
  }
});

test("the third-party notices lie beside the engine in the app's resources, and the build stops without them", (t) => {
  t.mock.method(console, "warn", () => undefined);
  const config = load({ UR_UNSIGNED: "1" });
  assert.deepEqual(config.extraResources.map(({ to }) => to), ["engine", "THIRD-PARTY-NOTICES.txt"]);
  assert.equal(basename(config.extraResources[1]!.from), "THIRD-PARTY-NOTICES.txt");
  assert.ok(config.files.includes("!dist/THIRD-PARTY-NOTICES.txt")); // not a second time inside app.asar, where nobody can read it
  assert.throws(() => load({ UR_UNSIGNED: "1" }, NOTICES, SETTINGS, false), /node scripts\/build\.mjs.*THIRD-PARTY-NOTICES\.txt is missing/);
});

const signedEnv = { UR_WIN_CERT_SHA1: "ab" };
test("a signed build refuses a test build or an http server", () => {
  assert.throws(() => load(signedEnv, NOTICES, { serverOrigin: "http://127.0.0.1:8011", websiteOrigin: "https://w.test", testBuild: false }), /https/);
  assert.throws(() => load(signedEnv, NOTICES, { serverOrigin: "https://a.test", websiteOrigin: "https://w.test", testBuild: true }), /test build/);
});

test("a signed build refuses when no licence key is shipped; unsigned and test builds do not", (t) => {
  for (const shippedKeys of [0, undefined]) {
    assert.throws(() => load(signedEnv, NOTICES, { ...SETTINGS, shippedKeys }), /licence-keys\.ts.*UR_LICENCE_KEYS/);
  }
  t.mock.method(console, "warn", () => undefined);
  assert.ok(load({ UR_UNSIGNED: "1" }, NOTICES, { ...SETTINGS, shippedKeys: 0 }));
  assert.ok(load({ UR_UNSIGNED: "1" }, NOTICES, { serverOrigin: "http://127.0.0.1:8011", websiteOrigin: "http://127.0.0.1:5183", testBuild: true, shippedKeys: 0 }));
});

test("a signed build refuses when the app has no .urxm key; unsigned builds do not", (t) => {
  for (const urxmKey of [false, undefined]) {
    assert.throws(() => load(signedEnv, NOTICES, { ...SETTINGS, urxmKey }), /UR_URXM_KEY_FILE.*node scripts\/build\.mjs again/);
  }
  t.mock.method(console, "warn", () => undefined);
  assert.ok(load({ UR_UNSIGNED: "1" }, NOTICES, { ...SETTINGS, urxmKey: false }));
});

test("a test build says so in its file name", (t) => {
  t.mock.method(console, "warn", () => undefined);
  assert.match(load({ UR_UNSIGNED: "1" }, NOTICES, { serverOrigin: "http://127.0.0.1:8011", websiteOrigin: "http://127.0.0.1:5183", testBuild: true }).artifactName, /-UNSIGNED-TEST\.\$\{ext\}$/);
});

test("packaging without build settings stops", (t) => {
  t.mock.method(console, "warn", () => undefined);
  assert.throws(() => load({ UR_UNSIGNED: "1" }, NOTICES, null), /node scripts\/build\.mjs/);
});

/** The build settings of the side-by-side test build. */
const BESIDE: BuildSettings = { serverOrigin: "http://127.0.0.1:8013", websiteOrigin: "http://127.0.0.1:5186", testBuild: true, shippedKeys: 0, urxmKey: false };

test("without UR_SIDE_BY_SIDE the app is the released one", (t) => {
  t.mock.method(console, "warn", () => undefined);
  for (const config of [load(signedEnv), load({ UR_UNSIGNED: "1" }), load({ UR_UNSIGNED: "1" }, NOTICES, BESIDE)]) {
    assert.equal(config.appId, "com.foundersstudio.ultimateretoucher");
    assert.equal(config.productName, "Ultimate Retoucher");
    assert.equal(Object.hasOwn(config, "extraMetadata"), false);
    assert.deepEqual(config.fileAssociations?.map(({ ext }) => ext), ["urxm"]);
  }
});

test("UR_SIDE_BY_SIDE makes an app that shares nothing with the released one", (t) => {
  t.mock.method(console, "warn", () => undefined);
  const config = load({ UR_UNSIGNED: "1", UR_SIDE_BY_SIDE: "RAW Test" }, NOTICES, BESIDE);
  assert.equal(config.appId, "com.foundersstudio.ultimateretoucher.rawtest");
  assert.equal(config.productName, "Ultimate Retoucher RAW Test");
  // productName names the data folder. name (the released app's is retouch-desktop) names the installer's cache,
  // %LOCALAPPDATA%/<name>-updater, and the folder %APPDATA%/<name> that removing with --delete-app-data deletes.
  assert.deepEqual(config.extraMetadata, { name: "retouch-desktop-rawtest", productName: "Ultimate Retoucher RAW Test" });
  assert.equal(Object.hasOwn(config, "fileAssociations"), false); // .urxm stays with the released app
  assert.equal(config.artifactName, "Ultimate-Retoucher-RAW-Test-${version}-${os}-${arch}-UNSIGNED-TEST.${ext}");
});

test("UR_SIDE_BY_SIDE is refused in a signed build, outside a test build, with a .urxm key and with odd words", (t) => {
  t.mock.method(console, "warn", () => undefined);
  const beside = { UR_SIDE_BY_SIDE: "RAW Test" };
  const only = /UR_SIDE_BY_SIDE is only for an unsigned test build/;
  assert.throws(() => load({ ...signedEnv, ...beside }), only);
  assert.throws(() => load({ UR_UNSIGNED: "1", ...beside }), only);
  assert.throws(() => load({ UR_UNSIGNED: "1", ...beside }, NOTICES, { ...BESIDE, urxmKey: true }), /build without UR_URXM_KEY_FILE/);
  for (const words of ["../x", " RAW", "RAW  Test", "RAW-Test", "é"]) {
    assert.throws(() => load({ UR_UNSIGNED: "1", UR_SIDE_BY_SIDE: words }, NOTICES, BESIDE), /use letters, digits and single spaces/, words);
  }
});

test("the window's title is the app's name, and the page's own title can’t replace it", () => {
  const main = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
  assert.match(main, /title: app\.getName\(\)/);
  assert.match(main, /main\.on\("page-title-updated", \(event\) => event\.preventDefault\(\)\)/);
});
