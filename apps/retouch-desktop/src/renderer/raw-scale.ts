import { RAW_LIMITS, RAW_WORDS, rawValue, type ControlKey } from "../shared/raw.ts";

/**
 * The numbers of the Camera RAW controls: how they are written and read, how far a key moves them, and where the
 * Temperature slider puts a Kelvin value. A range input has whole positions with step 1, so no float dust gets in.
 */

/** How far an arrow key moves a control, alone and with Shift. */
const STEPS: Readonly<Record<ControlKey, readonly [number, number]>> = {
  exposure: [0.05, 0.5], contrast: [1, 10], highlights: [1, 10], shadows: [1, 10], whites: [1, 10], blacks: [1, 10],
  temp: [50, 500], tint: [1, 10], saturation: [1, 10],
};
/** Positions of the Temperature slider, from 2000 K to 50,000 K on a logarithmic scale. */
const TEMP_POSITIONS = 10000;
const { min: COLDEST, max: HOTTEST } = RAW_LIMITS.temp;

/** "+0.35", "0.00", "−1.00"; "+25", "0", "−40"; "5122" for Temperature; "—" when the number is not known. */
export function formatValue(control: ControlKey, value: number | null): string {
  if (value === null) return RAW_WORDS.unknown;
  const digits = Math.abs(value).toFixed(RAW_LIMITS[control].decimals);
  const sign = control === "temp" || Number(digits) === 0 ? "" : value > 0 ? "+" : "\u2212";
  return sign + digits;
}

/** The number a typed text means, in range and on its step; null when it is empty or no number. "5.5k" is 5500 K, "5500K" too. */
export function parseValue(control: ControlKey, text: string): number | null {
  let typed = text.trim().replace(/[\u2212\u2013]/g, "-");
  const withK = control === "temp" && /k$/i.test(typed);
  if (withK) typed = typed.replace(/\s*k$/i, "");
  // In a whole number a comma, point or space before exactly three digits is a thousands sign, but not after a lone 0 or four or more digits.
  if (RAW_LIMITS[control].decimals === 0 && /^[+-]?[1-9]\d{0,2}([.,\s]\d{3})+$/.test(typed)) typed = typed.replace(/[.,\s]/g, "");
  typed = typed.replace(",", ".");
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(typed)) return null;
  const number = Number(typed);
  return rawValue(control, withK && number < 100 ? number * 1000 : number); // under 100 the K means thousands
}

/** What a number box sends when it is left or Enter is pressed: null for an unreadable text and for the value it shows already. */
export function typedValue(control: ControlKey, text: string, shown: number | null): number | null {
  const value = parseValue(control, text);
  return value === shown ? null : value;
}

export function stepValue(control: ControlKey, value: number, way: 1 | -1, big: boolean): number {
  return rawValue(control, value + way * STEPS[control][big ? 1 : 0]);
}

/** The value after a key on the slider; null for a key that is not the slider's. Page Up and Page Down take the big step. */
export function keyValue(control: ControlKey, key: string, shift: boolean, value: number): number | null {
  switch (key) {
    case "ArrowRight": case "ArrowUp": return stepValue(control, value, 1, shift);
    case "ArrowLeft": case "ArrowDown": return stepValue(control, value, -1, shift);
    case "PageUp": return stepValue(control, value, 1, true);
    case "PageDown": return stepValue(control, value, -1, true);
    case "Home": return RAW_LIMITS[control].min;
    case "End": return RAW_LIMITS[control].max;
    default: return null;
  }
}

/** The range input's ends. */
export function positions(control: ControlKey): { min: number; max: number } {
  if (control === "temp") return { min: 0, max: TEMP_POSITIONS };
  const { min, max, decimals } = RAW_LIMITS[control];
  return { min: min * 10 ** decimals, max: max * 10 ** decimals };
}

export function toPosition(control: ControlKey, value: number): number {
  if (control === "temp") return Math.round((TEMP_POSITIONS * Math.log(value / COLDEST)) / Math.log(HOTTEST / COLDEST));
  return Math.round(value * 10 ** RAW_LIMITS[control].decimals);
}

export function fromPosition(control: ControlKey, position: number): number {
  if (control === "temp") return rawValue("temp", COLDEST * (HOTTEST / COLDEST) ** (position / TEMP_POSITIONS));
  return rawValue(control, position / 10 ** RAW_LIMITS[control].decimals);
}
