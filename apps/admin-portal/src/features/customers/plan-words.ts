import type { Plan, PlanGrant } from "../../shared/contracts.ts";
import { colomboToday, formatDate } from "../../shared/format.ts";
import { canChangePlan, type StaffRole } from "../../shared/roles.ts";

export type PlanAction = "give" | "end";

export const planLabel = (plan: Plan): string => plan === "pro" ? "Pro" : "Free";

/** The plan button a staff member gets: Give Pro for a Free account, End Pro for a Pro one. */
export function planAction(role: StaffRole, plan: Plan): PlanAction | null {
  if (!canChangePlan(role)) return null;
  return plan === "pro" ? "end" : "give";
}

export function grantState(grant: Pick<PlanGrant, "startsAt" | "endsAt" | "revokedAt">, now: Date): string {
  if (grant.revokedAt) return "Ended by staff";
  if (grant.endsAt && new Date(grant.endsAt) <= now) return "Ended";
  return new Date(grant.startsAt) > now ? "Starts later" : "Active";
}

export function grantEnd(grant: Pick<PlanGrant, "endsAt" | "revokedAt">): string {
  const end = grant.revokedAt ?? grant.endsAt;
  return end ? formatDate(end) : "No end date";
}

const sources: Record<string, string> = { staff: "Staff", order: "Order", seed: "Set up" };
export const grantSourceLabel = (source: string): string => sources[source] ?? source;

/** The optional end day of a new grant: Pro lasts to the end of that Sri Lanka day. */
export function parseEndDay(day: string, now: Date): { endsAt: string | null } | { problem: string } {
  if (!day) return { endsAt: null };
  const time = Date.parse(`${day}T00:00:00Z`);
  // A day that does not exist (30 February) moves to another one when read back.
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== day) return { problem: "Choose a real end date, or leave it empty." };
  if (day < colomboToday(now)) return { problem: "The end date must be today or later." };
  return { endsAt: `${day}T23:59:59+05:30` };
}
