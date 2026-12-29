export type PaymentMethod = "bank_slip" | "card";

export interface PriceTag { amount: string; currency: string }
export interface Product {
  code: string;
  kind: "licence" | "credit_pack";
  name: string;
  credits: number;
  planKind: "plan" | "add_on" | null;
  price: PriceTag | null;
}
export interface PaymentMethods { card: boolean; bankSlip: boolean; transferInstructions: string }

export type OrderStatus = "awaiting_payment" | "paid" | "cancelled" | "refunded" | "part_refunded";
export interface OrderLine {
  id: string;
  code: string;
  kind: "licence" | "credit_pack";
  name: string;
  quantity: number;
  unitAmount: string;
  lineTotal: string;
  credits: number;
}
export interface OrderSlip {
  id: string;
  reference: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string;
}
export interface CardPayment {
  status: "started" | "paid" | "failed" | "refunded";
  startedAt: string;
}
export interface Order {
  id: string;
  number: string | null;
  status: OrderStatus;
  method: PaymentMethod;
  currency: string;
  subtotal: string;
  taxRate: string;
  taxAmount: string;
  total: string;
  createdAt: string;
  paidAt: string | null;
  lines: OrderLine[];
  bankSlip: OrderSlip | null;
  cardPayment: CardPayment | null;
}

export const productsKey = ["products"] as const;
export const paymentMethodsKey = ["payment-methods"] as const;
export const orderKey = (id: string) => ["order", id] as const;
