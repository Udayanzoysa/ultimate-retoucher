import type { MenuCommand, MenuState } from "../shared/contract.ts";
import { canOpenExport } from "./export-facts.ts";

/** What the app's menus can do on the open session, pure. Free of React and of the bridge. */

/**
 * `ready`: the photos an export or a Save back would take. `rawLeftOut`: the chosen RAW photos an export leaves out; Export
 * opens for them too, because its box says why. A Lightroom session takes photos only from Lightroom.
 */
export function sessionMenu({ lightroom, ready, rawLeftOut, checkingEngine }: { lightroom: boolean; ready: number; rawLeftOut: number; checkingEngine: boolean }): MenuState {
  return {
    session: true, lightroom, canAddPhotos: !lightroom, canExport: canOpenExport(ready + rawLeftOut, checkingEngine), canSaveBack: lightroom && ready > 0,
  };
}

/** Whether a command may still run: the window may have changed since the menu was drawn. */
export function menuAllows(menu: MenuState, command: MenuCommand): boolean {
  switch (command) {
    case "add-photos": return menu.canAddPhotos;
    case "export": return menu.canExport;
    case "save-back": return menu.canSaveBack;
    case "open-account": return true;
  }
}
