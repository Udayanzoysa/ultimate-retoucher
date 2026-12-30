import { useEffect, useRef, useState, type FormEvent, type SyntheticEvent } from "react";
import type { EngineId } from "../shared/catalogue.ts";
import type { AccountView, EngineFacts, PhotoView, Result, TemplateBody, TemplateView } from "../shared/contract.ts";
import { photoCount, settle } from "./app.tsx";
import { exportFacts, resultNote, shownPrice, startRefusal } from "./export-facts.ts";
import { exportWith } from "./export-start.ts";
import { LONGEST_NAME } from "./sessions-screen.tsx";
import { NEW_BODY, TemplateEditor, type Draft } from "./template-editor.tsx";

const { retouch } = window;

/** The template used last, chosen first the next time the dialog opens. */
let lastTemplateId: string | null = null;

/** Ready-made templates first, then the customer's own, A–Z. */
export function orderTemplates(templates: TemplateView[]): TemplateView[] {
  const own = templates.filter((t) => !t.readyMade).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return [...templates.filter((t) => t.readyMade), ...own];
}

/** What the dialog says when the template writes 8-bit files and some of the photos are 16-bit; else null. */
export function reductionNote(body: TemplateBody, photos: PhotoView[]): string | null {
  const deep = photos.filter((photo) => photo.bits === 16).length;
  if (body.bits !== 8 || deep === 0) return null;
  const reduced = deep === 1
    ? "1 of these photos is 16-bit and will be reduced to 8-bit."
    : `${deep} of these photos are 16-bit and will be reduced to 8-bit.`;
  return body.fileType === "jpeg" ? `JPEG files are 8-bit. ${reduced}`
    : `This template writes 8-bit ${body.fileType.toUpperCase()} files. ${reduced}`;
}

const copyName = (name: string) => [...`${name} copy`].slice(0, LONGEST_NAME).join("");
const copyOf = (body: TemplateBody): TemplateBody => structuredClone(body);

/**
 * Export: pick a template for the photos, or make, change and delete your own templates. Before it starts the dialog
 * names the engine that will run, the tools and the credits.
 */
export function ExportDialog({ photos, leftOut, engine, facts, refresh, flush, account, templates, onClose }: {
  photos: PhotoView[];
  /** How many RAW photos of this export are left out and what to do, or null. With no other photo the box only says this. */
  leftOut: string | null;
  /** The session's engine, and what the account may use (null until known). */
  engine: EngineId;
  facts: EngineFacts | null;
  /** Reads what the account may use again. */
  refresh: () => void;
  /** Sends a Camera RAW change that is still waiting, before the export is queued. */
  flush: () => Promise<Result<void>>;
  account: AccountView;
  templates: TemplateView[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ordered = orderTemplates(templates);
  const [templateId, setTemplateId] = useState(lastTemplateId ?? ordered[0]?.id ?? null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = ordered.find((t) => t.id === templateId) ?? ordered[0] ?? null;
  const refusal = startRefusal(engine, facts);
  const note = chosen ? reductionNote(chosen.body, photos) : null;
  const cloudNote = resultNote(engine, photos);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const choose = (id: string) => {
    setTemplateId(id);
    setDeleting(false);
    setError(null);
  };
  const edit = (next: Draft) => {
    setDraft(next);
    setDeleting(false);
    setError(null);
  };
  // Escape leaves the template editor first, then the dialog.
  const cancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    if (!draft) return;
    event.preventDefault();
    setDraft(null);
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!chosen || busy || refusal !== null || photos.length === 0) return;
    setBusy(true);
    const refused = await exportWith((...args) => settle(retouch.exportPhotos(...args)),
      { photoIds: photos.map((photo) => photo.id), templateId: chosen.id, engine, unitCredits: shownPrice(engine, facts) }, refresh, flush);
    setBusy(false);
    if (refused !== null) {
      setError(refused);
      return;
    }
    lastTemplateId = chosen.id;
    dialog.current?.close();
  };
  const remove = async () => {
    if (!chosen || chosen.readyMade) return;
    const result = await settle(retouch.deleteTemplate(chosen.id));
    setDeleting(false);
    if (!result.ok) setError(result.message);
    else choose(ordered[0]!.id);
  };

  return (
    <dialog ref={dialog} className="dialog" aria-label="Export" onCancel={cancel} onClose={onClose}>
      {draft ? (
        <TemplateEditor draft={draft} onCancel={() => setDraft(null)} onSaved={(id) => {
          setDraft(null);
          choose(id);
        }} />
      ) : (
        <form className="dialog-body" onSubmit={submit}>
          <h2>Export</h2>
          {leftOut && <p className="note" role="status">{leftOut}</p>}
          <fieldset className="template-list">
            <legend className="field-label">Template</legend>
            {ordered.map((template) => (
              <label key={template.id} className="template-choice">
                <input type="radio" name="template" value={template.id} checked={template.id === chosen?.id}
                  aria-labelledby={`template-name-${template.id}`} aria-describedby={`template-summary-${template.id}`}
                  onChange={() => choose(template.id)} />
                <span className="template-text">
                  <span className="template-name" id={`template-name-${template.id}`}>{template.name}</span>
                  <span className="template-summary" id={`template-summary-${template.id}`}>{template.summary}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {deleting && chosen ? (
            <div className="template-actions" role="group" aria-label="Delete template">
              <span>{`Delete “${chosen.name}”?`}</span>
              <button type="button" className="button" onClick={() => void remove()}>Delete</button>
              <button type="button" className="button button-quiet" onClick={() => setDeleting(false)}>Cancel</button>
            </div>
          ) : (
            <div className="template-actions">
              <button type="button" className="button button-quiet" onClick={() => edit({ id: null, name: "", body: copyOf(NEW_BODY) })}>
                New template
              </button>
              {chosen && (
                <button type="button" className="button button-quiet"
                  onClick={() => edit({ id: null, name: copyName(chosen.name), body: copyOf(chosen.body) })}>Duplicate</button>
              )}
              {chosen && !chosen.readyMade && (
                <>
                  <button type="button" className="button button-quiet"
                    onClick={() => edit({ id: chosen.id, name: chosen.name, body: copyOf(chosen.body) })}>Edit</button>
                  <button type="button" className="button button-quiet" onClick={() => setDeleting(true)}>Delete</button>
                </>
              )}
            </div>
          )}
          {chosen && photos.length > 0 && (
            <section className="export-facts" aria-label="This export">
              <h3>This export</h3>
              <dl>
                {exportFacts(chosen.body, { engine, photos, facts, online: navigator.onLine, account }).map((fact) => (
                  <div key={fact.label}>
                    <dt>{fact.label}</dt>
                    <dd>{fact.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {cloudNote && <p className="note">{cloudNote}</p>}
          {note && <p className="note">{note}</p>}
          {refusal && <p className="note" role="status">{refusal}</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="dialog-footer">
            <button type="button" className="button button-quiet" onClick={() => dialog.current?.close()}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={!chosen || busy || refusal !== null || photos.length === 0}>
              {photos.length === 0 ? "Export" : `Export ${photoCount(photos.length)}`}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
