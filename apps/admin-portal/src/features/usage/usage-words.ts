import type { ComputeRow, ComputeUsage, VendorUsage } from "../../shared/contracts.ts";
import { colomboToday, formatDate, simulatedBilling } from "../../shared/format.ts";
import { engineName } from "../jobs/job-words.ts";
import { planLabel } from "../customers/plan-words.ts";

export type Line = { label: string; value: string; note?: string };

export const countWords = (n: number): string => n.toLocaleString("en-US");

const oneDecimal = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function sizeWords(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const mb = bytes / 1024 ** 2;
  if (mb < 0.1) return "Under 0.1 MB";
  return mb < 1024 ? `${oneDecimal(mb)} MB` : `${oneDecimal(mb / 1024)} GB`;
}

export function hoursMinutes(seconds: number): string {
  if (seconds <= 0) return "0 min";
  if (seconds < 60) return "Under 1 min";
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${countWords(Math.floor(minutes / 60))} h ${minutes % 60} min`;
}

export const vendorCounts = (usage: VendorUsage): Line[] => [
  { label: "Accepted", value: countWords(usage.accepted) },
  { label: "Finished", value: countWords(usage.completed) },
  { label: "Failed", value: countWords(usage.failed) },
  { label: "Overdue", value: countWords(usage.overdue) },
  { label: "Sent again", value: countWords(usage.resent) },
];

/** What the vendor charged us and what customers were charged: two numbers, never one taken from the other. */
export const creditLines = (usage: VendorUsage): Line[] => [
  { label: "Vendor credits", value: countWords(usage.vendorCredits) },
  { label: "Customer credits charged for these jobs", value: countWords(usage.customerCreditsCaptured), ...simulatedBilling(usage) },
];

export const simulatedLines = (usage: VendorUsage): Line[] => [
  { label: "Simulated: accepted", value: countWords(usage.simulated.accepted) },
  { label: "Simulated: vendor credits", value: countWords(usage.simulated.vendorCredits) },
];

/** Jobs given up without knowing whether the vendor did them; null when there are none. */
export const uncertainWords = ({ uncertainReleased = 0 }: VendorUsage): string | null =>
  uncertainReleased > 0 ? `Released without an answer: ${countWords(uncertainReleased)}. Each may have cost one vendor credit.` : null;

const gateReasons: Record<string, string> = {
  rate_limited: "rate limit",
  quota: "vendor credits used up",
  uncertain: "the vendor’s answers are failing",
  vendor_key: "the vendor refused our key",
};

export function gateWords(gate: VendorUsage["gate"], now: Date): string {
  if (!gate.pausedUntil || new Date(gate.pausedUntil) <= now) return "Submissions are not paused.";
  const why = gate.reason ? `: ${gateReasons[gate.reason] ?? gate.reason.replace(/_/g, " ")}` : "";
  return `Submissions paused until ${formatDate(gate.pausedUntil)}${why}`;
}

export const computeRows = (rows: ComputeRow[]) => rows.map((row) => ({
  key: `${row.plan}-${row.engine}-${row.simulated ? "simulated" : "real"}`,
  plan: planLabel(row.plan),
  engine: engineName(row.engine),
  ...(row.simulated ? { note: "Simulated" } : {}),
  jobs: countWords(row.jobs),
  failed: countWords(row.failed),
  processing: hoursMinutes(row.wallSeconds),
  cpu: hoursMinutes(row.cpuSeconds),
  megapixels: oneDecimal(row.megapixels),
  output: sizeWords(row.outputBytes),
}));

export const storageRows = (storage: ComputeUsage["storage"]) => (["free", "pro"] as const).map((plan) => ({
  plan: planLabel(plan),
  count: countWords(storage[plan].total.count),
  size: sizeWords(storage[plan].total.bytes),
}));

/** The stored files are counted now and then, not for the days chosen. */
export const countedWords = (storageAsOf: string): string => `Counted ${formatDate(storageAsOf)}`;

/** The last 30 Sri Lanka days, today included. */
export function defaultRange(now: Date): { from: string; to: string } {
  return { from: colomboToday(new Date(now.getTime() - 29 * 86_400_000)), to: colomboToday(now) };
}
