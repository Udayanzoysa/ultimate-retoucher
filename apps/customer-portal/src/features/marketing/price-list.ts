import { creditCount } from "../../components/balance-words.ts";
import { moneyLabel, toMinor } from "../../components/money.ts";
import type { Product } from "../buy/buy-data.ts";

export interface PriceItem {
  code: string;
  name: string;
  credits: string;
  price: string;
  perCredit: string;
  bestValue: boolean;
}

export interface PriceList { plans: PriceItem[]; extras: PriceItem[] }

/** The credit packs of the shop, as the homepage shows them. No price is written in this app: the server names every one. */
export function priceList(products: readonly Product[]): PriceList {
  const packs = products.flatMap((product) =>
    product.kind === "credit_pack" && product.price && product.credits > 0 ? [{ product, minor: toMinor(product.price.amount) }] : []);
  const plans = packs.filter(({ product }) => product.planKind === "plan");
  // Compared as whole numbers (cents times credits), so no rounding decides which plan is cheaper.
  const best = plans.find((one) => plans.length > 1 && plans.every((other) =>
    other === one || one.minor * other.product.credits < other.minor * one.product.credits));
  const item = (pack: (typeof packs)[number]): PriceItem => ({
    code: pack.product.code,
    name: pack.product.name,
    credits: creditCount(pack.product.credits),
    price: moneyLabel(pack.minor),
    perCredit: `${moneyLabel(Math.round(pack.minor / pack.product.credits))} per credit`,
    bestValue: pack === best,
  });
  return { plans: plans.map(item), extras: packs.filter(({ product }) => product.planKind !== "plan").map(item) };
}
