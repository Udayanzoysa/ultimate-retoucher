import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RetouchCanvas } from "../src/renderer/retouch-canvas.ts";
import type { ChangeData } from "../src/shared/contract.ts";
import type { EyeFact } from "../src/shared/eyes.ts";
import { combinePixels, halfToFloat, windowPixels } from "../src/shared/retouch-formula.ts";
import { CHANGE_CHANNELS, DEFAULT_RETOUCH, factors, type ChangeName, type Factors } from "../src/shared/retouch.ts";
import { SKIN_LUMA, SKIN_SOFTNESS, skinMaskValue, skinViewPixel, type SkinLook } from "../src/shared/skin-mask.ts";

/**
 * The probe says why WebGL2 can't be used (console.warn "WebGL2 drawer unavailable:"); many tests force that on
 * purpose to get the CPU drawer, so those warnings are kept here instead of printed. So is drawPanes' one-time
 * "no photo size" warning, which some window-mode tests cause on purpose (its own test listens for it itself).
 */
const probeWarnings: unknown[][] = [];
const photoWarnings: unknown[][] = [];
const printWarning = console.warn;
console.warn = (...args: unknown[]) => {
  if (args[0] === "WebGL2 drawer unavailable:") probeWarnings.push(args);
  else if (String(args[0]).startsWith("Drawing the panes without the photo size")) photoWarnings.push(args);
  else printWarning(...args);
};

type Switches = { compiles: boolean; links: boolean };
type Upload = { args: unknown[]; sub?: boolean };
/** A texture of the fake context: `upload` is what texImage2D put into it. */
type Texture = { upload?: unknown[]; deleted?: boolean };
/** What the fake context was told: shader sources, uniforms by name, the texture bound to each unit, and draws. */
type Told = {
  sources: string[]; uniforms: [string, number | number[]][]; units: Map<number, Texture | null>; bound: [number, Texture | null][];
  draws: number; viewports: number[][]; scissors: number[][];
  /** How many uniforms had been set at each draw, so one draw's uniforms are `uniforms.slice(cuts[k - 1], cuts[k])`. */
  cuts: number[];
};
const told = (): Told => ({ sources: [], uniforms: [], units: new Map(), bound: [], draws: 0, viewports: [], scissors: [], cuts: [] });

/**
 * A WebGL2 context that draws nothing. `switches` decide whether its shaders compile and its programs link; every
 * other call does nothing (create* calls give a new object), and every upper-case name is a constant.
 */
function fakeGl(switches: Switches, uploads: Upload[], t: Told = told()): WebGL2RenderingContext {
  let unit = 0;
  const uniform = (location: { name: string } | null, value: number) => {
    if (location) t.uniforms.push([location.name, value]);
  };
  const vector = (location: { name: string } | null, ...values: unknown[]) => {
    if (!location) return;
    t.uniforms.push([location.name, values.length === 1 ? Array.from(values[0] as ArrayLike<number>) : (values as number[])]);
  };
  const own: Record<string, unknown> = {
    TEXTURE0: 0x84c0, HALF_FLOAT: 0x140b, RED: 0x1903, RGBA: 0x1908, R16F: 0x822d, RGBA16F: 0x881a, RGB16F: 0x881b, RGB: 0x1907,
    shaderSource: (_shader: unknown, source: string) => t.sources.push(source),
    getUniformLocation: (_program: unknown, name: string) => ({ name }),
    uniform1i: uniform,
    uniform1f: uniform,
    uniform2f: vector,
    uniform2i: vector,
    uniform4f: vector,
    uniform4fv: vector,
    viewport: (...box: number[]) => t.viewports.push(box),
    scissor: (...box: number[]) => t.scissors.push(box),
    createTexture: (): Texture => ({}),
    deleteTexture: (texture: Texture) => (texture.deleted = true),
    activeTexture: (at: number) => (unit = at - 0x84c0),
    bindTexture: (_target: number, texture: Texture | null) => {
      t.units.set(unit, texture);
      t.bound.push([unit, texture]);
    },
    drawArrays: () => {
      t.draws++;
      t.cuts.push(t.uniforms.length);
    },
    NO_ERROR: 0,
    getError: () => 0,
    createShader: (type: number) => ({ type }),
    getShaderParameter: () => switches.compiles,
    getShaderInfoLog: () => "a forced compile failure",
    getProgramParameter: () => switches.links,
    getProgramInfoLog: () => "a forced link failure",
    getExtension: () => ({ loseContext() {} }),
    isContextLost: () => false,
    texImage2D: (...args: unknown[]) => {
      uploads.push({ args });
      const texture = t.units.get(unit);
      if (texture) texture.upload = args;
    },
    texSubImage2D: (...args: unknown[]) => uploads.push({ args, sub: true }),
  };
  let constant = 100;
  return new Proxy(own, {
    get(target, name) {
      if (typeof name !== "string") return undefined;
      if (Object.hasOwn(target, name)) return target[name];
      target[name] = /^[A-Z0-9_]+$/.test(name) ? constant++ : () => ({});
      return target[name];
    },
  }) as unknown as WebGL2RenderingContext;
}

type Page = {
  /** The canvas the drawer is given: what it asked of it, its listeners, what was put into its 2D context. */
  canvas: HTMLCanvasElement;
  asked: string[];
  listeners: Map<string, (event?: unknown) => void>;
  put: ImageData[];
  /** Where each of `put` went on the canvas. */
  at: [number, number][];
  uploads: Upload[];
  /** What the real canvas's WebGL2 context was told. */
  told: Told;
  /** The switches of the real canvas's WebGL2 context (the probe's are given to `page`). */
  real: Switches;
};

/** A document whose canvases give fake contexts; the screen copy pixels are `rgba`. */
function page(probe: Switches, rgba: number[] = []): Page {
  const uploads: Upload[] = [];
  const real: Switches = { compiles: true, links: true };
  const t = told();
  const put: ImageData[] = [];
  const at: [number, number][] = [];
  const asked: string[] = [];
  const listeners = new Map<string, (event?: unknown) => void>();
  const twoD = {
    drawImage() {},
    getImageData: () => ({ data: Uint8ClampedArray.from(rgba) }),
    createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (image: ImageData, x = 0, y = 0) => {
      put.push(image);
      at.push([x, y]);
    },
    clearRect() {},
  };
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({
      width: 0, height: 0,
      getContext: (type: string) => (type === "webgl2" ? fakeGl(probe, []) : twoD),
    }),
  };
  const canvas = {
    width: 0, height: 0,
    getContext: (type: string) => {
      asked.push(type);
      return type === "webgl2" ? fakeGl(real, uploads, t) : twoD;
    },
    addEventListener: (name: string, listener: (event?: unknown) => void) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  } as unknown as HTMLCanvasElement;
  return { canvas, asked, listeners, put, at, uploads, told: t, real };
}

const image = (width: number, height: number) => ({ naturalWidth: width, naturalHeight: height }) as HTMLImageElement;

test("a shader that doesn’t compile, or a program that doesn’t link, gives the CPU drawer before the canvas is touched", () => {
  for (const [probe, log] of [
    [{ compiles: false, links: true }, "a forced compile failure"],
    [{ compiles: true, links: false }, "a forced link failure"],
  ] as const) {
    const p = page(probe);
    probeWarnings.length = 0;
    const drawer = new RetouchCanvas(p.canvas);
    assert.equal(drawer.mode, "cpu", JSON.stringify(probe));
    assert.deepEqual(p.asked, ["2d"], JSON.stringify(probe));
    // The reason is not lost: the probe warns once with the error that holds the shader or program log.
    assert.equal(probeWarnings.length, 1, JSON.stringify(probe));
    assert.equal(probeWarnings[0]![0], "WebGL2 drawer unavailable:");
    assert.equal((probeWarnings[0]![1] as Error).message, log);
  }
  const p = page({ compiles: true, links: true });
  probeWarnings.length = 0;
  assert.equal(new RetouchCanvas(p.canvas).mode, "webgl2");
  assert.deepEqual(p.asked, ["webgl2"]);
  assert.equal(probeWarnings.length, 0, "no warning when WebGL2 works");
});

test("a context that comes back but can’t build its program again is logged, not thrown", () => {
  const p = page({ compiles: true, links: true });
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(2, 1));
  p.real.compiles = false;
  const logged: unknown[][] = [];
  const error = console.error;
  console.error = (...args: unknown[]) => logged.push(args);
  try {
    p.listeners.get("webglcontextlost")!({ preventDefault() {} });
    assert.doesNotThrow(() => p.listeners.get("webglcontextrestored")!());
    drawer.draw(factors(DEFAULT_RETOUCH));
  } finally {
    console.error = error;
  }
  assert.equal(logged.length, 1);
});

test("the drawer says when it can draw: not while the context is lost, nor while its program can’t be built again", () => {
  const p = page({ compiles: true, links: true });
  const heard: boolean[] = [];
  const drawer = new RetouchCanvas(p.canvas, (can) => heard.push(can));
  assert.equal(drawer.canDraw, false, "no photo yet");
  drawer.setBase(image(2, 1));
  assert.equal(drawer.canDraw, true);
  drawer.draw(factors(DEFAULT_RETOUCH));
  const lose = () => p.listeners.get("webglcontextlost")!({ preventDefault() {} });
  const restore = () => p.listeners.get("webglcontextrestored")!();
  lose();
  assert.deepEqual([drawer.canDraw, heard], [false, [false]]);
  const draws = p.told.draws;
  restore();
  assert.deepEqual([drawer.canDraw, heard], [true, [false, true]]);
  assert.equal(p.told.draws, draws + 1, "the picture is back when it says so");
  lose();
  p.real.compiles = false;
  const error = console.error;
  console.error = () => {};
  try {
    restore();
  } finally {
    console.error = error;
  }
  assert.deepEqual([drawer.canDraw, heard], [false, [false, true, false]]);

  const cpu = new RetouchCanvas(page({ compiles: false, links: true }, [0, 0, 0, 255, 0, 0, 0, 255]).canvas);
  assert.equal(cpu.canDraw, false);
  cpu.setBase(image(2, 1));
  assert.equal(cpu.canDraw, true);
});

test("a change picture is used as it came, without a copy; the CPU drawer adds it right", () => {
  const p = page({ compiles: true, links: true });
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(2, 1));
  const data = new Uint16Array([0x3800, 0x0000]).buffer; // 0.5 and 0 as float16
  drawer.setChange("volume", { name: "volume", width: 2, height: 1, channels: 1 }, data);
  const upload = p.uploads.at(-1)!.args.at(-1) as Uint16Array;
  assert.equal(upload.buffer, data);

  const rgba = [100, 150, 200, 255, 10, 20, 30, 255];
  const cpu = page({ compiles: false, links: true }, rgba);
  const slow = new RetouchCanvas(cpu.canvas);
  slow.setBase(image(2, 1));
  slow.setChange("volume", { name: "volume", width: 2, height: 1, channels: 1 }, data);
  const settings = structuredClone(DEFAULT_RETOUCH);
  settings.volume.on = true;
  const f = factors(settings);
  slow.draw(f);
  const base = Float32Array.from([100, 150, 200, 10, 20, 30].map((v) => v / 255));
  const wanted = combinePixels(base, { width: 2, height: 1 }, { volume: Float32Array.from([0.5, 0]) }, f);
  const drawn = cpu.put.at(-1)!.data;
  assert.deepEqual([...drawn], [0, 1, 2, -1, 3, 4, 5, -1].map((i) => (i < 0 ? 255 : Math.round(wanted[i]! * 255))));
  assert.notDeepEqual([...drawn.slice(0, 3)], rgba.slice(0, 3)); // the change shows
});

/** Float to half bits (normal numbers, zero, and flush of anything below the smallest normal). */
function toHalf(values: ArrayLike<number>): Uint16Array {
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  return Uint16Array.from({ length: values.length }, (_, i) => {
    f32[0] = values[i]!;
    const x = u32[0]!;
    const sign = (x >>> 16) & 0x8000;
    const exp = ((x >>> 23) & 0xff) - 127 + 15;
    if (exp <= 0) return sign;
    return sign | (exp << 10) | ((x >>> 13) & 0x3ff);
  });
}

type FixtureFile = {
  width: number; height: number; base: number[][][]; changes: Record<string, number[][][]>;
  cases: { name: string; factors: Factors }[];
};
const fixture = JSON.parse(readFileSync(new URL("./fixtures/retouch-formula-i1.json", import.meta.url), "utf8")) as FixtureFile;

test("the CPU drawer with hand, fabric and a mask equals combinePixels on every fixture case", () => {
  const { width, height } = fixture;
  const rgba: number[] = [];
  const base = new Float32Array(width * height * 3);
  fixture.base.flat().forEach((px, p) => {
    for (let c = 0; c < 3; c++) {
      const v = Math.round(px[c]! * 255);
      rgba.push(v);
      base[p * 3 + c] = v / 255;
    }
    rgba.push(255);
  });
  const mask = Uint8Array.from(fixture.changes.volumeMask!.flat(2), (v) => Math.round(v * 255));
  const p = page({ compiles: false, links: true }, rgba);
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(width, height));
  const oracle: Partial<Record<ChangeName, Float32Array>> = {};
  for (const [name, nested] of Object.entries(fixture.changes)) {
    if (name === "volumeMask") continue;
    const bits = toHalf(nested.flat(2));
    const channels = CHANGE_CHANNELS[name as ChangeName];
    drawer.setChange(name as ChangeName, { name: name as ChangeName, width, height, channels }, bits.buffer as ArrayBuffer);
    oracle[name as ChangeName] = halfToFloat(bits);
  }
  drawer.setMask({ width, height, data: mask });
  for (const item of fixture.cases) {
    drawer.draw(item.factors);
    const want = combinePixels(base, { width, height }, oracle, item.factors, mask);
    const got = p.put.at(-1)!.data;
    for (let i = 0; i < width * height; i++) {
      for (let c = 0; c < 3; c++) assert.equal(got[i * 4 + c], Math.round(want[i * 3 + c]! * 255), `${item.name} at ${i}`);
    }
  }
});

/** A 4 x 2 mid-grey photo with a volume change of 0.4 everywhere, drawn on the CPU with volume on. */
function volumeRig() {
  const rgba = Array.from({ length: 8 }, () => [100, 100, 100, 255]).flat();
  const p = page({ compiles: false, links: true }, rgba);
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(4, 2));
  const half = toHalf(new Array(8).fill(0.4));
  drawer.setChange("volume", { name: "volume", width: 4, height: 2, channels: 1 }, half.buffer as ArrayBuffer);
  const settings = structuredClone(DEFAULT_RETOUCH);
  settings.volume.on = true;
  const f = factors(settings);
  const reds = () => [...p.put.at(-1)!.data].filter((_, i) => i % 4 === 0);
  return { p, drawer, f, reds };
}

test("a 2 x 1 mask on a 4 x 2 base is stretched bilinearly, not refused", () => {
  const { drawer, f, reds } = volumeRig();
  drawer.setMask({ width: 2, height: 1, data: Uint8Array.of(0, 255) });
  drawer.draw(f);
  const lift = (m: number) => Math.round((100 / 255 + 0.4 * f.volume * m) * 255);
  assert.deepEqual(reds(), [0, 64, 191, 255, 0, 64, 191, 255].map((m) => lift(m / 255)));
  drawer.setMask(null);
  drawer.draw(f);
  assert.deepEqual(reds(), new Array(8).fill(lift(1)));
});

test("a mask set before the base, or kept through a new base of another size, is stretched to it", () => {
  const { drawer, f, reds } = volumeRig();
  drawer.setMask({ width: 4, height: 2, data: Uint8Array.of(0, 0, 255, 255, 0, 0, 255, 255) });
  drawer.setBase(image(2, 1));
  drawer.setChange("volume", { name: "volume", width: 2, height: 1, channels: 1 }, toHalf([0.4, 0.4]).buffer as ArrayBuffer);
  drawer.draw(f);
  const [a, b] = reds();
  assert.ok(a! < b!);
});

test("updateMask changes only the pixels inside its rectangle", () => {
  const { drawer, f, reds } = volumeRig();
  drawer.setMask({ width: 4, height: 2, data: new Uint8Array(8).fill(255) });
  drawer.draw(f);
  const before = reds();
  drawer.updateMask({ x: 1, y: 1, width: 2, height: 1 }, Uint8Array.of(0, 0));
  drawer.draw(f);
  const after = reds();
  after.forEach((v, i) => (i === 5 || i === 6 ? assert.ok(v < before[i]!, `pixel ${i} changes`) : assert.equal(v, before[i], `pixel ${i}`)));
});

test("the WebGL drawer uploads the stretched mask as an R8 texture and a partial update as a sub-image", () => {
  const p = page({ compiles: true, links: true });
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(4, 2));
  drawer.setMask({ width: 2, height: 1, data: Uint8Array.of(0, 255) });
  const whole = p.uploads.at(-1)!.args.at(-1) as Uint8Array;
  assert.deepEqual([...whole], [0, 64, 191, 255, 0, 64, 191, 255]);
  drawer.updateMask({ x: 0, y: 0, width: 2, height: 1 }, Uint8Array.of(7, 9));
  const sub = p.uploads.at(-1)!;
  assert.equal(sub.sub, true);
  assert.deepEqual([...(sub.args.at(-1) as Uint8Array)], [7, 9]);
  assert.deepEqual(sub.args.slice(2, 6), [0, 0, 2, 1]);
});

test("Show changes tints the CPU drawing: cyan for heal, off by default, one tool at a time, the brush darkens", () => {
  const rgba = Array.from({ length: 2 }, () => [100, 100, 100, 255]).flat();
  const p = page({ compiles: false, links: true }, rgba);
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(2, 1));
  // heal: rgb 0.1 (all channels), a 1, in pixel 0 only; score 1 everywhere
  drawer.setChange("heal", { name: "heal", width: 2, height: 1, channels: 4 }, toHalf([0.1, 0.1, 0.1, 1, 0, 0, 0, 0]).buffer as ArrayBuffer);
  drawer.setChange("healScore", { name: "healScore", width: 2, height: 1, channels: 1 }, toHalf([1, 1]).buffer as ArrayBuffer);
  const settings = structuredClone(DEFAULT_RETOUCH);
  settings.heal.on = true;
  const f = factors(settings);
  drawer.draw(f);
  const plain = [...p.put.at(-1)!.data];
  drawer.setShowChanges({ tool: null, brush: false });
  const shown = p.put.at(-1)!.data; // setShowChanges redraws at once
  assert.ok(shown[0]! < plain[0]! && shown[1]! > shown[0]!, "pixel 0 is pulled towards cyan");
  assert.equal(shown[4], plain[4]); // pixel 1 has no change
  drawer.setShowChanges({ tool: "skinTone", brush: false });
  assert.deepEqual([...p.put.at(-1)!.data], plain);
  drawer.setShowChanges({ tool: "heal", brush: true });
  drawer.setMask({ width: 2, height: 1, data: Uint8Array.of(255, 0) });
  drawer.draw(f);
  const dark = p.put.at(-1)!.data;
  assert.ok(dark[4]! < plain[4]!, "the painted-away pixel is darker");
  drawer.setShowChanges(null);
  assert.deepEqual([...p.put.at(-1)!.data].slice(4, 7), plain.slice(4, 7).map((v) => v)); // plain again (no mask effect without volume)
});

// ---------------------------------------------------------------- the skin view

/** Skin maps as the engine gives them: `score` 4 values a pixel, `cut` one, float16. */
const skinMap = (width: number, height: number, channels: number, values: number[]) =>
  ({ width, height, channels, data: toHalf(values).buffer as ArrayBuffer });
const flat = (width: number, height: number) =>
  [skinMap(width, height, 4, new Array(width * height * 4).fill(1)), skinMap(width, height, 1, new Array(width * height).fill(0))] as const;
const overlay = { look: "overlay", channel: 3, sensitivity: 75 } as const;

/** A WebGL drawer with a 2 x 1 photo; `told` answers what the last draw set and bound. */
function skinRig() {
  const p = page({ compiles: true, links: true });
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(2, 1));
  const f = factors(DEFAULT_RETOUCH);
  /** Runs `act` and gives the uniforms and unit bindings of the one draw it makes. */
  const drawOf = (act: () => void) => {
    const draws = p.told.draws;
    p.told.uniforms.length = 0;
    p.told.bound.length = 0;
    act();
    assert.equal(p.told.draws, draws + 1, "one draw");
    return { uniforms: Object.fromEntries(p.told.uniforms), names: p.told.uniforms.map(([name]) => name), bound: [...p.told.bound] };
  };
  return { p, drawer, drawOf, draw: () => drawOf(() => drawer.draw(f)) };
}

/** The names of every `uniform sampler2D` a shader source declares. */
const samplersOf = (source: string) =>
  [...source.matchAll(/uniform sampler2D ([^;]+);/g)].flatMap((m) => m[1]!.split(",").map((name) => name.trim()));

test("the main shader has 15 samplers with the eye terms and atlases, window mode, and no skin view", () => {
  const { p } = skinRig();
  const main = p.told.sources.find((text) => text.includes("uEyeBox"))!;
  assert.ok(main, "the main fragment source");
  // WebGL2 promises a fragment shader 16 samplers: 1 base + 10 changes + 1 mask + 3 atlases.
  const samplers = samplersOf(main);
  assert.equal(samplers.length, 15);
  for (const name of ["uVessels", "uBrilliance", "uEyesBase", "uEyesVessels", "uEyesBrilliance"]) assert.ok(samplers.includes(name), name);
  for (const word of ["uWindow", "uFeather", "uPane", "uBufferHeight", "uEyeAtlas", "shows(5)", "shows(6)"]) assert.ok(main.includes(word), word);
  assert.ok(!main.includes("uSkinScore") && !main.includes("uSkinView"), "the skin view has its own program");
  assert.ok(main.includes("w = clamp(min(d.x, d.y) / uFeather, 0.0, 1.0);"), "the feather");
  assert.ok(main.includes("vec3 others = tHeal + tHand + tSkin + tDodge + tVolume + tFabric;"), "the other terms");
  assert.ok(main.includes(
    "vec3 c = mix(clamp(o + others + tVessels + tBrilliance, 0.0, 1.0), clamp(aBase + others + aV * uVesselsF + aB * uBrillianceF, 0.0, 1.0), w);",
  ), "the box mix");
  // The Show changes tints of the eye terms are the shared ones.
  assert.ok(main.includes("vec3(1.0, 0.5, 0.0) * wVessels") && main.includes("vec3(0.0, 0.6, 0.5) * wBrilliance"), "eye tints");
});

test("the skin shader has the skin samplers and uniforms, and its maths has the shared numbers", () => {
  const { p } = skinRig();
  const source = p.told.sources.find((text) => text.includes("uSkinScore"))!;
  assert.ok(!source.includes("uEyeBox"), "a program of its own");
  for (const name of ["uSkinScore", "uSkinCut"]) assert.match(source, new RegExp(`uniform sampler2D [^;]*\\b${name}\\b`));
  for (const name of ["uSkinView", "uSkinChannel"]) assert.match(source, new RegExp(`uniform int [^;]*\\b${name}\\b`));
  assert.match(source, /uniform float [^;]*\buSkinSens\b/);
  assert.match(source, /mix\(base \* 0\.35 \+ vec3\(0\.65, 0\.0, 0\.0\), vec3\(grey\), mask\)/);
  assert.equal(SKIN_LUMA.join(", "), "0.299, 0.587, 0.114");
  assert.ok(source.includes(`dot(base, vec3(${SKIN_LUMA.join(", ")}))`), "the shared luma");
  assert.equal(SKIN_SOFTNESS, 0.08);
  assert.ok(source.includes(`float t = 1.0 + ${SKIN_SOFTNESS} - uSkinSens / 100.0;`), "the shared threshold");
  assert.ok(source.includes(`smoothstep(t - ${SKIN_SOFTNESS}, t + ${SKIN_SOFTNESS}, `), "the shared softness");
  // The whole mask line with its cut, the channel the settings choose, which view is the mask itself, and the no-maps guard.
  assert.ok(source.includes(`mask = smoothstep(t - ${SKIN_SOFTNESS}, t + ${SKIN_SOFTNESS}, score) * (1.0 - texelFetch(uSkinCut, at, 0).r);`), "the cut");
  assert.ok(source.includes("float score = texelFetch(uSkinScore, at, 0)[uSkinChannel];"), "the score's channel");
  assert.ok(source.includes("if (uSkinView == 2) return vec3(mask);"), "2 is the mask itself, 1 the overlay");
  assert.match(source, /float mask = 0\.0;\s+if \(uHasSkinMaps\) \{/, "no maps: no mask");
  assert.deepEqual(samplersOf(source), ["uBase", "uSkinScore", "uSkinCut"]);
});

test("setSkinMaps uploads the maps as they came, as RGBA16F and R16F, and binds them to units 1 and 2 of the skin program", () => {
  const { p, drawer, draw, drawOf } = skinRig();
  const score = skinMap(2, 1, 4, [0, 0.25, 0.5, 1, 1, 0.5, 0.25, 0]);
  const cut = skinMap(2, 1, 1, [0, 1]);
  drawer.setSkinMaps(score, cut);
  const [a, b] = p.uploads.slice(-2).map((upload) => upload.args);
  assert.deepEqual([a!.slice(2, 8), b!.slice(2, 8)], [[0x881a, 2, 1, 0, 0x1908, 0x140b], [0x822d, 2, 1, 0, 0x1903, 0x140b]]);
  assert.equal((a!.at(-1) as Uint16Array).buffer, score.data);
  assert.equal((b!.at(-1) as Uint16Array).buffer, cut.data);

  drawer.setSkinView(overlay);
  let { uniforms } = draw();
  assert.equal(p.told.units.get(1)!.upload, a);
  assert.equal(p.told.units.get(2)!.upload, b);
  assert.equal(uniforms.uBase, 0);
  assert.equal(uniforms.uSkinScore, 1);
  assert.equal(uniforms.uSkinCut, 2);
  assert.equal(uniforms.uHasSkinMaps, 1);
  assert.deepEqual([uniforms.uSkinView, uniforms.uSkinChannel, uniforms.uSkinSens], [1, 3, 75]);
  // A slider move only sets uniforms: it draws at once, without another upload.
  const uploads = p.uploads.length;
  ({ uniforms } = drawOf(() => drawer.setSkinView({ look: "mask", channel: 0, sensitivity: 40 })));
  assert.deepEqual([uniforms.uSkinView, uniforms.uSkinChannel, uniforms.uSkinSens], [2, 0, 40]);
  assert.equal(p.uploads.length, uploads);
});

test("a draw with no skin view binds the 15 units of the main program and its uniforms in copy mode", () => {
  // What one draw binds and sets without the skin view, in order.
  const samplers = [
    "uBase", "uHeal", "uScore", "uEven", "uSkin", "uDodge", "uVolume", "uHand", "uFabric", "uVessels", "uBrilliance", "uMask",
    "uEyesBase", "uEyesVessels", "uEyesBrilliance",
  ];
  const today = [
    ...samplers, "uHeight", "uMode", "uGate", "uFabricColourF", "uFabricCreaseF", "uHasMask", "uShow", "uTool", "uBrush",
    "uHasHeal", "uHealF", "uHasScore", "uHasEven", "uEvenF", "uHasSkin", "uSkinF", "uHasDodge", "uDodgeF", "uHasVolume", "uVolumeF",
    "uHasHand", "uHasFabric", "uHasVessels", "uVesselsF", "uHasBrilliance", "uBrillianceF", "uEyeCount",
  ];
  const { drawer, draw, drawOf } = skinRig();
  const check = (drawn: ReturnType<typeof draw>, what: string) => {
    assert.deepEqual([drawn.uniforms.uMode, drawn.uniforms.uEyeCount], [0, 0], what);
    assert.deepEqual(drawn.names, today, what);
    assert.deepEqual(samplers.map((name) => drawn.uniforms[name]), samplers.map((_, unit) => unit), what);
    assert.deepEqual(drawn.bound.map(([unit]) => unit), samplers.map((_, unit) => unit), what);
  };
  check(draw(), "never a skin view");
  const plain = draw();
  drawer.setSkinMaps(...flat(2, 1));
  check(draw(), "maps, but no view");
  drawer.setSkinView(overlay);
  const off = drawOf(() => drawer.setSkinView(null));
  check(off, "the view off again");
  assert.deepEqual(off, plain);
});

test("a skin view without maps says so to the shader and gives its samplers the stand-in", () => {
  const { p, drawer, draw, drawOf } = skinRig();
  drawer.setSkinView(overlay); // before the first draw: nothing to draw yet
  assert.equal(p.told.draws, 0);
  const none = draw();
  assert.deepEqual([none.uniforms.uSkinView, none.uniforms.uHasSkinMaps], [1, 0]);
  const standIn = p.told.units.get(1)!;
  assert.deepEqual(standIn.upload!.slice(3, 5), [1, 1]);
  assert.equal(p.told.units.get(2), standIn);
  // With the view on, maps that arrive and maps taken away show at once.
  assert.equal(drawOf(() => drawer.setSkinMaps(...flat(2, 1))).uniforms.uHasSkinMaps, 1);
  const maps = [p.told.units.get(1)!, p.told.units.get(2)!];
  assert.equal(drawOf(() => drawer.clearSkinMaps()).uniforms.uHasSkinMaps, 0);
  assert.deepEqual(maps.map((texture) => texture.deleted), [true, true]);
  // With the view off nothing on screen depends on the maps.
  drawer.setSkinView(null);
  const draws = p.told.draws;
  drawer.setSkinMaps(...flat(2, 1));
  drawer.clearSkinMaps();
  assert.equal(p.told.draws, draws);
});

test("skin maps that don’t fit the photo are ignored together; a new photo drops the maps, new tool pictures don’t", () => {
  const { drawer, draw } = skinRig();
  const [score, cut] = flat(2, 1);
  const has = () => draw().uniforms.uHasSkinMaps;
  const warn = console.warn;
  const warned: unknown[][] = [];
  console.warn = (...args: unknown[]) => warned.push(args);
  try {
    drawer.setSkinView(overlay);
    drawer.setSkinMaps(flat(1, 2)[0], cut);
    drawer.setSkinMaps(score, flat(2, 2)[1]);
    drawer.setSkinMaps(cut, score);
    drawer.setSkinMaps({ ...score, data: score.data.slice(2) }, cut);
    assert.equal(has(), 0);
  } finally {
    console.warn = warn;
  }
  assert.equal(warned.length, 1);
  drawer.setSkinMaps(score, cut);
  drawer.clearChanges(); // the photo view does this each time a tool's picture changes
  assert.equal(has(), 1);
  drawer.setBase(image(2, 1));
  assert.equal(has(), 0);
});

test("a context that comes back gets the skin maps again and draws the skin view; dispose deletes them", () => {
  const { p, drawer, draw, drawOf } = skinRig();
  const [score, cut] = flat(2, 1);
  drawer.setSkinMaps(score, cut);
  drawer.setSkinView(overlay);
  draw();
  p.listeners.get("webglcontextlost")!({ preventDefault() {} });
  p.uploads.length = 0;
  const { uniforms } = drawOf(() => p.listeners.get("webglcontextrestored")!());
  assert.deepEqual([uniforms.uSkinView, uniforms.uHasSkinMaps, uniforms.uSkinScore, uniforms.uSkinCut], [1, 1, 1, 2]);
  const again = p.uploads.map((upload) => upload.args.at(-1)).filter((data) => data instanceof Uint16Array).map((data) => data.buffer);
  assert.equal(again.filter((buffer) => buffer === score.data).length, 1);
  assert.equal(again.filter((buffer) => buffer === cut.data).length, 1);
  const maps = [p.told.units.get(1)!, p.told.units.get(2)!];
  assert.equal((maps[0]!.upload!.at(-1) as Uint16Array).buffer, score.data);
  const draws = p.told.draws;
  drawer.dispose();
  assert.deepEqual(maps.map((texture) => texture.deleted), [true, true]);
  drawer.setSkinMaps(score, cut);
  drawer.setSkinView({ ...overlay, sensitivity: 10 });
  drawer.clearSkinMaps();
  assert.equal(p.told.draws, draws);
});

test("the CPU drawer draws the skin view of the unedited photo with the shared formulas, and the plain After without it", () => {
  // Six pixels: scores and cuts around the threshold, a different score in each channel.
  const rgba = [[100, 150, 200], [10, 20, 30], [255, 255, 255], [0, 0, 0], [128, 128, 128], [200, 120, 90]].flatMap((px) => [...px, 255]);
  const scores = [0, 0.25, 0.33, 0.5, 0.29, 0.33, 1, 0.08, 0.5, 1, 0, 0.29, 0.75, 0.5, 0.29, 0.33, 0.33, 0.29, 0.5, 0.75, 1, 0.75, 0.08, 1];
  const cuts = [0, 0.5, 0, 1, 0, 0.25];
  const p = page({ compiles: false, links: true }, rgba);
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(3, 2));
  drawer.setChange("volume", { name: "volume", width: 3, height: 2, channels: 1 }, toHalf(new Array(6).fill(0.2)).buffer as ArrayBuffer);
  const settings = structuredClone(DEFAULT_RETOUCH);
  settings.volume.on = true;
  const f = factors(settings);
  drawer.draw(f);
  const plain = [...p.put.at(-1)!.data];
  drawer.setShowChanges({ tool: null, brush: false }); // the skin view goes before Show changes
  const tinted = [...p.put.at(-1)!.data];
  assert.notDeepEqual(tinted, plain);

  const want = (look: SkinLook, mask: (pixel: number) => number) => cuts.flatMap((_, i) => {
    const base = [0, 1, 2].map((c) => rgba[i * 4 + c]! / 255) as [number, number, number];
    return [...skinViewPixel(base, mask(i), look).map((v) => Math.round(v * 255)), 255];
  });
  drawer.setSkinView(overlay);
  assert.deepEqual([...p.put.at(-1)!.data], want("overlay", () => 0), "no maps: all red");
  drawer.setSkinView({ ...overlay, look: "mask" });
  assert.deepEqual([...p.put.at(-1)!.data], want("mask", () => 0), "no maps: black");

  const [score, cut] = [skinMap(3, 2, 4, scores), skinMap(3, 2, 1, cuts)];
  drawer.setSkinMaps(score, cut);
  const [s, k] = [halfToFloat(new Uint16Array(score.data)), halfToFloat(new Uint16Array(cut.data))];
  for (const look of ["overlay", "mask"] as const) {
    for (const channel of [0, 1, 2, 3] as const) {
      for (const sensitivity of [0, 60, 75, 100]) {
        drawer.setSkinView({ look, channel, sensitivity });
        const wanted = want(look, (i) => skinMaskValue(s[i * 4 + channel]!, k[i]!, sensitivity));
        // The drawing goes through 32-bit floats, so a value halfway between two levels may fall either way.
        [...p.put.at(-1)!.data].forEach((v, i) => assert.ok(Math.abs(v - wanted[i]!) <= 1, `${look} ${channel} ${sensitivity} at ${i}`));
      }
    }
  }
  drawer.setSkinView(null);
  assert.deepEqual([...p.put.at(-1)!.data], tinted);
  drawer.setShowChanges(null);
  assert.deepEqual([...p.put.at(-1)!.data], plain);
});

// ---------------------------------------------------------------- the eye atlases and window mode (Compare)

/** One eye atlas of `width` x `height`, 3 channels, every value `value` (float16). */
const atlas = (width: number, height: number, value = 0.5) =>
  ({ width, height, channels: 3, data: toHalf(new Array(width * height * 3).fill(value)).buffer as ArrayBuffer });
/** An eye whose box is the middle half of the photo and whose pictures sit at (1, 0) of the atlases, 4 x 4. */
const EYE: EyeFact = {
  face: 0, side: 0, box: [0.25, 0.25, 0.5, 0.5], ring: [], openness: 0.3, irisCentre: [0.5, 0.5], irisRadius: 0.05, gate: 1,
  atlas: [1, 0, 4, 4], scale: 1,
};
const PHOTO = { width: 8, height: 8 };
const BEFORE = { x: 0, y: 0, width: 10, height: 10, window: { x: 0, y: 0, step: 1, width: 10, height: 10 }, before: true };
const AFTER = { ...BEFORE, x: 10, before: false };
const FACTOR_UNIFORMS = ["uHealF", "uEvenF", "uSkinF", "uDodgeF", "uVolumeF", "uFabricColourF", "uFabricCreaseF", "uVesselsF", "uBrillianceF"];
/** Every tool on at its default, but Even tone (its default is 0), so every factor is above 0. */
const allOn = () => {
  const settings = structuredClone(DEFAULT_RETOUCH);
  settings.heal.evenTone = 50;
  for (const tool of Object.keys(settings) as (keyof typeof settings)[]) {
    const entry = settings[tool] as { on?: boolean };
    if (typeof entry === "object" && entry !== null && "on" in entry) entry.on = true;
  }
  return factors(settings);
};

/** The uniforms of draw `k` (0 = the first since `from`), by name. */
const drawUniforms = (t: Told, k: number, from = 0) =>
  Object.fromEntries(t.uniforms.slice(k + from === 0 ? 0 : t.cuts[k + from - 1], t.cuts[k + from]));

test("setEyeAtlases uploads three RGB16F atlases and drawPanes draws each pane in window mode", () => {
  const p = page({ compiles: true, links: true });
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(4, 4));
  const atlases = [atlas(6, 4, 0.25), atlas(6, 4, 0.5), atlas(6, 4, 0.75)] as const;
  const uploadsBefore = p.uploads.length;
  drawer.setEyeAtlases(...atlases);
  const ups = p.uploads.slice(uploadsBefore).map((upload) => upload.args);
  assert.equal(ups.length, 3);
  for (const [i, args] of ups.entries()) {
    assert.deepEqual(args.slice(2, 8), [0x881b, 6, 4, 0, 0x1907, 0x140b]);
    assert.equal((args.at(-1) as Uint16Array).buffer, atlases[i]!.data, "the bytes as they came");
  }
  drawer.setEyes([EYE], PHOTO);
  const f = allOn();
  const draws = p.told.draws;
  const cut = p.told.cuts.length;
  p.told.viewports.length = 0;
  p.told.scissors.length = 0;
  drawer.drawPanes(f, { width: 20, height: 10 }, [BEFORE, AFTER]);
  assert.equal(p.told.draws, draws + 2, "one draw a pane");
  assert.deepEqual([p.canvas.width, p.canvas.height], [20, 10]);
  assert.deepEqual(p.told.viewports, [[0, 0, 10, 10], [10, 0, 10, 10]]);
  assert.deepEqual(p.told.scissors, [[0, 0, 10, 10], [10, 0, 10, 10]]);
  const [before, after] = [drawUniforms(p.told, 0, cut), drawUniforms(p.told, 1, cut)];
  for (const u of [before, after]) {
    assert.equal(u.uMode, 1);
    assert.equal(u.uEyeCount, 1);
    assert.deepEqual(u["uEyeBox[0]"], [2, 2, 4, 4]);
    assert.deepEqual(u["uEyeAtlas[0]"], [1, 0, 4, 4]);
    assert.equal(u["uEyeLinear[0]"], 0);
    assert.equal(u.uFeather, 16);
    assert.deepEqual(u.uPhoto, [8, 8]);
    assert.deepEqual(u.uScreen, [4, 4]);
    assert.equal(u.uBufferHeight, 10);
    assert.deepEqual(u.uWindow, [0, 0, 1, 0]);
  }
  assert.deepEqual(before.uPane, [0, 0, 10, 10]);
  assert.deepEqual(after.uPane, [10, 0, 10, 10]);
  assert.deepEqual(FACTOR_UNIFORMS.map((name) => before[name]), FACTOR_UNIFORMS.map(() => 0), "Before: every factor 0");
  const wanted = [f.heal, f.even, f.skinTone, f.dodgeBurn, f.volume, f.fabricColour, f.fabricCrease, f.eyeVessels, f.eyeBrilliance];
  assert.ok(wanted.every((v) => v > 0));
  assert.deepEqual(FACTOR_UNIFORMS.map((name) => after[name]), wanted, "After: the factors");
  for (const [i, unit] of [12, 13, 14].entries()) assert.equal(p.told.units.get(unit)!.upload, ups[i], `unit ${unit}`);

  // Show changes and the like redraw the panes; a copy-mode draw puts the canvas back to the screen copy.
  const again = p.told.cuts.length;
  drawer.setShowChanges({ tool: null, brush: false });
  assert.equal(p.told.cuts.length, again + 2, "a redraw draws both panes again");
  const copy = p.told.cuts.length;
  drawer.draw(f);
  assert.deepEqual([p.canvas.width, p.canvas.height], [4, 4]);
  const plain = drawUniforms(p.told, 0, copy);
  assert.deepEqual([plain.uMode, plain.uEyeCount], [0, 0]);
  assert.equal(p.told.draws, draws + 5);
});

test("the GPU linear flag is 1 for a reduced eye and 0 for a full-size one, and the shader has the linear branch", () => {
  const p = page({ compiles: true, links: true });
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(4, 4));
  drawer.setEyeAtlases(atlas(10, 4), atlas(10, 4), atlas(10, 4));
  const reduced: EyeFact = { ...EYE, atlas: [5, 0, 3, 3], scale: 0.5 };
  drawer.setEyes([reduced, EYE], PHOTO);
  const cut = p.told.cuts.length;
  drawer.drawPanes(allOn(), { width: 10, height: 10 }, [BEFORE]);
  const u = drawUniforms(p.told, 0, cut);
  assert.equal(u.uEyeCount, 2);
  assert.deepEqual(u["uEyeAtlas[0]"], [5, 0, 3, 3]);
  assert.deepEqual(u["uEyeAtlas[1]"], [1, 0, 4, 4]);
  assert.equal(u["uEyeLinear[0]"], 1, "scale 0.5 reads linearly");
  assert.equal(u["uEyeLinear[1]"], 0, "scale 1 reads nearest");
  const main = p.told.sources.find((text) => text.includes("uEyeBox"))!;
  assert.ok(main.includes("uEyeLinear[4]"), "the flag array is declared");
  assert.ok(main.includes("aBase = linearTap("), "the linear branch calls linearTap in the shader");
});

test("atlases of unequal sizes are ignored together; without atlases the boxes are not used; a new base drops them", () => {
  const p = page({ compiles: true, links: true });
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(4, 4));
  const f = allOn();
  const eyeCount = () => {
    const cut = p.told.cuts.length;
    drawer.drawPanes(f, { width: 10, height: 10 }, [BEFORE]);
    return drawUniforms(p.told, 0, cut).uEyeCount;
  };
  drawer.setEyes([EYE], PHOTO);
  assert.equal(eyeCount(), 0, "eyes without atlases");
  const warn = console.warn;
  const warned: unknown[][] = [];
  console.warn = (...args: unknown[]) => warned.push(args);
  const uploads = p.uploads.length;
  try {
    drawer.setEyeAtlases(atlas(6, 4), atlas(6, 4), atlas(5, 4));
    drawer.setEyeAtlases(atlas(6, 4), { ...atlas(6, 4), channels: 4 }, atlas(6, 4));
    drawer.setEyeAtlases(atlas(6, 4), atlas(6, 4), { ...atlas(6, 4), data: atlas(6, 4).data.slice(2) });
  } finally {
    console.warn = warn;
  }
  assert.equal(warned.length, 1, "one warning");
  assert.equal(p.uploads.length, uploads, "nothing uploaded");
  assert.equal(eyeCount(), 0);
  drawer.setEyeAtlases(atlas(6, 4), atlas(6, 4), atlas(6, 4));
  assert.equal(eyeCount(), 1);
  const textures = [12, 13, 14].map((unit) => p.told.units.get(unit)!);
  drawer.clearEyes();
  assert.deepEqual(textures.map((texture) => texture.deleted), [true, true, true], "clearEyes deletes them");
  assert.equal(eyeCount(), 0);
  drawer.setEyeAtlases(atlas(6, 4), atlas(6, 4), atlas(6, 4));
  drawer.setEyes([EYE], PHOTO);
  assert.equal(eyeCount(), 1);
  const kept = [12, 13, 14].map((unit) => p.told.units.get(unit)!);
  drawer.setBase(image(4, 4));
  assert.deepEqual(kept.map((texture) => texture.deleted), [true, true, true], "a new base deletes them");
  assert.deepEqual([p.canvas.width, p.canvas.height], [4, 4], "and leaves window mode");
  drawer.setEyeAtlases(atlas(6, 4), atlas(6, 4), atlas(6, 4));
  assert.equal(eyeCount(), 0, "the eyes went with the base");
  // At most EYES_MOST eyes reach the shader.
  drawer.setEyes([EYE, EYE, EYE, EYE, EYE], PHOTO);
  assert.equal(eyeCount(), 4);
});

test("the skin view is never drawn in window mode, and a context that comes back gets the atlases again", () => {
  const p = page({ compiles: true, links: true });
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(4, 4));
  const atlases = [atlas(6, 4, 0.25), atlas(6, 4, 0.5), atlas(6, 4, 0.75)] as const;
  drawer.setEyeAtlases(...atlases);
  drawer.setEyes([EYE], PHOTO);
  const f = allOn();
  drawer.drawPanes(f, { width: 20, height: 10 }, [BEFORE, AFTER]);
  const draws = p.told.draws;
  drawer.setSkinView(overlay);
  assert.equal(p.told.draws, draws, "ignored while the panes are drawn");
  p.listeners.get("webglcontextlost")!({ preventDefault() {} });
  p.uploads.length = 0;
  const cut = p.told.cuts.length;
  p.listeners.get("webglcontextrestored")!();
  assert.equal(p.told.draws, draws + 2, "the panes again");
  assert.equal(drawUniforms(p.told, 0, cut).uEyeCount, 1);
  const again = p.uploads.map((upload) => upload.args.at(-1)).filter((data) => data instanceof Uint16Array).map((data) => data.buffer);
  for (const one of atlases) assert.equal(again.filter((buffer) => buffer === one.data).length, 1);
  // Two programs, each built again.
  assert.equal(p.told.sources.filter((text) => text.includes("uEyeBox")).length, 2);
  assert.equal(p.told.sources.filter((text) => text.includes("uSkinScore")).length, 2);
});

test("the CPU drawer puts each pane's windowPixels at its place; Before has every factor 0", () => {
  const rgba = Array.from({ length: 16 }, () => [0, 0, 0, 255]).flat(); // a black 4 x 4 screen copy
  const p = page({ compiles: false, links: true }, rgba);
  const drawer = new RetouchCanvas(p.canvas);
  drawer.setBase(image(4, 4));
  const vessels = toHalf(new Array(48).fill(0.1));
  drawer.setChange("eyeVessels", { name: "eyeVessels", width: 4, height: 4, channels: 3 }, vessels.buffer as ArrayBuffer);
  const atlases = [atlas(6, 4, 1), atlas(6, 4, -0.25), atlas(6, 4, 0.125)] as const;
  drawer.setEyeAtlases(...atlases);
  drawer.setEyes([EYE], PHOTO);
  const f = allOn();
  const put = p.put.length;
  drawer.drawPanes(f, { width: 20, height: 10 }, [BEFORE, AFTER]);
  assert.equal(p.put.length, put + 2);
  assert.deepEqual([p.canvas.width, p.canvas.height], [20, 10]);
  const [before, after] = p.put.slice(put);
  assert.deepEqual([before!.width, before!.height, after!.width, after!.height], [10, 10, 10, 10]);
  assert.deepEqual(p.at.slice(put), [[0, 0], [10, 0]]);
  const floats = (data: ChangeData) => halfToFloat(new Uint16Array(data.data));
  const eyeAtlases = {
    width: 6, height: 4, base: floats(atlases[0]), eyeVessels: floats(atlases[1]), eyeBrilliance: floats(atlases[2]),
  };
  const zero = Object.fromEntries(Object.entries(f).map(([name, v]) => [name, name === "healGate" ? v : 0])) as Factors;
  const args = (g: Factors) => windowPixels(
    new Float32Array(48), { width: 4, height: 4 }, PHOTO, { eyeVessels: halfToFloat(vessels) }, g, undefined, eyeAtlases, [EYE],
    BEFORE.window,
  );
  const bytes = (rgbaFloats: Float32Array, i: number) => [0, 1, 2, 3].map((c) => Math.round(rgbaFloats[i * 4 + c]! * 255));
  const at44 = 4 * 10 + 4;
  const want = bytes(args(zero), at44);
  assert.deepEqual([...before!.data.slice(at44 * 4, at44 * 4 + 4)], want, "Before at (4, 4)");
  assert.ok(want[0]! > 0, "the atlas base shows inside the box");
  assert.deepEqual([...after!.data.slice(at44 * 4, at44 * 4 + 4)], bytes(args(f), at44), "After at (4, 4)");
  const outside = 9 * 10 + 9; // centre (9.5, 9.5): outside the 8 x 8 photo
  assert.deepEqual([...before!.data.slice(outside * 4, outside * 4 + 4)], [0, 0, 0, 0], "transparent outside the photo");
  // Back to copy mode: the screen copy's size and one picture of it.
  drawer.draw(f);
  assert.deepEqual([p.canvas.width, p.canvas.height, p.put.at(-1)!.width], [4, 4, 4]);
});

test("drawPanes without setEyes says once that it takes the photo to be the screen copy's size", () => {
  for (const probe of [{ compiles: true, links: true }, { compiles: false, links: true }]) {
    const p = page(probe, new Array(64).fill(0));
    const drawer = new RetouchCanvas(p.canvas);
    drawer.setBase(image(4, 4));
    const f = allOn();
    const warn = console.warn;
    const warned: unknown[][] = [];
    console.warn = (...args: unknown[]) => warned.push(args);
    try {
      drawer.drawPanes(f, { width: 20, height: 10 }, [BEFORE, AFTER]);
      assert.equal(warned.length, 1, `${drawer.mode}: one warning`);
      assert.match(String(warned[0]![0]), /photo size/i, drawer.mode);
      drawer.drawPanes(f, { width: 20, height: 10 }, [BEFORE, AFTER]);
      drawer.setEyes([], PHOTO);
      drawer.drawPanes(f, { width: 20, height: 10 }, [BEFORE, AFTER]);
      assert.equal(warned.length, 1, `${drawer.mode}: not again`);
    } finally {
      console.warn = warn;
    }
    if (drawer.mode === "webgl2") {
      const cut = p.told.cuts.length;
      drawer.drawPanes(f, { width: 20, height: 10 }, [BEFORE]);
      assert.deepEqual(drawUniforms(p.told, 0, cut).uPhoto, [8, 8], "with setEyes the photo's own size");
    }
  }
});
