const kindWords: Record<string, string> = {
  order: "Order",
  top_up: "Top-up (old)",
  trial: "Free trial",
  staff_grant: "Added by staff",
  refund: "Refund",
  adjustment: "Changed by staff",
  app_hold: "Held for an app export",
  app_export: "App export",
  app_release: "App export cancelled",
  studio_hold: "Held for the website editor",
  studio_charge: "Website editor",
  studio_release: "Website editor job cancelled",
  offline_hold: "Held for offline exports",
  offline_release: "Offline credits given back",
};

export const kindLabel = (kind: string): string => kindWords[kind] ?? kind.replace(/_/g, " ");

export const typeFilters: { value: string; label: string }[] = [
  { value: "", label: "All" },
  { value: "GRANT", label: "Grants" },
  { value: "RESERVE", label: "Held" },
  { value: "CAPTURE", label: "Charged" },
  { value: "RELEASE", label: "Given back" },
  { value: "ADJUSTMENT", label: "Changed by staff" },
];

const MOST = 1_000_000;

/** A typed number of credits (commas allowed) as the signed change the server takes. */
export function parseCreditChange(direction: "add" | "remove", text: string): { delta: number } | { problem: string } {
  const clean = text.trim().replace(/,/g, "");
  if (!/^\d+$/.test(clean) || Number(clean) === 0) return { problem: "Enter a whole number of credits, like 50." };
  const count = Number(clean);
  if (count > MOST) return { problem: "Enter at most 1,000,000 credits." };
  return { delta: direction === "add" ? count : -count };
}

/** The text an Idempotency-Key is tied to: another customer, change or reason needs a new key. */
export const creditSignature = (customerId: string, delta: number, reason: string) => `${customerId}|${delta}|${reason}`;

export const adjustErrorWords: Record<string, string> = {
  insufficient_credits: "They don’t have that many credits. Remove fewer.",
  idempotency_conflict: "This change was already sent with other values. Close this window and start again.",
};

/** The all-customers list address; empty filters are left out. */
export function creditHistoryPath({ type, customer, from, to, page }: { type: string; customer: string; from: string; to: string; page: number }): string {
  const parts = [`page=${page}`];
  if (type) parts.push(`type=${encodeURIComponent(type)}`);
  if (customer) parts.push(`customer=${encodeURIComponent(customer)}`);
  if (from) parts.push(`from=${encodeURIComponent(from)}`);
  if (to) parts.push(`to=${encodeURIComponent(to)}`);
  return `/admin/credit-transactions/?${parts.join("&")}`;
}
