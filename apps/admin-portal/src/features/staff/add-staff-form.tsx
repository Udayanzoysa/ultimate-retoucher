import { api } from "@founders/api-client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { errorWords, fieldError } from "../../shared/api-errors.ts";
import { closeHandlers } from "../../shared/dialog-close.ts";
import { roleLabel, type StaffRole } from "../../shared/roles.ts";
import { returnFocus } from "../../shared/return-focus.ts";
import { useEndSessionIfSignedOut } from "../../shared/session.tsx";
import { Notice as Problem } from "../../shared/ui";
import { roleChoices, roleDescription, type StaffMember } from "./staff-words.ts";

const FIELDS = ["email", "fullName", "role", "reason"] as const;

/** What the server sends back for a new member. */
export type AddedStaff = StaffMember & { emailSent: boolean };

/** The form for a new staff member. */
export function AddStaffForm({ onClose, onAdded }: { onClose: () => void; onAdded: (added: AddedStaff) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const id = useId();
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<StaffRole>("support");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const endSessionIfSignedOut = useEndSessionIfSignedOut();

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const from = opener.current;
    return () => returnFocus(from);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setProblem("");
    setFields({});
    const found: Record<string, string> = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) found.email = "Enter an email address, like name@example.com.";
    if (!fullName.trim()) found.fullName = "Write their full name.";
    if (!reason.trim()) found.reason = "Write a short reason.";
    if (Object.keys(found).length) { setFields(found); return; }
    setSending(true);
    try {
      const added = await api<AddedStaff>("/admin/staff/", {
        method: "POST",
        body: { email: email.trim(), fullName: fullName.trim(), role, reason: reason.trim() },
      });
      onAdded(added);
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      const shown: Record<string, string> = {};
      for (const field of FIELDS) {
        const message = fieldError(error, field);
        if (message) shown[field] = message;
      }
      setFields(shown);
      if (!Object.keys(shown).length) setProblem(errorWords(error));
      setSending(false);
    }
  }

  const note = (field: string) => fields[field]
    ? <small id={`${id}-${field}-problem`} role="alert" className="field-problem">{fields[field]}</small> : null;
  const described = (field: string) => ({ "aria-invalid": fields[field] ? true : undefined, "aria-describedby": fields[field] ? `${id}-${field}-problem` : undefined });

  return <dialog ref={dialog} className="decision-dialog dialog--form" aria-labelledby={`${id}-title`} {...closeHandlers(sending, onClose)}>
    <form onSubmit={submit} noValidate aria-busy={sending}>
      <h2 id={`${id}-title`}>Add staff</h2>
      <p>We email them a link to set a password. They set up two-step at their first sign-in.</p>
      {problem && <Problem>{problem}</Problem>}
      <div className="dialog-fields">
        <div className="form-field">
          <label htmlFor={`${id}-email`}>Email</label>
          <input id={`${id}-email`} type="email" maxLength={254} autoComplete="off" value={email} readOnly={sending} {...described("email")} onChange={(event) => setEmail(event.target.value)} />
          {note("email")}
        </div>
        <div className="form-field">
          <label htmlFor={`${id}-name`}>Full name</label>
          <input id={`${id}-name`} maxLength={150} autoComplete="off" value={fullName} readOnly={sending} {...described("fullName")} onChange={(event) => setFullName(event.target.value)} />
          {note("fullName")}
        </div>
        <div className="form-field">
          <label htmlFor={`${id}-role`}>Role</label>
          <select id={`${id}-role`} value={role} disabled={sending} aria-describedby={`${id}-role-hint`} onChange={(event) => setRole(event.target.value as StaffRole)}>
            {roleChoices.map((choice) => <option key={choice} value={choice}>{roleLabel(choice)}</option>)}
          </select>
          <small id={`${id}-role-hint`} className="field-hint">{roleDescription(role)}</small>
          {note("role")}
        </div>
        <div className="form-field">
          <label htmlFor={`${id}-reason`}>Reason</label>
          <textarea id={`${id}-reason`} rows={3} maxLength={255} value={reason} readOnly={sending} {...described("reason")} onChange={(event) => setReason(event.target.value)} />
          <small className="field-hint">Saved in the audit log.</small>
          {note("reason")}
        </div>
      </div>
      <div className="dialog-actions">
        <button className="button button--secondary" type="button" disabled={sending} onClick={onClose}>Cancel</button>
        <button className="button button--primary" type="submit" disabled={sending}>{sending ? "Saving…" : "Add staff"}</button>
      </div>
    </form>
  </dialog>;
}
