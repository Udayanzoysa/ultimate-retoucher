// The smoke run of blueprint step 1: the real app, with the image engine run from source, from a user data
// folder that is only signed in, through exports to a Lightroom Edit-in round trip.
//
// Needs UR_ENGINE_PYTHON (the engine's Python), UR_ENGINE_ROOT (the backend folder) and UR_E2E_DIR, an empty folder
// under D:\build\tmp\ur-foundation\ (or under UR_E2E_ROOT, needed on the Mac). Everything the run writes goes inside
// UR_E2E_DIR: the sample photos (made by desktop.ur_engine.make_samples, never a client photo), their exports and the
// app's user data.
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
import { createHash, randomUUID } from "node:crypto";
import { appendFile, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { _electron } from "playwright-core";

// Fail fast: before anything is launched or written.
const REQUIRED = ["UR_ENGINE_PYTHON", "UR_ENGINE_ROOT", "UR_E2E_DIR", "UR_LICENCE_KEYS", "UR_E2E_SIGNED_IN"];
const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`foundation: set ${missing.join(", ")} (see the header of e2e/foundation.mjs). Nothing was started and nothing was written.`);
  process.exit(1);
}

// ---------------------------------------------------------------- what the run expects

const ACCEPTED = ["jpeg-srgb.jpg", "jpeg-no-profile.jpg", "tiff-prophoto-16.tif", "psd-adobe-16.psd", "png-16.png", "webp.webp", "camera.dng"];
const onlyRgb = (kind) => `Only RGB ${kind} files are supported. Convert CMYK, Lab or greyscale files to RGB.`;
/** The engine's words for a RAW file it can't develop (the fake camera.CR3 is a TIFF with a RAW name). */
const RAW_UNSUPPORTED = "Ultimate Retoucher can’t develop this RAW file yet. Export a 16-bit TIFF from Lightroom and open that instead.";
/** Refused by the engine: they stay in the session, each with its message. */
const REFUSED_PHOTOS = { "tiff-cmyk.tif": onlyRgb("TIFF"), "jpeg-grey.jpg": onlyRgb("JPEG"), "camera.CR3": RAW_UNSUPPORTED };
/** Refused by their name: never added, listed in the Last import panel. */
const REFUSED_FILES = {
  "big.psb": "Large Document Format (PSB) files are not supported. Save as PSD or TIFF.",
};
const EMPTY = "Drop photos or folders here";
const ENGINE_READY = "The image engine is ready.";
const REDUCED = "JPEG files are 8-bit. 4 of these photos are 16-bit and will be reduced to 8-bit.";
const REDUCED_TIFF = "This template writes 8-bit TIFF files. 4 of these photos are 16-bit and will be reduced to 8-bit.";
const LONG_EDGE = "The long edge must be from 16 to 30,000 pixels.";
/** What a location looks like in metadata: the EXIF GPS block, and these words in XMP property names. */
const LOCATION_NAMES = ["GPS", "City", "Country"];
const LIGHTROOM_SESSION = "Photos come into a Lightroom session from Lightroom’s Edit In. Open other photos in their own session.";
const NON_ASCII = "Zoë Зоя 写真";
const EDIT_COPY = "tiff-prophoto-16-Edit.tif";
const LIGHTROOM_NAME = /^Lightroom \d{1,2} [A-Z][a-z]{2} \d{4}$/;
const PHOTOS_NAME = /^Photos \d{1,2} [A-Z][a-z]{2} \d{4}$/;
const GENERIC = "Something went wrong. Please try again.";
/** R35: the question before Save back, for one photo. */
const SAVE_BACK_QUESTION = {
  title: "Save back to Lightroom", message: "Replace 1 photo in Lightroom with the copy here?",
  detail: "Processing: Ultimate Retoucher, on this computer. Lightroom’s copy of each photo is overwritten.", buttons: ["Save back", "Cancel"],
};
/** R36: Lightroom wrote its copy again after Edit In. */
const LIGHTROOM_CHANGED = "Lightroom’s copy changed after it was sent here. Send it again with Edit In.";
/** R40: the question before closing or quitting with exports still to do. */
const QUIT_QUESTION = /^(1 export hasn’t|([2-9]|\d{2,}) exports haven’t) finished\. Quit anyway\?$/;
const PART = /\.part$/;
/** What the window throws when the error-boundary check sends it a state with no sessions list. */
const THROWN = "Cannot read properties of null (reading 'length')";
/** The page colour of each theme (the shared --color-page) as the window computes it, and as the window itself is set. */
const PAGE = { light: "rgb(246, 246, 250)", dark: "rgb(22, 22, 24)" };
const WINDOW_COLOUR = { light: "#F6F6FA", dark: "#161618" };
/** The Appearance item that picks each theme. */
const CHOICE = { light: "Light", dark: "Dark" };
/** The matte around a photo (--color-photo-matte), the same in both themes. */
const MATTE = "rgb(51, 51, 51)";
/** The logos in the window, with their natural widths: the top bar's and the empty sessions screen's. */
const LOGOS = [["brand/ur-retouch-64.png", 64], ["brand/ur-retouch-256.png", 256]];
/** The Export dialog's "This export" box: its nine labels, the engine first. */
const EXPORT_LABELS = ["Processing", "Tools", "Credits", "Folder", "File type", "Bit depth", "Colour profile", "Size", "Photos"];
const FOLDER_FACT = EXPORT_LABELS.indexOf("Folder");
/** A photo with a long name in another alphabet (Task 8, long names). */
const LONG_NAME = `${NON_ASCII} ${"x".repeat(120)}.jpg`;
/** The exports the "zoom survives" check adds to the samples session's queue (one photo). */
const ZOOM_EXPORTS = 1;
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
const runDir = resolve(need("UR_E2E_DIR"));
/** Where a run may write: UR_E2E_ROOT (needed on the Mac; Step 2 runs use D:/build/tmp/ur-raw/e2e), else D:/build/tmp/ur-foundation. */
const scratch = resolve(process.platform === "win32" ? process.env.UR_E2E_ROOT || "D:/build/tmp/ur-foundation" : need("UR_E2E_ROOT"));
const below = relative(scratch, runDir);
if (below === "" || isAbsolute(below) || below.split(sep)[0] === "..") assert.fail(`UR_E2E_DIR must be a folder under ${scratch}: ${runDir}`);
// resolve() drops the trailing separator, which Electron on Windows does not accept.
const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const userData = join(runDir, "user-data");
/** What a signed-in user data folder needs to be signed in here too: the device key, the licence, and the key of both. */
const signedIn = resolve(need("UR_E2E_SIGNED_IN"));
const LICENCE_FILES = ["device-key.bin", "licence.bin", "Local State"];
/** Nothing listens there: the app under test never talks to a server. */
const UNREACHABLE = "http://127.0.0.1:1";
const samples = join(runDir, "samples");
const nonAscii = join(runDir, NON_ASCII);
const rawOnly = join(runDir, "raw-only");
const longNames = join(runDir, "long-names");
const editCopy = join(runDir, "lightroom", EDIT_COPY);
// No Python byte-code files are written next to the engine's source: the run writes only inside UR_E2E_DIR.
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

/** A second launch with a file, as Lightroom's Edit in starts it: it hands the file to the running app and quits. */
async function handOver(file) {
  const child = spawn(electronPath, [appDir, file], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  launched.add(child);
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const exited = new Promise((done, fail) => { child.on("exit", done); child.on("error", fail); });
  refresh();
  const code = await within(exited, MINUTE, "The second launch didn’t quit within a minute.");
  assert.equal(code, 0, `The second launch quit with exit code ${code}:\n${output}`);
  outputIsClean(output, "The second launch");
}

// ---------------------------------------------------------------- the window

const button = (page, name) => page.getByRole("button", { name, exact: true });
const tile = (page, name) => page.getByRole("option", { name, exact: true });
const sessionTitle = (page, name) => page.getByRole("heading", { level: 1, name, exact: true });
const info = (page) => page.getByRole("complementary", { name: "Photo info" });
const exportDialog = (page) => page.getByRole("dialog", { name: "Export" });
const appState = (page) => page.evaluate(async () => {
  const result = await window.retouch.getState();
  return result.ok ? result.value : null;
});
const tiles = (page) => page.getByRole("option").evaluateAll((nodes) =>
  nodes.map((node) => ({ name: node.getAttribute("aria-label"), status: node.dataset.status, selected: node.getAttribute("aria-selected") })));
const queueItems = (page) => page.locator("[aria-label=\"Export queue\"] li.queue-item").evaluateAll((nodes) =>
  nodes.map((node) => ({ status: node.dataset.status, kind: node.dataset.kind, text: node.textContent })));
const lastImport = (page) => page.getByRole("region", { name: "Last import", exact: true });
/** The Last import panel's tiles as { label: count }. */
const importTiles = (page) => lastImport(page).locator(".import-tile").evaluateAll((nodes) =>
  Object.fromEntries(nodes.map((node) => [node.querySelector("dt").textContent, Number(node.querySelector("dd").textContent)])));
/** The Last import panel's file list, in order: the name, its title, the state and the words beside it. */
const importFiles = (page) => lastImport(page).locator(".import-file").evaluateAll((nodes) => nodes.map((node) => ({
  name: node.querySelector(".import-file-name").textContent, title: node.querySelector(".import-file-name").getAttribute("title"),
  state: node.dataset.state, words: node.lastElementChild.textContent,
})));
/** What each tile shows as its state chip: { name, status, badge }. */
const tileBadges = (page) => page.getByRole("option").evaluateAll((nodes) => nodes.map((node) => ({
  name: node.getAttribute("aria-label"), status: node.dataset.status, badge: node.querySelector(".tile-badge")?.textContent ?? null,
})));
const tickCount = (page) => page.locator(".tile-tick").count();
/** The zoom text in the view bar. */
const zoomText = (page) => page.locator(".view-bar output").textContent();
/** The bounding boxes of the elements `selectors` find (null when one is not there), and the window's size. */
const boxesOf = (page, selectors) => page.evaluate((list) => ({
  window: { width: window.innerWidth, height: window.innerHeight },
  boxes: Object.fromEntries(Object.entries(list).map(([key, selector]) => {
    const element = document.querySelector(selector);
    if (!element) return [key, null];
    const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
    return [key, { left, top, right, bottom, width, height }];
  })),
}), selectors);
/** Whether any of these containers scrolls sideways (scrollWidth over clientWidth); the page itself is always checked. */
const sidewaysScroll = (page, selectors) => page.evaluate((list) => [document.documentElement, document.body,
  ...list.flatMap((selector) => [...document.querySelectorAll(selector)])]
  .filter((element) => element.scrollWidth > element.clientWidth).map((element) => `${element.tagName}.${element.className} (${element.scrollWidth} > ${element.clientWidth})`), selectors);
/** What the photo view keeps while the app's state changes. */
const viewKept = (page) => page.evaluate(() => ({
  zoom: document.querySelector(".view-bar output")?.textContent ?? null,
  photo: document.querySelector(".stage-image")?.getAttribute("alt") ?? null,
  selected: [...document.querySelectorAll("[role=option][aria-selected=true]")].map((node) => node.getAttribute("aria-label")),
  panel: document.querySelector("aside.info") === null ? "hidden" : "shown",
  panelButton: [...document.querySelectorAll(".view-bar button")].map((node) => node.textContent).find((text) => /panel$/.test(text)),
}));
const loadedWidth = (image) => image.evaluate((img) => (img.complete ? img.naturalWidth : 0));

/**
 * R30: each ready photo's screen copy and thumbnail are in `<user data>/photo-cache/<photoId>/`, and nothing of ours is
 * in Chromium's own `Cache` folder (on Windows and macOS, `cache` and `Cache` would be the same folder).
 */
async function photoCacheIsApart(page) {
  const ready = (await appState(page)).current.photos.filter((photo) => photo.status === "ready");
  assert.ok(ready.length > 0, "there are ready photos to check");
  for (const photo of ready) {
    for (const file of ["screen.jpg", "thumb.jpg"]) await stat(join(userData, "photo-cache", photo.id, file));
  }
  const chromium = await readdir(join(userData, "Cache")).catch(() => []);
  const ours = chromium.filter((name) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(name));
  assert.deepEqual(ours, [], "photo folders in Chromium's Cache folder");
}

/** Waits until the queue holds `count` finished items, and checks they are all done. */
async function queueDone(page, count) {
  const finished = (items) => items.length === count && items.every((item) => ["done", "failed", "stopped"].includes(item.status));
  const items = await poll(`${count} finished exports`, () => queueItems(page), finished, 5 * MINUTE);
  const notDone = items.filter((item) => item.status !== "done");
  assert.deepEqual(notDone, [], "Not every export is done.");
  return items;
}

/** Waits until the session shows exactly these photos with these statuses. */
const photosAre = (page, want) => poll(`photos ${JSON.stringify(want)}`, () => tiles(page),
  (seen) => seen.length === Object.keys(want).length && seen.every((t) => want[t.name] === t.status));

/**
 * Drops files on the element `selector` finds. Playwright cannot drag files from the desktop, so a file input gets the
 * real files; their File objects go through `pathsFor` (checked here) and then through a drop event, as a drag would.
 */
async function dropFiles(page, files, selector) {
  await page.evaluate(() => {
    const input = Object.assign(document.createElement("input"), { type: "file", id: "e2e-files", multiple: true, hidden: true });
    document.body.append(input);
  });
  await page.locator("#e2e-files").setInputFiles(files);
  const paths = await page.evaluate(() => window.retouch.pathsFor([...document.getElementById("e2e-files").files]));
  assert.deepEqual(paths, files, "pathsFor gives the dropped files' paths");
  await page.evaluate((target) => {
    const input = document.getElementById("e2e-files");
    const data = new DataTransfer();
    for (const file of input.files) data.items.add(file);
    input.remove();
    const element = document.querySelector(target);
    for (const type of ["dragenter", "dragover", "drop"]) {
      element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
    }
  }, selector);
}

async function chooseTemplate(page, name, exportLabel) {
  await button(page, "Export…").click();
  const dialog = exportDialog(page);
  await dialog.getByRole("radio", { name, exact: true }).check();
  return { dialog, start: () => dialog.getByRole("button", { name: exportLabel, exact: true }).click() };
}

// Appearance (the shared look)

/** The theme on the page root and the page's computed background. */
const look = (page) => page.evaluate(() => ({
  theme: document.documentElement.getAttribute("data-theme"), page: getComputedStyle(document.body).backgroundColor,
}));
/** The main process's side: Appearance as Electron applies it, whether that comes out dark, and the window's own colour. */
const nativeLook = (run) => run.app.evaluate(({ nativeTheme, BrowserWindow }) => {
  const colour = BrowserWindow.getAllWindows()[0]?.getBackgroundColor() ?? "";
  return { source: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors, window: `#${colour.slice(-6).toUpperCase()}` };
});
/** The focused element: its role (or tag) and its text. */
const focused = (page) => page.evaluate(() => {
  const element = document.activeElement;
  return element ? [element.getAttribute("role") ?? element.tagName.toLowerCase(), element.textContent] : null;
});
const appearanceMenu = (page) => page.getByRole("menu", { name: "Appearance", exact: true });

/** The Appearance menu's items as [name, aria-checked, checkmark shown], read with the menu open; Escape closes it. */
async function appearanceItems(page) {
  await button(page, "Appearance").click();
  const items = await appearanceMenu(page).getByRole("menuitemradio").evaluateAll((nodes) => nodes.map((node) => [
    node.textContent, node.getAttribute("aria-checked"),
    [...node.querySelectorAll("svg")].some((mark) => getComputedStyle(mark).visibility === "visible"),
  ]));
  await page.keyboard.press("Escape");
  await appearanceMenu(page).waitFor({ state: "detached" });
  return items;
}

/** The items as `appearanceItems` gives them when `name` is the chosen one. */
const chosen = (name) => ["System", "Light", "Dark"].map((item) => [item, String(item === name), item === name]);

/** Chooses an Appearance item with the mouse, then waits for the page to show `theme`. */
async function chooseAppearance(page, name, theme) {
  await button(page, "Appearance").click();
  await appearanceMenu(page).getByRole("menuitemradio", { name, exact: true }).click();
  await appearanceMenu(page).waitFor({ state: "detached" });
  return poll(`the ${theme} theme after Appearance › ${name}`, () => look(page),
    (seen) => seen.theme === theme && seen.page === PAGE[theme], 10 * SECOND, 100);
}

/** What `prefers-color-scheme` says in the page, and the theme on its root. */
const mediaLook = (page) => page.evaluate(() => ({
  dark: matchMedia("(prefers-color-scheme: dark)").matches, theme: document.documentElement.getAttribute("data-theme"),
}));

/** The photo area's background, and what is put on the photo itself. */
const stageLook = (page) => page.locator(".stage").evaluate((stage) => {
  const image = stage.querySelector("img");
  const style = image ? getComputedStyle(image) : null;
  return {
    matte: getComputedStyle(stage).backgroundColor,
    photo: style && { filter: style.filter, blend: style.mixBlendMode, opacity: style.opacity },
  };
});

// ---------------------------------------------------------------- the run

let check = 0;
/** For testing the clean-up only: UR_E2E_FAIL_AFTER=<n> makes the run fail right after check n. */
const failAfter = process.env.UR_E2E_FAIL_AFTER ? Number(process.env.UR_E2E_FAIL_AFTER) : null;
const passed = (what) => {
  console.log(`check ${check} passed: ${what}`);
  if (check === failAfter) throw new Error(`Forced failure after check ${check} (UR_E2E_FAIL_AFTER).`);
};
/** Pictures of the window along the way, for a person to look at. */
const picture = (page, name) => page.screenshot({ path: join(runDir, `screen-${name}.png`) });

for (const file of LICENCE_FILES) {
  assert.ok((await stat(join(signedIn, file)).catch(() => null))?.isFile(), `UR_E2E_SIGNED_IN has no ${file}: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data`);
}
await mkdir(runDir, { recursive: true });
const already = await readdir(runDir);
assert.deepEqual(already, [], `UR_E2E_DIR must be an empty folder: ${runDir}`);

// Set-up: the signed-in licence files, the samples, a folder with a name in other alphabets, and Lightroom's edit copy.
await mkdir(userData);
for (const file of LICENCE_FILES) await copyFile(join(signedIn, file), join(userData, file));
console.log(engineTool("desktop.ur_engine.make_samples", [samples]).trim());
await mkdir(nonAscii);
await copyFile(join(samples, "jpeg-srgb.jpg"), join(nonAscii, "jpeg-srgb.jpg"));
await mkdir(join(runDir, "lightroom"));
await copyFile(join(samples, "tiff-prophoto-16.tif"), editCopy);
await mkdir(rawOnly);
await copyFile(join(samples, "camera.dng"), join(rawOnly, "camera.dng"));
await copyFile(join(samples, "camera.CR3"), join(rawOnly, "camera.CR3"));
await mkdir(longNames);
await copyFile(join(samples, "jpeg-srgb.jpg"), join(longNames, LONG_NAME));
const originals = new Map();
for (const file of [...(await filesIn(samples)), ...(await filesIn(nonAscii)), ...(await filesIn(rawOnly))]) originals.set(file, await sha256(file));

let run = null;
try {
  run = await launch();
  let { page } = run;
  // Preflight: the copied licence holds here.
  const account = await poll("the copied licence", async () => (await appState(page))?.account.state, (state) => state === "ok" || state === "expiring", 15 * SECOND)
    .catch((error) => assert.fail(`the copied licence isn’t valid here: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data (${error.message})`));
  console.log(`licence: ${account}`);

  check = 1;
  await page.getByText(EMPTY, { exact: true }).waitFor({ timeout: MINUTE });
  await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });
  refresh();
  assert.deepEqual(run.problems, [], "The window logged errors or warnings.");
  await picture(page, "1-empty");
  passed("the engine is ready, the sessions screen is empty, no console errors or warnings");

  // Appearance 1: the first launch follows the computer's theme, in the shared colours; the logos and the Inter font
  // come through retouch://app/.
  const computer = await nativeLook(run);
  const computerTheme = computer.dark ? "dark" : "light";
  const otherTheme = computer.dark ? "light" : "dark";
  assert.equal(computer.source, "system", "a new library's Appearance is System");
  assert.deepEqual(await look(page), { theme: computerTheme, page: PAGE[computerTheme] }, "the first launch shows the computer's theme");
  assert.equal(computer.window, WINDOW_COLOUR[computerTheme], "the window's own colour is the page colour");
  assert.deepEqual(await appearanceItems(page), chosen("System"));
  const brand = await poll("the logos and the font to load", () => page.evaluate(async () => {
    await document.fonts.ready;
    return {
      logos: [...document.querySelectorAll("img")].map((img) => [img.getAttribute("src"), img.complete ? img.naturalWidth : 0]),
      inter: [...document.fonts].filter((font) => font.family.replaceAll("\"", "") === "Inter").map((font) => font.status),
    };
  }), (seen) => JSON.stringify(seen) === JSON.stringify({ logos: LOGOS, inter: ["loaded"] }), 30 * SECOND);
  console.log(`appearance 1 passed: the first launch is ${computerTheme} like the computer (Appearance System), page `
    + `${PAGE[computerTheme]}, window ${computer.window}; logos ${brand.logos.map(([src]) => src).join(", ")} and Inter loaded`);

  // Appearance 2: System, Light and Dark by mouse and by keyboard. The chosen item is checked.
  await chooseAppearance(page, "Light", "light");
  assert.deepEqual(await appearanceItems(page), chosen("Light"));
  await picture(page, "1-light");
  await chooseAppearance(page, "Dark", "dark");
  assert.deepEqual(await appearanceItems(page), chosen("Dark"));
  await picture(page, "1-dark");
  await button(page, "Appearance").focus();
  await page.keyboard.press("Enter"); // opens on the chosen item
  assert.deepEqual(await focused(page), ["menuitemradio", "Dark"], "the menu opens on the chosen item");
  await picture(page, "1-menu");
  await page.keyboard.press("ArrowUp");
  assert.deepEqual(await focused(page), ["menuitemradio", "Light"], "ArrowUp moves up");
  await page.keyboard.press("Enter");
  await appearanceMenu(page).waitFor({ state: "detached" });
  assert.deepEqual(await focused(page), ["button", "Appearance"], "choosing gives the focus back to the button");
  await poll("the light theme after Enter", () => look(page), (seen) => seen.theme === "light" && seen.page === PAGE.light, 10 * SECOND, 100);
  await page.keyboard.press("ArrowDown"); // opens on the chosen item
  assert.deepEqual(await focused(page), ["menuitemradio", "Light"], "ArrowDown opens the menu on the chosen item");
  await page.keyboard.press("Escape");
  await appearanceMenu(page).waitFor({ state: "detached" });
  assert.deepEqual(await focused(page), ["button", "Appearance"], "Escape gives the focus back to the button");
  assert.deepEqual(await look(page), { theme: "light", page: PAGE.light }, "Escape changes nothing");
  // The computer's setting changes while the window is open (emulated in the page): on Light or Dark the window stays,
  // on System it follows at once.
  await chooseAppearance(page, otherTheme === "dark" ? "Light" : "Dark", computerTheme);
  await page.emulateMedia({ colorScheme: otherTheme });
  await poll("the page to see the emulated change", () => mediaLook(page), (seen) => seen.dark === (otherTheme === "dark"), 10 * SECOND, 100);
  await sleep(500); // time for the change to reach the theme, had it followed
  assert.deepEqual(await mediaLook(page), { dark: otherTheme === "dark", theme: computerTheme }, "an explicit choice stays");
  await chooseAppearance(page, "System", otherTheme);
  await page.emulateMedia({ colorScheme: computerTheme });
  await poll("System to follow the computer", () => mediaLook(page),
    (seen) => seen.theme === computerTheme && seen.dark === (computerTheme === "dark"), 10 * SECOND, 100);
  await page.emulateMedia({ colorScheme: null });
  await chooseAppearance(page, "Light", "light");
  console.log("appearance 2 passed: Light and Dark by mouse and by keyboard (Enter, the arrows, Escape back to the button); "
    + "the chosen item is checked; a change of the computer's theme is followed on System only");

  check = 2;
  // Camera RAW on the Import screen: camera.dng alone makes a session of one photo, which the engine develops. A .CR3
  // the engine refuses stays in that session as Can’t open, with the engine's message. The session is then removed, so
  // the rest of the run sees the sessions it always did.
  await answerOpenDialog(run, [join(rawOnly, "camera.dng")]);
  await button(page, "Choose files").click();
  await lastImport(page).getByRole("heading", { name: "Last import · 1 file", exact: true }).waitFor();
  await poll("the camera.dng Last import tiles", () => importTiles(page), (seen) => JSON.stringify(seen) === JSON.stringify({ Added: 1 }));
  assert.deepEqual((await poll("camera.dng read", () => importFiles(page), (seen) => seen.every((file) => file.state !== "reading")))
    .map(({ name, state, words }) => [name, state, words]), [["camera.dng", "ready", "Ready"]]);
  assert.equal((await appState(page)).sessions.length, 1, "camera.dng alone makes a session");
  await lastImport(page).getByRole("button", { name: "Open session · 1 photo", exact: true }).click();
  await sessionTitle(page, PHOTOS_NAME).waitFor();
  const rawSession = (await appState(page)).current;
  assert.deepEqual(rawSession.photos.map((photo) => photo.name), ["camera.dng"], "the session holds camera.dng only");
  // Ready, developed: no chip on its tile any more (Developing… goes once the developed picture is there).
  await poll("camera.dng developed", () => tileBadges(page), (seen) => seen.length === 1 && seen[0].status === "ready" && seen[0].badge === null);
  await poll("camera.dng's thumbnail to load", () => loadedWidth(tile(page, "camera.dng").locator("img")), (width) => width > 0);
  await answerOpenDialog(run, [join(rawOnly, "camera.CR3")]);
  await button(page, "Add photos…").click();
  const rawBanner = page.getByRole("region", { name: "1 file: 1 can’t open", exact: true });
  await rawBanner.waitFor();
  await rawBanner.locator("li").filter({ hasText: `camera.CR3 — ${RAW_UNSUPPORTED}` }).waitFor();
  await photosAre(page, { "camera.dng": "ready", "camera.CR3": "refused" });
  await tile(page, "camera.CR3").click();
  await info(page).getByText(RAW_UNSUPPORTED, { exact: true }).waitFor();
  assert.deepEqual((await tileBadges(page)).map((t) => [t.name, t.badge]), [["camera.dng", null], ["camera.CR3", "Can’t open"]]);
  await rawBanner.getByRole("button", { name: "Dismiss", exact: true }).click();
  await rawBanner.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await button(page, "Sessions").click();
  const rawRow = page.getByRole("listitem").filter({ hasText: rawSession.name });
  await rawRow.getByRole("button", { name: "Remove", exact: true }).click();
  await rawRow.getByRole("group", { name: "Remove this session" }).getByRole("button", { name: "Remove", exact: true }).click();
  await rawRow.waitFor({ state: "detached" });
  assert.equal((await appState(page)).sessions.length, 0, "the RAW session is removed");
  console.log("piece 2 10 passed: choosing camera.dng alone made a session of 1 photo that got ready (developed); a .CR3 the engine "
    + "refuses stayed in it as Can’t open with the engine's message; the session was removed");

  await answerOpenDialog(run, [samples]);
  await button(page, "Choose folder").click();
  const panel = lastImport(page);
  await panel.getByRole("heading", { name: "Last import · 11 files", exact: true }).waitFor();
  // Added counts the photos still being read, so the tiles settle: 7 ready, 3 that can't be opened, 1 not supported.
  await poll("the Last import tiles", () => importTiles(page),
    (seen) => JSON.stringify(seen) === JSON.stringify({ Added: 7, "Can’t open": 3, "Not supported": 1 }));
  const listed = await poll("no file still reading", () => importFiles(page), (seen) => seen.every((file) => file.state !== "reading"));
  assert.equal(listed.length, 11, "eleven files are listed");
  // Problems first, then the ready photos.
  assert.deepEqual(listed.slice(0, 4).map((file) => file.state).sort(), ["cant-open", "cant-open", "cant-open", "not-supported"],
    "the problem files come first");
  assert.deepEqual(listed.slice(4).map((file) => [file.state, file.words]), ACCEPTED.map(() => ["ready", "Ready"]), "then the ready photos");
  const words = Object.fromEntries(listed.slice(0, 4).map((file) => [file.name, file.words]));
  assert.deepEqual(words, { ...REFUSED_PHOTOS, ...REFUSED_FILES }, "each problem has its reason");
  for (const file of listed) assert.equal(file.title, file.name, "the full name is the title");
  assert.deepEqual((await page.getByRole("button").evaluateAll((nodes) => nodes.map((node) => node.textContent)))
    .filter((text) => /^Open session/.test(text)), ["Open session · 7 photos"]);
  // The app stays on the Import screen: nothing opened by itself.
  const stay = await appState(page);
  assert.equal(stay.current, null, "importing from the Import screen doesn't open the session");
  assert.equal(stay.sessions.length, 1, "the folder became one session");
  assert.equal(await page.getByRole("heading", { level: 1 }).allTextContents().then((all) => all.join()), "Ultimate Retoucher");
  await picture(page, "1-import-light");
  await chooseAppearance(page, "Dark", "dark");
  await picture(page, "1-import-dark");
  await chooseAppearance(page, "Light", "light");
  // The folder's panel stays for Open session.
  await panel.getByRole("button", { name: "Open session · 7 photos", exact: true }).click();
  await sessionTitle(page, "samples").waitFor();
  console.log("piece 2 1 passed: Last import · 11 files with Added 7, Can’t open 3, Not supported 1; the problems are listed first with "
    + "their reasons; the app stayed on the Import screen until Open session");

  await photosAre(page, Object.fromEntries([
    ...ACCEPTED.map((name) => [name, "ready"]), ...Object.keys(REFUSED_PHOTOS).map((name) => [name, "refused"]),
  ]));
  for (const [name, message] of Object.entries(REFUSED_PHOTOS)) {
    await tile(page, name).click();
    await info(page).getByText(message, { exact: true }).waitFor();
  }
  // In the session the import is a banner named by its headline; it lists each problem file as name — message.
  const banner = page.getByRole("region", { name: "11 files: 7 added · 3 can’t open · 1 not supported", exact: true });
  await banner.getByRole("heading", { name: "11 files: 7 added · 3 can’t open · 1 not supported", exact: true }).waitFor();
  const bannerFiles = await banner.locator("li").allTextContents();
  for (const [name, message] of [...Object.entries(REFUSED_PHOTOS), ...Object.entries(REFUSED_FILES)]) {
    assert.ok(bannerFiles.includes(`${name} — ${message}`), `the banner lists ${name}: ${JSON.stringify(bannerFiles)}`);
  }
  await banner.getByRole("button", { name: "Dismiss", exact: true }).click();
  await banner.waitFor({ state: "detached" });
  // Three tiles show Can't open (the cmyk and the grey photo, the CR3); the ready ones show nothing yet, camera.dng once
  // it is developed (Developing… until then).
  const badges = await poll("camera.dng developed", () => tileBadges(page),
    (seen) => seen.some((t) => t.name === "camera.dng" && t.status === "ready" && t.badge === null));
  assert.deepEqual(badges.filter((t) => t.badge !== null).map((t) => [t.name, t.badge]).sort(),
    Object.keys(REFUSED_PHOTOS).map((name) => [name, "Can’t open"]).sort(), "three tiles show Can’t open");
  await page.keyboard.press("Escape"); // nothing selected
  await picture(page, "2-session");
  await picture(page, "2-library");
  // The thumbnails come through the retouch://media protocol.
  await poll("a thumbnail to load", () => loadedWidth(tile(page, "jpeg-srgb.jpg").locator("img")), (width) => width > 0);
  await photoCacheIsApart(page);
  passed("7 photos ready (camera.dng developed), 3 refused with their messages, the banner lists camera.CR3 and big.psb, thumbnails load "
    + "from photo-cache, nothing in Chromium's Cache");

  // The banner after Add photos into the session: the refused RAW file and a ready photo, both already there.
  await answerOpenDialog(run, [join(samples, "camera.CR3"), join(samples, "jpeg-srgb.jpg")]);
  await button(page, "Add photos…").click();
  const addedBanner = page.getByRole("region", { name: "2 files: 2 already in this session", exact: true });
  await addedBanner.waitFor();
  assert.equal((await tiles(page)).length, 10, "nothing new came into the session");
  await addedBanner.getByRole("button", { name: "Dismiss", exact: true }).click();
  await addedBanner.waitFor({ state: "detached" });
  console.log("piece 2 2 passed: Add photos with the refused .CR3 and a photo, both already there, shows “2 files: 2 already in this session”");

  check = 3;
  await tile(page, "tiff-prophoto-16.tif").click();
  await info(page).getByText("16-bit", { exact: true }).waitFor();
  await info(page).getByText("ProPhoto RGB", { exact: true }).waitFor();
  // Double-click opens the photo: its screen copy, also through retouch://media.
  await tile(page, "tiff-prophoto-16.tif").dblclick();
  await poll("the screen copy to load", () => loadedWidth(page.getByRole("img", { name: "tiff-prophoto-16.tif", exact: true })),
    (width) => width > 0);
  await picture(page, "3-photo");
  // Appearance 4: the area around the open photo is the same matte in both themes, and nothing is put on the photo.
  const untouched = { filter: "none", blend: "normal", opacity: "1" };
  assert.deepEqual(await stageLook(page), { matte: MATTE, photo: untouched }, "the photo area in Light");
  await chooseAppearance(page, "Dark", "dark"); // from the session's own top bar
  assert.deepEqual(await stageLook(page), { matte: MATTE, photo: untouched }, "the photo area in Dark");
  await picture(page, "3-photo-dark");
  await chooseAppearance(page, "Light", "light");
  console.log(`appearance 4 passed: the photo area is ${MATTE} in Light and in Dark; no filter, blend or opacity on the photo`);
  await page.keyboard.press("Escape"); // back to the grid
  await page.keyboard.press("ControlOrMeta+A");
  const photoCount = ACCEPTED.length + Object.keys(REFUSED_PHOTOS).length;
  await poll(`all ${photoCount} photos selected`, () => tiles(page),
    (seen) => seen.length === photoCount && seen.every((t) => t.selected === "true"));
  assert.equal(await tickCount(page), photoCount, "every selected tile has a tick");
  await page.keyboard.press("Escape"); // nothing selected
  await poll(`none of the ${photoCount} photos selected`, () => tiles(page),
    (seen) => seen.length === photoCount && seen.every((t) => t.selected === "false"));
  assert.equal(await tickCount(page), 0, "no tick when nothing is selected");
  // The arrows move the selection only from the photos. Pressed on a button they do nothing here: had they moved it,
  // the arrow pressed on the tile afterwards would go one photo too far.
  const order = (await tiles(page)).map((t) => t.name);
  await tile(page, order[0]).click();
  const back = button(page, "Sessions");
  await back.focus();
  assert.ok(await back.evaluate((element) => element === document.activeElement), "the Sessions button has the focus");
  await page.keyboard.press("ArrowRight");
  await tile(page, order[0]).focus();
  await page.keyboard.press("ArrowRight");
  await poll(`only ${order[1]} selected`, () => tiles(page),
    (seen) => seen.filter((t) => t.selected === "true").map((t) => t.name).join() === order[1]);
  assert.equal(await tickCount(page), 1, "one selected tile, one tick");
  await page.keyboard.press("Escape");
  passed("tiff-prophoto-16.tif shows 16-bit and ProPhoto RGB; its screen copy loads; Ctrl+A and Escape select all and none; "
    + "the arrows move the selection from a tile, not from a button");

  check = 4;
  const state = await appState(page);
  const unknownTemplate = await page.evaluate(
    ([photoId, templateId]) => window.retouch.exportPhotos([photoId], templateId, "local", null), [state.current.photos[0].id, randomUUID()]);
  assert.deepEqual(unknownTemplate, { ok: false, code: "invalid", message: "That request isn’t valid." });
  let exporting = await chooseTemplate(page, "Web sRGB 2048 px", "Export 7 photos");
  await exporting.dialog.getByText(REDUCED, { exact: true }).waitFor();
  const facts = exporting.dialog.getByRole("region", { name: "This export", exact: true });
  assert.deepEqual(await facts.locator("dt").allTextContents(), EXPORT_LABELS, "the This export labels");
  assert.equal(await facts.locator("dd").first().textContent(), "Ultimate Retoucher, on this computer", "the engine is named first");
  assert.equal(await facts.locator("dd").nth(FOLDER_FACT).textContent(), "Beside each original", "a template that saves beside the originals");
  assert.equal(await facts.locator("dd").last().textContent(), "7 photos");
  await picture(page, "4-export");
  await exporting.start();
  await exporting.dialog.waitFor({ state: "detached" });
  await queueDone(page, 7);
  await poll("seven Exported tiles", () => tileBadges(page),
    (seen) => seen.filter((t) => t.badge === "Exported").length === 7 && seen.filter((t) => t.badge === "Can’t open").length === 3);
  console.log("piece 2 3 passed: a tick on each selected tile (all, none, one); three tiles show Can’t open; after the Web export seven show Exported");
  const firstExports = new Map();
  for (const name of ACCEPTED) {
    const out = join(samples, `${parse(name).name}_Web.jpg`);
    const report = inspect(out);
    // A photo is never enlarged: camera.dng (188 × 248) keeps its size.
    const original = inspect(join(samples, name));
    assert.equal(Math.max(report.width, report.height), Math.min(2048, Math.max(original.width, original.height)), `${out}: long edge`);
    assert.equal(report.bits, 8, `${out}: bits`);
    assert.match(report.profile ?? "", /^sRGB\b/, `${out}: profile`);
    firstExports.set(out, await sha256(out));
  }
  // The original has a location (GPS, and City and Country in its XMP); the Web template removes it.
  const source = inspect(join(samples, "jpeg-srgb.jpg"));
  assert.equal(source.gps, true, "jpeg-srgb.jpg has GPS");
  assert.ok(LOCATION_NAMES.every((name) => source.xmp.some((key) => key.includes(name))), `jpeg-srgb.jpg: ${JSON.stringify(source.xmp)}`);
  const web = inspect(join(samples, "jpeg-srgb_Web.jpg"));
  assert.ok(web.ifd0.includes("Artist"), `jpeg-srgb_Web.jpg keeps the Artist: ${JSON.stringify(web)}`);
  assert.equal(web.gps, false, "jpeg-srgb_Web.jpg has no GPS");
  assert.deepEqual(web.xmp.filter((key) => LOCATION_NAMES.some((name) => key.includes(name))), [], "jpeg-srgb_Web.jpg: location in XMP");
  passed("Web sRGB 2048 px exported all 7 ready photos: 2048 px long edge (camera.dng's 248 px, never enlarged), 8-bit, sRGB; "
    + "Artist kept; the original's GPS, "
    + "City and Country are gone");

  check = 5;
  // The first export ran in Light; this one runs in Dark (Appearance 5 below compares them).
  assert.equal((await look(page)).theme, "light", "the first export ran in Light");
  await chooseAppearance(page, "Dark", "dark");
  exporting = await chooseTemplate(page, "Web sRGB 2048 px", "Export 7 photos");
  await exporting.start();
  await queueDone(page, 14);
  for (const name of ACCEPTED) await stat(join(samples, `${parse(name).name}_Web-2.jpg`));
  for (const [out, digest] of firstExports) assert.equal(await sha256(out), digest, `${out} was written over`);
  await picture(page, "5-queue");
  passed("the second export made _Web-2 names; the first files are unchanged");

  // Appearance 5: each sample exported in Light and in Dark has the same pixels, size and profile.
  for (const name of ACCEPTED) {
    const inLight = inspect(join(samples, `${parse(name).name}_Web.jpg`), true);
    const inDark = inspect(join(samples, `${parse(name).name}_Web-2.jpg`), true);
    assert.match(inLight.pixelsSha256 ?? "", /^[0-9a-f]{64}$/, `${name}: the pixels' digest`);
    for (const key of ["pixelsSha256", "width", "height", "bits", "profile"]) {
      assert.equal(inDark[key], inLight[key], `${name} exported in Dark and in Light: ${key}`);
    }
  }
  console.log(`appearance 5 passed: all ${ACCEPTED.length} Web sRGB 2048 px exports have the same pixels, size, bits and `
    + "profile in Light and in Dark");

  // The template editor: saveTemplate's message, an own 8-bit TIFF template and its note (R6), Delete.
  await button(page, "Export…").click();
  const dialog = exportDialog(page);
  await dialog.getByRole("button", { name: "New template", exact: true }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("E2E TIFF");
  await dialog.getByLabel("File type", { exact: true }).selectOption("tiff");
  await dialog.getByLabel("Bit depth", { exact: true }).selectOption("8");
  await dialog.getByLabel("Size", { exact: true }).selectOption("long-edge");
  await dialog.getByLabel("Long edge (pixels)", { exact: true }).fill("5");
  await dialog.getByRole("button", { name: "Save template", exact: true }).click();
  await dialog.getByText(LONG_EDGE, { exact: true }).waitFor();
  await picture(page, "5-template-editor");
  await dialog.getByLabel("Long edge (pixels)", { exact: true }).fill("1600");
  await dialog.getByRole("button", { name: "Save template", exact: true }).click();
  const ownTemplate = dialog.getByRole("radio", { name: "E2E TIFF", exact: true });
  await ownTemplate.waitFor();
  assert.ok(await ownTemplate.isChecked(), "the saved template is chosen");
  await dialog.getByText(REDUCED_TIFF, { exact: true }).waitFor();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await dialog.getByRole("group", { name: "Delete template" }).getByRole("button", { name: "Delete", exact: true }).click();
  await ownTemplate.waitFor({ state: "detached" });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await appState(page)).templates.filter((t) => !t.readyMade), [], "the own template is deleted");
  console.log("template editor passed: the long-edge message, an 8-bit TIFF template with its note, Delete");

  // Layers (piece 3): the ready-made layered template, a PSD template made Layered, and TIFF setting it back to Flat.
  await button(page, "Export…").click();
  const layersDialog = exportDialog(page);
  await layersDialog.getByRole("radio", { name: "Photoshop layered PSD", exact: true }).waitFor();
  const layeredReady = (await appState(page)).templates.find((t) => t.id === "ready-photoshop-layered");
  assert.ok(layeredReady && layeredReady.summary.startsWith("PSD 16-bit layered"), "the ready-made layered template");
  await layersDialog.getByRole("button", { name: "New template", exact: true }).click();
  await layersDialog.getByLabel("Name", { exact: true }).fill("E2E Layers");
  await layersDialog.getByLabel("File type", { exact: true }).selectOption("psd");
  const layersChoice = layersDialog.getByLabel("Layers", { exact: true });
  assert.deepEqual(await layersChoice.locator("option").allTextContents(), ["Flat", "Layered (one layer per tool)"]);
  assert.equal(await layersChoice.inputValue(), "flat", "a new PSD template starts Flat");
  await layersChoice.selectOption("layered");
  await layersDialog.getByRole("button", { name: "Save template", exact: true }).click();
  const layersTemplate = layersDialog.getByRole("radio", { name: "E2E Layers", exact: true });
  await layersTemplate.waitFor();
  const layersSaved = (await appState(page)).templates.find((t) => t.name === "E2E Layers");
  assert.ok(layersSaved.summary.startsWith("PSD 16-bit layered"), `the layered summary: ${layersSaved.summary}`);
  assert.equal(layersSaved.body.layers, "layered");
  await layersDialog.getByRole("button", { name: "Edit", exact: true }).click();
  await layersDialog.getByLabel("File type", { exact: true }).selectOption("tiff");
  await layersDialog.getByLabel("Layers", { exact: true }).waitFor({ state: "detached" });
  await layersDialog.getByRole("button", { name: "Save template", exact: true }).click();
  await layersTemplate.waitFor();
  const flatAgain = (await appState(page)).templates.find((t) => t.name === "E2E Layers");
  assert.ok(flatAgain.summary.startsWith("TIFF"), `the TIFF summary: ${flatAgain.summary}`);
  assert.equal(flatAgain.body.layers, "flat");
  await layersDialog.getByRole("button", { name: "Delete", exact: true }).click();
  await layersDialog.getByRole("group", { name: "Delete template" }).getByRole("button", { name: "Delete", exact: true }).click();
  await layersTemplate.waitFor({ state: "detached" });
  await layersDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await layersDialog.waitFor({ state: "detached" });
  assert.deepEqual((await appState(page)).templates.filter((t) => !t.readyMade), [], "the layers template is deleted");
  console.log("template editor layers passed: the ready-made layered template, Layered PSD, TIFF sets Flat, Delete");

  // ---- piece 2: Open folder, the folder check, the layout and the zoom, in the samples session (14 finished exports).
  check = 11;
  // Open folder (8): both Web batches read "7 photos · 7 done"; Open folder opens the folder the photos were saved in.
  const WEB_LINE = "Web sRGB 2048 px · Ultimate Retoucher · 7 photos · 7 done";
  assert.deepEqual(await page.locator(".queue-batch-line").allTextContents(), [WEB_LINE, WEB_LINE], "the two Web batches' lines");
  await page.locator(".queue-batch").first().getByRole("button", { name: "Open folder", exact: true }).click();
  const opened = await poll("Open folder to reach the main process", () => run.app.evaluate(() => globalThis.e2eOpened), (list) => list.length === 1);
  assert.deepEqual(opened.map((path) => resolve(path).toLowerCase()), [resolve(samples).toLowerCase()], "Open folder opens the samples folder");
  console.log(`piece 2 8 passed: the batch line reads “${WEB_LINE}”; Open folder asked the system to open ${opened[0]}`);

  // Folder check (7): the template's folder is gone when Export is pressed.
  const goneFolder = join(runDir, "gone-folder");
  await mkdir(goneFolder);
  await button(page, "Export…").click();
  const folderDialog = exportDialog(page);
  await folderDialog.getByRole("button", { name: "New template", exact: true }).click();
  await folderDialog.getByLabel("Name", { exact: true }).fill("E2E folder");
  await folderDialog.getByRole("radio", { name: "In a chosen folder", exact: true }).check();
  await answerOpenDialog(run, [goneFolder]);
  await folderDialog.getByRole("button", { name: "Choose…", exact: true }).click();
  await folderDialog.getByText(goneFolder, { exact: true }).waitFor();
  await folderDialog.getByRole("button", { name: "Save template", exact: true }).click();
  const folderTemplate = folderDialog.getByRole("radio", { name: "E2E folder", exact: true });
  await folderTemplate.waitFor();
  assert.ok(await folderTemplate.isChecked(), "the folder template is chosen");
  assert.equal(await folderDialog.getByRole("region", { name: "This export", exact: true }).locator("dd").nth(FOLDER_FACT).textContent(), goneFolder,
    "the dialog shows the chosen folder");
  await rm(goneFolder, { recursive: true });
  const queuedBefore = (await queueItems(page)).length;
  await folderDialog.getByRole("button", { name: "Export 7 photos", exact: true }).click();
  await folderDialog.getByRole("alert").filter({ hasText: "isn’t there anymore" }).waitFor();
  assert.equal(await folderDialog.getByRole("alert").textContent(),
    "The folder “gone-folder” isn’t there anymore. Edit the template or make a new one.");
  assert.ok(await folderDialog.isVisible(), "the dialog stays open");
  assert.equal((await queueItems(page)).length, queuedBefore, "nothing was queued");
  assert.equal((await appState(page)).exports.recent.length, queuedBefore, "the main process queued nothing either");
  await folderDialog.getByRole("button", { name: "Delete", exact: true }).click();
  await folderDialog.getByRole("group", { name: "Delete template" }).getByRole("button", { name: "Delete", exact: true }).click();
  await folderTemplate.waitFor({ state: "detached" });
  await folderDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await folderDialog.waitFor({ state: "detached" });
  console.log("piece 2 7 passed: with the chosen folder deleted, Export says the folder isn’t there anymore, the dialog stays open and "
    + `the queue still has ${queuedBefore} items; the This export box has ${EXPORT_LABELS.join(", ")}`);

  // Layout (4): at 1280 × 800 with a photo open, nothing leaves the window or overlaps.
  check = 12;
  await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800));
  await poll("the window at 1280 × 800", () => page.evaluate(() => [innerWidth, innerHeight]), (size) => size[0] === 1280 && size[1] === 800, 10 * SECOND, 100);
  await page.keyboard.press("Escape");
  await tile(page, "tiff-prophoto-16.tif").dblclick();
  await poll("the screen copy to load", () => loadedWidth(page.locator(".stage-image")), (width) => width > 0);
  const PARTS = { bar: ".view-bar", stage: ".stage", info: "aside.info", strip: ".photo-strip", queue: "section.queue" };
  const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const arranged = async (want) => {
    const { window: size, boxes } = await boxesOf(page, PARTS);
    for (const [name, box] of Object.entries(boxes)) {
      if (!want.includes(name)) {
        assert.equal(box, null, `${name} is not shown`);
        continue;
      }
      assert.ok(box, `${name} is shown`);
      assert.ok(box.left >= -0.5 && box.top >= -0.5 && box.right <= size.width + 0.5 && box.bottom <= size.height + 0.5,
        `${name} is inside the ${size.width} × ${size.height} window: ${JSON.stringify(box)}`);
      assert.ok(box.width > 0 && box.height > 0, `${name} has a size`);
    }
    const shown = want.map((name) => [name, boxes[name]]);
    for (const [i, [nameA, a]] of shown.entries()) {
      for (const [nameB, b] of shown.slice(i + 1)) assert.ok(!overlap(a, b), `${nameA} and ${nameB} overlap: ${JSON.stringify([a, b])}`);
    }
    return boxes;
  };
  const full = await arranged(["bar", "stage", "info", "strip", "queue"]);
  assert.deepEqual(await sidewaysScroll(page, [".workspace", ".queue", ".view-bar"]), [], "nothing scrolls sideways");
  await picture(page, "3-photo-queue");
  await button(page, "Hide panel").click();
  const withoutPanel = await arranged(["bar", "stage", "strip", "queue"]);
  assert.ok(withoutPanel.stage.width > full.stage.width + 100, "the stage grows when the panel is hidden");
  await button(page, "Show panel").click();
  await button(page, "Hide strip").click();
  const withoutStrip = await arranged(["bar", "stage", "info", "queue"]);
  assert.ok(withoutStrip.stage.height > full.stage.height + 40, "the stage grows when the strip is hidden");
  await button(page, "Show strip").click();
  await arranged(["bar", "stage", "info", "strip", "queue"]);

  // Zoom (5): Fit, Zoom in to the largest, a drag that never shows an edge, and 0 for Fit again.
  check = 13;
  assert.match(await zoomText(page), /^Fit · \d+%$/, "Fit shows its percent");
  const zoomInButton = page.getByRole("button", { name: "Zoom in", exact: true });
  let zoomed = await zoomText(page);
  for (let step = 0; step < 12; step += 1) {
    if (await zoomInButton.isDisabled()) break;
    await zoomInButton.click();
    await sleep(100);
    zoomed = await zoomText(page);
  }
  assert.equal(await zoomInButton.isDisabled(), true, "Zoom in is disabled at the largest scale");
  assert.equal(zoomed, "85%", "Zoom in stops at the screen copy's size (2560 of 3000 px)");
  await picture(page, "3-zoom");
  const imageAgainstStage = () => page.evaluate(() => {
    const stage = document.querySelector(".stage");
    const style = getComputedStyle(stage);
    const edge = stage.getBoundingClientRect();
    const inset = (side) => parseFloat(style[`padding${side}`]) + parseFloat(style[`border${side}Width`]);
    const content = { left: edge.left + inset("Left"), top: edge.top + inset("Top"), right: edge.right - inset("Right"), bottom: edge.bottom - inset("Bottom") };
    const { left, top, right, bottom } = document.querySelector(".stage-image").getBoundingClientRect();
    return { content, image: { left, top, right, bottom } };
  });
  const covers = ({ content, image }, when) => assert.ok(
    image.left <= content.left + 1 && image.top <= content.top + 1 && image.right >= content.right - 1 && image.bottom >= content.bottom - 1,
    `${when}: an edge of the photo is inside the stage ${JSON.stringify({ content, image })}`);
  const dragged = async (from, to) => {
    await page.mouse.move(from[0], from[1]);
    await page.mouse.down();
    await page.mouse.move(to[0], to[1], { steps: 8 });
    await page.mouse.up();
  };
  const start = await imageAgainstStage();
  covers(start, "before the drag");
  const middle = [(start.content.left + start.content.right) / 2, (start.content.top + start.content.bottom) / 2];
  await dragged(middle, [middle[0] - 120, middle[1] - 80]);
  const moved = await imageAgainstStage();
  assert.ok(moved.image.left < start.image.left - 50 && moved.image.top < start.image.top - 30, `the drag moved the photo ${JSON.stringify([start.image, moved.image])}`);
  covers(moved, "after a small drag");
  for (const [from, to, when] of [
    [[start.content.left + 40, start.content.top + 40], [start.content.right - 40, start.content.bottom - 40], "dragged far down and right"],
    [[start.content.right - 40, start.content.bottom - 40], [start.content.left + 40, start.content.top + 40], "dragged far up and left"],
  ]) {
    await dragged(from, to);
    await dragged(from, to);
    covers(await imageAgainstStage(), when);
  }
  await page.keyboard.press("0");
  await poll("Fit after the 0 key", () => zoomText(page), (text) => /^Fit · \d+%$/.test(text), 10 * SECOND, 100);
  console.log("piece 2 5 passed: Fit reads “Fit · n%”; Zoom in stops at 85%; a drag moves the photo and no edge of it comes inside the "
    + "stage; the 0 key gives Fit again");

  // Zoom survives (6): a resize, a theme change and an export that changes the queue leave the view as it was.
  check = 14;
  zoomed = await zoomText(page);
  for (let step = 0; step < 12 && zoomed !== "85%"; step += 1) {
    await zoomInButton.click();
    await sleep(100);
    zoomed = await zoomText(page);
  }
  assert.equal(zoomed, "85%");
  await button(page, "Hide panel").click();
  const kept = await viewKept(page);
  assert.deepEqual(kept, { zoom: "85%", photo: "tiff-prophoto-16.tif", selected: ["tiff-prophoto-16.tif"], panel: "hidden", panelButton: "Show panel" });
  for (const [width, height] of [[1100, 760], [1280, 800]]) {
    await run.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]), [width, height]);
    await poll(`the window at ${width} × ${height}`, () => page.evaluate(() => [innerWidth, innerHeight]), (size) => size[0] === width && size[1] === height, 10 * SECOND, 100);
    await sleep(300);
    assert.deepEqual(await viewKept(page), kept, `after resizing to ${width} × ${height}`);
  }
  const nowTheme = (await look(page)).theme;
  const switchTo = nowTheme === "dark" ? "light" : "dark";
  await chooseAppearance(page, CHOICE[switchTo], switchTo);
  assert.deepEqual(await viewKept(page), kept, "after the theme change");
  exporting = await chooseTemplate(page, "Web sRGB 2048 px", "Export 1 photo");
  await exporting.start();
  await exporting.dialog.waitFor({ state: "detached" });
  const sampled = new Set();
  const finished = Date.now() + 5 * MINUTE;
  for (;;) {
    assert.deepEqual(await viewKept(page), kept, "while the queue changes");
    const items = await queueItems(page);
    for (const item of items) sampled.add(`${item.status}`);
    if (items.length === 14 + ZOOM_EXPORTS && items.every((item) => item.status === "done")) break;
    assert.ok(Date.now() < finished, `the zoom export finished: ${JSON.stringify(items.map((item) => item.status))}`);
    await sleep(50);
  }
  await sleep(300);
  assert.deepEqual(await viewKept(page), kept, "after the queue is done");
  await picture(page, "3-zoom-after-export");
  await button(page, "Show panel").click();
  console.log(`piece 2 6 passed: at 85% with the panel hidden, a resize to 1100 × 760 and back, a switch to ${switchTo}, and an export `
    + "of the photo (the queue went through waiting, exporting and done) left the zoom text, the photo, the selection and the panel as they were");
  await page.keyboard.press("Escape"); // closes the photo
  await page.keyboard.press("Escape"); // nothing selected
  await poll("nothing selected", () => tiles(page), (seen) => seen.length === photoCount && seen.every((t) => t.selected === "false"));

  check = 6;
  await button(page, "Sessions").click();
  await answerOpenDialog(run, [nonAscii]);
  await button(page, "Choose folder").click();
  await lastImport(page).getByRole("button", { name: "Open session · 1 photo", exact: true }).click();
  await sessionTitle(page, NON_ASCII).waitFor();
  await photosAre(page, { "jpeg-srgb.jpg": "ready" });
  exporting = await chooseTemplate(page, "Client JPEG full size", "Export 1 photo");
  await exporting.start();
  await queueDone(page, 1);
  const final = inspect(join(nonAscii, "jpeg-srgb_Final.jpg"));
  assert.deepEqual([final.width, final.height, final.bits], [3000, 2000, 8], "jpeg-srgb_Final.jpg: full size, 8-bit");
  // A one-photo session opens its photo with the strip hidden; Show strip brings it.
  await tile(page, "jpeg-srgb.jpg").dblclick();
  await page.locator(".stage-image").waitFor();
  assert.equal(await page.getByRole("listbox", { name: "Photos" }).count(), 0, "no strip in a one-photo session");
  await button(page, "Show strip").waitFor();
  await button(page, "Show strip").click();
  await page.getByRole("listbox", { name: "Photos", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  console.log(`piece 2 4 passed: at 1280 × 800 the view bar, stage, info panel, strip and queue are inside the window and don’t overlap; `
    + `Hide panel and Hide strip make the stage ${withoutPanel.stage.width - full.stage.width} px wider and ${withoutStrip.stage.height - full.stage.height} px taller; `
    + `“${NON_ASCII}” (one photo) opens with the strip hidden`);
  passed(`a session from “${NON_ASCII}” exported with Client JPEG full size`);
  // For Appearance 3 after the relaunch: the theme the computer does not have is chosen, so it can only come from the
  // saved choice.
  await chooseAppearance(page, CHOICE[otherTheme], otherTheme);

  // R40: closing the window or quitting while exports are waiting or working asks first. Seven full-size 16-bit TIFFs
  // take the engine some seconds each, so most are still to do when the window is closed.
  await button(page, "Sessions").click();
  await page.getByRole("listitem").filter({ hasText: "samples" }).first().getByRole("button", { name: "Open", exact: true }).click();
  await sessionTitle(page, "samples").waitFor();
  exporting = await chooseTemplate(page, "Print Adobe RGB 16-bit TIFF", "Export 7 photos");
  await exporting.start();
  await exporting.dialog.waitFor({ state: "detached" });
  await poll("a Print export to start", () => queueItems(page), (items) => items.some((item) => item.status === "working"));
  const asked = (await messageBoxes(run)).length;
  await answerMessageBox(run, "Keep working");
  await run.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
  const closing = (await poll("the question on closing", () => messageBoxes(run), (boxes) => boxes.length === asked + 1, 30 * SECOND)).at(-1);
  assert.match(closing.message, QUIT_QUESTION);
  assert.deepEqual([closing.title, closing.detail, closing.buttons], [null, null, ["Quit", "Keep working"]]);
  assert.equal(await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1, "Keep working keeps the window");
  await sessionTitle(page, "samples").waitFor();
  assert.ok((await queueItems(page)).some((item) => ["waiting", "working"].includes(item.status)), "exports are still to do");
  await picture(page, "6-keep-working");
  // Quit: the question again, and this time the app quits.
  await answerMessageBox(run, "Quit");
  const quitting = run;
  await quit(run);
  run = null;
  const answers = quitting.output.join("").match(/E2E message box answered "[^"]*"/g);
  assert.deepEqual(answers, ['E2E message box answered "Keep working"', 'E2E message box answered "Quit"'], "the questions on closing and on quitting");
  console.log(`quit with exports to do passed: “${closing.message}” asked on closing (Keep working kept the window) and on quitting (Quit)`);

  // Quitting is clean and a second launch works (Task 15: the will-quit cycle).
  run = await launch();
  page = run.page;
  // Appearance 3: the theme opposite to the computer's was saved, so the page has it as soon as it has loaded, and
  // the main process made the window in its page colour.
  await page.waitForURL("retouch://app/", { waitUntil: "domcontentloaded", timeout: MINUTE });
  assert.deepEqual(await look(page), { theme: otherTheme, page: PAGE[otherTheme] }, `the relaunched window is ${otherTheme} from the start`);
  assert.deepEqual(await nativeLook(run), { source: otherTheme, dark: otherTheme === "dark", window: WINDOW_COLOUR[otherTheme] },
    `the saved ${CHOICE[otherTheme]} is applied`);
  await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });
  assert.deepEqual(await appearanceItems(page), chosen(CHOICE[otherTheme]));
  console.log(`appearance 3 passed: relaunched with ${CHOICE[otherTheme]} saved while the computer is ${computerTheme}: `
    + `data-theme ${otherTheme} and page ${PAGE[otherTheme]} at load, window ${WINDOW_COLOUR[otherTheme]}, `
    + `themeSource ${otherTheme}, ${CHOICE[otherTheme]} checked`);
  for (const name of [NON_ASCII, "samples"]) await page.getByRole("listitem").filter({ hasText: name }).first().waitFor();
  await picture(page, "6-sessions");
  refresh();
  console.log("quit and relaunch passed: no error box, exit code 0, no process left, the sessions are back");

  // The exports the quit ended wait in the queue, which is paused; Resume runs them on the same rows (R40, R25).
  await page.getByRole("listitem").filter({ hasText: "samples" }).first().getByRole("button", { name: "Open", exact: true }).click();
  await sessionTitle(page, "samples").waitFor();
  const waiting = (await poll("the waiting Print exports", () => queueItems(page),
    (items) => items.length === 21 + ZOOM_EXPORTS && items.every((item) => ["done", "waiting"].includes(item.status)))).filter((item) => item.status === "waiting");
  assert.ok(waiting.length >= 2, `more than one export waits: ${waiting.length}`);
  await page.locator(".queue-paused").filter({ hasText: `Export paused: ${waiting.length} photos left.` }).waitFor();
  assert.deepEqual((await readdir(samples)).filter((name) => PART.test(name)), [], "part files in samples");
  await picture(page, "6-paused");
  await button(page, "Resume with Ultimate Retoucher").click();
  await queueDone(page, 21 + ZOOM_EXPORTS);
  for (const name of ACCEPTED) await stat(join(samples, `${parse(name).name}_Print.tif`));
  const prints = (await readdir(samples)).filter((name) => name.includes("_Print"));
  assert.equal(prints.length, ACCEPTED.length, `one Print TIFF each: ${prints.join(", ")}`);
  console.log(`Resume passed: ${waiting.length} waiting exports ran; each photo has one _Print.tif`);

  check = 7;
  const before = inspect(editCopy, true);
  await handOver(editCopy);
  await sessionTitle(page, LIGHTROOM_NAME).waitFor();
  await photosAre(page, { [EDIT_COPY]: "ready" });
  await tile(page, EDIT_COPY).click();
  await info(page).getByText("From Lightroom", { exact: true }).waitFor();
  await photoCacheIsApart(page);
  await picture(page, "7-lightroom");
  // R29: a Lightroom session takes photos from Lightroom only.
  assert.equal(await button(page, "Add photos…").count(), 0, "a Lightroom session offers no Add photos…");
  const lightroom = (await appState(page)).current;
  const added = await page.evaluate((id) => window.retouch.addPhotos(id), lightroom.id);
  assert.deepEqual(added, { ok: false, code: "lightroom_session", message: LIGHTROOM_SESSION });
  // R35: a Lightroom photo can't be pointed at another file (before any Open dialog).
  const relinked = await page.evaluate((id) => window.retouch.relinkPhoto(id), lightroom.photos[0].id);
  assert.deepEqual(relinked, { ok: false, code: "lightroom_session", message: LIGHTROOM_SESSION });
  passed(`the second launch handed the file over and quit; “${lightroom.name}” opened with it; Add photos and Find… `
    + "are refused there");

  check = 8;
  const copyBefore = { sha: await sha256(editCopy), time: (await stat(editCopy)).mtimeMs };
  await page.keyboard.press("Escape"); // nothing selected: every ready photo
  // R35: Save back asks first; Cancel does nothing.
  let asked8 = (await messageBoxes(run)).length;
  await answerMessageBox(run, "Cancel");
  await button(page, "Save back to Lightroom").click();
  let question = (await poll("the Save back question", () => messageBoxes(run), (boxes) => boxes.length === asked8 + 1)).at(-1);
  assert.deepEqual(question, SAVE_BACK_QUESTION);
  assert.deepEqual((await appState(page)).exports.recent, [], "Cancel queued nothing");
  assert.equal(await sha256(editCopy), copyBefore.sha, "Cancel left the copy alone");
  // Save back goes ahead.
  asked8 += 1;
  await answerMessageBox(run, "Save back");
  await button(page, "Save back to Lightroom").click();
  question = (await poll("the Save back question", () => messageBoxes(run), (boxes) => boxes.length === asked8 + 1)).at(-1);
  assert.deepEqual(question, SAVE_BACK_QUESTION);
  const saved = await queueDone(page, 1);
  assert.equal(saved[0].kind, "save-back");
  const copyAfter = { sha: await sha256(editCopy), time: (await stat(editCopy)).mtimeMs };
  assert.ok(copyAfter.sha !== copyBefore.sha || copyAfter.time !== copyBefore.time, "Save back didn’t write the copy");
  const after = inspect(editCopy, true);
  for (const key of ["format", "width", "height", "bits", "profile", "pixelsSha256"]) {
    assert.equal(after[key], before[key], `the saved-back copy's ${key}`);
  }
  // R36: Lightroom wrote its copy again after Save back; the next Save back leaves it alone.
  const savedBytes = await readFile(editCopy);
  await appendFile(editCopy, "x");
  const changedSha = await sha256(editCopy);
  asked8 += 1;
  await answerMessageBox(run, "Save back");
  await button(page, "Save back to Lightroom").click();
  await poll("the Save back question", () => messageBoxes(run), (boxes) => boxes.length === asked8 + 1);
  const refused = await poll("the refused Save back", () => queueItems(page),
    (items) => items.length === 2 && ["failed", "done"].includes(items[0].status));
  assert.equal(refused[0].status, "failed", `the second Save back: ${refused[0].text}`);
  assert.ok(refused[0].text.includes(LIGHTROOM_CHANGED), `it says why: ${refused[0].text}`);
  assert.equal(await sha256(editCopy), changedSha, "the changed copy was written over");
  assert.deepEqual(await readdir(join(runDir, "lightroom")), [EDIT_COPY], "a part file was left beside the copy");
  await picture(page, "8-changed");
  await writeFile(editCopy, savedBytes); // as the first Save back left it, for the arrival in check 9
  passed("Save back asked first (Cancel did nothing); it wrote the copy and kept its size, bits, profile and pixels; "
    + "a copy Lightroom changed afterwards was left alone");

  check = 9;
  const snapshotFolders = (await readdir(join(userData, "snapshots"))).filter((name) => !name.startsWith("."));
  assert.equal(snapshotFolders.length, 1, `one snapshot: ${snapshotFolders}`);
  const snapshot = join(userData, "snapshots", snapshotFolders[0], EDIT_COPY);
  const snapshotTime = (await stat(snapshot)).mtimeMs;
  await button(page, "Sessions").click();
  await page.getByRole("listitem").filter({ hasText: lightroom.name }).first().waitFor();
  await handOver(editCopy);
  await sessionTitle(page, lightroom.name).waitFor();
  await photosAre(page, { [EDIT_COPY]: "ready" });
  assert.equal((await stat(snapshot)).mtimeMs, snapshotTime, "the snapshot was written again");
  passed("the same file arrived again; its snapshot is unchanged");

  // Dropped files (Task 15: pathsFor through contextBridge with real File objects), on each kind of screen.
  // R29: a drop on a Lightroom session starts a new session.
  await dropFiles(page, [join(samples, "webp.webp")], ".session-view");
  await sessionTitle(page, PHOTOS_NAME).waitFor();
  await photosAre(page, { "webp.webp": "ready" });
  const droppedSession = (await appState(page)).current;
  assert.equal(droppedSession.kind, "folder");
  // A drop on a folder session adds to it.
  await dropFiles(page, [join(samples, "png-16.png")], ".session-view");
  await photosAre(page, { "webp.webp": "ready", "png-16.png": "ready" });
  assert.equal((await appState(page)).current.id, droppedSession.id, "the drop added to the open session");
  // A drop on the sessions screen starts a new session.
  await button(page, "Sessions").click();
  await page.getByText(EMPTY, { exact: true }).waitFor();
  await dropFiles(page, [join(samples, "jpeg-no-profile.jpg")], ".sessions-screen");
  // Importing from the Import screen doesn't open the session: the panel offers it.
  await lastImport(page).getByRole("heading", { name: "Last import · 1 file", exact: true }).waitFor();
  assert.equal((await appState(page)).current, null, "a drop on the Import screen opens nothing");
  await lastImport(page).getByRole("button", { name: "Open session · 1 photo", exact: true }).click();
  await sessionTitle(page, PHOTOS_NAME).waitFor();
  await photosAre(page, { "jpeg-no-profile.jpg": "ready" });
  assert.notEqual((await appState(page)).current.id, droppedSession.id, "the drop started a new session");
  console.log("drops passed: pathsFor gave the real paths; Lightroom session → new session, folder session → added, "
    + "sessions screen → new session");

  // Rename (click the session name) and Remove (on the sessions screen, after a question).
  await page.getByRole("heading", { level: 1 }).getByRole("button").click();
  await page.getByRole("textbox", { name: "Session name" }).fill("E2E dropped");
  await page.keyboard.press("Enter");
  await sessionTitle(page, "E2E dropped").waitFor();
  await button(page, "Sessions").click();
  const row = page.getByRole("listitem").filter({ hasText: "E2E dropped" });
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await row.getByRole("group", { name: "Remove this session" }).getByRole("button", { name: "Remove", exact: true }).click();
  await row.waitFor({ state: "detached" });
  assert.ok(!(await appState(page)).sessions.some((s) => s.name === "E2E dropped"), "the session is removed");
  await stat(join(samples, "jpeg-no-profile.jpg")); // its photo stays on disk
  console.log("rename and remove passed");

  // A state the window can't show (here, one with no sessions list) shows the plain message, not an empty window; Try
  // again shows the sessions again. React reports the error it caught as a console error: only that one is expected.
  const problemsSoFar = run.problems.length;
  const isCaught = (problem) => problem.startsWith("error: ") && problem.includes(THROWN);
  await run.app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send("retouch:state", { sessions: null, current: null });
  });
  await page.getByRole("alert").filter({ hasText: GENERIC }).waitFor();
  await poll("the caught error in the console", () => run.problems.slice(problemsSoFar), (seen) => seen.some(isCaught), 30 * SECOND);
  await picture(page, "8-error");
  await button(page, "Try again").click();
  await page.getByRole("heading", { level: 2, name: "Sessions", exact: true }).waitFor();
  // Any other problem stays, and fails the run at the next quit.
  run.problems.splice(problemsSoFar, Infinity, ...run.problems.slice(problemsSoFar).filter((problem) => !isCaught(problem)));
  console.log("error boundary passed: a broken state shows the plain message; Try again brings the sessions back");

  // Long names (9): a name in other alphabets and 120 more letters wraps or ends in “…”, with the full name in the title.
  check = 15;
  await answerOpenDialog(run, [join(longNames, LONG_NAME)]);
  await button(page, "Choose files").click();
  await lastImport(page).getByRole("heading", { name: "Last import · 1 file", exact: true }).waitFor();
  const longRow = lastImport(page).locator(".import-file-name");
  assert.equal(await longRow.getAttribute("title"), LONG_NAME, "the panel's row has the full name as its title");
  assert.equal(await longRow.textContent(), LONG_NAME);
  assert.deepEqual(await sidewaysScroll(page, [".sessions", ".sessions-left", ".import-panel", ".import-files", ".import-file"]), [],
    "the Import screen scrolls sideways");
  await lastImport(page).getByRole("button", { name: /^Open session/ }).click();
  await sessionTitle(page, PHOTOS_NAME).waitFor();
  await photosAre(page, { [LONG_NAME]: "ready" });
  const longTile = tile(page, LONG_NAME);
  assert.equal(await longTile.getAttribute("title"), LONG_NAME, "the tile's title is the full name");
  assert.deepEqual(await sidewaysScroll(page, [".workspace", ".photo-grid", ".tile", ".banner", ".topbar"]), [], "the grid scrolls sideways");
  await longTile.dblclick();
  await page.locator(".stage-image").waitFor();
  await button(page, "Show strip").click();
  await page.locator(".photo-strip").waitFor();
  assert.equal(await page.locator(".photo-strip .tile").getAttribute("title"), LONG_NAME, "the strip's tile has the full name as its title");
  assert.equal(await page.locator(".stage-image").getAttribute("alt"), LONG_NAME, "the photo's accessible name is the full name");
  assert.deepEqual(await sidewaysScroll(page, [".workspace", ".photo-strip", ".info", ".view-bar", ".banner", ".topbar"]), [],
    "the photo view scrolls sideways");
  console.log("piece 2 9 passed: a photo named “Zoë Зоя 写真 ” + 120 letters shows in the Last import panel, the tile and the strip with "
    + "its full name in the title and no sideways scroll");

  check = 10;
  for (const [file, digest] of originals) assert.equal(await sha256(file), digest, `${file} changed`);
  passed(`all ${originals.size} sample originals are unchanged`);

  await quit(run);
  run = null;
  console.log("foundation: all checks passed");
} catch (error) {
  console.error(`foundation: check ${check} failed`);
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
