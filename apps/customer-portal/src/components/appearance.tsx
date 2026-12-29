"use client";

import { Check, SunMoon } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import styles from "./appearance.module.css";
import { APPEARANCES, browserStore, pageStorage, startTheme, type Appearance, type ThemeController } from "./theme";

const LABELS: Record<Appearance, string> = { system: "System", light: "Light", dark: "Dark" };

let controller: ThemeController | undefined;
export function theController(): ThemeController {
  controller ??= startTheme({
    store: browserStore(pageStorage(), "ur-appearance:customer"),
    root: document.documentElement,
    media: matchMedia("(prefers-color-scheme: dark)"),
  });
  return controller;
}

const noSubscribe = () => () => {};
const serverAppearance = (): Appearance => "system";
const noChoice = () => {};

export function useAppearance(): [Appearance, (appearance: Appearance) => void] {
  const current = typeof document === "undefined" ? undefined : theController();
  const appearance = useSyncExternalStore(current?.subscribe ?? noSubscribe, current?.appearance ?? serverAppearance, serverAppearance);
  return [appearance, current?.set ?? noChoice];
}

export function AppearanceMenu() {
  const [appearance, setAppearance] = useAppearance();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  useEffect(() => {
    if (open) items.current[Math.max(0, APPEARANCES.indexOf(appearance))]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const wrapper = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  function choose(next: Appearance) {
    setAppearance(next);
    close();
  }

  function onMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    const index = items.current.findIndex((item) => item === document.activeElement);
    const last = APPEARANCES.length - 1;
    const move = (to: number) => {
      event.preventDefault();
      items.current[to]?.focus();
    };
    if (event.key === "ArrowDown") move(index >= last ? 0 : index + 1);
    else if (event.key === "ArrowUp") move(index <= 0 ? last : index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(last);
    else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return (
    <div
      ref={wrapper}
      className={styles.appearance}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (open && next instanceof Node && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className={styles.trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <SunMoon size={16} aria-hidden="true" />
        <span className={styles.label}>Appearance</span>
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label="Appearance" className={styles.menu} onKeyDown={onMenuKey}>
          {APPEARANCES.map((choice, index) => (
            <button
              key={choice}
              ref={(node) => {
                items.current[index] = node;
              }}
              type="button"
              role="menuitemradio"
              className={styles.item}
              aria-checked={appearance === choice}
              tabIndex={appearance === choice ? 0 : -1}
              onClick={() => choose(choice)}
            >
              <span className={styles.check}>{appearance === choice && <Check size={14} aria-hidden="true" />}</span>
              {LABELS[choice]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
