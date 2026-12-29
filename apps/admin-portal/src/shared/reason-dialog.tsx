import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { errorWords } from "./api-errors.ts";
import { closeHandlers } from "./dialog-close.ts";
import { returnFocus } from "./return-focus.ts";
import { useEndSessionIfSignedOut } from "./session.tsx";
import { Notice } from "./ui";

type Props = {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  maxLength?: number;
  /** Plainer words for server error codes, used before the shared ones. */
  errorWords?: Record<string, string>;
  /** Checks the other fields before the reason is sent; returns a line to show, or null when they are fine. */
  check?: () => string | null;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
  /** Extra fields. Give a function to learn when a request is being sent, so the fields can be locked meanwhile. */
  children?: ReactNode | ((state: { sending: boolean }) => ReactNode);
};

/** A modal that asks for a written reason (saved in the audit log) before a staff change. */
export function ReasonDialog({ title, description, confirmLabel, danger, maxLength = 255, errorWords: words, check, onConfirm, onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const id = useId();
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false); // `sending` changes only on the next render, too late for two clicks at once
  const endSessionIfSignedOut = useEndSessionIfSignedOut();

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const from = opener.current;
    return () => returnFocus(from);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const text = reason.trim();
    const bad = check?.();
    if (bad) {
      setProblem(bad);
      return;
    }
    if (!text) {
      setProblem("Write a short reason.");
      return;
    }
    setProblem("");
    setSending(true);
    busy.current = true;
    try {
      await onConfirm(text);
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      setProblem(errorWords(error, words));
      setSending(false);
      busy.current = false;
    }
  }

  return <dialog ref={dialog} className="decision-dialog" aria-labelledby={`${id}-title`} {...closeHandlers(sending, onClose)}>
    <form onSubmit={submit}>
      <h2 id={`${id}-title`}>{title}</h2>
      <p>{description}</p>
      {problem && <Notice>{problem}</Notice>}
      {typeof children === "function" ? children({ sending }) : children}
      <label htmlFor={`${id}-reason`}>Reason</label>
      <textarea id={`${id}-reason`} rows={3} maxLength={maxLength} readOnly={sending} aria-describedby={`${id}-hint`} value={reason} onChange={(event) => setReason(event.target.value)} />
      <small id={`${id}-hint`} className="field-hint">Saved in the audit log.</small>
      <div className="dialog-actions">
        <button className="button button--secondary" type="button" disabled={sending} onClick={onClose}>Cancel</button>
        <button className={`button ${danger ? "button--danger" : "button--primary"}`} type="submit" disabled={sending}>
          {sending ? "Saving…" : confirmLabel}
        </button>
      </div>
    </form>
  </dialog>;
}
