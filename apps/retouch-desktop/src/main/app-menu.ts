import type { MenuItemConstructorOptions } from "electron";
import type { MenuCommand, MenuState } from "../shared/contract.ts";
import { APPEARANCES, type Appearance } from "../shared/theme.ts";

/**
 * The app's menus, pure: only Electron's types are used here, so the tests can load it. The window does the commands;
 * Appearance and Exit are the main process's own. Our items have no keyboard shortcuts: they could clash with the photo's keys.
 */

export type AppMenuState = MenuState & { appearance: Appearance };
export type AppMenuHandlers = {
  command: (command: MenuCommand) => void;
  appearance: (appearance: Appearance) => void;
  quit: () => void;
};
/** `mac`: macOS, with its standard menus. `developer`: an unpackaged run, with the developer tools. */
export type AppMenuPlatform = { mac: boolean; developer: boolean };

const APPEARANCE_LABELS: Record<Appearance, string> = { system: "&System", light: "&Light", dark: "&Dark" };

/** macOS needs an Edit menu for these keys in text fields. Only cut, copy and paste: the app's own undo, redo and select-all keys must reach the page. */
const MAC_EDIT_MENU: MenuItemConstructorOptions = { label: "&Edit", submenu: [{ role: "cut" }, { role: "copy" }, { role: "paste" }] };

export function buildMenuTemplate(state: AppMenuState, handlers: AppMenuHandlers, platform: AppMenuPlatform): MenuItemConstructorOptions[] {
  const command = (id: MenuCommand, label: string, enabled: boolean): MenuItemConstructorOptions =>
    ({ id, label, enabled, click: () => handlers.command(id) });
  return [
    ...(platform.mac ? [{ role: "appMenu" } as const] : []),
    {
      label: "&File",
      submenu: [
        command("add-photos", "&Add photos…", state.canAddPhotos),
        command("export", "&Export…", state.canExport),
        ...(state.lightroom ? [command("save-back", "&Save back to Lightroom", state.canSaveBack)] : []),
        // On macOS Quit is in the app menu.
        ...(platform.mac ? [] : [{ type: "separator" } as const, { id: "exit", label: "E&xit", click: () => handlers.quit() }]),
      ],
    },
    ...(platform.mac ? [MAC_EDIT_MENU] : []),
    { label: "&Account", submenu: [command("open-account", "&Open account…", true)] },
    {
      label: "&View",
      submenu: [{
        label: "&Appearance",
        submenu: APPEARANCES.map((appearance): MenuItemConstructorOptions => ({
          id: `appearance-${appearance}`, label: APPEARANCE_LABELS[appearance], type: "radio", checked: appearance === state.appearance,
          click: () => handlers.appearance(appearance),
        })),
      }, ...(platform.developer ? [{ type: "separator" } as const, { role: "toggleDevTools" } as const] : [])],
    },
    ...(platform.mac ? [{ role: "windowMenu" } as const] : []),
  ];
}
