import { useEffect, useId, useRef, useState } from "react";
import type { PhotoView, SkinMaskStatus } from "../shared/contract.ts";
import { DEFAULT_SKIN_MASK, SKIN_WORDS, type Coverage, type SkinLook, type SkinMaskSettings } from "../shared/skin-mask.ts";
import { settle, type Act } from "./app.tsx";
import { ChevronIcon } from "./icons.tsx";
import {
  answerFor, canSave, focusBack, heard, NO_SAVES, savedLine, settingsShown, skinLine, withoutLine, withSave,
  type SkinAnswer, type SkinEdit, type SkinFound, type SkinMaps, type SkinSave, type SkinSaves,
} from "./skin-state.ts";
import { ToolSlider } from "./tool-slider.tsx";

const { retouch } = window;

const COVERAGES: readonly { value: Coverage; label: string }[] = [
  { value: "face", label: SKIN_WORDS.faceOnly },
  { value: "all", label: SKIN_WORDS.allSkin },
];
const LOOKS: readonly { value: SkinLook; label: string }[] = [
  { value: "overlay", label: SKIN_WORDS.overlay },
  { value: "mask", label: SKIN_WORDS.mask },
];
/** A mouse click on a view button must not take the focus (as in the view bar). */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();

/** Asks where a photo's skin stands and, once it is found, reads its two maps. */
async function findSkin(photoId: string): Promise<{ status: SkinMaskStatus; maps: SkinMaps | null }> {
  const asked = await settle(retouch.skinMask(photoId));
  if (!asked.ok) return { status: { photoId, state: "failed", message: asked.message }, maps: null };
  if (asked.value.state !== "ready") return { status: asked.value, maps: null };
  const [score, cut] = await Promise.all([
    settle(retouch.skinMaskData(photoId, "skinScore")), settle(retouch.skinMaskData(photoId, "skinCut")),
  ]);
  return { status: asked.value, maps: score.ok && score.value && cut.ok && cut.value ? { score: score.value, cut: cut.value } : null };
}

export type SkinMask = {
  /** The photo shown (null: none). */
  photoId: string | null;
  /** Where the skin of the photo shown stands; null while the section is closed. */
  found: SkinFound | null;
  /** The answer and the view for the photo view, which draws them. */
  answer: SkinAnswer | null;
  settings: SkinMaskSettings;
  look: SkinLook;
  setLook: (look: SkinLook) => void;
  /** A slider's move: the view only. */
  move: (settings: SkinMaskSettings) => void;
  /** A change to keep: the view, and saved with the photo. */
  change: (settings: SkinMaskSettings) => void;
  retry: () => void;
  save: () => void;
  /** Where the last save of this photo stands; null: it has none to tell of. */
  lastSave: SkinSave | null;
};

/**
 * Skin Mask of the photo shown (null: none), a selection that never changes the photo. While the section is `open` it
 * asks for the photo's skin, and again when the photo or its screen copy changes. The settings are saved with the photo,
 * apart from the tools' settings, and are no Undo step.
 */
export function useSkinMask(photo: PhotoView | null, open: boolean, act: Act): SkinMask {
  const [answer, setAnswer] = useState<SkinAnswer | null>(null);
  const [round, setRound] = useState(0);
  const [edit, setEdit] = useState<SkinEdit | null>(null);
  const [look, setLook] = useState<SkinLook>("overlay");
  const [saves, setSaves] = useState<SkinSaves>(NO_SAVES);
  const photoId = photo?.id ?? null;
  const screenUrl = photo?.screenUrl ?? null;

  // The status counts too: a photo still being read (no screen copy) may turn out to be one that can't be opened.
  useEffect(() => {
    if (!open || photoId === null) {
      setAnswer(null);
      return;
    }
    const asked = { photoId, screenUrl };
    setAnswer({ ...asked, found: { state: "finding" } });
    void findSkin(photoId).then(({ status, maps }) => setAnswer((now) => heard(now, asked, status, maps)));
  }, [open, photoId, screenUrl, photo?.status, round]);

  // A photo that is left keeps no move that was not saved.
  useEffect(() => () => setEdit(null), [photoId]);
  // What a photo's last save said stays with that photo, also while another one is open. It goes when a control of its
  // own moves, when it is saved again, and when the section is opened or closed on it.
  const clearLine = () => {
    if (photoId !== null) setSaves((now) => withoutLine(now, photoId));
  };
  useEffect(clearLine, [open]);

  const settings = photo ? settingsShown(edit, photo) : DEFAULT_SKIN_MASK;
  const show = (next: SkinMaskSettings): SkinEdit | null => {
    if (photoId === null) return null;
    const made = { photoId, settings: next };
    setEdit(made);
    clearLine(); // the last save was of other settings
    return made;
  };
  return {
    found: open && photo ? answerFor(answer, photo) : null,
    photoId, answer, settings, look, setLook,
    lastSave: (photoId !== null && saves.get(photoId)) || null,
    move: show,
    change: (next) => {
      const made = show(next);
      if (!made) return;
      void act(retouch.setSkinMask(made.photoId, next)).then((result) => {
        if (!result.ok || !result.value) setEdit((now) => (now === made ? null : now)); // not saved: the stored ones come back
      });
    },
    retry: () => setRound((n) => n + 1),
    save: () => {
      if (photoId === null || saves.get(photoId) === "saving") return;
      setSaves((now) => withSave(now, photoId, "saving"));
      void settle(retouch.saveSkinMask(photoId, settings))
        .then((result) => setSaves((now) => withSave(now, photoId, savedLine(result))));
    },
  };
}

/** The Skin Mask section of the Retouch panel, below the tools: a row like theirs, with no switch as it changes nothing. */
export function SkinMaskSection({ skin, open, onToggle }: { skin: SkinMask; open: boolean; onToggle: () => void }) {
  const id = useId();
  const { found, settings } = skin;
  const none = found?.state === "none";
  const line = skinLine(found, skin.lastSave);
  const saving = skin.lastSave === "saving";
  // The button is off while its save runs, which drops the keyboard's focus: it comes back, unless it went elsewhere.
  const saveButton = useRef<HTMLButtonElement>(null);
  // It is remembered with the photo whose Save had it: another photo's Save never takes the focus.
  const hadFocus = useRef<string | null>(null);
  const { photoId } = skin;
  useEffect(() => {
    if (saving) return;
    if (focusBack(hadFocus.current, photoId, saving, document.activeElement === document.body)) saveButton.current?.focus();
    hadFocus.current = null;
  }, [saving, photoId]);
  const save = () => {
    hadFocus.current = saveButton.current?.matches(":focus-visible") ? photoId : null;
    skin.save();
  };
  return (
    <div className="tool" role="group" aria-label={SKIN_WORDS.section} data-skin={found?.state}>
      <div className="tool-head no-switch">
        <button type="button" className="tool-name" aria-expanded={open} aria-controls={`${id}-controls`} onClick={onToggle}>
          <ChevronIcon /><span>{SKIN_WORDS.section}</span>
        </button>
      </div>
      <div className="tool-state" aria-live="polite" data-tone={line?.problem ? "problem" : undefined}>
        {line && <p>{line.text}</p>}
        {found?.state === "failed" && <button type="button" className="button button-small" onClick={skin.retry}>Try again</button>}
      </div>
      {open && found && (
        <div id={`${id}-controls`} className="tool-controls">
          <div className="field tool-field">
            <label className="field-label" htmlFor={`${id}-coverage`}>{SKIN_WORDS.coverage}</label>
            <select id={`${id}-coverage`} value={settings.coverage} disabled={none}
              onChange={(event) => skin.change({ ...settings, coverage: event.currentTarget.value as Coverage })}>
              {COVERAGES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <ToolSlider label={SKIN_WORDS.sensitivity} min={0} max={100} value={settings.sensitivity}
            fallback={DEFAULT_SKIN_MASK.sensitivity} disabled={none}
            onLive={(sensitivity) => skin.move({ ...settings, sensitivity })}
            onCommit={(sensitivity) => skin.change({ ...settings, sensitivity })} />
          <div className="switch-line">
            <label className="field-label" htmlFor={`${id}-refine`}>{SKIN_WORDS.edgeRefine}</label>
            <button id={`${id}-refine`} type="button" role="switch" className="switch" aria-checked={settings.edgeRefine} disabled={none}
              onClick={() => skin.change({ ...settings, edgeRefine: !settings.edgeRefine })} />
          </div>
          <div className="hand-line">
            <button ref={saveButton} type="button" className="button button-small" disabled={!canSave(found, skin.lastSave)} onClick={save}>{SKIN_WORDS.save}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Overlay | Mask, in the view bar in place of Result or Original and Show changes while the section is open. */
export function SkinLooks({ skin, disabled }: { skin: SkinMask; disabled: boolean }) {
  return (
    <div className="segmented" role="group" aria-label="Overlay and Mask">
      {LOOKS.map(({ value, label }) => (
        <button key={value} type="button" className="segment" aria-pressed={!disabled && skin.look === value} disabled={disabled}
          onMouseDown={keepFocus} onClick={() => skin.setLook(value)}>{label}</button>
      ))}
    </div>
  );
}
