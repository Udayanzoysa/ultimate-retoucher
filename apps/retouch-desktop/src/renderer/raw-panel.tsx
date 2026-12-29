import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import type { PhotoView, Result } from "../shared/contract.ts";
import {
  cameraName, canReset, LIGHT_KEYS, panelModel, RAW_WORDS, recipeFromModel,
  type ControlKey, type RawChange, type RawRecipe, type RawSettings, type WbMode, type WbSource,
} from "../shared/raw.ts";
import type { Act } from "./app.tsx";
import { ChevronIcon, EyedropperIcon } from "./icons.tsx";
import { DEFAULT_CURVE } from "../shared/raw-curve.ts";
import { RawCurvePanel, type CurveTarget } from "./raw-curve-panel.tsx";
import { profileList, WB_CHOICES } from "./raw-row.ts";
import { RawSlider } from "./raw-slider.tsx";
import { StageCPanel } from "./raw-stage-c-panel.tsx";
import { RawStageBColorPanel, type ColorTarget } from "./raw-stage-b-color-panel.tsx";
import { backAtStart, rawLine, settingsShown } from "./raw-state.ts";
import { RawEdits } from "./raw-waiting.ts";

const { retouch } = window;

export type RawControl = {
  framingLocked?: boolean;
  openCrop?: () => void;
  /** The photo shown (null: none). */
  photoId: string | null;
  /** Its Camera RAW settings as stored (null: none, or not a RAW). */
  raw: RawSettings | null;
  /** The same with the edit that has not come back yet: what the controls show. */
  shown: RawSettings | null;
  /** A slider's move or a key: shown at once, sent after DEBOUNCE_MS of quiet or with `settle`. Back at its start with nothing sent it is no edit. */
  move: (recipe: RawRecipe) => void;
  /** Sends a waiting move at once: a slider let go, a control left, Enter in a box. A key released does not. */
  settle: () => void;
  /** A change to keep: shown and sent at once (a list, a Reset, Try again, a picked point). */
  change: (recipe: RawRecipe) => void;
  /** A number box on screen gives what takes its typed number; it gives back how to end that. */
  box: (take: () => void) => () => void;
  /** Takes a number still typed in a box, sends a waiting move and waits for every change on its way; an export waits for this. */
  flush: () => Promise<Result<void>>;
};

/** The recipe of the photo shown (null: none, or not a RAW). An edit is dropped only when the main process refuses it. */
export function useRaw(photo: PhotoView | null, act: Act): RawControl {
  const photoId = photo?.id ?? null;
  const latestAct = useRef(act);
  latestAct.current = act;
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const [edits] = useState(() => new RawEdits({
    send: (edit) => latestAct.current(retouch.setRaw(edit.photoId, edit.recipe)), changed: redraw,
  }));
  const [boxes] = useState(() => new Set<() => void>());
  const takeTyped = () => boxes.forEach((take) => take());
  // Each state the window gets has new photo objects, so this runs once for each.
  useLayoutEffect(() => {
    if (photo?.raw) edits.stateArrived(photo.raw.recipe);
  }, [photo]);
  // A photo that is left (or the session closed) keeps no edit, and a move that was not sent yet is sent.
  useLayoutEffect(() => () => edits.leave(), [photoId]);
  // The same when the window goes away. Nothing can wait for its answer then.
  useEffect(() => {
    const send = () => {
      takeTyped();
      edits.settle();
    };
    window.addEventListener("pagehide", send);
    return () => window.removeEventListener("pagehide", send);
  }, []);
  return {
    photoId,
    framingLocked: !!(photo?.retouch?.heal.hand.length || photo?.retouch?.fabric.marks.length || photo?.retouch?.volume.mask),
    raw: photo?.raw ?? null,
    shown: photo && settingsShown(edits.edit, photo),
    move: (recipe) => {
      if (photo) edits.move({ photoId: photo.id, recipe }, backAtStart({ photoId: photo.id, recipe }, photo));
    },
    settle: () => edits.settle(),
    change: (recipe) => {
      if (photoId !== null) edits.now({ photoId, recipe });
    },
    box: (take) => {
      boxes.add(take);
      return () => boxes.delete(take);
    },
    flush: () => {
      takeTyped();
      return edits.flush();
    },
  };
}

/** One group of the row, with a heading that opens and closes it and its own Reset. */
function RawGroup({ name, open, onToggle, canReset, onReset, children }: {
  name: string; open: boolean; onToggle: () => void; canReset: boolean; onReset: () => void; children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="raw-group" role="group" aria-label={name}>
      <div className="raw-group-head">
        <button type="button" className="tool-name" aria-expanded={open} aria-controls={id} onClick={onToggle}><ChevronIcon /><span>{name}</span></button>
        <button type="button" className="button button-quiet button-small" aria-label={`${RAW_WORDS.reset} ${name}`} disabled={!canReset} onClick={onReset}>{RAW_WORDS.reset}</button>
      </div>
      {open && <div id={id} className="raw-controls">{children}</div>}
    </div>
  );
}

/**
 * The Camera RAW row at the top of the retouch panel: camera, profile, the Light and the Colour group. Every control shows
 * the panel model and gives its change to `recipeFromModel`, which answers nothing when nothing changes: then nothing is
 * sent. The group's own name is the one the end-to-end run looks for.
 */
export function RawSection({ raw, pick, curveTarget, colorTarget, open, onToggle }: {
  raw: RawControl;
  /** Pick mode: whether it is on and can be, and its button. */
  pick: { on: boolean; can: boolean; onToggle: () => void };
  curveTarget: CurveTarget;
  colorTarget: ColorTarget;
  open: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  const [groups, setGroups] = useState({ light: true, colour: true, curve: false, adjustments: false });
  // Where a photo's Kelvin come from belongs to its file, not to one recipe, so it is kept while a new recipe has no
  // report yet: else the note under the list would go and come back, and move everything below it.
  const sources = useRef(new Map<string | null, WbSource>());
  const { raw: settings, shown } = raw;
  if (!settings || !shown) return null;
  if (shown.wb) sources.current.set(raw.photoId, shown.wb.source);
  const model = panelModel(shown);
  const { waiting, light, mode, temp, tint, saturation } = model;
  const unread = shown.newer;
  const line = rawLine(settings);
  const resets = canReset(model);
  const profiles = profileList(shown, model);
  /** Stores one change: `keep` at once, else (a slider, a key) after a while of quiet or when it is let go. */
  const send = (change: RawChange, keep: boolean) => {
    const recipe = recipeFromModel(model, change);
    if (recipe) (keep ? raw.change : raw.move)(recipe);
  };
  const slider = (control: ControlKey, label: string, value: number | null, changed: boolean, change: (value: number) => RawChange, reset: RawChange) => (
    <RawSlider key={`${raw.photoId}-${control}`} control={control} label={label} value={waiting ? null : value} changed={changed}
      onMove={(next) => send(change(next), false)} onSettle={raw.settle} onReset={() => send(reset, true)} onBox={raw.box} />
  );
  const unknown = <option value="">{RAW_WORDS.unknown}</option>;
  return (
    <div className="tool" role="group" aria-label={RAW_WORDS.section} data-raw={settings.state}>
      <div className="tool-head no-switch raw-head">
        <button type="button" className="tool-name" aria-expanded={open} aria-controls={`${id}-controls`} onClick={onToggle}>
          <ChevronIcon /><span>{RAW_WORDS.section}</span>
        </button>
        <button type="button" className="button button-quiet button-small" disabled={!resets.all} onClick={() => send({ reset: "all" }, true)}>{RAW_WORDS.resetAll}</button>
      </div>
      <div className="tool-state" aria-live="polite" data-tone={line?.problem ? "problem" : undefined}>
        <p>{cameraName(settings.camera)}{line && ` · ${line.text}`}</p>
        {/* The stored recipe as it is, also a version 1 one: trying again is no edit. An edit on its way is not taken back. */}
        {line?.problem && <button type="button" className="button button-small" onClick={() => raw.change(shown.recipe)}>{RAW_WORDS.tryAgain}</button>}
      </div>
      {unread && <p className="tool-note raw-note" role="status">{RAW_WORDS.newerNote}</p>}
      {open && (
        <div id={`${id}-controls`} className="tool-controls raw-row">
          <div className="field tool-field">
            <label className="field-label" htmlFor={`${id}-profile`}>{RAW_WORDS.profile}</label>
            <select id={`${id}-profile`} value={unread ? "" : model.profile} disabled={waiting} onChange={(event) => send({ profile: event.currentTarget.value }, true)}>
              {unread ? unknown : profiles.options.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
            </select>
            {!unread && profiles.note && <p className="tool-note muted">{profiles.note}</p>}
          </div>
          <RawGroup name={RAW_WORDS.light} open={groups.light} onToggle={() => setGroups({ ...groups, light: !groups.light })}
            canReset={resets.light} onReset={() => send({ reset: "light" }, true)}>
            {LIGHT_KEYS.map((key) => slider(key, RAW_WORDS[key], light[key], light[key] !== 0, (value) => ({ light: { [key]: value } }), { light: { [key]: 0 } }))}
          </RawGroup>
          <RawGroup name={RAW_WORDS.colour} open={groups.colour} onToggle={() => {
            if (groups.colour && pick.on) pick.onToggle(); // its button goes away with the group
            setGroups({ ...groups, colour: !groups.colour });
          }}
            canReset={resets.colour} onReset={() => send({ reset: "colour" }, true)}>
            <div className="field tool-field">
              <label className="field-label" htmlFor={`${id}-wb`}>{RAW_WORDS.whiteBalance}</label>
              <div className="raw-wb">
                <select id={`${id}-wb`} value={unread ? "" : mode} disabled={waiting} onChange={(event) => send({ mode: event.currentTarget.value as WbMode }, true)}>
                  {unread ? unknown : WB_CHOICES.map(({ value, label }) => (
                    // Custom starts from the numbers shown, so it waits for them.
                    <option key={value} value={value} disabled={value === "custom" && (temp === null || tint === null)}>{label}</option>
                  ))}
                </select>
                <button type="button" className="button button-quiet button-icon raw-pick" aria-label={RAW_WORDS.pickPoint} title={RAW_WORDS.pickPoint}
                  aria-pressed={pick.on} disabled={!pick.can} onClick={(event) => {
                    pick.onToggle();
                    // After a click with the mouse the focus goes away, so Space shows Before and does not press the button again.
                    if (event.detail > 0) event.currentTarget.blur();
                  }}><EyedropperIcon /></button>
              </div>
              {sources.current.get(raw.photoId) === "generic" && <p className="tool-note muted">{RAW_WORDS.generic}</p>}
            </div>
            {/* These two have no default number of their own: their Reset is As shot. */}
            {slider("temp", RAW_WORDS.temperature, tint === null ? null : temp, resets.colour, (value) => ({ temp: value }), { reset: "colour" })}
            {slider("tint", RAW_WORDS.tint, temp === null ? null : tint, resets.colour, (value) => ({ tint: value }), { reset: "colour" })}
          </RawGroup>
          <RawGroup name="Tone Curve" open={groups.curve}
            onToggle={() => {
              if (groups.curve && curveTarget.on) curveTarget.onToggle();
              setGroups({ ...groups, curve: !groups.curve });
            }}
            canReset={!waiting && !!model.curve} onReset={() => send({ curve: DEFAULT_CURVE }, true)}>
            <RawCurvePanel key={raw.photoId} curve={model.curve ?? DEFAULT_CURVE} disabled={waiting} target={curveTarget}
              onMove={(curve) => send({ curve }, false)} onKeep={(curve) => send({ curve }, true)} onSettle={raw.settle} />
          </RawGroup>
          <RawGroup name={RAW_WORDS.colorAdjustments} open={groups.adjustments}
            onToggle={() => setGroups({ ...groups, adjustments: !groups.adjustments })}
            canReset={!waiting && saturation !== 0} onReset={() => send({ saturation: 0 }, true)}>
            {slider("saturation", RAW_WORDS.saturation, saturation, saturation !== 0,
              (value) => ({ saturation: value }), { saturation: 0 })}
          </RawGroup>
          <RawStageBColorPanel key={raw.photoId} raw={raw} shown={shown} waiting={waiting} target={colorTarget} />
          <StageCPanel raw={raw} shown={shown} waiting={waiting} />
        </div>
      )}
    </div>
  );
}
