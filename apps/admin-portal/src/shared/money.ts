const LIKE = "Enter an amount like 6900 or 6900.50.";

export function parseAmount(text: string): { amount: string } | { problem: string } {
  const typed = text.trim();
  if (!typed) return { problem: "Enter an amount." };
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(typed)) return { problem: LIKE };
  const [whole, fraction = ""] = typed.replace(/,/g, "").split(".");
  const amount = `${whole.replace(/^0+(?=\d)/, "")}.${fraction.padEnd(2, "0")}`;
  if (toCents(amount) === 0) return { problem: "Enter an amount more than 0." };
  return { amount };
}

export function toCents(amount: string): number {
  const [whole, fraction = ""] = amount.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0").slice(0, 2));
}

export function fromCents(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}
