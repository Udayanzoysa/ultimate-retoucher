import { api, newIdempotencyKey } from "@founders/api-client";
import { useId, useRef, useState } from "react";
import { actionKey } from "../../shared/action-key.ts";
import { formatMoney } from "../../shared/format.ts";
import { parseAmount } from "../../shared/money.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import type { Order, RefundResult } from "../../shared/contracts";
import { partRefundWarning, refundableLines, refundErrorWords, refundLimit, refundProblem, refundSignature } from "./payment-words.ts";

const WHOLE = "whole";

type Props = { order: Order; onDone: (result: RefundResult) => void; onClose: () => void };

/**
 * “Record refund”: the money goes back outside the console; this records it. The dialog is mounted fresh for each opening,
 * so its Idempotency-Key starts new every time; it is kept across retries of the same values and renewed when one differs.
 */
export function RefundDialog({ order, onDone, onClose }: Props) {
  const id = useId();
  const lines = refundableLines(order);
  const [choice, setChoice] = useState(WHOLE);
  const [amount, setAmount] = useState(() => refundLimit(order, null));
  const [providerReference, setProviderReference] = useState("");
  const key = useRef<{ signature: string; key: string } | null>(null);
  const lineId = choice === WHOLE ? null : choice;
  const limit = refundLimit(order, lineId);
  const warning = partRefundWarning(lineId, amount, limit);
  const card = order.method === "card";
  const customer = order.customer.displayName || order.customer.email;

  function choose(next: string) {
    setChoice(next);
    setAmount(refundLimit(order, next === WHOLE ? null : next)); // starts at the most that can be refunded
  }

  async function confirm(reason: string) {
    const parsed = parseAmount(amount);
    if ("problem" in parsed || refundProblem(amount, limit)) return; // check() already showed it
    const reference = providerReference.trim();
    key.current = actionKey(key.current, refundSignature(order.id, lineId, parsed.amount, reason, reference), newIdempotencyKey);
    const body: Record<string, string> = { amount: parsed.amount, reason };
    if (lineId) body.lineId = lineId;
    if (reference) body.providerReference = reference;
    const result = await api<RefundResult>(`/admin/orders/${order.id}/refunds/`, { method: "POST", body, idempotencyKey: key.current.key });
    onDone(result);
  }

  return <ReasonDialog
    title="Record refund"
    description={`Order ${order.number ?? "without a receipt"} for ${customer}.`}
    confirmLabel="Record refund"
    danger
    errorWords={refundErrorWords}
    check={() => refundProblem(amount, limit)}
    onConfirm={confirm}
    onClose={onClose}
  >
    {({ sending }) => <>
      <p>{card ? "Make the refund in the card company’s dashboard first, then record it here."
        : "Send the money back by bank transfer first, then record it here."}</p>
      <fieldset className="choice-row choice-row--stack" disabled={sending}>
        <legend>What to refund</legend>
        <label><input type="radio" name={`${id}-what`} checked={choice === WHOLE} onChange={() => choose(WHOLE)} />
          {" "}The whole order ({formatMoney(refundLimit(order, null), order.currency)} left)</label>
        {lines.map((line) => <label key={line.id}><input type="radio" name={`${id}-what`} checked={choice === line.id} onChange={() => choose(line.id)} />
          {" "}{line.name} × {line.quantity} (up to {formatMoney(refundLimit(order, line.id), order.currency)})</label>)}
      </fieldset>
      <label htmlFor={`${id}-amount`}>Amount ({order.currency})</label>
      <input id={`${id}-amount`} className="credit-input" inputMode="decimal" autoComplete="off" value={amount} readOnly={sending}
        aria-describedby={`${id}-amount-hint`} onChange={(event) => setAmount(event.target.value)} />
      <small id={`${id}-amount-hint`} className="field-hint">At most {formatMoney(limit, order.currency)}.</small>
      {warning && <p role="status" className="field-hint"><strong>Note: </strong>{warning}</p>}
      {card && <>
        <label htmlFor={`${id}-ref`}>Card company’s refund number (optional)</label>
        <input id={`${id}-ref`} className="credit-input" autoComplete="off" maxLength={100} value={providerReference} readOnly={sending}
          onChange={(event) => setProviderReference(event.target.value)} />
      </>}
      <p>Credits from this order that are still unused are taken back, and a licence on a refunded line ends.</p>
    </>}
  </ReasonDialog>;
}
