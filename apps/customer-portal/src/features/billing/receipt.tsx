"use client";

import { api } from "@founders/api-client";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useCustomerSession } from "@/components/customer-shell";
import { Empty, ErrorNotice, Loading, PageIntro, Panel } from "@/components/customer-ui";
import { orderKey, type Order } from "@/features/buy/buy-data";
import { isNotFound, isOrderId } from "@/features/buy/buy-words";
import { hasReceipt, receiptNote, receiptRows } from "./billing-words";
import styles from "./billing.module.css";

export function Receipt({ id }: { id: string }) {
  const { user } = useCustomerSession();
  const valid = isOrderId(id);
  const order = useQuery({ queryKey: orderKey(id), queryFn: ({ signal }) => api<Order>(`/orders/${id}/`, { signal }), enabled: valid });
  const name = user.fullName.trim();

  return <>
    <PageIntro title="Receipt" action={<Link className="button button-secondary" href="/billing">Billing</Link>} />
    {!valid && <Empty title="We can’t find this order." action={<Link className="button button-secondary" href="/billing">Go to Billing</Link>} />}
    {valid && order.isPending && <Loading label="Loading your receipt…" />}
    {order.isError && (isNotFound(order.error)
      ? <Empty title="We can’t find this order." action={<Link className="button button-secondary" href="/billing">Go to Billing</Link>} />
      : <ErrorNotice error={order.error} onRetry={order.refetch} />)}
    {order.data && (hasReceipt(order.data) ? <Panel className={`receipt-page ${styles.receipt}`}>
      <div className={styles.receiptHead}>
        <h2>Ultimate Retoucher</h2>
        <p><strong>Receipt {order.data.number}</strong></p>
        {name && <p>{name}</p>}
        <p>{user.email}</p>
      </div>
      <dl className={styles.rows}>{receiptRows(order.data).map((row) => <div key={row.label} className={row.label === "Total" ? styles.total : undefined}>
        <dt>{row.label}</dt><dd>{row.value}</dd>
      </div>)}</dl>
      {receiptNote(order.data.status) && <p role="note">{receiptNote(order.data.status)}</p>}
      <div className={styles.actions}><button type="button" className="button button-mint" onClick={() => window.print()}>Print</button></div>
    </Panel> : <Panel>
      <p role="status">A receipt is ready once the order is paid.</p>
      <div className={styles.actions}><Link className="button button-secondary" href={`/orders/${order.data.id}`}>Open the order</Link></div>
    </Panel>)}
  </>;
}
