// The Camera RAW run: the real app (the image engine run from source) opens the generated camera.dng (a RAW file with no
// embedded preview), shows Developing… on its tile and in the view until the developed picture comes, then drives the
// Camera RAW row by the names on screen: Profile, Light, Colour, the eyedropper and the Resets. It reads the developed
// working copy and the exports back with the engine, leaves the photo with a change still waiting, and opens it again, and
// quits the app with one still waiting, and starts it again.
//
// Needs UR_ENGINE_PYTHON (the engine's Python), UR_ENGINE_ROOT (the engine folder; an engine of protocol 13) and UR_E2E_DIR,
// a folder under UR_E2E_ROOT (on Windows by default D:\build\tmp\ur-foundation\). The run works in the new folder `raw`
// inside it, which must not exist yet, so it can follow foundation.mjs, tools.mjs and hand-tools.mjs in the same
// UR_E2E_DIR. Everything it writes goes inside that folder: the samples made by desktop.ur_engine.make_samples (never a
// client photo), the exports and the app's user data.
// It also needs, as eyes.mjs does (it names what is missing and stops before it starts or writes anything):
//   UR_LICENCE_KEYS    the dev key list (JSON [{kid, publicKey}]) the controller supplies; passed to the app, never printed
//   UR_E2E_SIGNED_IN   a user data folder an earlier e2e/licence.mjs run left signed in. An export needs a licence:
//                      device-key.bin, licence.bin and Local State are copied from it into the run's own user data, never
//                      read, printed or written back.
// The app starts with an unreachable server and website origin (http://127.0.0.1:1), so it never talks to the server and
// spends nothing on the account: the copied licence holds offline until its expiry.
// UR_RAW_SAMPLE (optional) names a real RAW file (a Canon EOS R6 CR3). It is read in place, never copied, and never named
// in the output; its export goes into the run folder, and the run prints only `private sample passed` for it.
// UR_E2E_FAIL_AFTER=<n>, only for testing the clean-up, makes the run fail right after check n.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { _electron } from "playwright-core";
import { appEnv, BLOWN_POINT, channelMeans, developedWith, GREY_ANSWER, GREY_POINT, LICENCE_FILES, missingSettings } from "./raw-helpers.mjs";

// Fail fast: before anything is launched or written.
const REQUIRED = ["UR_ENGINE_PYTHON", "UR_ENGINE_ROOT", "UR_E2E_DIR", "UR_LICENCE_KEYS", "UR_E2E_SIGNED_IN"];
const missing = missingSettings(REQUIRED, process.env);
if (missing.length > 0) {
  console.error(`raw: set ${missing.join(", ")} (see the header of e2e/raw.mjs). Nothing was started and nothing was written.`);
  process.exit(1);
}

const ENGINE_READY = "The image engine is ready.";
const DNG = "camera.dng";
const SECTION = "Camera RAW";
const DEVELOPING = "Developing…";
const CAMERA = "Ultimate Retoucher Sample DNG";
const NO_PROFILE = "No matching profile for this camera yet. Neutral is used.";
const PICK = "Pick a neutral point";
const PICK_LINE = "Click a neutral grey or white area in the photo.";
const TOO_BRIGHT = "That point is too bright to read. Pick a grey or white area that is not blown out.";
/** The controls of each group, by the names on screen. */
const LIGHT = ["Exposure", "Contrast", "Highlights", "Shadows", "Whites", "Blacks"];
const COLOUR = ["Temperature", "Tint"];
/** What a photo with nothing changed has stored, and what "Reset all" gives. */
const NO_LIGHT = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 };
const DEFAULTS = { light: NO_LIGHT, wb: { mode: "asShot" } };
const PRINT = "Print Adobe RGB 16-bit TIFF";
/** What Photo info says of camera.dng: its developed frame, upright (orientation 6). */
const DNG_FACTS = {
  Format: "Camera RAW (DNG)", Camera: CAMERA, Size: "188 × 248 px", "Bit depth": "16-bit", "Colour profile": "ProPhoto RGB",
};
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
const runDir = join(base, "raw");
// resolve() drops the trailing separator, which Electron on Windows does not accept.
const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const userData = join(runDir, "user-data");
/** What a signed-in user data folder needs to be signed in here too is copied from here: `LICENCE_FILES`. */
const signedIn = resolve(need("UR_E2E_SIGNED_IN"));
const samples = join(runDir, "samples");
const photos = join(runDir, "raw-photos");
const dngFile = join(photos, DNG);
const exportsDir = join(runDir, "exports");
/** The private RAW file, read in place (optional). */
const privateSample = process.env.UR_RAW_SAMPLE ? resolve(process.env.UR_RAW_SAMPLE) : null;
// No Python byte-code files are written next to the engine's source: the run writes only inside the run folder.
const env = appEnv(process.env, { UR_USER_DATA: userData, UR_ENGINE_PYTHON: python, UR_ENGINE_ROOT: engineRoot, PYTHONDONTWRITEBYTECODE: "1" });

// ---------------------------------------------------------------- small tools

const sha256 = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");

/** Runs the engine's Python with these arguments from the backend folder; `what` names it in a failure. */
function runPython(what, args) {
  const run = spawnSync(python, args, { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
  if (run.error) throw run.error;
  assert.equal(run.status, 0, `${what} failed:\n${run.stdout}${run.stderr}`);
  return run.stdout;
}
/** Runs one of the engine's command-line tools (`python -m <module> …`). */
const engineTool = (module, args) => runPython(`${module} ${args.join(" ")}`, ["-m", module, ...args]);

/** What `desktop.ur_engine.inspect` reads from a file: format, width, height, bits, profile, ifd0, gps, xmp (and pixelsSha256). */
const inspect = (file, pixels = false) =>
  JSON.parse(engineTool("desktop.ur_engine.inspect", [file, ...(pixels ? ["--pixels"] : [])]).trim().split("\n").at(-1));
/** The mean of a picture file's samples, in the file's own depth. */
const meanOf = (file) => Number(runPython("The mean of a picture", ["-c", "import cv2, sys; print(cv2.imread(sys.argv[1], cv2.IMREAD_UNCHANGED).mean())", file]));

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
    console.error(`raw: stopped by ${signal}`);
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
    // The recipes the window sends (setRaw) are counted, and these three calls are listed in the order they came. The
    // handlers are wrapped in Electron's own table of handle() functions; the run fails if that table is not there.
    // While e2eLateAnswers is above 0, setRaw answers that many ms after its handler has run, and its answer is listed too.
    globalThis.e2eSetRaw = 0;
    globalThis.e2eCalls = [];
    globalThis.e2eLateAnswers = 0;
    const handlers = ipcMain._invokeHandlers;
    for (const name of ["setRaw", "rawNeutral", "exportPhotos"]) {
      const handler = handlers?.get(`retouch:${name}`);
      if (typeof handler !== "function") throw new Error(`E2E: no ${name} handler to wrap`);
      handlers.set(`retouch:${name}`, (...args) => {
        globalThis.e2eCalls.push(name);
        if (name === "setRaw") globalThis.e2eSetRaw += 1;
        const answer = handler(...args);
        const late = globalThis.e2eLateAnswers;
        if (name !== "setRaw" || late === 0) return answer;
        return Promise.resolve(answer).then(async (result) => {
          await new Promise((resolve) => { setTimeout(resolve, late); });
          globalThis.e2eCalls.push("setRaw answered");
          return result;
        });
      });
    }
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

/**
 * Quits the app as a customer would, and checks it went cleanly: no error box, exit code 0, no process left. `last` is done
 * right before the app is told to quit, after everything here that takes time.
 */
async function quit(run, last = async () => {}) {
  const recorded = refresh().map(describe);
  assert.ok(recorded.some((name) => /^electron/i.test(name)) && recorded.some((name) => /^python/i.test(name)),
    `the app's Electron and engine processes are recorded: ${recorded.join(", ")}`);
  assert.deepEqual(run.problems, [], "The window logged errors or warnings.");
  console.log(`requests, all retouch://: ${(await requestsAreLocal(run)).join(", ")}`);
  const shell = run.app.process();
  await last();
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
const appState = (page) => page.evaluate(async () => {
  const result = await window.retouch.getState();
  return result.ok ? result.value : null;
});
const queueItems = (page) => page.locator("[aria-label=\"Export queue\"] li.queue-item").evaluateAll((nodes) =>
  nodes.map((node) => ({ status: node.dataset.status, text: node.textContent })));
const section = (page) => page.getByRole("group", { name: SECTION, exact: true });
const sectionLine = async (page) => (await section(page).locator(".tool-state p").textContent()).trim();
/** The parts of one control, by its label: its slider and its number box. */
const sliderOf = (page, label) => section(page).getByRole("slider", { name: label, exact: true });
const boxOf = (page, label) => section(page).getByRole("textbox", { name: `${label} value`, exact: true });
/** What a control's number box says. */
const shownIn = (page, label) => boxOf(page, label).inputValue();
/** A Reset by what it resets: "all", a group ("Light", "Colour") or a control's label. */
const resetOf = (page, name) => section(page).getByRole("button", { name: `Reset ${name}`, exact: true });
const listOf = (page, label) => section(page).getByRole("combobox", { name: label, exact: true });
/** The entry a list shows. */
const chosenIn = (page, label) => listOf(page, label).evaluate((list) => list.selectedOptions[0]?.textContent ?? null);
const pickButton = (page) => section(page).getByRole("button", { name: PICK, exact: true });
const pickLine = (page) => page.locator(".raw-pick-line");
/** The name of the control that has the focus, as a screen reader would say it. */
const focusedName = (page) => page.evaluate(() => {
  const element = document.activeElement;
  return element.getAttribute("aria-label") ?? element.labels?.[0]?.textContent ?? element.textContent;
});
const neutralTag = (page) => page.locator(".view-bar [data-raw-label=\"neutral\"]");
/** What the view shows now: the screen copy's address and whether it has loaded. */
const shownImage = (page) => page.evaluate(() => {
  const img = document.querySelector(".stage-image");
  return img ? { src: img.getAttribute("src"), loaded: img.complete && img.naturalWidth > 0 } : null;
});

/** The photo `name` as the app has it now. */
async function photoNow(page, name = DNG) {
  const photo = (await appState(page)).current?.photos.find((one) => one.name === name);
  assert.ok(photo, `${name} is in the open session`);
  return photo;
}

/** The button that opens and closes the Camera RAW row. */
const sectionHead = (page) => section(page).getByRole("button", { name: SECTION, exact: true });
/** Opens the Camera RAW row's controls (one row is open at a time). */
async function openSection(page) {
  const edit = button(page, "Edit Camera RAW");
  if (await edit.isVisible()) await edit.click();
  const head = sectionHead(page);
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
  await sliderOf(page, "Exposure").waitFor();
}

/** Photo info in the Retouch panel, opened, as { label: words }. */
async function photoInfo(page) {
  const toggle = page.locator(".retouch-panel .section-toggle").filter({ hasText: "Photo info" });
  if (!(await page.locator(".retouch-panel .panel-section-body .facts").isVisible())) await toggle.click();
  return page.locator(".retouch-panel .panel-section-body .facts > div").evaluateAll((rows) =>
    Object.fromEntries(rows.map((row) => [row.querySelector("dt").textContent, row.querySelector("dd").textContent])));
}

/**
 * Waits until the photo's development has settled on these values (`{ light, wb }`, only the ones that matter): the
 * recipe is stored, the state is ready, the section's line says no Developing…, and the view shows the photo's current
 * screen copy, loaded. Returns the photo.
 */
async function settled(page, want, name = DNG) {
  const seen = await poll(`${name} developed with ${JSON.stringify(want)}`, async () => {
    const photo = await photoNow(page, name);
    return { photo, image: await shownImage(page), line: await sectionLine(page) };
  }, ({ photo, image, line }) => developedWith(photo.raw, want) && image?.loaded && image.src === photo.screenUrl && !line.includes(DEVELOPING),
  3 * MINUTE, 100);
  return seen.photo;
}

/**
 * Records, from now on and across screens (the window is one page), every change of what the run looks at: camera.dng's
 * tile chip and whether the tile has a picture, the photo view (its screen copy's address and its status words), the
 * Camera RAW line, and camera.dng's RAW state in every state the main process sends. Each list keeps a change once.
 */
const record = (page) => page.evaluate((name) => {
  const seen = { tile: [], stage: [], line: [], states: [] };
  globalThis.e2eRaw = seen;
  const keep = (list, value) => { if (JSON.stringify(list.at(-1)) !== JSON.stringify(value)) list.push(value); };
  const look = () => {
    const tileNode = document.querySelector(`[role=option][aria-label="${name}"]`);
    if (tileNode) {
      keep(seen.tile, { badge: tileNode.querySelector(".tile-badge")?.textContent ?? null, picture: tileNode.querySelector(".tile-picture img") !== null });
    }
    const stage = document.querySelector("section[aria-label=\"Photo view\"]");
    if (stage) {
      keep(seen.stage, {
        image: stage.querySelector(".stage-image")?.getAttribute("src") ?? null,
        words: [...stage.querySelectorAll("[role=status]")].map((node) => node.textContent),
      });
    }
    const line = document.querySelector("[role=group][aria-label=\"Camera RAW\"] .tool-state p");
    if (line) keep(seen.line, line.textContent);
  };
  globalThis.e2eRawWatch?.disconnect();
  globalThis.e2eRawWatch = new MutationObserver(look);
  globalThis.e2eRawWatch.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  globalThis.e2eRawStop?.();
  globalThis.e2eRawStop = window.retouch.onState((state) => {
    const photo = state.current?.photos.find((one) => one.name === name);
    if (photo?.raw) keep(seen.states, { state: photo.raw.state, exposure: photo.raw.recipe.light?.exposure });
  });
  look();
}, DNG);
const recorded = (page) => page.evaluate(() => globalThis.e2eRaw);
/** How many developments the recorded states show finishing: each change from developing (or provisional) to ready. */
const developsSeen = (states) => states.filter((one, index) => one.state === "ready" && index > 0 && states[index - 1].state !== "ready").length;

/** The pixels of the screen copy (`.stage-image`) at its natural size. */
async function readShown(page, selector) {
  const got = await page.evaluate((query) => {
    const element = document.querySelector(query);
    const width = element.naturalWidth;
    const height = element.naturalHeight;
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

/** The SHA-256 of the pixels of a photo's developed working copy. */
const digestOf = (photo) => inspect(join(userData, "photo-cache", photo.id, "developed.tif"), true).pixelsSha256;

async function queueDone(page, count) {
  const finished = (items) => items.length === count && items.every((item) => ["done", "failed", "stopped"].includes(item.status));
  const items = await poll(`${count} finished exports`, () => queueItems(page), finished, 5 * MINUTE);
  assert.deepEqual(items.filter((item) => item.status !== "done"), [], "Not every export is done.");
}

/**
 * Exports the open session's one photo with the ready-made template `PRINT`, as the queue's `count`th export. Returns the
 * new file's name, what the engine reads from it, and the calls the window had made when the export was queued.
 */
async function exportPrint(page, count) {
  const before = await readdir(photos);
  await button(page, "Export…").click();
  const dialog = exportDialog(page);
  await dialog.getByRole("radio", { name: PRINT, exact: true }).check();
  await dialog.getByRole("button", { name: "Export 1 photo", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  const calls = await callsOf(run);
  await queueDone(page, count);
  const made = (await readdir(photos)).filter((name) => !before.includes(name));
  assert.equal(made.length, 1, `one new file: ${made.join(", ")}`);
  return { name: made[0], facts: inspect(join(photos, made[0]), true), calls };
}

/** Presses `key` on a control's slider `times` times, each press a step of its own. */
async function pressOn(page, label, key, times = 1) {
  await sliderOf(page, label).focus();
  for (let press = 0; press < times; press += 1) await page.keyboard.press(key);
}

/** Holds `key` down on a control's slider for `times` key-downs (the keyboard's own repeat), then lets it go. */
async function holdOn(page, label, key, times) {
  await sliderOf(page, label).focus();
  for (let down = 0; down < times; down += 1) await page.keyboard.down(key);
  await page.keyboard.up(key);
}

/** Types `text` into a control's number box in place of what is there, and presses Enter. */
async function typeInto(page, label, text) {
  await boxOf(page, label).fill(text);
  await boxOf(page, label).press("Enter");
}

/** Clicks the photo at this part of the picture (0..1 from its left and top edge). */
async function clickPhotoAt(page, point) {
  const box = await page.locator(".stage-image").boundingBox();
  await page.mouse.click(box.x + point.x * box.width, box.y + point.y * box.height);
}

/** What the window asked the main process for since the launch, in order: "setRaw", "rawNeutral" and "exportPhotos" (and "setRaw answered", while answers are late). */
const callsOf = (run) => run.app.evaluate(() => globalThis.e2eCalls);
/** From now on setRaw answers this many ms after its handler has run (0: at once). */
const answerLate = (run, ms) => run.app.evaluate((_modules, late) => { globalThis.e2eLateAnswers = late; }, ms);
/** How many recipes the window sent since the launch. */
const sentRecipes = (run) => run.app.evaluate(() => globalThis.e2eSetRaw);

/** From the sessions list into the RAW session: its photos, none open. */
async function openSession(page) {
  await page.getByRole("listitem").filter({ hasText: "raw-photos" }).first().getByRole("button", { name: "Open", exact: true }).click();
  await sessionTitle(page, "raw-photos").waitFor();
}

/** Preflight, after every launch: the copied licence holds here. */
async function licenceHolds(page) {
  const account = await poll("the copied licence", async () => (await appState(page))?.account.state, (state) => state === "ok" || state === "expiring", 15 * SECOND)
    .catch((error) => assert.fail(`the copied licence isn’t valid here: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data (${error.message})`));
  console.log(`licence: ${account}`);
}

// ---------------------------------------------------------------- the run

let check = 0;
/** For testing the clean-up only: UR_E2E_FAIL_AFTER=<n> makes the run fail right after check n. */
const failAfter = process.env.UR_E2E_FAIL_AFTER ? Number(process.env.UR_E2E_FAIL_AFTER) : null;
const passed = (what) => {
  console.log(`raw check ${check} passed: ${what}`);
  if (check === failAfter) throw new Error(`Forced failure after check ${check} (UR_E2E_FAIL_AFTER).`);
};
const picture = (page, name) => page.screenshot({ path: join(runDir, `screen-${name}.png`) });
/** While the private sample is being checked, a failure says only the step: never its name, path or the app's output. */
let privateStep = null;

for (const file of LICENCE_FILES) {
  assert.ok((await stat(join(signedIn, file)).catch(() => null))?.isFile(), `UR_E2E_SIGNED_IN has no ${file}: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data`);
}
await mkdir(base, { recursive: true });
await mkdir(runDir); // fails when the folder is already there: a run never reuses one
await mkdir(photos);
await mkdir(exportsDir);
await mkdir(userData);
for (const file of LICENCE_FILES) await copyFile(join(signedIn, file), join(userData, file));
console.log(engineTool("desktop.ur_engine.make_samples", [samples]).trim());
await copyFile(join(samples, DNG), dngFile);
const dngDigest = await sha256(dngFile);
const facts = inspect(dngFile);
assert.deepEqual([facts.format, facts.width, facts.height, facts.hasPreview], ["raw", 188, 248, false],
  `camera.dng is the 188 × 248 RAW with no embedded preview: ${JSON.stringify(facts)}`);

let run = null;
try {
  run = await launch();
  let { page } = run;
  await licenceHolds(page);

  // 1: two large samples are read first (into a session of their own, never opened), so the RAW session is open, and
  // camera.dng in the view, while it is read and developed: the engine reads in import order and develops behind the
  // reads. Its tile says Developing… with no picture, then has its picture and no chip; the view says Developing… with
  // no picture until the developed one comes.
  check = 1;
  await page.getByText("Drop photos or folders here", { exact: true }).waitFor({ timeout: MINUTE });
  const chips = await page.getByRole("list", { name: "File types", exact: true }).getByRole("listitem").allTextContents();
  assert.ok(chips.includes(SECTION), `the Import screen's file types include Camera RAW: ${chips.join(", ")}`);
  await record(page);
  await answerOpenDialog(run, ["psd-adobe-16.psd", "png-16.png"].map((name) => join(samples, name)));
  await button(page, "Choose files").click();
  await lastImport(page).getByRole("button", { name: "Open session · 2 photos", exact: true }).waitFor();
  await answerOpenDialog(run, [photos]);
  await button(page, "Choose folder").click();
  await lastImport(page).getByRole("button", { name: "Open session · 1 photo", exact: true }).click();
  await sessionTitle(page, "raw-photos").waitFor();
  await tile(page, DNG).dblclick();
  await button(page, "Show strip").click(); // a one-photo session opens with the strip hidden: the tile shows there
  const first = await settled(page, DEFAULTS); // the engine has started and developed the photo
  await poll("the tile's chip to go", async () => (await recorded(page)).tile.at(-1), (last) => last?.badge === null && last.picture);
  const early = await recorded(page);
  const tileDeveloping = early.tile.filter((one) => one.badge === DEVELOPING);
  assert.ok(tileDeveloping.length > 0, `the tile said ${DEVELOPING}: ${JSON.stringify(early.tile)}`);
  assert.ok(tileDeveloping.every((one) => !one.picture), `no picture on the tile while it said ${DEVELOPING}: ${JSON.stringify(early.tile)}`);
  const firstImage = early.stage.findIndex((one) => one.image !== null);
  assert.ok(firstImage > 0, `the view had no picture before the developed one: ${JSON.stringify(early.stage)}`);
  assert.ok(early.stage.slice(0, firstImage).some((one) => one.words.includes(DEVELOPING)),
    `the view said ${DEVELOPING} before its picture came: ${JSON.stringify(early.stage)}`);
  assert.equal(early.stage[firstImage].image, first.screenUrl, "the first picture the view shows is the developed one");
  assert.ok(first.raw.recipeKey && /^[0-9a-f]{16}$/.test(first.raw.recipeKey), `the photo has its recipe key: ${JSON.stringify(first.raw)}`);
  const firstDigest = digestOf(first);
  await picture(page, "1-developed");
  passed(`the Import screen lists Camera RAW; the tile went ${early.tile.map((one) => one.badge ?? "no chip").join(" → ")} (no picture while `
    + `${DEVELOPING}); the view went ${early.stage.map((one) => (one.image ? "picture" : one.words.join(" ") || "empty")).join(" → ")}`);

  // 2: the Camera RAW row (its controls by name, each at its default), the Neutral tag and Photo info.
  check = 2;
  const firstRow = await page.locator(".retouch-panel .tool-list > .tool").first().getAttribute("aria-label");
  assert.equal(firstRow, SECTION, "the photo opens in Camera RAW");
  await button(page, "Open in Retoucher").waitFor();
  assert.equal(await page.getByRole("heading", { name: "Retouch", exact: true }).count(), 0);
  const line = await sectionLine(page);
  assert.ok(line.startsWith(CAMERA), `the section's line starts with the camera: “${line}”`);
  await openSection(page);
  assert.deepEqual(await listOf(page, "Profile").locator("option").allTextContents(), ["Neutral"], "the Profile list has only Neutral");
  assert.equal(await chosenIn(page, "Profile"), "Neutral");
  await section(page).getByText(NO_PROFILE, { exact: true }).waitFor();
  for (const [name, labels] of [["Light", LIGHT], ["Colour", COLOUR]]) {
    const group = section(page).getByRole("group", { name, exact: true });
    assert.equal(await group.getByRole("button", { name, exact: true }).getAttribute("aria-expanded"), "true", `${name} is open`);
    for (const label of labels) {
      assert.equal(await group.getByRole("slider", { name: label, exact: true }).count(), 1, `${name} has the slider ${label}`);
      assert.equal(await group.getByRole("textbox", { name: `${label} value`, exact: true }).count(), 1, `${name} has the box of ${label}`);
    }
  }
  for (const label of LIGHT) assert.equal(await shownIn(page, label), label === "Exposure" ? "0.00" : "0", `${label} at its default`);
  assert.equal(await shownIn(page, "Temperature"), "6956");
  assert.equal(await shownIn(page, "Tint"), "+99");
  assert.deepEqual(first.raw.asShot, GREY_ANSWER, "the numbers shown are the photo's As shot");
  assert.equal(await chosenIn(page, "White balance"), "As shot");
  for (const name of ["all", "Light", "Colour"]) assert.ok(await resetOf(page, name).isDisabled(), `Reset ${name} is off on the default recipe`);
  const lightHead = section(page).getByRole("group", { name: "Light", exact: true }).getByRole("button", { name: "Light", exact: true });
  for (const [open, sliders] of [["false", 0], ["true", 1]]) {
    await lightHead.click();
    assert.equal(await lightHead.getAttribute("aria-expanded"), open, `Light says whether it is open: ${open}`);
    for (const label of LIGHT) assert.equal(await sliderOf(page, label).count(), sliders, `${label} when Light's aria-expanded is ${open}`);
    for (const label of COLOUR) assert.equal(await sliderOf(page, label).count(), 1, `${label} stays when Light's aria-expanded is ${open}`);
  }
  assert.equal(await neutralTag(page).textContent(), "Neutral", "the view bar shows the Neutral tag");
  const info = await photoInfo(page);
  for (const [label, words] of Object.entries(DNG_FACTS)) assert.equal(info[label], words, `Photo info's ${label}: ${JSON.stringify(info)}`);
  await picture(page, "2-section");
  passed(`the first row is Camera RAW, its line “${line}”; Profile offers only Neutral with “${NO_PROFILE}”; Light and Colour are open, their eight `
    + `controls at their defaults, As shot at 6956 K and +99; the three Resets are off; Light closed and opened again; the Neutral tag shows; `
    + `Photo info: ${Object.entries(DNG_FACTS).map(([label, words]) => `${label} ${words}`).join(", ")}`);

  // 3: looking at the controls is no edit: Tab goes through all of them and no recipe is sent.
  check = 3;
  const controls = [...[...LIGHT, ...COLOUR].flatMap((label) => [label, `${label} value`]), "White balance", PICK];
  const reached = new Set();
  await boxOf(page, "Exposure").focus();
  for (let tabs = 0; tabs < 40 && !controls.every((name) => reached.has(name)); tabs += 1) {
    reached.add(await focusedName(page));
    await page.keyboard.press("Tab");
  }
  assert.deepEqual(controls.filter((name) => !reached.has(name)), [], `Tab reaches every control: ${[...reached].join(", ")}`);
  await sleep(SECOND); // longer than a change waits before it is sent
  assert.equal(await sentRecipes(run), 0, "no recipe was sent");
  passed(`Tab went through the ${controls.length} controls and no recipe was sent`);

  // 4: Exposure by keyboard: End, Home, 0 typed, then ArrowLeft held for 20 key-downs (−1.00). The picture is developed
  // again and gets darker; a held key is sent as one change, not as twenty.
  check = 4;
  const lumaBefore = channelMeans(await readShown(page, ".stage-image")).luma;
  await record(page);
  await pressOn(page, "Exposure", "End");
  assert.equal(await shownIn(page, "Exposure"), "+5.00", "End moves Exposure to +5.00");
  await pressOn(page, "Exposure", "Home");
  assert.equal(await shownIn(page, "Exposure"), "\u22125.00", "Home moves Exposure to −5.00");
  await typeInto(page, "Exposure", "0");
  assert.equal(await shownIn(page, "Exposure"), "0.00", "0 typed gives 0.00");
  const sentBeforeHold = await sentRecipes(run);
  await holdOn(page, "Exposure", "ArrowLeft", 20);
  assert.equal(await shownIn(page, "Exposure"), "\u22121.00", "ArrowLeft held for 20 steps gives −1.00");
  const darker = await settled(page, { light: { exposure: -1 } });
  const moves = await recorded(page);
  assert.ok(moves.line.some((text) => text === `${CAMERA} · ${DEVELOPING}`), `the line said ${DEVELOPING}: ${JSON.stringify(moves.line)}`);
  assert.equal(moves.line.at(-1), CAMERA, `the line cleared: ${JSON.stringify(moves.line)}`);
  assert.notEqual(darker.screenUrl, first.screenUrl, "the screen copy's address changed");
  assert.match(darker.screenUrl, /\?v=/, "the screen copy's address has its version");
  const lumaAfter = channelMeans(await readShown(page, ".stage-image")).luma;
  assert.ok(lumaAfter < lumaBefore - 5, `the picture got darker: mean luma ${lumaBefore.toFixed(1)} → ${lumaAfter.toFixed(1)}`);
  assert.equal(await neutralTag(page).textContent(), "Neutral", "the Neutral tag stays");
  await sleep(SECOND); // a late reply of an older recipe would show here
  assert.equal(await shownIn(page, "Exposure"), "\u22121.00", "the box once the state settled");
  assert.equal((await photoNow(page)).raw.recipe.light.exposure, -1, "the stored recipe has −1.00");
  const sentByHold = (await sentRecipes(run)) - sentBeforeHold;
  assert.ok(sentByHold >= 1 && sentByHold <= 3, `a held key sends at most 3 recipes: ${sentByHold}`);
  await picture(page, "4-exposure");
  passed(`End, Home, 0 typed and ArrowLeft held gave −1.00: the line said ${DEVELOPING} and cleared, the screen copy's ?v= changed, `
    + `mean luma ${lumaBefore.toFixed(1)} → ${lumaAfter.toFixed(1)}, the Neutral tag stayed (20 key-downs, ${sentByHold} setRaw calls, `
    + `${developsSeen(moves.states)} develops seen finishing)`);

  // 5: Light: a number typed with a real minus sign, Shift with the arrows, and the group's Reset, which gives the first
  // picture again, pixel for pixel.
  check = 5;
  const digestDarker = digestOf(darker);
  await typeInto(page, "Highlights", "\u221240");
  assert.equal(await shownIn(page, "Highlights"), "\u221240", "the Highlights box after −40 is typed");
  const recovered = await settled(page, { light: { exposure: -1, highlights: -40 } });
  assert.notEqual(digestOf(recovered), digestDarker, "Highlights −40 changed the developed picture");
  await pressOn(page, "Shadows", "Shift+ArrowRight", 3);
  assert.equal(await shownIn(page, "Shadows"), "+30", "three Shift+ArrowRight give +30");
  await settled(page, { light: { exposure: -1, highlights: -40, shadows: 30 } });
  await resetOf(page, "Light").click();
  for (const label of LIGHT) assert.equal(await shownIn(page, label), label === "Exposure" ? "0.00" : "0", `${label} after Reset Light`);
  assert.ok(await resetOf(page, "Light").isDisabled(), "Reset Light is off after Reset Light");
  const reset = await settled(page, DEFAULTS);
  assert.equal(reset.raw.recipeKey, first.raw.recipeKey, "the default recipe has the first recipe key again");
  assert.equal(digestOf(reset), firstDigest, "the default recipe has the first pixels again");
  passed("−40 typed into Highlights was stored and changed the developed pixels; Shadows went to +30; Reset Light gave the first recipe key and pixels again");

  // 6: White balance: a preset shows its numbers and cools the picture; a Kelvin typed with a thousands sign gives Custom.
  check = 6;
  const asShotMeans = channelMeans(await readShown(page, ".stage-image"));
  await listOf(page, "White balance").selectOption({ label: "Tungsten" });
  assert.equal(await shownIn(page, "Temperature"), "2850");
  assert.equal(await shownIn(page, "Tint"), "0");
  const tungsten = await settled(page, { wb: { mode: "tungsten" } });
  const tungstenMeans = channelMeans(await readShown(page, ".stage-image"));
  const [blueBefore, blueAfter] = [asShotMeans, tungstenMeans].map(({ r, b }) => b - r);
  assert.ok(blueAfter > blueBefore, `Tungsten makes the picture bluer: mean blue minus mean red ${blueBefore.toFixed(1)} → ${blueAfter.toFixed(1)}`);
  assert.notEqual(digestOf(tungsten), firstDigest, "Tungsten changed the developed picture");
  await picture(page, "6-tungsten");
  await typeInto(page, "Temperature", "5,500");
  assert.equal(await shownIn(page, "Temperature"), "5500", "5,500 is read as 5500");
  assert.equal(await chosenIn(page, "White balance"), "Custom", "a typed Kelvin makes the list say Custom");
  await settled(page, { wb: { mode: "custom", temp: 5500, tint: 0 } });
  passed(`Tungsten showed 2850 and 0 and made the picture bluer (mean blue minus mean red ${blueBefore.toFixed(1)} → ${blueAfter.toFixed(1)}); `
    + "5,500 typed gave Custom at 5500");

  // 7: the eyedropper: a blown point is refused and the mode stays, a grey one sets Custom, and Escape
  // ends the mode without closing the photo. The grey point answers the numbers of As shot, so Tungsten is chosen before it:
  // the numbers must come from the engine. Closing the Camera RAW row ends the mode.
  check = 7;
  await resetOf(page, "Colour").click();
  await settled(page, DEFAULTS);
  await pickButton(page).click();
  assert.equal(await pickButton(page).getAttribute("aria-pressed"), "true", "pick mode is on");
  assert.equal(await pickLine(page).textContent(), PICK_LINE);
  await clickPhotoAt(page, BLOWN_POINT);
  await poll("the refusal of the blown point", () => pickLine(page).allTextContents(), (lines) => lines[0] === TOO_BRIGHT, MINUTE, 100);
  assert.equal(await pickButton(page).getAttribute("aria-pressed"), "true", "pick mode stays on after a refusal");
  assert.equal(await chosenIn(page, "White balance"), "As shot", "a refused point changes nothing");
  await picture(page, "7-refused");
  await listOf(page, "White balance").selectOption({ label: "Tungsten" });
  await settled(page, { wb: { mode: "tungsten" } });
  assert.deepEqual([await shownIn(page, "Temperature"), await shownIn(page, "Tint")], ["2850", "0"], "Tungsten's numbers before the pick");
  assert.equal(await pickButton(page).getAttribute("aria-pressed"), "true", "pick mode stays on while the photo is developed again");
  await clickPhotoAt(page, GREY_POINT);
  await poll("pick mode to end", () => pickButton(page).getAttribute("aria-pressed"), (pressed) => pressed === "false", MINUTE, 100);
  assert.equal(await chosenIn(page, "White balance"), "Custom", "a picked point makes the list say Custom");
  const [temp, tint] = [await shownIn(page, "Temperature"), await shownIn(page, "Tint")].map((text) => Number(text.replace("\u2212", "-")));
  assert.ok(Math.abs(temp - GREY_ANSWER.temp) <= GREY_ANSWER.temp / 100, `Temperature within 1 % of ${GREY_ANSWER.temp}: ${temp}`);
  assert.ok(Math.abs(tint - GREY_ANSWER.tint) <= 2, `Tint within 2 of ${GREY_ANSWER.tint}: ${tint}`);
  await settled(page, { wb: { mode: "custom", temp, tint } });
  await pickButton(page).click();
  assert.equal(await pickButton(page).getAttribute("aria-pressed"), "true", "pick mode is on again");
  await page.keyboard.press("Escape");
  assert.equal(await pickButton(page).getAttribute("aria-pressed"), "false", "Escape ends pick mode");
  assert.equal(await pickLine(page).count(), 0, "the line is gone with it");
  assert.equal(await page.locator(".stage-image").count(), 1, "the photo stays open");
  await pickButton(page).click();
  assert.equal(await pickLine(page).count(), 1, "pick mode is on before the row closes");
  await sectionHead(page).click();
  assert.equal(await sectionHead(page).getAttribute("aria-expanded"), "false", "the Camera RAW row is closed");
  assert.equal(await pickLine(page).count(), 0, "closing the row ends pick mode");
  await openSection(page);
  assert.equal(await pickButton(page).getAttribute("aria-pressed"), "false", "pick mode does not come back with the row");
  await pickButton(page).click();
  assert.equal(await pickButton(page).getAttribute("aria-pressed"), "true", "and pick mode is on");
  assert.equal(await pickLine(page).textContent(), PICK_LINE);
  await page.keyboard.press("Escape");
  assert.equal(await pickLine(page).count(), 0, "Escape ends pick mode again");
  assert.equal((await callsOf(run)).filter((name) => name === "rawNeutral").length, 2, "the engine was asked once for each click");
  passed(`the blown point was refused and the grey point took Tungsten to Custom ${temp} K, tint ${tint}; Escape and closing the row ended picking`);

  // 8: export the first applied revision, discard a draft, then apply a waiting exposure edit and export it.
  // setRaw answers late to verify that the handoff waits. Read both revisions back from 16-bit TIFFs.
  check = 8;
  await resetOf(page, "all").click();
  await settled(page, DEFAULTS);
  await button(page, "Open in Retoucher").click();
  await button(page, "Edit Camera RAW").waitFor();
  const madeA = await exportPrint(page, 1);
  const applied = (await photoNow(page)).raw.recipeKey;
  await openSection(page);
  await typeInto(page, "Exposure", "-0.5");
  await settled(page, { light: { exposure: -0.5 } });
  await button(page, "Return without applying").click();
  await button(page, "Edit Camera RAW").waitFor();
  assert.equal((await photoNow(page)).raw.recipeKey, applied, "discard restored the applied revision");
  await openSection(page);
  const callsBefore = (await callsOf(run)).length;
  await answerLate(run, 2 * SECOND);
  await pressOn(page, "Exposure", "Shift+ArrowRight", 2);
  await button(page, "Apply RAW changes").click();
  await button(page, "Edit Camera RAW").waitFor();
  const madeB = await exportPrint(page, 2);
  await answerLate(run, 0);
  const callsB = madeB.calls.slice(callsBefore);
  const timesB = (name) => callsB.filter((call) => call === name).length;
  assert.ok(timesB("setRaw") >= 1, `the change was sent: ${callsB.join(", ")}`);
  assert.equal(timesB("setRaw answered"), timesB("setRaw"), `every setRaw was answered before the export was queued: ${callsB.join(", ")}`);
  assert.deepEqual([timesB("exportPhotos"), callsB.at(-1)], [1, "exportPhotos"], `the export came last: ${callsB.join(", ")}`);
  assert.equal((await photoNow(page)).raw.recipe.light.exposure, 1, "the handoff kept the pending slider edit");
  const madeC = await exportPrint(page, 3);
  for (const { name, facts: { width, height, bits, profile } } of [madeA, madeB, madeC]) {
    assert.deepEqual({ width, height, bits, profile }, { width: 188, height: 248, bits: 16, profile: "Adobe RGB (1998)" }, name);
  }
  assert.equal(madeB.facts.pixelsSha256, madeC.facts.pixelsSha256, "the export right after the change has the change");
  assert.notEqual(madeA.facts.pixelsSha256, madeB.facts.pixelsSha256, "the export before the change differs");
  const [meanA, meanB] = [madeA, madeB].map(({ name }) => meanOf(join(photos, name)));
  assert.ok(meanB >= 1.1 * meanA, `one stop more is brighter in the file: mean ${meanA.toFixed(0)} → ${meanB.toFixed(0)}`);
  assert.equal(await sha256(dngFile), dngDigest, "camera.dng is unchanged");
  assert.deepEqual((await readdir(photos)).filter((name) => name.endsWith(".part")), [], "no part file is left");
  passed(`${PRINT} wrote ${[madeA, madeB, madeC].map(({ name }) => name).join(", ")}: each 188 × 248 (upright), 16-bit, Adobe RGB (1998); the one right after `
    + `+1.00 by keys was queued after setRaw's late answer (${callsB.join(", ")}) and equals the settled one, mean ${meanA.toFixed(0)} → ${meanB.toFixed(0)}; camera.dng's SHA-256 is unchanged`);

  // 9: a change made right before the session is left is stored. The key stays down and Sessions is clicked from the page:
  // a mouse click would take the focus from the slider, and that alone sends the change. Here leaving the photo must.
  check = 9;
  await openSection(page);
  await sliderOf(page, "Contrast").focus();
  await page.keyboard.down("ArrowRight");
  await button(page, "Sessions").evaluate((node) => node.click());
  await openSession(page);
  await page.keyboard.up("ArrowRight");
  assert.deepEqual((await photoNow(page)).raw.recipe.light, { ...NO_LIGHT, exposure: 1, contrast: 1 }, "the stored recipe has the last change");
  passed("Contrast +1, pressed right before the session was left, is in the stored recipe");

  // 10: the photo opened again shows what was left and settles; opened once more it has its working copy reused (no new
  // develop) and sends nothing.
  check = 10;
  await tile(page, DNG).dblclick();
  const left = await settled(page, { light: { exposure: 1, contrast: 1 } });
  await openSection(page);
  assert.equal(await shownIn(page, "Exposure"), "+1.00", "the photo opens with Exposure +1.00");
  assert.equal(await shownIn(page, "Contrast"), "+1", "and with Contrast +1");
  const sentBefore = await sentRecipes(run);
  await button(page, "Sessions").click();
  await openSession(page);
  await record(page);
  await tile(page, DNG).dblclick();
  const reopened = await settled(page, { light: { exposure: 1, contrast: 1 } });
  await openSection(page);
  assert.equal(await shownIn(page, "Exposure"), "+1.00", "the photo opens with Exposure +1.00 once more");
  await sleep(2 * SECOND); // time for a develop to start, had the copy not been reused
  const again = await recorded(page);
  assert.equal(reopened.screenUrl, left.screenUrl, "the same screen copy as before");
  assert.deepEqual(again.states.filter((one) => one.state !== "ready"), [], `no develop after reopening: ${JSON.stringify(again.states)}`);
  assert.ok(!again.line.some((text) => text.includes(DEVELOPING)), `the line never said ${DEVELOPING}: ${JSON.stringify(again.line)}`);
  assert.ok(!again.stage.some((one) => one.words.includes(DEVELOPING)), `the view never said ${DEVELOPING}: ${JSON.stringify(again.stage)}`);
  assert.equal((await photoNow(page)).raw.state, "ready");
  assert.equal(await sentRecipes(run), sentBefore, "no recipe was sent");
  await picture(page, "10-reopened");
  passed("the reopened photo shows +1.00 and Contrast +1; opened once more it has the same screen copy and no Developing… (the copy was reused)");

  // 11: a change that still waits when the app is quit is stored: a key step on Contrast, and the app is told to quit before
  // the 300 ms of quiet are over. The app started again has it.
  check = 11;
  const sentBeforeQuit = await sentRecipes(run);
  let sentAtQuit = null;
  await quit(run, async () => {
    await pressOn(page, "Contrast", "ArrowRight");
    sentAtQuit = await sentRecipes(run);
  });
  run = null;
  assert.equal(sentAtQuit, sentBeforeQuit, "the change still waited when the app was told to quit (if not, this computer was too slow for the step: run it again)");
  run = await launch();
  page = run.page;
  await licenceHolds(page);
  await openSession(page);
  assert.deepEqual((await photoNow(page)).raw.recipe.light, { ...NO_LIGHT, exposure: 1, contrast: 2 }, "the stored recipe has the change made right before the quit");
  await tile(page, DNG).dblclick();
  await settled(page, { light: { exposure: 1, contrast: 2 } });
  await openSection(page);
  assert.equal(await shownIn(page, "Contrast"), "+2", "the photo opens with Contrast +2");
  passed("Contrast +2, pressed right before the app was quit and still waiting then, is in the stored recipe after a new start");

  // 12: open Tone Curve, develop a regional edit, round-trip a preset and adjust from the image.
  check = 12;
  const tone = section(page).getByRole("group", { name: "Tone Curve", exact: true });
  await tone.getByRole("button", { name: "Tone Curve", exact: true }).click();
  const curveBefore = (await photoNow(page)).raw.recipeKey;
  const darks = tone.getByRole("slider", { name: "Darks", exact: true });
  await darks.press("End");
  assert.equal(await darks.inputValue(), "100", "the Darks slider is at its maximum");
  await darks.blur();
  const curveReady = async (step, predicate) => poll(step, async () => {
    const photo = await photoNow(page);
    return { photo, image: await shownImage(page) };
  }, ({ photo, image }) => photo.raw.state === "ready" && image?.loaded && image.src === photo.screenUrl && predicate(photo.raw), 30 * SECOND);
  const regional = await curveReady("the Darks region to develop", (raw) => raw.recipe.curve?.regions[1] === 100 && raw.recipeKey !== curveBefore);
  await tone.getByText("Curve preset", { exact: true }).click();
  await tone.getByRole("button", { name: "Show current preset", exact: true }).click();
  const preset = await tone.getByRole("textbox", { name: "Curve preset JSON" }).inputValue();
  assert.deepEqual(JSON.parse(preset).curve, regional.photo.raw.recipe.curve);
  await resetOf(page, "Tone Curve").click();
  await curveReady("reset to the original recipe", (raw) => !raw.recipe.curve && raw.recipeKey === curveBefore);
  await tone.getByRole("textbox", { name: "Curve preset JSON" }).fill(preset);
  await tone.getByRole("button", { name: "Apply preset", exact: true }).click();
  await curveReady("the imported preset to develop", (raw) => raw.recipeKey === regional.photo.raw.recipeKey);
  await tone.getByRole("button", { name: "Adjust on photo", exact: true }).click();
  const box = await page.locator(".stage-image").boundingBox();
  assert.ok(box);
  const [x, y] = [box.x + box.width * GREY_POINT.x, box.y + box.height * GREY_POINT.y];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 25, { steps: 4 });
  await page.mouse.up();
  await curveReady("the on-photo drag to add an RGB point", (raw) => raw.recipe.curve?.points.rgb.length === 3);
  await tone.getByRole("button", { name: "Adjust on photo", exact: true }).click();
  await resetOf(page, "Tone Curve").click();
  await curveReady("the curve to reset after an on-photo drag", (raw) => !raw.recipe.curve && raw.recipeKey === curveBefore);
  passed("Tone Curve region, preset round-trip, on-photo drag and reset developed the expected revisions");

  // 13: quit cleanly.
  check = 13;
  await quit(run);
  run = null;
  assert.equal(await sha256(dngFile), dngDigest, "camera.dng is unchanged");
  passed("the app quit cleanly (no error box, exit code 0, no process left)");

  // 14 (only with UR_RAW_SAMPLE): the private RAW file, read in place.
  if (privateSample) {
    check = 14;
    privateStep = "launch";
    const digest = await sha256(privateSample);
    run = await launch();
    page = run.page;
    await licenceHolds(page);
    await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });
    await openSession(page);
    privateStep = "add";
    await answerOpenDialog(run, [privateSample]);
    await button(page, "Add photos…").click();
    const name = basename(privateSample);
    await tile(page, name).waitFor();
    await tile(page, name).dblclick();
    privateStep = "develop";
    await settled(page, DEFAULTS, name);
    privateStep = "camera";
    assert.ok((await sectionLine(page)).startsWith("Canon EOS R6"));
    const size = (await photoInfo(page)).Size;
    assert.ok(["5472 × 3648 px", "3648 × 5472 px"].includes(size));
    privateStep = "exposure";
    await openSection(page);
    await typeInto(page, "Exposure", "0.5");
    assert.equal(await shownIn(page, "Exposure"), "+0.50");
    await settled(page, { light: { exposure: 0.5 } }, name);
    await button(page, "Open in Retoucher").click();
    await button(page, "Edit Camera RAW").waitFor();
    privateStep = "template";
    await button(page, "Export…").click();
    const editor = exportDialog(page);
    await editor.getByRole("button", { name: "New template", exact: true }).click();
    await editor.getByLabel("Name", { exact: true }).fill("E2E RAW");
    await editor.getByLabel("File type", { exact: true }).selectOption("tiff");
    await editor.getByLabel("Bit depth", { exact: true }).selectOption("16");
    await editor.getByLabel("Colour space", { exact: true }).selectOption("adobe-rgb");
    await editor.getByRole("radio", { name: "In a chosen folder", exact: true }).check();
    await answerOpenDialog(run, [exportsDir]);
    await editor.getByRole("button", { name: "Choose…", exact: true }).click();
    await editor.getByText(exportsDir, { exact: true }).waitFor();
    await editor.getByRole("button", { name: "Save template", exact: true }).click();
    const own = editor.getByRole("radio", { name: "E2E RAW", exact: true });
    await own.waitFor();
    assert.ok(await own.isChecked());
    privateStep = "export";
    const queued = (await queueItems(page)).length;
    await editor.getByRole("button", { name: "Export 1 photo", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    await queueDone(page, queued + 1);
    privateStep = "read back";
    const files = await readdir(exportsDir);
    assert.equal(files.length, 1);
    const read = inspect(join(exportsDir, files[0]));
    const [long, short] = size.replace(" px", "").split(" × ").map(Number).sort((a, b) => b - a);
    assert.equal(read.bits, 16);
    assert.deepEqual([Math.max(read.width, read.height), Math.min(read.width, read.height)], [long, short]);
    assert.equal(read.profile, "Adobe RGB (1998)");
    assert.equal(await sha256(privateSample), digest);
    privateStep = "quit";
    await quit(run);
    run = null;
    privateStep = null;
    console.log("private sample passed");
  }

  console.log("raw: all checks passed");
} catch (error) {
  process.exitCode = 1;
  if (privateStep !== null) {
    // Nothing of the private sample is written out: no screenshot, no message, no output of the app.
    console.error(`raw: private sample failed at step “${privateStep}”`);
  } else {
    console.error(`raw: check ${check} failed`);
    if (run) {
      for (const [index, open] of run.app.windows().entries()) {
        await open.screenshot({ path: join(runDir, `failure-${index}.png`) }).catch(() => {});
      }
      console.error("Window problems:", run.problems);
      console.error("App output (last lines):", run.output.join("").split("\n").slice(-40).join("\n"));
    }
    console.error(error);
  }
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
