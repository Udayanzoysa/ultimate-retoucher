/**
 * The view pass of the WebGL renderer: draws pass 1's composite (or the Before texture) on the canvas at the
 * current zoom and pan, in one pane or two, and lays each eye's full-resolution crop from the atlases over its box.
 * Pure: no DOM or WebGL here. The small helpers below are shared by the WebGL and CPU renderers.
 *
 * - `t_composite` and `t_before` hold row 0 at the bottom (pass 1 draws with the usual flip), so they are sampled
 *   at (u, 1 - v). `t_eyesBase` and `t_eyesTerm` are uploaded top-down and sampled as they are.
 * - An eye crop may be smaller than its box (the engine scales an eye longer than its L_MAX down), so the atlas
 *   point is the box offset times atlas size over box size. The box test runs first, so a zero-size box never
 *   reaches that division.
 */

import type { RetouchBundle } from "./bundle.ts";
import { pixelBox, type Box, type EyeEntry, type Size } from "./eyes.ts";
import type { CompareLayout, ViewFrame } from "./renderer.ts";
import type { RetouchToolDef } from "./tools/types.ts";
import type { ViewState } from "./view-state.ts";

/** How many eye entries the view shader takes (the length of `u_eyeBox` and `u_eyeAtlas`). */
export const EYE_SLOTS = 4;

export const VIEW_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D t_composite, t_before, t_eyesBase, t_eyesTerm;
uniform vec2 u_canvas, u_pane, u_photo, u_atlas;   // device px, device px of one pane, photo px, atlas px
uniform vec3 u_view;                               // scale (device px per photo px), x, y (photo px at the pane's top-left)
uniform int u_compare, u_original, u_eyeCount;     // 0 off / 1 row / 2 column; Hold to compare; entries used
uniform float u_strength;
uniform vec4 u_eyeBox[4], u_eyeAtlas[4];           // x0 y0 x1 y1 photo px; left top width height atlas px
out vec4 fragColor;
void main() {
  vec2 d = vec2(gl_FragCoord.x, u_canvas.y - gl_FragCoord.y);
  int pane = 0;
  if (u_compare == 1 && d.x >= u_pane.x) { pane = 1; d.x -= u_pane.x; }
  if (u_compare == 2 && d.y >= u_pane.y) { pane = 1; d.y -= u_pane.y; }
  bool before = (u_compare != 0 && pane == 0) || (u_original == 1 && (u_compare == 0 || pane == 1));
  vec2 q = u_view.yz + d / u_view.x;
  if (q.x < 0.0 || q.y < 0.0 || q.x >= u_photo.x || q.y >= u_photo.y) { fragColor = vec4(0.0); return; }
  vec2 uv = vec2(clamp(q.x / u_photo.x, 0.0, 1.0), 1.0 - clamp(q.y / u_photo.y, 0.0, 1.0));
  vec3 c = before ? texture(t_before, uv).rgb : texture(t_composite, uv).rgb;
  float s = before ? 0.0 : u_strength;
  for (int i = 0; i < 4; i++) {
    if (i >= u_eyeCount) break;
    vec4 b = u_eyeBox[i];
    if (q.x < b.x || q.y < b.y || q.x >= b.z || q.y >= b.w) continue;
    vec2 a = (u_eyeAtlas[i].xy + (q - b.xy) * (u_eyeAtlas[i].zw / (b.zw - b.xy))) / u_atlas;
    vec3 e = clamp(texture(t_eyesBase, a).rgb + s * texture(t_eyesTerm, a).rgb, 0.0, 1.0);
    float w = clamp(min(min(q.x - b.x, b.z - q.x), min(q.y - b.y, b.w - q.y)) / 16.0, 0.0, 1.0);
    c = mix(c, e, w);
  }
  fragColor = vec4(c, 1.0);
}
`;

export const COMPARE_CODE: Record<CompareLayout, number> = { off: 0, row: 1, column: 2 };

/** Photo px: the bundle's `photo` when present, else the preview's pixels. */
export function photoOf(bundle: RetouchBundle): Size {
  return bundle.photo ?? { width: bundle.width, height: bundle.height };
}

/** Device px of one pane and of the whole canvas. */
export function frameSize(frame: ViewFrame): { pane: Size; canvas: Size } {
  const pane = {
    width: Math.max(1, Math.round(frame.pane.width * frame.dpr)),
    height: Math.max(1, Math.round(frame.pane.height * frame.dpr)),
  };
  return {
    pane,
    canvas: {
      width: pane.width * (frame.compare === "row" ? 2 : 1),
      height: pane.height * (frame.compare === "column" ? 2 : 1),
    },
  };
}

/** Snaps the pane's top-left to whole device pixels, so a 1:1 view is texel-aligned. */
export function snapView(view: ViewState, dpr: number): ViewState {
  const k = view.scale * dpr;
  return { scale: view.scale, x: Math.round(view.x * k) / k, y: Math.round(view.y * k) / k };
}

export type ViewEye = { entry: EyeEntry; box: Box; atlas: [number, number, number, number] };
export type ViewEyes = { term: string; slider: string; atlas: Size; list: ViewEye[] };

/**
 * The eyes the view pass draws, when the tool has `eyes` and the bundle has eye entries; null when either has none.
 * Each bad eye datum throws, naming it: a missing `eyesBase` or term layer, a layer that is not 3-channel, the two
 * layers of different sizes, an entry whose atlas crop is empty or lies outside the atlas, and more than EYE_SLOTS
 * entries (the engine writes at most four).
 */
export function viewEyes(bundle: RetouchBundle, tool: RetouchToolDef): ViewEyes | null {
  if (!tool.eyes || !bundle.eyes || bundle.eyes.length === 0) return null;
  if (bundle.eyes.length > EYE_SLOTS) {
    throw new Error(`Retouch bundle has ${bundle.eyes.length} eye entries; the view takes at most ${EYE_SLOTS}.`);
  }
  const layerOf = (name: string) => {
    const layer = bundle.layers.get(name);
    if (!layer) throw new Error(`Retouch bundle is missing layer "${name}".`);
    if (layer.channels !== 3) throw new Error(`Retouch layer "${name}" has ${layer.channels} channel(s), not 3.`);
    return layer;
  };
  const base = layerOf("eyesBase");
  const term = layerOf(tool.eyes.term);
  if (base.width !== term.width || base.height !== term.height) {
    throw new Error(`Retouch layers "eyesBase" and "${tool.eyes.term}" differ in size.`);
  }
  const photo = photoOf(bundle);
  const list = bundle.eyes.map((entry, i): ViewEye => {
    const [left, top, width, height] = entry.atlas.map((value) => Math.max(0, Math.round(value)));
    if (width === 0 || height === 0) throw new Error(`Eye entry ${i} has an empty atlas crop.`);
    if (left + width > base.width || top + height > base.height) throw new Error(`Eye entry ${i} lies outside the atlas.`);
    return { entry, box: pixelBox(entry.box, photo), atlas: [left, top, width, height] };
  });
  return { term: tool.eyes.term, slider: tool.eyes.slider, atlas: { width: base.width, height: base.height }, list };
}
