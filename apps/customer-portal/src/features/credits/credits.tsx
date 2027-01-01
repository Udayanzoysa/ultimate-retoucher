"use client";

import { api } from "@founders/api-client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { creditCount } from "@/components/balance-words";
import { BillingNote } from "@/components/billing-note";
import { creditKey, creditTransactionsKey, type Balance, type Page, type Transaction } from "@/components/customer-data";
import { Empty, ErrorNotice, Loading, PageIntro, Pager, Panel } from "@/components/customer-ui";
import { dayTimeLabel } from "@/components/dates";
import { getOperations, studioQueries } from "@/features/studio/api";
import { creditLines, editingRates } from "./credit-words";
import { historyLine } from "./history-words";
import styles from "./credits.module.css";

const number = new Intl.NumberFormat("en-LK");
const percentage = new Intl.NumberFormat("en-LK", { style: "percent", maximumFractionDigits: 1 });
const pageSize = 20;

function Usage({ balance }: { balance: Balance }) {
  const allocation = balance.currentAllocation ?? 0;
  const remaining = Math.min(allocation, Math.max(0, balance.available));
  const percent = allocation > 0 ? percentage.format(Math.floor(remaining * 1000 / allocation) / 1000) : "—";

  return <div className={styles.usage}>
    <div className={styles.usageOverview}>
      <div><strong>{number.format(balance.available)}</strong><span> {balance.available === 1 ? "credit" : "credits"} available</span><BillingNote /></div>
      <span className={styles.planName}>{balance.activePlan?.name ?? "No active plan"}</span>
    </div>
    {allocation > 0 && <div className={styles.allocation}>
      <div><span>Credit allocation remaining</span><strong>{percent}</strong></div>
      <progress max={allocation} value={remaining} aria-label="Credit allocation remaining" aria-valuetext={`${percent} remaining. ${creditCount(balance.available)} available out of ${number.format(allocation)} allocated.`} />
    </div>}
    <dl className={styles.usageNumbers}>
      {creditLines(balance).map((line) => <div key={line.label}><dt>{line.label}</dt><dd>{line.value}</dd></div>)}
      <div><dt>Set aside</dt><dd>{number.format(balance.reserved)}</dd></div>
      <div><dt>Allocated</dt><dd>{number.format(allocation)}</dd></div>
      <div><dt>Used</dt><dd>{number.format(balance.cycleUsed ?? 0)}</dd></div>
    </dl>
  </div>;
}

export function Credits() {
  const balance = useQuery({
    queryKey: creditKey, queryFn: ({ signal }) => api<Balance>("/credits/summary/", { signal }),
    refetchOnWindowFocus: "always",
  });

  return <>
    <PageIntro title="Credits" action={<Link className="button button-secondary" href="/billing">Billing history</Link>} />
    <div className="credits-stack">
      <Panel title="Your credits" className={styles.usagePanel}>
        {balance.isPending && <Loading label="Loading your credits…" />}
        {balance.isError && <ErrorNotice error={balance.error} onRetry={balance.refetch} />}
        {balance.data && <Usage balance={balance.data} />}
      </Panel>
      <div id="buy" className={styles.anchor}>
        <Panel title="Buy credits">
          <div className={styles.addOn}>
            <p>Buy a licence, a plan or extra credits. The next page shows how you can pay.</p>
            <Link href="/buy" className="button button-mint">Buy credits <ArrowRight size={16} aria-hidden="true" /></Link>
          </div>
        </Panel>
      </div>
      <EditingRates />
      <CreditHistory />
    </div>
  </>;
}

function EditingRates() {
  const rates = useQuery({ queryKey: studioQueries.operations, queryFn: ({ signal }) => getOperations(signal) });

  return <div id="editing-rates" className={styles.anchor}>
    <Panel title="Editing rates">
      <BillingNote />
      {rates.isPending && <Loading label="Loading editing rates…" />}
      {rates.isError && <ErrorNotice error={rates.error} onRetry={rates.refetch} />}
      {rates.isSuccess && <dl className={styles.rates}>
        {editingRates(rates.data).map((rate) => <div key={rate.id}><dt>{rate.name}</dt><dd>{rate.price}</dd></div>)}
      </dl>}
      {rates.isSuccess && <p className={styles.ratesNote}>Retouch (several tools together): the price is shown before you start.</p>}
    </Panel>
  </div>;
}

function CreditHistory() {
  const [page, setPage] = useState(1);
  const transactions = useQuery({
    queryKey: [...creditTransactionsKey, page],
    queryFn: ({ signal }) => api<Page<Transaction>>(`/credits/transactions/?page=${page}&pageSize=${pageSize}`, { signal }),
    placeholderData: keepPreviousData,
  });

  return <Panel title="Credit history">
    {transactions.isPending && <Loading label="Loading your credit history…" />}
    {transactions.isError && <ErrorNotice error={transactions.error} onRetry={transactions.refetch} />}
    {transactions.isSuccess && (transactions.data.results.length ? <>
      <div className="table-scroll">
        <table className={`data-table ${styles.stack}`}>
          <thead><tr><th>What happened</th><th>Date</th><th>Change</th><th>Credits after</th></tr></thead>
          <tbody>{transactions.data.results.map((entry) => {
            const line = historyLine(entry);
            return <tr key={entry.id}>
              <td data-label="What happened" className={styles.wrap}>{line.title}</td>
              <td data-label="Date">{dayTimeLabel(entry.createdAt)}</td>
              <td data-label="Change">{line.change}</td>
              <td data-label="Credits after">{number.format(entry.availableAfter)}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <Pager page={page} count={transactions.data.count} pageSize={pageSize} onPage={setPage} />
    </> : <Empty title="No credit changes yet" detail="When credits are added or used, they show here." />)}
  </Panel>;
}
