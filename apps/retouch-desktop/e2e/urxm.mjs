// The .urxm run: the real app (the image engine run from source) exports one synthetic 16-bit photo to .urxm in each of
// the five colour spaces, imports the files again, exports one of them once more, and refuses a changed file and a file
// that is not a .urxm. The export templates are made in the template editor, the way a customer makes them.
//
// Run on its own (it is not part of `pnpm run e2e`), after a build that has the .urxm key:
//   UR_URXM_KEY_FILE=<the key file> node scripts/build.mjs
// The run stops at its start when dist/build-settings.json does not say `urxmKey: true`. It never needs the key itself.
//
// Needs, all of them (it names the missing ones and stops before it starts or writes anything):
//   UR_ENGINE_PYTHON   the engine's Python
//   UR_ENGINE_ROOT     the engine folder (the one that holds desktop/ur_engine)
//   UR_E2E_DIR         a folder under UR_E2E_ROOT (on Windows by default D:\build\tmp\ur-foundation\). The run works in the
//                      new folder `urxm` inside it, which must not exist yet, and writes nowhere else: the samples made by
//                      desktop.ur_engine.make_samples (never a client photo), the exports and the app's user data.
//   UR_LICENCE_KEYS    the dev key list (JSON [{kid, publicKey}]); passed to the app, never printed
//   UR_E2E_SIGNED_IN   a user data folder an earlier e2e/licence.mjs run left signed in: every export needs a licence.
//                      Three files are copied from it as they are, never read or printed (see LICENCE_FILES).
// The app starts with an unreachable server and website, so it spends nothing and talks to no one.
//
// Checks: 1 the five exports, 2 their import, 3 a second export of an imported .urxm, 4 a changed file is refused, 5 a
// JPEG named .urxm is refused, 6 what is left on disk after the app quit, 7 the app quit cleanly. The run stops at the
// first check that fails. It ends with one line per check, and with `urxm e2e passed` only when every check passed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, open, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { _electron } from "playwright-core";

const REQUIRED = ["UR_ENGINE_PYTHON", "UR_ENGINE_ROOT", "UR_E2E_DIR", "UR_LICENCE_KEYS", "UR_E2E_SIGNED_IN"];
const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`urxm: set ${missing.join(", ")} (see the header of e2e/urxm.mjs). Nothing was started and nothing was written.`);
  process.exit(1);
}

const ENGINE_READY = "The image engine is ready.";
/** The photo: 3000 × 2000, 16-bit, ProPhoto RGB. */
const PHOTO = "tiff-prophoto-16.tif";
const SIZE = { width: 3000, height: 2000 };
/** Each colour space, and the profile name the app must show for the file once it is imported. */
const SPACES = [
  ["srgb", "sRGB IEC61966-2.1"], ["adobe-rgb", "Adobe RGB (1998)"], ["display-p3", "Display P3"], ["prophoto", "ProPhoto RGB"],
  ["source", "ProPhoto RGB"], // the photo's own profile
];
const templateName = (space) => `E2E URXM ${space}`;
const urxmName = (space) => PHOTO.replace(/\.tif$/, `_${space}.urxm`);
const AGAIN = "adobe-rgb";
const DAMAGED = "This .urxm file is damaged or was changed, so it cannot be opened.";
const NOT_URXM = "This file is not an Ultimate Retoucher .urxm file.";
const SMALL_JPEG = "jpeg-grey.jpg";
const UNREACHABLE = "http://127.0.0.1:1";
// The licence files the run takes over from the signed-in folder, as e2e/eyes.mjs does. Local State holds the key
// Electron's safeStorage uses for the other two.
const LICENCE_FILES = ["device-key.bin", "licence.bin", "Local State"];
const SECOND = 1000;
const MINUTE = 60 * SECOND;
// Chromium stops painting a window that other windows cover, and then screenshots and frames time out while the PC is
// in use. These switches keep the test window painting and its page running as if it were in front.
const PAINT_COVERED = [
  "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
];

// ---------------------------------------------------------------- folders

const python = resolve(process.env.UR_ENGINE_PYTHON);
const engineRoot = resolve(process.env.UR_ENGINE_ROOT);
const base = resolve(process.env.UR_E2E_DIR);
const signedIn = resolve(process.env.UR_E2E_SIGNED_IN);
const licenceKeys = process.env.UR_LICENCE_KEYS;
const scratch = resolve(process.env.UR_E2E_ROOT || (process.platform === "win32" ? "D:/build/tmp/ur-foundation" : assert.fail("Set UR_E2E_ROOT.")));
const below = relative(scratch, base);
if (below === "" || isAbsolute(below) || below.split(sep)[0] === "..") assert.fail("UR_E2E_DIR must be a folder under UR_E2E_ROOT.");
const runDir = join(base, "urxm");
// resolve() drops the trailing separator, which Electron on Windows does not accept.
const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const userData = join(runDir, "user-data");
const cacheDir = join(userData, "photo-cache");
const samples = join(runDir, "samples");
const photos = join(runDir, "photos");
const exportsDir = join(runDir, "exports");
const refusedDir = join(runDir, "refused");
// No Python byte-code files are written next to the engine's source: the run writes only inside the run folder.
const env = {
  ...process.env, UR_USER_DATA: userData, UR_ENGINE_PYTHON: python, UR_ENGINE_ROOT: engineRoot,
  UR_SERVER_ORIGIN: UNREACHABLE, UR_WEBSITE_ORIGIN: UNREACHABLE, PYTHONDONTWRITEBYTECODE: "1",
};
for (const name of ["NODE_OPTIONS", "ELECTRON_RUN_AS_NODE", "UR_E2E_SIGNED_IN", "UR_URXM_KEY_FILE"]) delete env[name];

/** Text for the output: no licence key, and no path outside UR_E2E_DIR. */
function clean(text) {
  const secrets = [licenceKeys, ...(licenceKeys.match(/[\w-]{43}/g) ?? [])];
  let out = String(text);
  for (const secret of secrets) out = out.replaceAll(secret, "[licence key]");
  for (const [folder, words] of [[python, "<python>"], [engineRoot, "<engine>"], [signedIn, "<signed-in>"], [appDir, "<app>"]]) {
    for (const spelling of [folder, folder.replaceAll("\\", "/"), folder.replaceAll("\\", "\\\\")]) out = out.replaceAll(spelling, words);
  }
  return out;
}

// ---------------------------------------------------------------- small tools

/** Runs one of the engine's command-line tools (`python -m <module> …`) from the backend folder. */
function engineTool(module, args) {
  const run = spawnSync(python, ["-m", module, ...args], { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, `${module} ${args.join(" ")} failed:\n${run.stdout}${run.stderr}`);
  return run.stdout;
}

/** Calls `read` every `every` ms until `done(value)`; on time-out it fails with the last value seen. */
async function poll(what, read, done = Boolean, timeout = 3 * MINUTE, every = 250) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}. Last seen: ${JSON.stringify(value)}`);
    await sleep(every);
  }
}

function within(promise, ms, message) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------- processes
// The run ends only processes it can prove are its own.
// - The process handle of each app it launched is kept from the moment launch() resolves, and of each hand-over launch
//   from its spawn: these are ended through their handles, which cannot hit a reused PID. (Ending the handle also
//   stops Playwright's own `taskkill /T` at exit.) On Windows Playwright starts Electron through cmd.exe, so that
//   handle is cmd.exe's.
// - Below those, a process is known by its PID and its creation time. A process is recorded when its parent is a live
//   handle or a live record and it was created after that parent; a record is deleted once its PID is gone or belongs
//   to a process created at another time.
// - A recorded process is ended only while its PID and creation time still match and its image is on the allow-list,
//   each on its own, never as a tree.

const OWN_IMAGES = process.platform === "win32"
  ? /^(electron|python(\d+(\.\d+)?)?|ur-engine)\.exe$/i
  : /^(Electron|Electron Helper( \((Renderer|GPU|Plugin)\))?|python(\d+(\.\d+)?)?|Python|ur-engine)$/;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A process query that takes longer fails, and then nothing is ended. */
const LIST_TIMEOUT = 20 * SECOND;
/**
 * The process handles of the apps this run launched, taken the moment launch() resolved (Playwright's app object can't
 * give it any more once the app is gone), and of the hand-over launches (a second app with a file), from their spawn.
 */
const launched = new Set();
/** The run's own processes below those handles: { pid, created, name }. */
let ours = [];

/** All processes: { pid, ppid, created (BigInt: 100 ns ticks on Windows, ms on the Mac; null if unknown), name }. */
function processTable() {
  if (process.platform === "win32") {
    const script = "Get-CimInstance Win32_Process | ForEach-Object { $c = ''; if ($_.CreationDate) { $c = [string]$_.CreationDate.ToUniversalTime().Ticks };"
      + " [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; created = $c; name = [string]$_.Name } } | ConvertTo-Json -Compress";
    const out = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: LIST_TIMEOUT });
    if (out.error || out.status !== 0) throw new Error(`Couldn’t list the processes: ${out.error?.message ?? out.stderr}`);
    const rows = [JSON.parse(out.stdout || "[]")].flat();
    if (rows.length === 0) throw new Error("Couldn’t list the processes: the list is empty.");
    return rows.map((row) => ({ pid: row.pid, ppid: row.ppid, created: row.created ? BigInt(row.created) : null, name: row.name }));
  }
  const out = spawnSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,lstart=,comm="],
    { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, maxBuffer: 64 * 1024 * 1024, timeout: LIST_TIMEOUT });
  if (out.error || out.status !== 0) throw new Error(`Couldn’t list the processes: ${out.error?.message ?? out.stderr}`);
  const rows = out.stdout.split("\n").map((line) => {
    // pid ppid Thu Dec 17 07:32:11 2026 /path/to/image (the start in local time, to the second)
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+\w{3}\s+(\w{3})\s+(\d+)\s+(\d+):(\d+):(\d+)\s+(\d{4})\s+(.*)$/);
    if (!m) return null;
    const created = new Date(Number(m[8]), MONTH_NAMES.indexOf(m[3]), Number(m[4]), Number(m[5]), Number(m[6]), Number(m[7])).getTime();
    return { pid: Number(m[1]), ppid: Number(m[2]), created: BigInt(created), name: basename(m[9]) };
  }).filter(Boolean);
  if (rows.length === 0) throw new Error("Couldn’t list the processes: the list is empty.");
  return rows;
}

const sameProcess = (row, known) => row.pid === known.pid && row.created !== null && row.created === known.created;
/** A child process handle that has not exited: it still holds its PID. */
const running = (child) => child.exitCode === null && child.signalCode === null;
const describe = (known) => `${known.name} ${known.pid}`;

/**
 * Brings the records up to date: deletes the ones whose process is gone, then records every process created after a
 * live parent of ours (a running handle, or a record). The handles are read after the table, so a handle still
 * running then was running when the table was made. Returns the records. `table` is a process list just read.
 */
function refresh(table = processTable()) {
  ours = ours.filter((known) => table.some((row) => sameProcess(row, known)));
  const roots = [...launched].filter(running).map((child) => child.pid);
  const parents = [...table.filter((row) => row.created !== null && roots.includes(row.pid)), ...ours];
  for (let i = 0; i < parents.length; i += 1) {
    const parent = parents[i];
    for (const row of table) {
      if (row.ppid !== parent.pid || row.created === null || row.created < parent.created) continue;
      if (ours.some((known) => sameProcess(row, known))) continue;
      const known = { pid: row.pid, created: row.created, name: row.name };
      ours.push(known);
      parents.push(known);
    }
  }
  return ours;
}

/**
 * Ends the run's processes, also after a failure. First each launched app and hand-over through its handle: that
 * needs no process list, so a list that can't be read never keeps them alive. Then the process list is read once,
 * the records are brought up to date with it (`refresh`), and each recorded process that is still the same process
 * and has an allowed image is ended, one by one, children first (on Windows, Electron itself is one of these: its
 * handle is cmd.exe's). A child is always created after its parent, so the newest go first. If the list can't be
 * read, this throws after the handles are ended. Returns what it ended by PID; the handles it ended are written out.
 */
function endRun() {
  const handles = [...launched].filter(running);
  for (const child of handles) child.kill();
  if (handles.length > 0) console.error(`Ended through handles: ${handles.map((child) => `${child.pid} (killed: ${child.killed})`).join(", ")}`);
  const table = processTable();
  refresh(table);
  const ended = [];
  for (const known of [...ours].sort((a, b) => (a.created === b.created ? 0 : a.created > b.created ? -1 : 1))) {
    if (!OWN_IMAGES.test(known.name)) continue;
    try {
      process.kill(known.pid, "SIGKILL");
      ended.push(describe(known));
    } catch {
      // Gone already, or not ours to end (EPERM).
    }
  }
  return ended;
}

// Stopped from outside (Ctrl+C): the run's processes end with it.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    console.error(`urxm: stopped by ${signal}`);
    try {
      const ended = endRun();
      if (ended.length > 0) console.error(`Ended by PID: ${ended.join(", ")}`);
    } catch (error) {
      console.error(error.message);
    }
    process.exit(1);
  });
}

// ---------------------------------------------------------------- the app

/**
 * Output that fails the run: an error box, an Open or Save dialog or a question nobody expected, a failure the main
 * process didn't plan for.
 */
const BAD_OUTPUT = ["E2E error box", "E2E unexpected Open dialog", "E2E unexpected Save dialog", "E2E unexpected message box", "Unexpected failure"];
/** The only kind of request the window may make (the blueprint's no-network rule): the app's own protocol. */
const ALLOWED_SCHEMES = ["retouch:"];

function outputIsClean(output, who) {
  for (const marker of BAD_OUTPUT) assert.ok(!output.includes(marker), `${who} wrote “${marker}”:\n${output}`);
}

/**
 * Every request of the window goes to retouch://: the ones Playwright reported, and the window's own record (its
 * address, its navigation and the resources it loaded, also from before the run's listeners were on).
 */
async function requestsAreLocal(run) {
  const windowRecord = await run.page.evaluate(() => [location.href, ...performance.getEntriesByType("navigation").map((entry) => entry.name),
    ...performance.getEntriesByType("resource").map((entry) => entry.name)]);
  const all = [...run.requests, ...windowRecord];
  const others = all.filter((url) => !ALLOWED_SCHEMES.includes(new URL(url).protocol));
  assert.deepEqual(others, [], "The window made requests outside retouch://.");
  const kinds = [...new Set(all.map((url) => url.replace(/[?#].*$/, "").replace(/\/[0-9a-f-]{36}$/, "/<id>")))];
  // Only this shows that the recording works: the page's address is always retouch://app/ and proves nothing, but the
  // photos' retouch://media/ requests come after the listeners are on, so Playwright must have reported them.
  // (The page's own script and style sheet load before the listeners are on and are not always in the window's
  // record either; the page's CSP allows no other source for them.)
  assert.ok(run.requests.some((url) => url.startsWith("retouch://media/")), `Playwright reported retouch://media/ requests: ${kinds.join(", ")}`);
  return kinds;
}

const isProblem = (message) => ["error", "warning"].includes(message.type());
const problemText = (message) => `${message.type()}: ${message.text()}`;

async function launch() {
  // colorScheme null: the window sees the computer's own light or dark setting (Playwright would make it light), which
  // Appearance follows on System.
  const app = await _electron.launch({
    executablePath: electronPath, args: [...PAINT_COVERED, appDir], env, timeout: MINUTE, colorScheme: null,
  });
  launched.add(app.process());
  const run = { app, page: null, problems: [], requests: [], output: [] };
  // Listeners go on each window as soon as the run knows of it, before anything else is awaited.
  const watched = new WeakSet();
  const watch = (page) => {
    if (watched.has(page)) return;
    watched.add(page);
    page.on("console", (message) => { if (isProblem(message)) run.problems.push(problemText(message)); });
    page.on("pageerror", (error) => run.problems.push(`page error: ${error.message}`));
    page.on("request", (request) => run.requests.push(request.url()));
  };
  app.on("window", watch);
  for (const page of app.windows()) watch(page);
  app.process().stdout?.on("data", (chunk) => run.output.push(String(chunk)));
  app.process().stderr?.on("data", (chunk) => run.output.push(String(chunk)));
  // Native dialogs cannot be driven. An error box would wait for a click: it is written to the output instead. An Open
  // dialog answers only with the paths the run set for it (once), and fails the run otherwise. So does a Save dialog,
  // which is also recorded; one that is held answers only once the run lets it go. A question (a message box) is
  // recorded, and answered only with the button the run set for it (once); otherwise it fails the run and gets its cancel
  // button, which never goes ahead.
  await app.evaluate(({ dialog, shell }) => {
    globalThis.e2eOpenAnswer = null;
    // Open folder must not open a real window: the path is recorded and the call answers as a success.
    globalThis.e2eOpened = [];
    shell.openPath = async (path) => {
      globalThis.e2eOpened.push(path);
      return "";
    };
    globalThis.e2eMessageAnswer = null;
    globalThis.e2eMessageBoxes = [];
    dialog.showErrorBox = (title, content) => console.error(`E2E error box: ${title}: ${content}`);
    dialog.showOpenDialog = async () => {
      const filePaths = globalThis.e2eOpenAnswer;
      globalThis.e2eOpenAnswer = null;
      if (filePaths) return { canceled: false, filePaths };
      console.error("E2E unexpected Open dialog");
      return { canceled: true, filePaths: [] };
    };
    globalThis.e2eSaveAnswer = null;
    globalThis.e2eSaveDialogs = [];
    dialog.showSaveDialog = async (...args) => {
      const { title, defaultPath, filters } = args.at(-1); // (window, options) or (options)
      globalThis.e2eSaveDialogs.push({ title, defaultPath, filters });
      const answer = globalThis.e2eSaveAnswer;
      globalThis.e2eSaveAnswer = null;
      if (!answer) {
        console.error("E2E unexpected Save dialog");
        return { canceled: true, filePath: "" };
      }
      if (answer.held) await new Promise((letGo) => { globalThis.e2eLetSaveGo = letGo; });
      return { canceled: false, filePath: answer.filePath };
    };
    dialog.showMessageBox = async (...args) => {
      const options = args.length > 1 ? args[1] : args[0]; // (window, options) or (options)
      const { title = null, message, detail = null, buttons = [] } = options;
      globalThis.e2eMessageBoxes.push({ title, message, detail, buttons });
      const answer = globalThis.e2eMessageAnswer;
      globalThis.e2eMessageAnswer = null;
      const response = answer === null ? -1 : buttons.indexOf(answer);
      if (response < 0) {
        console.error(`E2E unexpected message box: ${message}`);
        return { response: options.cancelId ?? buttons.length - 1, checkboxChecked: false };
      }
      console.log(`E2E message box answered "${answer}"`);
      return { response, checkboxChecked: false };
    };
  });
  refresh();
  run.page = await app.firstWindow();
  watch(run.page);
  // The window may have started loading before the listeners were on: what Playwright kept from that time is added
  // too. Some of it may now be listed twice; that only matters when the run fails anyway.
  run.problems.push(...(await run.page.consoleMessages()).filter(isProblem).map(problemText));
  run.problems.push(...(await run.page.pageErrors()).map((error) => `page error: ${error.message}`));
  run.requests.push(...(await run.page.requests()).map((request) => request.url()));
  return run;
}

/** The next Open dialog, and only that one, answers with these paths. */
const answerOpenDialog = (run, filePaths) => run.app.evaluate((_modules, paths) => {
  globalThis.e2eOpenAnswer = paths;
}, filePaths);

/** Quits the app as a customer would, and checks it went cleanly: no error box, exit code 0, no process left. */
async function quit(run) {
  const recorded = refresh().map(describe);
  assert.ok(recorded.some((name) => /^electron/i.test(name)) && recorded.some((name) => /^python/i.test(name)),
    `the app's Electron and engine processes are recorded: ${recorded.join(", ")}`);
  assert.deepEqual(run.problems, [], "The window logged errors or warnings.");
  console.log(`requests, all retouch://: ${(await requestsAreLocal(run)).join(", ")}`);
  const shell = run.app.process();
  await within(run.app.close(), MINUTE, "The app didn’t quit within a minute.");
  await poll("every process of the app to end", () => refresh().map(describe), (left) => left.length === 0, 30 * SECOND, SECOND);
  assert.equal(shell.exitCode, 0, `The app quit with exit code ${shell.exitCode}.`);
  outputIsClean(run.output.join(""), "The app");
}

// ---------------------------------------------------------------- the window

const button = (page, name) => page.getByRole("button", { name, exact: true });
const tile = (page, name) => page.getByRole("option", { name, exact: true });
const exportDialog = (page) => page.getByRole("dialog", { name: "Export" });
const lastImport = (page) => page.getByRole("region", { name: "Last import", exact: true });
const appState = (page) => page.evaluate(async () => {
  const result = await window.retouch.getState();
  return result.ok ? result.value : null;
});

/**
 * Imports files or a folder from the Import screen into a new session, waits until each file has been read, and opens
 * the session. Returns the session's photos, and what the Last import panel said, as { name: words }.
 */
async function importNew(run, how, paths, names) {
  const { page } = run;
  await answerOpenDialog(run, paths);
  await button(page, how).click();
  await poll(`${names.length} files to be read`, async () => (await appState(page)).lastImport?.files ?? [],
    (files) => files.length === names.length && names.every((name) => files.some((file) => file.name === name)) && files.every((file) => file.state !== "reading"),
    5 * MINUTE);
  const rows = lastImport(page).locator("li.import-file");
  await rows.filter({ hasText: "Reading…" }).first().waitFor({ state: "detached" });
  const said = Object.fromEntries(await rows.evaluateAll((nodes) =>
    nodes.map((node) => [node.querySelector(".import-file-name").textContent, node.lastElementChild.textContent])));
  const { sessionId } = (await appState(page)).lastImport;
  await lastImport(page).getByRole("button", { name: /^Open session/ }).click();
  const state = await poll("the session to open", () => appState(page), ({ current }) => current?.id === sessionId);
  assert.deepEqual(state.current.photos.map((photo) => photo.name).sort(), [...names].sort(), "the session has the files");
  return { photos: state.current.photos, said };
}

const backToSessions = async (page) => {
  await button(page, "Sessions").click();
  await button(page, "Choose files").waitFor();
};

/** Makes the URXM template of a colour space in the template editor, saves it, and checks what the app stored. */
async function makeTemplate(run, space) {
  const { page } = run;
  const dialog = exportDialog(page);
  const choose = (label, value) => dialog.getByLabel(label, { exact: true }).selectOption(value);
  await dialog.getByRole("button", { name: "New template", exact: true }).click();
  await dialog.getByLabel("Name", { exact: true }).fill(templateName(space));
  await choose("File type", "urxm");
  await choose("Bit depth", "16");
  await choose("Compression", "zip");
  await choose("Colour space", space);
  await choose("Size", "full");
  await dialog.getByLabel("Name ending", { exact: true }).fill(`_${space}`);
  await dialog.getByRole("radio", { name: "In a chosen folder", exact: true }).check();
  await answerOpenDialog(run, [exportsDir]);
  await dialog.getByRole("button", { name: "Choose…", exact: true }).click();
  await dialog.getByText(exportsDir, { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Save template", exact: true }).click();
  await dialog.getByRole("radio", { name: templateName(space), exact: true }).waitFor();
  const { fileType, bits, compression, layers, colourSpace, size, folder } = (await appState(page)).templates.find((one) => one.name === templateName(space)).body;
  assert.deepEqual({ fileType, bits, compression, layers, colourSpace, size, folder }, {
    fileType: "urxm", bits: 16, compression: "zip", layers: "flat", colourSpace: space, size: { mode: "full" }, folder: { mode: "chosen", path: exportsDir },
  }, `the stored template of ${space}`);
}

/**
 * In the open Export dialog: exports the one photo with the template of a colour space, waits until the export is done
 * and returns the name of the new file, which must be the only new one in the export folder.
 */
async function exportOne(page, space) {
  const dialog = exportDialog(page);
  const known = (await appState(page)).exports.recent.map((item) => item.id);
  const before = await readdir(exportsDir);
  await dialog.getByRole("radio", { name: templateName(space), exact: true }).check();
  await dialog.getByRole("button", { name: "Export 1 photo", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  const fresh = await poll(`the ${space} export to finish`, async () => (await appState(page)).exports.recent.filter((item) => !known.includes(item.id)),
    (items) => items.length === 1 && ["done", "failed", "stopped"].includes(items[0].status), 5 * MINUTE);
  assert.equal(fresh[0].status, "done", `the ${space} export: ${fresh[0].message}`);
  const made = (await readdir(exportsDir)).filter((name) => !before.includes(name));
  assert.deepEqual(made, [basename(fresh[0].targetPath)], `the ${space} export wrote one file, the one the app names`);
  return made[0];
}

async function firstBytes(path, count = 4) {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(count), 0, count, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}
const isTiff = (start) => start.toString("latin1", 0, 3) === "II*" || start.toString("latin1", 0, 2) === "MM";

/** The export folder holds only .urxm files: no part file, and nothing that starts as a TIFF. Returns their count. */
async function exportsAreClean() {
  const names = await readdir(exportsDir);
  assert.deepEqual(names.filter((name) => name.endsWith(".part")), [], "no .part file is in the export folder");
  for (const name of names) {
    const start = await firstBytes(join(exportsDir, name));
    assert.ok(!isTiff(start), `${name} does not start as a TIFF`);
    assert.ok(name.endsWith(".urxm"), `${name} ends .urxm`);
    assert.equal(start.toString("latin1"), "URXM", `${name} starts with URXM`);
  }
  return names.length;
}

function isWhole(photo, profile) {
  const { status, message, format, width, height, bits } = photo;
  assert.deepEqual({ status, message, format, width, height, bits, profile: photo.profile },
    { status: "ready", message: null, format: "urxm", ...SIZE, bits: 16, profile }, `${photo.name} in the app`);
}

// ---------------------------------------------------------------- the run

const CHECKS = [
  "five .urxm exports, one per colour space", "each .urxm imports with the photo's size", "an imported .urxm exports again at the same size",
  "a changed .urxm is refused", "a JPEG named .urxm is refused", "nothing readable is left in the export folder", "the app quit cleanly",
];
/** One entry per finished check: { ok, evidence }. The checks after a failed one are not run. */
const results = [];
async function checked(work) {
  const at = results.length + 1;
  try {
    const evidence = await work();
    results.push({ ok: true, evidence });
    console.log(`urxm check ${at} passed: ${evidence}`);
  } catch (error) {
    results.push({ ok: false, evidence: String(error.message).split("\n")[0] });
    throw error;
  }
}

let run = null;
try {
  const settings = JSON.parse(await readFile(join(appDir, "dist", "build-settings.json"), "utf8").catch(() => "{}"));
  assert.equal(settings.urxmKey, true, "This build has no .urxm key. Build with UR_URXM_KEY_FILE set (see the header of e2e/urxm.mjs), then run again.");
  console.log("build: urxmKey true");
  for (const file of LICENCE_FILES) {
    assert.ok((await stat(join(signedIn, file)).catch(() => null))?.isFile(), `UR_E2E_SIGNED_IN has no ${file}: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data`);
  }
  await mkdir(base, { recursive: true });
  await mkdir(runDir); // fails when the folder is already there: a run never reuses one
  for (const folder of [photos, exportsDir, refusedDir, userData]) await mkdir(folder);
  for (const file of LICENCE_FILES) await copyFile(join(signedIn, file), join(userData, file));
  console.log(engineTool("desktop.ur_engine.make_samples", [samples]).trim());
  await copyFile(join(samples, PHOTO), join(photos, PHOTO));

  run = await launch();
  const { page } = run;
  const account = await poll("the copied licence", async () => (await appState(page))?.account.state, (state) => state === "ok" || state === "expiring", 15 * SECOND)
    .catch((error) => assert.fail(`The copied licence isn’t valid here: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data (${error.message})`));
  console.log(`licence: ${account}`);
  await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });

  const imported = new Map(); // photo id → name, of every .urxm the app opened
  const refusedIds = [];

  await checked(async () => {
    const [original] = (await importNew(run, "Choose folder", [photos], [PHOTO])).photos;
    assert.deepEqual([original.status, original.format, original.width, original.height, original.bits, original.profile],
      ["ready", "tiff", SIZE.width, SIZE.height, 16, "ProPhoto RGB"], "the synthetic photo");
    for (const [space] of SPACES) {
      await button(page, "Export…").click();
      await makeTemplate(run, space);
      if (space === SPACES[0][0]) await page.screenshot({ path: join(runDir, "screen-1-template.png") });
      assert.equal(await exportOne(page, space), urxmName(space));
    }
    const count = await exportsAreClean();
    assert.equal(count, SPACES.length);
    return `${count} files (${SPACES.map(([space]) => space).join(", ")}), each named .urxm and starting with URXM; 0 .part files, 0 TIFFs`;
  });

  await checked(async () => {
    await backToSessions(page);
    const { photos: got } = await importNew(run, "Choose folder", [exportsDir], SPACES.map(([space]) => urxmName(space)));
    for (const [space, profile] of SPACES) {
      const photo = got.find((one) => one.name === urxmName(space));
      isWhole(photo, profile);
      imported.set(photo.id, photo.name);
    }
    await page.screenshot({ path: join(runDir, "screen-2-imported.png") });
    return `${got.length} photos ready, format urxm, ${SIZE.width} × ${SIZE.height}, 16-bit; profiles: ${SPACES.map(([space, profile]) => `${space} ${profile}`).join(", ")}`;
  });

  await checked(async () => {
    await tile(page, urxmName(AGAIN)).click();
    await button(page, "Export…").click();
    const name = await exportOne(page, AGAIN);
    assert.equal(name, urxmName(AGAIN).replace(/\.urxm$/, `_${AGAIN}.urxm`));
    await exportsAreClean();
    await backToSessions(page);
    const [photo] = (await importNew(run, "Choose files", [join(exportsDir, name)], [name])).photos;
    isWhole(photo, "Adobe RGB (1998)");
    imported.set(photo.id, photo.name);
    return `${name} imports at ${photo.width} × ${photo.height}, as before`;
  });

  /** Imports one bad file: the photo is refused with exactly this message, in the app's state and on the Import screen. */
  const isRefused = async (name, message) => {
    await backToSessions(page);
    const { photos: [photo], said } = await importNew(run, "Choose files", [join(refusedDir, name)], [name]);
    assert.deepEqual([photo.status, photo.message, said[name]], ["refused", message, message], `${name} is refused`);
    refusedIds.push(photo.id);
    return `refused with “${photo.message}”`;
  };

  await checked(async () => {
    const bytes = await readFile(join(exportsDir, urxmName("srgb")));
    const middle = Math.floor(bytes.length / 2);
    assert.ok(middle >= 22 + bytes.readUInt32LE(18) && middle < bytes.length - 16, "the middle byte is in the encrypted part");
    bytes[middle] ^= 0xff;
    await writeFile(join(refusedDir, "changed.urxm"), bytes, { flag: "wx" });
    return `one byte flipped in the middle: ${await isRefused("changed.urxm", DAMAGED)}`;
  });

  await checked(async () => {
    await copyFile(join(samples, SMALL_JPEG), join(refusedDir, "not-urxm.urxm"));
    return isRefused("not-urxm.urxm", NOT_URXM);
  });

  // The app quits first, so check 6 sees what it leaves behind; how it quit is reported as check 7.
  let quitError = null;
  try {
    await quit(run);
    run = null;
  } catch (error) {
    quitError = error;
  }

  await checked(async () => {
    const count = await exportsAreClean();
    assert.equal(count, SPACES.length + 1, "the export folder holds the six exports");
    let opened = 0;
    for (const [id, name] of imported) {
      assert.ok(isTiff(await firstBytes(join(cacheDir, id, "opened.tif"))), `the cache folder of ${name} holds the opened TIFF`);
      opened += 1;
    }
    for (const id of refusedIds) {
      const left = await readdir(join(cacheDir, id)).catch((error) => (error.code === "ENOENT" ? [] : assert.fail(error.message)));
      assert.deepEqual(left, [], "a refused file leaves nothing in its cache folder");
    }
    const everything = await readdir(cacheDir, { recursive: true });
    assert.deepEqual(everything.filter((name) => name.endsWith(".part")), [], "no .part file is in the photo cache");
    assert.equal(everything.filter((name) => basename(name) === "opened.tif").length, opened, "no other opened TIFF is in the photo cache");
    return `export folder: ${count} .urxm, 0 .part, 0 TIFF; photo cache: ${opened} opened TIFFs for ${imported.size} imported .urxm photos, `
      + `0 for the ${refusedIds.length} refused files, 0 .part`;
  });

  await checked(async () => {
    if (quitError) throw quitError;
    return "no error box, no window error, exit code 0, no process left";
  });
} catch (error) {
  process.exitCode = 1;
  if (run) {
    for (const [index, open_] of run.app.windows().entries()) await open_.screenshot({ path: join(runDir, `failure-${index}.png`) }).catch(() => {});
    console.error(clean(`Window problems: ${JSON.stringify(run.problems)}`));
    console.error(clean(`App output (last lines): ${run.output.join("").split("\n").slice(-40).join("\n")}`));
  }
  console.error(clean(error.stack));
} finally {
  // Whatever happened, the run's processes end here. After a passed run there are none left to end.
  try {
    const ended = endRun();
    if (ended.length > 0) {
      console.error(`Ended by PID: ${ended.join(", ")}`);
      process.exitCode = 1;
      let left = ours;
      for (let tries = 0; tries < 10 && left.length > 0; tries += 1) {
        await sleep(SECOND);
        left = refresh();
      }
      console.error(`Own processes left: ${left.length > 0 ? left.map(describe).join(", ") : "none"}`);
    }
  } catch (error) {
    // The process list couldn't be read, so no process was ended by PID; the handles are ended already. The app that
    // is still open is asked to quit, for at most 30 seconds.
    console.error("Couldn’t end the run’s processes:", clean(error.message));
    process.exitCode = 1;
    if (run) await within(run.app.close(), 30 * SECOND, "The app didn’t quit within 30 seconds.").catch((late) => console.error(clean(late.message)));
  }
}

console.log("Summary:");
for (const [index, name] of CHECKS.entries()) {
  const result = results[index];
  console.log(clean(`  ${index + 1}. ${result ? (result.ok ? "pass" : "FAIL") : "not run"}: ${name}${result && !result.ok ? ` (${result.evidence})` : ""}`));
}
if (!process.exitCode && results.length === CHECKS.length && results.every((result) => result.ok)) console.log("urxm e2e passed");
else {
  process.exitCode = 1;
  console.log("urxm e2e FAILED");
}
