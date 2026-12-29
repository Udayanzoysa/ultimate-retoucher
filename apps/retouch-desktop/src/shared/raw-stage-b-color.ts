export const colorBands = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"] as const;
export type ColorBand = typeof colorBands[number];
export const colorAxes = ["hue", "saturation", "luminance"] as const;
export const gradingTones = ["shadows", "midtones", "highlights"] as const;
export const primaries = ["red", "green", "blue"] as const;

const bandHue = [0, 30, 60, 120, 180, 240, 280, 320];
export const nearestColorBand = (hue: number): ColorBand => {
  const distances = bandHue.map((center) => Math.abs(((hue - center + 540) % 360) - 180));
  return colorBands[distances.indexOf(Math.min(...distances))]!;
};

export const titled = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);
export const colorField = (prefix: string, axis: string): string => prefix + titled(axis);
type ColorControl = readonly [min: number, max: number, initial: number];
const signed = [-100, 100, 0] as const;
const hueShift = [-180, 180, 0] as const;
const absoluteHue = [0, 359, 0] as const;
const unsigned = [0, 100, 0] as const;
const enabled = [0, 1, 0] as const;
const axisControl = (axis: string) => axis === "hue" ? hueShift : signed;

const controls = {
  vibrance: { amount: signed },
  hsl: Object.fromEntries(colorBands.flatMap((band) => colorAxes.map((axis) => [colorField(band, axis), axisControl(axis)]))),
  pointColor: {
    enabled, sampleHue: absoluteHue, sampleSaturation: [0, 100, 50], sampleLightness: [0, 100, 50],
    range: [1, 100, 35], hue: hueShift, saturation: signed, luminance: signed,
  },
  colorGrading: {
    ...Object.fromEntries(gradingTones.flatMap((tone) => colorAxes.map((axis) =>
      [colorField(tone, axis), axis === "hue" ? absoluteHue : axis === "saturation" ? unsigned : signed]))),
    blending: [0, 100, 50], balance: signed,
  },
  calibration: {
    ...Object.fromEntries(primaries.flatMap((primary) => ["hue", "saturation"].map((axis) => [colorField(primary, axis), signed]))),
    shadowTint: signed,
  },
  bwMix: { enabled, ...Object.fromEntries(colorBands.map((band) => [band, signed])) },
} satisfies Record<string, Record<string, ColorControl>>;

export type ColorGroup = keyof typeof controls;
export type StageBColor = Partial<Record<ColorGroup, Readonly<Record<string, number>>>>;
export const stageBColorGroups = Object.keys(controls) as ColorGroup[];
export const colorControls = (group: ColorGroup): Readonly<Record<string, ColorControl>> => controls[group];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function parseStageBColor(recipe: Record<string, unknown>): StageBColor | null {
  const result: StageBColor = {};
  for (const group of stageBColorGroups) {
    if (!Object.hasOwn(recipe, group)) continue;
    const input = recipe[group];
    if (!isRecord(input)) return null;
    const clean: Record<string, number> = {};
    const fields = colorControls(group);
    for (const [key, value] of Object.entries(input)) {
      if (!Object.hasOwn(fields, key) || typeof value !== "number" || !Number.isInteger(value)) return null;
      const [min, max, initial] = fields[key]!;
      if (value < min || value > max) return null;
      if (value !== initial) clean[key] = value + 0;
    }
    if (Object.keys(clean).length) result[group] = clean;
  }
  return result;
}

export function sameStageBColor(a: StageBColor, b: StageBColor): boolean {
  return stageBColorGroups.every((group) => {
    const first = a[group];
    const second = b[group];
    return first === second || Object.entries(colorControls(group)).every(([key, [, , initial]]) =>
      (first?.[key] ?? initial) === (second?.[key] ?? initial));
  });
}
