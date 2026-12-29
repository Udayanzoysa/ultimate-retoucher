import { useEffect, useRef } from "react";
import type { MenuCommand, MenuState } from "../shared/contract.ts";
import { settle } from "./app.tsx";
import { menuAllows } from "./menu-state.ts";

const { retouch } = window;

/**
 * Joins the screen on show to the app's menus: it says what they can do, and runs the commands they send. A command is
 * left alone while a dialog is open, which also kept the buttons these commands replaced out of reach.
 */
export function useMenu(menu: MenuState, handlers: Partial<Record<MenuCommand, () => void>>): void {
  const latest = useRef({ menu, handlers });
  latest.current = { menu, handlers };
  useEffect(() => retouch.onMenuCommand((command) => {
    const now = latest.current;
    if (document.querySelector("dialog[open]") || !menuAllows(now.menu, command)) return;
    now.handlers[command]?.();
  }), []);
  const { session, lightroom, canAddPhotos, canExport, canSaveBack } = menu;
  useEffect(() => {
    void settle(retouch.setMenuState({ session, lightroom, canAddPhotos, canExport, canSaveBack }));
  }, [session, lightroom, canAddPhotos, canExport, canSaveBack]);
}
