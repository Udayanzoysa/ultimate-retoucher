import { api } from "@founders/api-client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { errorWords } from "../../shared/api-errors.ts";
import type { Page } from "../../shared/contracts";
import { formatDate } from "../../shared/format.ts";
import { canChange } from "../../shared/roles.ts";
import { useEndSessionIfSignedOut, useStaff } from "../../shared/session.tsx";
import { DataPanel, EmptyState, Header, LoadState, Notice as Problem, PageControls, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { NoticeForm } from "./notice-form.tsx";
import { levelLabel, noticeState, whereLabel, type Notice, type NoticeState } from "./notice-words.ts";

const badgeStatus: Record<NoticeState, string> = { Showing: "active", Scheduled: "pending", Ended: "neutral", Hidden: "neutral" };

export function NoticesPage() {
  const { role } = useStaff();
  const canEdit = canChange(role, "notices");
  const [params] = useSearchParams();
  const page = Math.max(1, Number(params.get("page")) || 1);
  const notices = useEndpoint<Page<Notice>>(`/admin/notices/?page=${page}`);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [form, setForm] = useState<{ notice?: Notice } | null>(null);
  const [busy, setBusy] = useState("");
  const endSessionIfSignedOut = useEndSessionIfSignedOut();
  const now = new Date();

  async function setActive(notice: Notice, isActive: boolean) {
    if (busy) return;
    setBusy(notice.id);
    setProblem("");
    setMessage("");
    try {
      await api(`/admin/notices/${notice.id}/`, { method: "PATCH", body: { isActive } });
      setMessage(isActive ? "Notice is shown again." : "Notice is hidden.");
      notices.reload();
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      setProblem(errorWords(error));
    } finally {
      setBusy("");
    }
  }

  return <>
    <Header title="Notices" description="Messages that show on the website, in the app, or both."
      actions={canEdit ? <button type="button" className="button button--primary" onClick={() => setForm({})}><Plus size={16} />New notice</button> : undefined} />
    {message && <p role="status" className="confirmation">{message}</p>}
    {problem && <Problem>{problem}</Problem>}
    <DataPanel title="All notices">
      {!notices.data ? <LoadState error={notices.error} retry={notices.reload} label="Loading notices…" />
        : notices.data.results.length === 0 ? <EmptyState title="No notices yet.">{canEdit ? "Add one with New notice." : "Nothing has been added."}</EmptyState>
        : <>
          <div className="table-scroll"><table>
            <thead><tr>
              <th scope="col">Title</th><th scope="col">Where</th><th scope="col">Level</th><th scope="col">State</th>
              <th scope="col">Start</th><th scope="col">End</th>{canEdit && <th scope="col">Actions</th>}
            </tr></thead>
            <tbody>{notices.data.results.map((notice) => {
              const state = noticeState(notice, now);
              return <tr key={notice.id}>
                <td>{notice.title}</td>
                <td>{whereLabel(notice.where)}</td>
                <td>{levelLabel(notice.level)}</td>
                <td><StatusBadge status={badgeStatus[state]} label={state} /></td>
                <td>{notice.startsAt ? formatDate(notice.startsAt) : "Now"}</td>
                <td>{notice.endsAt ? formatDate(notice.endsAt) : "No end"}</td>
                {canEdit && <td className="row-actions">
                  <button type="button" className="button button--secondary" aria-label={`Edit ${notice.title}`} onClick={() => setForm({ notice })}>Edit</button>
                  <button type="button" className="button button--secondary" aria-label={`${notice.isActive ? "Hide" : "Show"} ${notice.title}`} disabled={busy === notice.id} onClick={() => setActive(notice, !notice.isActive)}>
                    {notice.isActive ? "Hide" : "Show"}
                  </button>
                </td>}
              </tr>;
            })}</tbody>
          </table></div>
          <PageControls data={notices.data} />
        </>}
    </DataPanel>
    {form && <NoticeForm key={form.notice?.id ?? "new"} notice={form.notice} onClose={() => setForm(null)}
      onSaved={(words) => { setForm(null); setMessage(words); notices.reload(); }} />}
  </>;
}
