import type { RetouchBundle, RetouchLayer } from "./bundle.ts";
import { buildFragmentShader, isGlslName, sliderUniform, textureUniform, VERTEX_SHADER } from "./glsl.ts";
import { toImageData, toUnitSliders } from "./image-data.ts";
import type { RendererOptions, RetouchRenderer, ViewFrame } from "./renderer.ts";
import type { RetouchToolDef } from "./tools/types.ts";
import { COMPARE_CODE, EYE_SLOTS, frameSize, photoOf, snapView, VIEW_FRAGMENT_SHADER, viewEyes } from "./view-glsl.ts";

/**
 * Texture formats. Layers are decoded to Float32Array whose values are exact float16 values, so they are
 * uploaded with type FLOAT into 16F internal formats (a WebGL2-legal pairing; the driver narrows to half
 * losslessly). RGB16F is valid for sampling in WebGL2 (it is only not colour-renderable), and rows of
 * 3 floats are 4-byte aligned, so 3-channel layers use RGB16F; UNPACK_ALIGNMENT is set to 1 regardless.
 * Pass 1's layers use NEAREST + CLAMP_TO_EDGE and are read with texelFetch, so there is no filtering; the view
 * pass's textures (pass 1's RGBA8 targets and the 16F eye atlases) use LINEAR.
 */
function textureFormat(gl: WebGL2RenderingContext, channels: number): { internal: number; format: number } | null {
  switch (channels) {
    case 1:
      return { internal: gl.R16F, format: gl.RED };
    case 2:
      return { internal: gl.RG16F, format: gl.RG };
    case 3:
      return { internal: gl.RGB16F, format: gl.RGB };
    case 4:
      return { internal: gl.RGBA16F, format: gl.RGBA };
    default:
      return null;
  }
}

type Internals = {
  /** Draws `sliders` (0..1) into pass 1's composite texture and leaves its framebuffer bound for reading. */
  drawComposite(unitSliders: Record<string, number>): void;
  gl: WebGL2RenderingContext;
};

/** Live renderers by canvas, for the compareWithCpu dev helper. */
const internalsByCanvas = new WeakMap<HTMLCanvasElement, Internals>();

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    if (process.env.NODE_ENV !== "production") console.warn("Retouch shader failed to compile:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vertex: WebGLShader, fragment: WebGLShader): WebGLProgram | null {
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (process.env.NODE_ENV !== "production") console.warn("Retouch program failed to link:", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

/** View pass texture units. */
const UNIT_COMPOSITE = 0;
const UNIT_BEFORE = 1;
const UNIT_EYES_BASE = 2;
const UNIT_EYES_TERM = 3;
const VIEW_UNITS = 4;

/**
 * Returns null when WebGL2 is unavailable or setup fails (the caller falls back to the CPU renderer).
 *
 * Two passes. Pass 1 is the tool's program, drawn at the bundle's size into two RGBA8 textures: `composite`
 * (redrawn when the sliders change) and `before` (the base layer, drawn once). Pass 2 is VIEW_FRAGMENT_SHADER on
 * the canvas: zoom, pan, one or two panes, and the eyes from the full-resolution atlases. Nothing is drawn until
 * the first setView.
 */
export function createWebglRenderer(
  canvas: HTMLCanvasElement,
  bundle: RetouchBundle,
  tool: RetouchToolDef,
  options: RendererOptions = {},
): RetouchRenderer | null {
  const eyes = viewEyes(bundle, tool);
  if (!tool.fragment || !bundle.layers.has("base")) return null;
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;

  const layers = [...bundle.layers.entries()].filter(([name]) => isGlslName(name));
  const textures: WebGLTexture[] = [];
  const shaders: WebGLShader[] = [];
  const programs: WebGLProgram[] = [];
  let vao: WebGLVertexArrayObject | null = null;
  let framebuffer: WebGLFramebuffer | null = null;

  const release = () => {
    for (const texture of textures) gl.deleteTexture(texture);
    for (const shader of shaders) gl.deleteShader(shader);
    for (const program of programs) gl.deleteProgram(program);
    if (vao) gl.deleteVertexArray(vao);
    if (framebuffer) gl.deleteFramebuffer(framebuffer);
    textures.length = 0;
    shaders.length = 0;
    programs.length = 0;
    vao = null;
    framebuffer = null;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };

  const fail = () => {
    release();
    return null;
  };

  if (layers.length > gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS)) return fail();

  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  if (!vertex) return fail();
  shaders.push(vertex);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, buildFragmentShader(tool, layers.map(([name]) => name)));
  if (!fragment) return fail();
  shaders.push(fragment);
  const program = link(gl, vertex, fragment);
  if (!program) return fail();
  programs.push(program);
  const viewFragment = compile(gl, gl.FRAGMENT_SHADER, VIEW_FRAGMENT_SHADER);
  if (!viewFragment) return fail();
  shaders.push(viewFragment);
  const viewProgram = link(gl, vertex, viewFragment);
  if (!viewProgram) return fail();
  programs.push(viewProgram);

  vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);

  // Pass 1: the layers, NEAREST, read with texelFetch.
  gl.useProgram(program);
  const layerTextures: WebGLTexture[] = [];
  for (let unit = 0; unit < layers.length; unit += 1) {
    const [name, layer] = layers[unit];
    const texture = upload(gl, unit, layer, textures, gl.NEAREST);
    if (!texture) return fail();
    layerTextures.push(texture);
    gl.uniform1i(gl.getUniformLocation(program, textureUniform(name)), unit);
  }
  const sliderKeys = Array.from(new Set([...tool.sliderKeys, "sharpen"])).filter(isGlslName);
  const sliderLocations = new Map(sliderKeys.map((key) => [key, gl.getUniformLocation(program, sliderUniform(key))]));
  const originalLocation = gl.getUniformLocation(program, "u_original");
  gl.uniform1i(gl.getUniformLocation(program, "u_height"), bundle.height);

  // Pass 1's targets: RGBA8 at the bundle's size, LINEAR so the view pass can scale them.
  const target = (unit: number): WebGLTexture | null => {
    const texture = gl.createTexture();
    if (!texture) return null;
    textures.push(texture);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    setSampling(gl, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, bundle.width, bundle.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return texture;
  };
  const compositeTexture = target(UNIT_COMPOSITE);
  const beforeTexture = target(UNIT_BEFORE);
  if (!compositeTexture || !beforeTexture) return fail();
  framebuffer = gl.createFramebuffer();
  if (!framebuffer) return fail();
  const fbo = framebuffer;

  // The atlases: 16F, LINEAR (filterable in WebGL2), uploaded top-down. Without eyes a 1 × 1 zero texture.
  const eyesBaseLayer = eyes ? bundle.layers.get("eyesBase") : undefined;
  const eyesTermLayer = eyes ? bundle.layers.get(eyes.term) : undefined;
  let eyesBaseTexture: WebGLTexture | null;
  let eyesTermTexture: WebGLTexture | null;
  if (eyes && eyesBaseLayer && eyesTermLayer) {
    eyesBaseTexture = upload(gl, UNIT_EYES_BASE, eyesBaseLayer, textures, gl.LINEAR);
    eyesTermTexture = upload(gl, UNIT_EYES_TERM, eyesTermLayer, textures, gl.LINEAR);
  } else {
    eyesBaseTexture = eyesTermTexture = gl.createTexture();
    if (eyesBaseTexture) {
      textures.push(eyesBaseTexture);
      gl.activeTexture(gl.TEXTURE0 + UNIT_EYES_BASE);
      gl.bindTexture(gl.TEXTURE_2D, eyesBaseTexture);
      setSampling(gl, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
  }
  if (!eyesBaseTexture || !eyesTermTexture) return fail();

  // Pass 2's constant uniforms.
  gl.useProgram(viewProgram);
  const viewLocation = (name: string) => gl.getUniformLocation(viewProgram, name);
  gl.uniform1i(viewLocation("t_composite"), UNIT_COMPOSITE);
  gl.uniform1i(viewLocation("t_before"), UNIT_BEFORE);
  gl.uniform1i(viewLocation("t_eyesBase"), UNIT_EYES_BASE);
  gl.uniform1i(viewLocation("t_eyesTerm"), UNIT_EYES_TERM);
  const photo = photoOf(bundle);
  gl.uniform2f(viewLocation("u_photo"), photo.width, photo.height);
  gl.uniform2f(viewLocation("u_atlas"), eyes ? eyes.atlas.width : 1, eyes ? eyes.atlas.height : 1);
  gl.uniform1i(viewLocation("u_eyeCount"), eyes ? eyes.list.length : 0);
  if (eyes) {
    const boxes = new Float32Array(EYE_SLOTS * 4);
    const atlases = new Float32Array(EYE_SLOTS * 4);
    eyes.list.forEach(({ box, atlas }, i) => {
      boxes.set([box.x0, box.y0, box.x1, box.y1], i * 4);
      atlases.set(atlas, i * 4);
    });
    gl.uniform4fv(viewLocation("u_eyeBox"), boxes);
    gl.uniform4fv(viewLocation("u_eyeAtlas"), atlases);
  }
  const canvasLocation = viewLocation("u_canvas");
  const paneLocation = viewLocation("u_pane");
  const viewStateLocation = viewLocation("u_view");
  const compareLocation = viewLocation("u_compare");
  const viewOriginalLocation = viewLocation("u_original");
  const strengthLocation = viewLocation("u_strength");

  gl.disable(gl.BLEND);
  gl.disable(gl.DITHER);

  /** Draws pass 1 into `texture`; leaves the framebuffer bound. */
  const drawPass1 = (texture: WebGLTexture, unitSliders: Record<string, number>, original: boolean) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    // No pass 1 target may stay bound to a unit while it is drawn into.
    for (let unit = 0; unit < VIEW_UNITS; unit += 1) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
    layerTextures.forEach((layerTexture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, layerTexture);
    });
    gl.useProgram(program);
    for (const [key, location] of sliderLocations) gl.uniform1f(location, unitSliders[key] ?? 0);
    gl.uniform1i(originalLocation, original ? 1 : 0);
    gl.viewport(0, 0, bundle.width, bundle.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  // Check the framebuffer with each target, and draw the Before texture once: it does not depend on the sliders.
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  for (const texture of [compositeTexture, beforeTexture]) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return fail();
  }
  drawPass1(beforeTexture, toUnitSliders({}, tool.sliderKeys), true);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (gl.getError() !== gl.NO_ERROR) return fail();

  let sliders = toUnitSliders({}, tool.sliderKeys);
  let compositeDirty = true;
  let original = false;
  let view: ViewFrame | null = null;
  let frame: number | null = null;
  let disposed = false;

  const drawView = (current: ViewFrame) => {
    const size = frameSize(current);
    const snapped = snapView(current.view, current.dpr);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(viewProgram);
    const bound: [number, WebGLTexture][] = [
      [UNIT_COMPOSITE, compositeTexture],
      [UNIT_BEFORE, beforeTexture],
      [UNIT_EYES_BASE, eyesBaseTexture],
      [UNIT_EYES_TERM, eyesTermTexture],
    ];
    for (const [unit, texture] of bound) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }
    gl.uniform2f(canvasLocation, size.canvas.width, size.canvas.height);
    gl.uniform2f(paneLocation, size.pane.width, size.pane.height);
    gl.uniform3f(viewStateLocation, snapped.scale * current.dpr, snapped.x, snapped.y);
    gl.uniform1i(compareLocation, COMPARE_CODE[current.compare]);
    gl.uniform1i(viewOriginalLocation, original ? 1 : 0);
    gl.uniform1f(strengthLocation, eyes ? (sliders[eyes.slider] ?? 0) : 0);
    gl.viewport(0, 0, size.canvas.width, size.canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const drawNow = () => {
    if (gl.isContextLost() || !view) return;
    if (compositeDirty) {
      drawPass1(compositeTexture, sliders, false);
      compositeDirty = false;
    }
    drawView(view);
  };

  const schedule = () => {
    if (disposed || frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      drawNow();
    });
  };

  /** The browser may drop the context (GPU reset, too many contexts). Report it so the caller can remount. */
  const onContextLost = (event: Event) => {
    event.preventDefault();
    if (disposed) return;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    options.onError?.(new Error("The WebGL context was lost."));
  };
  canvas.addEventListener("webglcontextlost", onContextLost);

  internalsByCanvas.set(canvas, {
    drawComposite(unitSliders) {
      drawPass1(compositeTexture, unitSliders, false);
      // The composite now holds these sliders; the next frame redraws the renderer's own.
      compositeDirty = true;
      schedule();
    },
    gl,
  });

  return {
    render(next) {
      sliders = toUnitSliders(next, tool.sliderKeys);
      compositeDirty = true;
      schedule();
    },
    showOriginal(on) {
      original = on;
      schedule();
    },
    setView(next) {
      view = next;
      const { canvas: size } = frameSize(next);
      // Setting a canvas dimension clears it, even to the same value, so only on a change.
      if (canvas.width !== size.width) canvas.width = size.width;
      if (canvas.height !== size.height) canvas.height = size.height;
      schedule();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      canvas.removeEventListener("webglcontextlost", onContextLost);
      if (internalsByCanvas.get(canvas)?.gl === gl) internalsByCanvas.delete(canvas);
      release();
    },
  };
}

function setSampling(gl: WebGL2RenderingContext, filter: number): void {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function upload(
  gl: WebGL2RenderingContext,
  unit: number,
  layer: RetouchLayer,
  textures: WebGLTexture[],
  filter: number,
): WebGLTexture | null {
  const format = textureFormat(gl, layer.channels);
  if (!format || layer.data.length !== layer.width * layer.height * layer.channels) return null;
  const texture = gl.createTexture();
  if (!texture) return null;
  textures.push(texture);
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  setSampling(gl, filter);
  gl.texImage2D(gl.TEXTURE_2D, 0, format.internal, layer.width, layer.height, 0, format.format, gl.FLOAT, layer.data);
  return texture;
}

/**
 * Dev helper for the manual smoke test: draws `sliders` (0..100) synchronously into pass 1's composite texture
 * (at the bundle's size, so this stays a 1:1 check) of a canvas that has a live WebGL renderer, reads the pixels back, and returns the maximum absolute channel difference, in 8-bit levels (0..255),
 * against `tool.compositeCpu` converted with toImageData. Returns NaN if the canvas has no live WebGL renderer.
 * The next frame redraws the composite with the renderer's own sliders.
 */
export function compareWithCpu(
  canvas: HTMLCanvasElement,
  bundle: RetouchBundle,
  tool: RetouchToolDef,
  sliders: Record<string, number>,
): number {
  const internals = internalsByCanvas.get(canvas);
  if (!internals || internals.gl.isContextLost()) return Number.NaN;
  const { gl, drawComposite } = internals;
  const { width, height } = bundle;
  const unitSliders = toUnitSliders(sliders, tool.sliderKeys);

  drawComposite(unitSliders);
  const gpu = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, gpu);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const out = new Float32Array(width * height * 3);
  tool.compositeCpu(bundle, unitSliders, out);
  const cpu = toImageData(out, width, height);

  let max = 0;
  for (let y = 0; y < height; y += 1) {
    const gpuRow = (height - 1 - y) * width * 4; // readPixels rows are bottom-up.
    const cpuRow = y * width * 4;
    for (let i = 0; i < width * 4; i += 1) {
      if ((i & 3) === 3) continue;
      max = Math.max(max, Math.abs(gpu[gpuRow + i] - cpu[cpuRow + i]));
    }
  }
  return max;
}
