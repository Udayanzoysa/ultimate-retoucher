import { planRequiredWords } from "./cart.ts";

/** True when the server said the order does not exist (error code `not_found`). */
export function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "not_found";
}

export function buyErrorWords(code: string, message?: string, where: "buy" | "order" = "buy"): { line: string; verify?: true } {
  switch (code) {
    case "price_changed": return { line: "A price changed. Check the new total, then place the order again." };
    case "email_not_verified": return { line: "Please confirm your email address first, then place your order. What you chose stays here.", verify: true };
    case "plan_required": return { line: planRequiredWords };
    case "idempotency_conflict": return { line: "We couldn’t tell if your order was made. Check your orders before you place it again." };
    case "card_payments_unavailable": return { line: where === "order"
      ? "Card payments aren’t available right now. Cancel this order and place a new one with bank slip."
      : "Card payments aren’t available yet. Choose bank slip." };
    default: return { line: message || "We could not complete this. Please try again." };
  }
}

/** The line under the title: only the ways to pay that the server takes, and none before it has answered. */
export function buyIntroWords(methods: { card: boolean } | undefined): string {
  if (!methods) return "Choose what you need, then pay.";
  return `Choose what you need, then pay by ${methods.card ? "card or bank slip" : "bank slip"}.`;
}

const statuses: Record<string, string> = {
  awaiting_payment: "Waiting for payment",
  paid: "Paid",
  cancelled: "Cancelled",
  refunded: "Refunded",
  part_refunded: "Partly refunded",
};

export function orderStatusWords(status: string): string {
  return statuses[status] ?? status.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}

const maxProof = 5 * 1024 * 1024;

export function proofProblem(file: { size: number; type: string }): string | null {
  if (!["image/jpeg", "image/png"].includes(file.type)) return "Use a JPG or PNG file.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > maxProof) return "The file is larger than 5 MB.";
  return null;
}

const orderIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the text from the address looks like an order id (a UUID); anything else is not asked of the server. */
export function isOrderId(id: string): boolean {
  return orderIdPattern.test(id);
}

/** The first text the server sent for a field, looking inside lists and nested fields. */
export function firstFieldError(fieldErrors: unknown): string | null {
  if (typeof fieldErrors === "string") return fieldErrors.trim() ? fieldErrors : null;
  if (Array.isArray(fieldErrors)) {
    for (const item of fieldErrors) {
      const found = firstFieldError(item);
      if (found) return found;
    }
    return null;
  }
  if (typeof fieldErrors === "object" && fieldErrors !== null) {
    for (const value of Object.values(fieldErrors)) {
      const found = firstFieldError(value);
      if (found) return found;
    }
  }
  return null;
}

/** The words for a failed request and whether the products should be loaded again (the server rejected `lines`). */
export function failureWords(
  failure: { code: string; message: string; fieldErrors?: Record<string, unknown> },
  where: "buy" | "order" = "buy",
): { line: string; reloadProducts: boolean } {
  if (failure.code === "validation_error") {
    return {
      line: firstFieldError(failure.fieldErrors) ?? (failure.message || "Check the submitted fields."),
      reloadProducts: failure.fieldErrors !== undefined && "lines" in failure.fieldErrors,
    };
  }
  return { line: buyErrorWords(failure.code, failure.message, where).line, reloadProducts: false };
}

interface Holding { kind: string; credits: number }

function thingsAdded(lines: readonly Holding[]): string {
  const licence = lines.some((line) => line.kind === "licence");
  const credits = lines.reduce((sum, line) => sum + line.credits, 0) > 0 || !licence;
  return licence ? (credits ? "your licence and credits are" : "your licence is") : "credits are";
}

/** What the order page says is added when a bank slip is approved: a licence-only order has no credits. */
export function approvedWords(lines: readonly Holding[]): string {
  const text = `${thingsAdded(lines)} added when it’s approved.`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function checkedBeforeWords(lines: readonly Holding[]): string {
  return `We check it before ${thingsAdded(lines)} added.`;
}

/** A rejected slip’s staff note, then what to do: no second full stop after a note that already ends in one. */
export function rejectedWords(note: string): string {
  const text = note.trim();
  if (!text) return "Not approved. Place a new order.";
  return `Not approved: ${/[.!?]$/.test(text) ? text : `${text}.`} Place a new order.`;
}
