// The tools run of blueprint step 3 piece 1: the real app (the image engine run from source) opens the sample portrait,
// switches Heal on, and checks the picture on screen, Before, Undo, a restart and the export. Then it opens
// Skin Mask on it, and checks the view on the photo, the saved mask, photo switches and that the photo stays as it was.
//
// Needs UR_ENGINE_PYTHON (the engine's Python), UR_ENGINE_ROOT (the backend folder) and UR_E2E_DIR, a folder under
// D:\build\tmp\ur-foundation\ (or under UR_E2E_ROOT, needed on the Mac). The run works in the new folder `tools` inside it, which
// must not exist yet, so it can follow foundation.mjs in the same UR_E2E_DIR. Everything it writes goes inside that
// folder: the portrait (a copy of the repository's generated sample, never a client photo), the same portrait mirrored,
// a flat grey picture, a photo made by desktop.ur_engine.make_samples, the exports, the masks and the app's user data.
// It also needs, as eyes.mjs does (it names what is missing and stops before it starts or writes anything):
//   UR_LICENCE_KEYS    the dev key list (JSON [{kid, publicKey}]) the controller supplies; passed to the app, never printed
//   UR_E2E_SIGNED_IN   a user data folder an earlier e2e/licence.mjs run left signed in. The tools and the export need a
//                      licence: device-key.bin, licence.bin and Local State are copied from it into the run's own user data,
//                      never read, printed or written back.
// The app starts with an unreachable server and website origin (http://127.0.0.1:1), so it never talks to the server and
// spends nothing on the account: the copied licence holds offline until its expiry.
// UR_E2E_FAIL_AFTER=<n>, only for testing the clean-up, makes the run fail right after check n.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { _electron } from "playwright-core";

// Fail fast: before anything is launched or written.
const REQUIRED = ["UR_ENGINE_PYTHON", "UR_ENGINE_ROOT", "UR_E2E_DIR", "UR_LICENCE_KEYS", "UR_E2E_SIGNED_IN"];
const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`tools: set ${missing.join(", ")} (see the header of e2e/tools.mjs). Nothing was started and nothing was written.`);
  process.exit(1);
}

const ENGINE_READY = "The image engine is ready.";
const NO_SPOTS = "No spots found.";
const PORTRAIT = "portrait.webp";
const OTHER = "jpeg-srgb.jpg";
/** The portrait mirrored: a second face, whose mask lies elsewhere. */
const MIRROR = "mirror.png";
/** One grey everywhere: no face. */
const FLAT = "flat.png";
const HEAL = "Heal";
const SKIN = "Skin Mask";
/** "Differ" means more than 1 level in some channel. */
const LEVEL = 1;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
// Chromium stops painting a window that other windows cover, and then screenshots and frames time out while the PC is
// in use. These switches keep the test window painting and its page running as if it were in front.
const PAINT_COVERED = [
  "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
];

// ---------------------------------------------------------------- folders

const need = (name) => process.env[name] || assert.fail(`Set ${name}.`);
const python = resolve(need("UR_ENGINE_PYTHON"));
const engineRoot = resolve(need("UR_ENGINE_ROOT"));
const base = resolve(need("UR_E2E_DIR"));
/** Where a run may write: UR_E2E_ROOT (needed on the Mac; Step 2 runs use D:/build/tmp/ur-raw/e2e), else D:/build/tmp/ur-foundation. */
const scratch = resolve(process.platform === "win32" ? process.env.UR_E2E_ROOT || "D:/build/tmp/ur-foundation" : need("UR_E2E_ROOT"));
const below = relative(scratch, base);
if (below === "" || isAbsolute(below) || below.split(sep)[0] === "..") assert.fail(`UR_E2E_DIR must be a folder under ${scratch}: ${base}`);
const runDir = join(base, "tools");
// resolve() drops the trailing separator, which Electron on Windows does not accept.
const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const portraitSource = resolve(appDir, "..", "customer-portal", "public", "studio-preview.webp");
const userData = join(runDir, "user-data");
/** What a signed-in user data folder needs to be signed in here too: the device key, the licence, and the key of both. */
const signedIn = resolve(need("UR_E2E_SIGNED_IN"));
const LICENCE_FILES = ["device-key.bin", "licence.bin", "Local State"];
/** Nothing listens there: the app under test never talks to a server. */
const UNREACHABLE = "http://127.0.0.1:1";
const samples = join(runDir, "samples");
const photos = join(runDir, "photos");
const portraitFile = join(photos, PORTRAIT);
const masks = join(runDir, "masks");
// No Python byte-code files are written next to the engine's source: the run writes only inside the run folder.
const env = {
  ...process.env, UR_USER_DATA: userData, UR_ENGINE_PYTHON: python, UR_ENGINE_ROOT: engineRoot,
  UR_SERVER_ORIGIN: UNREACHABLE, UR_WEBSITE_ORIGIN: UNREACHABLE, PYTHONDONTWRITEBYTECODE: "1",
};
delete env.NODE_OPTIONS;
delete env.ELECTRON_RUN_AS_NODE;
delete env.UR_E2E_SIGNED_IN;

// ---------------------------------------------------------------- small tools

const sha256 = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");

async function filesIn(folder) {
  const files = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) files.push(...(await filesIn(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

/** Runs one of the engine's command-line tools (`python -m <module> …`) from the backend folder. */
function engineTool(module, args) {
  const run = spawnSync(python, ["-m", module, ...args], { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, `${module} ${args.join(" ")} failed:\n${run.stdout}${run.stderr}`);
  return run.stdout;
}

/** What `desktop.ur_engine.inspect` reads from a file: format, width, height, bits, profile, ifd0, gps, xmp (and pixelsSha256). */
const inspect = (file, pixels = false) =>
  JSON.parse(engineTool("desktop.ur_engine.inspect", [file, ...(pixels ? ["--pixels"] : [])]).trim().split("\n").at(-1));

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
    console.error(`foundation: stopped by ${signal}`);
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
  await app.evaluate(({ dialog, ipcMain, shell }) => {
    // The Skin Mask saves the main process has answered, in order, so a check can wait on its own save's answer. The
    // handler is wrapped in Electron's own table of handle() functions; the run fails if that table is not there.
    globalThis.e2eSkinSaves = [];
    const handlers = ipcMain._invokeHandlers;
    const saveHandler = handlers?.get("retouch:saveSkinMask");
    if (typeof saveHandler !== "function") throw new Error("E2E: no saveSkinMask handler to wrap");
    handlers.set("retouch:saveSkinMask", async (...args) => {
      const answer = await saveHandler(...args);
      globalThis.e2eSkinSaves.push(answer);
      return answer;
    });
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

/** The next Save dialog, and only that one, answers with this path; a held one only after `letSaveGo`. */
const answerSaveDialog = (run, filePath, held = false) => run.app.evaluate((_modules, answer) => {
  globalThis.e2eSaveAnswer = answer;
}, { filePath, held });
const letSaveGo = (run) => run.app.evaluate(() => globalThis.e2eLetSaveGo());
/** The Save dialogs shown so far: { title, defaultPath, filters }. */
const saveDialogs = (run) => run.app.evaluate(() => globalThis.e2eSaveDialogs);
/** The answers of the Skin Mask saves so far, as the main process gave them. */
const skinSavesAnswered = (run) => run.app.evaluate(() => globalThis.e2eSkinSaves);

/** The next question (message box), and only that one, is answered with this button. */
const answerMessageBox = (run, button) => run.app.evaluate((_modules, label) => {
  globalThis.e2eMessageAnswer = label;
}, button);

/** The questions shown so far: { title, message, detail, buttons }. */
const messageBoxes = (run) => run.app.evaluate(() => globalThis.e2eMessageBoxes);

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
const sessionTitle = (page, name) => page.getByRole("heading", { level: 1, name, exact: true });
const exportDialog = (page) => page.getByRole("dialog", { name: "Export" });
const lastImport = (page) => page.getByRole("region", { name: "Last import", exact: true });
const healCheck = (page) => page.getByRole("checkbox", { name: HEAL, exact: true });
const appState = (page) => page.evaluate(async () => {
  const result = await window.retouch.getState();
  return result.ok ? result.value : null;
});
const tiles = (page) => page.getByRole("option").evaluateAll((nodes) =>
  nodes.map((node) => ({ name: node.getAttribute("aria-label"), status: node.dataset.status })));
const queueItems = (page) => page.locator("[aria-label=\"Export queue\"] li.queue-item").evaluateAll((nodes) =>
  nodes.map((node) => ({ status: node.dataset.status, text: node.textContent })));
const loadedWidth = (image) => image.evaluate((img) => (img.complete ? img.naturalWidth : 0));

/** The portrait as the app has it now: its id and its stored settings. */
async function portraitNow(page) {
  const photo = (await appState(page)).current?.photos.find((one) => one.name === PORTRAIT);
  assert.ok(photo, "the portrait is in the open session");
  return photo;
}

/** A tool's status as the main process has it for the open photo. */
async function toolStatus(page, tool) {
  const tools = (await appState(page)).tools;
  return tools ? { photoId: tools.photoId, ...tools.tools[tool] } : null;
}
const healReady = (page, photoId) => poll("Heal to be ready", () => toolStatus(page, "heal"),
  (status) => status?.photoId === photoId && status.state === "ready", 5 * MINUTE, 500);

async function queueDone(page, count) {
  const finished = (items) => items.length === count && items.every((item) => ["done", "failed", "stopped"].includes(item.status));
  const items = await poll(`${count} finished exports`, () => queueItems(page), finished, 5 * MINUTE);
  assert.deepEqual(items.filter((item) => item.status !== "done"), [], "Not every export is done.");
}

async function exportOnce(page, count) {
  await button(page, "Export…").click();
  const dialog = exportDialog(page);
  await dialog.getByRole("radio", { name: "Web sRGB 2048 px", exact: true }).check();
  await dialog.getByRole("button", { name: "Export 1 photo", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await queueDone(page, count);
}

/** Opens the photos folder as a session and the portrait in the photo view. */
async function openPortrait(run) {
  const { page } = run;
  await answerOpenDialog(run, [photos]);
  await button(page, "Choose folder").click();
  await lastImport(page).getByRole("button", { name: /^Open session/ }).click();
  await sessionTitle(page, "photos").waitFor();
  await poll("the four photos ready", () => tiles(page), (seen) => seen.length === 4 && seen.every((one) => one.status === "ready"));
  await openFromSession(page);
}

async function openFromSession(page) {
  await tile(page, PORTRAIT).dblclick();
  await poll("the screen copy to load", () => loadedWidth(page.locator(".stage-image")), (width) => width > 0);
}

// ---------------------------------------------------------------- pixels

/** The pixels of the screen copy (`.stage-image`) or the After canvas (`.stage-after`) at their natural size. */
async function readShown(page, selector) {
  const got = await page.evaluate((query) => {
    const element = document.querySelector(query);
    const width = element instanceof HTMLImageElement ? element.naturalWidth : element.width;
    const height = element instanceof HTMLImageElement ? element.naturalHeight : element.height;
    const copy = document.createElement("canvas");
    copy.width = width;
    copy.height = height;
    const ctx = copy.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(element, 0, 0);
    const data = ctx.getImageData(0, 0, width, height).data;
    let text = "";
    for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode(...data.subarray(at, at + 0x8000));
    return { width, height, text: btoa(text) };
  }, selector);
  return { width: got.width, height: got.height, data: Buffer.from(got.text, "base64") };
}
const canvasHidden = (page) => page.locator(".stage-after").evaluate((canvas) => getComputedStyle(canvas).visibility === "hidden");

/** How two pictures of one size differ: the pixels off by more than LEVEL, where they are and how far the largest is. */
function compare(a, b, box = null, grow = 2) {
  assert.deepEqual([a.width, a.height], [b.width, b.height], "the pictures have one size");
  let count = 0;
  let outside = 0;
  let largest = 0;
  const found = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const at = (y * a.width + x) * 4;
      const d = Math.max(Math.abs(a.data[at] - b.data[at]), Math.abs(a.data[at + 1] - b.data[at + 1]), Math.abs(a.data[at + 2] - b.data[at + 2]));
      largest = Math.max(largest, d);
      if (d <= LEVEL) continue;
      count += 1;
      found.x0 = Math.min(found.x0, x); found.y0 = Math.min(found.y0, y); found.x1 = Math.max(found.x1, x); found.y1 = Math.max(found.y1, y);
      if (box && (x < box.x0 - grow || x > box.x1 + grow || y < box.y0 - grow || y > box.y1 + grow)) outside += 1;
    }
  }
  return { count, outside, largest, found };
}

/** The largest difference in the four 16 × 16 corner patches (the picture's four corners). */
function cornerDifference(a, b) {
  assert.deepEqual([a.width, a.height], [b.width, b.height], "the pictures have one size");
  let largest = 0;
  for (const [x0, y0] of [[0, 0], [a.width - 16, 0], [0, a.height - 16], [a.width - 16, a.height - 16]]) {
    for (let y = y0; y < y0 + 16; y += 1) {
      for (let x = x0; x < x0 + 16; x += 1) {
        const at = (y * a.width + x) * 4;
        for (let c = 0; c < 3; c += 1) largest = Math.max(largest, Math.abs(a.data[at + c] - b.data[at + c]));
      }
    }
  }
  return largest;
}

/**
 * The box of the Heal tool's change: the pixels that are not zero in the alpha of change-heal and in change-even (float16,
 * little-endian, h × w × c, in `<user data>/photo-cache/<photo id>/retouch/`).
 */
async function changeBox(photoId) {
  const folder = join(userData, "photo-cache", photoId, "retouch");
  const box = { x0: Infinity, y0: Infinity, x1: -1, y1: -1, pixels: 0 };
  for (const [name, wanted] of [["heal", [3]], ["even", [0, 1, 2]]]) {
    const meta = JSON.parse(await readFile(join(folder, `change-${name}.json`), "utf8"));
    const bytes = await readFile(join(folder, `change-${name}.f16`));
    const bits = new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    const { width, height, channels } = meta;
    assert.equal(bits.length, width * height * channels, `change-${name}.f16 has h × w × c values`);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (!wanted.some((c) => (bits[(y * width + x) * channels + c] & 0x7fff) !== 0)) continue;
        box.pixels += 1;
        box.x0 = Math.min(box.x0, x); box.y0 = Math.min(box.y0, y); box.x1 = Math.max(box.x1, x); box.y1 = Math.max(box.y1, y);
      }
    }
  }
  assert.ok(box.pixels > 0, "the Heal tool wrote a change");
  return box;
}

/** The two exports as the engine's Python reads them: their size, the pixels that differ and the corners' largest difference. */
function compareExports(first, second) {
  const code = [
    "import sys, json", "import numpy as np", "from PIL import Image",
    "a = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(int)",
    "b = np.asarray(Image.open(sys.argv[2]).convert('RGB')).astype(int)",
    "assert a.shape == b.shape, (a.shape, b.shape)",
    "d = np.abs(a - b).max(axis=2)",
    "print(json.dumps({'size': [d.shape[1], d.shape[0]], 'differ': int((d > 1).sum()),"
    + " 'corners': [int(c.max()) for c in (d[:16, :16], d[:16, -16:], d[-16:, :16], d[-16:, -16:])]}))",
  ].join("\n");
  const run = spawnSync(python, ["-I", "-c", code, first, second], { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
  assert.equal(run.status, 0, `comparing the exports failed:\n${run.stdout}${run.stderr}`);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}

/**
 * Waits until the After view shows the change: the canvas is shown, it differs from the screen copy in at least 1000
 * pixels, every one of them inside the box, and the four corners equal the screen copy. Returns the canvas's pixels.
 */
async function afterShowsChange(page, screen, box) {
  const seen = await poll("the After view to show the change", async () => {
    if (await canvasHidden(page)) return null;
    const canvas = await readShown(page, ".stage-after");
    return { canvas, same: compare(canvas, screen, box) };
  }, (value) => value !== null && value.same.count >= 1000, MINUTE, 500);
  assert.equal(seen.same.outside, 0, `pixels differ outside the face box ${JSON.stringify(box)}: ${JSON.stringify(seen.same)}`);
  const corners = cornerDifference(seen.canvas, screen);
  assert.ok(corners <= LEVEL, `the corners differ from the screen copy by ${corners}`);
  return { canvas: seen.canvas, same: seen.same, corners };
}

// ---------------------------------------------------------------- Skin Mask

const SKIN_DEFAULTS = { coverage: "all", sensitivity: 75, edgeRefine: true };
/** How far a pixel of the view may be from the formula (two roundings), in levels. */
const VIEW_LEVELS = 2;
/** A pixel of the mask that is firmly skin, or firmly not. */
const WHITE = 0.95 * 255;
const BLACK = 0.05 * 255;
/**
 * Clear areas of the sample portrait, as [x, y] in its pixels: well inside the skin, or well off it. Checks look at the
 * 17 × 17 pixels around each, never at the mask's edges, which may move when the engine gets better.
 */
const FACE_SKIN = { cheek: [500, 540], nose: [640, 470], forehead: [580, 310] };
const BODY_SKIN = { neck: [520, 800], chest: [760, 1080] };
const NOT_SKIN = { background: [60, 60], garment: [300, 1150], hair: [330, 300], "left eye": [520, 441], "right eye": [690, 418], lips: [660, 612] };
/** The box around the lips: [x0, y0, x1, y1]. */
const LIPS = [585, 565, 730, 645];

/** The mirrored portrait and the flat grey picture, made by the engine's Python. */
function makeSkinPhotos() {
  const code = "import sys; from PIL import Image, ImageOps; ImageOps.mirror(Image.open(sys.argv[1]).convert('RGB')).save(sys.argv[2]);"
    + " Image.new('RGB', (1200, 900), (128, 128, 128)).save(sys.argv[3])";
  const made = spawnSync(python, ["-I", "-c", code, portraitFile, join(photos, MIRROR), join(photos, FLAT)],
    { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: MINUTE });
  assert.equal(made.status, 0, `making the photos for Skin Mask failed:\n${made.stdout}${made.stderr}`);
}

const skinRow = (page) => page.getByRole("group", { name: SKIN, exact: true });
const skinButton = (page) => page.getByRole("button", { name: SKIN, exact: true });
const saveMask = (page) => button(page, "Save mask…");
const sensitivity = (page) => skinRow(page).getByRole("slider", { name: "Sensitivity", exact: true });
const lineNow = async (page) => (await skinRow(page).locator(".tool-state").innerText()).trim();
const skinState = (page) => skinRow(page).getAttribute("data-skin");
const maskSettings = async (page) => (await portraitNow(page)).skinMask;

const skinIs = (page, state, timeout = 2 * MINUTE) => poll(`Skin Mask to be ${state}`, () => skinState(page), (seen) => seen === state, timeout, 20);
/** Waits until the canvas shows this skin view: the look, the score channel and the sensitivity. */
const viewIs = (page, view) => poll(`the skin view “${view}”`,
  async () => ((await canvasHidden(page)) ? "hidden" : page.locator(".stage-after").getAttribute("data-skin")), (seen) => seen === view, 30 * SECOND, 20);
/** Sets Sensitivity with the keyboard; every step is saved with the photo. */
async function setSensitivity(page, value) {
  await sensitivity(page).focus();
  await page.keyboard.press("Home");
  for (let ten = 0; ten < Math.floor(value / 10); ten += 1) await page.keyboard.press("PageUp");
  for (let one = 0; one < value % 10; one += 1) await page.keyboard.press("ArrowRight");
}
async function showPhoto(page, name) {
  await tile(page, name).click();
  await poll(`the screen copy of ${name}`, () => page.evaluate((wanted) => {
    const img = document.querySelector(".stage-image");
    return img?.getAttribute("alt") === wanted && img.complete && img.naturalWidth > 0;
  }, name), Boolean, MINUTE, 20);
}

/** Keeps every text the section's status line has from now on, however short it stays (`linesSeen`). */
const recordLines = (page) => page.evaluate((name) => {
  const line = document.querySelector(`[role=group][aria-label="${name}"] .tool-state`);
  globalThis.e2eLineWatch?.disconnect();
  const seen = [line.textContent];
  globalThis.e2eLines = seen;
  globalThis.e2eLineWatch = new MutationObserver(() => { if (line.textContent !== seen.at(-1)) seen.push(line.textContent); });
  globalThis.e2eLineWatch.observe(line, { childList: true, subtree: true, characterData: true });
}, SKIN);
const linesSeen = (page) => page.evaluate(() => globalThis.e2eLines);

/** The skin maps the engine wrote for a photo, with the app's own formulas: what its view must look like. */
async function skinMaps(photoId) {
  const { halfToFloat } = await import(new URL("../src/shared/retouch-formula.ts", import.meta.url).href);
  const { skinChannel, skinMaskValue, skinViewPixel } = await import(new URL("../src/shared/skin-mask.ts", import.meta.url).href);
  const read = async (name) => {
    const path = join(userData, "photo-cache", photoId, "retouch", `skin-${name}`);
    const bytes = await readFile(`${path}.f16`);
    return { ...JSON.parse(await readFile(`${path}.json`, "utf8")), values: halfToFloat(new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))) };
  };
  const [score, cut] = [await read("skinScore"), await read("skinCut")];
  const { width, height } = score;
  assert.deepEqual([score.channels, cut.channels, cut.width, cut.height], [4, 1, width, height], "the two maps belong together");
  /** The mask value (0..1) of pixel p; `uncut` leaves the cut out. */
  const valueAt = (p, settings, uncut = false) => skinMaskValue(score.values[p * 4 + skinChannel(settings)], uncut ? 0 : cut.values[p], settings.sensitivity);
  /** The whole view over the unedited `screen` copy. */
  const view = (screen, settings, look) => {
    assert.deepEqual([screen.width, screen.height], [width, height], "the maps have the screen copy's size");
    const data = new Uint8ClampedArray(width * height * 4);
    for (let p = 0; p < width * height; p += 1) {
      const base = [screen.data[p * 4] / 255, screen.data[p * 4 + 1] / 255, screen.data[p * 4 + 2] / 255];
      const pixel = skinViewPixel(base, valueAt(p, settings), look);
      for (let c = 0; c < 3; c += 1) data[p * 4 + c] = pixel[c] * 255;
    }
    return { width, height, data };
  };
  return { width, height, valueAt, view, cutAt: (p) => cut.values[p] };
}

/** The largest difference between two pictures, in levels. */
const largestDifference = (a, b) => compare(a, b).largest;
/** Reads the canvas and checks that it is what the maps, the settings and the look give, everywhere. */
async function viewMatches(page, maps, screen, settings, look) {
  const canvas = await readShown(page, ".stage-after");
  const largest = largestDifference(canvas, maps.view(screen, settings, look));
  assert.ok(largest <= VIEW_LEVELS, `the ${look} of ${JSON.stringify(settings)} is up to ${largest} levels from the formula`);
  return { canvas, largest };
}

/** The smallest and largest level in the 17 × 17 pixels around a point. */
function around(picture, [x, y]) {
  const found = { min: 255, max: 0 };
  for (let v = y - 8; v <= y + 8; v += 1) {
    for (let u = x - 8; u <= x + 8; u += 1) {
      const level = picture.data[(v * picture.width + u) * 4];
      found.min = Math.min(found.min, level);
      found.max = Math.max(found.max, level);
    }
  }
  return found;
}
function areasAre(picture, areas, white, what) {
  for (const [name, at] of Object.entries(areas)) {
    const { min, max } = around(picture, at);
    assert.ok(white ? min >= WHITE : max <= BLACK, `${what}: the ${name} is ${white ? "white" : "black"} (levels ${min} to ${max})`);
  }
}
/**
 * Where the maps cut (cut ≥ 0.99), the mask is black at any setting: the pixels of the 17 × 17 around each point that are
 * cut, and only those, must be black. Returns how many each area has; every area must have some.
 */
function cutAreasBlack(picture, maps, areas, what) {
  const counts = {};
  for (const [name, [x, y]] of Object.entries(areas)) {
    let count = 0;
    let max = 0;
    for (let v = y - 8; v <= y + 8; v += 1) {
      for (let u = x - 8; u <= x + 8; u += 1) {
        const p = v * maps.width + u;
        if (maps.cutAt(p) < 0.99) continue;
        count += 1;
        max = Math.max(max, picture.data[p * 4]);
      }
    }
    assert.ok(count > 0, `${what}: the maps cut some of the ${name}`);
    assert.ok(max <= BLACK, `${what}: the ${count} cut pixels of the ${name} are black (up to level ${max})`);
    counts[name] = count;
  }
  return counts;
}
/** How much of the face box's centre (20% of its width and height) is white. */
function centreWhite(picture, box) {
  const [w, h] = [box.x1 - box.x0 + 1, box.y1 - box.y0 + 1];
  let white = 0;
  let count = 0;
  for (let y = Math.round(box.y0 + 0.4 * h); y < Math.round(box.y0 + 0.6 * h); y += 1) {
    for (let x = Math.round(box.x0 + 0.4 * w); x < Math.round(box.x0 + 0.6 * w); x += 1) {
      count += 1;
      if (picture.data[(y * picture.width + x) * 4] >= WHITE) white += 1;
    }
  }
  return white / count;
}

/** A saved mask: its size, bits and colour type from its header (0: grey), and its pixels as the engine's Python reads them. */
async function readMask(file) {
  const head = await readFile(file);
  assert.equal(head.subarray(0, 8).toString("latin1"), "\x89PNG\r\n\x1a\n", `${basename(file)} is a PNG`);
  const raw = join(runDir, "mask.raw");
  const code = "import sys; import numpy as np; from PIL import Image; a = np.asarray(Image.open(sys.argv[1]));"
    + " assert a.ndim == 2 and a.dtype == np.uint8, (a.shape, a.dtype); a.tofile(sys.argv[2])";
  const read = spawnSync(python, ["-I", "-c", code, file, raw], { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: MINUTE });
  assert.equal(read.status, 0, `reading ${basename(file)} failed:\n${read.stdout}${read.stderr}`);
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20), bits: head[24], colour: head[25], grey: await readFile(raw) };
}
/** The mean difference, in levels, of a saved mask and a picture of the same size. */
function meanDifference(mask, picture) {
  assert.deepEqual([mask.width, mask.height], [picture.width, picture.height], "the mask has the picture's size");
  let sum = 0;
  for (let p = 0; p < mask.grey.length; p += 1) sum += Math.abs(mask.grey[p] - picture.data[p * 4]);
  return sum / mask.grey.length;
}
/** Clicks Save mask… and waits for the end of the save; the status line's texts on the way, and the time. */
async function saveOnce(page) {
  await recordLines(page);
  const started = Date.now();
  await saveMask(page).evaluate((element) => element.click()); // also while the mouse holds a slider
  await poll("the save to end", () => linesSeen(page), (lines) => lines.length > 1 && !["", "Saving mask…"].includes(lines.at(-1)), 2 * MINUTE, 20);
  return { lines: await linesSeen(page), ms: Date.now() - started };
}
/** Exports the open photo once more and returns the new file. */
async function exportAgain(page) {
  const before = await readdir(photos);
  await exportOnce(page, (await queueItems(page)).length + 1);
  const made = (await readdir(photos)).filter((name) => !before.includes(name));
  assert.equal(made.length, 1, `one new export: ${made}`);
  return join(photos, made[0]);
}

/**
 * Looks at every frame from now on (until `framesSeen`): while the photo `name` has the skin view on, each probe
 * [x, y, white] must be white or black as given. A mask of another photo would show there, if only for one frame.
 */
const watchFrames = (page, name, probes) => page.evaluate(({ name: wanted, probes: points }) => {
  const seen = { frames: 0, drawn: 0, wrong: 0 };
  globalThis.e2eFrames = seen;
  const pixel = new Uint8Array(4);
  const look = () => {
    if (globalThis.e2eFrames !== seen) return;
    seen.frames += 1;
    const canvas = document.querySelector(".stage-after");
    const shown = document.querySelector(".stage-image")?.getAttribute("alt") === wanted;
    if (shown && canvas?.dataset.skin && getComputedStyle(canvas).visibility !== "hidden") {
      const gl = canvas.getContext("webgl2");
      seen.drawn += 1;
      for (const [x, y, white] of points) {
        gl.readPixels(x, canvas.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        if (pixel[0] > 127 !== white) seen.wrong += 1;
      }
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}, { name, probes });
const framesSeen = (page) => page.evaluate(() => {
  const seen = globalThis.e2eFrames;
  globalThis.e2eFrames = null;
  return seen;
});
/** What the photo view shows: whether the canvas and the screen copy under it can be seen. */
const layers = (page) => page.evaluate(() => ({
  canvas: getComputedStyle(document.querySelector(".stage-after")).visibility !== "hidden",
  photo: Number(getComputedStyle(document.querySelector(".stage-image")).opacity) === 1,
}));

// ---------------------------------------------------------------- the run

let check = 0;
/** For testing the clean-up only: UR_E2E_FAIL_AFTER=<n> makes the run fail right after check n. */
const failAfter = process.env.UR_E2E_FAIL_AFTER ? Number(process.env.UR_E2E_FAIL_AFTER) : null;
const passed = (what) => {
  console.log(`tools check ${check} passed: ${what}`);
  if (check === failAfter) throw new Error(`Forced failure after check ${check} (UR_E2E_FAIL_AFTER).`);
};
const picture = (page, name) => page.screenshot({ path: join(runDir, `screen-${name}.png`) });

for (const file of LICENCE_FILES) {
  assert.ok((await stat(join(signedIn, file)).catch(() => null))?.isFile(), `UR_E2E_SIGNED_IN has no ${file}: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data`);
}
await mkdir(base, { recursive: true });
await mkdir(runDir); // fails when the folder is already there: a run never reuses one
await mkdir(userData);
for (const file of LICENCE_FILES) await copyFile(join(signedIn, file), join(userData, file));
await mkdir(photos);
await copyFile(portraitSource, portraitFile);
console.log(engineTool("desktop.ur_engine.make_samples", [samples]).trim());
await copyFile(join(samples, OTHER), join(photos, OTHER));
makeSkinPhotos();
await mkdir(masks);
const originals = new Map();
for (const file of [PORTRAIT, OTHER, MIRROR, FLAT].map((name) => join(photos, name))) originals.set(file, createHash("sha256").update(await readFile(file)).digest("hex"));

let run = null;
try {
  run = await launch();
  let { page } = run;
  // Preflight: the copied licence holds here.
  const account = await poll("the copied licence", async () => (await appState(page))?.account.state, (state) => state === "ok" || state === "expiring", 15 * SECOND)
    .catch((error) => assert.fail(`the copied licence isn’t valid here: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data (${error.message})`));
  console.log(`licence: ${account}`);
  await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });
  await openPortrait(run);
  const portrait = await portraitNow(page);
  const screen = await readShown(page, ".stage-image");
  const mode = await page.locator(".stage-after").getAttribute("data-mode");
  assert.equal(mode, "webgl2", `The After view runs in "${mode}", not WebGL2: this run must show the WebGL2 path.`);
  console.log(`After view mode: ${mode}; screen copy ${screen.width} × ${screen.height}`);

  // 1: the photo is open and nothing is drawn yet.
  check = 1;
  assert.equal(await canvasHidden(page), true, "the After canvas is hidden while no tool is on");
  assert.equal(portrait.retouch.heal.on, false, "Heal starts off");
  passed(`the sample portrait is open (${screen.width} × ${screen.height}); no tool is on, the screen copy shows`);

  // 2: Heal on, ready, and the picture changes only inside the face.
  check = 2;
  // Even tone starts at 0 and the sample portrait has no spots: at 50 Heal changes the picture. Set before Heal is on, so
  // Heal on is the last Undo step.
  const healRow = page.getByRole("group", { name: HEAL, exact: true });
  await healRow.getByRole("button", { name: HEAL, exact: true }).click();
  assert.equal(portrait.retouch.heal.evenTone, 0, "Even tone starts at 0");
  await healRow.getByRole("slider", { name: "Even tone", exact: true }).focus();
  for (let press = 0; press < 5; press += 1) await page.keyboard.press("PageUp");
  await poll("Even tone to be 50", async () => (await portraitNow(page)).retouch.heal.evenTone === 50);
  await healCheck(page).click();
  const heal = await healReady(page, portrait.id);
  assert.equal(heal.facts.spots, 0, `the sample portrait has no spots: ${JSON.stringify(heal.facts)}`);
  await page.getByText(NO_SPOTS, { exact: true }).waitFor({ timeout: 10 * SECOND });
  const box = await changeBox(portrait.id);
  const after = await afterShowsChange(page, screen, box);
  await picture(page, "2-heal");
  passed(`Heal ready (${NO_SPOTS}); ${after.same.count} pixels differ (largest ${after.same.largest} levels), all inside the face box `
    + `[${box.x0}, ${box.y0}] to [${box.x1}, ${box.y1}] (+2 px; ${box.pixels} change pixels), at [${after.same.found.x0}, ${after.same.found.y0}] to `
    + `[${after.same.found.x1}, ${after.same.found.y1}]; the four 16 × 16 corners differ by ${after.corners} (largest)`);

  // The photo switch: another photo shows its own screen copy, and the portrait's change comes back.
  await tile(page, OTHER).click();
  await poll("the other photo's screen copy", () => page.evaluate((name) => {
    const img = document.querySelector(".stage-image");
    return img?.getAttribute("alt") === name && img.complete && img.naturalWidth > 0;
  }, OTHER));
  await sleep(2 * SECOND); // time for a late change of the portrait to arrive, had it not been dropped
  const otherScreen = await readShown(page, ".stage-image");
  if (await canvasHidden(page)) {
    assert.ok(otherScreen.width > 0, "the other photo shows its screen copy");
  } else {
    const drawn = compare(await readShown(page, ".stage-after"), otherScreen);
    assert.equal(drawn.count, 0, `the canvas draws a change on the other photo: ${JSON.stringify(drawn)}`);
  }
  assert.notDeepEqual([otherScreen.width, otherScreen.height], [screen.width, screen.height], "the other photo has its own picture");
  await tile(page, PORTRAIT).click();
  await poll("the portrait's screen copy", () => page.evaluate((name) => {
    const img = document.querySelector(".stage-image");
    return img?.getAttribute("alt") === name && img.complete && img.naturalWidth > 0;
  }, PORTRAIT));
  const back = await afterShowsChange(page, screen, box);
  assert.equal(compare(back.canvas, after.canvas).count, 0, "the portrait's change is the same as before the switch");
  passed(`moving to ${OTHER} shows its own screen copy with no change drawn, and moving back shows the portrait's change again `
    + `(${back.same.count} pixels differ from the screen copy)`);

  // 3: Before, and Space held.
  check = 3;
  await button(page, "Before").click();
  await poll("the canvas to hide in Before", () => canvasHidden(page));
  await page.locator(".stage-label").filter({ hasText: "Before" }).waitFor();
  assert.equal(compare(await readShown(page, ".stage-image"), screen).count, 0, "Before shows the screen copy");
  await button(page, "After").click();
  await poll("the canvas to show in After", async () => !(await canvasHidden(page)));
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.down(" ");
  await poll("the canvas to hide while Space is held", () => canvasHidden(page));
  assert.equal(compare(await readShown(page, ".stage-image"), screen).count, 0, "Space shows the screen copy");
  await page.keyboard.up(" ");
  await poll("the canvas to show after Space is released", async () => !(await canvasHidden(page)));
  passed("Before shows the screen copy (the canvas is hidden, the label shows); Space held does the same and After comes back on release");

  // 4: Undo and Redo.
  check = 4;
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("ControlOrMeta+z");
  await poll("Undo to switch Heal off", async () => (await portraitNow(page)).retouch.heal.on === false);
  await poll("the canvas to hide after Undo", () => canvasHidden(page));
  assert.equal(compare(await readShown(page, ".stage-image"), screen).count, 0, "Undo gives the previous picture");
  await page.keyboard.press("ControlOrMeta+y");
  await poll("Redo to switch Heal on", async () => (await portraitNow(page)).retouch.heal.on === true);
  await healReady(page, portrait.id);
  const redone = await afterShowsChange(page, screen, box);
  assert.equal(compare(redone.canvas, after.canvas).count, 0, "Redo gives the change back");
  passed(`Ctrl+Z gave the screen copy (Heal off); Ctrl+Y gave the change back (${redone.same.count} pixels, the same as before)`);

  // 5: a restart keeps the settings, and the tool prepares again.
  check = 5;
  await quit(run);
  run = null;
  run = await launch();
  page = run.page;
  await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });
  await page.getByRole("listitem").filter({ hasText: "photos" }).first().getByRole("button", { name: "Open", exact: true }).click();
  await sessionTitle(page, "photos").waitFor();
  await openFromSession(page);
  const kept = await portraitNow(page);
  assert.equal(kept.id, portrait.id, "the portrait is the same photo");
  assert.equal(kept.retouch.heal.on, true, "the saved settings have Heal on");
  assert.equal(await healCheck(page).isChecked(), true, "the checkbox shows Heal on");
  await healReady(page, kept.id);
  const restarted = await afterShowsChange(page, await readShown(page, ".stage-image"), box);
  assert.equal(compare(restarted.canvas, after.canvas).count, 0, "the change is the same after the restart");
  passed(`after a restart Heal is still on, ready again, and shows the same change (${restarted.same.count} pixels)`);

  // 6: the export uses the tool.
  check = 6;
  await exportOnce(page, 1);
  await healCheck(page).click();
  await poll("Heal to be saved off", async () => (await portraitNow(page)).retouch.heal.on === false);
  await exportOnce(page, 2);
  const withHeal = join(photos, "portrait_Web.jpg");
  const withoutHeal = join(photos, "portrait_Web-2.jpg");
  await stat(withHeal);
  await stat(withoutHeal);
  const exported = compareExports(withHeal, withoutHeal);
  assert.ok(exported.differ > 0, `the two exports differ: ${JSON.stringify(exported)}`);
  assert.ok(Math.max(...exported.corners) <= LEVEL, `the exports' corners are the same: ${JSON.stringify(exported)}`);
  passed(`export with Heal on and with Heal off: ${exported.size[0]} × ${exported.size[1]}, ${exported.differ} pixels differ, `
    + `the four 16 × 16 corners differ by ${Math.max(...exported.corners)} (largest)`);

  // 7: the cost of a slider move. Logged only.
  check = 7;
  await healCheck(page).click();
  await healReady(page, portrait.id);
  await afterShowsChange(page, screen, box);
  await page.getByRole("group", { name: HEAL, exact: true }).getByRole("slider", { name: "Amount", exact: true }).focus();
  const drawn = [];
  let size = null;
  for (let press = 0; press < 20; press += 1) {
    await page.keyboard.press("ArrowRight");
    const seen = await page.locator(".stage-after").evaluate((canvas) => new Promise((done) => {
      requestAnimationFrame(() => requestAnimationFrame(() => done({ ms: Number(canvas.dataset.drawMs), width: canvas.width, height: canvas.height })));
    }));
    drawn.push(seen.ms);
    size = seen;
  }
  assert.ok(drawn.every(Number.isFinite), `every draw was timed: ${drawn}`);
  const sorted = [...drawn].sort((a, b) => a - b);
  const median = (sorted[9] + sorted[10]) / 2;
  passed(`20 Amount steps on a ${size.width} × ${size.height} canvas (${mode}): draw call median ${median.toFixed(2)} ms, largest `
    + `${sorted[19].toFixed(2)} ms (the call only, not the graphics card); all: ${drawn.map((ms) => ms.toFixed(2)).join(" ")}`);
  if (mode === "webgl2") {
    // The same draw 20 more times on the app's own context, each waited for: reading one pixel back finishes it.
    const waited = await page.locator(".stage-after").evaluate((canvas) => {
      const gl = canvas.getContext("webgl2");
      if (!gl) return null;
      const pixel = new Uint8Array(4);
      const times = [];
      for (let round = 0; round < 20; round += 1) {
        const started = performance.now();
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        times.push(performance.now() - started);
      }
      return times;
    });
    assert.ok(waited && waited.every(Number.isFinite), `every finished draw was timed: ${waited}`);
    const finished = [...waited].sort((a, b) => a - b);
    passed(`the same draw finished by the graphics card (one pixel read back): median ${((finished[9] + finished[10]) / 2).toFixed(2)} ms, `
      + `largest ${finished[19].toFixed(2)} ms; all: ${waited.map((ms) => ms.toFixed(2)).join(" ")}`);
  }

  // ---------------- Skin Mask. Heal stays on: the view must show the unedited photo all the same.
  const exportedBefore = await exportAgain(page);

  // 8: the section opens and finds the skin.
  check = 8;
  const plain = await readShown(page, ".stage-after");
  await button(page, "Show changes").click();
  await poll("Show changes to tint the photo", async () => compare(await readShown(page, ".stage-after"), plain).count, (count) => count > 1000, MINUTE);
  const tinted = await readShown(page, ".stage-after");
  await button(page, "Before").click();
  await poll("the canvas to hide in Before", () => canvasHidden(page));
  await recordLines(page);
  let started = Date.now();
  await skinButton(page).click();
  await skinIs(page, "ready");
  await viewIs(page, "overlay 3 75");
  const firstMs = Date.now() - started;
  assert.deepEqual(await linesSeen(page), ["", "Finding skin…", ""], "the status line while the skin is found");
  assert.deepEqual(await maskSettings(page), SKIN_DEFAULTS, "the photo starts with the defaults");
  assert.equal(await saveMask(page).isEnabled(), true, "Save mask… can be used");
  for (const name of ["Before", "After", "Show changes"]) assert.equal(await button(page, name).count(), 0, `${name} makes room for Overlay and Mask`);
  assert.equal(await button(page, "Overlay").getAttribute("aria-pressed"), "true", "the view starts with Overlay");
  await picture(page, "8-skin-overlay");
  passed(`Skin Mask found the skin (“Finding skin…”, then ready): the overlay showed ${firstMs} ms after the click`);

  // 9: closing brings back what was there; opening again is quick.
  check = 9;
  await skinButton(page).click();
  await page.locator(".stage-label").filter({ hasText: "Before" }).waitFor();
  assert.equal(await button(page, "Before").getAttribute("aria-pressed"), "true", "Before is still chosen");
  assert.equal(await button(page, "Show changes").getAttribute("aria-pressed"), "true", "Show changes is still on");
  assert.equal(await button(page, "Overlay").count(), 0, "Overlay and Mask are gone");
  assert.deepEqual(await layers(page), { canvas: false, photo: true }, "Before shows the screen copy alone");
  await button(page, "After").click();
  await poll("the canvas to show in After", async () => !(await canvasHidden(page)));
  const tintedAgain = compare(await readShown(page, ".stage-after"), tinted);
  assert.equal(tintedAgain.count, 0, `After with Show changes is as it was: ${JSON.stringify(tintedAgain)}`);
  await button(page, "Before").click();
  started = Date.now();
  await skinButton(page).click();
  await viewIs(page, "overlay 3 75");
  const againMs = Date.now() - started;
  passed(`closing gave Before, its label and Show changes back, and After had the same pixels as before; opening again took ${againMs} ms`);

  // 10: Mask and Overlay, against the maps the engine wrote and in clear areas.
  check = 10;
  assert.deepEqual([screen.width, screen.height], [1050, 1312], "the sample portrait has changed: choose its clear areas again");
  const maps = await skinMaps(portrait.id);
  const overlay = await viewMatches(page, maps, screen, SKIN_DEFAULTS, "overlay");
  await button(page, "Mask").click();
  await viewIs(page, "mask 3 75");
  const mask = await viewMatches(page, maps, screen, SKIN_DEFAULTS, "mask");
  await picture(page, "10-skin-mask");
  areasAre(mask.canvas, { ...FACE_SKIN, ...BODY_SKIN }, true, "Mask, All skin");
  areasAre(mask.canvas, NOT_SKIN, false, "Mask, All skin");
  const levels = { white: 0, black: 0 };
  for (let at = 0; at < mask.canvas.data.length; at += 4) {
    const [level, green, blue] = mask.canvas.data.subarray(at, at + 3);
    assert.ok(level === green && level === blue, `the mask is grey at pixel ${at / 4}`);
    const redness = (overlay.canvas.data[at] - overlay.canvas.data[at + 1]) / 255;
    if (level === 255) {
      levels.white += 1;
      assert.ok(Math.abs(redness) < 0.03, `skin is grey in the overlay (pixel ${at / 4}: r − g = ${redness})`);
    } else if (level === 0) {
      levels.black += 1;
      assert.ok(redness > 0.3, `the rest is red in the overlay (pixel ${at / 4}: r − g = ${redness})`);
    }
  }
  assert.ok(levels.white > 10_000 && levels.black > 10_000, `the mask has white and black: ${JSON.stringify(levels)}`);
  const centre = centreWhite(mask.canvas, box);
  assert.ok(centre >= 0.5, `the middle of the face is at least half white: ${centre}`);
  passed(`Mask and Overlay are what the maps give (largest difference ${mask.largest} and ${overlay.largest} levels), over the unedited photo; `
    + `${levels.white} white pixels are grey in the overlay, ${levels.black} black ones red; the centre 20% of the face box is ${(centre * 100).toFixed(1)}% white`);

  // 11: where the maps cut eyes and lips, they stay black also when everything else is let in; at 75 Face only leaves the
  // body out.
  check = 11;
  await skinRow(page).getByRole("switch", { name: "Edge refine", exact: true }).click();
  await setSensitivity(page, 100);
  await viewIs(page, "mask 1 100");
  const loose = { coverage: "all", sensitivity: 100, edgeRefine: false };
  const open = await viewMatches(page, maps, screen, loose, "mask");
  let cut = 0;
  let white = 0;
  for (let y = LIPS[1]; y < LIPS[3]; y += 1) {
    for (let x = LIPS[0]; x < LIPS[2]; x += 1) {
      const p = y * maps.width + x;
      if (maps.cutAt(p) < 0.99 || maps.valueAt(p, loose, true) < 0.95) continue;
      cut += 1; // skin by its score, and cut out
      if (open.canvas.data[p * 4] > BLACK) white += 1;
    }
  }
  assert.ok(cut >= 100, `the lips score as skin, so only the cut keeps them out: ${cut} pixels`);
  assert.equal(white, 0, `of ${cut} lip pixels that score as skin and are cut, all are black`);
  const eyesAndLips = { "left eye": NOT_SKIN["left eye"], "right eye": NOT_SKIN["right eye"], lips: NOT_SKIN.lips };
  const cutParts = cutAreasBlack(open.canvas, maps, eyesAndLips, "Mask, Sensitivity 100");
  await skinRow(page).getByRole("combobox", { name: "Coverage", exact: true }).selectOption({ label: "Face only" });
  await viewIs(page, "mask 0 100");
  const faceOnly = await viewMatches(page, maps, screen, { ...loose, coverage: "face" }, "mask");
  areasAre(faceOnly.canvas, FACE_SKIN, true, "Mask, Face only");
  await skinRow(page).getByRole("switch", { name: "Edge refine", exact: true }).click();
  await setSensitivity(page, 75);
  await viewIs(page, "mask 2 75");
  const faceRefined = await viewMatches(page, maps, screen, { ...SKIN_DEFAULTS, coverage: "face" }, "mask");
  areasAre(faceRefined.canvas, FACE_SKIN, true, "Mask, Face only, refined");
  areasAre(faceRefined.canvas, { ...BODY_SKIN, ...NOT_SKIN }, false, "Mask, Face only, refined");
  await skinRow(page).getByRole("combobox", { name: "Coverage", exact: true }).selectOption({ label: "All skin" });
  await viewIs(page, "mask 3 75");
  const largestOfAll = Math.max(open.largest, faceOnly.largest, faceRefined.largest, mask.largest);
  passed(`eyes and lips stay black at Sensitivity 100 where the maps cut them (${JSON.stringify(cutParts)} cut pixels; ${cut} lip pixels `
    + `score as skin, 0 of them white); at 75 Face only leaves the ${Object.keys(BODY_SKIN).join(" and ")} black that All skin has white; `
    + `all four score channels are what the maps give (largest difference ${largestOfAll} levels)`);

  // 12: Sensitivity 0 finds nothing.
  check = 12;
  await setSensitivity(page, 0);
  await viewIs(page, "mask 3 0");
  const nothing = await readShown(page, ".stage-after");
  assert.equal(centreWhite(nothing, box), 0, "the middle of the face is black at Sensitivity 0");
  areasAre(nothing, { ...FACE_SKIN, ...BODY_SKIN, ...NOT_SKIN }, false, "Mask, Sensitivity 0");
  await setSensitivity(page, 75);
  await viewIs(page, "mask 3 75");
  passed("at Sensitivity 0 the face and the body are black; at 75 the mask is back");

  // 13: the saved mask.
  check = 13;
  const savedFile = join(masks, "portrait_SkinMask.png");
  await answerSaveDialog(run, savedFile);
  const saved = await saveOnce(page);
  assert.deepEqual(saved.lines, ["", "Saving mask…", "Mask saved."], "the status line while the mask is saved");
  const asked = await saveDialogs(run);
  assert.deepEqual(asked, [{ title: "Save mask", defaultPath: join(photos, "portrait_SkinMask.png"), filters: [{ name: "PNG", extensions: ["png"] }] }]);
  assert.deepEqual(await readdir(masks), [basename(savedFile)], "the folder has the mask and no part file");
  const file = await readMask(savedFile);
  assert.deepEqual([file.width, file.height, file.bits, file.colour], [portrait.width, portrait.height, 8, 0], "the photo's size, 8 bits, grey");
  const fromScreen = meanDifference(file, mask.canvas);
  assert.ok(fromScreen <= 2, `the saved mask is the one on screen: ${fromScreen} levels apart (mean)`);
  const fromPhoto = meanDifference(file, screen);
  assert.ok(fromPhoto > 20, `the saved mask is not the photo: ${fromPhoto} levels apart (mean)`);
  passed(`“Saving mask…”, then “Mask saved.” after ${saved.ms} ms; ${basename(savedFile)} is ${file.width} × ${file.height}, 8-bit grey, `
    + `${fromScreen.toFixed(3)} levels from the mask on screen and ${fromPhoto.toFixed(1)} from the photo (mean); no part file`);

  // 14: a save in the middle of a drag takes the value on screen, which is not stored yet.
  check = 14;
  // The mouse can only reach the slider on screen: the panel may have scrolled it out of view.
  await sensitivity(page).scrollIntoViewIfNeeded();
  const track = await sensitivity(page).boundingBox();
  const along = (part) => [track.x + track.width * part, track.y + track.height / 2];
  await page.mouse.move(...along(0.75));
  await page.mouse.down();
  await page.mouse.move(...along(0.2), { steps: 8 });
  const dragged = Number(await sensitivity(page).inputValue());
  assert.ok(dragged > 5 && dragged < 40, `the drag reached ${dragged}`);
  await viewIs(page, `mask 3 ${dragged}`);
  assert.equal(await lineNow(page), "", "a move takes the last save's line away");
  const draggedView = await viewMatches(page, maps, screen, { ...SKIN_DEFAULTS, sensitivity: dragged }, "mask");
  const dragFile = join(masks, "drag.png");
  await answerSaveDialog(run, dragFile);
  assert.equal((await maskSettings(page)).sensitivity, 75, "the drag is not stored while the mouse is down");
  await saveOnce(page);
  const stored = (await maskSettings(page)).sensitivity;
  await page.mouse.up();
  await poll("the drag to be stored", () => maskSettings(page), (settings) => settings.sensitivity === dragged);
  assert.equal(stored, 75, "the drag was not stored when the mask was saved");
  const dragMask = await readMask(dragFile);
  const [toDrag, toStored] = [meanDifference(dragMask, draggedView.canvas), meanDifference(dragMask, mask.canvas)];
  assert.ok(toDrag <= 2 && toStored > 5,
    `the mask saved in the drag is the one on screen: ${toDrag} levels from it, ${toStored} from the stored settings' one`);
  passed(`a save in the middle of a drag from 75 to ${dragged} used ${dragged}: ${toDrag.toFixed(3)} levels from the mask on screen, `
    + `${toStored.toFixed(1)} from that of the stored 75`);
  await setSensitivity(page, 75);
  await viewIs(page, "mask 3 75");

  // 15: another photo is opened while the first one's skin is still being found.
  check = 15;
  const mirrored = portrait.width - 1 - BODY_SKIN.chest[0];
  const probes = [[...BODY_SKIN.chest, true], [mirrored, BODY_SKIN.chest[1], false]];
  const mirror = (await appState(page)).current.photos.find((one) => one.name === MIRROR);
  const mirrorMaps = join(userData, "photo-cache", mirror.id, "retouch", "skin-skinScore.json");
  const exists = (path) => stat(path).then(() => true, () => false);
  assert.equal(await exists(mirrorMaps), false, `the skin of ${MIRROR} has not been found before`);
  await tile(page, MIRROR).click();
  await skinIs(page, "finding", 10 * SECOND);
  // The engine has begun on it by now; then it finishes it, though nobody waits for the answer (checked below).
  await sleep(300);
  assert.equal(await skinState(page), "finding", `the skin of ${MIRROR} is still being found`);
  assert.equal(await canvasHidden(page), true, "no view is drawn while the skin is being found");
  await watchFrames(page, PORTRAIT, probes);
  started = Date.now();
  await showPhoto(page, PORTRAIT);
  await viewIs(page, "mask 3 75");
  const switchMs = Date.now() - started;
  await sleep(2 * SECOND); // time for a late answer about the other photo
  const frames = await framesSeen(page);
  assert.ok(frames.drawn > 0, "the view was seen on some frame");
  assert.equal(frames.wrong, 0, `the portrait shows only its own mask: ${JSON.stringify(frames)}`);
  assert.equal(largestDifference(await readShown(page, ".stage-after"), mask.canvas), 0, "the portrait's mask is the same as before");
  assert.equal(await exists(mirrorMaps), true, `the engine finished the skin of ${MIRROR}: there was a late answer to leave out`);
  started = Date.now();
  await showPhoto(page, MIRROR);
  await viewIs(page, "mask 3 75");
  const mirrorMs = Date.now() - started;
  const other = await viewMatches(page, await skinMaps(mirror.id), await readShown(page, ".stage-image"), SKIN_DEFAULTS, "mask");
  areasAre(other.canvas, { "mirrored chest": [mirrored, BODY_SKIN.chest[1]] }, true, MIRROR);
  areasAre(other.canvas, { "mirrored background": BODY_SKIN.chest }, false, MIRROR);
  passed(`${PORTRAIT} opened while ${MIRROR} was being found: its own mask came after ${switchMs} ms, and all ${frames.drawn} frames `
    + `that drew a mask over it drew that one, though the engine finished ${MIRROR} meanwhile; ${MIRROR} then showed its own mask `
    + `after ${mirrorMs} ms (largest difference from its maps ${other.largest} levels)`);

  // 16: what a save said belongs to its photo.
  check = 16;
  await showPhoto(page, PORTRAIT);
  await viewIs(page, "mask 3 75");
  await answerSaveDialog(run, join(masks, "third.png"));
  assert.equal((await saveOnce(page)).lines.at(-1), "Mask saved.");
  await showPhoto(page, MIRROR);
  await viewIs(page, "mask 3 75");
  assert.equal(await lineNow(page), "", `${MIRROR} says nothing about the portrait's save`);
  await showPhoto(page, PORTRAIT);
  await viewIs(page, "mask 3 75");
  assert.equal(await lineNow(page), "Mask saved.", "the portrait still says so");
  // A save that fails after its photo was left, while the other photo is worked on.
  await answerSaveDialog(run, join(runDir, "gone", "mask.png"), true);
  await saveMask(page).click();
  await poll("the line of the save that runs", () => lineNow(page), (line) => line === "Saving mask…", 10 * SECOND, 20);
  assert.equal(await saveMask(page).isDisabled(), true, "a photo's mask is saved once at a time");
  await showPhoto(page, MIRROR);
  await viewIs(page, "mask 3 75");
  assert.equal(await lineNow(page), "", `${MIRROR} says nothing about the portrait's save that still runs`);
  assert.equal(await saveMask(page).isEnabled(), true, `${MIRROR} can be saved meanwhile`);
  const answeredBefore = (await skinSavesAnswered(run)).length;
  await letSaveGo(run);
  // The save fails. Its own answer is waited for in the main process. The window shows nothing of the portrait's line while
  // mirror.png is in front, so no fact in the window says the failure arrived: absence is asserted over a full second instead,
  // checked at every frame, and once more after the failure line was seen on the portrait.
  const [heldAnswer] = await poll("the held save's answer", async () => (await skinSavesAnswered(run)).slice(answeredBefore),
    (answers) => answers.length > 0, MINUTE, 20);
  assert.ok(heldAnswer.ok && "error" in heldAnswer.value, `the held save failed: ${JSON.stringify(heldAnswer)}`);
  const quietUntil = Date.now() + SECOND;
  do {
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(drawn)));
    assert.equal(await lineNow(page), "", `${MIRROR} says nothing about the portrait's failure`);
  } while (Date.now() < quietUntil);
  await sensitivity(page).focus();
  await page.keyboard.press("ArrowLeft");
  await viewIs(page, "mask 3 74");
  await showPhoto(page, PORTRAIT);
  await viewIs(page, "mask 3 75");
  const failure = await lineNow(page);
  assert.match(failure, /^Couldn’t save the mask: .+/, "the portrait tells of its failure");
  assert.equal(await skinRow(page).locator(".tool-state").getAttribute("data-tone"), "problem");
  // The failure has certainly reached the window now: mirror.png still says nothing, and the portrait still says it.
  await showPhoto(page, MIRROR);
  await viewIs(page, "mask 3 74");
  assert.equal(await lineNow(page), "", `${MIRROR} still says nothing about the portrait's failure`);
  await showPhoto(page, PORTRAIT);
  await viewIs(page, "mask 3 75");
  assert.equal(await lineNow(page), failure, "the portrait still tells of its failure");
  await sensitivity(page).focus();
  await page.keyboard.press("ArrowLeft");
  await viewIs(page, "mask 3 74");
  assert.equal(await lineNow(page), "", "a move of the portrait's own control takes it away");
  passed(`“Mask saved.” did not show on ${MIRROR} and was there on return; a save that failed after the switch waited for its photo, though a control moved on ${MIRROR}: “${failure}”`);

  // 17: a photo with no face.
  check = 17;
  await showPhoto(page, FLAT);
  await skinIs(page, "none");
  assert.equal(await lineNow(page), "No face found in this photo.");
  assert.equal(await saveMask(page).isDisabled(), true, "there is no mask to save");
  assert.equal(await sensitivity(page).isDisabled(), true, "the controls are off");
  await viewIs(page, "mask 3 75");
  const flatScreen = await readShown(page, ".stage-image");
  const flatCanvas = await readShown(page, ".stage-after");
  assert.ok(flatCanvas.data.every((level, at) => at % 4 === 3 || level === 0), "the mask of a photo with no face is black");
  await button(page, "Overlay").click();
  await viewIs(page, "overlay 3 75");
  const red = await readShown(page, ".stage-after");
  for (let at = 0; at < red.data.length; at += 4) {
    const want = [flatScreen.data[at] * 0.35 + 0.65 * 255, flatScreen.data[at + 1] * 0.35, flatScreen.data[at + 2] * 0.35];
    assert.ok(want.every((level, c) => Math.abs(red.data[at + c] - level) <= VIEW_LEVELS), `the overlay is red at pixel ${at / 4}`);
  }
  await picture(page, "17-skin-no-face");
  passed(`a flat picture says “No face found in this photo.”, Save mask… is off, the overlay is all red (${[...red.data.subarray(0, 3)]}) and the mask all black`);

  // 18: the graphics context is lost under the view: the photo shows until the view is back.
  check = 18;
  await showPhoto(page, PORTRAIT);
  await viewIs(page, "overlay 3 74");
  const drawnBefore = await readShown(page, ".stage-after");
  assert.deepEqual(await layers(page), { canvas: true, photo: false }, "the screen copy is hidden under the view");
  const problemsBefore = run.problems.length;
  await page.locator(".stage-after").evaluate((canvas) => {
    globalThis.e2eContext = canvas.getContext("webgl2").getExtension("WEBGL_lose_context");
    globalThis.e2eContext.loseContext();
  });
  await poll("the photo to show while the context is lost", () => layers(page), (seen) => seen.photo && !seen.canvas, 10 * SECOND, 20);
  await picture(page, "18-skin-context-lost");
  await page.evaluate(() => globalThis.e2eContext.restoreContext());
  await poll("the view to come back", () => layers(page), (seen) => seen.canvas && !seen.photo, 10 * SECOND, 20);
  assert.equal(largestDifference(await readShown(page, ".stage-after"), drawnBefore), 0, "the view is the same as before");
  // Chromium itself reports the lost context; anything else still fails the run.
  const reported = run.problems.splice(problemsBefore);
  run.problems.push(...reported.filter((problem) => !problem.includes("CONTEXT_LOST_WEBGL")));
  passed(`with the graphics context lost the photo showed in place of the view; once it was restored the view had the same pixels (Chromium’s own messages: ${reported.length})`);

  // 19: a mask changes nothing in an export.
  check = 19;
  assert.deepEqual(await maskSettings(page), { ...SKIN_DEFAULTS, sensitivity: 74 }, "the photo has settings of its own by now");
  const exportedAfter = await exportAgain(page);
  const [bytesBefore, bytesAfter] = [await readFile(exportedBefore), await readFile(exportedAfter)];
  assert.ok(bytesBefore.equals(bytesAfter), `${basename(exportedBefore)} and ${basename(exportedAfter)} are the same bytes: ${JSON.stringify(compareExports(exportedBefore, exportedAfter))}`);
  assert.deepEqual((await filesIn(runDir)).filter((path) => path.endsWith(".part")), [], "no part file is left anywhere");
  passed(`the exports before and after setting and saving masks are byte-identical (${bytesBefore.length} bytes); no part file is left`);

  check = 20;
  for (const [file, digest] of originals) assert.equal(createHash("sha256").update(await readFile(file)).digest("hex"), digest, `${file} changed`);
  passed(`the ${originals.size} original photos are unchanged`);

  await quit(run);
  run = null;
  console.log("tools: all checks passed");
} catch (error) {
  console.error(`tools: check ${check} failed`);
  if (run) {
    for (const [index, open] of run.app.windows().entries()) {
      await open.screenshot({ path: join(runDir, `failure-${index}.png`) }).catch(() => {});
    }
    console.error("Window problems:", run.problems);
    console.error("App output (last lines):", run.output.join("").split("\n").slice(-40).join("\n"));
  }
  process.exitCode = 1;
  console.error(error);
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
    console.error("Couldn’t end the run’s processes:", error.message);
    process.exitCode = 1;
    if (run) await within(run.app.close(), 30 * SECOND, "The app didn’t quit within 30 seconds.").catch((late) => console.error(late.message));
  }
}
