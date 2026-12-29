import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
type Item = { name: string; folder: boolean };
const { ownItems, differences } = require("../scripts/uninstall-list.cjs") as {
  ownItems: (nsh: string) => Item[];
  differences: (nsh: string, packaged: Item[], exe: string) => string[];
};
const NSH = readFileSync(new URL("../build/installer.nsh", import.meta.url), "utf8");

const nsh = (...lines: string[]) => ["!macro customRemoveFiles", ...lines, "!macroend"].join("\n");
const file = (name: string): Item => ({ name, folder: false });
const folder = (name: string): Item => ({ name, folder: true });

test("the uninstaller removes only its own items, never its whole install folder with what else is in it", () => {
  assert.doesNotMatch(NSH, /RMDir\s+\/r\s+"?\$INSTDIR"?\s*$/m);
  assert.match(NSH, /^\s*RMDir "\$INSTDIR"\s*$/m); // only when empty
  const items = ownItems(NSH);
  assert.deepEqual(items.filter((item) => item.folder).map((item) => item.name), ["locales", "resources"]);
  assert.ok(items.some((item) => item.name === "ffmpeg.dll" && !item.folder));
  assert.ok(!items.some((item) => /heal/i.test(item.name)));
});

test("an older version's uninstaller is replaced before an update runs it, and this version records what its uninstaller does", () => {
  assert.match(NSH, /!macro customInit[\s\S]*urReplaceOldUninstaller HKEY_CURRENT_USER[\s\S]*!macroend/);
  assert.match(NSH, /^!define UR_UNINSTALLER_LEVEL 2$/m);
  assert.match(NSH, /ReadRegStr \$R8 \$\{ROOT_KEY\} "\$\{INSTALL_REGISTRY_KEY\}" UninstallerLevel\s+\$\{if\} \$R8 < \$\{UR_UNINSTALLER_LEVEL\}/);
  assert.match(NSH, /!macro customInstall\s+WriteRegStr SHELL_CONTEXT "\$\{INSTALL_REGISTRY_KEY\}" UninstallerLevel "\$\{UR_UNINSTALLER_LEVEL\}"\s+!macroend/);
});

test("closing a running app stops only the app's own .exe and what runs from its resources folder, never other programs in its folder", () => {
  assert.match(NSH, /^!macro customCheckAppRunning$/m);
  // electron-builder's own check matches every program whose path starts with the install folder.
  assert.doesNotMatch(NSH, /StartsWith\('\$INSTDIR'/);
  const filters = NSH.match(/\? \{\$\$_\.Path -and \(.*?\)\}/g) ?? [];
  assert.equal(filters.length, 2); // finding and stopping
  // One running program must count: a lone object has no Count in Windows PowerShell 5.1.
  assert.match(NSH, /if \(@\(Get-CimInstance -ClassName Win32_Process/);
  for (const filter of filters) {
    assert.equal(filter, "? {$$_.Path -and ($$_.Path -ieq '$INSTDIR\\${APP_EXECUTABLE_FILENAME}' -or $$_.Path.StartsWith('$INSTDIR\\resources\\', 'CurrentCultureIgnoreCase'))}");
  }
});

test("a list that matches the packaged folder has no differences; the app's .exe and electron-builder's names are left out", () => {
  const list = nsh('  RMDir /r "$INSTDIR\\resources"', '  Delete "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"', '  Delete "$INSTDIR\\ffmpeg.dll"', '  RMDir "$INSTDIR"');
  assert.deepEqual(ownItems(list), [folder("resources"), file("ffmpeg.dll")]);
  assert.deepEqual(differences(list, [folder("resources"), file("ffmpeg.dll"), file("Ultimate Retoucher.exe")], "Ultimate Retoucher.exe"), []);
});

test("a packaged item missing from the list, a listed item the app lacks, and a file listed as a folder are all reported", () => {
  const list = nsh('  RMDir /r "$INSTDIR\\locales"', '  Delete "$INSTDIR\\old.dll"');
  assert.deepEqual(differences(list, [file("locales"), file("new.dll"), file("App.exe")], "App.exe"), [
    "locales is a file but listed as a folder",
    "not on the list: new.dll",
    "listed but not in the app: old.dll",
  ]);
});

test("a script without the customRemoveFiles macro is refused", () => {
  assert.throws(() => ownItems("!macro customInstall\n!macroend"), /no customRemoveFiles macro/);
});
