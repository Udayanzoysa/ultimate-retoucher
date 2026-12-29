import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

type KeyFile = { key: string | null; problem: string | null };
const { readUrxmKeyFile } = await import(new URL("../scripts/urxm-key-file.mjs", import.meta.url).href) as {
  readUrxmKeyFile: (path: string | undefined) => Promise<KeyFile>;
};

const GOOD = Buffer.alloc(32, 0xfb).toString("base64"); // A test key, never the real one.

async function keyFile(t: TestContext, text: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ur-key-file-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "key.txt");
  await writeFile(path, text);
  return path;
}

test("a key file with 32 bytes of base64 is accepted, with or without white space around it", async (t) => {
  assert.deepEqual(await readUrxmKeyFile(await keyFile(t, GOOD)), { key: GOOD, problem: null });
  assert.deepEqual(await readUrxmKeyFile(await keyFile(t, `  ${GOOD}\r\n`)), { key: GOOD, problem: null });
});

test("a bad key file is refused, and the message names the path but not the text", async (t) => {
  const bad = {
    "short key": Buffer.alloc(31, 0xfb).toString("base64"),
    "long key": Buffer.alloc(33, 0xfb).toString("base64"),
    "not base64": "this is not a key!",
    "no padding": GOOD.slice(0, -1),
    "base64url": GOOD.replaceAll("+", "-").replaceAll("/", "_"),
    "two lines": `${GOOD}\n${GOOD}`,
  };
  for (const [name, text] of Object.entries(bad)) {
    const path = await keyFile(t, text);
    const { key, problem } = await readUrxmKeyFile(path);
    assert.equal(key, null, name);
    assert.equal(problem, `The .urxm key file is not 32 bytes of base64: ${path}`, name);
    assert.equal(problem.includes(text), false, name);
  }
});

test("an empty key file is refused", async (t) => {
  for (const text of ["", " \n"]) {
    const { key, problem } = await readUrxmKeyFile(await keyFile(t, text));
    assert.equal(key, null);
    assert.match(problem!, /is not 32 bytes of base64/);
  }
});

test("no path gives no key and no problem", async () => {
  for (const unset of [undefined, ""]) assert.deepEqual(await readUrxmKeyFile(unset), { key: null, problem: null });
});

test("a path with no file is a problem that names the path", async (t) => {
  const path = `${await keyFile(t, GOOD)}.missing`;
  assert.deepEqual(await readUrxmKeyFile(path), { key: null, problem: `The .urxm key file isn't there: ${path}` });
});

test("a path that can't be read as a file is a problem", async (t) => {
  const { key, problem } = await readUrxmKeyFile(join(await keyFile(t, GOOD), ".."));
  assert.equal(key, null);
  assert.match(problem!, /can't be read/);
});
