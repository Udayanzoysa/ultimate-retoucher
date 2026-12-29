import { ArrowRight, Bug, CircleAlert, CreditCard, Monitor, Users, Wallet, Landmark, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import type { ErrorReport, Job, Page, Stats, TopUp } from "../../shared/contracts";
import { formatDate, formatMoney } from "../../shared/format.ts";
import { useStaff } from "../../shared/session.tsx";
import { DataPanel, EmptyState, Header, LoadState, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { overviewCards, overviewPanels } from "./overview-words.ts";

const cardIcons: LucideIcon[] = [Landmark, Wallet, Monitor, CreditCard, Users, CircleAlert];

export function OverviewPage() {
  const { role } = useStaff();
  const stats = useEndpoint<Stats>("/admin/stats/");
  const panels = overviewPanels(role);

  return <>
    <Header title="Overview" description="Today’s work at a glance." />
    {!stats.data ? <DataPanel><LoadState error={stats.error} retry={stats.reload} label="Loading today’s numbers…" /></DataPanel> :
      <section className="metrics-grid" aria-label="Today’s numbers">
        {overviewCards(stats.data, role).map(({ label, value, to, note }, index) => {
          const Icon = cardIcons[index];
          const inside = <>
            <div className="metric-top"><span className="metric-icon"><Icon size={21} strokeWidth={1.8} /></span>{to && <ArrowRight className="metric-arrow" size={17} />}</div>
            <strong>{value}</strong>
            <span>{label}</span>
            {note && <span className="table-note">{note}</span>}
          </>;
          return to ? <Link key={label} className="metric-card" to={to}>{inside}</Link> : <div key={label} className="metric-card">{inside}</div>;
        })}
      </section>}
    <div className="overview-grid">
      {panels.includes("bankSlips") && <BankSlipsPanel />}
      {panels.includes("errorReports") && <ErrorReportsPanel />}
      {panels.includes("jobs") && <JobsPanel />}
    </div>
  </>;
}

function BankSlipsPanel() {
  const slips = useEndpoint<Page<TopUp>>("/admin/top-ups/?status=pending&pageSize=5");
  return <DataPanel title="Bank slips waiting" actions={
    <Link className="inline-link" to="/payments/bank-slips?status=pending">See all <ArrowRight size={15} /></Link>
  }>
    {!slips.data ? <LoadState error={slips.error} retry={slips.reload} label="Loading bank slips…" /> :
      slips.data.results.length ? <div className="table-scroll"><table>
        <thead><tr><th>Customer</th><th>Amount</th><th>Reference</th></tr></thead>
        <tbody>{slips.data.results.map((slip) => <tr key={slip.id}>
          <td><Link className="table-link" to={`/payments/bank-slips/${slip.id}`}>{slip.customer.displayName || slip.customer.email}</Link></td>
          <td>{formatMoney(slip.amountLkr, slip.currency)}</td>
          <td className="mono">{slip.reference}</td>
        </tr>)}</tbody>
      </table></div> : <EmptyState title="No bank slips waiting." />}
  </DataPanel>;
}

const firstLine = (text: string) => text.split(/\r?\n/, 1)[0];

function ErrorReportsPanel() {
  const reports = useEndpoint<Page<ErrorReport>>("/admin/error-reports/?status=new&pageSize=5");
  return <DataPanel title="New error reports" actions={
    <Link className="inline-link" to="/error-reports">See all <ArrowRight size={15} /></Link>
  }>
    {!reports.data ? <LoadState error={reports.error} retry={reports.reload} label="Loading error reports…" /> :
      reports.data.results.length ? <div className="table-scroll"><table>
        <thead><tr><th>Report</th><th>App version</th><th>Time</th></tr></thead>
        <tbody>{reports.data.results.map((report) => <tr key={report.id}>
          <td><span className="mono">{report.code}</span><span className="table-note">{firstLine(report.message)}</span></td>
          <td>{report.appVersion || "—"}</td>
          <td>{formatDate(report.createdAt)}</td>
        </tr>)}</tbody>
      </table></div> : <EmptyState title="No new error reports." />}
  </DataPanel>;
}

function JobsPanel() {
  const jobs = useEndpoint<Page<Job>>("/admin/jobs/?pageSize=5");
  return <DataPanel title="Website editor jobs" actions={
    <Link className="inline-link" to="/jobs">See all <ArrowRight size={15} /></Link>
  }>
    {!jobs.data ? <LoadState error={jobs.error} retry={jobs.reload} label="Loading jobs…" /> :
      jobs.data.results.length ? <div className="table-scroll"><table>
        <thead><tr><th>Operation</th><th>Status</th><th>Submitted</th></tr></thead>
        <tbody>{jobs.data.results.map((job) => <tr key={job.id}>
          <td><Link className="table-link" to={`/jobs/${job.id}`}>{job.operationName}</Link></td>
          <td><StatusBadge status={job.status} /></td><td>{formatDate(job.createdAt)}</td>
        </tr>)}</tbody>
      </table></div> : <EmptyState title="No website editor jobs yet." />}
  </DataPanel>;
}
