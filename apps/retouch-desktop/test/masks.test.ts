import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RetouchError } from "../src/main/errors.ts";
import { maskName, pruneMasks, readMask, saveMaskFor, writeMask } from "../src/main/masks.ts";
import { MASK_NAME } from "../src/shared/retouch.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "ur-masks-"));
const grey = (w: number, h: number, v = 100) => new Uint8Array(w * h).fill(v);
const files = (dir: string) => readdirSync(join(dir, "retouch")).sort();

test("the same mask has the same name, and one changed byte another", () => {
  const a = grey(6, 4);
  const name = maskName(6, 4, a);
  assert.match(name, MASK_NAME);
  assert.equal(maskName(6, 4, grey(6, 4)), name);
  const b = grey(6, 4);
  b[7] = 101;
  assert.notEqual(maskName(6, 4, b), name);
  assert.notEqual(maskName(4, 6, a), name); // the same bytes at another size
});

test("writeMask writes through a part file and leaves none; a second write changes nothing", async () => {
  const dir = tmp();
  try {
    const data = grey(8, 5, 200);
    const name = await writeMask(dir, 8, 5, data);
    assert.equal(name, maskName(8, 5, data));
    assert.deepEqual(files(dir), [`mask-${name}.png`]);
    assert.equal(await writeMask(dir, 8, 5, data), name);
    assert.deepEqual(files(dir), [`mask-${name}.png`]);
    const back = await readMask(dir, name);
    assert.equal(back.width, 8);
    assert.equal(back.height, 5);
    assert.deepEqual(Buffer.from(back.data), Buffer.from(data));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a write that fails rejects and leaves no mask and no part file", async () => {
  const dir = tmp();
  try {
    writeFileSync(join(dir, "retouch"), "a file where the folder should be");
    const data = grey(4, 4, 10);
    await assert.rejects(writeMask(dir, 4, 4, data));
    assert.equal(existsSync(join(dir, `retouch/mask-${maskName(4, 4, data)}.png`)), false);
    assert.deepEqual(readdirSync(dir), ["retouch"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readMask refuses a name that is not 16 hex digits", async () => {
  const dir = tmp();
  try {
    await assert.rejects(readMask(dir, "../../x"));
    await assert.rejects(readMask(dir, "0123456789abcdef")); // no such file
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pruneMasks keeps the names in keep and deletes the rest, and nothing else", async () => {
  const dir = tmp();
  try {
    const a = await writeMask(dir, 3, 3, grey(3, 3, 1));
    const b = await writeMask(dir, 3, 3, grey(3, 3, 2));
    const c = await writeMask(dir, 3, 3, grey(3, 3, 3));
    writeFileSync(join(dir, "retouch", "change-heal.json"), "{}");
    assert.equal(await pruneMasks(dir, new Set([b])), 2);
    assert.deepEqual(files(dir), ["change-heal.json", `mask-${b}.png`]);
    assert.equal(await pruneMasks(dir, new Set([b])), 0);
    assert.equal(await pruneMasks(join(dir, "nowhere"), new Set()), 0);
    assert.ok(a && c);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const refused = (e: unknown) => e instanceof RetouchError && e.code === "invalid";
const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

test("saveMaskFor refuses a wrong size and writes nothing", async () => {
  const dir = tmp();
  try {
    await assert.rejects(saveMaskFor(dir, { width: 8, height: 5 }, { width: 5, height: 8, data: buffer(grey(5, 8)) }), refused);
    await assert.rejects(saveMaskFor(dir, { width: 8, height: 5 }, { width: 4, height: 5, data: buffer(grey(4, 5)) }), refused);
    assert.equal(existsSync(join(dir, "retouch")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveMaskFor returns null for all 255 and writes nothing", async () => {
  const dir = tmp();
  try {
    assert.equal(await saveMaskFor(dir, { width: 8, height: 5 }, { width: 8, height: 5, data: buffer(grey(8, 5, 255)) }), null);
    assert.equal(existsSync(join(dir, "retouch")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("saveMaskFor returns the name of a mask it wrote", async () => {
  const dir = tmp();
  try {
    const data = grey(8, 5, 254);
    const name = await saveMaskFor(dir, { width: 8, height: 5 }, { width: 8, height: 5, data: buffer(data) });
    assert.equal(name, maskName(8, 5, data));
    assert.deepEqual(files(dir), [`mask-${name}.png`]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pruneAllMasks keeps the settings mask and the masks of export rows, and spares photos it does not know", async () => {
  const { pruneAllMasks } = await import("../src/main/masks.ts");
  const { DEFAULT_RETOUCH } = await import("../src/shared/retouch.ts");
  const cache = tmp();
  try {
    const mk = async (id: string, n: number[]) => {
      mkdirSync(join(cache, id), { recursive: true });
      return Promise.all(n.map((v) => writeMask(join(cache, id), 2, 2, grey(2, 2, v))));
    };
    const [own, queued, done, old] = await mk("p1", [1, 2, 3, 4]) as [string, string, string, string];
    const [stray] = await mk("unknown", [9]) as [string];
    const [newerMask] = await mk("p2", [7]) as [string];
    const withMask = (mask: string | null) => ({ ...DEFAULT_RETOUCH, volume: { ...DEFAULT_RETOUCH.volume, mask } });
    const photos: Record<string, unknown> = { p1: withMask(own), p2: { v: 3 } };
    const rows: Record<string, unknown[]> = { p1: [withMask(queued), withMask(done), null], p2: [] };
    const removed = await pruneAllMasks(cache, {
      photoSettings: (id) => (id in photos ? { retouch: photos[id] } : null),
      exportRetouch: (id) => rows[id] ?? [],
    });
    assert.equal(removed, 1);
    assert.deepEqual(files(join(cache, "p1")), [own, queued, done].map((n) => `mask-${n}.png`).sort());
    assert.ok(!files(join(cache, "p1")).includes(`mask-${old}.png`));
    assert.deepEqual(files(join(cache, "unknown")), [`mask-${stray}.png`]);
    assert.deepEqual(files(join(cache, "p2")), [`mask-${newerMask}.png`]); // newer settings: nothing known, nothing deleted
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test("pruneAllMasks deletes nothing for a photo whose settings or an export row do not parse", async () => {
  const { pruneAllMasks } = await import("../src/main/masks.ts");
  const { DEFAULT_RETOUCH } = await import("../src/shared/retouch.ts");
  const cache = tmp();
  try {
    const kept: Record<string, string> = {};
    for (const id of ["broken", "row", "none"]) {
      mkdirSync(join(cache, id), { recursive: true });
      kept[id] = await writeMask(join(cache, id), 2, 2, grey(2, 2, 5));
    }
    const good = { ...DEFAULT_RETOUCH, volume: { ...DEFAULT_RETOUCH.volume, mask: null } };
    const photos: Record<string, unknown> = { broken: { v: 2, volume: "nonsense" }, row: good, none: undefined };
    const rows: Record<string, unknown[]> = { broken: [], row: [{ v: 2, dodge: 7 }], none: [] };
    const removed = await pruneAllMasks(cache, {
      photoSettings: (id) => ({ retouch: photos[id] }),
      exportRetouch: (id) => rows[id] ?? [],
    });
    assert.equal(removed, 1); // only the photo with no settings at all names nothing
    assert.deepEqual(files(join(cache, "broken")), [`mask-${kept.broken}.png`]);
    assert.deepEqual(files(join(cache, "row")), [`mask-${kept.row}.png`]);
    assert.deepEqual(files(join(cache, "none")), []);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test("the start-up clean-up is finished before the window loads, so it never races a stroke being saved", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/main/main.ts", import.meta.url), "utf8");
  const prune = source.indexOf("await pruneAllMasks(");
  assert.ok(prune > 0, "main.ts must await pruneAllMasks");
  assert.ok(!/void\s+pruneAllMasks/.test(source));
  assert.ok(prune < source.indexOf('main.loadURL("retouch://app/")'), "the clean-up comes before the window loads");
});
