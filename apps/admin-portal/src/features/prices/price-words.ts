import { formatDate, formatMoney } from "../../shared/format.ts";
import { toCents } from "../../shared/money.ts";

export type PriceEntry = {
  id: string;
  amount: string;
  currency: string;
  validFrom: string;
  validTo: string | null;
  setBy: { id: string; displayName: string; email: string } | null;
  reason: string;
};

export type Product = {
  code: string;
  kind: "licence" | "credit_pack";
  name: string;
  credits: number;
  planKind: "plan" | "add_on" | null;
  price: { amount: string; currency: string } | null;
  isActive: boolean;
  sortOrder: number;
  prices: PriceEntry[];
};

export function productKindLabel(kind: string, planKind: string | null): string {
  if (kind === "licence") return "Licence";
  if (planKind === "plan") return "Credit pack · plan";
  if (planKind === "add_on") return "Credit pack · add-on";
  return "Credit pack";
}

export function priceRows(product: Pick<Product, "prices">): { amount: string; from: string; to: string; by: string; reason: string }[] {
  return product.prices.map((entry) => ({
    amount: formatMoney(entry.amount, entry.currency),
    from: formatDate(entry.validFrom),
    to: entry.validTo ? formatDate(entry.validTo) : "Now",
    by: entry.setBy ? entry.setBy.displayName || entry.setBy.email : "—",
    reason: entry.reason || "—",
  }));
}

export const samePrice = (a: string, b: string): boolean => toCents(a) === toCents(b);

export const priceErrorWords: Record<string, string> = {
  price_required: "Set a price before showing this product.",
};
