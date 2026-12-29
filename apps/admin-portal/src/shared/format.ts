// Sri Lanka time is UTC+05:30 all year (no daylight saving), so these never depend on the computer's time zone.
const COLOMBO_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const grouped = (whole: string) => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const colombo = (instant: Date) => new Date(instant.getTime() + COLOMBO_OFFSET_MS);
const dayWords = (c: Date) => `${c.getUTCDate()} ${MONTHS[c.getUTCMonth()]} ${c.getUTCFullYear()}`;

export function formatMoney(amount: string, currency: string): string {
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(cents)) return `${currency} ${amount}`;
  const sign = cents < 0 ? "\u2212" : "";
  const abs = Math.abs(cents);
  return `${currency} ${sign}${grouped(String(Math.floor(abs / 100)))}.${pad(abs % 100)}`;
}

export function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "—";
  const c = colombo(instant);
  return `${dayWords(c)}, ${pad(c.getUTCHours())}:${pad(c.getUTCMinutes())}`;
}

export function formatDay(value: string): string {
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (plain) return `${Number(plain[3])} ${MONTHS[Number(plain[2]) - 1]} ${plain[1]}`;
  const instant = new Date(value);
  return Number.isNaN(instant.getTime()) ? "—" : dayWords(colombo(instant));
}

export function creditCount(n: number): string {
  return `${grouped(String(n))} ${n === 1 ? "credit" : "credits"}`;
}

export function signedCount(n: number): string {
  if (n === 0) return "0";
  return `${n > 0 ? "+" : "\u2212"}${grouped(String(Math.abs(n)))}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return "Under 1 KB";
  if (n < 1024 ** 2) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

export function colomboToday(now: Date): string {
  const c = colombo(now);
  return `${c.getUTCFullYear()}-${pad(c.getUTCMonth() + 1)}-${pad(c.getUTCDate())}`;
}

/** The note beside customers’ credit numbers while the server says billing is simulated; nothing when it doesn’t say. */
export const simulatedBilling = (answer: { billingSimulated?: boolean }): { note?: string } =>
  answer.billingSimulated === true ? { note: "Simulated billing" } : {};
