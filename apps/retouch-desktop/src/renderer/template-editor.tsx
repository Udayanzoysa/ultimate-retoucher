import { useId, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import type { TemplateBody } from "../shared/contract.ts";
import { settle } from "./app.tsx";
import { LONGEST_NAME } from "./sessions-screen.tsx";
import { afterChoices, isTiffLike, withFileType } from "./template-choices.ts";

const { retouch } = window;

/** A template being made or changed: `id` is null for a new one. */
export type Draft = { id: string | null; name: string; body: TemplateBody };

/** A new template starts as a full-size JPEG beside the original. */
export const NEW_BODY: TemplateBody = {
  v: 1, fileType: "jpeg", quality: 90, bits: 8, compression: "zip", layers: "flat", colourSpace: "srgb", size: { mode: "full" },
  ppi: 300, sharpen: "none", metadata: "all", removeLocation: false, suffix: "_Retouched", addNumber: false,
  folder: { mode: "beside" }, after: "nothing",
};

const LAYERS: [TemplateBody["layers"], string][] = [["flat", "Flat"], ["layered", "Layered (one layer per tool)"]];
const FILE_TYPES: [TemplateBody["fileType"], string][] = [["jpeg", "JPEG"], ["tiff", "TIFF"], ["psd", "PSD"], ["urxm", "URXM"]];
const COMPRESSIONS: [TemplateBody["compression"], string][] = [["none", "None"], ["lzw", "LZW"], ["zip", "ZIP"]];
const SPACES: [TemplateBody["colourSpace"], string][] = [
  ["srgb", "sRGB"], ["adobe-rgb", "Adobe RGB (1998)"], ["display-p3", "Display P3"], ["prophoto", "ProPhoto RGB"],
  ["source", "Keep the photo’s own profile"],
];
const SIZES: [TemplateBody["size"]["mode"], string][] = [["full", "Full size"], ["long-edge", "Long edge"], ["megapixels", "Megapixels"]];
const SHARPENING: [TemplateBody["sharpen"], string][] = [["none", "None"], ["screen", "For screen"], ["print", "For print"]];
const METADATA: [TemplateBody["metadata"], string][] = [["all", "Keep all"], ["copyright-contact", "Copyright and contact only"], ["none", "None"]];

/** An empty field is sent as NaN, so the main process answers with the field's own message. */
const toNumber = (text: string) => (text.trim() === "" ? Number.NaN : Number(text));

/** A label above its control. The label names the control by id, so the name is the label's words only. */
function Field({ label, control, wide = false }: { label: string; control: (id: string) => ReactNode; wide?: boolean }) {
  const id = useId();
  return <div className={wide ? "field field-wide" : "field"}><label className="field-label" htmlFor={id}>{label}</label>{control(id)}</div>;
}

function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (value: T) => void;
}) {
  return (
    <Field label={label} control={(id) => (
      <select id={id} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map(([option, words]) => <option key={option} value={option}>{words}</option>)}
      </select>
    )} />
  );
}

/** The template editor: a field for each template setting. The main process checks the template and its message shows here. */
export function TemplateEditor({ draft, onSaved, onCancel }: { draft: Draft; onSaved: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(draft.name);
  const [body, setBody] = useState<TemplateBody>(draft.body);
  const { size, folder } = draft.body;
  const [numbers, setNumbers] = useState({
    quality: String(draft.body.quality),
    ppi: String(draft.body.ppi),
    pixels: String(size.mode === "long-edge" ? size.pixels : 2048),
    megapixels: String(size.mode === "megapixels" ? size.megapixels : 12),
  });
  const [chosenPath, setChosenPath] = useState(folder.mode === "chosen" ? folder.path : "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof TemplateBody>(key: K, value: TemplateBody[K]) => setBody((current) => ({ ...current, [key]: value }));
  const number = (key: keyof typeof numbers) => (event: ChangeEvent<HTMLInputElement>) => {
    const { value } = event.target;
    setNumbers((current) => ({ ...current, [key]: value }));
  };
  const setFileType = (fileType: TemplateBody["fileType"]) => setBody((current) => withFileType(current, fileType));
  const setSizeMode = (mode: TemplateBody["size"]["mode"]) =>
    set("size", mode === "long-edge" ? { mode, pixels: 0 } : mode === "megapixels" ? { mode, megapixels: 0 } : { mode });

  const built = (): TemplateBody => ({
    ...body,
    // Only a JPEG's quality is set here; other types keep the one they had.
    quality: body.fileType === "jpeg" ? toNumber(numbers.quality) : body.quality,
    ppi: toNumber(numbers.ppi),
    size: body.size.mode === "long-edge" ? { mode: "long-edge", pixels: toNumber(numbers.pixels) }
      : body.size.mode === "megapixels" ? { mode: "megapixels", megapixels: toNumber(numbers.megapixels) }
      : { mode: "full" },
    folder: body.folder.mode === "chosen" ? { mode: "chosen", path: chosenPath } : { mode: "beside" },
  });

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the template a name.");
      return;
    }
    setSaving(true);
    const result = await settle(retouch.saveTemplate({ id: draft.id, name: trimmed, body: built() }));
    setSaving(false);
    if (result.ok) onSaved(result.value);
    else setError(result.message);
  };

  const chooseFolder = async () => {
    const result = await settle(retouch.chooseFolder());
    if (!result.ok) setError(result.message);
    else if (result.value) {
      setChosenPath(result.value);
      set("folder", { mode: "chosen", path: result.value });
    }
  };

  return (
    <form className="dialog-body template-editor" onSubmit={save} noValidate>
      <h2>{draft.id ? "Edit template" : "New template"}</h2>
      <div className="fields">
        <Field label="Name" wide control={(id) => (
          <input id={id} value={name} maxLength={LONGEST_NAME} autoFocus onChange={(event) => setName(event.target.value)} />
        )} />
        <Choice label="File type" value={body.fileType} options={FILE_TYPES} onChange={setFileType} />
        {body.fileType === "jpeg" && (
          <Field label="Quality (0–100)" control={(id) => (
            <input id={id} type="number" inputMode="numeric" min={0} max={100} step={1} value={numbers.quality} onChange={number("quality")} />
          )} />
        )}
        {isTiffLike(body.fileType) ? (
          <Choice label="Bit depth" value={String(body.bits) as "8" | "16"} options={[["8", "8-bit"], ["16", "16-bit"]]}
            onChange={(bits) => set("bits", bits === "8" ? 8 : 16)} />
        ) : (
          <Field label="Bit depth" control={(id) => <input id={id} value={`${body.bits}-bit`} readOnly />} />
        )}
        {isTiffLike(body.fileType) && (
          <Choice label="Compression" value={body.compression} options={COMPRESSIONS} onChange={(value) => set("compression", value)} />
        )}
        {body.fileType === "psd" && (
          <Choice label="Layers" value={body.layers} options={LAYERS} onChange={(value) => set("layers", value)} />
        )}
        <Choice label="Colour space" value={body.colourSpace} options={SPACES} onChange={(value) => set("colourSpace", value)} />
        <Choice label="Size" value={body.size.mode} options={SIZES} onChange={setSizeMode} />
        {body.size.mode === "long-edge" && (
          <Field label="Long edge (pixels)" control={(id) => (
            <input id={id} type="number" inputMode="numeric" min={16} max={30000} step={1} value={numbers.pixels} onChange={number("pixels")} />
          )} />
        )}
        {body.size.mode === "megapixels" && (
          <Field label="Megapixels" control={(id) => (
            <input id={id} type="number" inputMode="decimal" min={0.1} max={102} step={0.1} value={numbers.megapixels}
              onChange={number("megapixels")} />
          )} />
        )}
        <Field label="Resolution (ppi)" control={(id) => (
          <input id={id} type="number" inputMode="numeric" min={1} max={1200} step={1} value={numbers.ppi} onChange={number("ppi")} />
        )} />
        <Choice label="Sharpening for output" value={body.sharpen} options={SHARPENING} onChange={(value) => set("sharpen", value)} />
        <div className="field-stack">
          <Choice label="Metadata" value={body.metadata} options={METADATA} onChange={(value) => set("metadata", value)} />
          <label className="check">
            <input type="checkbox" checked={body.removeLocation} onChange={(event) => set("removeLocation", event.target.checked)} />
            Remove location
          </label>
        </div>
        <div className="field-stack">
          <Field label="Name ending" control={(id) => (
            <input id={id} value={body.suffix} placeholder="_Retouched" onChange={(event) => set("suffix", event.target.value)} />
          )} />
          <label className="check">
            <input type="checkbox" checked={body.addNumber} onChange={(event) => set("addNumber", event.target.checked)} />
            Add a number
          </label>
        </div>
        <Choice label="After export" value={body.after} options={afterChoices(body.fileType)} onChange={(value) => set("after", value)} />
        <fieldset className="place">
          <legend className="field-label">Place</legend>
          <label className="check">
            <input type="radio" name="place" checked={body.folder.mode === "beside"} onChange={() => set("folder", { mode: "beside" })} />
            Beside the original
          </label>
          <label className="check">
            <input type="radio" name="place" checked={body.folder.mode === "chosen"}
              onChange={() => set("folder", { mode: "chosen", path: chosenPath })} />
            In a chosen folder
          </label>
          {body.folder.mode === "chosen" && (
            <div className="chosen-folder">
              <span className={chosenPath ? "path" : "muted"}>{chosenPath || "No folder chosen"}</span>
              <button type="button" className="button button-small" onClick={() => void chooseFolder()}>Choose…</button>
            </div>
          )}
        </fieldset>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-footer">
        <button type="button" className="button button-quiet" onClick={onCancel}>Cancel</button>
        <button type="submit" className="button button-primary" disabled={saving}>Save template</button>
      </div>
    </form>
  );
}
