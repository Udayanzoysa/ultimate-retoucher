import { readFile } from "node:fs/promises";

/**
 * The .urxm key in the file at `path` (32 bytes as base64), for scripts/build.mjs.
 * No path: no key and no problem. A path with no file, or a bad file: a problem, which names the path and never the
 * file's text, so a mistyped path never makes a build without the key.
 */
export async function readUrxmKeyFile(path) {
  if (!path) return { key: null, problem: null };
  let text;
  try {
    text = (await readFile(path, "utf8")).trim();
  } catch (error) {
    if (error.code === "ENOENT") return { key: null, problem: `The .urxm key file isn't there: ${path}` };
    return { key: null, problem: `The .urxm key file can't be read (${error.code}): ${path}` };
  }
  const bytes = Buffer.from(text, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== text) {
    return { key: null, problem: `The .urxm key file is not 32 bytes of base64: ${path}` };
  }
  return { key: text, problem: null };
}
