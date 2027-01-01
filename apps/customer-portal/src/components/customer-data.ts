import { dayLabel } from "./dates";
import { moneyLabel } from "./money";
import type { Plan } from "./plan-words";

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: "customer" | "administrator";
  status: "active" | "suspended";
  emailVerified: boolean;
  plan: Plan;
}
export interface Profile extends Omit<SessionUser, "plan"> { whatsappNumber: string }
export interface Session { user: SessionUser | null }
export interface Page<T> { count: number; next: string | null; previous: string | null; results: T[] }
export interface Balance {
  available: number;
  reserved: number;
  reservedOffline: number;
  lifetimePurchased: number;
  lifetimeUsed: number;
  currentAllocation: number;
  cycleUsed: number;
  activePlan: { code: string; name: string } | null;
}
export interface JobSummary {
  id: string; operationName: string; creditCost: number;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled" | "needs_review";
  createdAt: string; original: { previewUrl: string }; output: { previewUrl: string } | null;
  resultDetails?: { superseded?: boolean } | null;
}
export interface CreditPackage {
  id: string;
  code: string | null;
  kind: "plan" | "add_on" | "legacy";
  name: string;
  credits: number;
  priceLkr: string;
  amountMinor: number;
  currency: string;
}
export interface PackageList { packages: CreditPackage[]; transferInstructions: string }
export interface Transaction { id: string; kind: string; amount: number; balanceDelta: number; reservedDelta: number; availableAfter: number; createdAt: string; sourceId: string | null }
export interface TopUp {
  id: string; packageId: string; packageName: string; credits: number; amountMinor: number; currency: string;
  reference: string; status: "pending" | "approved" | "rejected"; createdAt: string;
  decidedAt: string | null; decisionNote: string; orderId: string | null;
}
export interface Announcement { id: string; title: string; body: string; publishedAt: string }

export const creditKey = ["credit-summary"] as const;
export const creditPackagesKey = ["credit-packages"] as const;
export const creditTransactionsKey = ["credit-transactions"] as const;
export const sessionKey = ["customer-session"] as const;
export const topupKey = ["customer-topups"] as const;

export function dateLabel(value: string) {
  return dayLabel(value);
}

export function formatLkr(amountMinor: number) {
  return moneyLabel(amountMinor);
}

export function titleCase(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}
