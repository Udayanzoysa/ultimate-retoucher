import { colomboToday } from "../../shared/format.ts";

export type Report = {
  moneyIn: { currency: string; amount: string; orders: number; legacyTopUps: number }[];
  creditsSold: number;
  creditsUsed: number;
  toolsUsed: Record<string, number>;
  activeCustomers: number;
};

/** The first day of this Sri Lanka month to today. */
export function defaultRange(now: Date): { from: string; to: string } {
  const to = colomboToday(now);
  return { from: `${to.slice(0, 8)}01`, to };
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MOST_DAYS = 366;

function dayNumber(value: string): number | null {
  const match = DAY.exec(value);
  if (!match) return null;
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const date = new Date(time);
  // Reject days that do not exist, like 2026-02-30.
  if (date.getUTCMonth() !== Number(match[2]) - 1) return null;
  return time / 86_400_000;
}

/** A line to show when the two days can’t be sent, or null when they are fine. */
export function rangeProblem(from: string, to: string): string | null {
  const first = dayNumber(from);
  const last = dayNumber(to);
  if (first === null || last === null) return "Choose the first and last day.";
  if (last < first) return "The last day must not be before the first day.";
  if (last - first + 1 > MOST_DAYS) return "Choose at most 366 days.";
  return null;
}

const toolNames: Record<string, string> = {
  heal: "Heal & Blemish",
  volume: "Portrait Volume",
  dodge_burn: "Dodge & Burn",
  skin_tone: "Skin Tone",
  fabric: "Fabric",
};

export const toolLabel = (key: string): string => toolNames[key] ?? key.replace(/_/g, " ");

/** The tools, most used first, then by name. */
export function toolRows(tools: Record<string, number>): { label: string; count: number }[] {
  return Object.entries(tools)
    .map(([key, count]) => ({ label: toolLabel(key), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
