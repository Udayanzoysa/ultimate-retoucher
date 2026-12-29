// The hand tools run of blueprint step 3 piece 2: the real app (the image engine run from source) opens the sample portrait
// and checks Heal by hand, the Portrait Volume brush, Fabric's marks, Show changes, a restart and the export (spec §10).
//
// Needs UR_ENGINE_PYTHON (the engine's Python), UR_ENGINE_ROOT (the backend folder) and UR_E2E_DIR, a folder under
// D:\build\tmp\ur-foundation\ (or under UR_E2E_ROOT, needed on the Mac). The run works in the new folder `hand-tools` inside it, which
// must not exist yet, so it can follow foundation.mjs and tools.mjs in the same UR_E2E_DIR. Everything it writes goes
// inside that folder: the portrait (a copy of the repository's generated sample, never a client photo), a second photo
// made by desktop.ur_engine.make_samples, the exports and the app's user data.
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
  console.error(`hand-tools: set ${missing.join(", ")} (see the header of e2e/hand-tools.mjs). Nothing was started and nothing was written.`);
  process.exit(1);
}

const ENGINE_READY = "The image engine is ready.";
const PORTRAIT = "portrait.webp";
const OTHER = "jpeg-srgb.jpg";
const HEAL = "Heal";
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
const runDir = join(base, "hand-tools");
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
 * Output that fails the run: an error box, an Open dialog or a question nobody expected, a failure the main process
 * didn't plan for.
 */
const BAD_OUTPUT = ["E2E error box", "E2E unexpected Open dialog", "E2E unexpected message box", "Unexpected failure"];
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
  // dialog answers only with the paths the run set for it (once), and fails the run otherwise. A question (a message
  // box) is recorded, and answered only with the button the run set for it (once); otherwise it fails the run and
  // gets its cancel button, which never goes ahead.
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
  await poll("both photos ready", () => tiles(page), (seen) => seen.length === 2 && seen.every((one) => one.status === "ready"));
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


// ---------------------------------------------------------------- the hand tools

const SPOT = [0.57, 0.26]; // the forehead (fractions of the photo, as the clicks are)
const MARKS = [[0.30, 0.86], [0.38, 0.88]]; // two marks on the clothes
const CHEEK = [0.6, 0.36, 0.74, 0.5]; // the picture's right cheek: x0, y0, x1, y1
const CHEEK_PATH = [[0.63, 0.39], [0.70, 0.40], [0.71, 0.45], [0.64, 0.46], [0.66, 0.42]];
/** How far (screen-copy pixels) past a circle's edge its feather may change pixels. */
const FEATHER = 3;
/** The WebGL2 picture against the CPU formula: the screen-to-export tolerance of piece 1 (levels of 255). */
const GL_MEAN = 1;
const GL_P995 = 4;
const GL_LARGEST = 8;

const tool = (page, name) => page.getByRole("group", { name, exact: true });
const checkboxOf = (page, name) => page.getByRole("checkbox", { name, exact: true });
/** Opens a tool's row unless it is open already. */
async function expand(page, name) {
  const head = tool(page, name).getByRole("button", { name, exact: true });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
}
const pressed = async (page, name) => (await button(page, name).getAttribute("aria-pressed")) === "true";
const settingsNow = async (page) => (await portraitNow(page)).retouch;
const cacheFolder = (photoId) => join(userData, "photo-cache", photoId, "retouch");
/** The key inside a change file's description, or null while the file is not there. */
async function changeKey(photoId, name) {
  try {
    return JSON.parse(await readFile(join(cacheFolder(photoId), `change-${name}.json`), "utf8")).key;
  } catch {
    return null;
  }
}
const handState = async (page) => (await appState(page)).tools?.hand ?? null;
const toolReady = (page, photoId, name) => poll(`${name} to be ready`, () => toolStatus(page, name),
  (status) => status?.photoId === photoId && status.state === "ready", 5 * MINUTE, 500);
const handReady = (page, count) => poll(`the hand heal of ${count} spots to be ready`,
  async () => ({ hand: await handState(page), spots: (await settingsNow(page)).heal.hand.length }),
  (seen) => seen.spots === count && seen.hand?.state === "ready", 3 * MINUTE, 500);

/** The photo's point at fractions (fx, fy), in window pixels. */
async function photoPoint(page, fx, fy) {
  const box = await page.locator(".stage-image").boundingBox();
  return { x: box.x + fx * box.width, y: box.y + fy * box.height };
}
async function clickAt(page, fx, fy) {
  const at = await photoPoint(page, fx, fy);
  await page.mouse.click(at.x, at.y);
}
async function dragThrough(page, points) {
  const first = await photoPoint(page, ...points[0]);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const point of points.slice(1)) {
    const at = await photoPoint(page, ...point);
    await page.mouse.move(at.x, at.y, { steps: 8 });
  }
  await page.mouse.up();
}
/** The key goes to the window, not to a control that still has the focus. */
const keyPress = async (page, key) => {
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press(key);
};

/** The After canvas once two reads 400 ms apart are the same picture. */
async function settle(page) {
  let before = await readShown(page, ".stage-after");
  for (let round = 0; round < 25; round += 1) {
    await sleep(400);
    const now = await readShown(page, ".stage-after");
    if (now.data.equals(before.data)) return now;
    before = now;
  }
  return assert.fail("the After canvas never stopped changing");
}
/** Waits until `test(canvas)` is true for a picture of the shown After canvas; returns that picture. */
async function canvasWhere(page, what, test, timeout = 3 * MINUTE) {
  const seen = await poll(what, async () => {
    if (await canvasHidden(page)) return null;
    const canvas = await readShown(page, ".stage-after");
    return test(canvas) ? canvas : null;
  }, (value) => value !== null, timeout, 400);
  return seen;
}

/** The indices of the pixels that differ by more than LEVEL. */
function changedPixels(a, b) {
  assert.deepEqual([a.width, a.height], [b.width, b.height], "the pictures have one size");
  const found = [];
  for (let p = 0; p < a.width * a.height; p += 1) {
    const at = p * 4;
    if (Math.max(Math.abs(a.data[at] - b.data[at]), Math.abs(a.data[at + 1] - b.data[at + 1]), Math.abs(a.data[at + 2] - b.data[at + 2])) > LEVEL) found.push(p);
  }
  return found;
}
/** Of the changed pixels: how many lie more than `grow` pixels outside every circle (fractions, as stored), and how far past the edge the farthest is. */
function aroundCircles(list, width, height, circles, grow) {
  let outside = 0;
  let far = -Infinity;
  for (const p of list) {
    const x = (p % width) + 0.5;
    const y = Math.floor(p / width) + 0.5;
    let nearest = Infinity;
    for (const [fx, fy, r] of circles) {
      nearest = Math.min(nearest, Math.hypot(x - (fx * (width - 1) + 0.5), y - (fy * (height - 1) + 0.5)) - r * Math.min(width, height));
    }
    far = Math.max(far, nearest);
    if (nearest > grow) outside += 1;
  }
  return { count: list.length, outside, far };
}
/** The mean and largest difference (levels) of two pictures inside a box of fractions. */
function regionDiff(a, b, [x0, y0, x1, y1]) {
  let sum = 0;
  let largest = 0;
  let count = 0;
  for (let y = Math.round(y0 * a.height); y < Math.round(y1 * a.height); y += 1) {
    for (let x = Math.round(x0 * a.width); x < Math.round(x1 * a.width); x += 1) {
      const at = (y * a.width + x) * 4;
      const d = Math.max(Math.abs(a.data[at] - b.data[at]), Math.abs(a.data[at + 1] - b.data[at + 1]), Math.abs(a.data[at + 2] - b.data[at + 2]));
      sum += d; largest = Math.max(largest, d); count += 1;
    }
  }
  return { mean: sum / count, largest };
}
const same = (a, b) => changedPixels(a, b).length === 0;

/**
 * The WebGL2 picture against the CPU formula: the screen copy as the base, the change pictures the engine wrote and the
 * mask file, put together by `combinePixels` with the factors of the settings. Returns the differences in levels.
 */
async function glAgainstCpu(photoId, settings, screen, canvas) {
  const formula = await import(new URL("../src/shared/retouch-formula.ts", import.meta.url).href);
  const shared = await import(new URL("../src/shared/retouch.ts", import.meta.url).href);
  const { width, height } = screen;
  const count = width * height;
  const changes = {};
  for (const name of ["heal", "healScore", "even", "volume", "hand", "fabric"]) {
    const meta = JSON.parse(await readFile(join(cacheFolder(photoId), `change-${name}.json`), "utf8"));
    assert.deepEqual([meta.width, meta.height, meta.channels], [width, height, shared.CHANGE_CHANNELS[name]], `change-${name} has the screen copy's size`);
    const bytes = await readFile(join(cacheFolder(photoId), `change-${name}.f16`));
    changes[name] = formula.halfToFloat(new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)));
  }
  assert.ok(settings.volume.mask, "the settings name a mask");
  const raw = join(runDir, "mask.raw");
  const decoded = spawnSync(python, ["-I", "-c",
    "import sys; from PIL import Image; import numpy as np; a = np.asarray(Image.open(sys.argv[1])); assert a.ndim == 2 and a.dtype == np.uint8; open(sys.argv[2], 'wb').write(a.tobytes()); print(a.shape[1], a.shape[0])",
    join(cacheFolder(photoId), `mask-${settings.volume.mask}.png`), raw], { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
  assert.equal(decoded.status, 0, `decoding the mask failed:\n${decoded.stdout}${decoded.stderr}`);
  assert.equal(decoded.stdout.trim(), `${width} ${height}`, "the mask is the screen copy's size");
  const mask = new Uint8Array(await readFile(raw));
  const baseFloats = new Float32Array(count * 3);
  for (let p = 0; p < count; p += 1) for (let c = 0; c < 3; c += 1) baseFloats[p * 3 + c] = screen.data[p * 4 + c] / 255;
  const f = shared.factors(settings);
  const full = formula.combinePixels(baseFloats, { width, height }, changes, f, mask);
  // The same without the hand spots, the marks and the mask: the check means something only if they change the picture.
  const without = formula.combinePixels(baseFloats, { width, height }, { ...changes, hand: undefined, fabric: undefined }, f);
  const histogram = new Array(256).fill(0);
  let sum = 0;
  let largest = 0;
  let handFabricMask = 0;
  for (let p = 0; p < count; p += 1) {
    let own = 0;
    for (let c = 0; c < 3; c += 1) {
      const d = Math.abs(Math.round(full[p * 3 + c] * 255) - canvas.data[p * 4 + c]);
      sum += d; largest = Math.max(largest, d); histogram[d] += 1;
      own = Math.max(own, Math.abs(Math.round(full[p * 3 + c] * 255) - Math.round(without[p * 3 + c] * 255)));
    }
    if (own > LEVEL) handFabricMask += 1;
  }
  let seen = 0;
  let p995 = 0;
  for (let level = 0; level < 256; level += 1) {
    seen += histogram[level];
    if (seen >= 0.995 * count * 3) { p995 = level; break; }
  }
  return { mean: sum / (count * 3), p995, largest, handFabric: handFabricMask };
}

// ---------------------------------------------------------------- the run

let check = 0;
/** For testing the clean-up only: UR_E2E_FAIL_AFTER=<n> makes the run fail right after check n. */
const failAfter = process.env.UR_E2E_FAIL_AFTER ? Number(process.env.UR_E2E_FAIL_AFTER) : null;
const passed = (what) => {
  console.log(`hand tools check ${check} passed: ${what}`);
  if (check === failAfter) throw new Error(`Forced failure after check ${check} (UR_E2E_FAIL_AFTER).`);
};
const picture = (page, name) => page.screenshot({ path: join(runDir, `screen-${name}.png`) });
const fixed = (n) => Number(n.toFixed(3));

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
const originals = new Map();
for (const file of [portraitFile, join(photos, OTHER)]) originals.set(file, createHash("sha256").update(await readFile(file)).digest("hex"));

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
  const dismiss = page.locator(".banner").getByRole("button", { name: "Dismiss", exact: true });
  if (await dismiss.count()) await dismiss.first().click();
  const portrait = await portraitNow(page);
  const screen = await readShown(page, ".stage-image");
  const drawer = await page.locator(".stage-after").getAttribute("data-mode");
  console.log(`After view mode: ${drawer}; screen copy ${screen.width} × ${screen.height}`);
  const { width, height } = screen;

  // 1: Heal by hand. One click heals one spot: the canvas changes inside its circle and nowhere else; Undo takes it away.
  check = 1;
  // Even tone starts at 0 and the sample portrait has no spots: at 50 Heal also changes the picture without a spot.
  await expand(page, HEAL);
  await tool(page, HEAL).getByRole("slider", { name: "Even tone", exact: true }).focus();
  for (let press = 0; press < 5; press += 1) await page.keyboard.press("PageUp");
  await poll("Even tone to be 50", async () => (await settingsNow(page)).heal.evenTone === 50, Boolean, 10 * SECOND);
  await checkboxOf(page, HEAL).click();
  await toolReady(page, portrait.id, "heal");
  await expand(page, HEAL);
  await canvasWhere(page, "the After canvas to show", () => true);
  const healOnly = await settle(page);
  await button(page, "Heal by hand").click();
  assert.equal(await pressed(page, "Heal by hand"), true, "Heal by hand is on");
  await clickAt(page, ...SPOT);
  await poll("the spot to be saved", async () => (await settingsNow(page)).heal.hand.length === 1, Boolean, 10 * SECOND);
  await handReady(page, 1);
  assert.ok(await changeKey(portrait.id, "hand"), "the engine wrote the hand change");
  const [spot] = (await settingsNow(page)).heal.hand;
  assert.equal(await page.locator(".stage-marks").getAttribute("data-rings"), "1", "one ring is drawn");
  assert.equal(await tool(page, HEAL).locator(".hand-count").textContent(), "1 spot");
  await canvasWhere(page, "the spot to change the canvas", (canvas) => changedPixels(canvas, healOnly).length > 0);
  const spotted = await settle(page);
  const spotChange = aroundCircles(changedPixels(spotted, healOnly), width, height, [spot], FEATHER);
  assert.ok(spotChange.count >= 1, "the spot changes some pixels");
  assert.equal(spotChange.outside, 0, `pixels changed outside the spot (+${FEATHER} px): ${JSON.stringify(spotChange)}`);
  await picture(page, "1-heal-spot");
  await keyPress(page, "Escape");
  await poll("Escape to leave Heal by hand", async () => !(await pressed(page, "Heal by hand")), Boolean, 5 * SECOND);
  assert.equal(await page.locator(".stage-image").count(), 1, "the photo stays open after one Escape");
  await keyPress(page, "ControlOrMeta+z");
  await poll("Undo to take the spot away", async () => (await settingsNow(page)).heal.hand.length === 0, Boolean, 10 * SECOND);
  await canvasWhere(page, "Undo to give the canvas without the spot", (canvas) => same(canvas, healOnly));
  await keyPress(page, "ControlOrMeta+y");
  await poll("Redo to bring the spot back", async () => (await settingsNow(page)).heal.hand.length === 1, Boolean, 10 * SECOND);
  await handReady(page, 1);
  await canvasWhere(page, "Redo to give the spot's change back", (canvas) => same(canvas, spotted));
  passed(`one click on Heal by hand (${spot.join(", ")}): ${spotChange.count} pixels changed (largest ${regionDiff(spotted, healOnly, [0, 0, 1, 1]).largest} levels), `
    + `all within ${FEATHER} px of its circle (farthest ${fixed(spotChange.far)} px past the edge); Escape left the mode with the photo open; `
    + "Undo gave the canvas without the spot and Redo gave it back");

  // 2: the Portrait Volume brush. Erase over one cheek moves it back toward the screen copy; ↺ All restores it.
  check = 2;
  await checkboxOf(page, "Portrait Volume").click();
  await toolReady(page, portrait.id, "volume");
  await expand(page, "Portrait Volume");
  const volumeOn = await canvasWhere(page, "Volume to change the cheek", (canvas) => regionDiff(canvas, screen, CHEEK).mean > regionDiff(spotted, screen, CHEEK).mean + 0.5);
  const withVolume = await settle(page);
  const cheekOn = regionDiff(withVolume, screen, CHEEK);
  assert.ok(volumeOn && cheekOn.mean > 0.5, `Volume changes the cheek: ${JSON.stringify(cheekOn)}`);
  await button(page, "Erase").click();
  assert.equal(await pressed(page, "Erase"), true, "Erase is on");
  await dragThrough(page, CHEEK_PATH);
  const erasedName = await poll("the Erase stroke's mask", async () => (await settingsNow(page)).volume.mask, Boolean, 15 * SECOND);
  await stat(join(cacheFolder(portrait.id), `mask-${erasedName}.png`));
  await canvasWhere(page, "the cheek to move back toward the screen copy", (canvas) => regionDiff(canvas, screen, CHEEK).mean < cheekOn.mean - 0.3);
  const erased = await settle(page);
  const cheekErased = regionDiff(erased, screen, CHEEK);
  assert.ok(cheekErased.mean < 0.8 * cheekOn.mean, `the erased cheek is nearer the screen copy: ${cheekOn.mean} -> ${cheekErased.mean}`);
  const shownWidth = (await page.locator(".stage-image").boundingBox()).width;
  const brushPixels = 60 * (width / shownWidth); // Size 60 screen pixels, in screen-copy pixels
  const strokeBox = {
    x0: Math.min(...CHEEK_PATH.map(([x]) => x)) * width - brushPixels / 2, x1: Math.max(...CHEEK_PATH.map(([x]) => x)) * width + brushPixels / 2,
    y0: Math.min(...CHEEK_PATH.map(([, y]) => y)) * height - brushPixels / 2, y1: Math.max(...CHEEK_PATH.map(([, y]) => y)) * height + brushPixels / 2,
  };
  const strokeChange = compare(erased, withVolume, strokeBox, 4);
  assert.ok(strokeChange.count >= 1000, `the stroke changed the canvas: ${JSON.stringify(strokeChange)}`);
  assert.equal(strokeChange.outside, 0, `the stroke changed pixels outside its box: ${JSON.stringify(strokeChange)}`);
  await picture(page, "2-erase");
  await button(page, "Reset the whole brush").click();
  await poll("↺ All to remove the mask", async () => (await settingsNow(page)).volume.mask === null, Boolean, 10 * SECOND);
  await canvasWhere(page, "↺ All to restore the Volume change", (canvas) => same(canvas, withVolume));
  // The mask is kept for the restart and the export: erase the cheek again (the same mask, so the same name).
  await dragThrough(page, CHEEK_PATH);
  const maskName = await poll("the second Erase stroke's mask", async () => (await settingsNow(page)).volume.mask, Boolean, 15 * SECOND);
  assert.equal(maskName, erasedName, "the same stroke gives the same mask file");
  await canvasWhere(page, "the second Erase to show", (canvas) => same(canvas, erased));
  await keyPress(page, "Escape");
  passed(`Volume on moved the cheek ${fixed(cheekOn.mean)} levels from the screen copy (mean); Erase over it left ${fixed(cheekErased.mean)} `
    + `(mask ${erasedName}, ${strokeChange.count} pixels changed, none outside the stroke); ↺ All gave the Volume canvas back exactly; erased again for the next checks`);

  // 3: Fabric. Switching it on turns Mark clothes on; two marks change the canvas only inside the marks.
  check = 3;
  await checkboxOf(page, "Fabric").click();
  await expand(page, "Fabric");
  await poll("Mark clothes to turn on by itself", () => pressed(page, "Mark clothes"), Boolean, 10 * SECOND);
  const noMarks = await settle(page);
  for (const [index, [fx, fy]] of MARKS.entries()) {
    const keyBefore = await changeKey(portrait.id, "fabric");
    await clickAt(page, fx, fy);
    await poll(`mark ${index + 1} to be saved`, async () => (await settingsNow(page)).fabric.marks.length === index + 1, Boolean, 10 * SECOND);
    await poll(`Fabric to be ready with ${index + 1} marks`, async () => ({ status: await toolStatus(page, "fabric"), key: await changeKey(portrait.id, "fabric") }),
      (seen) => seen.status?.photoId === portrait.id && seen.status.state === "ready" && seen.key !== null && seen.key !== keyBefore, 5 * MINUTE, 500);
  }
  const marks = (await settingsNow(page)).fabric.marks;
  assert.equal(marks.length, 2);
  assert.equal(await tool(page, "Fabric").locator(".hand-count").textContent(), "2 marks");
  assert.equal(await page.locator(".stage-marks").getAttribute("data-rings"), "2", "two rings are drawn");
  await canvasWhere(page, "the marks to change the canvas", (canvas) => changedPixels(canvas, noMarks).length > 0);
  const marked = await settle(page);
  const markChange = aroundCircles(changedPixels(marked, noMarks), width, height, marks, FEATHER);
  assert.ok(markChange.count >= 1, "the marks change some pixels");
  assert.equal(markChange.outside, 0, `pixels changed outside the marks (+${FEATHER} px): ${JSON.stringify(markChange)}`);
  await picture(page, "3-fabric");
  await keyPress(page, "Escape");
  passed(`Fabric on, Mark clothes on by itself, two marks: ${markChange.count} pixels changed, all within ${FEATHER} px of the marks' circles `
    + `(farthest ${fixed(markChange.far)} px past the edge)`);

  // 4: Show changes. The tint shows and goes; Before still shows the screen copy.
  check = 4;
  await page.getByRole("button", { name: "Show changes", exact: true }).click();
  assert.equal(await pressed(page, "Show changes"), true, "Show changes is on");
  const tinted = await canvasWhere(page, "the tint to show", (canvas) => changedPixels(canvas, marked).length > 0);
  const tintedSettled = await settle(page);
  const tint = aroundCircles(changedPixels(tintedSettled, marked), width, height, marks, FEATHER);
  assert.ok(tint.count >= 1 && tinted, "the tint changes some pixels");
  assert.equal(tint.outside, 0, `the tint reaches outside the marks (Fabric is the open tool): ${JSON.stringify(tint)}`);
  await picture(page, "4-show-changes");
  await button(page, "Before").click();
  await poll("the canvas to hide in Before", () => canvasHidden(page));
  assert.equal(compare(await readShown(page, ".stage-image"), screen).count, 0, "Before shows the screen copy, tint or not");
  await button(page, "After").click();
  await poll("the canvas to show in After", async () => !(await canvasHidden(page)));
  await keyPress(page, "c");
  await poll("C to switch Show changes off", async () => !(await pressed(page, "Show changes")), Boolean, 5 * SECOND);
  await canvasWhere(page, "the tint to go", (canvas) => same(canvas, marked));
  passed(`Show changes tinted ${tint.count} pixels, all within ${FEATHER} px of the marks (farthest ${fixed(tint.far)} px past the edge); Before showed the screen copy; the C key took the tint away and the canvas is the same as before`);

  // The WebGL2 frame with a hand spot, a painted mask and Fabric marks against the CPU formula (spec §7).
  if (drawer === "webgl2") {
    const settings = await settingsNow(page);
    const match = await glAgainstCpu(portrait.id, settings, screen, await settle(page));
    assert.ok(match.handFabric > 100, `the spot, the marks and the mask change the CPU picture in ${match.handFabric} pixels`);
    assert.ok(match.mean <= GL_MEAN && match.p995 <= GL_P995 && match.largest <= GL_LARGEST, `WebGL2 differs from the CPU formula: ${JSON.stringify(match)}`);
    console.log(`WebGL2 against the CPU formula (hand spot, mask, Fabric marks; ${match.handFabric} pixels that they change): `
      + `mean ${match.mean.toFixed(4)}, 99.5th percentile ${match.p995}, largest ${match.largest} levels (limits ${GL_MEAN} / ${GL_P995} / ${GL_LARGEST})`);
  } else {
    console.log(`The After view runs in "${drawer}", not WebGL2: the WebGL2 against CPU check is skipped.`);
  }
  const finished = await settle(page);

  // 5: a restart keeps the spots, the marks and the mask, and the tools prepare again.
  check = 5;
  const before = await settingsNow(page);
  await quit(run);
  run = null;
  run = await launch();
  page = run.page;
  await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });
  await page.getByRole("listitem").filter({ hasText: "photos" }).first().getByRole("button", { name: "Open", exact: true }).click();
  await sessionTitle(page, "photos").waitFor();
  await openFromSession(page);
  const kept = await settingsNow(page);
  assert.deepEqual(kept, before, "the saved settings are the same after the restart");
  assert.equal(kept.heal.hand.length, 1);
  assert.equal(kept.fabric.marks.length, 2);
  assert.equal(kept.volume.mask, maskName);
  await stat(join(cacheFolder(portrait.id), `mask-${maskName}.png`));
  for (const name of ["heal", "volume", "fabric"]) await toolReady(page, portrait.id, name);
  await handReady(page, 1);
  await canvasWhere(page, "the restarted canvas to equal the one before", (canvas) => same(canvas, finished));
  passed(`after a restart the settings are the same (1 spot, 2 marks, mask ${maskName}), Heal (with its hand spot), Portrait Volume and Fabric are ready again, `
    + "and the canvas is the same");

  // 6: the export uses the spots, the marks and the mask.
  check = 6;
  await exportOnce(page, 1);
  await expand(page, HEAL);
  await button(page, "Remove all hand spots").click();
  await expand(page, "Portrait Volume");
  await button(page, "Reset the whole brush").click();
  await expand(page, "Fabric");
  await button(page, "Remove all marks").click();
  await poll("the spots, marks and mask to be removed", async () => {
    const now = await settingsNow(page);
    return [now.heal.hand.length, now.fabric.marks.length, now.volume.mask];
  }, (seen) => seen[0] === 0 && seen[1] === 0 && seen[2] === null, Boolean, 10 * SECOND);
  await exportOnce(page, 2);
  const withTools = join(photos, "portrait_Web.jpg");
  const withoutTools = join(photos, "portrait_Web-2.jpg");
  await stat(withTools);
  await stat(withoutTools);
  const exported = compareExports(withTools, withoutTools);
  assert.ok(exported.differ > 0, `the two exports differ: ${JSON.stringify(exported)}`);
  assert.ok(Math.max(...exported.corners) <= LEVEL, `the exports' corners are the same: ${JSON.stringify(exported)}`);
  passed(`export with the spot, marks and mask, and without them: ${exported.size[0]} × ${exported.size[1]}, ${exported.differ} pixels differ, `
    + `the four 16 × 16 corners differ by ${Math.max(...exported.corners)} (largest)`);

  check = 7;
  for (const [file, digest] of originals) assert.equal(createHash("sha256").update(await readFile(file)).digest("hex"), digest, `${file} changed`);
  passed(`the ${originals.size} original photos are unchanged`);

  await quit(run);
  run = null;
  console.log("hand tools: all checks passed");
} catch (error) {
  console.error(`hand tools: check ${check} failed`);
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
