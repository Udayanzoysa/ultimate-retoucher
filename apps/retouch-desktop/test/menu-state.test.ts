import assert from "node:assert/strict";
import { test } from "node:test";
import { menuAllows, sessionMenu } from "../src/renderer/menu-state.ts";
import { NO_SESSION_MENU } from "../src/shared/contract.ts";

test("a session of its own photos: Add photos always, Export with a ready photo, never Save back", () => {
  assert.deepEqual(sessionMenu({ lightroom: false, ready: 2, rawLeftOut: 0, checkingEngine: false }),
    { session: true, lightroom: false, canAddPhotos: true, canExport: true, canSaveBack: false });
  assert.deepEqual(sessionMenu({ lightroom: false, ready: 0, rawLeftOut: 0, checkingEngine: false }),
    { session: true, lightroom: false, canAddPhotos: true, canExport: false, canSaveBack: false });
});

test("a Lightroom session: no Add photos, Save back with a ready photo", () => {
  assert.deepEqual(sessionMenu({ lightroom: true, ready: 1, rawLeftOut: 0, checkingEngine: false }),
    { session: true, lightroom: true, canAddPhotos: false, canExport: true, canSaveBack: true });
  assert.equal(sessionMenu({ lightroom: true, ready: 0, rawLeftOut: 0, checkingEngine: false }).canSaveBack, false);
});

test("while a choice of the engine is being checked Export waits and Save back does not, as their buttons did", () => {
  const menu = sessionMenu({ lightroom: true, ready: 1, rawLeftOut: 0, checkingEngine: true });
  assert.equal(menu.canExport, false);
  assert.equal(menu.canSaveBack, true);
});

test("a command runs only while its item can be used; the account opens anywhere", () => {
  const own = sessionMenu({ lightroom: false, ready: 1, rawLeftOut: 0, checkingEngine: false });
  assert.deepEqual((["add-photos", "export", "save-back", "open-account"] as const).map((command) => menuAllows(own, command)), [true, true, false, true]);
  assert.deepEqual((["add-photos", "export", "save-back", "open-account"] as const).map((command) => menuAllows(NO_SESSION_MENU, command)), [false, false, false, true]);
});

test("Export also opens for RAW photos that it leaves out, to say why; Save back never does", () => {
  const menu = sessionMenu({ lightroom: true, ready: 0, rawLeftOut: 3, checkingEngine: false });
  assert.deepEqual([menu.canExport, menu.canSaveBack], [true, false]);
  assert.equal(sessionMenu({ lightroom: false, ready: 0, rawLeftOut: 3, checkingEngine: true }).canExport, false);
});
