import { Link, useSearchParams } from "react-router-dom";
import { formatDate, formatMoney } from "../../shared/format.ts";
import type { CardPayment, Page } from "../../shared/contracts";
import { DataPanel, EmptyState, Filters, Header, LoadState, PageControls, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { cardPaymentsPath, cardStatusFilter, cardStatusFilters, cardStatusLabel } from "./payment-words.ts";

const filterLabels: Record<string, string> = { all: "All", ...Object.fromEntries(cardStatusFilters.filter((item) => item !== "all").map((item) => [item, cardStatusLabel(item)])) };

export function CardPaymentsPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const status = cardStatusFilter(params.get("status"));
  const result = useEndpoint<Page<CardPayment>>(cardPaymentsPath(status, page));

  const setStatus = (value: string) => setParams(value === "all" ? {} : { status: value });

  return <>
    <Header title="Card payments" description="Every try to pay by card, and what the card company said." />
    <DataPanel title="Card payments" actions={<Filters values={cardStatusFilters} value={status} onChange={setStatus} labels={filterLabels} label="Filter card payments by status" />}>
      {!result.data ? <LoadState error={result.error} retry={result.reload} label="Loading card payments…" /> :
        result.data.results.length ? <>
          <div className="table-scroll"><table>
            <thead><tr><th>When</th><th>Customer</th><th>Order number</th><th>Amount</th><th>Status</th><th>Card company reference</th></tr></thead>
            <tbody>{result.data.results.map((payment) => <tr key={payment.id}>
              <td>{formatDate(payment.startedAt)}</td>
              <td><Link className="table-link" to={`/customers/${payment.customer.id}`}>{payment.customer.displayName || payment.customer.email}</Link></td>
              <td><Link className="table-link" to={`/payments/orders/${payment.orderId}`}>{payment.orderNumber || "No receipt yet"}</Link></td>
              <td>{formatMoney(payment.amount, payment.currency)}</td>
              <td><StatusBadge status={payment.status} label={cardStatusLabel(payment.status)} /></td>
              <td className="mono">{payment.reference || "—"}</td>
            </tr>)}</tbody>
          </table></div>
          <PageControls data={result.data} />
        </> : <EmptyState title="No card payments">{status === "all" ? "Card payments will appear here." : "No card payments match this filter."}</EmptyState>
      }
    </DataPanel>
  </>;
}
