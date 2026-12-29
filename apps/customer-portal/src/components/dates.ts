const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function numbers(value: string, timeZone: string | undefined) {
  const found: Record<string, number> = {};
  const format = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23", timeZone,
  });
  for (const part of format.formatToParts(new Date(value))) if (part.type !== "literal") found[part.type] = Number(part.value);
  return found;
}

function two(value: number) {
  return String(value % 24).padStart(2, "0");
}

/** `19 Sep 2026` in the browser time zone, or in `timeZone`. */
export function dayLabel(value: string, timeZone?: string): string {
  const p = numbers(value, timeZone);
  return `${p.day} ${months[p.month - 1]} ${p.year}`;
}

/** `14:05` (24-hour) in the browser time zone, or in `timeZone`. */
export function timeLabel(value: string, timeZone?: string): string {
  const p = numbers(value, timeZone);
  return `${two(p.hour)}:${String(p.minute).padStart(2, "0")}`;
}

/** `20 Dec 2026, 14:05`. */
export function dayTimeLabel(value: string, timeZone?: string): string {
  return `${dayLabel(value, timeZone)}, ${timeLabel(value, timeZone)}`;
}
