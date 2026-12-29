import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { decodeGreyPng, encodeGreyPng } from "../src/main/png-grey.ts";

const PYTHON = process.env.UR_ENGINE_PYTHON || "D:/Personal/Projects/Ultimate retoucher/backend/.venv/Scripts/python.exe";

function picture(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = (i * 37 + (i >> 3)) & 255;
  return data;
}

test("encode then decode gives the same picture", () => {
  for (const [w, h] of [[1, 1], [7, 5], [64, 33]] as const) {
    const data = picture(w, h);
    const back = decodeGreyPng(encodeGreyPng(w, h, data));
    assert.equal(back.width, w);
    assert.equal(back.height, h);
    assert.deepEqual(Buffer.from(back.data), Buffer.from(data));
  }
});

test("encode refuses a size that does not match the data", () => {
  assert.throws(() => encodeGreyPng(4, 4, new Uint8Array(15)));
  assert.throws(() => encodeGreyPng(0, 4, new Uint8Array(0)));
});

test("decode throws on anything else", () => {
  const good = encodeGreyPng(5, 4, picture(5, 4));
  assert.throws(() => decodeGreyPng(Buffer.from("not a png")));
  assert.throws(() => decodeGreyPng(Buffer.alloc(0)));
  assert.throws(() => decodeGreyPng(good.subarray(0, good.length - 5))); // cut short
  const flipped = Buffer.from(good);
  flipped[flipped.length - 20] ^= 0xff; // a damaged byte: the checksum no longer fits
  assert.throws(() => decodeGreyPng(flipped));
  const colour = Buffer.from(good);
  colour[25] = 2; // colour type RGB
  assert.throws(() => decodeGreyPng(colour));
});

test("Pillow reads the same bytes", { skip: !existsSync(PYTHON) && "the engine's Python is not here" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-png-"));
  try {
    const data = picture(37, 23);
    const file = join(dir, "m.png");
    writeFileSync(file, encodeGreyPng(37, 23, data));
    const code = "import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]);im.load()\nim=im.convert('L')\nsys.stdout.write('%d %d %s'%(im.width,im.height,im.tobytes().hex()))";
    const run = spawnSync(PYTHON, ["-I", "-c", code, file], { encoding: "utf8", timeout: 60000 });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, `37 23 ${Buffer.from(data).toString("hex")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
