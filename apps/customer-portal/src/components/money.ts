const amount = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;

/** Reads the API’s decimal string ("17900.50") as whole cents, by string handling only. */
export function toMinor(value: string): number {
  const found = amount.exec(value);
  if (!found) throw new RangeError(`Not an amount: ${JSON.stringify(value)}`);
  const [, sign, whole, cents = ""] = found;
  const minor = Number(whole) * 100 + Number(cents.padEnd(2, "0"));
  return sign ? -minor : minor;
}

/** Whole cents as the API’s decimal string: 1770050 → "17700.50". */
export function decimalLabel(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const value = Math.abs(minor);
  return `${sign}${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}`;
}

/** "LKR 6,900" for whole amounts, "LKR 17,900.50" when there are cents. */
export function moneyLabel(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const value = Math.abs(minor);
  const whole = String(Math.floor(value / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = value % 100;
  return `${sign}LKR ${whole}${cents ? `.${String(cents).padStart(2, "0")}` : ""}`;
}
