import { api } from "@founders/api-client";
import { Fragment, useState } from "react";
import type { AppSession, Computer } from "../../shared/contracts";
import { formatDate } from "../../shared/format.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import { DataPanel, EmptyState, StatusBadge } from "../../shared/ui";
import { ComputerIssuances } from "./computer-issuances.tsx";
import { unpaidLine } from "./issuance-words.ts";
import { computerErrorWords, osLabel } from "./licence-words.ts";

type Done = (words: string) => void;

/** Block or unblock a computer, asking for a reason (saved in the audit log). */
export function ComputerDialog({ computer, action, onDone, onClose }: {
  computer: { id: string; name: string }; action: "block" | "unblock"; onDone: Done; onClose: () => void;
}) {
  async function confirm(reason: string) {
    await api(`/admin/computers/${computer.id}/${action}/`, { method: "POST", body: { reason } });
    onClose();
    onDone(action === "block" ? `${computer.name} is blocked.` : `${computer.name} is unblocked.`);
  }
  return action === "block"
    ? <ReasonDialog title={`Block ${computer.name}?`} description="It loses its place and can’t take a place or export until you unblock it."
        confirmLabel="Block computer" danger errorWords={computerErrorWords} onConfirm={confirm} onClose={onClose} />
    : <ReasonDialog title={`Unblock ${computer.name}?`} description="It can take a place and export again."
        confirmLabel="Unblock computer" errorWords={computerErrorWords} onConfirm={confirm} onClose={onClose} />;
}

/** A customer’s computers, with Block and Unblock for roles that may change them. */
export function ComputersSection({ computers, canAct, onDone }: { computers: Computer[]; canAct: boolean; onDone: Done }) {
  const [open, setOpen] = useState<{ computer: Computer; action: "block" | "unblock" } | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  return <DataPanel title="Computers">
    {computers.length ? <div className="table-scroll"><table>
      <thead><tr><th>Computer</th><th>System</th><th>Last seen</th><th>App version</th><th>Status</th>{canAct && <th><span className="sr-only">Actions</span></th>}</tr></thead>
      <tbody>{computers.map((computer) => { const unpaid = unpaidLine(computer.unpaidOfflineExports); return <Fragment key={computer.id}><tr>
        <td><strong>{computer.name}</strong>
          <div className="row-actions"><button type="button" className="button button--secondary" aria-expanded={shown === computer.id}
            aria-label={`Licence history ${computer.name}`}
            onClick={() => setShown(shown === computer.id ? null : computer.id)}>Licence history</button></div></td>
        <td>{osLabel(computer.os)}</td>
        <td>{formatDate(computer.lastSeenAt)}</td>
        <td>{computer.lastAppVersion || "—"}</td>
        <td>{computer.blocked
          ? <><StatusBadge status="suspended" label="Blocked" />{computer.blockReason && <small className="cell-note">{computer.blockReason}</small>}</>
          : <StatusBadge status="active" label="OK" />}{unpaid && <small className="cell-note">{unpaid}</small>}</td>
        {canAct && <td><button type="button" className={`button ${computer.blocked ? "button--secondary" : "button--danger"}`}
          aria-label={`${computer.blocked ? "Unblock" : "Block"} ${computer.name}`}
          onClick={() => setOpen({ computer, action: computer.blocked ? "unblock" : "block" })}>{computer.blocked ? "Unblock" : "Block"}</button></td>}
      </tr>{shown === computer.id && <tr className="details-row"><td colSpan={canAct ? 6 : 5}><ComputerIssuances computerId={computer.id} /></td></tr>}</Fragment>; })}</tbody>
    </table></div> : <EmptyState title="No computers yet." />}
    {open && <ComputerDialog computer={open.computer} action={open.action} onDone={onDone} onClose={() => setOpen(null)} />}
  </DataPanel>;
}

/** A customer’s live app sign-ins, with Sign out for roles that may change them. */
export function AppSessionsSection({ sessions, canAct, onDone }: { sessions: AppSession[]; canAct: boolean; onDone: Done }) {
  const [open, setOpen] = useState<AppSession | null>(null);

  async function confirm(session: AppSession, reason: string) {
    await api(`/admin/app-sessions/${session.id}/revoke/`, { method: "POST", body: { reason } });
    setOpen(null);
    onDone(`${session.computerName} is signed out.`);
  }

  return <DataPanel title="App sign-ins">
    {sessions.length ? <div className="table-scroll"><table>
      <thead><tr><th>Computer</th><th>App version</th><th>Signed in</th><th>Last used</th>{canAct && <th><span className="sr-only">Actions</span></th>}</tr></thead>
      <tbody>{sessions.map((session) => <tr key={session.id}>
        <td><strong>{session.computerName}</strong></td>
        <td>{session.appVersion || "—"}</td>
        <td>{formatDate(session.createdAt)}</td>
        <td>{formatDate(session.lastUsedAt)}</td>
        {canAct && <td><button type="button" className="button button--secondary" aria-label={`Sign out ${session.computerName}`} onClick={() => setOpen(session)}>Sign out</button></td>}
      </tr>)}</tbody>
    </table></div> : <EmptyState title="No app sign-ins." />}
    {open && <ReasonDialog title={`Sign out ${open.computerName}?`} description="The app on this computer must sign in again."
      confirmLabel="Sign out" errorWords={computerErrorWords} onConfirm={(reason) => confirm(open, reason)} onClose={() => setOpen(null)} />}
  </DataPanel>;
}
