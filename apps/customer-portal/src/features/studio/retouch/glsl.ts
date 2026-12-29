import type { RetouchToolDef } from "./tools/types.ts";

/**
 * Shared GLSL ES 3.00 for the retouch renderer. Pure strings: no DOM or WebGL here.
 *
 * Naming contract between this prelude and each tool's `fragment`:
 * - Layer `<name>` is bound to `uniform highp sampler2D t_<name>` (only layers present in the bundle are declared,
 *   and `HAS_<name>` is #defined for each). Fetch with `fetch1(t_x, p)` (channel 0) or `fetch3(t_x, p)` (RGB).
 * - Slider `<key>` is `uniform float u_<key>`, already converted to 0..1.
 * - The tool's `fragment` defines `vec3 composite(ivec2 p)`, the composite *before* the finish pass,
 *   where `p` is the pixel in image coordinates (row 0 = top), the same indexing as the CPU layers.
 */

export const VERTEX_SHADER = `#version 300 es
void main() {
  // Full-screen triangle from gl_VertexID; no vertex buffers.
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9]*$/;

export function isGlslName(name: string): boolean {
  return IDENTIFIER.test(name);
}

export function textureUniform(layer: string): string {
  return `t_${layer}`;
}

export function sliderUniform(key: string): string {
  return `u_${key}`;
}

/** Builds the full fragment shader: prelude + the tool's `composite` + finish pass + main. */
export function buildFragmentShader(tool: Pick<RetouchToolDef, "sliderKeys" | "fragment">, layerNames: string[]): string {
  const layers = layerNames.filter(isGlslName);
  const sliders = Array.from(new Set([...tool.sliderKeys, "sharpen"])).filter(isGlslName);
  return `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

${layers.map((name) => `#define HAS_${name} 1\nuniform highp sampler2D ${textureUniform(name)};`).join("\n")}
${sliders.map((key) => `uniform float ${sliderUniform(key)};`).join("\n")}
uniform int u_height;
uniform bool u_original;

out vec4 fragColor;

float luma(vec3 c) { return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b; }
float fetch1(highp sampler2D layer, ivec2 p) { return texelFetch(layer, p, 0).r; }
vec3 fetch3(highp sampler2D layer, ivec2 p) { return texelFetch(layer, p, 0).rgb; }

// M = skinMask, 0 where the bundle has no skinMask (finish.ts: mask ? 1 - 0.7 * mask[p] : 1).
float skinMaskOrZero(ivec2 p) {
#ifdef HAS_skinMask
  return fetch1(${textureUniform("skinMask")}, p);
#else
  return 0.0;
#endif
}

${tool.fragment}

// Finish pass, mirroring finish.ts applyFinish(): out += sharpen * sharpenBand * (1 - 0.7 M); clamp to [0, 1].
// A missing sharpenBand contributes 0.
vec3 finish(vec3 value, ivec2 p) {
#ifdef HAS_sharpenBand
  float weight = 1.0 - 0.7 * skinMaskOrZero(p);
  value += ${sliderUniform("sharpen")} * fetch3(${textureUniform("sharpenBand")}, p) * weight;
#endif
  return clamp(value, 0.0, 1.0);
}

void main() {
  // The default framebuffer's row 0 is the bottom; layers store row 0 at the top.
  ivec2 p = ivec2(int(gl_FragCoord.x), u_height - 1 - int(gl_FragCoord.y));
  vec3 value = u_original ? clamp(fetch3(${textureUniform("base")}, p), 0.0, 1.0) : finish(composite(p), p);
  fragColor = vec4(value, 1.0);
}
`;
}
