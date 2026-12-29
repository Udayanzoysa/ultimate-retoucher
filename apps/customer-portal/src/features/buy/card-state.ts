import type { Order } from "./buy-data.ts";

/** How long the page watches a started card try (refetching every 3 seconds) before it says it has not heard back. */
export const watchMs = 60_000;
/** Cancel is hidden while the latest card try started less than this long ago. */
export const cancelHoldMs = 30 * 60_000;

export type CardState = { kind: "pay" } | { kind: "watching" } | { kind: "stale" } | { kind: "failed" };
type CardOrder = Pick<Order, "method" | "cardPayment">;

/**
 * What the card order page shows, from the latest card try the server recorded.
 * `watchStartedAt` is when this page first saw the started try (ms), or null if it has not yet.
 */
export function cardState(order: CardOrder, now: number, watchStartedAt: number | null): CardState {
  const latest = order.cardPayment;
  if (!latest) return { kind: "pay" };
  if (latest.status === "failed") return { kind: "failed" };
  if (latest.status !== "started") return { kind: "pay" };
  return watchStartedAt !== null && now - watchStartedAt >= watchMs ? { kind: "stale" } : { kind: "watching" };
}

export function cardWords(state: CardState): string | null {
  switch (state.kind) {
    case "watching": return "Waiting for the card company…";
    case "stale": return "We haven’t heard from the card company yet. If money left your account, wait a few minutes before you pay again.";
    case "failed": return "That card payment didn’t go through. You can try again.";
    default: return null;
  }
}

/** True while a card payment may still be going through: Cancel stays out of reach. */
export function cancelHidden(order: Pick<CardOrder, "cardPayment">, now: number): boolean {
  const latest = order.cardPayment;
  return latest?.status === "started" && now - Date.parse(latest.startedAt) < cancelHoldMs;
}

export function cancelDialogWords(order: CardOrder): string {
  const first = order.method === "card" && order.cardPayment !== null
    ? "If a card payment for this order still goes through, we refund it."
    : "No money is taken.";
  return `${first} You can place a new order any time.`;
}
