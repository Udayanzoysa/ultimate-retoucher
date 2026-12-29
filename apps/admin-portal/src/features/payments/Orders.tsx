import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { formatDate, formatMoney } from "../../shared/format.ts";
import { toCents } from "../../shared/money.ts";
import { canChange } from "../../shared/roles.ts";
import { useStaff } from "../../shared/session.tsx";
import type { Order, Page } from "../../shared/contracts";
import { BackLink, DataPanel, EmptyState, Filters, Header, LoadState, PageControls, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { RefundDialog } from "./refund-dialog.tsx";
import {
  cardStatusLabel, customerFilter, lineIsRefunded, methodLabel, orderStatusFilter, orderStatusFilters, orderStatusLabel, ordersPath, refundDoneWords, refundLimit,
} from "./payment-words.ts";

const filterLabels: Record<string, string> = { all: "All", ...Object.fromEntries(orderStatusFilters.filter((item) => item !== "all").map((item) => [item, orderStatusLabel(item)])) };
const who = (account: { displayName: string; email: string }) => account.displayName || account.email;
const NO_RECEIPT = "No receipt yet";

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const status = orderStatusFilter(params.get("status"));
  const customer = customerFilter(params.get("customer"));
  const result = useEndpoint<Page<Order>>(ordersPath(status, customer, page));

  function change(next: { status?: string; customer?: string }) {
    const search = new URLSearchParams();
    const nextStatus = next.status ?? status;
    const nextCustomer = next.customer ?? customer;
    if (nextStatus !== "all") search.set("status", nextStatus);
    if (nextCustomer) search.set("customer", nextCustomer);
    setParams(search);
  }

  return <>
    <Header title="Orders and refunds" description="Every order, what it paid for, and the refunds made on it." />
    <DataPanel title="Orders" actions={<Filters values={orderStatusFilters} value={status} onChange={(value) => change({ status: value })} labels={filterLabels} label="Filter orders by status" />}>
      {customer && <p className="filter-note">Showing one customer’s orders. <button type="button" className="inline-link" onClick={() => change({ customer: "" })}>Show all orders</button></p>}
      {!result.data ? <LoadState error={result.error} retry={result.reload} label="Loading orders…" /> :
        result.data.results.length ? <>
          <div className="table-scroll"><table>
            <thead><tr><th>Receipt number</th><th>Customer</th><th>Method</th><th>Total</th><th>Status</th><th>Created</th></tr></thead>
            <tbody>{result.data.results.map((order) => <tr key={order.id}>
              <td><Link className="table-link" to={`/payments/orders/${order.id}`}>{order.number || NO_RECEIPT}</Link></td>
              <td><Link className="table-link" to={`/customers/${order.customer.id}`}>{who(order.customer)}</Link></td>
              <td>{methodLabel(order.method)}</td>
              <td>{formatMoney(order.total, order.currency)}</td>
              <td><StatusBadge status={order.status} label={orderStatusLabel(order.status)} /></td>
              <td>{formatDate(order.createdAt)}</td>
            </tr>)}</tbody>
          </table></div>
          <PageControls data={result.data} />
        </> : <EmptyState title="No orders">{status === "all" && !customer ? "Orders will appear here." : "No orders match this filter."}</EmptyState>
      }
    </DataPanel>
  </>;
}

export function OrderPage() {
  const { id = "" } = useParams();
  const { role } = useStaff();
  const result = useEndpoint<Order>(`/admin/orders/${id}/`);
  const [refunding, setRefunding] = useState(false);
  const [notice, setNotice] = useState("");
  const back = <BackLink to="/payments/orders">Orders and refunds</BackLink>;
  const order = result.data;
  if (!order) return <>{back}<DataPanel><LoadState error={result.error} retry={result.reload} label="Loading order…" /></DataPanel></>;

  const money = (amount: string) => formatMoney(amount, order.currency);
  const canRefund = canChange(role, "payments") && toCents(refundLimit(order, null)) > 0;
  const lineName = (lineId: string | null) => lineId ? order.lines.find((line) => line.id === lineId)?.name ?? "A line" : "Whole order";

  return <>
    {back}
    <Header title={order.number ? `Order ${order.number}` : "Order without a receipt"} description={`Created ${formatDate(order.createdAt)}`}
      actions={<><StatusBadge status={order.status} label={orderStatusLabel(order.status)} />
        {canRefund && <button type="button" className="button button--secondary" onClick={() => { setNotice(""); setRefunding(true); }}>Refund</button>}</>} />
    {notice && <p className="confirmation" role="status">{notice}</p>}
    <div className="detail-grid">
      <DataPanel title="Order">
        <dl className="detail-list">
          <div><dt>Customer</dt><dd><Link className="table-link" to={`/customers/${order.customer.id}`}>{who(order.customer)}</Link></dd></div>
          <div><dt>Method</dt><dd>{methodLabel(order.method)}</dd></div>
          <div><dt>Paid</dt><dd>{order.paidAt ? formatDate(order.paidAt) : "Not paid yet"}</dd></div>
          {toCents(order.taxAmount) > 0 && <div><dt>Tax included</dt><dd>{money(order.taxAmount)}</dd></div>}
          <div><dt>Total</dt><dd>{money(order.total)}</dd></div>
        </dl>
      </DataPanel>
      <DataPanel title={order.method === "card" ? "Card payment" : "Bank slip"}>
        {order.method === "bank_slip" && order.bankSlip ? <dl className="detail-list">
          <div><dt>Reference</dt><dd><Link className="table-link mono" to={`/payments/bank-slips/${order.bankSlip.id}`}>{order.bankSlip.reference}</Link></dd></div>
          <div><dt>Status</dt><dd><StatusBadge status={order.bankSlip.status} label={order.bankSlip.status[0].toUpperCase() + order.bankSlip.status.slice(1)} /></dd></div>
          <div><dt>Sent</dt><dd>{formatDate(order.bankSlip.createdAt)}</dd></div>
        </dl> : order.method === "card" && order.cardPayment ? <dl className="detail-list">
          <div><dt>Latest try</dt><dd><StatusBadge status={order.cardPayment.status} label={cardStatusLabel(order.cardPayment.status)} /></dd></div>
          <div><dt>Started</dt><dd>{formatDate(order.cardPayment.startedAt)}</dd></div>
        </dl> : <EmptyState title="No payment yet" />}
      </DataPanel>
    </div>
    <DataPanel title="What they bought">
      <div className="table-scroll"><table>
        <thead><tr><th>Item</th><th>Quantity</th><th>Price</th><th>Line total</th><th>Credits</th><th>Refund</th></tr></thead>
        <tbody>{order.lines.map((line) => <tr key={line.id}>
          <td>{line.name}</td><td>{line.quantity}</td><td>{money(line.unitAmount)}</td><td>{money(line.lineTotal)}</td>
          <td>{line.credits.toLocaleString("en-US")}</td>
          <td>{lineIsRefunded(order, line) ? "Refunded" : "—"}</td>
        </tr>)}</tbody>
      </table></div>
    </DataPanel>
    <DataPanel title="Refunds">
      {order.refunds.length ? <div className="table-scroll"><table>
        <thead><tr><th>When</th><th>Line</th><th>Amount</th><th>Credits taken back</th><th>Licence ended</th><th>Reason</th><th>By</th><th>Card company’s refund number</th></tr></thead>
        <tbody>{order.refunds.map((refund) => <tr key={refund.id}>
          <td>{formatDate(refund.createdAt)}</td><td>{lineName(refund.lineId)}</td><td>{money(refund.amount)}</td>
          <td>{refund.creditsTakenBack.toLocaleString("en-US")}</td><td>{refund.licenceEnded ? "Yes" : "No"}</td>
          <td>{refund.reason}</td><td>{refund.createdBy ? who(refund.createdBy) : "—"}</td><td className="mono">{refund.providerReference || "—"}</td>
        </tr>)}</tbody>
      </table></div> : <EmptyState title="No refunds" />}
    </DataPanel>
    {refunding && <RefundDialog order={order}
      onClose={() => { setRefunding(false); result.reload(); }}
      onDone={(done) => { setRefunding(false); setNotice(refundDoneWords(done)); result.reload(); }} />}
  </>;
}
