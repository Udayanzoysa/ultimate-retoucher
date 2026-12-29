import { api } from "@founders/api-client";
import { Plus } from "lucide-react";
import { useId, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { Page } from "../../shared/contracts";
import { formatDate } from "../../shared/format.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import { roleLabel, type StaffRole } from "../../shared/roles.ts";
import { useStaff } from "../../shared/session.tsx";
import { DataPanel, EmptyState, Header, LoadState, PageControls, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { AddStaffForm, type AddedStaff } from "./add-staff-form.tsx";
import { roleChoices, roleDescription, staffActions, staffErrorWords, type StaffAction, type StaffMember } from "./staff-words.ts";

type Open = { action: StaffAction; member: StaffMember };

export function StaffPage() {
  const { user } = useStaff();
  const [params] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const staff = useEndpoint<Page<StaffMember>>(`/admin/staff/?page=${page}`);
  const [message, setMessage] = useState("");
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Open | null>(null);

  function done(words: string) {
    setOpen(null);
    setMessage(words);
    staff.reload();
  }

  function added(member: AddedStaff) {
    setAdding(false);
    setMessage(member.emailSent
      ? `Added. We emailed ${member.email} a link to set a password.`
      : "Added, but the email didn’t send. Ask them to use “Forgot password” on the Ultimate Retoucher website.");
    staff.reload();
  }

  return <>
    <Header title="Staff" description="Who can use the Admin Console, and what they can do."
      actions={<button type="button" className="button button--primary" onClick={() => { setMessage(""); setAdding(true); }}><Plus size={16} />Add staff</button>} />
    {message && <p role="status" className="confirmation">{message}</p>}
    <DataPanel title="Staff members">
      {!staff.data ? <LoadState error={staff.error} retry={staff.reload} label="Loading staff…" />
        : staff.data.results.length === 0 ? <EmptyState title="No staff yet.">Add one with Add staff.</EmptyState>
        : <>
          <div className="table-scroll"><table>
            <thead><tr>
              <th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Two-step</th><th scope="col">Added</th><th scope="col">Actions</th>
            </tr></thead>
            <tbody>{staff.data.results.map((member) => {
              const actions = staffActions(user.id, member);
              return <tr key={member.id}>
                <td><strong>{member.fullName || member.email}</strong>{member.fullName && <small className="cell-note">{member.email}</small>}
                  {member.id === user.id && <small className="cell-note">This is you</small>}</td>
                <td>{roleLabel(member.role)}</td>
                <td><StatusBadge status={member.status} /></td>
                <td>{member.twoStep ? "Set up" : "Not set up yet"}</td>
                <td>{formatDate(member.createdAt)}</td>
                <td className="row-actions">
                  {actions.includes("role") && <button type="button" className="button button--secondary" aria-label={`Change role: ${member.fullName || member.email}`} onClick={() => setOpen({ action: "role", member })}>Change role</button>}
                  {actions.includes("suspend") && <button type="button" className="button button--secondary" aria-label={`Suspend ${member.fullName || member.email}`} onClick={() => setOpen({ action: "suspend", member })}>Suspend</button>}
                  {actions.includes("reactivate") && <button type="button" className="button button--secondary" aria-label={`Reactivate ${member.fullName || member.email}`} onClick={() => setOpen({ action: "reactivate", member })}>Reactivate</button>}
                  {actions.includes("resetTwoStep") && <button type="button" className="button button--secondary" aria-label={`Reset two-step: ${member.fullName || member.email}`} onClick={() => setOpen({ action: "resetTwoStep", member })}>Reset two-step</button>}
                  {actions.length === 0 && <span className="cell-note">Ask another owner to change your own account.</span>}
                </td>
              </tr>;
            })}</tbody>
          </table></div>
          <PageControls data={staff.data} />
        </>}
    </DataPanel>
    {adding && <AddStaffForm onClose={() => setAdding(false)} onAdded={added} />}
    {open && <StaffDialog key={`${open.action}-${open.member.id}`} {...open} onClose={() => setOpen(null)} onDone={done} />}
  </>;
}

function StaffDialog({ action, member, onClose, onDone }: Open & { onClose: () => void; onDone: (words: string) => void }) {
  const name = member.fullName || member.email;
  const base = `/admin/staff/${member.id}/`;
  const roleId = useId();
  const [role, setRole] = useState<StaffRole>(member.role);

  if (action === "role") {
    return <ReasonDialog title="Change role" description={`Choose a new role for ${name}.`} confirmLabel="Change role"
      errorWords={staffErrorWords} onClose={onClose}
      check={() => role === member.role ? `${name} is already ${roleLabel(role)}. Choose a different role.` : null}
      onConfirm={async (reason) => {
        await api(base, { method: "PATCH", body: { role, reason } });
        onDone(`${name} is now ${roleLabel(role)}.`);
      }}>
      {({ sending }) => <div className="form-field">
        <label htmlFor={roleId}>Role</label>
        <select id={roleId} value={role} disabled={sending} aria-describedby={`${roleId}-hint`} onChange={(event) => setRole(event.target.value as StaffRole)}>
          {roleChoices.map((choice) => <option key={choice} value={choice}>{roleLabel(choice)}</option>)}
        </select>
        <small id={`${roleId}-hint`} className="field-hint">{roleDescription(role)}</small>
      </div>}
    </ReasonDialog>;
  }
  if (action === "resetTwoStep") {
    return <ReasonDialog title="Reset two-step" description="They’re signed out now and set up two-step again at their next sign-in."
      confirmLabel="Reset two-step" danger errorWords={staffErrorWords} onClose={onClose}
      onConfirm={async (reason) => {
        await api(`${base}reset-two-step/`, { method: "POST", body: { reason } });
        onDone(`Two-step was reset for ${name}.`);
      }} />;
  }
  const suspend = action === "suspend";
  return <ReasonDialog title={suspend ? "Suspend staff member" : "Reactivate staff member"}
    description={suspend ? `${name} is signed out now and can’t sign in until you reactivate them.` : `${name} can sign in again.`}
    confirmLabel={suspend ? "Suspend" : "Reactivate"} danger={suspend} errorWords={staffErrorWords} onClose={onClose}
    onConfirm={async (reason) => {
      await api(base, { method: "PATCH", body: { status: suspend ? "suspended" : "active", reason } });
      onDone(suspend ? `${name} is suspended.` : `${name} is active again.`);
    }} />;
}
