const numbers = new Intl.NumberFormat("en-LK");

export function creditCount(value: number): string {
  return `${numbers.format(value)} ${value === 1 ? "credit" : "credits"}`;
}

export function balanceDetail(balance: { available: number; reserved: number }): string {
  const available = `${numbers.format(balance.available)} available`;
  return balance.reserved > 0 ? `${available} · ${numbers.format(balance.reserved)} reserved` : available;
}
