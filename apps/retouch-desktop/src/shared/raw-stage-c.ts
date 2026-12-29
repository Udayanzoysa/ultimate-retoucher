/** Optional Camera RAW v2 recipe controls. Python validates the same integer ranges and defaults. */
export const STAGE_C_CONTROLS = {
  effects: {
    texture: ["Texture",-100,100,0],
    clarity: ["Clarity",-100,100,0],
    dehaze: ["Dehaze",-100,100,0],
    vignette: ["Vignette",-100,100,0],
    vignetteHighlights: ["Highlight protection",0,100,0],
    vignetteRoundness: ["Vignette roundness",-100,100,0],
    vignetteFeather: ["Vignette feather",0,100,60],
    grain: ["Grain",0,100,0],
    grainSize: ["Grain size",0,100,25],
    grainRoughness: ["Grain roughness",0,100,50],
  },
  detail: {
    sharpen: ["Sharpening",0,150,0],
    radius: ["Sharpening radius (tenths of a pixel)",5,30,10],
    detail: ["Sharpening detail",0,100,25],
    masking: ["Edge masking",0,100,0],
    luminanceNoise: ["Luminance noise reduction",0,100,0],
    colorNoise: ["Color noise reduction",0,100,0],
  },
  optics: {
    correction: ["Automatic lens correction", 0, 2, 0, ["Off", "Embedded DNG", "Lens profile"]],
    distortion: ["Lens distortion",-100,100,0],
    lensVignette: ["Lens falloff",-100,100,0],
    autoCa: ["Auto chromatic aberration correction",0,1,0],
    redCyan: ["Red / cyan fringe",-100,100,0],
    blueYellow: ["Blue / yellow fringe",-100,100,0],
    defringe: ["Defringe",0,100,0],
  },
  geometry: {
    top: ["Crop top (%)",0,99,0],
    right: ["Crop right (%)",0,99,0],
    bottom: ["Crop bottom (%)",0,99,0],
    left: ["Crop left (%)",0,99,0],
    aspect: ["Crop aspect",0,5,0,["Free","1:1","4:3","3:2","16:9","2:3"]],
    rotation: ["Rotate",0,3,0,["0°","90° clockwise","180°","90° counterclockwise"]],
    flipHorizontal: ["Flip horizontally",0,1,0],
    flipVertical: ["Flip vertically",0,1,0],
    straighten: ["Straighten (degrees)",-45,45,0],
    upright: ["Upright",0,3,0,["Off","Level","Vertical","Full"]],
    horizontal: ["Horizontal perspective",-100,100,0],
    vertical: ["Vertical perspective",-100,100,0],
    constrain: ["Constrain crop",0,1,0],
  },
} as const;

export type StageCGroup = keyof typeof STAGE_C_CONTROLS;
export type StageC = { [Group in StageCGroup]?: Partial<Record<keyof (typeof STAGE_C_CONTROLS)[Group], number>> };
type Control = readonly [string, number, number, number, (readonly string[])?];
export const stageCGroups = Object.keys(STAGE_C_CONTROLS) as StageCGroup[];
export const stageCControls = (group: StageCGroup): Record<string, Control> => STAGE_C_CONTROLS[group];

export function parseStageC(recipe: Record<string, unknown>): StageC | null {
  const result: StageC = {};
  for (const group of stageCGroups) {
    if (!Object.hasOwn(recipe, group)) continue;
    const value = recipe[group];
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const input = value as Record<string, unknown>;
    const fields = stageCControls(group);
    if (Object.keys(input).some((key) => !Object.hasOwn(fields, key))) return null;
    const block: Record<string, number> = {};
    for (const [key, [, min, max, initial]] of Object.entries(fields)) {
      if (!Object.hasOwn(input, key)) continue;
      const number = input[key];
      if (typeof number !== "number" || !Number.isInteger(number) || number < min || number > max) return null;
      if (number !== initial) block[key] = number + 0;
    }
    if (group === "geometry" && ((block.left ?? 0) + (block.right ?? 0) >= 100 ||
      (block.top ?? 0) + (block.bottom ?? 0) >= 100)) return null;
    if (Object.keys(block).length) result[group] = block;
  }
  return result;
}

export function sameStageC(a: StageC, b: StageC): boolean {
  return stageCGroups.every((group) => {
    const left: Record<string, number> = a[group] ?? {};
    const right: Record<string, number> = b[group] ?? {};
    return Object.entries(stageCControls(group)).every(([key, [, , , initial]]) =>
      (left[key] ?? initial) === (right[key] ?? initial));
  });
}

export function framingOf(recipe: StageC | { v: 1 }) {
  if ("v" in recipe && recipe.v === 1) return {};
  const { geometry, optics } = recipe as StageC;
  return {
    ...geometry,
    ...(optics?.correction ? { correction: optics.correction } : {}),
    ...(optics?.distortion ? { distortion: optics.distortion } : {}),
    ...(optics?.autoCa ? { autoCa: optics.autoCa } : {}),
    ...(optics?.redCyan ? { redCyan: optics.redCyan } : {}),
    ...(optics?.blueYellow ? { blueYellow: optics.blueYellow } : {}),
  };
}

export function hasRawCrop(recipe: StageC | { v: 1 }): boolean {
  if ("v" in recipe && recipe.v === 1) return false;
  const geometry = (recipe as StageC).geometry;
  return !!(geometry?.top || geometry?.right || geometry?.bottom || geometry?.left || geometry?.aspect);
}

export function sameFraming(a: StageC | { v: 1 }, b: StageC | { v: 1 }): boolean {
  const left = framingOf(a);
  const right = framingOf(b);
  return Object.keys(left).length === Object.keys(right).length
    && Object.entries(left).every(([key, value]) => Object.hasOwn(right, key) && right[key as keyof typeof right] === value);
}
