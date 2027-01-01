import { decimalLabel, toMinor } from "../../components/money.ts";
import type { PaymentMethod, Product } from "./buy-data.ts";

export type Cart = Readonly<Record<string, number>>;
export interface CartLine { product: Product; quantity: number }

/** The priced products in the cart, in the products’ own order. */
export function cartLines(cart: Cart, products: readonly Product[]): CartLine[] {
  return products.flatMap((product) => {
    const quantity = cart[product.code] ?? 0;
    return quantity > 0 && product.price ? [{ product, quantity }] : [];
  });
}

/** Integer cents: every price is read as cents first, then multiplied and added. */
export function cartTotalMinor(lines: readonly CartLine[]): number {
  return lines.reduce((sum, line) => sum + toMinor(line.product.price?.amount ?? "0") * line.quantity, 0);
}

export function orderBody(cart: Cart, products: readonly Product[], method: PaymentMethod) {
  const lines = cartLines(cart, products);
  return {
    lines: lines.map((line) => ({ code: line.product.code, quantity: line.quantity })),
    method,
    expectedTotal: decimalLabel(cartTotalMinor(lines)),
  };
}

export const planRequiredWords = "Extra credits need a plan. Add a plan pack, or buy a plan first.";

export function cartProblem(cart: Cart, products: readonly Product[], hasActivePlan: boolean): string | null {
  if (Object.values(cart).some((quantity) => !Number.isInteger(quantity) || quantity < 0 || quantity > 10)) return "You can buy 1 to 10 of each item.";
  const lines = cartLines(cart, products);
  if (lines.length === 0) return "Add something to your order.";
  const addOn = lines.some((line) => line.product.planKind === "add_on");
  const planPack = lines.some((line) => line.product.planKind === "plan");
  return addOn && !planPack && !hasActivePlan ? planRequiredWords : null;
}

/** Every code and quantity (sorted) and the method: the same order always has the same signature. */
export function cartSignature(cart: Cart, method: PaymentMethod): string {
  const parts = Object.entries(cart).filter(([, quantity]) => quantity > 0).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${method}|${parts.map(([code, quantity]) => `${code}:${quantity}`).join(",")}`;
}

export interface CheckoutKey<Body = unknown> { signature: string; key: string; body: Body }

/**
 * Keeps the key and the exact body while the signature is the same, so a retry sends the same request;
 * a changed cart or method gets a new key and a new body.
 */
export function checkoutKey<Body>(previous: CheckoutKey<Body> | null, signature: string, makeKey: () => string, makeBody: () => Body): CheckoutKey<Body> {
  return previous && previous.signature === signature ? previous : { signature, key: makeKey(), body: makeBody() };
}

const unknownOutcome = new Set(["network_error", "request_failed", "unexpected_response", "server_error"]);

/**
 * True = keep the key: the order may exist (network error or a server fault). False = no order was made, or the request is spent.
 * `sentBefore`: the same key went out in an earlier try. An ended sign-in is refused before the server looks for that order.
 */
export function keyAfterFailure(code: string, sentBefore = false): boolean {
  return unknownOutcome.has(code) || (sentBefore && code === "not_authenticated");
}
