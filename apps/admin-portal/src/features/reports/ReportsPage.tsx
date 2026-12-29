import { Activity, CreditCard, Users, Wallet } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { creditCount, formatMoney } from "../../shared/format.ts";
import { DataPanel, EmptyState, Header, LoadState, Notice } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { defaultRange, rangeProblem, toolRows, type Report } from "./report-words.ts";

const validDay = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-LK")} ${n === 1 ? one : many}`;

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const fallback = defaultRange(new Date());
  const from = validDay(params.get("from")) || fallback.from;
  const to = validDay(params.get("to")) || fallback.to;
  // A new key when the days in the address change (back button), so the two fields follow them.
  return <ReportsView key={`${from}|${to}`} from={from} to={to} apply={(next) => setParams(next)} />;
}

function ReportsView({ from, to, apply }: { from: string; to: string; apply: (days: { from: string; to: string }) => void }) {
  const id = useId();
  const [draft, setDraft] = useState({ from, to });
  const [problem, setProblem] = useState("");
  const shownProblem = rangeProblem(from, to);

  function show(event: FormEvent) {
    event.preventDefault();
    const bad = rangeProblem(draft.from, draft.to);
    setProblem(bad ?? "");
    if (!bad) apply({ from: draft.from, to: draft.to });
  }

  return <>
    <Header title="Reports" description="Money, credits and tools for the days you choose." />
    <DataPanel title="Days" description="Both days are included. Choose at most 366 days.">
      <form className="filter-fields report-range" onSubmit={show} noValidate>
        <label htmlFor={`${id}-from`}>From
          <input id={`${id}-from`} type="date" value={draft.from} max={draft.to || undefined}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
        </label>
        <label htmlFor={`${id}-to`}>To
          <input id={`${id}-to`} type="date" value={draft.to} min={draft.from || undefined}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })} />
        </label>
        <button type="submit" className="button button--primary">Show</button>
      </form>
      {problem && <Notice>{problem}</Notice>}
    </DataPanel>
    {shownProblem ? <Notice>{shownProblem}</Notice> : <ReportResult from={from} to={to} />}
    <p className="report-note">Money in is paid orders minus refunds, plus approved old top-ups. Days are Sri Lanka days.</p>
  </>;
}

function ReportResult({ from, to }: { from: string; to: string }) {
  const report = useEndpoint<Report>(`/admin/reports/?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  if (!report.data) return <DataPanel><LoadState error={report.error} retry={report.reload} label="Loading the report…" /></DataPanel>;
  const { moneyIn, creditsSold, creditsUsed, activeCustomers } = report.data;
  const tools = toolRows(report.data.toolsUsed);
  const maxTool = tools[0]?.count ?? 0;

  return <>
    <section className="metrics-grid" aria-label="Report numbers">
      {moneyIn.map((row) => <div key={row.currency} className="metric-card">
        <div className="metric-top"><span className="metric-icon"><Wallet size={21} strokeWidth={1.8} /></span></div>
        <strong>{formatMoney(row.amount, row.currency)}</strong>
        <span>Money in ({row.currency})</span>
        <small className="cell-note">{count(row.orders, "order", "orders")}, {count(row.legacyTopUps, "old top-up", "old top-ups")}</small>
      </div>)}
      <div className="metric-card">
        <div className="metric-top"><span className="metric-icon"><CreditCard size={21} strokeWidth={1.8} /></span></div>
        <strong>{creditCount(creditsSold)}</strong>
        <span>Credits sold</span>
      </div>
      <div className="metric-card">
        <div className="metric-top"><span className="metric-icon"><Activity size={21} strokeWidth={1.8} /></span></div>
        <strong>{creditCount(creditsUsed)}</strong>
        <span>Credits used</span>
      </div>
      <div className="metric-card">
        <div className="metric-top"><span className="metric-icon"><Users size={21} strokeWidth={1.8} /></span></div>
        <strong>{activeCustomers.toLocaleString("en-LK")}</strong>
        <span>Active customers</span>
      </div>
    </section>
    <DataPanel title="Most-used tools">
      {tools.length === 0 ? <EmptyState title="No tools were used on these days." />
        : <div className="table-scroll"><table>
          <thead><tr><th scope="col">Tool</th><th scope="col">Times used</th></tr></thead>
          <tbody>{tools.map((tool) => <tr key={tool.label}>
            <td>{tool.label}</td>
            <td>
              <span className="tool-count">{tool.count.toLocaleString("en-LK")}</span>
              <span className="tool-bar" aria-hidden="true"><span style={{ width: `${maxTool > 0 ? Math.max(2, Math.round((tool.count / maxTool) * 100)) : 0}%` }} /></span>
            </td>
          </tr>)}</tbody>
        </table></div>}
    </DataPanel>
  </>;
}
