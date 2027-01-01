import { guarded, type KeyStore } from "../studio/key-store.ts";
import type { PaymentMethod, Product } from "./buy-data.ts";
import type { Cart } from "./cart.ts";

/** What the customer chose on the buy page: product codes, quantities and the payment way. Never a price or an order key. */
export interface KeptOrder { cart: Cart; method: PaymentMethod }

/** This tab’s storage, or memory when the browser blocks it. */
export const orderStorage = guarded(() => window.sessionStorage);

/** Signing out forgets every entry that starts like this (`features/studio/sign-out.ts`). */
const entryName = (customerId: string) => `buy-order:${customerId}`;

export function keepOrder(storage: KeyStore, customerId: string, { cart, method }: KeptOrder): void {
  const items = Object.entries(cart).filter(([, quantity]) => quantity > 0);
  if (items.length) storage.setItem(entryName(customerId), JSON.stringify({ items: Object.fromEntries(items), method }));
  else forgetOrder(storage, customerId);
}

export function forgetOrder(storage: KeyStore, customerId: string): void {
  storage.removeItem(entryName(customerId));
}

/** What was kept, as far as it can still be bought; null when that is nothing, or when the entry can’t be read. */
export function keptOrder(storage: KeyStore, customerId: string, products: readonly Product[]): KeptOrder | null {
  let kept: { items?: Record<string, unknown> | null; method?: unknown } | null;
  try {
    kept = JSON.parse(storage.getItem(entryName(customerId)) ?? "null");
  } catch {
    return null;
  }
  const items = kept?.items;
  const method = kept?.method;
  if (!items || (method !== "card" && method !== "bank_slip")) return null;
  const cart: Record<string, number> = {};
  for (const { code, price } of products) {
    const quantity = items[code];
    if (price && typeof quantity === "number" && Number.isInteger(quantity) && quantity >= 1 && quantity <= 10) cart[code] = quantity;
  }
  return Object.keys(cart).length ? { cart, method } : null;
}
