import { creditCount } from "../../components/balance-words.ts";
import type { TopUp } from "../../components/customer-data.ts";

/** Old top-up requests stay visible; a rejected one is tried again by buying on the buy page. */
export function paymentNext(request: Pick<TopUp, "status" | "credits" | "decisionNote">): { line: string; retryHref: "/buy" | null } {
  if (request.status === "pending") return { line: "We’re checking your payment. Credits are added when it’s approved.", retryHref: null };
  const note = request.decisionNote.trim();
  if (request.status === "approved") return { line: `${creditCount(request.credits)} added to your balance.${note ? ` Note: ${note}` : ""}`, retryHref: null };
  return { line: note ? `Not approved: ${note}` : "Not approved. No credits were added.", retryHref: "/buy" };
}

/** Bank slips that belong to orders are shown with the order, not as old top-ups. */
export function oldTopUps<T extends { orderId: string | null }>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.orderId === null);
}
