import { api } from "@founders/api-client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Job, ReconcileAction } from "../../shared/contracts";
import { errorWords } from "../../shared/api-errors.ts";
import { closeHandlers } from "../../shared/dialog-close.ts";
import { focusIsLost, returnFocus } from "../../shared/return-focus.ts";
import { useEndSessionIfSignedOut, useStaff } from "../../shared/session.tsx";
import { DataPanel, Notice } from "../../shared/ui";
import { parseVendorJobId, reconcileActions, reconcileDoneWords, reconcileWords, settleWords, type ReconcileAnswer } from "./job-words.ts";

type Props = { job: Job; onDone: (words: string) => void; onStale: () => void };

/** The ways to settle a job that needs review, for the roles that may. Each asks to confirm first. */
export function Reconcile({ job, onDone, onStale }: Props) {
  const { role } = useStaff();
  const [open, setOpen] = useState<ReconcileAction | null>(null);
  const actions = reconcileActions(role, job);
  const shown = actions.length > 0;
  const wasShown = useRef(shown);
  useEffect(() => {
    // The block went away with the button that had focus. A confirmation line above has taken focus already if there is one.
    if (wasShown.current && !shown && focusIsLost(document)) returnFocus(null);
    wasShown.current = shown;
  }, [shown]);
  if (!shown) return null;

  return <DataPanel title="Settle this job" description={settleWords(job.errorCode)}>
    <div className="panel-actions">
      {actions.map((action) => <button key={action} type="button" className={`button ${reconcileWords[action].danger ? "button--danger" : "button--secondary"}`} onClick={() => setOpen(action)}>
        {reconcileWords[action].button}
      </button>)}
    </div>
    {open && <ReconcileDialog jobId={job.id} action={open}
      onDone={(words) => { setOpen(null); onDone(words); }}
      // After a failed try the job may have changed on the server, so it is read again.
      onClose={(tried) => { setOpen(null); if (tried) onStale(); }} />}
  </DataPanel>;
}

function ReconcileDialog({ jobId, action, onDone, onClose }: {
  jobId: string; action: ReconcileAction; onDone: (words: string) => void; onClose: (tried: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const tried = useRef(false);
  const id = useId();
  const [vendorId, setVendorId] = useState("");
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false); // `sending` changes only on the next render, too late for two clicks at once
  const endSessionIfSignedOut = useEndSessionIfSignedOut();
  const words = reconcileWords[action];

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const from = opener.current;
    return () => returnFocus(from);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    let body: { action: ReconcileAction; providerJobId?: string } = { action };
    if (action === "attach") {
      const parsed = parseVendorJobId(vendorId);
      if ("problem" in parsed) {
        setProblem(parsed.problem);
        return;
      }
      body = { action, providerJobId: parsed.id };
    }
    setProblem("");
    setSending(true);
    busy.current = true;
    tried.current = true;
    try {
      const answer = await api<ReconcileAnswer | undefined>(`/admin/jobs/${jobId}/reconcile/`, { method: "POST", body });
      onDone(reconcileDoneWords(action, answer));
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      setProblem(errorWords(error));
      setSending(false);
      busy.current = false;
    }
  }

  const close = () => onClose(tried.current);

  return <dialog ref={dialog} className="decision-dialog" aria-labelledby={`${id}-title`} {...closeHandlers(sending, close)}>
    <form onSubmit={submit}>
      <h2 id={`${id}-title`}>{words.title}</h2>
      <p>{words.description}</p>
      {problem && <Notice>{problem}</Notice>}
      {action === "attach" && <>
        <label htmlFor={`${id}-vendor`}>Vendor job id</label>
        <input id={`${id}-vendor`} className="credit-input" autoComplete="off" value={vendorId} readOnly={sending}
          onChange={(event) => setVendorId(event.target.value)} />
      </>}
      <div className="dialog-actions">
        <button className="button button--secondary" type="button" disabled={sending} onClick={close}>Cancel</button>
        <button className={`button ${words.danger ? "button--danger" : "button--primary"}`} type="submit" disabled={sending}>
          {sending ? "Saving…" : words.confirm}
        </button>
      </div>
    </form>
  </dialog>;
}
