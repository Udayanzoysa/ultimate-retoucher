// electron-builder afterPack step: on Windows, the build stops when the uninstaller's list of this app's own items
// (build/installer.nsh, customRemoveFiles) and the packaged app's folder differ. The uninstaller removes only the items
// on that list, so an item missing from it would be left behind and an extra one could belong to another app.
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const NSH = join(__dirname, "..", "build", "installer.nsh");
const ITEM = /^\s*(Delete|RMDir \/r) "\$INSTDIR\\([^"]+)"\s*$/;

/** The items customRemoveFiles names: { name, folder }. Names made from electron-builder's defines (${...}) are left out. */
function ownItems(nsh) {
  const body = nsh.split(/^!macro customRemoveFiles\s*$/m)[1]?.split(/^!macroend\s*$/m)[0];
  if (body === undefined) throw new Error("build/installer.nsh has no customRemoveFiles macro.");
  return body
    .split(/\r?\n/)
    .map((line) => ITEM.exec(line))
    .filter((match) => match !== null && !match[2].includes("${"))
    .map((match) => ({ name: match[2], folder: match[1] !== "Delete" }));
}

/** What differs between the list and the packaged folder's items ({ name, folder }), the app's .exe left out; [] when they match. */
function differences(nsh, packaged, exe) {
  const listed = new Map(ownItems(nsh).map((item) => [item.name.toLowerCase(), item]));
  const found = new Map(packaged.filter((item) => item.name.toLowerCase() !== exe.toLowerCase()).map((item) => [item.name.toLowerCase(), item]));
  const problems = [];
  for (const [key, item] of found) {
    const entry = listed.get(key);
    if (!entry) problems.push(`not on the list: ${item.name}`);
    else if (entry.folder !== item.folder) problems.push(`${item.name} is a ${item.folder ? "folder" : "file"} but listed as a ${entry.folder ? "folder" : "file"}`);
  }
  for (const [key, item] of listed) if (!found.has(key)) problems.push(`listed but not in the app: ${item.name}`);
  return problems;
}

async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;
  const packaged = readdirSync(context.appOutDir, { withFileTypes: true }).map((entry) => ({ name: entry.name, folder: entry.isDirectory() }));
  const problems = differences(readFileSync(NSH, "utf8"), packaged, `${context.packager.appInfo.productFilename}.exe`);
  if (problems.length > 0) {
    throw new Error(`build/installer.nsh (customRemoveFiles) does not match the packaged app in ${context.appOutDir}: ${problems.join("; ")}`);
  }
}

module.exports = afterPack;
module.exports.default = afterPack;
module.exports.ownItems = ownItems;
module.exports.differences = differences;
