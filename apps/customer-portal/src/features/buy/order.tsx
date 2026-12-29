"use client";

import { api, ApiError, apiUpload, newIdempotencyKey } from "@founders/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, Clock, XCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Empty, ErrorNotice, Loading, PageIntro, Panel } from "@/components/customer-ui";
import { dayLabel, dayTimeLabel } from "@/components/dates";
import { moneyLabel, toMinor } from "@/components/money";
import { orderKey, paymentMethodsKey, type Order, type PaymentMethods } from "./buy-data";
import { approvedWords, buyErrorWords, failureWords, isNotFound, isOrderId, orderStatusWords, proofProblem, rejectedWords } from "./buy-words";
import { cancelDialogWords, cancelHidden, cardState, cardWords, type CardState } from "./card-state";
import styles from "./buy.module.css";

const pollMs = 3000;

function Icon({ status }: { status: string }) {
  const Shape = status === "paid" ? CircleCheck : status === "awaiting_payment" ? Clock : XCircle;
  return <Shape size={16} aria-hidden="true" />;
}

function CancelDialog({ open, pending, error, words, onConfirm, onClose }: {
  open: boolean; pending: boolean; error: string; words: string; onConfirm: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return <dialog ref={dialog} className="confirm-dialog" aria-labelledby={`${id}-title`} onClose={onClose} onCancel={(event) => { if (pending) event.preventDefault(); }}>
    <h2 id={`${id}-title`}>Cancel this order?</h2>
    <p>{words}</p>
    {error && <p role="alert" className="field-error">{error}</p>}
    <div className={styles.dialogActions}>
      <button type="button" className="button button-mint" disabled={pending} onClick={onConfirm}>{pending ? "Cancelling…" : "Cancel order"}</button>
      <button type="button" className="button button-secondary" disabled={pending} onClick={() => dialog.current?.close()}>Keep order</button>
    </div>
  </dialog>;
}

function BankSlip({ order }: { order: Order }) {
  const client = useQueryClient();
  const methods = useQuery({ queryKey: paymentMethodsKey, queryFn: ({ signal }) => api<PaymentMethods>("/payments/methods/", { signal }) });
  const [reference, setReference] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const slip = order.bankSlip;

  if (slip) return <Panel title="Bank slip">
    <p role="status">We’re checking your bank slip. {approvedWords(order.lines)}</p>
    <p className={styles.meta}>Reference: {slip.reference} · Sent {dayTimeLabel(slip.createdAt)}</p>
  </Panel>;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    const text = reference.trim();
    if (!text) return setError("Enter the payment reference.");
    if (!file) return setError("Choose a photo of your bank slip.");
    const bad = proofProblem(file);
    if (bad) return setError(bad);
    sending.current = true;
    setPending(true);
    setError("");
    const form = new FormData();
    form.set("reference", text);
    form.set("proof", file);
    try {
      const updated = await apiUpload<Order>(`/orders/${order.id}/bank-slip/`, form);
      client.setQueryData(orderKey(order.id), updated);
      await client.invalidateQueries({ queryKey: orderKey(order.id) });
    } catch (failure) {
      setError(failure instanceof ApiError ? failureWords(failure, "order").line : "We could not send your bank slip. Please try again.");
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return <Panel title="Pay by bank slip">
    {methods.isPending && <Loading label="Loading transfer details…" />}
    {methods.isError && <ErrorNotice error={methods.error} onRetry={methods.refetch} />}
    {methods.isSuccess && <>
      <p>Transfer {moneyLabel(toMinor(order.total))} to this account:</p>
      <pre className={styles.instructions}>{methods.data.transferInstructions}</pre>
    </>}
    <form className={styles.form} onSubmit={(event) => void submit(event)}>
      <label className="form-field"><span>Payment reference</span>
        <input type="text" name="reference" maxLength={100} value={reference} required onChange={(event) => setReference(event.target.value)} />
      </label>
      <label className="form-field"><span>Photo of the slip (JPG or PNG, up to 5 MB)</span>
        <input type="file" name="proof" accept="image/jpeg,image/png" required onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(""); }} />
      </label>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className={styles.actions}><button className="button button-mint" disabled={pending}>{pending ? "Sending…" : "Send bank slip"}</button></div>
    </form>
  </Panel>;
}

function CardPay({ order, state }: { order: Order; state: CardState }) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const key = useRef<string | null>(null);

  async function pay() {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError("");
    key.current ??= newIdempotencyKey();
    try {
      const { redirectUrl } = await api<{ redirectUrl: string }>(`/orders/${order.id}/card/`, { method: "POST", idempotencyKey: key.current });
      if (!/^\/api\/v1\/[^\\]*$/.test(redirectUrl) || redirectUrl.startsWith("//")) throw new Error("bad redirect");
      window.location.assign(redirectUrl);
      return; // The page is leaving: stay busy.
    } catch (failure) {
      setError(failure instanceof ApiError ? buyErrorWords(failure.code, failure.message, "order").line : "We could not start the card payment. Please try again.");
    }
    sending.current = false;
    setPending(false);
  }

  const words = cardWords(state);
  const watching = state.kind === "watching";
  return <Panel title="Pay by card">
    {words && <p role="status">{words}</p>}
    {!watching && <p>You pay {moneyLabel(toMinor(order.total))} on the card company’s page, then come back here.</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    {!watching && <div className={styles.actions}>
      <button type="button" className="button button-mint" disabled={pending} onClick={() => void pay()}>
        {pending ? "Opening the card page…" : error ? "Try again" : state.kind === "stale" ? "Pay again" : "Pay by card"}
      </button>
    </div>}
  </Panel>;
}

export function OrderView({ id }: { id: string }) {
  const client = useQueryClient();
  const [watching, setWatching] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // When this page first saw the latest card try (the try’s own start time is the key), for the 60 second watch.
  const [seen, setSeen] = useState<{ startedAt: string; at: number } | null>(null);
  const valid = isOrderId(id);
  const order = useQuery({
    queryKey: orderKey(id),
    queryFn: ({ signal }) => api<Order>(`/orders/${id}/`, { signal }),
    enabled: valid,
    refetchInterval: watching ? pollMs : false,
  });
  const data = order.data;
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");

  const latest = data?.cardPayment ?? null;
  const awaitingCard = data?.status === "awaiting_payment" && data.method === "card";
  const state: CardState = data && awaitingCard
    ? cardState(data, now, seen && seen.startedAt === latest?.startedAt ? seen.at : null)
    : { kind: "pay" };
  useEffect(() => {
    if (awaitingCard && latest?.status === "started" && seen?.startedAt !== latest.startedAt) setSeen({ startedAt: latest.startedAt, at: Date.now() });
  }, [awaitingCard, latest, seen]);
  useEffect(() => { setWatching(state.kind === "watching"); }, [state.kind]);
  // A clock for the 60 second and 30 minute edges: every second while watching, otherwise every 30 seconds.
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), state.kind === "watching" ? 1000 : 30_000);
    return () => window.clearInterval(timer);
  }, [state.kind]);

  function closeCancel() {
    setCancelOpen(false);
    setCancelError("");
    const button = opener.current;
    opener.current = null;
    window.setTimeout(() => {
      // The Cancel button is gone once the order is cancelled: use the heading.
      if (button?.isConnected && !(button as HTMLButtonElement).disabled) button.focus();
      else heading.current?.focus();
    }, 0);
  }

  async function cancel() {
    setCancelling(true);
    setCancelError("");
    try {
      const updated = await api<Order>(`/orders/${id}/cancel/`, { method: "POST" });
      client.setQueryData(orderKey(id), updated);
      setCancelling(false);
      closeCancel();
    } catch (failure) {
      setCancelError(failure instanceof ApiError ? failureWords(failure, "order").line : "We could not cancel this order. Please try again.");
      setCancelling(false);
      void client.invalidateQueries({ queryKey: orderKey(id) });
    }
  }

  return <>
    <PageIntro title="Your order" />
    <div className={styles.stack}>
      {!valid && <Empty title="We can’t find this order." action={<Link className="button button-secondary" href="/billing">Go to Billing</Link>} />}
      {valid && order.isPending && <Loading label="Loading your order…" />}
      {order.isError && (isNotFound(order.error)
      ? <Empty title="We can’t find this order." action={<Link className="button button-secondary" href="/billing">Go to Billing</Link>} />
      : <ErrorNotice error={order.error} onRetry={order.refetch} />)}
      {data && <>
        <Panel>
          <h2 className={styles.heading} tabIndex={-1} ref={heading}>Order details</h2>
          <p className={styles.status}><Icon status={data.status} />{orderStatusWords(data.status)}</p>
          <p className={styles.meta}>Placed on {dayTimeLabel(data.createdAt)} · {data.method === "card" ? "Card" : "Bank slip"}</p>
          {data.lines.length === 0 ? <Empty title="This order has no items." /> : <ul className={styles.lines}>
            {data.lines.map((line) => <li key={line.id}>
              <span>{line.name} × {line.quantity}</span><span>{moneyLabel(toMinor(line.lineTotal))}</span>
            </li>)}
            {toMinor(data.taxAmount) !== 0 && <li><span>Tax</span><span>{moneyLabel(toMinor(data.taxAmount))}</span></li>}
            <li className={styles.total}><span>Total</span><span>{moneyLabel(toMinor(data.total))}</span></li>
          </ul>}
          {data.status === "cancelled" && data.bankSlip?.status === "rejected" && <>
            <p role="status">{rejectedWords(data.bankSlip.decisionNote)}</p>
            <div className={styles.actions}><Link className="button button-mint" href="/buy">Buy again</Link></div>
          </>}
          {data.status === "paid" && <>
            <p role="status">Paid on {data.paidAt ? dayLabel(data.paidAt) : "—"}.{data.number ? ` Receipt ${data.number}.` : ""}</p>
            <div className={styles.actions}>
              <Link className="button button-secondary" href={`/billing/${data.id}/receipt`}>View receipt</Link>
              {data.lines.some((line) => line.kind === "licence") && <Link className="button button-mint" href="/licences">See your licences</Link>}
            </div>
          </>}
          {data.status === "awaiting_payment" && data.bankSlip?.status !== "pending" && !cancelHidden(data, now) && <div className={styles.actions}>
            <button type="button" className="button button-secondary" disabled={cancelling} onClick={(event) => { opener.current = event.currentTarget; setCancelError(""); setCancelOpen(true); }}>Cancel order</button>
          </div>}
        </Panel>
        {data.status === "awaiting_payment" && data.method === "bank_slip" && <BankSlip order={data} />}
        {awaitingCard && <CardPay order={data} state={state} />}
      </>}
    </div>
    <CancelDialog open={cancelOpen} pending={cancelling} error={cancelError} words={data ? cancelDialogWords(data) : cancelDialogWords({ method: "bank_slip", cardPayment: null })} onConfirm={() => void cancel()} onClose={closeCancel} />
  </>;
}
