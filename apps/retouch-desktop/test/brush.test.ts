import assert from "node:assert/strict";
import { test } from "node:test";
import { beginStroke, cropMask, endStroke, moveStroke, stamp } from "../src/renderer/brush.ts";

const W = 40, H = 30;
const full = (value: number) => new Uint8Array(W * H).fill(value);

test("a stroke passing twice over a place does not build up", () => {
  const once = beginStroke(full(255), W, H, { radius: 6, softness: 0.5, target: 0 });
  stamp(once, 20, 15);
  const a = endStroke(once);
  const twice = beginStroke(full(255), W, H, { radius: 6, softness: 0.5, target: 0 });
  stamp(twice, 20, 15);
  moveStroke(twice, 24, 15);
  moveStroke(twice, 20, 15);
  moveStroke(twice, 24, 15);
  const b = endStroke(twice);
  // Where the single dab reached, passing again changes nothing darker than the first pass left it.
  for (let i = 0; i < a.length; i++) if (a[i]! < 255 && i % W < 22) assert.ok(b[i]! <= a[i]!);
  // A second pass over the same dab, with no move, is the same dab.
  const again = beginStroke(full(255), W, H, { radius: 6, softness: 0.5, target: 0 });
  stamp(again, 20, 15);
  stamp(again, 20, 15);
  assert.deepEqual(endStroke(again), a);
});

test("Erase then Brush over the same place returns 255", () => {
  const erase = beginStroke(full(255), W, H, { radius: 5, softness: 0, target: 0 });
  stamp(erase, 20, 15);
  const erased = endStroke(erase);
  assert.equal(erased[15 * W + 20], 0);
  const brush = beginStroke(erased, W, H, { radius: 8, softness: 0.5, target: 255 });
  stamp(brush, 20, 15);
  const back = endStroke(brush);
  assert.equal(back[15 * W + 20], 255);
});

test("the stroke never changes the mask it was given", () => {
  const start = full(255);
  const s = beginStroke(start, W, H, { radius: 5, softness: 0.5, target: 0 });
  stamp(s, 20, 15);
  assert.equal(start[15 * W + 20], 255);
  assert.equal(endStroke(s)[15 * W + 20], 0);
});

test("a dab at the mask's corner stays inside it, with an integer rect", () => {
  const s = beginStroke(full(255), W, H, { radius: 7.3, softness: 0.5, target: 0 });
  for (const [x, y] of [[0, 0], [W - 1, H - 1], [-5, -5], [W + 9, H + 9], [0.4, H - 0.2]] as const) {
    const r = stamp(s, x, y);
    assert.ok(Number.isInteger(r.x) && Number.isInteger(r.y) && Number.isInteger(r.width) && Number.isInteger(r.height));
    assert.ok(r.x >= 0 && r.y >= 0 && r.width >= 0 && r.height >= 0 && r.x + r.width <= W && r.y + r.height <= H);
  }
  const out = endStroke(s);
  assert.equal(out.length, W * H);
  assert.equal(out[0], 0);
  assert.equal(out[W * H - 1], 0);
});

test("a dab far outside gives an empty rect and changes nothing", () => {
  const s = beginStroke(full(255), W, H, { radius: 3, softness: 0.5, target: 0 });
  const r = stamp(s, 500, 500);
  assert.equal(r.width * r.height, 0);
  assert.deepEqual(endStroke(s), full(255));
});

test("softness 0 gives a hard edge, softness 1 a gradual one", () => {
  const hard = beginStroke(full(255), W, H, { radius: 10, softness: 0, target: 0 });
  stamp(hard, 20, 15);
  const h = endStroke(hard);
  const row = (m: Uint8Array) => Array.from({ length: W }, (_, x) => m[15 * W + x]!);
  assert.ok(row(h).every((v) => v === 0 || v === 255 || x(v)), "hard");
  function x(v: number) { return v > 0 && v < 255; }
  assert.ok(row(h).filter(x).length <= 4);
  const soft = beginStroke(full(255), W, H, { radius: 10, softness: 1, target: 0 });
  stamp(soft, 20, 15);
  assert.ok(row(endStroke(soft)).filter(x).length >= 8);
});

test("moveStroke returns the rect covering the changed area and the radius is at least 0.75", () => {
  const s = beginStroke(full(255), W, H, { radius: 0.1, softness: 0.5, target: 0 });
  stamp(s, 10, 15);
  const r = moveStroke(s, 30, 15);
  assert.ok(r.x >= 9 && r.x + r.width > 30 && r.height >= 1);
  assert.ok(s.mask[15 * W + 20]! < 255);
  const out = endStroke(s);
  assert.ok(out[15 * W + 30]! < 255);
});

test("cropMask copies just the rect, row by row", () => {
  const m = new Uint8Array(W * H);
  for (let i = 0; i < m.length; i++) m[i] = i % 251;
  const part = cropMask(m, W, { x: 3, y: 2, width: 4, height: 2 });
  assert.equal(part.length, 8);
  assert.equal(part[0], m[2 * W + 3]);
  assert.equal(part[4], m[3 * W + 3]);
});
