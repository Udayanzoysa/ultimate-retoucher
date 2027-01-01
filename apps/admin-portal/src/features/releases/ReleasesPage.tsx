import { api } from "@founders/api-client";
import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { errorWords } from "../../shared/api-errors.ts";
import { closeHandlers } from "../../shared/dialog-close.ts";
import type { Page } from "../../shared/contracts";
import { formatBytes, formatDate } from "../../shared/format.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import { canChange } from "../../shared/roles.ts";
import { returnFocus } from "../../shared/return-focus.ts";
import { useEndSessionIfSignedOut, useStaff } from "../../shared/session.tsx";
import { DataPanel, EmptyState, Header, LoadState, Notice, PageControls, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { MinimumVersions } from "./minimum-versions.tsx";
import { publishLabel, releaseActions, releaseName, releaseStatusLabel, channelLabel, systemLabel, type Release, type ReleaseStatus } from "./release-words.ts";
import { UploadRelease } from "./upload-release.tsx";

const badgeStatus: Record<ReleaseStatus, string> = { draft: "pending", published: "active", withdrawn: "suspended" };

export function ReleasesPage() {
  const { role } = useStaff();
  const canEdit = canChange(role, "releases");
  const [params] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const releases = useEndpoint<Page<Release>>(`/admin/releases/?page=${page}`);
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<{ kind: "publish" | "withdraw"; release: Release } | null>(null);

  const done = (words: string) => { setDialog(null); setNotice(words); releases.reload(); };

  return <>
    <Header title="App releases" description="The installers customers download, and the oldest app version allowed." />
    {notice && <p role="status" className="confirmation">{notice}</p>}
    <DataPanel title="Installers">
      {!releases.data ? <LoadState error={releases.error} retry={releases.reload} label="Loading installers…" />
        : releases.data.results.length === 0 ? <EmptyState title="No installers yet.">Add one below. It starts as a draft.</EmptyState>
        : <>
          <div className="table-scroll"><table>
            <thead><tr>
              <th scope="col">System</th><th scope="col">Version</th><th scope="col">Channel</th><th scope="col">Status</th>
              <th scope="col">Size</th><th scope="col">Signing</th><th scope="col">Published</th><th scope="col">SHA-256</th>
              {canEdit && <th scope="col">Actions</th>}
            </tr></thead>
            <tbody>{releases.data.results.map((release) => <tr key={release.id}>
              <td>{systemLabel(release.os, release.arch)}</td>
              <td>{release.version}</td>
              <td>{channelLabel(release.channel)}</td>
              <td><StatusBadge status={badgeStatus[release.status]} label={releaseStatusLabel(release.status)} /></td>
              <td>{release.size === null ? "Link only" : formatBytes(release.size)}</td>
              <td>{release.signed ? "Signed" : "Not signed"}</td>
              <td>{release.publishedAt
                ? <>{formatDate(release.publishedAt)}<span className="table-note">{release.publishedBy ?? "—"}</span></>
                : "—"}</td>
              <td className="mono hash-cell">{release.sha256 || "—"}</td>
              {/* Publish and Withdraw share one key (a row never has both) so the button survives the reload and keeps focus. */}
              {canEdit && <td>{releaseActions(release.status).map((kind) => kind === "publish"
                ? <button key="status" type="button" className={`button ${release.status === "withdrawn" ? "button--secondary" : "button--primary"}`} aria-label={`${publishLabel(release.status)}: ${releaseName(release)}`} onClick={() => setDialog({ kind, release })}>{publishLabel(release.status)}</button>
                : <button key="status" type="button" className="button button--danger" aria-label={`Withdraw: ${releaseName(release)}`} onClick={() => setDialog({ kind, release })}>Withdraw</button>)}</td>}
            </tr>)}</tbody>
          </table></div>
          <PageControls data={releases.data} />
        </>}
    </DataPanel>
    {canEdit && <UploadRelease onSaved={(words) => { setNotice(words); releases.reload(); }} />}
    <MinimumVersions canEdit={canEdit} installers={releases.data && !releases.data.next && !releases.data.previous ? releases.data.results : null} onSaved={setNotice} />
    {dialog?.kind === "publish" && <ConfirmPublish release={dialog.release} onClose={() => setDialog(null)} onDone={done} />}
    {dialog?.kind === "withdraw" && <WithdrawRelease release={dialog.release} onClose={() => setDialog(null)} onDone={done} />}
  </>;
}

function WithdrawRelease({ release, onClose, onDone }: { release: Release; onClose: () => void; onDone: (words: string) => void }) {
  async function confirm(reason: string) {
    await api(`/admin/releases/${release.id}/withdraw/`, { method: "POST", body: { reason } });
    onDone(`${releaseName(release)} is withdrawn.`);
  }
  return <ReasonDialog
    title={`Withdraw ${releaseName(release)}?`}
    description="Customers can no longer download it."
    confirmLabel="Withdraw"
    danger
    maxLength={500}
    onConfirm={confirm}
    onClose={onClose}
  />;
}

function ConfirmPublish({ release, onClose, onDone }: { release: Release; onClose: () => void; onDone: (words: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const id = useId();
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const endSessionIfSignedOut = useEndSessionIfSignedOut();
  const again = release.status === "withdrawn";

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const from = opener.current;
    return () => returnFocus(from);
  }, []);

  async function confirm() {
    if (sending) return;
    setProblem("");
    setSending(true);
    try {
      await api(`/admin/releases/${release.id}/publish/`, { method: "POST" });
      onDone(`${releaseName(release)} is published${again ? " again" : ""}.`);
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      setProblem(errorWords(error));
      setSending(false);
    }
  }

  return <dialog ref={dialog} className="decision-dialog" aria-labelledby={`${id}-title`} {...closeHandlers(sending, onClose)}>
    <h2 id={`${id}-title`}>Publish {releaseName(release)}{again && " again"}?</h2>
    <p>{again ? "It was withdrawn. Customers can download it again, unless a newer one is public." : "Customers can download it at once."}</p>
    {problem && <Notice>{problem}</Notice>}
    <div className="dialog-actions">
      <button className="button button--secondary" type="button" disabled={sending} onClick={onClose}>Cancel</button>
      <button className="button button--primary" type="button" disabled={sending} onClick={confirm}>{sending ? "Saving…" : publishLabel(release.status)}</button>
    </div>
  </dialog>;
}
