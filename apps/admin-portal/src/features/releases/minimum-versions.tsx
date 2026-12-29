import { api } from "@founders/api-client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { errorWords, fieldError } from "../../shared/api-errors.ts";
import { closeHandlers } from "../../shared/dialog-close.ts";
import { formatDate } from "../../shared/format.ts";
import { returnFocus } from "../../shared/return-focus.ts";
import { useEndSessionIfSignedOut } from "../../shared/session.tsx";
import { DataPanel, EmptyState, LoadState, Notice } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { channelLabel, currentMinimums, isVersion, MINIMUM_SLOTS, minimumVersionWarning, osLabel, type MinimumVersion, type Release, type ReleaseChannel, type ReleaseOs } from "./release-words.ts";

/** `installers` is the whole installer list when it fits on one page, else null (then nothing is checked). */
export function MinimumVersions({ canEdit, installers, onSaved }: { canEdit: boolean; installers: Release[] | null; onSaved: (words: string) => void }) {
  const rows = useEndpoint<MinimumVersion[]>("/admin/minimum-versions/");

  return <DataPanel title="Oldest version allowed" description="Older apps still open, but must update before they export with retouch tools.">
    {!rows.data ? <LoadState error={rows.error} retry={rows.reload} label="Loading oldest versions…" /> : <>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">System</th><th scope="col">Channel</th><th scope="col">Oldest version</th><th scope="col">Set</th></tr></thead>
        <tbody>{currentMinimums(rows.data).map((row, index) => {
          const slot = MINIMUM_SLOTS[index];
          return <tr key={`${slot.os}-${slot.channel}`}>
            <td>{osLabel(slot.os)}</td>
            <td>{channelLabel(slot.channel)}</td>
            <td>{row ? row.version : "Not set"}</td>
            <td>{row ? <>{formatDate(row.setAt)}<span className="table-note">{row.setBy}</span></> : "—"}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <details className="price-history minimum-history">
        <summary>History</summary>
        {rows.data.length === 0 ? <EmptyState title="Nothing set yet." /> : <div className="table-scroll"><table>
          <thead><tr><th scope="col">When</th><th scope="col">System</th><th scope="col">Channel</th><th scope="col">Version</th><th scope="col">Set by</th><th scope="col">Reason</th></tr></thead>
          <tbody>{rows.data.map((row) => <tr key={row.id}>
            <td>{formatDate(row.setAt)}</td><td>{osLabel(row.os)}</td><td>{channelLabel(row.channel)}</td>
            <td>{row.version}</td><td>{row.setBy}</td><td>{row.reason}</td>
          </tr>)}</tbody>
        </table></div>}
      </details>
      {canEdit && <SetMinimum installers={installers} onSaved={(words) => { onSaved(words); rows.reload(); }} />}
    </>}
  </DataPanel>;
}

function SetMinimum({ installers, onSaved }: { installers: Release[] | null; onSaved: (words: string) => void }) {
  const id = useId();
  const [asking, setAsking] = useState("");
  const [os, setOs] = useState<ReleaseOs>("windows");
  const [channel, setChannel] = useState<ReleaseChannel>("stable");
  const [version, setVersion] = useState("");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const [versionProblem, setVersionProblem] = useState("");
  const [sending, setSending] = useState(false);
  const endSessionIfSignedOut = useEndSessionIfSignedOut();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setProblem("");
    setVersionProblem("");
    const text = version.trim();
    if (!isVersion(text)) {
      setVersionProblem("A version looks like 1.2.3.");
      return;
    }
    if (!reason.trim()) {
      setProblem("Write a short reason.");
      return;
    }
    // Only checked when the whole installer list is on this page; otherwise a missing installer may just be on another page.
    const warning = installers ? minimumVersionWarning(installers, os, channel, text) : null;
    if (warning) {
      setAsking(warning);
      return;
    }
    void send(text);
  }

  async function send(text: string) {
    setSending(true);
    try {
      await api("/admin/minimum-versions/", { method: "POST", body: { os, channel, version: text, reason: reason.trim() } });
      setVersion("");
      setReason("");
      setSending(false);
      onSaved(`Oldest version for ${osLabel(os)} ${channelLabel(channel)} is now ${text}.`);
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      const own = fieldError(error, "version");
      setVersionProblem(own ?? "");
      setProblem(own ? "" : errorWords(error));
      setSending(false);
    }
  }

  return <form className="release-form minimum-form" onSubmit={submit} aria-busy={sending}>
    <h3 className="form-title">Set the oldest version</h3>
    {problem && <Notice>{problem}</Notice>}
    <div className="form-field">
      <label htmlFor={`${id}-os`}>System</label>
      <select id={`${id}-os`} value={os} disabled={sending} onChange={(event) => setOs(event.target.value as ReleaseOs)}>
        <option value="windows">Windows</option>
        <option value="mac">Mac</option>
      </select>
    </div>
    <div className="form-field">
      <label htmlFor={`${id}-channel`}>Channel</label>
      <select id={`${id}-channel`} value={channel} disabled={sending} onChange={(event) => setChannel(event.target.value as ReleaseChannel)}>
        <option value="stable">Stable</option>
        <option value="beta">Beta</option>
      </select>
    </div>
    <div className="form-field">
      <label htmlFor={`${id}-version`}>Version</label>
      <input id={`${id}-version`} inputMode="numeric" autoComplete="off" placeholder="1.2.3" value={version} readOnly={sending}
        aria-invalid={versionProblem ? true : undefined} aria-describedby={versionProblem ? `${id}-version-problem` : undefined}
        onChange={(event) => setVersion(event.target.value)} />
      {versionProblem && <small id={`${id}-version-problem`} role="alert" className="field-problem">{versionProblem}</small>}
    </div>
    <div className="form-field form-field--wide">
      <label htmlFor={`${id}-reason`}>Reason</label>
      <textarea id={`${id}-reason`} rows={2} maxLength={500} value={reason} readOnly={sending} aria-describedby={`${id}-hint`}
        onChange={(event) => setReason(event.target.value)} />
      <small id={`${id}-hint`} className="field-hint">Saved in the audit log.</small>
    </div>
    <div className="form-actions">
      <button type="submit" className="button button--primary" disabled={sending}>{sending ? "Saving…" : "Set oldest version"}</button>
    </div>
    {asking && <ConfirmAnyway words={asking} onCancel={() => setAsking("")} onConfirm={() => { setAsking(""); void send(version.trim()); }} />}
  </form>;
}

/** Asks before setting an oldest version that no published installer meets. Focus returns to the button that opened it. */
function ConfirmAnyway({ words, onCancel, onConfirm }: { words: string; onCancel: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const id = useId();

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const from = opener.current;
    return () => returnFocus(from);
  }, []);

  return <dialog ref={dialog} className="decision-dialog" aria-labelledby={`${id}-title`} {...closeHandlers(false, onCancel)}>
    <h2 id={`${id}-title`}>Set this version anyway?</h2>
    <p>{words}</p>
    <div className="dialog-actions">
      <button className="button button--secondary" type="button" onClick={onCancel}>Cancel</button>
      <button className="button button--danger" type="button" onClick={onConfirm}>Set it anyway</button>
    </div>
  </dialog>;
}
