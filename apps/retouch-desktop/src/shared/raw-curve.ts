export const CURVE_CHANNELS = ["rgb", "red", "green", "blue"] as const;
export type CurveChannel = typeof CURVE_CHANNELS[number];
export type CurvePoint = [input: number, output: number];
export type ToneCurve = {
  splits: [number, number, number];
  regions: [number, number, number, number];
  points: Record<CurveChannel, CurvePoint[]>;
  refinement: number;
};

const MAX = 1000;
export const DEFAULT_CURVE: ToneCurve = {
  splits: [250, 500, 750],
  regions: [0, 0, 0, 0],
  points: { rgb: [[0, 0], [MAX, MAX]], red: [[0, 0], [MAX, MAX]], green: [[0, 0], [MAX, MAX]], blue: [[0, 0], [MAX, MAX]] },
  refinement: 0,
};

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((key) => Object.hasOwn(v, key));
const ints = (v: unknown, length: number, min: number, max: number): v is number[] =>
  Array.isArray(v) && v.length === length && Array.from(v).every((n) => Number.isInteger(n) && n >= min && n <= max);

export function parseCurve(value: unknown): ToneCurve | null {
  if (!record(value) || !exact(value, ["splits", "regions", "points", "refinement"])) return null;
  const { splits, regions, points, refinement } = value;
  if (!ints(splits, 3, 0, MAX) || !ints(regions, 4, -100, 100) || !ints([refinement], 1, 0, 100)) return null;
  const bounds = [0, ...splits, MAX];
  if (bounds.slice(1).some((n, i) => n - bounds[i]! < 50) || !record(points) || !exact(points, CURVE_CHANNELS)) return null;
  const lines = {} as ToneCurve["points"];
  for (const channel of CURVE_CHANNELS) {
    const line = points[channel];
    if (!Array.isArray(line) || line.length < 2 || line.length > 16 || !Array.from(line).every((p) => ints(p, 2, 0, MAX))) return null;
    const coords = line as CurvePoint[];
    if (coords[0]![0] !== 0 || coords.at(-1)![0] !== MAX || coords.some(([x], i) => i > 0 && x <= coords[i - 1]![0])) return null;
    lines[channel] = coords.map(([x, y]) => [x, y]);
  }
  return { splits: [...splits] as ToneCurve["splits"], regions: [...regions] as ToneCurve["regions"], points: lines, refinement: refinement as number };
}

/** Uses the canonical ordering produced by parseCurve. */
export const sameCurve = (a?: ToneCurve, b?: ToneCurve) => JSON.stringify(a ?? DEFAULT_CURVE) === JSON.stringify(b ?? DEFAULT_CURVE);

export const curveUnit = (value: number) => Math.round(Math.max(0, Math.min(MAX, value)));

export function curveOutput(line: readonly CurvePoint[], input: number): number {
  const right = line.findIndex(([x]) => x >= input);
  if (right < 1) return line[right === 0 ? 0 : line.length - 1]![1];
  const [a, b] = [line[right - 1]!, line[right]!];
  return a[1] + (b[1] - a[1]) * (input - a[0]) / (b[0] - a[0]);
}

export function setCurvePoint(line: CurvePoint[], index: number, input: number, output: number): CurvePoint[] {
  return line.map((point, i) => {
    if (i !== index) return point;
    const x = i === 0 || i === line.length - 1 ? point[0] :
      Math.min(line[i + 1]![0] - 1, Math.max(line[i - 1]![0] + 1, curveUnit(input)));
    return [x, curveUnit(output)];
  });
}

export function adjustCurveAtTone(curve: ToneCurve, input: number, delta: number): ToneCurve {
  const x = curveUnit(input);
  const line = curve.points.rgb;
  const nearest = line.reduce((best, point, i) => Math.abs(point[0] - x) < Math.abs(line[best]![0] - x) ? i : best, 0);
  const anchor = line[nearest]!;
  const rgb = Math.abs(anchor[0] - x) <= 15 || line.length === 16
    ? setCurvePoint(line, nearest, anchor[0], anchor[1] + delta)
    : [...line, [x, curveUnit(curveOutput(line, x) + delta)] as CurvePoint].sort((a, b) => a[0] - b[0]);
  return { ...curve, points: { ...curve.points, rgb } };
}

export const writeCurvePreset = (curve: ToneCurve) => JSON.stringify({ v: 1, curve });
export function readCurvePreset(text: string): ToneCurve | null {
  try {
    const value: unknown = JSON.parse(text);
    return record(value) && exact(value, ["v", "curve"]) && value.v === 1 ? parseCurve(value.curve) : null;
  } catch {
    return null;
  }
}
