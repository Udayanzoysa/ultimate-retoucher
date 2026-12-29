/**
 * The Portrait Volume brush (spec §8.3), ported from `frontend/apps/portrait-volume/editor.js` (`beginStroke`,
 * `stamp`, `moveStroke`): a smoothstep dab stamped along the path, with `cover` so one stroke never builds up on
 * itself. The mask is 8-bit, 255 = effect on. Every `Rect` returned is integer and inside the mask, as the canvas's
 * `updateMask` needs.
 */

export type Rect = { x: number; y: number; width: number; height: number };
export type Stroke = {
  readonly width: number;
  readonly height: number;
  /** The mask as the stroke began, never changed. */
  readonly before: Uint8Array;
  /** The mask being painted. */
  readonly mask: Uint8Array;
  /** The strongest dab value so far at each pixel. */
  readonly cover: Float32Array;
  readonly target: 0 | 255;
  readonly radius: number;
  readonly softness: number;
  last: [number, number];
};

const EMPTY: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** Starts a stroke on a copy of `mask`. `radius` is in mask pixels (at least 0.75); `softness` is 0..1; flow is 1. */
export function beginStroke(mask: Uint8Array, width: number, height: number,
  o: { radius: number; softness: number; target: 0 | 255 }): Stroke {
  return {
    width, height, before: mask, mask: new Uint8Array(mask), cover: new Float32Array(mask.length), target: o.target,
    radius: Math.max(0.75, Number.isFinite(o.radius) ? o.radius : 0.75),
    softness: Math.min(1, Math.max(0, Number.isFinite(o.softness) ? o.softness : 0)),
    last: [Number.NaN, Number.NaN],
  };
}

/** One dab at (x, y) in mask pixels. Returns the area it covered (empty when it fell outside the mask). */
export function stamp(s: Stroke, x: number, y: number): Rect {
  s.last = [x, y];
  const { before, cover, mask, target, radius, width: w, height: h } = s;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return EMPTY;
  const core = radius * (1 - s.softness), edge = Math.max(radius - core, 0.75);
  const x0 = Math.max(0, Math.floor(x - radius)), x1 = Math.min(w - 1, Math.ceil(x + radius));
  const y0 = Math.max(0, Math.floor(y - radius)), y1 = Math.min(h - 1, Math.ceil(y + radius));
  if (x1 < x0 || y1 < y0) return EMPTY;
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const t = Math.min(1, Math.max(0, (radius - Math.hypot(px + 0.5 - x, py + 0.5 - y)) / edge));
      const value = t * t * (3 - 2 * t), i = py * w + px;
      // Passing twice over a place within one stroke does not build up.
      if (value > cover[i]!) {
        cover[i] = value;
        mask[i] = Math.round(before[i]! + value * (target - before[i]!));
      }
    }
  }
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Continues the stroke to (x, y) with dabs every `max(0.5, radius / 5)` pixels. Returns the area they covered. */
export function moveStroke(s: Stroke, x: number, y: number): Rect {
  const [lx, ly] = s.last;
  if (!Number.isFinite(lx) || !Number.isFinite(ly)) return stamp(s, x, y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return EMPTY;
  const gap = Math.max(0.5, s.radius / 5);
  const count = Math.max(1, Math.ceil(Math.hypot(x - lx, y - ly) / gap));
  let area: Rect = EMPTY;
  for (let i = 1; i <= count; i++) area = union(area, stamp(s, lx + (x - lx) * i / count, ly + (y - ly) * i / count));
  s.last = [x, y];
  return area;
}

/** The finished mask. */
export function endStroke(s: Stroke): Uint8Array {
  return s.mask;
}

/** The part `rect` of a mask `width` wide, row by row, as `RetouchCanvas.updateMask` takes it. */
export function cropMask(mask: Uint8Array, width: number, rect: Rect): Uint8Array {
  const out = new Uint8Array(rect.width * rect.height);
  for (let row = 0; row < rect.height; row++) {
    const from = (rect.y + row) * width + rect.x;
    out.set(mask.subarray(from, from + rect.width), row * rect.width);
  }
  return out;
}

function union(a: Rect, b: Rect): Rect {
  if (a.width * a.height === 0) return b;
  if (b.width * b.height === 0) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}
