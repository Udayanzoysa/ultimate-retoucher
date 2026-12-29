import { Fragment, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Page } from "../../shared/contracts";
import { formatDate } from "../../shared/format.ts";
import { DataPanel, EmptyState, Header, LoadState, PageControls } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import type { StaffMember } from "../staff/staff-words.ts";
import { actionLabel, actionValues, actorRoleLabel, auditPath, type AuditRow } from "./audit-words.ts";

const validDay = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";

export function AuditPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const asked = params.get("action") ?? "";
  const action = actionValues.includes(asked) ? asked : "";
  const actor = params.get("actor") ?? "";
  const from = validDay(params.get("from"));
  const to = validDay(params.get("to"));
  const rows = useEndpoint<Page<AuditRow>>(auditPath({ action, actor, from, to, page }));
  const people = useEndpoint<Page<StaffMember>>("/admin/staff/?pageSize=100");
  const [open, setOpen] = useState<string | null>(null);

  function change(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete("page");
    if (value) next.set(key, value); else next.delete(key);
    setParams(next);
    setOpen(null);
  }

  const staff = people.data?.results ?? [];
  const known = staff.some((member) => member.id === actor);

  return <>
    <Header title="Audit log" description="Every change staff and customers make that matters, newest first." />
    <DataPanel title="Entries" actions={<div className="filter-fields">
      <label>Action
        <select value={action} onChange={(event) => change("action", event.target.value)}>
          <option value="">All actions</option>
          {actionValues.map((value) => <option key={value} value={value}>{actionLabel(value)}</option>)}
        </select>
      </label>
      <label>Who
        <select value={actor} onChange={(event) => change("actor", event.target.value)}>
          <option value="">Anyone</option>
          {actor && !known && <option value={actor}>Chosen staff member</option>}
          {staff.map((member) => <option key={member.id} value={member.id}>{member.fullName || member.email}</option>)}
        </select>
      </label>
      <label>From<input type="date" value={from} max={to || undefined} onChange={(event) => change("from", event.target.value)} /></label>
      <label>To<input type="date" value={to} min={from || undefined} onChange={(event) => change("to", event.target.value)} /></label>
    </div>}>
      {!rows.data ? <LoadState error={rows.error} retry={rows.reload} label="Loading the audit log…" />
        : rows.data.results.length === 0 ? <EmptyState title="No entries here.">Change the filters to see other entries.</EmptyState>
        : <>
          <div className="table-scroll"><table>
            <thead><tr>
              <th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Target</th><th scope="col">Reason</th><th scope="col">More</th>
            </tr></thead>
            <tbody>{rows.data.results.map((row) => {
              const expanded = open === row.id;
              const role = actorRoleLabel(row.actorRole);
              return <Fragment key={row.id}>
                <tr>
                  <td>{formatDate(row.createdAt)}</td>
                  <td>{row.actor ? <><strong>{row.actor.fullName || row.actor.email}</strong><small className="cell-note">{role}</small></> : role}</td>
                  <td>{actionLabel(row.action)}</td>
                  <td>{row.targetType ? <>{row.targetType}{row.targetId && <small className="cell-note mono">{row.targetId.slice(0, 8)}</small>}</> : "—"}</td>
                  <td className="report-message">{row.reason || "—"}</td>
                  <td className="row-actions">
                    <button type="button" className="button button--secondary" aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "More"} details: ${actionLabel(row.action)}, ${formatDate(row.createdAt)}`} onClick={() => setOpen(expanded ? null : row.id)}>
                      {expanded ? "Hide" : "More"}
                    </button>
                  </td>
                </tr>
                {expanded && <tr className="details-row"><td colSpan={6}>
                  <dl className="report-facts">
                    <div><dt>IP address</dt><dd>{row.ipAddress || "—"}</dd></div>
                    <div><dt>Target id</dt><dd className="mono">{row.targetId || "—"}</dd></div>
                  </dl>
                  <h3 className="report-heading">Details</h3>
                  <pre className="report-details" tabIndex={0}>{JSON.stringify(row.metadata ?? {}, null, 2)}</pre>
                </td></tr>}
              </Fragment>;
            })}</tbody>
          </table></div>
          <PageControls data={rows.data} />
        </>}
    </DataPanel>
  </>;
}
