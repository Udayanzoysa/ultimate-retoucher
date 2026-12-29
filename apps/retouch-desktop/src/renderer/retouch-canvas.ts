/**
 * Draws the open photo's screen copy with the tools' changes added (spec §7), in WebGL2 when the machine allows it
 * and on the CPU otherwise. Copy mode: the drawing buffer has the screen copy's own size; CSS scales it. Window mode
 * (Compare only): the buffer is the stage in device pixels, each pane one draw, and inside the eye boxes the base and
 * the eye terms come from the eye atlases at full resolution (the shared `windowPixels`). Free of React.
 */
import type { ChangeData, ChangeInfo } from "../shared/contract.ts";
import { boxPixels, EYES_MOST, FEATHER_PX, type EyeFact } from "../shared/eyes.ts";
import {
  combinePixels, halfToFloat, showPixels, stretchMask, windowPixels, type EyeAtlases, type ShowMode, type Window,
} from "../shared/retouch-formula.ts";
import { CHANGE_CHANNELS, isEyeAtlas, TOOL_ORDER, type ChangeName, type EyeAtlasName, type Factors } from "../shared/retouch.ts";
import { skinMaskValue, skinViewPixel, type SkinLook } from "../shared/skin-mask.ts";

/** The change pictures at the screen copy's size: every change but the eye atlases (those have their own size). */
type SlotName = Exclude<ChangeName, EyeAtlasName>;
const NAMES: readonly SlotName[] = [
  "heal", "healScore", "even", "skinTone", "dodgeBurn", "volume", "hand", "fabric", "eyeVessels", "eyeBrilliance",
];
/** The Portrait Volume mask is not a change picture: an 8-bit texture of its own, at the screen copy's size. */
const MASK = "uMask";
/** The Skin Mask's score maps (one per channel of `skinChannel`) and its cut: read only by the skin program. */
const SKIN_SCORE = "uSkinScore";
const SKIN_CUT = "uSkinCut";

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * The main program: 15 samplers (1 base + 10 changes + 1 mask + 3 atlases) of the 16 WebGL2 promises. Copy mode
 * (uMode 0) reads the screen copy under the fragment; window mode (uMode 1) maps the buffer pixel to a photo point.
 */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uBase, uHeal, uScore, uEven, uSkin, uDodge, uVolume, uHand, uFabric, uMask;
uniform sampler2D uVessels, uBrilliance, uEyesBase, uEyesVessels, uEyesBrilliance;
uniform int uHeight, uShow, uTool;
uniform bool uHasHeal, uHasScore, uHasEven, uHasSkin, uHasDodge, uHasVolume, uHasHand, uHasFabric, uHasMask, uBrush;
uniform float uHealF, uGate, uEvenF, uSkinF, uDodgeF, uVolumeF, uFabricColourF, uFabricCreaseF;
uniform int uMode, uBufferHeight, uEyeCount, uEyeLinear[4];
uniform vec4 uPane, uWindow, uEyeBox[4], uEyeAtlas[4];
uniform ivec2 uScreen;
uniform vec2 uPhoto;
uniform float uFeather, uVesselsF, uBrillianceF;
uniform bool uHasVessels, uHasBrilliance;
out vec4 outColor;
float peak(vec3 v) { vec3 a = abs(v); return max(a.r, max(a.g, a.b)); }
// Show changes: tool -1 tints every term; 0 is Heal (its automatic and hand terms), then Skin Tone ... Eye Brilliance (1..6).
bool shows(int index) { return uTool < 0 || uTool == index; }
// A reduced eye's atlas read linearly: the four texels at columns lo.x, hi.x and rows lo.y, hi.y, blended by t.
vec3 linearTap(sampler2D s, ivec2 lo, ivec2 hi, vec2 t) {
  vec3 upper = mix(texelFetch(s, lo, 0).rgb, texelFetch(s, ivec2(hi.x, lo.y), 0).rgb, t.x);
  vec3 lower = mix(texelFetch(s, ivec2(lo.x, hi.y), 0).rgb, texelFetch(s, hi, 0).rgb, t.x);
  return mix(upper, lower, t.y);
}
void main() {
  // Window mode: the pixel centre in photo pixels (uPane is the pane's top-left in buffer pixels, rows from the top;
  // uWindow the photo point of the pane's top-left corner and the photo pixels per buffer pixel).
  vec2 p = uWindow.xy + (vec2(gl_FragCoord.x, float(uBufferHeight) - gl_FragCoord.y) - uPane.xy) * uWindow.z;
  if (uMode == 1 && (p.x < 0.0 || p.y < 0.0 || p.x >= uPhoto.x || p.y >= uPhoto.y)) { outColor = vec4(0.0); return; }
  // Row 0 of every texture is the top row of the picture; gl_FragCoord.y counts from the bottom.
  ivec2 at = uMode == 1 ? clamp(ivec2(floor(p * vec2(uScreen) / uPhoto)), ivec2(0), uScreen - 1) : ivec2(int(gl_FragCoord.x), uHeight - 1 - int(gl_FragCoord.y));
  vec3 o = texelFetch(uBase, at, 0).rgb;
  float m = uHasMask ? texelFetch(uMask, at, 0).r : 1.0;
  vec4 hd = uHasHand ? texelFetch(uHand, at, 0) : vec4(0.0);
  float hw = hd.a * uHealF;
  vec3 tHeal = vec3(0.0);
  if (uHasHeal && uHasScore) {
    vec4 h = texelFetch(uHeal, at, 0);
    float s = texelFetch(uScore, at, 0).r;
    tHeal = h.rgb * h.a * (s >= uGate ? 1.0 : 0.0) * uHealF * (1.0 - hw);
  }
  if (uHasEven) tHeal += texelFetch(uEven, at, 0).rgb * uEvenF;
  vec3 tHand = hd.rgb * hw;
  vec3 tSkin = uHasSkin ? texelFetch(uSkin, at, 0).rgb * uSkinF : vec3(0.0);
  vec3 tDodge = uHasDodge ? vec3(texelFetch(uDodge, at, 0).r) * uDodgeF : vec3(0.0);
  vec3 tVolume = uHasVolume ? vec3(texelFetch(uVolume, at, 0).r) * uVolumeF * m : vec3(0.0);
  vec3 tFabric = vec3(0.0);
  if (uHasFabric) {
    vec4 fb = texelFetch(uFabric, at, 0);
    tFabric = fb.rgb * uFabricColourF + vec3(fb.a * uFabricCreaseF);
  }
  vec3 tVessels = uHasVessels ? texelFetch(uVessels, at, 0).rgb * uVesselsF : vec3(0.0);
  vec3 tBrilliance = uHasBrilliance ? texelFetch(uBrilliance, at, 0).rgb * uBrillianceF : vec3(0.0);
  // Inside an eye box (window mode with the atlases only: uEyeCount is 0 otherwise) the base and the eye terms come
  // from the atlases at full resolution, mixed in over the feather: nearest for an eye of scale 1, linear for a reduced
  // eye (uEyeLinear). The same rule as windowPixels.
  float w = 0.0; vec3 aBase = vec3(0.0), aV = vec3(0.0), aB = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    if (k >= uEyeCount) break;
    vec4 b = uEyeBox[k];
    vec2 d = min(p - b.xy, b.xy + b.zw - p);
    if (d.x <= 0.0 || d.y <= 0.0) continue;                       // the first box that holds p wins
    w = clamp(min(d.x, d.y) / uFeather, 0.0, 1.0);
    if (uEyeLinear[k] != 0) {
      vec2 q = (p - b.xy) * uEyeAtlas[k].zw / b.zw - 0.5;            // (u - 0.5, v - 0.5) in the place's pixels
      vec2 i0 = floor(q);
      vec2 t = q - i0;
      ivec2 top = ivec2(uEyeAtlas[k].xy), last = ivec2(uEyeAtlas[k].zw) - 1;
      ivec2 lo = top + clamp(ivec2(i0), ivec2(0), last), hi = top + clamp(ivec2(i0) + 1, ivec2(0), last);
      aBase = linearTap(uEyesBase, lo, hi, t); aV = linearTap(uEyesVessels, lo, hi, t); aB = linearTap(uEyesBrilliance, lo, hi, t);
    } else {
      ivec2 a = ivec2(uEyeAtlas[k].xy) + clamp(ivec2(floor(p)) - ivec2(b.xy), ivec2(0), ivec2(uEyeAtlas[k].zw) - 1);
      aBase = texelFetch(uEyesBase, a, 0).rgb; aV = texelFetch(uEyesVessels, a, 0).rgb; aB = texelFetch(uEyesBrilliance, a, 0).rgb;
    }
    break;
  }
  vec3 others = tHeal + tHand + tSkin + tDodge + tVolume + tFabric;
  vec3 c = mix(clamp(o + others + tVessels + tBrilliance, 0.0, 1.0), clamp(aBase + others + aV * uVesselsF + aB * uBrillianceF, 0.0, 1.0), w);
  if (uShow != 0) {
    // The same overlay as the CPU drawer's tintOf: colours weighted by size, alpha min(1, sum*255/8)*0.6.
    float wHeal = shows(0) ? peak(tHeal) : 0.0;
    float wHand = shows(0) ? peak(tHand) : 0.0;
    float wSkin = shows(1) ? peak(tSkin) : 0.0;
    float wDodge = shows(2) ? peak(tDodge) : 0.0;
    float wVolume = shows(3) ? peak(tVolume) : 0.0;
    float wFabric = shows(4) ? peak(tFabric) : 0.0;
    float wVessels = shows(5) ? peak(tVessels) : 0.0;
    float wBrilliance = shows(6) ? peak(tBrilliance) : 0.0;
    float sum = wHeal + wHand + wSkin + wDodge + wVolume + wFabric + wVessels + wBrilliance;
    if (sum > 0.0) {
      vec3 tint = (vec3(0.0, 1.0, 1.0) * wHeal + vec3(1.0, 0.0, 1.0) * wHand + vec3(0.6, 0.3, 1.0) * wSkin
        + vec3(0.2, 0.45, 1.0) * wDodge + vec3(1.0, 0.85, 0.0) * wVolume + vec3(0.2, 1.0, 0.35) * wFabric
        + vec3(1.0, 0.5, 0.0) * wVessels + vec3(0.0, 0.6, 0.5) * wBrilliance) / sum;
      c = mix(c, tint, min(1.0, sum * 255.0 / 8.0) * 0.6);
    }
    if (uBrush) c *= 1.0 - 0.45 * (1.0 - m);
  }
  outColor = vec4(c, 1.0);
}`;

/** The skin view as a program of its own: the unedited screen copy (uBase, unit 0) under the Skin Mask (units 1, 2). */
const SKIN_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uBase, uSkinScore, uSkinCut;
uniform int uHeight, uSkinView, uSkinChannel;
uniform bool uHasSkinMaps;
uniform float uSkinSens;
out vec4 outColor;
// The skin view: 1 is the overlay, 2 the mask itself. The same numbers as skinMaskValue and skinViewPixel in
// shared/skin-mask.ts; without the maps the mask is 0 everywhere.
vec3 skinView(vec3 base, ivec2 at) {
  float mask = 0.0;
  if (uHasSkinMaps) {
    float t = 1.0 + 0.08 - uSkinSens / 100.0;
    float score = texelFetch(uSkinScore, at, 0)[uSkinChannel];
    mask = smoothstep(t - 0.08, t + 0.08, score) * (1.0 - texelFetch(uSkinCut, at, 0).r);
  }
  if (uSkinView == 2) return vec3(mask);
  float grey = dot(base, vec3(0.299, 0.587, 0.114));
  return mix(base * 0.35 + vec3(0.65, 0.0, 0.0), vec3(grey), mask);
}
void main() {
  // Row 0 of every texture is the top row of the picture; gl_FragCoord.y counts from the bottom.
  ivec2 at = ivec2(int(gl_FragCoord.x), uHeight - 1 - int(gl_FragCoord.y));
  outColor = vec4(skinView(texelFetch(uBase, at, 0).rgb, at), 1.0);
}`;

/** The uniform names of each change's sampler and "has it" flag, and its factor. */
const SLOTS: Record<SlotName, { sampler: string; has: string; factor: string | null }> = {
  heal: { sampler: "uHeal", has: "uHasHeal", factor: "uHealF" },
  healScore: { sampler: "uScore", has: "uHasScore", factor: null },
  even: { sampler: "uEven", has: "uHasEven", factor: "uEvenF" },
  skinTone: { sampler: "uSkin", has: "uHasSkin", factor: "uSkinF" },
  dodgeBurn: { sampler: "uDodge", has: "uHasDodge", factor: "uDodgeF" },
  volume: { sampler: "uVolume", has: "uHasVolume", factor: "uVolumeF" },
  // The hand heal is weighted by Heal's factor inside the shader; Fabric has two factors, set apart from the loop.
  hand: { sampler: "uHand", has: "uHasHand", factor: null },
  fabric: { sampler: "uFabric", has: "uHasFabric", factor: null },
  eyeVessels: { sampler: "uVessels", has: "uHasVessels", factor: "uVesselsF" },
  eyeBrilliance: { sampler: "uBrilliance", has: "uHasBrilliance", factor: "uBrillianceF" },
};
/** The main program's units 0–11: the base, the 10 change pictures in NAMES order, the mask. */
const UNITS: readonly string[] = ["uBase", ...NAMES.map((name) => SLOTS[name].sampler), MASK];
/** Units 12–14: the eye atlases, bound in every draw (the 1x1 stand-in when absent). */
const ATLAS_UNITS = ["uEyesBase", "uEyesVessels", "uEyesBrilliance"] as const;
/** The skin program's samplers, on its units 1 and 2 (`uBase` on 0). */
const SKIN_UNITS: readonly string[] = [SKIN_SCORE, SKIN_CUT];
const EYE_SLOTS = Array.from(
  { length: EYES_MOST }, (_, k) => [`uEyeBox[${k}]`, `uEyeAtlas[${k}]`, `uEyeLinear[${k}]`] as const,
);

/** A drawing program, compiled and linked in `gl`. Throws when a shader doesn't compile or the program doesn't link. */
function makeProgram(gl: WebGL2RenderingContext, fragment: string): WebGLProgram {
  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
    return shader;
  };
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "program");
  return program;
}

/**
 * True when a throwaway canvas gives WebGL2, takes a half-float texture, and compiles and links both drawing programs.
 * The real canvas is never touched: once it has a WebGL2 context it can't fall back to the CPU drawer.
 */
function probeWebgl2(): boolean {
  const probe = document.createElement("canvas");
  const gl = probe.getContext("webgl2");
  if (!gl) return false;
  try {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1, 1, 0, gl.RGBA, gl.HALF_FLOAT, new Uint16Array(4));
    const ok = gl.getError() === gl.NO_ERROR;
    gl.deleteTexture(texture);
    if (ok) {
      gl.deleteProgram(makeProgram(gl, FRAGMENT));
      gl.deleteProgram(makeProgram(gl, SKIN_FRAGMENT));
    }
    return ok;
  } catch (error) {
    console.warn("WebGL2 drawer unavailable:", error);
    return false;
  } finally {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

/** What the skin view shows: the look, the score channel (`skinChannel`) and the sensitivity (0..100). */
export interface SkinView { look: SkinLook; channel: 0 | 1 | 2 | 3; sensitivity: number }

/**
 * One pane of the window mode: its rectangle in the buffer (device pixels, rows from the top), the part of the photo
 * it shows, and whether it is Before (every factor 0, no Show changes).
 */
export type Pane = { x: number; y: number; width: number; height: number; window: Window; before: boolean };

type Stored = { info: Pick<ChangeInfo, "width" | "height" | "channels">; bits: Uint16Array };
type Format = { internal: number; format: number };
type Atlases = { base: Stored; eyeVessels: Stored; eyeBrilliance: Stored };
/**
 * One eye as the shader takes it: its box in photo pixels and its atlas rectangle, both [x, y, w, h], and whether its
 * atlas is read linearly (a reduced eye, scale < 1).
 */
type EyeSlot = { box: [number, number, number, number]; atlas: [number, number, number, number]; linear: boolean };

/** The skin view of the unedited photo `base` (rgb, 0..1), on the CPU; without maps the mask is 0 everywhere. */
function skinPixels(base: Float32Array, maps: { score: Float32Array; cut: Float32Array } | null, view: SkinView): Float32Array {
  const out = new Float32Array(base.length);
  for (let p = 0; p * 3 < base.length; p++) {
    const mask = maps ? skinMaskValue(maps.score[p * 4 + view.channel]!, maps.cut[p]!, view.sensitivity) : 0;
    const pixel = skinViewPixel([base[p * 3]!, base[p * 3 + 1]!, base[p * 3 + 2]!], mask, view.look);
    for (let c = 0; c < 3; c++) out[p * 3 + c] = pixel[c]!;
  }
  return out;
}

/** `f` with every factor 0 (the gate is a threshold, not a factor, and is kept): the Before pane. */
function noFactors(f: Factors): Factors {
  return {
    heal: 0, healGate: f.healGate, even: 0, skinTone: 0, dodgeBurn: 0, volume: 0, fabricColour: 0, fabricCrease: 0,
    eyeVessels: 0, eyeBrilliance: 0,
  };
}

export class RetouchCanvas {
  readonly mode: "webgl2" | "cpu";
  private readonly canvas: HTMLCanvasElement;
  private readonly onCanDraw: (canDraw: boolean) => void;
  private image: HTMLImageElement | null = null;
  private readonly changes = new Map<SlotName, Stored>();
  private last: Factors | null = null;
  private warned = false;
  private warnedAtlases = false;
  private warnedPhoto = false;
  private disposed = false;
  private show: ShowMode | null = null;
  /** The mask as given (a copy), and as it is at the screen copy's size (the same array when the sizes agree). */
  private rawMask: { width: number; height: number; data: Uint8Array } | null = null;
  private mask: Uint8Array | null = null;
  private skinView: SkinView | null = null;
  private skinMaps: { score: Stored; cut: Stored } | null = null;
  /** The eye atlases (kept until clearEyes or a new base), the eyes of the open photo and the photo's full size. */
  private atlases: Atlases | null = null;
  private eyes: readonly EyeFact[] = [];
  private eyeSlots: EyeSlot[] = [];
  private photo: { width: number; height: number } | null = null;
  /** The panes of the last window draw, while the canvas is in window mode. */
  private windowed: { buffer: { width: number; height: number }; panes: readonly Pane[] } | null = null;

  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private skinProgram: WebGLProgram | null = null;
  private textures = new Map<string, WebGLTexture>();
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  private skinUniforms = new Map<string, WebGLUniformLocation | null>();

  private ctx: CanvasRenderingContext2D | null = null;
  private baseFloats: Float32Array | null = null;
  private cpuChanges = new Map<ChangeName, Float32Array>();
  private cpuSkin: { score: Float32Array; cut: Float32Array } | null = null;
  private cpuAtlases: EyeAtlases | null = null;

  /** `onCanDraw` hears when the graphics context is lost (false) and when the picture is back on the canvas (true). */
  constructor(canvas: HTMLCanvasElement, onCanDraw: (canDraw: boolean) => void = () => {}) {
    this.canvas = canvas;
    this.onCanDraw = onCanDraw;
    const gl = probeWebgl2()
      ? canvas.getContext("webgl2", { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false })
      : null;
    if (gl) {
      this.mode = "webgl2";
      this.gl = gl;
      canvas.addEventListener("webglcontextlost", this.onLost);
      canvas.addEventListener("webglcontextrestored", this.onRestored);
      this.build();
    } else {
      this.mode = "cpu";
      this.ctx = canvas.getContext("2d");
    }
  }

  /** Whether a draw puts the photo on the canvas. When it doesn't, the canvas shows nothing: the screen copy has to show. */
  get canDraw(): boolean {
    return this.image !== null && (this.gl ? this.program !== null : this.ctx !== null && this.baseFloats !== null);
  }

  setBase(image: HTMLImageElement): void {
    if (this.disposed) return;
    this.image = image;
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    this.windowed = null; // a new photo leaves window mode: the next draw says which mode
    this.canvas.width = width;
    this.canvas.height = height;
    this.clearChanges();
    this.dropSkinMaps(); // another photo never shows these; the view itself stays
    this.dropEyes();
    this.photo = null;
    this.baseFloats = null;
    this.fitMask();
    if (this.gl) {
      this.uploadBase();
      this.uploadMask();
      this.gl.disable(this.gl.SCISSOR_TEST);
      this.gl.viewport(0, 0, width, height);
    } else {
      const scratch = document.createElement("canvas");
      scratch.width = width;
      scratch.height = height;
      const ctx = scratch.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(image, 0, 0);
      const rgba = ctx.getImageData(0, 0, width, height).data;
      const floats = new Float32Array(width * height * 3);
      for (let p = 0; p < width * height; p++) {
        for (let c = 0; c < 3; c++) floats[p * 3 + c] = rgba[p * 4 + c]! / 255;
      }
      this.baseFloats = floats;
    }
  }

  /**
   * Stores one change picture (float16 data, rows from the top). A picture that doesn't fit the base is ignored. The
   * eye atlases have their own size and go through `setEyeAtlases`: here they are passed over without a word.
   */
  setChange(name: ChangeName, info: ChangeInfo, data: ArrayBuffer): void {
    if (this.disposed || !this.image || isEyeAtlas(name)) return;
    const { naturalWidth: width, naturalHeight: height } = this.image;
    const channels = CHANGE_CHANNELS[name];
    if (
      info.width !== width || info.height !== height || info.channels !== channels ||
      data.byteLength !== width * height * channels * 2
    ) {
      if (!this.warned) {
        this.warned = true;
        console.warn(`Ignoring the ${name} change: it doesn't fit the open photo.`);
      }
      return;
    }
    const bits = new Uint16Array(data); // the bytes as they came: the caller keeps them unchanged
    this.changes.set(name, { info, bits });
    if (this.gl) this.uploadChange(name, { info, bits });
    else this.cpuChanges.set(name, halfToFloat(bits));
  }

  /**
   * Sets the Portrait Volume mask (8-bit, 255 = effect on), or removes it (null: M = 1). A mask whose size isn't the
   * screen copy's is stretched to it (bilinear), now or when the base arrives; it is never refused.
   */
  setMask(mask: { width: number; height: number; data: Uint8Array } | null): void {
    if (this.disposed) return;
    const valid = mask !== null && mask.width > 0 && mask.height > 0 && mask.data.length === mask.width * mask.height;
    this.rawMask = valid ? { width: mask.width, height: mask.height, data: mask.data.slice() } : null;
    this.fitMask();
    this.uploadMask();
  }

  /** Replaces the part `rect` of the mask (screen copy pixels, `data` row by row) while painting: a partial upload. */
  updateMask(rect: { x: number; y: number; width: number; height: number }, data: Uint8Array): void {
    if (this.disposed || !this.image) return;
    const { naturalWidth: width, naturalHeight: height } = this.image;
    const { x, y, width: w, height: h } = rect;
    if (![x, y, w, h].every(Number.isInteger) || w <= 0 || h <= 0 || data.length !== w * h) return;
    if (x < 0 || y < 0 || x + w > width || y + h > height) return;
    if (!this.mask) {
      this.mask = new Uint8Array(width * height).fill(255);
      this.rawMask = { width, height, data: this.mask };
      this.uploadMask();
    } else if (this.rawMask?.data !== this.mask) {
      this.rawMask = { width, height, data: this.mask }; // painting makes the stretched mask the mask
    }
    for (let row = 0; row < h; row++) this.mask.set(data.subarray(row * w, (row + 1) * w), (y + row) * width + x);
    const gl = this.gl;
    const texture = this.textures.get(MASK);
    if (gl && texture && !gl.isContextLost()) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RED, gl.UNSIGNED_BYTE, data);
    }
  }

  /** Show changes: tints where `mode.tool` (all tools when null) changes the photo; null shows the plain After. */
  setShowChanges(mode: ShowMode | null): void {
    if (this.disposed) return;
    this.show = mode;
    this.redraw();
  }

  /**
   * The Skin Mask's maps of the open photo (float16, rows from the top, at the base's size): the four score channels
   * and the cut. They stay until `clearSkinMaps` or a new base; `clearChanges` leaves them. Maps that don't both fit
   * the base are ignored. Draws at once while the skin view is on.
   */
  setSkinMaps(score: ChangeData, cut: ChangeData): void {
    if (this.disposed || !this.image) return;
    const { naturalWidth: width, naturalHeight: height } = this.image;
    const fits = (map: ChangeData, channels: number) =>
      map.width === width && map.height === height && map.channels === channels && map.data.byteLength === width * height * channels * 2;
    if (!fits(score, 4) || !fits(cut, 1)) {
      if (!this.warned) {
        this.warned = true;
        console.warn("Ignoring the skin maps: they don't fit the open photo.");
      }
      return;
    }
    this.skinMaps = {
      score: { info: { width, height, channels: 4 }, bits: new Uint16Array(score.data) },
      cut: { info: { width, height, channels: 1 }, bits: new Uint16Array(cut.data) },
    };
    if (this.gl) this.uploadSkinMaps();
    else this.cpuSkin = { score: halfToFloat(this.skinMaps.score.bits), cut: halfToFloat(this.skinMaps.cut.bits) };
    if (this.skinView) this.redraw();
  }

  clearSkinMaps(): void {
    this.dropSkinMaps();
    if (this.skinView) this.redraw();
  }

  /**
   * The skin view: the unedited photo under the Skin Mask's overlay, or the mask itself, instead of the retouched
   * photo and Show changes; null shows those again. Without maps the mask is 0 everywhere. Draws at once. Ignored while
   * the panes are drawn (Compare and the skin view are never on together).
   */
  setSkinView(view: SkinView | null): void {
    if (this.disposed || this.windowed) return;
    this.skinView = view;
    this.redraw();
  }

  /**
   * The three eye atlases of the open photo (float16 rgb, rows from the top, at their own size): the photo's own pixels
   * in the eye boxes and each eye tool's term at strength 100. All three must have one size and 3 channels, else they
   * are ignored together. They stay until `clearEyes` or a new base, and are read only in window mode.
   */
  setEyeAtlases(base: ChangeData, eyeVessels: ChangeData, eyeBrilliance: ChangeData): void {
    if (this.disposed || !this.image) return;
    const { width, height } = base;
    const fits = (atlas: ChangeData) =>
      Number.isInteger(atlas.width) && Number.isInteger(atlas.height) && atlas.width >= 1 && atlas.height >= 1 &&
      atlas.width === width && atlas.height === height && atlas.channels === 3 && atlas.data.byteLength === width * height * 6;
    if (![base, eyeVessels, eyeBrilliance].every(fits)) {
      if (!this.warnedAtlases) {
        this.warnedAtlases = true;
        console.warn("Ignoring the eye atlases: they don't share one size of 3 channels.");
      }
      return;
    }
    const stored = (atlas: ChangeData): Stored => ({ info: { width, height, channels: 3 }, bits: new Uint16Array(atlas.data) });
    this.atlases = { base: stored(base), eyeVessels: stored(eyeVessels), eyeBrilliance: stored(eyeBrilliance) };
    if (this.gl) this.uploadAtlases();
    else {
      this.cpuAtlases = {
        width, height, base: halfToFloat(this.atlases.base.bits), eyeVessels: halfToFloat(this.atlases.eyeVessels.bits),
        eyeBrilliance: halfToFloat(this.atlases.eyeBrilliance.bits),
      };
    }
    if (this.windowed) this.redraw();
  }

  /**
   * The open photo's eyes (at most EYES_MOST are used) and the photo's full size, which window mode maps the panes
   * with. Their boxes are used only with the atlases.
   */
  setEyes(eyes: readonly EyeFact[], photo: { width: number; height: number }): void {
    if (this.disposed) return;
    this.eyes = eyes.slice(0, EYES_MOST);
    this.photo = { width: photo.width, height: photo.height };
    this.eyeSlots = this.eyes.map((eye) => ({ box: boxPixels(eye, this.photo!), atlas: [...eye.atlas], linear: eye.scale < 1 }));
    if (this.windowed) this.redraw();
  }

  /** Drops the eye atlases and the eyes (the photo's size stays). */
  clearEyes(): void {
    this.dropEyes();
    if (this.windowed) this.redraw();
  }

  clearChanges(): void {
    this.changes.clear();
    this.cpuChanges.clear();
    if (this.gl) {
      for (const name of NAMES) this.deleteTexture(SLOTS[name].sampler);
    }
  }

  /** Copy mode: the screen copy with the changes, at its own size. After window draws it puts that size back first. */
  draw(f: Factors): void {
    this.last = f;
    if (this.disposed || !this.image) return;
    if (this.windowed) this.leaveWindow();
    const { naturalWidth: width, naturalHeight: height } = this.image;
    const gl = this.gl;
    if (gl) {
      if (gl.isContextLost() || !this.program || !this.skinProgram) return;
      if (this.skinView) {
        this.drawSkin(gl, this.skinView);
        return;
      }
      gl.useProgram(this.program);
      this.setTerms(gl, f, 0, this.show);
      gl.uniform1i(this.uniforms.get("uEyeCount") ?? null, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else if (this.ctx && this.baseFloats) {
      const changes: Partial<Record<ChangeName, Float32Array>> = Object.fromEntries(this.cpuChanges);
      const size = { width, height };
      const mask = this.mask ?? undefined;
      let rgb: Float32Array;
      if (this.skinView) {
        rgb = skinPixels(this.baseFloats, this.cpuSkin, this.skinView);
      } else {
        rgb = combinePixels(this.baseFloats, size, changes, f, mask);
        if (this.show) rgb = showPixels(rgb, size, changes, f, mask, this.show);
      }
      const image = this.ctx.createImageData(width, height);
      for (let p = 0; p < width * height; p++) {
        for (let c = 0; c < 3; c++) image.data[p * 4 + c] = Math.round(rgb[p * 3 + c]! * 255);
        image.data[p * 4 + 3] = 255;
      }
      this.ctx.putImageData(image, 0, 0);
    }
  }

  /**
   * Window mode (Compare): sizes the canvas to `buffer` (device pixels), clears it transparent and draws each pane in
   * its rectangle, Before with every factor 0 and no Show changes. Inside the eye boxes the atlases are read at full
   * resolution (when there are atlases and eyes). The panes are kept: redraws draw them again until a copy-mode
   * `draw`, or a new base, leaves window mode.
   */
  drawPanes(f: Factors, buffer: { width: number; height: number }, panes: readonly Pane[]): void {
    this.last = f;
    if (this.disposed || !this.image) return;
    this.windowed = { buffer: { width: buffer.width, height: buffer.height }, panes };
    if (this.canvas.width !== buffer.width) this.canvas.width = buffer.width;
    if (this.canvas.height !== buffer.height) this.canvas.height = buffer.height;
    const screen = { width: this.image.naturalWidth, height: this.image.naturalHeight };
    const photo = this.photo ?? screen; // without setEyes the photo is taken to be the screen copy's size
    if (!this.photo && !this.warnedPhoto) {
      this.warnedPhoto = true;
      console.warn("Drawing the panes without the photo size (setEyes): the screen copy's size stands in for it.");
    }
    const gl = this.gl;
    if (gl) {
      if (gl.isContextLost() || !this.program) return;
      gl.disable(gl.SCISSOR_TEST); // the clear (which the viewport doesn't limit) takes the whole buffer
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST);
      gl.useProgram(this.program);
      const loc = (name: string) => this.uniforms.get(name) ?? null;
      const eyes = this.atlases ? this.eyeSlots : [];
      for (const pane of panes) {
        const bottom = buffer.height - pane.y - pane.height;
        gl.viewport(pane.x, bottom, pane.width, pane.height);
        gl.scissor(pane.x, bottom, pane.width, pane.height);
        this.setTerms(gl, pane.before ? noFactors(f) : f, 1, null);
        gl.uniform1i(loc("uEyeCount"), eyes.length);
        gl.uniform4f(loc("uPane"), pane.x, pane.y, pane.width, pane.height);
        gl.uniform4f(loc("uWindow"), pane.window.x, pane.window.y, pane.window.step, 0);
        gl.uniform1i(loc("uBufferHeight"), buffer.height);
        gl.uniform2i(loc("uScreen"), screen.width, screen.height);
        gl.uniform2f(loc("uPhoto"), photo.width, photo.height);
        gl.uniform1f(loc("uFeather"), FEATHER_PX);
        eyes.forEach(({ box, atlas, linear }, k) => {
          const [boxName, atlasName, linearName] = EYE_SLOTS[k]!;
          gl.uniform4f(loc(boxName), box[0], box[1], box[2], box[3]);
          gl.uniform4f(loc(atlasName), atlas[0], atlas[1], atlas[2], atlas[3]);
          gl.uniform1i(loc(linearName), linear ? 1 : 0);
        });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.SCISSOR_TEST);
    } else if (this.ctx && this.baseFloats) {
      this.ctx.clearRect(0, 0, buffer.width, buffer.height);
      const changes: Partial<Record<ChangeName, Float32Array>> = Object.fromEntries(this.cpuChanges);
      const mask = this.mask ?? undefined;
      for (const pane of panes) {
        const { window } = pane;
        const rgba = windowPixels(
          this.baseFloats, screen, photo, changes, pane.before ? noFactors(f) : f, mask, this.cpuAtlases, this.eyes, window,
        );
        const image = this.ctx.createImageData(window.width, window.height);
        for (let i = 0; i < rgba.length; i++) image.data[i] = Math.round(rgba[i]! * 255);
        this.ctx.putImageData(image, pane.x, pane.y);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onRestored);
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      for (const texture of this.textures.values()) gl.deleteTexture(texture);
      if (this.program) gl.deleteProgram(this.program);
      if (this.skinProgram) gl.deleteProgram(this.skinProgram);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    this.textures.clear();
    this.changes.clear();
    this.cpuChanges.clear();
    this.skinMaps = null;
    this.cpuSkin = null;
    this.atlases = null;
    this.cpuAtlases = null;
    this.windowed = null;
    this.baseFloats = null;
    this.rawMask = null;
    this.mask = null;
    this.image = null;
    this.gl = null;
    this.ctx = null;
  }

  private readonly onLost = (event: Event): void => {
    event.preventDefault();
    this.program = null;
    this.skinProgram = null;
    this.textures.clear();
    this.uniforms.clear();
    this.skinUniforms.clear();
    this.onCanDraw(false);
  };

  private readonly onRestored = (): void => {
    if (this.disposed) return;
    try {
      this.build();
    } catch (error) {
      // Nothing is drawn until the context comes back again; the screen copy shows.
      console.error("The retouched view could not start again:", error);
      return;
    }
    if (this.image) {
      this.uploadBase();
      this.uploadMask();
      for (const [name, stored] of this.changes) this.uploadChange(name, stored);
      this.uploadSkinMaps();
      this.uploadAtlases();
      this.gl?.viewport(0, 0, this.image.naturalWidth, this.image.naturalHeight);
    }
    this.redraw();
    this.onCanDraw(this.canDraw);
  };

  /** Draws again with the factors of the last draw, if there was one: the panes in window mode, else the copy. */
  private redraw(): void {
    if (!this.last) return;
    if (this.windowed) this.drawPanes(this.last, this.windowed.buffer, this.windowed.panes);
    else this.draw(this.last);
  }

  /** Back to copy mode: the canvas at the screen copy's size, the whole of it drawn. */
  private leaveWindow(): void {
    this.windowed = null;
    if (!this.image) return;
    const { naturalWidth: width, naturalHeight: height } = this.image;
    this.canvas.width = width;
    this.canvas.height = height;
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, width, height);
    }
  }

  /** Binds units 0–14 and sets the main program's uniforms that both modes share (uEyeCount comes next). */
  private setTerms(gl: WebGL2RenderingContext, f: Factors, mode: 0 | 1, show: ShowMode | null): void {
    const bind = (sampler: string, unit: number) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.get(sampler) ?? this.textures.get("none")!);
      gl.uniform1i(this.uniforms.get(sampler) ?? null, unit);
    };
    [...UNITS, ...ATLAS_UNITS].forEach(bind);
    const loc = (name: string) => this.uniforms.get(name) ?? null;
    gl.uniform1i(loc("uHeight"), this.image!.naturalHeight);
    gl.uniform1i(loc("uMode"), mode);
    gl.uniform1f(loc("uGate"), f.healGate);
    gl.uniform1f(loc("uFabricColourF"), f.fabricColour);
    gl.uniform1f(loc("uFabricCreaseF"), f.fabricCrease);
    gl.uniform1i(loc("uHasMask"), this.textures.has(MASK) ? 1 : 0);
    gl.uniform1i(loc("uShow"), show ? 1 : 0);
    gl.uniform1i(loc("uTool"), show?.tool ? TOOL_ORDER.indexOf(show.tool) : -1);
    gl.uniform1i(loc("uBrush"), show?.brush ? 1 : 0);
    for (const name of NAMES) {
      const slot = SLOTS[name];
      gl.uniform1i(loc(slot.has), this.textures.has(slot.sampler) ? 1 : 0);
      if (slot.factor) gl.uniform1f(loc(slot.factor), f[name as keyof Factors]);
    }
  }

  /** The skin view with the skin program: uBase on unit 0, the score and the cut on 1 and 2 (the stand-in when absent). */
  private drawSkin(gl: WebGL2RenderingContext, view: SkinView): void {
    gl.useProgram(this.skinProgram);
    const loc = (name: string) => this.skinUniforms.get(name) ?? null;
    ["uBase", ...SKIN_UNITS].forEach((sampler, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.get(sampler) ?? this.textures.get("none")!);
      gl.uniform1i(loc(sampler), unit);
    });
    gl.uniform1i(loc("uHeight"), this.image!.naturalHeight);
    gl.uniform1i(loc("uSkinView"), view.look === "overlay" ? 1 : 2);
    gl.uniform1i(loc("uHasSkinMaps"), this.textures.has(SKIN_SCORE) ? 1 : 0);
    gl.uniform1i(loc("uSkinChannel"), view.channel);
    gl.uniform1f(loc("uSkinSens"), view.sensitivity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private build(): void {
    const gl = this.gl;
    if (!gl) return;
    const program = makeProgram(gl, FRAGMENT);
    const skinProgram = makeProgram(gl, SKIN_FRAGMENT);
    this.program = program;
    this.skinProgram = skinProgram;
    this.uniforms.clear();
    const names = [
      ...UNITS, ...ATLAS_UNITS, "uHeight", "uMode", "uGate", "uFabricColourF", "uFabricCreaseF", "uHasMask", "uShow", "uTool",
      "uBrush", "uEyeCount", "uPane", "uWindow", "uBufferHeight", "uScreen", "uPhoto", "uFeather", ...EYE_SLOTS.flat(),
      ...NAMES.flatMap((name) => [SLOTS[name].has, ...(SLOTS[name].factor ? [SLOTS[name].factor!] : [])]),
    ];
    for (const name of names) this.uniforms.set(name, gl.getUniformLocation(program, name));
    this.skinUniforms.clear();
    for (const name of ["uBase", ...SKIN_UNITS, "uHeight", "uSkinView", "uSkinChannel", "uSkinSens", "uHasSkinMaps"]) {
      this.skinUniforms.set(name, gl.getUniformLocation(skinProgram, name));
    }
    // A 1x1 stand-in for every picture that is missing, so each sampler of either program always has a texture.
    this.textures.clear();
    this.textures.set("none", this.makeTexture(1, 1, { internal: gl.R16F, format: gl.RED }, new Uint16Array(1)));
  }

  private makeTexture(
    width: number, height: number, format: Format, data: Uint16Array | null,
    image?: HTMLImageElement,
  ): WebGLTexture {
    const gl = this.gl!;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (image) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, format.internal, width, height, 0, format.format, gl.HALF_FLOAT, data);
    }
    return texture;
  }

  private deleteTexture(key: string): void {
    const texture = this.textures.get(key);
    if (texture && this.gl) this.gl.deleteTexture(texture);
    this.textures.delete(key);
  }

  /** The stored mask at the screen copy's size (the stretched copy when the sizes differ). */
  private fitMask(): void {
    const raw = this.rawMask;
    if (!raw || !this.image) {
      this.mask = null;
      return;
    }
    this.mask = stretchMask(raw, this.image.naturalWidth, this.image.naturalHeight);
  }

  /** Uploads the whole mask as an R8 texture; no mask (or no base yet) leaves no texture, so M = 1. */
  private uploadMask(): void {
    const gl = this.gl;
    if (!gl || !this.image) return;
    this.deleteTexture(MASK);
    if (!this.mask) return;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.image.naturalWidth, this.image.naturalHeight, 0, gl.RED, gl.UNSIGNED_BYTE, this.mask);
    this.textures.set(MASK, texture);
  }

  private uploadBase(): void {
    if (!this.gl || !this.image) return;
    this.deleteTexture("uBase");
    this.textures.set("uBase", this.makeTexture(0, 0, { internal: 0, format: 0 }, null, this.image));
  }

  private dropSkinMaps(): void {
    this.skinMaps = null;
    this.cpuSkin = null;
    for (const key of SKIN_UNITS) this.deleteTexture(key);
  }

  private uploadSkinMaps(): void {
    if (!this.skinMaps) return;
    this.uploadHalf(SKIN_SCORE, this.skinMaps.score);
    this.uploadHalf(SKIN_CUT, this.skinMaps.cut);
  }

  private dropEyes(): void {
    this.atlases = null;
    this.cpuAtlases = null;
    this.eyes = [];
    this.eyeSlots = [];
    for (const key of ATLAS_UNITS) this.deleteTexture(key);
  }

  private uploadAtlases(): void {
    if (!this.atlases) return;
    this.uploadHalf("uEyesBase", this.atlases.base);
    this.uploadHalf("uEyesVessels", this.atlases.eyeVessels);
    this.uploadHalf("uEyesBrilliance", this.atlases.eyeBrilliance);
  }

  private uploadChange(name: SlotName, stored: Stored): void {
    this.uploadHalf(SLOTS[name].sampler, stored);
  }

  private uploadHalf(key: string, { info, bits }: Stored): void {
    const gl = this.gl;
    if (!gl) return;
    const formats: Record<1 | 3 | 4, Format> = {
      1: { internal: gl.R16F, format: gl.RED },
      3: { internal: gl.RGB16F, format: gl.RGB },
      4: { internal: gl.RGBA16F, format: gl.RGBA },
    };
    this.deleteTexture(key);
    this.textures.set(key, this.makeTexture(info.width, info.height, formats[info.channels], bits));
  }
}
