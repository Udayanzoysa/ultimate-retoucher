import { apiUpload } from "@founders/api-client";
import { useId, useRef, useState, type FormEvent } from "react";
import { errorWords, fieldError } from "../../shared/api-errors.ts";
import { formatBytes } from "../../shared/format.ts";
import { useEndSessionIfSignedOut } from "../../shared/session.tsx";
import { DataPanel, Notice } from "../../shared/ui";
import { uploadProblem, type Release, type ReleaseArch, type ReleaseOs } from "./release-words.ts";

const SAVED = "Saved as a draft. Publish it when you’re ready.";

export function UploadRelease({ onSaved }: { onSaved: (words: string) => void }) {
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState("");
  const [os, setOs] = useState<ReleaseOs>("windows");
  const [arch, setArch] = useState<ReleaseArch>("x64");
  const [channel, setChannel] = useState("stable");
  const [notes, setNotes] = useState("");
  const [signed, setSigned] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState("");
  const [problem, setProblem] = useState("");
  const [versionProblem, setVersionProblem] = useState("");
  const [sending, setSending] = useState(false);
  const endSessionIfSignedOut = useEndSessionIfSignedOut();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setProblem("");
    setVersionProblem("");
    const bad = uploadProblem({ file, downloadUrl, version: version.trim() });
    if (bad) {
      if (bad.startsWith("A version")) setVersionProblem(bad); else setProblem(bad);
      return;
    }
    const form = new FormData();
    form.append("version", version.trim());
    form.append("os", os);
    form.append("arch", arch);
    form.append("channel", channel);
    form.append("notes", notes.trim());
    form.append("signed", signed ? "true" : "false");
    if (downloadUrl.trim()) form.append("downloadUrl", downloadUrl.trim());
    if (file) form.append("file", file);
    setSending(true);
    try {
      await apiUpload<Release>("/admin/releases/", form);
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setVersion("");
      setNotes("");
      setSigned(false);
      setDownloadUrl("");
      setSending(false);
      onSaved(SAVED);
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      setVersionProblem(fieldError(error, "version") ?? "");
      setProblem(fieldError(error, "version") ? "" : errorWords(error));
      setSending(false);
    }
  }

  return <DataPanel title="Add an installer" description="It is saved as a draft. Customers can’t download it until you publish it.">
    <form className="release-form" onSubmit={submit} aria-busy={sending}>
      {problem && <Notice>{problem}</Notice>}
      <div className="form-field">
        <label htmlFor={`${id}-file`}>Installer file</label>
        <input id={`${id}-file`} ref={fileInput} type="file" disabled={sending}
          onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
        <small className="field-hint">Up to 600 MB.</small>
      </div>
      <div className="form-field">
        <label htmlFor={`${id}-version`}>Version</label>
        <input id={`${id}-version`} inputMode="numeric" autoComplete="off" placeholder="1.2.3" value={version} readOnly={sending}
          aria-invalid={versionProblem ? true : undefined} aria-describedby={versionProblem ? `${id}-version-problem` : undefined}
          onChange={(event) => setVersion(event.target.value)} />
        {versionProblem && <small id={`${id}-version-problem`} role="alert" className="field-problem">{versionProblem}</small>}
      </div>
      <div className="form-field">
        <label htmlFor={`${id}-system`}>System</label>
        <select id={`${id}-system`} value={os} disabled={sending}
          onChange={(event) => { const next = event.target.value as ReleaseOs; setOs(next); setArch(next === "mac" ? "arm64" : "x64"); }}>
          <option value="windows">Windows</option>
          <option value="mac">Mac</option>
        </select>
      </div>
      <div className="form-field">
        <label htmlFor={`${id}-arch`}>Processor</label>
        <select id={`${id}-arch`} value={arch} disabled={sending}
          onChange={(event) => setArch(event.target.value as ReleaseArch)}>
          {os === "mac"
            ? <><option value="arm64">Apple silicon</option><option value="x64">Intel</option></>
            : <><option value="x64">x64</option><option value="arm64">Arm</option></>}
        </select>
      </div>
      <div className="form-field">
        <label htmlFor={`${id}-channel`}>Channel</label>
        <select id={`${id}-channel`} value={channel} disabled={sending} onChange={(event) => setChannel(event.target.value)}>
          <option value="stable">Stable</option>
          <option value="beta">Beta</option>
        </select>
      </div>
      <div className="form-field form-field--wide">
        <label htmlFor={`${id}-notes`}>Notes</label>
        <textarea id={`${id}-notes`} rows={3} value={notes} readOnly={sending} onChange={(event) => setNotes(event.target.value)} />
      </div>
      <div className="form-field form-field--check">
        <input id={`${id}-signed`} type="checkbox" checked={signed} disabled={sending} onChange={(event) => setSigned(event.target.checked)} />
        <label htmlFor={`${id}-signed`}>Signed installer</label>
      </div>
      <div className="form-field form-field--wide">
        <label htmlFor={`${id}-url`}>Or a download link</label>
        <input id={`${id}-url`} type="url" autoComplete="off" placeholder="https://" value={downloadUrl} readOnly={sending}
          onChange={(event) => setDownloadUrl(event.target.value)} />
      </div>
      <div className="form-actions">
        <button type="submit" className="button button--primary" disabled={sending}>{sending ? "Uploading…" : "Upload as draft"}</button>
        {sending && <p role="status" className="field-hint">Uploading {file ? formatBytes(file.size) : "the details"}… Keep this page open.</p>}
      </div>
    </form>
  </DataPanel>;
}
