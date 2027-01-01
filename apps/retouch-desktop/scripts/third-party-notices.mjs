import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const RULE = "=".repeat(80);
const HEAD = `Ultimate Retoucher: third-party notices

This app contains the open-source software listed below. Each part is followed by its own licence.
Licences of other parts of the image engine are in the folder engine, under licenses.
`;
// The frozen engine holds PyYAML and, in its Python 3.14.7, expat and mpdecimal without their licences: when an engine is
// frozen with other versions, take theirs. PyYAML's text comes from its wheel. expat's is COPYING of version 2.9.0: from one
// version to the next only its "2001-2025" changes, and that stood there before 2.8.2, too (in Chromium 144's licences).
// mpdecimal's is the one that Python 3.14.7 gives for it (Doc/html/license.html).
const TEXTS = [
  { title: "Inter (the font of the app)", file: new URL("../../../packages/studio-theme/fonts/LICENSE.txt", import.meta.url) },
  { title: "PyYAML 6.0.4 (in the image engine)", file: new URL("./PyYAML-6.0.4-LICENSE.txt", import.meta.url) },
  { title: "expat 2.8.2 (in the image engine)", file: new URL("./expat-2.8.2-LICENSE.txt", import.meta.url) },
  { title: "mpdecimal 4.0.0 (in the image engine)", file: new URL("./mpdecimal-LICENSE.txt", import.meta.url) },
];

/** The folder of the npm package this bundled file is from, null for our own code. A piece with no file is a helper that Vite adds. */
function packageFolder(id) {
  const installed = /^.*\/node_modules\/(?:@[^/]+\/)?[^/?]+/.exec(id.replace("\0", "").replaceAll("\\", "/"));
  if (installed) return installed[0];
  return id.startsWith("\0") ? dirname(createRequire(import.meta.url).resolve("vite/package.json")) : null;
}

function packageNotice(folder) {
  const { name, version } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const file = readdirSync(folder).find((entry) => /^licen[cs]e(\.(md|txt))?$/i.test(entry));
  let text = file ? readFileSync(join(folder, file), "utf8") : "";
  // Vite's file goes on with the licences of what the build tool itself holds, and none of that is in the app.
  if (name === "vite") text = text.split(/^# Licenses of bundled dependencies$/m)[0];
  if (!text.trim()) throw new Error(`No licence text for ${name} ${version}, which is bundled into the app: ${folder}`);
  return { title: `${name} ${version}`, text };
}

function textNotice({ title, file }) {
  const text = readFileSync(file, "utf8");
  if (!text.trim()) throw new Error(`No licence text for ${title}: ${fileURLToPath(file)}`);
  return { title, text };
}

/**
 * THIRD-PARTY-NOTICES.txt of the installer: the licence text of every npm package in dist/, as it is installed now, and
 * the `TEXTS`. What is in dist/ the bundlers say themselves: esbuild's results with their metafile (`bundles`, paths from
 * `root`) and the files of Vite's output. Throws when a licence text is missing.
 */
export function thirdPartyNotices(root, bundles, windowFiles) {
  const ids = [
    ...bundles.flatMap(({ metafile }) => Object.keys(metafile.inputs).map((path) => resolve(root, path))),
    ...windowFiles.flatMap((file) => (file.type === "chunk" ? file.moduleIds : [])),
  ];
  const folders = new Set(ids.map(packageFolder).filter((folder) => folder !== null));
  const notices = [...[...folders].map(packageNotice), ...TEXTS.map(textNotice)]
    .sort((a, b) => (a.title < b.title ? -1 : 1));
  return [HEAD, ...notices.map(({ title, text }) => `${RULE}\n${title}\n${RULE}\n\n${text.replaceAll("\r\n", "\n").trim()}\n`)].join("\n");
}
