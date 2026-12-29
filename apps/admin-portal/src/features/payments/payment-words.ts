import { creditCount, formatMoney } from "../../shared/format.ts";
import { fromCents, parseAmount, toCents } from "../../shared/money.ts";

const humanize = (word: string) => word.replace(/[_-]/g, " ").replace(/^[a-z]/, (letter) => letter.toUpperCase());
const labelOf = (words: Record<string, string>) => (value: string): string => words[value] ?? humanize(value);

export const orderStatusLabel = labelOf({
  awaiting_payment: "Waiting for payment",
  paid: "Paid",
  cancelled: "Cancelled",
  refunded: "Refunded",
  part_refunded: "Partly refunded",
});

export const cardStatusLabel = labelOf({
  started: "Waiting for the card company",
  paid: "Paid",
  failed: "Didn’t go through",
  refunded: "Refunded",
});

export const methodLabel = labelOf({ bank_slip: "Bank slip", card: "Card" });

// --- What can still be refunded -------------------------------------------------------------------------------

export type RefundableOrder = {
  status: string;
  /** Prices include tax, so this is also what the customer paid. */
  total: string;
  lines: { id: string; name: string; quantity: number; lineTotal: string; taxAmount: string; refunded?: boolean }[];
  refunds: { id: string; lineId: string | null; amount: string }[];
};

const CAN_REFUND = ["paid", "part_refunded"];
const wholeOrderRefunded = (order: RefundableOrder) => order.refunds.some((refund) => refund.lineId === null);
/** A line is refunded when the server says so, when a refund names it, or when the whole order was refunded. */
export const lineIsRefunded = (order: RefundableOrder, line: RefundableOrder["lines"][number]) =>
  line.refunded === true || order.refunds.some((refund) => refund.lineId === line.id || refund.lineId === null);

/** The lines that can still be refunded: none for an order that isn’t paid or after a whole-order refund. */
export function refundableLines(order: RefundableOrder): RefundableOrder["lines"] {
  if (!CAN_REFUND.includes(order.status) || wholeOrderRefunded(order)) return [];
  return order.lines.filter((line) => !lineIsRefunded(order, line));
}

/**
 * The most that can be refunded for the whole order (`lineId` null) or one line, as an amount with two decimals.
 * The whole order is what’s left of the total; a line is the smaller of its own total and what’s left. All sums are in cents.
 */
export function refundLimit(order: RefundableOrder, lineId: string | null): string {
  const open = refundableLines(order);
  if (!open.length) return "0.00";
  const refundedCents = order.refunds.reduce((sum, refund) => sum + toCents(refund.amount), 0);
  const left = Math.max(0, toCents(order.total) - refundedCents);
  if (lineId === null) return fromCents(left);
  const line = open.find((item) => item.id === lineId);
  return line ? fromCents(Math.min(toCents(line.lineTotal), left)) : "0.00";
}

/**
 * A warning when a valid typed amount is less than the limit: the server still closes the whole line (or order).
 * `lineId` null means the whole order. Null for an equal amount, a larger one, or one that can’t be read.
 */
export function partRefundWarning(lineId: string | null, text: string, limit: string): string | null {
  const parsed = parseAmount(text);
  if ("problem" in parsed || toCents(parsed.amount) >= toCents(limit)) return null;
  return lineId === null
    ? "This is less than what’s left, but it still closes the order: unused credits on every line are taken back, licences end, and no more refunds can be made on it."
    : "This is less than the line’s price, but it still closes the line: all its unused credits are taken back (or its licence ends), and no more refunds can be made on it.";
}

/** What is wrong with a typed refund amount, or null. Never lets an amount above `limit` through. */
export function refundProblem(text: string, limit: string): string | null {
  const parsed = parseAmount(text);
  if ("problem" in parsed) return parsed.problem;
  if (toCents(parsed.amount) > toCents(limit)) return `Refund at most ${formatMoney(limit, "LKR")}.`;
  return null;
}

/** The text an Idempotency-Key is tied to: another order, line, amount, reason or number needs a new key. */
export const refundSignature = (orderId: string, lineId: string | null, amount: string, reason: string, providerReference: string) =>
  `${orderId}|${lineId ?? ""}|${amount}|${reason}|${providerReference}`;

export const refundErrorWords: Record<string, string> = {
  order_not_refundable: "Only a paid order that isn’t fully refunded can be refunded.",
  already_refunded: "That line is already refunded.",
  idempotency_conflict: "This refund was already sent with other values. Close this window and start again.",
};

export const refundDoneWords = ({ creditsTakenBack, licenceEnded }: { creditsTakenBack: number; licenceEnded: boolean }) =>
  `Refund recorded. ${creditCount(creditsTakenBack)} taken back.${licenceEnded ? " The licence ended." : ""}`;

// --- Bank slips ---------------------------------------------------------------------------------------------

export type BankSlipFilter = "pending" | "approved" | "rejected" | "all";
export const bankSlipFilters: BankSlipFilter[] = ["pending", "approved", "rejected", "all"];

export const bankSlipFilter = (value: string | null): BankSlipFilter =>
  value === "approved" || value === "rejected" || value === "all" ? value : "pending";

export const bankSlipsPath = (status: BankSlipFilter, page: number) => `/admin/top-ups/?status=${status}&page=${page}`;

/** What the customer bought: the order’s lines when there is an order, else the slip’s package. */
export function slipSummary(slip: { packageName: string }, order: Pick<RefundableOrder, "lines"> | null): string {
  if (order && order.lines.length) return order.lines.map((line) => `${line.name} × ${line.quantity}`).join(", ");
  return slip.packageName;
}

export const approvalDoneWords = ({ orderId, credits }: { orderId: string | null; credits: number }) =>
  orderId ? "Approved. The order is paid and its credits and licences are added."
    : `Approved. ${creditCount(credits)} ${credits === 1 ? "is" : "are"} added.`;

export const rejectionDoneWords = ({ orderId }: { orderId: string | null }) =>
  `Bank slip rejected.${orderId ? " The order is cancelled." : ""}`;

export const slipAlreadyDecidedWords = "This bank slip was already reviewed. The decision is shown below.";

// --- Orders and card payments -----------------------------------------------------------------------------------

export const orderStatusFilters = ["all", "awaiting_payment", "paid", "part_refunded", "refunded", "cancelled"] as const;
export type OrderStatusFilter = (typeof orderStatusFilters)[number];
export const orderStatusFilter = (value: string | null): OrderStatusFilter =>
  orderStatusFilters.find((item) => item === value) ?? "all";

export const cardStatusFilters = ["all", "started", "paid", "failed", "refunded"] as const;
export type CardStatusFilter = (typeof cardStatusFilters)[number];
export const cardStatusFilter = (value: string | null): CardStatusFilter =>
  cardStatusFilters.find((item) => item === value) ?? "all";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const customerFilter = (value: string | null): string => (value && UUID.test(value) ? value : "");

export function ordersPath(status: OrderStatusFilter, customer: string, page: number): string {
  const parts = [`page=${page}`];
  if (status !== "all") parts.push(`status=${status}`);
  if (customerFilter(customer)) parts.push(`customer=${customer}`);
  return `/admin/orders/?${parts.join("&")}`;
}

export function cardPaymentsPath(status: CardStatusFilter, page: number): string {
  return `/admin/card-payments/?page=${page}${status === "all" ? "" : `&status=${status}`}`;
}
