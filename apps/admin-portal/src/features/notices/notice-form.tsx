import { api } from "@founders/api-client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { errorWords, fieldError } from "../../shared/api-errors.ts";
import { closeHandlers } from "../../shared/dialog-close.ts";
import { returnFocus } from "../../shared/return-focus.ts";
import { useEndSessionIfSignedOut } from "../../shared/session.tsx";
import { Notice as Problem } from "../../shared/ui";
import { fromColomboInput, toColomboInput, type Notice, type NoticeLevel, type NoticeWhere } from "./notice-words.ts";

const FIELDS = ["title", "body", "where", "level", "startsAt", "endsAt"] as const;

/** The form for a new notice (no `notice`) or for changing one. */
export function NoticeForm({ notice, onClose, onSaved }: { notice?: Notice; onClose: () => void; onSaved: (words: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const id = useId();
  const [title, setTitle] = useState(notice?.title ?? "");
  const [body, setBody] = useState(notice?.body ?? "");
  const [where, setWhere] = useState<NoticeWhere>(notice?.where ?? "both");
  const [level, setLevel] = useState<NoticeLevel>(notice?.level ?? "info");
  const [startsAt, setStartsAt] = useState(toColomboInput(notice?.startsAt ?? null));
  const [endsAt, setEndsAt] = useState(toColomboInput(notice?.endsAt ?? null));
  const [isActive, setIsActive] = useState(notice?.isActive ?? true);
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
    if (!title.trim()) found.title = "Write a title.";
    if (!body.trim()) found.body = "Write the message.";
    if (startsAt && !fromColomboInput(startsAt)) found.startsAt = "Enter a date and time.";
    if (endsAt && !fromColomboInput(endsAt)) found.endsAt = "Enter a date and time.";
    if (Object.keys(found).length) { setFields(found); return; }
    setSending(true);
    try {
      const payload = { title: title.trim(), body: body.trim(), where, level, isActive, startsAt: fromColomboInput(startsAt), endsAt: fromColomboInput(endsAt) };
      if (notice) await api(`/admin/notices/${notice.id}/`, { method: "PATCH", body: payload });
      else await api("/admin/notices/", { method: "POST", body: payload });
      onSaved(notice ? "Notice saved." : "Notice added.");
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
      <h2 id={`${id}-title`}>{notice ? "Edit notice" : "New notice"}</h2>
      <p>It shows on the website, in the app, or both.</p>
      {problem && <Problem>{problem}</Problem>}
      <div className="dialog-fields">
        <div className="form-field">
          <label htmlFor={`${id}-t`}>Title</label>
          <input id={`${id}-t`} maxLength={150} autoComplete="off" value={title} readOnly={sending} {...described("title")} onChange={(event) => setTitle(event.target.value)} />
          {note("title")}
        </div>
        <div className="form-field">
          <label htmlFor={`${id}-b`}>Message</label>
          <textarea id={`${id}-b`} rows={4} value={body} readOnly={sending} {...described("body")} onChange={(event) => setBody(event.target.value)} />
          {note("body")}
        </div>
        <div className="form-field">
          <label htmlFor={`${id}-w`}>Where</label>
          <select id={`${id}-w`} value={where} disabled={sending} {...described("where")} onChange={(event) => setWhere(event.target.value as NoticeWhere)}>
            <option value="both">Website and app</option>
            <option value="website">Website</option>
            <option value="app">App</option>
          </select>
          {note("where")}
        </div>
        <div className="form-field">
          <label htmlFor={`${id}-l`}>Level</label>
          <select id={`${id}-l`} value={level} disabled={sending} {...described("level")} onChange={(event) => setLevel(event.target.value as NoticeLevel)}>
            <option value="info">Info</option>
            <option value="warning">Warning</option>
          </select>
          {note("level")}
        </div>
        <div className="form-field">
          <label htmlFor={`${id}-s`}>Start (optional)</label>
          <input id={`${id}-s`} type="datetime-local" value={startsAt} readOnly={sending} {...described("startsAt")} onChange={(event) => setStartsAt(event.target.value)} />
          <small className="field-hint">Sri Lanka time. Empty means it starts now.</small>
          {note("startsAt")}
        </div>
        <div className="form-field">
          <label htmlFor={`${id}-e`}>End (optional)</label>
          <input id={`${id}-e`} type="datetime-local" value={endsAt} readOnly={sending} {...described("endsAt")} onChange={(event) => setEndsAt(event.target.value)} />
          <small className="field-hint">Sri Lanka time. Empty means it never ends.</small>
          {note("endsAt")}
        </div>
        <div className="form-field form-field--check">
          <input id={`${id}-a`} type="checkbox" checked={isActive} disabled={sending} onChange={(event) => setIsActive(event.target.checked)} />
          <label htmlFor={`${id}-a`}>Show this notice</label>
        </div>
      </div>
      <div className="dialog-actions">
        <button className="button button--secondary" type="button" disabled={sending} onClick={onClose}>Cancel</button>
        <button className="button button--primary" type="submit" disabled={sending}>{sending ? "Saving…" : "Save notice"}</button>
      </div>
    </form>
  </dialog>;
}
