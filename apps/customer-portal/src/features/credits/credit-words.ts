import { manualAdjustmentCode, retouchSelectionCode, type EditingOperation } from "../studio/api.ts";
import { costWords } from "../studio/panel/sections.ts";

const numbers = new Intl.NumberFormat("en-LK");

export function creditLines(balance: { available: number; reservedOffline?: number }): { label: string; value: string }[] {
  const lines = [{ label: "Available", value: numbers.format(balance.available) }];
  const offline = balance.reservedOffline;
  if (typeof offline === "number" && Number.isFinite(offline) && offline > 0) {
    lines.push({ label: "Reserved for offline use", value: numbers.format(offline) });
  }
  return lines;
}

/** The price list, Manual adjustments last. Several tools together have no fixed price: a quote gives it. */
export function editingRates(operations: readonly Pick<EditingOperation, "id" | "code" | "name" | "creditCost">[]) {
  return [
    ...operations.filter(({ code }) => code !== manualAdjustmentCode && code !== retouchSelectionCode)
      .map(({ id, name, creditCost }) => ({ id, name, price: costWords(creditCost) })),
    { id: manualAdjustmentCode, name: "Manual adjustments", price: costWords(0) },
  ];
}
