"use client";

import { api } from "@founders/api-client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { creditCount } from "@/components/balance-words";
import { topupKey, type Page, type TopUp } from "@/components/customer-data";
import { Empty, ErrorNotice, Loading, PageIntro, Pager, Panel, Status } from "@/components/customer-ui";
import { dayLabel } from "@/components/dates";
import { moneyLabel, toMinor } from "@/components/money";
import type { Order } from "@/features/buy/buy-data";
import { oldTopUps, paymentNext } from "@/features/credits/payment-state";
import { billingNext, billingStatusWords, hasReceipt } from "./billing-words";
import { ordersKey } from "./billing-data";
import styles from "./billing.module.css";

const pageSize = 20;

export function Billing() {
  return <>
    <PageIntro title="Billing" description="Your orders and receipts." action={<Link className="button button-secondary" href="/credits">Credits</Link>} />
    <div className="credits-stack">
      <Orders />
      <EarlierPayments />
    </div>
  </>;
}

function Orders() {
  const [page, setPage] = useState(1);
  const orders = useQuery({
    queryKey: ordersKey(page),
    queryFn: ({ signal }) => api<Page<Order>>(`/orders/?page=${page}&pageSize=${pageSize}`, { signal }),
    placeholderData: keepPreviousData,
  });

  return <Panel title="Orders">
    {orders.isPending && <Loading label="Loading your orders…" />}
    {orders.isError && <ErrorNotice error={orders.error} onRetry={orders.refetch} />}
    {orders.isSuccess && (orders.data.results.length ? <>
      <div className="table-scroll">
        <table className={`data-table ${styles.stack}`}>
          <thead><tr><th>Receipt</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th><th>Next</th></tr></thead>
          <tbody>{orders.data.results.map((order) => {
            const next = billingNext(order);
            return <tr key={order.id}>
              <td data-label="Receipt" className={styles.wrap}>{hasReceipt(order) ? order.number : "Not paid"}</td>
              <td data-label="Date">{dayLabel(order.paidAt ?? order.createdAt)}</td>
              <td data-label="Items" className={styles.wrap}>{order.lines.map((line) => line.quantity > 1 ? `${line.name} × ${line.quantity}` : line.name).join(", ")}</td>
              <td data-label="Total">{moneyLabel(toMinor(order.total))}</td>
              <td data-label="Status">{billingStatusWords(order)}</td>
              <td data-label="Next">{next
                ? <Link className="button button-secondary button-small" href={next.href} aria-label={`${next.label}: ${order.number ?? dayLabel(order.createdAt)}, ${moneyLabel(toMinor(order.total))}`}>{next.label}</Link>
                : "—"}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <Pager page={page} count={orders.data.count} pageSize={pageSize} onPage={setPage} />
    </> : <Empty title="No orders yet" detail="When you buy credits or a licence, your orders show here." action={<Link className="button button-mint" href="/buy">Buy credits</Link>} />)}
  </Panel>;
}

function EarlierPayments() {
  const requests = useQuery({
    queryKey: [...topupKey, "earlier"],
    queryFn: ({ signal }) => api<Page<TopUp>>("/top-ups/?pageSize=100", { signal }),
    refetchOnWindowFocus: "always",
  });
  const rows = requests.data ? oldTopUps(requests.data.results) : [];

  return <Panel title="Earlier payments">
    {requests.isPending && <Loading label="Loading earlier payments…" />}
    {requests.isError && <ErrorNotice error={requests.error} onRetry={requests.refetch} />}
    {requests.isSuccess && (rows.length ? <>
      <p className={styles.sub}>Bank-slip payments made before orders.</p>
      <div className="table-scroll">
        <table className={`data-table ${styles.stack}`}>
          <thead><tr><th>Reference</th><th>Plan</th><th>Submitted</th><th>Status</th><th>Next step</th></tr></thead>
          <tbody>{rows.map((request) => {
            const next = paymentNext(request);
            return <tr key={request.id}>
              <td data-label="Reference" className={styles.wrap}>{request.reference}</td>
              <td data-label="Plan" className={styles.wrap}>{request.packageName} · {creditCount(request.credits)}</td>
              <td data-label="Submitted">{dayLabel(request.createdAt)}</td>
              <td data-label="Status"><Status value={request.status} /></td>
              <td data-label="Next step" className={styles.wrap}><span className={styles.next}>{next.line}{next.retryHref && <Link href={next.retryHref} className="button button-secondary button-small" aria-label={`Try again: ${request.packageName}, ${request.reference}`}>Try again</Link>}</span></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </> : <Empty title="No earlier payments" />)}
  </Panel>;
}
