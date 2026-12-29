import { api, ApiError } from "@founders/api-client";
import { ArrowRight, Check, Download, ImageOff, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { errorWords } from "../../shared/api-errors.ts";
import { closeHandlers } from "../../shared/dialog-close.ts";
import { creditCount, formatDate, formatMoney } from "../../shared/format.ts";
import { canChange } from "../../shared/roles.ts";
import { returnFocus } from "../../shared/return-focus.ts";
import { useEndSessionIfSignedOut, useStaff } from "../../shared/session.tsx";
import type { Order, Page, TopUp } from "../../shared/contracts";
import { BackLink, DataPanel, EmptyState, Filters, Header, initials, LoadState, Notice, PageControls, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import {
  approvalDoneWords, bankSlipFilter, bankSlipFilters, bankSlipsPath, rejectionDoneWords, slipAlreadyDecidedWords, slipSummary,
} from "./payment-words.ts";

const who = (account: { displayName: string; email: string }) => account.displayName || account.email;
const statusWords = (status: string) => status[0].toUpperCase() + status.slice(1);

export function BankSlipsPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const status = bankSlipFilter(params.get("status"));
  const result = useEndpoint<Page<TopUp>>(bankSlipsPath(status, page));

  // Pending is the start view, so it needs no word in the address; every change of filter goes back to page 1.
  const setStatus = (value: string) => setParams(value === "pending" ? {} : { status: value });

  return <>
    <Header title="Bank slips" description="Check each payment proof, then approve or reject it." />
    <DataPanel title="Bank slips" actions={<Filters values={bankSlipFilters} value={status} onChange={setStatus} label="Filter bank slips by status" />}>
      {!result.data ? <LoadState error={result.error} retry={result.reload} label="Loading bank slips…" /> :
        result.data.results.length ? <>
          <div className="table-scroll"><table>
            <thead><tr><th>Customer</th><th>Reference</th><th>Amount</th><th>What they bought</th><th>Status</th><th><span className="sr-only">Details</span></th></tr></thead>
            <tbody>{result.data.results.map((slip) => <tr key={slip.id}>
              <td><Link to={`/payments/bank-slips/${slip.id}`} className="person-row">
                <span className="avatar">{initials(who(slip.customer))}</span>
                <span><strong>{who(slip.customer)}</strong><small>{formatDate(slip.createdAt)}</small></span>
              </Link></td>
              <td className="mono">{slip.reference}</td>
              <td>{formatMoney(slip.amountLkr, slip.currency)}</td>
              <td>{slipSummary(slip, null)}</td>
              <td><StatusBadge status={slip.status} label={statusWords(slip.status)} /></td>
              <td><Link className="icon-button" to={`/payments/bank-slips/${slip.id}`} aria-label={`View bank slip ${slip.reference}`}><ArrowRight size={17} /></Link></td>
            </tr>)}</tbody>
          </table></div>
          <PageControls data={result.data} />
        </> : <EmptyState title={status === "pending" ? "No bank slips waiting" : "No matching bank slips"}>
          {status === "pending" ? "New bank slips will appear here for review." : "Try another filter."}
        </EmptyState>
      }
    </DataPanel>
  </>;
}

type Decision = "approve" | "reject";

export function BankSlipPage() {
  const { id = "" } = useParams();
  const { role } = useStaff();
  const result = useEndpoint<TopUp>(`/admin/top-ups/${id}/`);
  const [saved, setSaved] = useState<TopUp | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [proofError, setProofError] = useState(false);
  const [notice, setNotice] = useState("");
  const detail = saved?.id === id ? saved : result.data;
  const back = <BackLink to="/payments/bank-slips">Bank slips</BackLink>;
  if (!detail) return <>{back}<DataPanel><LoadState error={result.error} retry={result.reload} label="Loading bank slip…" /></DataPanel></>;
  const canDecide = canChange(role, "payments") && detail.status === "pending";

  return <>
    {back}
    <Header title={detail.reference} description={`Submitted ${formatDate(detail.createdAt)}`} actions={<StatusBadge status={detail.status} label={statusWords(detail.status)} />} />
    {notice && <p className="confirmation" role="status">{notice}</p>}
    <div className="detail-grid detail-grid--preview">
      <DataPanel title="Bank slip">
        <dl className="detail-list">
          <div><dt>Customer</dt><dd><Link className="table-link" to={`/customers/${detail.customer.id}`}>{who(detail.customer)}</Link></dd></div>
          <div><dt>Amount</dt><dd>{formatMoney(detail.amountLkr, detail.currency)}</dd></div>
          <div><dt>Reference</dt><dd className="mono">{detail.reference}</dd></div>
          {detail.orderId ? <SlipOrder key={detail.status} slip={detail} orderId={detail.orderId} />
            : <div><dt>What they bought</dt><dd>{slipSummary(detail, null)}</dd></div>}
          {detail.reviewer && <div><dt>Reviewed by</dt><dd>{who(detail.reviewer)}</dd></div>}
          {detail.decidedAt && <div><dt>Decided</dt><dd>{formatDate(detail.decidedAt)}</dd></div>}
          {detail.decisionNote && <div><dt>{detail.status === "rejected" ? "Reason" : "Note"}</dt><dd>{detail.decisionNote}</dd></div>}
        </dl>
        {canDecide && <div className="panel-actions">
          <button type="button" className="button button--primary" onClick={() => setDecision("approve")}><Check size={17} /> Approve</button>
          <button type="button" className="button button--danger" onClick={() => setDecision("reject")}><X size={17} /> Reject</button>
        </div>}
      </DataPanel>
      <DataPanel title="Payment proof" actions={<a className="inline-link" href={`${detail.proofUrl}?download=1`}><Download size={16} /> Download proof</a>}>
        {proofError ? <div className="private-image private-image--empty"><ImageOff size={26} /><p>The payment proof could not be displayed.</p></div> :
          <div className="private-image"><img src={detail.proofUrl} alt={`Payment proof for reference ${detail.reference}`} onError={() => setProofError(true)} /></div>}
      </DataPanel>
    </div>
    {decision && <DecisionDialog
      slip={detail}
      decision={decision}
      onClose={() => setDecision(null)}
      onResult={(updated) => {
        setSaved(updated);
        setDecision(null);
        setNotice(updated.status === "approved" ? approvalDoneWords(updated) : rejectionDoneWords(updated));
      }}
      onConflict={() => {
        setDecision(null);
        setSaved(null);
        setNotice(slipAlreadyDecidedWords);
        result.reload();
      }}
    />}
  </>;
}

/** The “What they bought” row for a slip that pays an order: the order’s lines, with a link to the order. */
function SlipOrder({ slip, orderId }: { slip: TopUp; orderId: string }) {
  const order = useEndpoint<Order>(`/admin/orders/${orderId}/`);
  return <div><dt>What they bought</dt><dd>
    {order.data ? slipSummary(slip, order.data) : order.error ? slip.packageName : "Loading…"}
    {" "}<Link className="table-link" to={`/payments/orders/${orderId}`}>View order</Link>
  </dd></div>;
}

type DialogProps = { slip: TopUp; decision: Decision; onClose: () => void; onResult: (updated: TopUp) => void; onConflict: () => void };

/** Approve (optional note) or reject (a reason the customer sees). Not a ReasonDialog: the note goes to the customer, not only the audit log. */
function DecisionDialog({ slip, decision, onClose, onResult, onConflict }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const endSessionIfSignedOut = useEndSessionIfSignedOut();
  const approval = decision === "approve";
  const name = who(slip.customer);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const from = opener.current;
    return () => returnFocus(from);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    if (!approval && !note.trim()) {
      setError("Write a reason for rejecting this bank slip.");
      return;
    }
    setError("");
    setSending(true);
    try {
      const updated = await api<TopUp>(`/admin/top-ups/${slip.id}/decision/`, { method: "POST", body: { decision, note: note.trim() } });
      onResult(updated);
    } catch (requestError) {
      if (endSessionIfSignedOut(requestError)) return;
      if (requestError instanceof ApiError && requestError.code === "topup_already_decided") {
        onConflict();
        return;
      }
      setError(errorWords(requestError));
      setSending(false);
    }
  }

  return <dialog ref={dialog} className="decision-dialog" aria-labelledby="decision-title" {...closeHandlers(sending, onClose)}>
    <form onSubmit={submit}>
      <h2 id="decision-title">{approval ? "Approve this bank slip?" : "Reject this bank slip?"}</h2>
      <p>{approval ? `Check the money arrived first. ${name} paid ${formatMoney(slip.amountLkr, slip.currency)} with reference ${slip.reference}.`
        : `Bank slip ${slip.reference} from ${name}.`}</p>
      {approval && <p>{slip.orderId ? "Their order is paid and its credits and licences are added." : `${creditCount(slip.credits)} ${slip.credits === 1 ? "is" : "are"} added.`}</p>}
      {error && <Notice>{error}</Notice>}
      <label htmlFor="decision-note">{approval ? "Note (optional)" : "Reason"}</label>
      <textarea id="decision-note" rows={3} maxLength={500} readOnly={sending} aria-describedby={approval ? undefined : "decision-hint"}
        value={note} onChange={(event) => setNote(event.target.value)} />
      {!approval && <small id="decision-hint" className="field-hint">The customer sees this reason.</small>}
      <div className="dialog-actions">
        <button className="button button--secondary" type="button" disabled={sending} onClick={onClose}>Cancel</button>
        <button className={`button ${approval ? "button--primary" : "button--danger"}`} type="submit" disabled={sending}>
          {sending ? "Saving…" : approval ? "Approve" : "Reject"}
        </button>
      </div>
    </form>
  </dialog>;
}
