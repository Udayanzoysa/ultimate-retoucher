import { api } from "@founders/api-client";
import { Fragment, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { errorWords } from "../../shared/api-errors.ts";
import type { Page } from "../../shared/contracts";
import { formatDate } from "../../shared/format.ts";
import { canChange } from "../../shared/roles.ts";
import { useEndSessionIfSignedOut, useStaff } from "../../shared/session.tsx";
import { DataPanel, EmptyState, Filters, Header, LoadState, Notice, PageControls, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { detailsText, firstLine, reportActions, reportStatusLabel, type ErrorReport, type ReportStatus } from "./report-words.ts";

const FILTERS = ["new", "seen", "closed", "all"] as const;
const FILTER_LABELS: Record<string, string> = { new: "New", seen: "Seen", closed: "Closed", all: "All" };
const badgeStatus: Record<ReportStatus, string> = { new: "pending", seen: "neutral", closed: "active" };

export function ErrorReportsPage() {
  const { role } = useStaff();
  const canEdit = canChange(role, "errorReports");
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const asked = params.get("status");
  const filter = FILTERS.find((value) => value === asked) ?? "new";
  // "All" leaves `status` out: any other word means all on the server.
  const path = `/admin/error-reports/?page=${page}${filter === "all" ? "" : `&status=${filter}`}`;
  const reports = useEndpoint<Page<ErrorReport>>(path);
  const [changed, setChanged] = useState<{ path: string; items: Record<string, ErrorReport> }>({ path, items: {} });
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const endSessionIfSignedOut = useEndSessionIfSignedOut();
  const items = changed.path === path ? changed.items : {};

  const choose = (value: string) => setParams(value === "new" ? {} : { status: value });

  async function setStatus(report: ErrorReport, status: ReportStatus) {
    if (busy) return;
    setBusy(report.id);
    setProblem("");
    try {
      const saved = await api<ErrorReport>(`/admin/error-reports/${report.id}/`, { method: "PATCH", body: { status } });
      setChanged((previous) => ({ path, items: { ...(previous.path === path ? previous.items : {}), [report.id]: saved } }));
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      setProblem(errorWords(error));
    } finally {
      setBusy("");
    }
  }

  return <>
    <Header title="Error reports" description="Customers chose to send these reports. They never include photos." />
    {problem && <Notice>{problem}</Notice>}
    <DataPanel title="Reports" actions={<Filters values={FILTERS} value={filter} onChange={choose} label="Filter reports by status" labels={FILTER_LABELS} />}>
      {!reports.data ? <LoadState error={reports.error} retry={reports.reload} label="Loading reports…" />
        : reports.data.results.length === 0
          ? <EmptyState title="No reports here.">{filter === "new" ? "There are no new reports." : "Choose a different filter to see other reports."}</EmptyState>
        : <>
          <div className="table-scroll"><table>
            <thead><tr>
              <th scope="col">Time</th><th scope="col">Code</th><th scope="col">Message</th><th scope="col">App version</th><th scope="col">System</th>
              <th scope="col">Account</th><th scope="col">Computer</th><th scope="col">Status</th><th scope="col">Actions</th>
            </tr></thead>
            <tbody>{reports.data.results.map((original) => {
              const report = items[original.id] ?? original;
              const expanded = open === report.id;
              return <Fragment key={report.id}>
                <tr>
                  <td>{formatDate(report.createdAt)}</td>
                  <td className="mono">{report.code || "—"}</td>
                  <td className="report-message">{firstLine(report.message)}</td>
                  <td>{report.appVersion || "—"}</td>
                  <td>{report.os || "—"}</td>
                  <td>{report.accountEmail ?? "Not signed in"}</td>
                  <td>{report.computerName || "—"}</td>
                  <td><StatusBadge status={badgeStatus[report.status]} label={reportStatusLabel(report.status)} /></td>
                  <td className="row-actions">
                    <button type="button" className="button button--secondary" aria-expanded={expanded} aria-label={`${expanded ? "Hide details" : "Details"}: report ${report.code || "without a code"}, ${formatDate(report.createdAt)}`} onClick={() => setOpen(expanded ? null : report.id)}>
                      {expanded ? "Hide details" : "Details"}
                    </button>
                    {canEdit && reportActions(report.status).map((action) => <button key={action.to} type="button" className="button button--secondary"
                      aria-label={`${action.label}: report ${report.code || "without a code"}, ${formatDate(report.createdAt)}`}
                      disabled={busy === report.id} onClick={() => setStatus(report, action.to)}>{action.label}</button>)}
                  </td>
                </tr>
                {expanded && <tr className="details-row"><td colSpan={9}>
                  <dl className="report-facts">
                    <div><dt>Engine version</dt><dd>{report.engineVersion || "—"}</dd></div>
                    <div><dt>Handled by</dt><dd>{report.handledBy ?? "Nobody yet"}</dd></div>
                    <div><dt>Handled at</dt><dd>{formatDate(report.handledAt)}</dd></div>
                  </dl>
                  <h3 className="report-heading">Message</h3>
                  <pre className="report-details" tabIndex={0}>{report.message || "No message."}</pre>
                  <h3 className="report-heading">Details</h3>
                  <pre className="report-details" tabIndex={0}>{detailsText(report.details)}</pre>
                </td></tr>}
              </Fragment>;
            })}</tbody>
          </table></div>
          <PageControls data={reports.data} />
        </>}
    </DataPanel>
  </>;
}
