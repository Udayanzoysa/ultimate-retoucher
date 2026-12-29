import type { Issuance } from "../../shared/contracts";
import { formatDate } from "../../shared/format.ts";

/** Plain name for an issuance status, in any letter case; unknown ones are spaced out. */
export function issuanceStatusLabel(status: string): string {
  const key = (status ?? "").trim().toLowerCase();
  if (!key) return "—";
  if (key === "superseded") return "Replaced";
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function deviceKeyLine(deviceKeySetAt: string | null): string {
  const when = formatDate(deviceKeySetAt);
  return when === "—" ? "No device key yet" : `Device key set ${when}`;
}

const count = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) ? String(n) : "—");

export function issuanceCells(issuance: Issuance): { status: string; issued: string; expires: string; budget: string; spent: string } {
  return {
    status: issuanceStatusLabel(issuance.status),
    issued: formatDate(issuance.issuedAt),
    expires: formatDate(issuance.expiresAt),
    budget: count(issuance.budget),
    spent: count(issuance.spent),
  };
}

/** The unpaid offline exports line for a computer card; nothing at zero or when the server leaves the count out. */
export function unpaidLine(unpaid: number | undefined): string | null {
  return typeof unpaid === "number" && Number.isFinite(unpaid) && unpaid > 0 ? `Unpaid offline exports: ${unpaid}` : null;
}
