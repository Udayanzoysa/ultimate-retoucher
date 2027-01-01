import { readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build as bundle, transform } from "esbuild";
import { build as buildRenderer } from "vite";
import { thirdPartyNotices } from "./third-party-notices.mjs";
import { readUrxmKeyFile } from "./urxm-key-file.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const shared = {
  absWorkingDir: root,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  logLevel: "info",
  metafile: true, // what is inside each bundle, for the third-party notices
};

// The .urxm key goes into the main bundle only: never print it or write it anywhere else.
const { key: urxmKey, problem: urxmKeyProblem } = await readUrxmKeyFile(process.env.UR_URXM_KEY_FILE);
if (urxmKeyProblem) throw new Error(urxmKeyProblem);
if (!urxmKey) console.warn("No .urxm key: this build cannot write or open .urxm files.");

// Fixed into the main bundle, and written next to it for electron-builder.config.cjs (which refuses an unfit signed build).
// The private server and website are the defaults; the real https origins come with the production build.
// `shippedKeys`: how many licence keys src/main/licence/licence-keys.ts ships (a signed build needs at least one).
// `urxmKey`: only whether this build has the .urxm key.
const settings = {
  serverOrigin: process.env.UR_SERVER_ORIGIN || "http://127.0.0.1:8011",
  websiteOrigin: process.env.UR_WEBSITE_ORIGIN || "http://127.0.0.1:5183",
  testBuild: process.env.UR_TEST_BUILD === "1",
  shippedKeys: await shippedKeyCount(),
  urxmKey: urxmKey !== null,
};

/** The length of SHIPPED_KEYS, read from the keys file itself (it imports nothing). */
async function shippedKeyCount() {
  const source = await readFile(new URL("../src/main/licence/licence-keys.ts", import.meta.url), "utf8");
  const { code } = await transform(source, { loader: "ts", format: "esm" });
  const { SHIPPED_KEYS } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  return SHIPPED_KEYS.length;
}
const define = {
  __UR_SERVER_ORIGIN__: JSON.stringify(settings.serverOrigin),
  __UR_WEBSITE_ORIGIN__: JSON.stringify(settings.websiteOrigin),
  __UR_TEST_BUILD__: JSON.stringify(settings.testBuild),
  __UR_URXM_KEY__: urxmKey === null ? "undefined" : JSON.stringify(urxmKey),
};

await rm(new URL("../dist", import.meta.url), { recursive: true, force: true });
const main = await bundle({ ...shared, entryPoints: ["src/main/main.ts"], outfile: "dist/main.cjs", define });
// Sandboxed preload scripts must be a single CommonJS file.
const preload = await bundle({ ...shared, entryPoints: ["src/preload/preload.ts"], outfile: "dist/preload.cjs" });
const { output } = await buildRenderer({ configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)) });
await writeFile(new URL("../dist/THIRD-PARTY-NOTICES.txt", import.meta.url), thirdPartyNotices(root, [main, preload], output));
await writeFile(new URL("../dist/build-settings.json", import.meta.url), `${JSON.stringify(settings, null, 2)}\n`);
