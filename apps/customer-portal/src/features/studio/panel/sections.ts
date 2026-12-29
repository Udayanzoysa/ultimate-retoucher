import { creditCount } from "../../../components/balance-words.ts";

export const sectionOrder: readonly string[] = [
  "PIMPLE_BLEMISH_REMOVAL",
  "SKIN_RETOUCHING",
  "DODGE_BURN",
  "PORTRAIT_VOLUME",
  "FABRIC_RETOUCHING",
  "EYE_VESSELS",
  "EYE_BRILLIANCE",
  "COLOR_CORRECTION",
  "REFERENCE_COLOR_MATCHING",
  "SKIN_MASK",
];

export function orderTools<T extends { code: string }>(tools: readonly T[]): T[] {
  const known = sectionOrder.flatMap((code) => tools.filter((tool) => tool.code === code));
  const unknown = tools.filter((tool) => !sectionOrder.includes(tool.code));
  return [...known, ...unknown];
}

export function costWords(creditCost: number): string {
  return creditCost === 0 ? "No charge" : creditCount(creditCost);
}
