import { formatDate } from "../../shared/format.ts";

export type LicenceStatusFilter = "all" | "active" | "ended" | "revoked";
export const licenceStatusFilters: LicenceStatusFilter[] = ["all", "active", "ended", "revoked"];

export const licenceStatusFilter = (value: string | null): LicenceStatusFilter =>
  value === "active" || value === "ended" || value === "revoked" ? value : "all";

export function licenceTitle(licence: { kind: string; places: unknown[] }): string {
  const count = licence.places.length;
  return `${licence.kind === "trial" ? "Free trial" : "Full licence"} · ${count} ${count === 1 ? "computer" : "computers"}`;
}

export function licenceStatusLabel(status: string): string {
  return status === "active" ? "Active" : status === "ended" ? "Ended" : status === "revoked" ? "Revoked" : status;
}

export function cooldownLine(cooldownUntil: string | null, now: Date): string | null {
  if (!cooldownUntil) return null;
  const until = new Date(cooldownUntil);
  if (Number.isNaN(until.getTime()) || until.getTime() <= now.getTime()) return null;
  return `24-hour wait until ${formatDate(cooldownUntil)}. No new computer can take a place on this licence, and the customer can’t free a place until then.`;
}

export function osLabel(os: string): string {
  return os === "windows" ? "Windows" : os === "mac" ? "Mac" : os;
}

/** The list address on the server; empty values and the "all" filter are left out. */
export function licencesPath({ search, status, customer, page }: { search: string; status: string; customer: string; page: number }): string {
  const parts = [`page=${page}`];
  const text = search.trim();
  if (text) parts.push(`search=${encodeURIComponent(text)}`);
  if (status === "active" || status === "ended" || status === "revoked") parts.push(`status=${status}`);
  if (customer) parts.push(`customer=${encodeURIComponent(customer)}`);
  return `/admin/licences/?${parts.join("&")}`;
}

export const computerErrorWords: Record<string, string> = {
  already_blocked: "This computer is already blocked.",
  not_blocked: "This computer isn’t blocked.",
  already_revoked: "This app sign-in has already ended.",
};
