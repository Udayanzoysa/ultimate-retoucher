import { useEffect, useId, useRef, type ChangeEvent, type CSSProperties, type KeyboardEvent } from "react";

/** How far each key moves the slider. Shift makes the arrows move by 10. */
const KEY_STEPS: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };

/**
 * One control of a tool: a native range slider with its number. A drag shows its values through `onLive` and is
 * committed once, on release. Each key press is committed at once: the arrows move by 1 (Shift: 10), Page Up and Page
 * Down by 10, Home and End to the ends. `keyed` is true for these, so quick changes of one control merge into one
 * Undo step. A double-click puts the default back (`keyed` false: a step of its own).
 */
export function ToolSlider({ label, value, min, max, fallback, disabled = false, show, onLive, onCommit }: {
  label: string;
  value: number;
  min: number;
  max: number;
  /** The control's default, put back by a double-click. */
  fallback: number;
  disabled?: boolean;
  /** The number shown for a value (the value itself when absent). */
  show?: (value: number) => string;
  onLive: (value: number) => void;
  onCommit: (value: number, keyed: boolean) => void;
}) {
  const id = useId();
  // While the pointer is down: the value the drag has reached (null while it hasn't moved the thumb).
  const drag = useRef<{ value: number | null } | null>(null);
  const latest = useRef({ value, onCommit });
  latest.current = { value, onCommit };
  const stopListening = useRef<(() => void) | null>(null);

  // A drag ends on release, wherever the pointer is, or when the window or the slider loses the focus.
  const finish = () => {
    const ended = drag.current;
    drag.current = null;
    stopListening.current?.();
    stopListening.current = null;
    if (ended && ended.value !== null) latest.current.onCommit(ended.value, true);
  };
  useEffect(() => () => {
    stopListening.current?.();
    stopListening.current = null;
  }, []);

  const start = () => {
    if (disabled) return;
    finish();
    drag.current = { value: null };
    const end = () => finish();
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
    stopListening.current = () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
    };
  };

  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const next = Number(event.currentTarget.value);
    if (!Number.isFinite(next)) return;
    if (drag.current) {
      drag.current.value = next;
      onLive(next);
    } else if (next !== value) {
      // Changed another way (an assistive technology, say): one step at once.
      onCommit(next, true);
    }
  };

  const key = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number | null = null;
    if (event.key === "Home") next = min;
    else if (event.key === "End") next = max;
    else if (Object.hasOwn(KEY_STEPS, event.key)) {
      const step = KEY_STEPS[event.key]!;
      next = value + (event.shiftKey && Math.abs(step) === 1 ? step * 10 : step);
    }
    if (next === null) return;
    event.preventDefault();
    next = Math.min(max, Math.max(min, next));
    if (next !== value) onCommit(next, true);
  };

  const reset = () => {
    if (!disabled && value !== fallback) onCommit(fallback, false);
  };

  const progress = Math.min(100, Math.max(0, (value - min) / Math.max(1, max - min) * 100));
  return (
    <div className="slider" style={{ "--slider-progress": progress + "%" } as CSSProperties}>
      <div className="slider-head">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="slider-value">{show ? show(value) : value}</output>
      </div>
      <input id={id} type="range" min={min} max={max} step={1} value={value} disabled={disabled}
        onPointerDown={start} onChange={change} onKeyDown={key} onBlur={finish} onDoubleClick={reset} />
    </div>
  );
}
