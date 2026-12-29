import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { RAW_WORDS, type ControlKey } from "../shared/raw.ts";
import { ResetIcon } from "./icons.tsx";
import { formatValue, fromPosition, keyValue, parseValue, positions, stepValue, toPosition, typedValue } from "./raw-scale.ts";

/**
 * One Camera RAW control on two lines: its name, a small reset button and a number box, then the track. Every change is
 * told with `onMove`; the end of one (the slider let go, the control left or Enter in the box) with `onSettle`. A key
 * released is no end: its step is stored after a while of quiet, so quick taps are stored once, as a held key and a drag
 * are. Whether a value is a change at all is decided by the owner of the recipe. A number typed and not entered is taken
 * when the slider goes away, and when the owner asks for it (`onBox`).
 */
export function RawSlider({ control, label, value, changed, disabled = false, onMove, onSettle, onReset, onBox }: {
  control: ControlKey;
  label: string;
  /** The value shown; null: not known yet, so the box says "—" and the control waits. */
  value: number | null;
  /** The value is not the default, so there is something to reset. */
  changed: boolean;
  disabled?: boolean;
  onMove: (value: number) => void;
  onSettle: () => void;
  /** A double-click on the slider or its label, or the small button. */
  onReset: () => void;
  /** Gives the owner what takes the number typed in the box, for as long as the slider is there; it gives back how to end that. */
  onBox: (take: () => void) => () => void;
}) {
  const id = useId();
  const range = useRef<HTMLInputElement>(null);
  /** What is typed and not taken yet (null: the box shows the value). */
  const [draft, setDraft] = useState<string | null>(null);
  const off = disabled || value === null;
  // A control that goes off may get no blur: what was typed is dropped, so it neither hides "—" nor comes back.
  if (off && draft !== null) setDraft(null);
  const text = formatValue(control, value);
  // As it is now, for what runs after a drawing: the end of a drag, and the text taken when the slider goes away.
  const latest = useRef({ draft, off, value, onMove, onSettle });
  latest.current = { draft, off, value, onMove, onSettle };
  const write = (next: string | null) => {
    latest.current.draft = next;
    setDraft(next);
  };
  const endDrag = useRef<(() => void) | null>(null);
  /** A key is down on the slider: a change the browser makes then is the key's (Ctrl and an arrow, say). */
  const keyDown = useRef(false);

  // A drag ends on release, wherever the pointer is, or when the window loses the focus.
  const start = () => {
    if (off) return;
    endDrag.current?.();
    const events = ["pointerup", "pointercancel", "blur"] as const;
    const end = () => {
      for (const name of events) window.removeEventListener(name, end);
      endDrag.current = null;
      latest.current.onSettle();
    };
    endDrag.current = end;
    for (const name of events) window.addEventListener(name, end);
  };
  useEffect(() => () => endDrag.current?.(), []);

  const slide = (event: ChangeEvent<HTMLInputElement>) => {
    onMove(fromPosition(control, Number(event.currentTarget.value)));
    if (!endDrag.current && !keyDown.current) onSettle(); // changed another way (an assistive technology, say)
  };
  const rangeKey = (event: KeyboardEvent<HTMLInputElement>) => {
    keyDown.current = true;
    if (value === null || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = keyValue(control, event.key, event.shiftKey, value);
    if (next === null) return;
    event.preventDefault();
    onMove(next);
  };
  /** Takes what is typed; true when it was another number. */
  const take = (): boolean => {
    const { draft, off, value, onMove } = latest.current;
    if (draft === null || off) return false;
    const typed = typedValue(control, draft, value);
    write(null);
    if (typed !== null) onMove(typed);
    return typed !== null;
  };
  // No blur comes when the panel is hidden or another photo opens with the focus in the box. It settles by itself: the
  // owner may have left the photo already.
  useLayoutEffect(() => {
    const leave = () => {
      if (take()) latest.current.onSettle();
    };
    const forget = onBox(leave);
    return () => {
      forget();
      leave();
    };
  }, []);
  const boxKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (value === null || event.altKey || event.ctrlKey || event.metaKey) return;
    const box = event.currentTarget;
    if (event.key === "Enter") {
      event.preventDefault();
      take();
      onSettle();
    } else if (event.key === "Escape") {
      // This Escape is the box's: it must not close the photo.
      event.preventDefault();
      event.stopPropagation();
      write(null);
      requestAnimationFrame(() => box.select());
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const from = draft === null ? value : parseValue(control, draft) ?? value;
      write(null);
      onMove(stepValue(control, from, event.key === "ArrowUp" ? 1 : -1, event.shiftKey));
    }
  };
  const reset = () => {
    if (!off && changed) onReset();
  };

  return (
    <div className="raw-slider" data-control={control}>
      <div className="raw-slider-head">
        <label htmlFor={id} onDoubleClick={reset}>{label}</label>
        {changed && !off && (
          <button type="button" className="button button-quiet button-icon raw-reset" title={RAW_WORDS.reset} aria-label={`${RAW_WORDS.reset} ${label}`} onClick={() => {
            range.current?.focus(); // the button goes away with its work
            reset();
          }}><ResetIcon /></button>
        )}
        <input type="text" inputMode="decimal" className="raw-number" aria-label={`${label} value`} autoComplete="off" spellCheck={false}
          value={draft ?? text} disabled={off} onFocus={(event) => event.currentTarget.select()} onChange={(event) => write(event.currentTarget.value)}
          onKeyDown={boxKey} onBlur={() => {
            take();
            onSettle();
          }} />
      </div>
      <input ref={range} id={id} type="range" {...positions(control)} step={1} value={value === null ? positions(control).min : toPosition(control, value)}
        aria-valuetext={text} disabled={off} onPointerDown={start} onChange={slide} onKeyDown={rangeKey} onKeyUp={() => { keyDown.current = false; }}
        onBlur={() => {
          keyDown.current = false;
          onSettle();
        }} onDoubleClick={reset} />
    </div>
  );
}
