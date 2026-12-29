import { dayLabel } from "../../components/dates.ts";
import { moneyLabel, toMinor } from "../../components/money.ts";
import type { Order, OrderStatus } from "../buy/buy-data.ts";
import { orderStatusWords } from "../buy/buy-words.ts";

export const receiptZone = "Asia/Colombo";

/** A receipt exists once the order is paid and has its number. */
export function hasReceipt(order: Pick<Order, "number" | "paidAt">): boolean {
  return Boolean(order.number && order.paidAt);
}

export function receiptRows(order: Order): { label: string; value: string }[] {
  const rows = order.lines.map((line) => ({
    label: line.quantity > 1 ? `${line.name} × ${line.quantity}` : line.name,
    value: moneyLabel(toMinor(line.lineTotal)),
  }));
  rows.push({ label: "Subtotal", value: moneyLabel(toMinor(order.subtotal)) });
  if (toMinor(order.taxAmount) !== 0) rows.push({ label: "Tax", value: moneyLabel(toMinor(order.taxAmount)) });
  rows.push({ label: "Total", value: moneyLabel(toMinor(order.total)) });
  rows.push({ label: "Paid with", value: order.method === "card" ? "Card" : "Bank slip" });
  if (order.paidAt) rows.push({ label: "Paid on", value: dayLabel(order.paidAt, receiptZone) });
  return rows;
}

export function receiptNote(status: OrderStatus | string): string | null {
  if (status === "refunded") return "This order was refunded.";
  if (status === "part_refunded") return "Part of this order was refunded.";
  return null;
}

/** The one thing a customer can do next with an order in the list. */
/** An order waiting for payment whose bank slip is being checked is not unpaid in the customer’s eyes. */
function slipBeingChecked(order: Pick<Order, "status" | "bankSlip">): boolean {
  return order.status === "awaiting_payment" && order.bankSlip?.status === "pending";
}

export function billingStatusWords(order: Pick<Order, "status" | "bankSlip">): string {
  return slipBeingChecked(order) ? "Checking your slip" : orderStatusWords(order.status);
}

export function billingNext(order: Order): { label: "Pay" | "View" | "Receipt"; href: string } | null {
  if (slipBeingChecked(order)) return { label: "View", href: `/orders/${order.id}` };
  if (order.status === "awaiting_payment") return { label: "Pay", href: `/orders/${order.id}` };
  if (hasReceipt(order)) return { label: "Receipt", href: `/billing/${order.id}/receipt` };
  return null;
}
