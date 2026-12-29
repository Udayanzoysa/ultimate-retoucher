import assert from "node:assert/strict";
import { test } from "node:test";
import type { MenuItemConstructorOptions } from "electron";
import { buildMenuTemplate, type AppMenuPlatform, type AppMenuState } from "../src/main/app-menu.ts";
import { NO_SESSION_MENU } from "../src/shared/contract.ts";

const HOME: AppMenuState = { ...NO_SESSION_MENU, appearance: "system" };
const FOLDER: AppMenuState = { ...HOME, session: true, canAddPhotos: true, canExport: true };
const LIGHTROOM: AppMenuState = { ...HOME, session: true, lightroom: true, canExport: true, canSaveBack: true };
const WINDOWS: AppMenuPlatform = { mac: false, developer: false };
const MAC: AppMenuPlatform = { mac: true, developer: false };

/** The template with what its handlers were called with, in order. */
function menu(state: AppMenuState, platform = WINDOWS) {
  const calls: string[] = [];
  const template = buildMenuTemplate(state, {
    command: (command) => calls.push(command),
    appearance: (appearance) => calls.push(`appearance ${appearance}`),
    quit: () => calls.push("quit"),
  }, platform);
  return { template, calls };
}
const items = (item: MenuItemConstructorOptions | undefined) => (item?.submenu ?? []) as MenuItemConstructorOptions[];
/** Every item below the top level, with those of the submenus. */
const all = (list: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => list.flatMap((item) => [item, ...all(items(item))]);
const byId = (list: MenuItemConstructorOptions[], id: string) => all(list).find((item) => item.id === id);
const press = (item: MenuItemConstructorOptions | undefined) => (item!.click as () => void)();

test("the menus and their items, in order", () => {
  const { template } = menu(FOLDER);
  assert.deepEqual(template.map((item) => item.label), ["&File", "&Account", "&View"]);
  assert.deepEqual(items(template[0]).map((item) => item.label ?? item.type), ["&Add photos…", "&Export…", "separator", "E&xit"]);
  assert.deepEqual(items(template[1]).map((item) => item.label), ["&Open account…"]);
  assert.deepEqual(items(template[2]).map((item) => item.label), ["&Appearance"]);
  assert.deepEqual(items(items(template[2])[0]).map((item) => item.label), ["&System", "&Light", "&Dark"]);
});

test("macOS has its standard menus around ours, and Quit only in the app menu", () => {
  const { template } = menu(FOLDER, MAC);
  assert.deepEqual(template.map((item) => item.role ?? item.label), ["appMenu", "&File", "&Edit", "&Account", "&View", "windowMenu"]);
  assert.deepEqual(items(template[1]).map((item) => item.label ?? item.type), ["&Add photos…", "&Export…"]);
  assert.equal(byId(template, "exit"), undefined);
  const lightroom = menu(LIGHTROOM, MAC).template;
  assert.deepEqual(items(lightroom[1]).map((item) => item.label ?? item.type), ["&Add photos…", "&Export…", "&Save back to Lightroom"]);
});

test("macOS Edit has only cut, copy and paste, so the app's own undo, redo and select-all keys reach the page", () => {
  const { template } = menu(FOLDER, MAC);
  assert.deepEqual(items(template.find((item) => item.label === "&Edit")), [{ role: "cut" }, { role: "copy" }, { role: "paste" }]);
  const taken = ["undo", "redo", "selectAll", "delete", "pasteAndMatchStyle"];
  assert.deepEqual(all(template).filter((item) => item.role && taken.includes(item.role)), []);
});

test("an unpackaged run has the developer tools last in View, after a separator", () => {
  for (const mac of [false, true]) {
    const view = menu(HOME, { mac, developer: true }).template.find((item) => item.label === "&View");
    assert.deepEqual(items(view).map((item) => item.label ?? item.role ?? item.type), ["&Appearance", "separator", "toggleDevTools"]);
  }
});

test("without a session only the account, Appearance and Exit can be used", () => {
  const { template } = menu(HOME);
  assert.equal(byId(template, "add-photos")!.enabled, false);
  assert.equal(byId(template, "export")!.enabled, false);
  assert.equal(byId(template, "save-back"), undefined);
  for (const id of ["open-account", "exit", "appearance-system", "appearance-light", "appearance-dark"]) assert.notEqual(byId(template, id)!.enabled, false, id);
});

test("Add photos and Export follow what the window says", () => {
  assert.equal(byId(menu(FOLDER).template, "add-photos")!.enabled, true);
  assert.equal(byId(menu(FOLDER).template, "export")!.enabled, true);
  assert.equal(byId(menu({ ...FOLDER, canExport: false }).template, "export")!.enabled, false);
});

test("Save back is there only in a Lightroom session, where no photos can be added", () => {
  const { template } = menu(LIGHTROOM);
  assert.deepEqual(items(template[0]).map((item) => item.label ?? item.type), ["&Add photos…", "&Export…", "&Save back to Lightroom", "separator", "E&xit"]);
  assert.equal(byId(template, "add-photos")!.enabled, false);
  assert.equal(byId(template, "save-back")!.enabled, true);
  assert.equal(byId(menu({ ...LIGHTROOM, canSaveBack: false }).template, "save-back")!.enabled, false);
});

test("the Appearance in use is the only one checked", () => {
  for (const appearance of ["system", "light", "dark"] as const) {
    const choices = ["system", "light", "dark"].map((id) => byId(menu({ ...HOME, appearance }).template, `appearance-${id}`)!);
    assert.deepEqual(choices.map((item) => item.type), ["radio", "radio", "radio"]);
    assert.deepEqual(choices.filter((item) => item.checked).map((item) => item.id), [`appearance-${appearance}`]);
  }
});

test("each item sends its command, chooses its Appearance or quits", () => {
  const { template, calls } = menu(LIGHTROOM);
  for (const id of ["add-photos", "export", "save-back", "open-account", "appearance-system", "appearance-light", "appearance-dark", "exit"]) press(byId(template, id));
  assert.deepEqual(calls, ["add-photos", "export", "save-back", "open-account", "appearance system", "appearance light", "appearance dark", "quit"]);
});

test("in the installed Windows app no item has a keyboard shortcut or a role that brings one", () => {
  for (const item of all(menu(LIGHTROOM).template)) {
    assert.equal(item.accelerator, undefined);
    assert.equal(item.role, undefined);
  }
});
