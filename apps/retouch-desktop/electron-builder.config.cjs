// Installer settings for Ultimate Retoucher (Windows NSIS, Mac dmg). Read by `electron-builder --config`.
//
// Needs UR_ENGINE_DIR: the frozen engine folder (it holds ur-engine.exe, or ur-engine on the Mac).
// Signing comes only from environment variables, never from this repo:
//   Windows: UR_WIN_CERT_SHA1 (thumbprint of the code-signing certificate in the store), UR_WIN_TIMESTAMP (optional).
//   Mac: APPLE_API_KEY (path to the .p8 key), APPLE_API_KEY_ID, APPLE_API_ISSUER.
// UR_UNSIGNED=1 builds without signing. For internal test builds only, never released.
// UR_SIDE_BY_SIDE=<words>, only with UR_UNSIGNED=1 and a test build: an app of its own, "Ultimate Retoucher <words>", that
// installs beside the released one and shares nothing with it. Without it every value below is the released app's.
const { existsSync, readFileSync } = require("node:fs");
const { dirname, join, resolve } = require("node:path");

const unsigned = process.env.UR_UNSIGNED === "1";
// The platforms being built: --win and --mac, or the host's own when neither is given.
const wantsMac = process.argv.includes("--mac") || process.argv.includes("-m");
const wantsWin = process.argv.includes("--win") || process.argv.includes("-w");
const forMac = wantsMac || (!wantsWin && process.platform === "darwin");
const forWin = wantsWin || (!wantsMac && process.platform !== "darwin");

const engineDir = process.env.UR_ENGINE_DIR;
if (!engineDir) throw new Error("Set UR_ENGINE_DIR to the folder of the frozen engine (the one that holds ur-engine).");
// electron-builder only warns when an extraResources folder is missing, and would ship an installer without the engine.
for (const [wanted, name] of [[forWin, "ur-engine.exe"], [forMac, "ur-engine"]]) {
  if (wanted && !existsSync(join(engineDir, name))) throw new Error(`UR_ENGINE_DIR has no ${name}: ${engineDir}`);
}
// The engine ships with its notices: licenses/ (Python and the libraries it holds) and the two face models' own
// notices in _internal/jobs/assets/. The whole engine folder is copied, so they travel with it; the build stops when one is missing.
// licenses/rawpy/: rawpy and LibRaw 0.22.2, the Camera RAW decoder (LGPL 2.1 / CDDL 1.0).
// licenses/LightCraft-LICENSE-MIT.txt: two formulas of the Camera RAW controls; licenses/Camera-RAW-SOURCES.md says where each comes from.
for (const notice of [
  "_internal/jobs/assets/LICENSE-MediaPipe.txt", "_internal/jobs/assets/LICENSE-YuNet.txt",
  "licenses/rawpy/LICENSE", "licenses/rawpy/LICENSE.LibRaw",
  "licenses/LightCraft-LICENSE-MIT.txt", "licenses/Camera-RAW-SOURCES.md",
]) {
  if (!existsSync(join(engineDir, notice))) throw new Error(`UR_ENGINE_DIR has no notice ${notice}: ${engineDir}`);
}

// The origins, the test-build flag, the shipped licence key count and whether the app has the .urxm key, as it was built
// (written by scripts/build.mjs).
const settingsPath = process.env.UR_BUILD_SETTINGS || join(__dirname, "dist", "build-settings.json");
if (!existsSync(settingsPath)) throw new Error(`Run node scripts/build.mjs first: ${settingsPath} is missing.`);
const buildSettings = JSON.parse(readFileSync(settingsPath, "utf8"));
const testBuild = buildSettings.testBuild === true;
// The licences of the npm packages in dist/ and of PyYAML, expat and mpdecimal, which the engine holds without them. Written there, too:
// scripts/third-party-notices.mjs stops the build when one is missing.
const thirdPartyNotices = join(dirname(settingsPath), "THIRD-PARTY-NOTICES.txt");
if (!existsSync(thirdPartyNotices)) throw new Error(`Run node scripts/build.mjs first: ${thirdPartyNotices} is missing.`);

const words = process.env.UR_SIDE_BY_SIDE || null;
if (words !== null) {
  // They become a folder name, a program name and a file name.
  if (!/^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/.test(words)) throw new Error("UR_SIDE_BY_SIDE: use letters, digits and single spaces.");
  if (!unsigned || !testBuild) throw new Error("UR_SIDE_BY_SIDE is only for an unsigned test build (UR_UNSIGNED=1, UR_TEST_BUILD=1).");
  if (buildSettings.urxmKey !== false) throw new Error("UR_SIDE_BY_SIDE: build without UR_URXM_KEY_FILE, so that no key is inside this test build.");
}
const productName = words === null ? "Ultimate Retoucher" : `Ultimate Retoucher ${words}`;

if (unsigned) {
  console.warn("UR_UNSIGNED=1: this build is NOT signed and must never be released.");
} else {
  const missing = (names) => names.filter((name) => !process.env[name]);
  const lacking = [
    ...(forWin ? missing(["UR_WIN_CERT_SHA1"]) : []),
    ...(forMac ? missing(["APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"]) : []),
  ];
  if (lacking.length > 0) {
    throw new Error(`Set ${lacking.join(", ")} to sign the installer. Set UR_UNSIGNED=1 only for an internal test build.`);
  }
}

if (!unsigned) {
  if (![buildSettings.serverOrigin, buildSettings.websiteOrigin].every((o) => typeof o === "string" && o.startsWith("https://"))) {
    throw new Error("A signed build needs https origins.");
  }
  if (testBuild) throw new Error("A test build (UR_TEST_BUILD=1) is never signed.");
  // UR_LICENCE_KEYS counts only in dev runs and test builds: a release verifies licences with the shipped keys alone.
  if (!(buildSettings.shippedKeys > 0)) {
    throw new Error(
      "A signed build needs the licence public keys in src/main/licence/licence-keys.ts (SHIPPED_KEYS is empty); " +
        "UR_LICENCE_KEYS does not count in a release. Add the keys, then run node scripts/build.mjs again.",
    );
  }
  if (buildSettings.urxmKey !== true) {
    throw new Error(
      "A signed build needs the .urxm key: without it the app can't write or open .urxm files. " +
        "Set UR_URXM_KEY_FILE to the key file, then run node scripts/build.mjs again.",
    );
  }
}

// Package exactly the Electron the app was built and tested with: no download. The folder is found through the
// installed electron package, never through a hard-coded path.
const electronDist = join(dirname(require.resolve("electron/package.json")), "dist");

module.exports = {
  appId: `com.foundersstudio.ultimateretoucher${words === null ? "" : `.${words.toLowerCase().replaceAll(" ", "")}`}`,
  productName,
  // Electron names the data folder after the productName of the packed package.json, not after the one above. That file's
  // name changes too: electron-builder names the installer's cache (%LOCALAPPDATA%/<name>-updater) after it, and a
  // second %APPDATA% folder that the uninstaller can delete, so both would otherwise be the released app's.
  ...(words === null ? {} : { extraMetadata: { name: `retouch-desktop-${words.toLowerCase().replaceAll(" ", "")}`, productName } }),
  electronDist,
  // The window is bundled into dist/, so the React packages that electron-builder would add from "dependencies" stay out.
  files: ["dist/**", "!dist/THIRD-PARTY-NOTICES.txt", "package.json", "!node_modules/**/*"],
  asar: true,
  // A signed build stops when it cannot sign, instead of skipping the signature with a warning.
  forceCodeSigning: !unsigned,
  npmRebuild: false,
  // Both lie in the app's resources folder, which the uninstaller removes as a whole (build/installer.nsh).
  extraResources: [{ from: resolve(engineDir), to: "engine" }, { from: thirdPartyNotices, to: "THIRD-PARTY-NOTICES.txt" }],
  directories: { output: "release" },
  // Double-clicking a .urxm file starts the app with its path in the launch arguments (filesFromArgv in src/main/lightroom.ts).
  // A side-by-side build takes no file type: installing it would take .urxm from the released app, and removing it would delete the type.
  ...(words === null
    ? {
        fileAssociations: [
          { ext: "urxm", name: "Ultimate Retoucher image", description: "Ultimate Retoucher encrypted photo export", role: "Editor" },
        ],
      }
    : {}),
  // An unsigned or test build says so in its file name, so it is never mistaken for a release.
  artifactName: `${productName.replaceAll(" ", "-")}-\${version}-\${os}-\${arch}${unsigned ? "-UNSIGNED" : ""}${testBuild ? "-TEST" : ""}.\${ext}`,
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    // The UR Retouch logo, 1024 px (copied from packages/studio-theme by its sync.mjs).
    icon: "build/icon.png",
    ...(unsigned
      ? {}
      : {
          signtoolOptions: {
            certificateSha1: process.env.UR_WIN_CERT_SHA1,
            rfc3161TimeStampServer: process.env.UR_WIN_TIMESTAMP ?? "http://timestamp.digicert.com",
          },
          // Besides every .exe: the frozen engine's own libraries, so Windows sees no unsigned code in the app.
          signExts: [".dll", ".pyd"],
        }),
  },
  // build/installer.nsh (included by electron-builder by itself) makes the uninstaller remove only this app's own items:
  // the separate Heal app lives in a folder inside this app's install folder. This check stops a Windows build when that
  // list and the packaged app differ.
  afterPack: join(__dirname, "scripts", "uninstall-list.cjs"),
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true },
  mac: {
    target: [{ target: "dmg", arch: ["arm64"] }],
    icon: "build/icon.png",
    category: "public.app-category.photography",
    minimumSystemVersion: "13.0",
    hardenedRuntime: true,
    entitlements: "build/entitlements.mac.plist",
    entitlementsInherit: "build/entitlements.mac.plist",
    // Notarisation reads APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER from the environment.
    notarize: !unsigned,
    ...(unsigned ? { identity: null } : {}),
  },
};
