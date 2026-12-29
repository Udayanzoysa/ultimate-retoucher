// The eye tools run of piece 3 (Eye Vessels + Eye Brilliance and the Compare view): the real app (the image engine run from
// source) opens a 3× nearest-neighbour copy of the generated sample portrait (every pixel a 3 × 3 block, so the screen copy,
// long edge 2560, cannot keep the block edges while the engine's eye atlases do) and checks the two eye rows, their prepare
// replies, the After picture, Strength, the synced Compare view with Zoom to eyes (real pixels, inside and outside the eye
// boxes), Space, the zoom and pan kept on leaving Compare, a narrow window, the exports and the layered PSD.
//
// Run on its own (it is not part of `pnpm run e2e`). Needs, all of them (it names the missing ones and stops before it
// starts anything or writes anything):
//   UR_ENGINE_PYTHON   the engine's Python
//   UR_ENGINE_ROOT     the backend folder
//   UR_E2E_DIR         a new, empty folder under D:\build\tmp\ur-foundation\ (or under UR_E2E_ROOT, needed on the Mac),
//                      for example D:\build\tmp\ur-foundation\e2e-eyes-1. Everything the run writes goes inside it: the
//                      3× picture, its raw pixels, the exports, the failure pictures and the app's user data.
//   UR_LICENCE_KEYS    the dev key list (JSON [{kid, publicKey}]) the controller supplies; passed to the app, never printed
//   UR_E2E_SIGNED_IN   a user data folder an earlier e2e/licence.mjs run left signed in (for example
//                      D:\build\tmp\ur-foundation\e2e-licence-4\user-data). Since 0.7.0 the tools are licence-gated and a dev
//                      run has no licence: device-key.bin, licence.bin and Local State are copied from it into the run's own user data,
//                      never read, printed or written back. Local State holds the key Electron's safeStorage uses for the other two, so it comes too.
// It also stops before it starts anything on a PC with Photoshop installed: the layered PSD export would start Photoshop.
// The Mac makes no such check, so run it there only on a Mac without Photoshop.
// The app starts with an unreachable server and website origin (http://127.0.0.1:1), so it never talks to the server and
// spends nothing on the account: the copied licence holds offline until its expiry.
// UR_E2E_FAIL_AFTER=<n>, only for testing the clean-up, makes the run fail right after check n.
//
// The scaled-eye mode (optional): UR_E2E_SCALED_PHOTO=<a photo file>, a large private photo whose eyes pass 512 px, so
// the engine reduces at least one eye (scale < 1) and the GPU drawer enlarges its atlas linearly. When it is set, the
// run copies that photo into the run's photos folder (as portrait-scaled.<ext>; the photo itself is only read) and opens
// it instead of the 3× portrait, and it runs only the scaled-eye checks: 1. the app's facts of both eye tools (two
// eyes, at least one with 0 < scale < 1, the boxes from the facts and the photo's own size), 2. the Compare view draws
// with the GPU (WebGL2) drawer, 3. Zoom to eyes, then the After pane with the eye tools on against off: the scaled eye's
// box changes, nothing outside the eye boxes does, 4. no error box or unexpected dialog, a clean quit. The 3× checks
// (the 3× geometry, its raw pixels, the exports) do not run then. When it is not set, the run is the 3× run above.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import electronPath from "electron";
import { _electron } from "playwright-core";

// Fail fast: before anything is launched or written.
const REQUIRED = ["UR_ENGINE_PYTHON", "UR_ENGINE_ROOT", "UR_E2E_DIR", "UR_LICENCE_KEYS", "UR_E2E_SIGNED_IN"];
const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length > 0) {
  console.error(`eyes: set ${missing.join(", ")} (see the header of e2e/eyes.mjs). Nothing was started and nothing was written.`);
  process.exit(1);
}
/** The scaled-eye mode's photo (see the header), or null for the 3× run. Only read, never written. */
const SCALED = process.env.UR_E2E_SCALED_PHOTO ? resolve(process.env.UR_E2E_SCALED_PHOTO) : null;
if (SCALED && !(await stat(SCALED).catch(() => null))?.isFile()) {
  console.error("eyes: UR_E2E_SCALED_PHOTO is not a file. Nothing was started and nothing was written.");
  process.exit(1);
}

// The layered PSD export starts Photoshop when it is installed, so the run needs a PC without it. Asked of the app's
// own finder, before anything is launched or written.
if (process.platform === "win32") {
  const { findPhotoshop } = await import(new URL("../src/main/photoshop.ts", import.meta.url).href);
  const run = (command, args, options = {}) => new Promise((done) => {
    execFile(command, args, { ...options, windowsHide: true, encoding: "utf8", timeout: 10_000 }, (error, stdout) => {
      if (!error) return done({ code: 0, stdout });
      done({ code: typeof error.code === "number" ? error.code : -1, stdout: stdout ?? "" });
    });
  });
  if (await findPhotoshop(process.platform, run)) {
    console.error("The eye e2e cannot run on a PC with Photoshop installed: its layered export would start Photoshop. Run it on a PC without Photoshop.");
    process.exit(1);
  }
}

const ENGINE_READY = "The image engine is ready.";
const PORTRAIT = SCALED ? `portrait-scaled${extname(SCALED).toLowerCase()}` : "portrait-3x.png";
const EYE_TOOLS = ["Eye Vessels", "Eye Brilliance"];
const TOOL_ID = { "Eye Vessels": "eyeVessels", "Eye Brilliance": "eyeBrilliance" };
const NOT_ON = "Switch Eye Vessels or Eye Brilliance on first.";
/**
 * The photo: the generated sample portrait (1050 × 1312) upscaled 3×. In the scaled-eye mode the run sets it to the
 * scaled photo's own size before the app starts.
 */
const PHOTO = { width: 3150, height: 3936 };
/** The sample portrait's eyes (tools.mjs NOT_SKIN, ×3, to the block centres). */
const L = [1561, 1324];
const R = [2071, 1255];
/** "Differ" means more than 1 level in some channel. */
const LEVEL = 1;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
// Chromium stops painting a window that other windows cover, and then screenshots and frames time out while the PC is
// in use. These switches keep the test window painting and its page running as if it were in front.
const PAINT_COVERED = [
  "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
];
/** Never reached: the app never talks to the server in this run. */
const UNREACHABLE = "http://127.0.0.1:1";

// ---------------------------------------------------------------- folders

const python = resolve(process.env.UR_ENGINE_PYTHON);
const engineRoot = resolve(process.env.UR_ENGINE_ROOT);
const base = resolve(process.env.UR_E2E_DIR);
const signedIn = resolve(process.env.UR_E2E_SIGNED_IN);
/** Where a run may write: UR_E2E_ROOT (needed on the Mac), else D:/build/tmp/ur-foundation. */
const scratch = resolve(process.platform === "win32" ? process.env.UR_E2E_ROOT || "D:/build/tmp/ur-foundation" : process.env.UR_E2E_ROOT || assert.fail("Set UR_E2E_ROOT."));
const below = relative(scratch, base);
if (below === "" || isAbsolute(below) || below.split(sep)[0] === "..") assert.fail(`UR_E2E_DIR must be a folder under ${scratch}: ${base}`);
// resolve() drops the trailing separator, which Electron on Windows does not accept.
const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const portraitSource = resolve(appDir, "..", "customer-portal", "public", "studio-preview.webp");
const userData = join(base, "user-data");
const photos = join(base, "photos");
const rawFolder = join(base, "raw");
const portraitFile = join(photos, PORTRAIT);
const rawFile = join(rawFolder, "portrait-3x.rgb");
// The licence files the run takes over from the signed-in folder (copied as they are, never read). Local State holds
// the key Electron's safeStorage uses for the other two, so a new profile needs it to open them.
const LICENCE_FILES = ["device-key.bin", "licence.bin", "Local State"];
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
// - The process handle of each app it launched is kept from the moment launch() resolves: it is ended through its handle,
//   which cannot hit a reused PID. (Ending the handle also stops Playwright's own `taskkill /T` at exit.) On Windows
//   Playwright starts Electron through cmd.exe, so that handle is cmd.exe's.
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
 * give it any more once the app is gone).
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
 * Ends the run's processes, also after a failure. First each launched app through its handle: that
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
    console.error(`eyes: stopped by ${signal}`);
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
  // box) is recorded and answered with its cancel button. Nothing sets an answer for one, so it is logged as an unexpected
  // message box, and the output check fails the run on that.
  await app.evaluate(({ dialog, shell }) => {
    globalThis.e2eOpenAnswer = null;
    // Open folder must not open a real window: the path is recorded and the call answers as a success.
    globalThis.e2eOpened = [];
    // The layered export's follow-up (show the file in its folder) must not open Explorer: the path is recorded only.
    globalThis.e2eShown = [];
    shell.showItemInFolder = (path) => {
      globalThis.e2eShown.push(path);
    };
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
async function queueDone(page, count) {
  const finished = (items) => items.length === count && items.every((item) => ["done", "failed", "stopped"].includes(item.status));
  const items = await poll(`${count} finished exports`, () => queueItems(page), finished, 5 * MINUTE);
  assert.deepEqual(items.filter((item) => item.status !== "done"), [], "Not every export is done.");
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



const tool = (page, name) => page.getByRole("group", { name, exact: true });
const checkboxOf = (page, name) => page.getByRole("checkbox", { name, exact: true });
/** Opens a tool's row unless it is open already. */
async function expand(page, name) {
  const head = tool(page, name).getByRole("button", { name, exact: true });
  if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
}
const settingsNow = async (page) => (await portraitNow(page)).retouch;
const cacheFolder = (photoId) => join(userData, "photo-cache", photoId, "retouch");


// ---------------------------------------------------------------- the rest of the window and the pixels

/** Waits until an eye tool has an answer for the photo, and fails unless it is ready. */
async function eyeReady(page, photoId, id) {
  const seen = await poll(`${id} to be ready`, () => toolStatus(page, id),
    (status) => status?.photoId === photoId && ["ready", "none", "failed"].includes(status.state), 5 * MINUTE, 500);
  assert.equal(seen.state, "ready", `${id} is ready: ${JSON.stringify({ state: seen.state, message: seen.message })}`);
  return seen;
}

/** One export of the open photo through the named template; `count` is the number of queue items there will be. */
async function exportOnce(page, count, template = "Web sRGB 2048 px") {
  await button(page, "Export…").click();
  const dialog = exportDialog(page);
  await dialog.getByRole("radio", { name: template, exact: true }).check();
  await dialog.getByRole("button", { name: "Export 1 photo", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await queueDone(page, count);
}

/** Opens the photos folder (the 3× portrait alone) as a session and the portrait in the photo view. */
async function openPortrait(run) {
  const { page } = run;
  await answerOpenDialog(run, [photos]);
  await button(page, "Choose folder").click();
  await lastImport(page).getByRole("button", { name: /^Open session/ }).click();
  await sessionTitle(page, "photos").waitFor();
  await poll("the photo ready", () => tiles(page), (seen) => seen.length === 1 && seen.every((one) => one.status === "ready"), 5 * MINUTE);
  await tile(page, PORTRAIT).dblclick();
  await poll("the screen copy to load", () => loadedWidth(page.locator(".stage-image")), (width) => width > 0);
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
 * How two pictures of one size differ, over several boxes: how many pixels differ by more than LEVEL, and how many of them lie outside every
 * box grown by `grow` pixels. A box is { x0, y0, x1, y1 } in the pictures' pixels.
 */
function compareInBoxes(a, b, boxes, grow = 2) {
  assert.deepEqual([a.width, a.height], [b.width, b.height], "the pictures have one size");
  let count = 0;
  let outside = 0;
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const at = (y * a.width + x) * 4;
      const d = Math.max(Math.abs(a.data[at] - b.data[at]), Math.abs(a.data[at + 1] - b.data[at + 1]), Math.abs(a.data[at + 2] - b.data[at + 2]));
      if (d <= LEVEL) continue;
      count += 1;
      if (!boxes.some((box) => x >= box.x0 - grow && x <= box.x1 + grow && y >= box.y0 - grow && y <= box.y1 + grow)) outside += 1;
    }
  }
  return { count, outside };
}

/**
 * The two exports as the engine's Python reads them, like `compareExports`, and the differing pixels outside the boxes
 * (fractions [x0, y0, x1, y1] of the picture, scaled to the output and grown by 3 px).
 */
function compareExportsInBoxes(first, second, boxes) {
  const code = [
    "import sys, json", "import numpy as np", "from PIL import Image",
    "a = np.asarray(Image.open(sys.argv[1]).convert('RGB')).astype(int)",
    "b = np.asarray(Image.open(sys.argv[2]).convert('RGB')).astype(int)",
    "assert a.shape == b.shape, (a.shape, b.shape)",
    "d = np.abs(a - b).max(axis=2)",
    "h, w = d.shape",
    "allowed = np.zeros((h, w), dtype=bool)",
    "for fx0, fy0, fx1, fy1 in json.loads(sys.argv[3]):",
    "    allowed[max(0, int(np.floor(fy0 * h)) - 3):min(h, int(np.ceil(fy1 * h)) + 3), max(0, int(np.floor(fx0 * w)) - 3):min(w, int(np.ceil(fx1 * w)) + 3)] = True",
    "diff = d > 1",
    "print(json.dumps({'size': [w, h], 'differ': int(diff.sum()), 'outside': int((diff & ~allowed).sum()),"
    + " 'corners': [int(c.max()) for c in (d[:16, :16], d[:16, -16:], d[-16:, :16], d[-16:, -16:])]}))",
  ].join("\n");
  const run = spawnSync(python, ["-I", "-c", code, first, second, JSON.stringify(boxes)],
    { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
  assert.equal(run.status, 0, `comparing the exports failed:\n${run.stdout}${run.stderr}`);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}

const pixelAt = (picture, x, y) => {
  const at = (y * picture.width + x) * 4;
  return [picture.data[at], picture.data[at + 1], picture.data[at + 2]];
};
const levelsApart = (p, q) => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]));

// ---------------------------------------------------------------- the view

const stageOf = (page) => page.locator(".stage");
/** The stage's scale, pan (CSS px) and, in Compare, the After pane's photo window (x, y, step), as the app writes them. */
const viewNow = (page) => stageOf(page).evaluate((stage) => ({
  scale: stage.dataset.scale === undefined ? null : Number(stage.dataset.scale),
  pan: stage.dataset.pan.split(" ").map(Number),
  window: stage.dataset.window === undefined ? null : stage.dataset.window.split(" ").map(Number),
})).then((got) => ({ ...got, window: got.window && { x: got.window[0], y: got.window[1], step: got.window[2] } }));
/** The panes and the buffer in device pixels, placed as the app places them, and the device pixel ratio. */
const paneRects = (page) => page.evaluate(() => {
  const stage = document.querySelector(".stage");
  const area = stage.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const rect = (element) => {
    const r = element.getBoundingClientRect();
    return { x: Math.round((r.left - area.left) * ratio), y: Math.round((r.top - area.top) * ratio), width: Math.round(r.width * ratio), height: Math.round(r.height * ratio) };
  };
  const found = [...stage.querySelectorAll(":scope > .compare-panes > .pane")];
  return {
    ratio, buffer: { width: Math.round(area.width * ratio), height: Math.round(area.height * ratio) },
    before: found.length === 2 ? rect(found[0]) : null, after: found.length === 2 ? rect(found[1]) : null,
  };
});
const paneBox = (page, which) => page.locator(`.pane[data-pane="${which}"]`).boundingBox();
const compareShown = (page) => readShown(page, ".stage-compare");
/** A photo point as a pixel of the pane it is in (device px, from the pane's top left), through that pane's window. */
const inPane = (window, [x, y]) => [(x - window.x) / window.step, (y - window.y) / window.step];
const roundTo = (value, places = 3) => Number(value.toFixed(places));

/** The eye boxes (fractions) of a ready eye tool as pane pixels, clipped to the pane: [i0, j0, i1, j1] (end exclusive). */
function eyeRects(eyes, window, pane) {
  const found = [];
  for (const eye of eyes) {
    const [fx, fy, fw, fh] = eye.box;
    const [i0, j0] = inPane(window, [fx * PHOTO.width, fy * PHOTO.height]);
    const [i1, j1] = inPane(window, [(fx + fw) * PHOTO.width, (fy + fh) * PHOTO.height]);
    const rect = [Math.max(0, Math.floor(i0)), Math.max(0, Math.floor(j0)), Math.min(pane.width, Math.ceil(i1)), Math.min(pane.height, Math.ceil(j1))];
    if (rect[2] > rect[0] && rect[3] > rect[1]) found.push(rect);
  }
  return found;
}

/** How many pixels of the given pane rectangles differ by more than LEVEL between the After pane and the Before pane. */
function paneDifference(shot, rects, regions) {
  let count = 0;
  for (const [i0, j0, i1, j1] of regions) {
    for (let j = j0; j < j1; j += 1) {
      for (let i = i0; i < i1; i += 1) {
        if (levelsApart(pixelAt(shot, rects.after.x + i, rects.after.y + j), pixelAt(shot, rects.before.x + i, rects.before.y + j)) > LEVEL) count += 1;
      }
    }
  }
  return count;
}

/**
 * The 48 × 48 block of the After pane whose top left is pane pixel (i0, j0), against the PNG's pixel and against the
 * screen copy's nearest texel, both at the photo position of each pane pixel. Pane pixel (i0 + i, j0 + j) maps to the
 * photo texel floor(originX + (i0 + i + 0.5) * step) in x and the same in y, with originX and step the window's origin
 * and step rounded to float32 (Math.fround), the way the GPU samples the view. The sums after the rounding are plain
 * double arithmetic.
 */
function blockAgainst(shot, rects, window, [i0, j0], pngBytes, screen, size = 48) {
  assert.ok(i0 >= 0 && j0 >= 0 && i0 + size <= rects.after.width && j0 + size <= rects.after.height,
    `the ${size} × ${size} block at (${i0}, ${j0}) lies inside the After pane ${JSON.stringify(rects.after)}`);
  // The GPU samples in float32: the window origin and step go through Math.fround, then the same floor rule.
  const originX = Math.fround(window.x), originY = Math.fround(window.y), step = Math.fround(window.step);
  let sumPng = 0, maxPng = 0, sumScreen = 0;
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const got = pixelAt(shot, rects.after.x + i0 + i, rects.after.y + j0 + j);
      const fx = originX + (i0 + i + 0.5) * step;
      const fy = originY + (j0 + j + 0.5) * step;
      const tx = Math.floor(fx), ty = Math.floor(fy);
      assert.ok(tx >= 0 && ty >= 0 && tx < PHOTO.width && ty < PHOTO.height, `the block lies inside the photo (${tx}, ${ty})`);
      const at = (ty * PHOTO.width + tx) * 3;
      const apart = levelsApart(got, [pngBytes[at], pngBytes[at + 1], pngBytes[at + 2]]);
      sumPng += apart;
      maxPng = Math.max(maxPng, apart);
      const sx = Math.min(screen.width - 1, Math.floor(fx * screen.width / PHOTO.width));
      const sy = Math.min(screen.height - 1, Math.floor(fy * screen.height / PHOTO.height));
      sumScreen += levelsApart(got, pixelAt(screen, sx, sy));
    }
  }
  return { meanPng: sumPng / (size * size), maxPng, meanScreen: sumScreen / (size * size) };
}

// ---------------------------------------------------------------- the tools

const settingsOf = async (page, name) => (await settingsNow(page))[TOOL_ID[name]];
/** Switches an eye tool on or off through its checkbox, and waits until the settings say so. */
async function setTool(page, name, on) {
  const toggle = checkboxOf(page, name);
  if ((await toggle.isChecked()) !== on) await toggle.click();
  await poll(`${name} to be ${on ? "on" : "off"}`, async () => (await settingsOf(page, name)).on, (now) => now === on, 15 * SECOND, 100);
}
/** Strength to 0 (Home) or 100 (End) with the keyboard, as a customer would. */
async function setStrength(page, name, key) {
  await expand(page, name);
  const slider = tool(page, name).getByRole("slider", { name: "Strength", exact: true });
  await slider.focus();
  await page.keyboard.press(key);
  const want = key === "Home" ? 0 : 100;
  await poll(`${name}’s Strength to be ${want}`, async () => (await settingsOf(page, name)).amount, (now) => now === want, 15 * SECOND, 100);
  await slider.blur();
}
/** The After canvas of the copy view, once it is shown: its pixels and how it differs from the screen copy. */
async function afterAgainst(page, screen, boxes) {
  if (await canvasHidden(page)) return null;
  const canvas = await readShown(page, ".stage-after");
  return { canvas, diff: compareInBoxes(canvas, screen, boxes) };
}
const clickZoomIn = async (page) => {
  const before = (await viewNow(page)).scale;
  await button(page, "Zoom in").click();
  await poll("the zoom to change", async () => (await viewNow(page)).scale, (scale) => scale !== null && scale > before + 1e-6, 10 * SECOND, 100);
};

// ---------------------------------------------------------------- the run

let check = 0;
/** For testing the clean-up only: UR_E2E_FAIL_AFTER=<n> makes the run fail right after check n. */
const failAfter = process.env.UR_E2E_FAIL_AFTER ? Number(process.env.UR_E2E_FAIL_AFTER) : null;
const passed = (what) => {
  console.log(`check ${check} passed: ${what}`);
  if (check === failAfter) throw new Error(`Forced failure after check ${check} (UR_E2E_FAIL_AFTER).`);
};

// ---------------------------------------------------------------- the scaled-eye checks (UR_E2E_SCALED_PHOTO)

/** The After pane of a Compare shot as a picture of its own, in the pane's device pixels. */
function afterPane(shot, rects) {
  const { x, y, width, height } = rects.after;
  assert.ok(x >= 0 && y >= 0 && x + width <= shot.width && y + height <= shot.height, `the After pane lies inside the shot: ${JSON.stringify(rects)}`);
  const data = Buffer.alloc(width * height * 4);
  for (let j = 0; j < height; j += 1) {
    const from = ((y + j) * shot.width + x) * 4;
    shot.data.copy(data, j * width * 4, from, from + width * 4);
  }
  return { width, height, data };
}
/** An eyeRects rectangle [i0, j0, i1, j1] (end exclusive) as a compareInBoxes box (ends inclusive). */
const asBox = ([i0, j0, i1, j1]) => ({ x0: i0, y0: j0, x1: i1 - 1, y1: j1 - 1 });
/** How many pixels of a picture lie inside the box grown by `grow`, and how many lie outside every box grown by `grow`. */
function areas(picture, box, boxes, grow = 2) {
  const hit = (b, x, y) => x >= b.x0 - grow && x <= b.x1 + grow && y >= b.y0 - grow && y <= b.y1 + grow;
  let inside = 0;
  let outside = 0;
  for (let y = 0; y < picture.height; y += 1) {
    for (let x = 0; x < picture.width; x += 1) {
      if (hit(box, x, y)) inside += 1;
      if (!boxes.some((b) => hit(b, x, y))) outside += 1;
    }
  }
  return { inside, outside };
}

/** Checks 1 to 3 of the scaled-eye mode; check 4 (clean output and quit) is the run's own. */
async function scaledChecks(page, photoId) {
  // ---- 1. The app's facts: two eyes, at least one reduced (0 < scale < 1)
  check = 1;
  for (const name of EYE_TOOLS) await setTool(page, name, true);
  const brilliance = await eyeReady(page, photoId, "eyeBrilliance");
  const vessels = await eyeReady(page, photoId, "eyeVessels");
  for (const [name, status] of [["Eye Brilliance", brilliance], ["Eye Vessels", vessels]]) {
    const listed = status.facts.eyes;
    assert.ok(Array.isArray(listed) && listed.length === 2, `${name}’s facts list two eyes: ${JSON.stringify(listed)}`);
    assert.ok(listed.some((eye) => eye.scale > 0 && eye.scale < 1), `${name}’s facts have an eye with 0 < scale < 1: ${JSON.stringify(listed.map((eye) => eye.scale))}`);
  }
  const eyes = brilliance.facts.eyes;
  // The most reduced eye is the scaled eye; its box comes from the facts and the photo's own size, not from constants.
  const scaled = eyes.filter((eye) => eye.scale > 0 && eye.scale < 1).sort((a, b) => a.scale - b.scale)[0];
  const scaledLong = Math.max(scaled.box[2] * PHOTO.width, scaled.box[3] * PHOTO.height);
  assert.ok(scaledLong > 512, `the scaled eye’s box passes 512 px: ${roundTo(scaledLong, 1)}`);
  passed(`both eye tools ready on the ${PHOTO.width} × ${PHOTO.height} photo with 2 eyes; scales ${eyes.map((eye) => roundTo(eye.scale)).join(", ")}; `
    + `the scaled eye (side ${scaled.side}, scale ${roundTo(scaled.scale)}) is ${roundTo(scaledLong, 1)} px long`);

  // ---- 2. The Compare view draws with the GPU drawer
  check = 2;
  for (const name of EYE_TOOLS) await setStrength(page, name, "End");
  await eyeReady(page, photoId, "eyeVessels");
  await eyeReady(page, photoId, "eyeBrilliance");
  await button(page, "Compare").click();
  await page.locator(".stage.is-compare").waitFor();
  // The app writes its drawer's mode on the canvas (data-mode: webgl2, cpu or none). getContext("webgl2") then returns
  // the context the drawer made, or null when the canvas holds a 2d context; it is not called on a canvas without one.
  const drawer = await page.locator(".stage-compare").evaluate((canvas) => {
    const mode = canvas.dataset.mode ?? null;
    const gl = mode === "webgl2" || mode === "cpu" ? canvas.getContext("webgl2") : null;
    return { mode, webgl2: gl !== null && gl instanceof WebGL2RenderingContext, lost: gl ? gl.isContextLost() : null };
  });
  assert.equal(drawer.mode, "webgl2", `the Compare canvas uses the GPU drawer: ${JSON.stringify(drawer)}`);
  assert.ok(drawer.webgl2 && drawer.lost === false, `the Compare canvas has a live WebGL2 context: ${JSON.stringify(drawer)}`);
  passed(`the Compare canvas’s drawer is ${drawer.mode} and the canvas holds a live WebGL2 context`);

  // ---- 3. Zoom to eyes: the scaled eye shows in the After pane, and nothing leaks out of the eye boxes
  // GPU sub-texel precision (8-bit weights in the linear atlas read of a reduced eye) means this check compares
  // presence and placement, not exact values: the exact values are checked by the CPU fixture in the unit tests.
  check = 3;
  await page.locator(".view-bar").getByRole("button", { name: "Zoom to eyes", exact: true }).click();
  const framedNow = async () => ({ view: await viewNow(page), rects: await paneRects(page) });
  const centreOf = (eye) => [(eye.box[0] + eye.box[2] / 2) * PHOTO.width, (eye.box[1] + eye.box[3] / 2) * PHOTO.height];
  const lands = ({ view, rects }, point) => {
    if (!view.window || !rects.after) return false;
    const [i, j] = inPane(view.window, point);
    return i >= 0 && i < rects.after.width && j >= 0 && j < rects.after.height;
  };
  const framed = await poll("Zoom to eyes to frame both eyes", framedNow,
    (now) => now.view.scale !== null && now.view.scale > 0 && now.view.scale <= 1 && eyes.every((eye) => lands(now, centreOf(eye))), 20 * SECOND, 200);
  console.log(`Zoom to eyes: scale ${roundTo(framed.view.scale)}, window ${JSON.stringify(framed.view.window)}`);
  // The shots are kept here, not in the polled values (a failed poll writes its last value out).
  let shot = null;
  const take = async () => {
    const now = await framedNow();
    shot = { now, picture: await compareShown(page) };
    const rects = eyeRects(eyes, now.view.window, now.rects.after);
    const own = eyeRects([scaled], now.view.window, now.rects.after);
    return { rects, own, differ: paneDifference(shot.picture, now.rects, rects), ownDiffer: paneDifference(shot.picture, now.rects, own) };
  };
  const on = await poll("the scaled eye to differ from the Before pane with the eye tools on", take,
    (got) => got.own.length === 1 && got.ownDiffer > 0, 2 * MINUTE, 1000);
  const onShot = shot;
  for (const name of EYE_TOOLS) await setTool(page, name, false);
  await poll("the After pane’s eyes to equal the Before pane’s with the eye tools off", take, (got) => got.differ === 0, 2 * MINUTE, 1000);
  const offShot = shot;
  assert.deepEqual(offShot.now, onShot.now, "the view and the panes are the same in both shots");
  const a = afterPane(onShot.picture, onShot.now.rects);
  const b = afterPane(offShot.picture, offShot.now.rects);
  const boxes = on.rects.map(asBox);
  const own = asBox(on.own[0]);
  const area = areas(a, own, boxes);
  const inOwn = compareInBoxes(a, b, [own]);
  const differInside = inOwn.count - inOwn.outside;
  assert.ok(differInside > 0.01 * area.inside, `the scaled eye’s box (grown by 2) differs in more than 1 % of its ${area.inside} pixels: ${differInside}`);
  const all = compareInBoxes(a, b, boxes);
  assert.ok(area.outside > 0, `some of the After pane lies outside the eye boxes: ${JSON.stringify(area)}`);
  assert.equal(all.outside, 0, `no pixel differs outside the eye boxes grown by 2: ${JSON.stringify(all)}`);
  passed(`Zoom to eyes at scale ${roundTo(framed.view.scale)}: with the eye tools on against off the scaled eye’s box differs in ${differInside} of ${area.inside} pixels `
    + `(${roundTo((100 * differInside) / area.inside, 1)} %); ${all.count} pixels differ in all, none of the ${area.outside} outside the eye boxes`);
}

// A new, empty run folder (a run never reuses one), the signed-in licence files (metadata only), the 3× picture.
for (const file of LICENCE_FILES) {
  assert.ok((await stat(join(signedIn, file)).catch(() => null))?.isFile(), `UR_E2E_SIGNED_IN has no ${file}: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data`);
}
const there = await readdir(base).catch(() => null);
assert.ok(there === null || there.length === 0, `UR_E2E_DIR must be new or empty: ${base}`);
await mkdir(photos, { recursive: true });
if (!SCALED) await mkdir(rawFolder);
await mkdir(userData);
for (const file of LICENCE_FILES) await copyFile(join(signedIn, file), join(userData, file));
let png = null;
if (SCALED) {
  // The scaled-eye mode: a copy of the photo (only read) and its upright size, read by the engine's Python. The engine
  // uprights the photo by its EXIF orientation (files.py: ImageOps.exif_transpose, _displayed_size swaps for 5-8), so
  // the size is swapped here for orientations 5-8 too; the tag is read without loading the pixels.
  await copyFile(SCALED, portraitFile);
  const sized = spawnSync(python, ["-I", "-c", ["import sys", "from PIL import Image", "im = Image.open(sys.argv[1])",
    "swap = im.getexif().get(274, 1) in (5, 6, 7, 8)", "print(im.height, im.width) if swap else print(im.width, im.height)"].join("\n"), portraitFile],
    { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
  assert.equal(sized.status, 0, `reading the scaled photo’s size failed:\n${sized.stdout}${sized.stderr}`);
  const [width, height] = sized.stdout.trim().split(/\s+/).map(Number);
  assert.ok(Number.isInteger(width) && Number.isInteger(height) && Math.max(width, height) > 2560, `the scaled photo is larger than the screen copy: ${sized.stdout.trim()}`);
  PHOTO.width = width;
  PHOTO.height = height;
} else {
const made = spawnSync(python, ["-I", "-c", [
  "import sys", "from PIL import Image",
  "small = Image.open(sys.argv[1]).convert('RGB')",
  "big = small.resize((small.width * 3, small.height * 3), Image.NEAREST)",
  "big.save(sys.argv[2])",
  "open(sys.argv[3], 'wb').write(big.tobytes())",
  "print(big.width, big.height)",
].join("\n"), portraitSource, portraitFile, rawFile], { cwd: engineRoot, env, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
assert.equal(made.status, 0, `making the 3× portrait failed:\n${made.stdout}${made.stderr}`);
assert.equal(made.stdout.trim(), `${PHOTO.width} ${PHOTO.height}`, "the 3× portrait has the expected size");
png = await readFile(rawFile);
assert.equal(png.length, PHOTO.width * PHOTO.height * 3, "the raw pixels of the 3× portrait");
}
const sourceDigest = await sha256(SCALED ?? portraitSource);
const portraitDigest = await sha256(portraitFile);

let run = null;
try {
  run = await launch();
  const { page } = run;

  // Preflight: the copied licence holds here.
  const account = await poll("the copied licence", async () => (await appState(page))?.account.state, (state) => state === "ok" || state === "expiring", 15 * SECOND, 250)
    .catch((error) => assert.fail(`the copied licence isn’t valid here: run e2e/licence.mjs again and point UR_E2E_SIGNED_IN at its user-data (${error.message})`));
  console.log(`licence: ${account}`);
  await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });
  await openPortrait(run);
  const photoId = (await portraitNow(page)).id;
  const screenSize = await page.locator(".stage-image").evaluate((img) => [img.naturalWidth, img.naturalHeight]);

  if (SCALED) {
    await scaledChecks(page, photoId);

    // ---- 4. No error box, no unexpected dialog, a clean quit
    check = 4;
    outputIsClean(run.output.join(""), "The app");
    assert.deepEqual(await run.app.evaluate(() => globalThis.e2eMessageBoxes), [], "no message box was shown");
    assert.equal(await sha256(portraitFile), portraitDigest, "the copy of the scaled photo is unchanged");
    assert.equal(await sha256(SCALED), sourceDigest, "the scaled photo is unchanged");
    await quit(run);
    run = null;
    const leftOver = endRun();
    assert.deepEqual(leftOver, [], "no app or engine process is left");
    passed("no error box, no unexpected dialog or message box, the scaled photo and its copy unchanged, a clean quit, no process left");
  } else {
  // The 3× checks (not indented under this else, so they read as they were).

  // ---- 1. Rows
  check = 1;
  for (const name of EYE_TOOLS) {
    const group = tool(page, name);
    await group.waitFor();
    assert.equal(await checkboxOf(page, name).isChecked(), false, `${name} starts off`);
    await expand(page, name);
    const zoom = group.getByRole("button", { name: "Zoom to eyes", exact: true });
    assert.ok(await zoom.isDisabled(), `${name}’s Zoom to eyes is disabled while the tools are off`);
    assert.equal(await zoom.getAttribute("title"), NOT_ON, `${name}’s Zoom to eyes says why`);
    const slider = group.getByRole("slider", { name: "Strength", exact: true });
    assert.equal(await slider.getAttribute("max"), "100", `${name}’s Strength goes to 100`);
    assert.equal(await button(page, `Reset ${name}`).count(), 1, `${name} has a Reset button`);
  }
  passed(`Eye Vessels and Eye Brilliance each have a checkbox, a disabled Zoom to eyes (“${NOT_ON}”), a Strength slider to 100 and a Reset button`);

  // ---- 2. Prepare
  check = 2;
  const sizeOf = async (name) => JSON.parse(await readFile(join(cacheFolder(photoId), `change-${name}.json`), "utf8"));
  const atlasNames = ["eyesBase", "eyesEyeVessels", "eyesEyeBrilliance"];
  await setTool(page, "Eye Brilliance", true);
  const brilliance = await eyeReady(page, photoId, "eyeBrilliance");
  assert.deepEqual(brilliance.changes.map((change) => change.name), ["eyeBrilliance", ...atlasNames]);
  const eyes = brilliance.facts.eyes;
  assert.ok(Array.isArray(eyes) && eyes.length === 2, `facts.eyes lists two eyes: ${JSON.stringify(eyes)}`);
  assert.equal(eyes[0].face, eyes[1].face, "both eyes are of one face");
  assert.equal(eyes[0].face, 0, "the one face of the portrait is face 0");
  assert.deepEqual(eyes.map((eye) => eye.side).sort(), [0, 1], "one eye of each side");
  const holds = (eye, [x, y]) => {
    const [bx, by, bw, bh] = eye.box;
    return x >= bx * PHOTO.width && x < (bx + bw) * PHOTO.width && y >= by * PHOTO.height && y < (by + bh) * PHOTO.height;
  };
  const eyeOfL = eyes.filter((eye) => holds(eye, L));
  const eyeOfR = eyes.filter((eye) => holds(eye, R));
  assert.ok(eyeOfL.length === 1 && eyeOfR.length === 1 && eyeOfL[0] !== eyeOfR[0], `L and R each lie inside one box: ${JSON.stringify(eyes.map((eye) => eye.box))}`);
  const own = await sizeOf("eyeBrilliance");
  assert.deepEqual([own.width, own.height, own.channels], [screenSize[0], screenSize[1], 3], "change-eyeBrilliance has the screen copy’s size and 3 channels");
  const atlasMeta = await Promise.all(atlasNames.map(sizeOf));
  assert.ok(atlasMeta.every((meta) => meta.channels === 3), "the atlases have 3 channels");
  const atlasWidths = eyes.reduce((sum, eye) => sum + eye.atlas[2], 0);
  assert.ok(atlasMeta[0].width >= atlasWidths, `change-eyesBase is at least ${atlasWidths} wide: ${atlasMeta[0].width}`);
  await setTool(page, "Eye Vessels", true);
  const vessels = await eyeReady(page, photoId, "eyeVessels");
  assert.deepEqual(vessels.changes.map((change) => change.name), ["eyeVessels", ...atlasNames]);
  for (const name of EYE_TOOLS) {
    await expand(page, name);
    const zoom = tool(page, name).getByRole("button", { name: "Zoom to eyes", exact: true });
    assert.ok(await zoom.isEnabled(), `${name}’s Zoom to eyes is enabled now`);
    assert.match(await tool(page, name).locator(".eyes-row").innerText(), /2 eyes/, `${name} says 2 eyes`);
  }
  passed(`both eye tools ready with changes ${brilliance.changes.map((change) => change.name).join(", ")}; 2 eyes of face 0, L and R each inside one box; `
    + `change-eyeBrilliance ${own.width} × ${own.height}, change-eyesBase ${atlasMeta[0].width} × ${atlasMeta[0].height}`);

  // ---- 3. The After view (copy mode)
  check = 3;
  const screen = await readShown(page, ".stage-image");
  assert.deepEqual([screen.width, screen.height], screenSize, "the screen copy as read");
  const boxes = eyes.map((eye) => ({
    x0: eye.box[0] * screen.width, y0: eye.box[1] * screen.height,
    x1: (eye.box[0] + eye.box[2]) * screen.width, y1: (eye.box[1] + eye.box[3]) * screen.height,
  }));
  const shown = await poll("the After view to show the eye terms", () => afterAgainst(page, screen, boxes), (seen) => seen !== null && seen.diff.count > 0, 2 * MINUTE, 1000);
  assert.equal(shown.diff.outside, 0, `pixels differ outside the two boxes grown by 2: ${JSON.stringify(shown.diff)}`);
  const corners = cornerDifference(shown.canvas, screen);
  assert.ok(corners <= LEVEL, `the corners differ from the screen copy by ${corners}`);
  passed(`the After canvas differs from the screen copy in ${shown.diff.count} pixels, all inside the two boxes grown by 2; the four corners are equal`);

  // ---- 4. Strength
  check = 4;
  await setTool(page, "Eye Vessels", false);
  await setStrength(page, "Eye Brilliance", "Home");
  await poll("the canvas to equal the screen copy at Strength 0", async () => {
    const seen = await afterAgainst(page, screen, boxes);
    return seen === null ? { hidden: true } : { count: seen.diff.count };
  }, (seen) => seen.hidden === true || seen.count === 0, MINUTE, 1000);
  await setStrength(page, "Eye Brilliance", "End");
  const again = await poll("the canvas to differ again at Strength 100", () => afterAgainst(page, screen, boxes), (seen) => seen !== null && seen.diff.count > 0, MINUTE, 1000);
  const stored = await portraitNow(page);
  const refused = await page.evaluate(({ id, settings }) => window.retouch.setRetouch(id, settings),
    { id: photoId, settings: { ...stored.retouch, eyeBrilliance: { on: true, amount: 150 } } });
  assert.equal(refused.ok, false, "Strength 150 is refused");
  assert.equal((await settingsNow(page)).eyeBrilliance.amount, 100, "the stored Strength stays 100");
  passed(`Strength 0 shows the screen copy, Strength 100 differs again (${again.diff.count} pixels); setRetouch with 150 answers ok: false and the stored Strength stays 100`);

  // ---- 5. Compare
  check = 5;
  await button(page, "Compare").click();
  await page.locator(".stage.is-compare").waitFor();
  assert.deepEqual(await page.locator(".stage.is-compare .pane").evaluateAll((panes) => panes.map((pane) => pane.dataset.pane)), ["before", "after"]);
  assert.equal((await page.locator('.pane[data-pane="before"] .stage-label').innerText()).trim(), "Before", "the first pane says Before");
  const stageBox = await stageOf(page).boundingBox();
  const canvasBox = await page.locator(".stage-compare").boundingBox();
  for (const key of ["x", "y", "width", "height"]) assert.ok(Math.abs(stageBox[key] - canvasBox[key]) <= 1, `the Compare canvas’s ${key} is the stage’s: ${JSON.stringify({ stageBox, canvasBox })}`);
  for (const name of ["Before", "After", "Show changes"]) assert.ok(await button(page, name).isDisabled(), `${name} is disabled in Compare`);
  for (let step = 0; step < 3; step += 1) await clickZoomIn(page);
  const beforePane = await paneBox(page, "before");
  await page.mouse.move(beforePane.x + beforePane.width / 2, beforePane.y + beforePane.height / 2);
  const panBefore = (await viewNow(page)).pan;
  await page.mouse.wheel(0, 120);
  const panAfter = await poll("the wheel to move the pan", async () => (await viewNow(page)).pan, (pan) => pan.join(" ") !== panBefore.join(" "), 10 * SECOND, 100);
  passed(`Compare shows two panes (Before, After) under a canvas the size of the stage; the Before, After and Show changes buttons are disabled; `
    + `a wheel of 120 px moved the pan from ${panBefore.join(" ")} to ${panAfter.join(" ")}`);

  // ---- 6. Zoom to eyes shows the real pixels
  check = 6;
  await setTool(page, "Eye Vessels", true);
  await setStrength(page, "Eye Vessels", "Home");
  await setStrength(page, "Eye Brilliance", "Home");
  await eyeReady(page, photoId, "eyeVessels");
  await eyeReady(page, photoId, "eyeBrilliance");
  await page.locator(".view-bar").getByRole("button", { name: "Zoom to eyes", exact: true }).click();
  const framedNow = async () => ({ view: await viewNow(page), rects: await paneRects(page) });
  const lands = ({ view, rects }, point) => {
    if (!view.window || !rects.after) return false;
    const [i, j] = inPane(view.window, point);
    return i >= 0 && i < rects.after.width && j >= 0 && j < rects.after.height;
  };
  const framed = await poll("Zoom to eyes to frame both eyes", framedNow,
    (now) => now.view.scale !== null && now.view.scale > 0 && now.view.scale <= 1 && lands(now, L) && lands(now, R), 20 * SECOND, 200);
  console.log(`Zoom to eyes: scale ${roundTo(framed.view.scale)}, window ${JSON.stringify(framed.view.window)}`);
  // Drag the After pane so that L is at its centre.
  const dpr = framed.rects.ratio;
  const [li, lj] = inPane(framed.view.window, L);
  const afterBox = await paneBox(page, "after");
  const centre = { x: afterBox.x + afterBox.width / 2, y: afterBox.y + afterBox.height / 2 };
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + (framed.rects.after.width / 2 - li) / dpr, centre.y + (framed.rects.after.height / 2 - lj) / dpr, { steps: 10 });
  await page.mouse.up();
  await poll("L to sit at the After pane’s centre", async () => {
    const now = await framedNow();
    const [i, j] = inPane(now.view.window, L);
    return Math.hypot(i - now.rects.after.width / 2, j - now.rects.after.height / 2);
  }, (apart) => apart <= 2, 10 * SECOND, 200);
  for (let step = 0; step < 12 && (await button(page, "Zoom in").isEnabled()); step += 1) {
    await button(page, "Zoom in").click();
    await sleep(200);
  }
  assert.ok(await button(page, "Zoom in").isDisabled(), "Zoom in ends");
  const atTrue = await poll("the view to be at 100 %", () => viewNow(page),
    (now) => now.scale !== null && Math.abs(now.scale - 1) < 1e-9 && now.window !== null && Math.abs(now.window.step - 1) < 1e-9, 10 * SECOND, 200);
  // The 48 × 48 block around L: pixels of the buffer against the PNG and against the screen copy.
  const measure = async () => {
    const now = await framedNow();
    if (!now.view.window || Math.abs(now.view.window.step - 1) > 1e-9) return null;
    const shot = await compareShown(page);
    assert.deepEqual([shot.width, shot.height], [now.rects.buffer.width, now.rects.buffer.height], "the Compare canvas is the stage in device pixels");
    const [ci, cj] = inPane(now.view.window, L);
    const at = [Math.round(ci) - 24, Math.round(cj) - 24];
    return blockAgainst(shot, now.rects, now.view.window, at, png, screen);
  };
  const block = await poll("the atlas pixels to show", measure, (got) => got !== null && got.meanPng <= 1.5 && got.maxPng <= 3, MINUTE, 1000)
    .catch(async (error) => assert.fail(`${error.message} (the block now: ${JSON.stringify(await measure())})`));
  assert.ok(block.meanScreen >= block.meanPng + 2, `the screen copy’s texels are at least 2 levels further from the buffer than the PNG’s: ${JSON.stringify(block)}`);
  passed(`Zoom to eyes framed both eyes at scale ${roundTo(framed.view.scale)}; at 100 % (step ${atTrue.window.step}) the 48 × 48 block around L is within the PNG by mean ${roundTo(block.meanPng)} `
    + `(max ${block.maxPng}) levels and ${roundTo(block.meanScreen)} levels from the screen copy’s nearest texels (float32 texel mapping)`);

  // ---- 7. Inside and outside
  check = 7;
  await setStrength(page, "Eye Brilliance", "End");
  const [ex, ey, ew, eh] = eyeOfL[0].box;
  const inside = async () => {
    const now = await framedNow();
    const shot = await compareShown(page);
    const count = paneDifference(shot, now.rects, eyeRects(eyes, now.view.window, now.rects.after));
    const [ci, bottom] = inPane(now.view.window, [(ex + ew / 2) * PHOTO.width, (ey + eh) * PHOTO.height]);
    const start = [Math.round(ci) - 24, Math.round(bottom) + 24];
    assert.ok(start[0] >= 0 && start[1] >= 0 && start[0] + 48 <= now.rects.after.width && start[1] + 48 <= now.rects.after.height,
      `the cheek block at ${start} lies inside the After pane ${JSON.stringify(now.rects.after)}`);
    const cheek = paneDifference(shot, now.rects, [[start[0], start[1], start[0] + 48, start[1] + 48]]);
    return { count, cheek };
  };
  const changed = await poll("the After pane’s eyes to differ from the Before pane’s", inside, (got) => got.count > 0, MINUTE, 1000);
  assert.equal(changed.cheek, 0, `the cheek block is equal in both panes: ${JSON.stringify(changed)}`);
  passed(`at Strength 100 the eye blocks of the After pane differ from the Before pane’s in ${changed.count} pixels; the 48 × 48 cheek block below L’s box differs in ${changed.cheek}`);

  // ---- 8. Space
  check = 8;
  const afterLabel = page.locator('.pane[data-pane="after"] .stage-label');
  const eyesDiffer = async () => {
    const now = await framedNow();
    return paneDifference(await compareShown(page), now.rects, eyeRects(eyes, now.view.window, now.rects.after));
  };
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.down(" ");
  const held = await poll("Space to show Before in the After pane", async () => ({ count: await eyesDiffer(), labels: await afterLabel.allInnerTexts() }),
    (got) => got.count === 0 && got.labels.length === 1 && got.labels[0].trim() === "Before", 30 * SECOND, 500);
  await page.keyboard.up(" ");
  const released = await poll("the After pane to differ again", async () => ({ count: await eyesDiffer(), labels: await afterLabel.count() }),
    (got) => got.count > 0 && got.labels === 0, 30 * SECOND, 500);
  passed(`Space held: the After pane equals the Before pane in the eye blocks and says ${JSON.stringify(held.labels)}; released: ${released.count} pixels differ again`);

  // ---- 9. Leaving Compare keeps the zoom and pan
  check = 9;
  const noted = await viewNow(page);
  await button(page, "Compare").click();
  await page.locator(".stage.is-compare").waitFor({ state: "detached" });
  const largest = 2560 / PHOTO.height;
  const left = await poll("the ordinary view’s scale", () => viewNow(page), (now) => now.scale !== null && Math.abs(now.scale - largest) <= 1e-3, 10 * SECOND, 200);
  const { clampPan } = await import(new URL("../src/renderer/zoom.ts", import.meta.url).href);
  const content = await stageOf(page).evaluate((stage) => {
    const style = getComputedStyle(stage);
    return {
      width: stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      height: stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      ratio: window.devicePixelRatio || 1,
    };
  });
  const ratioOfScales = left.scale / noted.scale;
  const wanted = clampPan({ x: noted.pan[0] * ratioOfScales, y: noted.pan[1] * ratioOfScales },
    { width: PHOTO.width * left.scale / content.ratio, height: PHOTO.height * left.scale / content.ratio }, content);
  assert.ok(Math.abs(left.pan[0] - wanted.x) <= 1.5 && Math.abs(left.pan[1] - wanted.y) <= 1.5,
    `the pan is the noted pan ${noted.pan} scaled by ${roundTo(ratioOfScales)} and clamped, ${JSON.stringify(wanted)}: ${left.pan}`);
  await button(page, "Compare").click();
  await page.locator(".stage.is-compare").waitFor();
  const back = await poll("Compare’s scale again", () => viewNow(page), (now) => now.scale !== null && Math.abs(now.scale - 1) <= 1e-3, 10 * SECOND, 200);
  passed(`leaving Compare: scale ${roundTo(left.scale, 4)} (the ordinary view’s largest ${roundTo(largest, 4)}), pan ${left.pan.map((n) => roundTo(n, 1))} from ${noted.pan.map((n) => roundTo(n, 1))}; `
    + `Compare again: scale ${roundTo(back.scale, 4)}`);

  // ---- 10. A narrow window stacks the panes
  check = 10;
  const resize = (width, height) => run.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(size[0], size[1]), [width, height]);
  const panesNow = async () => ({ before: await paneBox(page, "before"), after: await paneBox(page, "after") });
  await resize(900, 700);
  const stacked = await poll("the panes to stack", panesNow,
    ({ before, after }) => Math.abs(before.x - after.x) <= 1 && before.y + before.height <= after.y + 0.5, 15 * SECOND, 200);
  await resize(1280, 800);
  const aside = await poll("the panes to sit side by side", panesNow,
    ({ before, after }) => Math.abs(before.y - after.y) <= 1 && before.x + before.width <= after.x + 0.5, 15 * SECOND, 200);
  passed(`at 900 × 700 the Before pane (y ${stacked.before.y}, height ${stacked.before.height}) lies above the After pane (y ${stacked.after.y}); `
    + `at 1280 × 800 they sit side by side (x ${aside.before.x} and ${aside.after.x})`);

  // ---- 11. Exports
  check = 11;
  await button(page, "Compare").click();
  await page.locator(".stage.is-compare").waitFor({ state: "detached" });
  for (const name of EYE_TOOLS) await setTool(page, name, true);
  await eyeReady(page, photoId, "eyeVessels");
  // Both eye tools at Strength 100: check 6 left Eye Vessels at 0.
  await setStrength(page, "Eye Vessels", "End");
  await eyeReady(page, photoId, "eyeVessels");
  await eyeReady(page, photoId, "eyeBrilliance");
  await exportOnce(page, 1);
  for (const name of EYE_TOOLS) await setTool(page, name, false);
  await exportOnce(page, 2);
  const withEyes = join(photos, "portrait-3x_Web.jpg");
  const withoutEyes = join(photos, "portrait-3x_Web-2.jpg");
  await stat(withEyes);
  await stat(withoutEyes);
  const fractions = eyes.map((eye) => [eye.box[0], eye.box[1], eye.box[0] + eye.box[2], eye.box[1] + eye.box[3]]);
  const exported = compareExportsInBoxes(withEyes, withoutEyes, fractions);
  assert.ok(exported.differ > 0, `the two exports differ: ${JSON.stringify(exported)}`);
  assert.equal(exported.outside, 0, `no pixel differs outside the eye boxes grown by 3: ${JSON.stringify(exported)}`);
  assert.deepEqual(exported.corners, [0, 0, 0, 0], `the corners are equal: ${JSON.stringify(exported)}`);
  await setTool(page, "Eye Brilliance", true);
  await eyeReady(page, photoId, "eyeBrilliance");
  await exportOnce(page, 3, "Photoshop layered PSD");
  const layered = (await readdir(photos)).filter((file) => file.endsWith(".psd"));
  assert.equal(layered.length, 1, `one layered PSD in the photos folder: ${layered}`);
  const psdShown = await poll("the layered PSD to be shown in its folder", () => run.app.evaluate(() => globalThis.e2eShown), (shown) => shown.length > 0, 30 * SECOND, 250);
  assert.deepEqual(psdShown.map((path) => resolve(path)), [resolve(join(photos, layered[0]))], "the layered export only showed its PSD in the folder (no real window)");
  const layout = JSON.parse(engineTool("desktop.ur_engine.psd_layers", [join(photos, layered[0])]).trim());
  assert.equal(layout.format, "psd", "a PSD, not a PSB");
  const layerNames = layout.layers.map((layer) => layer.name);
  assert.ok(layerNames.includes("Eye Brilliance"), `the PSD has an Eye Brilliance layer: ${layerNames}`);
  passed(`export with the eye tools and without them: ${exported.size[0]} × ${exported.size[1]}, ${exported.differ} pixels differ, none outside the boxes, corners ${exported.corners}; `
    + `the layered PSD’s layers: ${layerNames.join(", ")}`);

  // ---- 12. Nothing else changed
  check = 12;
  assert.equal(await sha256(portraitFile), portraitDigest, "the 3× portrait is unchanged");
  assert.equal(await sha256(portraitSource), sourceDigest, "the generated sample portrait is unchanged");
  const targets = (await appState(page)).exports.recent.map((item) => item.targetPath).filter((target) => target !== null);
  assert.ok(targets.length >= 3, `the queue reports its files: ${targets}`);
  for (const target of [...targets, ...(await filesIn(base))]) {
    const rel = relative(base, resolve(target));
    assert.ok(rel !== "" && !isAbsolute(rel) && rel.split(sep)[0] !== "..", `${target} lies under UR_E2E_DIR`);
  }
  await quit(run);
  run = null;
  const stillThere = endRun();
  assert.deepEqual(stillThere, [], "no app or engine process is left");
  passed(`the portrait’s sha256 is unchanged, ${targets.length} exported files and every file of the run lie under ${base}, no process is left`);
  } // the end of the 3× checks

  console.log("eyes: all checks passed");
} catch (error) {
  console.error(`eyes: check ${check} failed`);
  if (run) {
    for (const [index, open] of run.app.windows().entries()) {
      await open.screenshot({ path: join(base, `failure-${index}.png`) }).catch(() => {});
    }
    console.error("Window problems:", run.problems);
    console.error("App output (last lines):", run.output.join("").split("\n").slice(-40).join("\n"));
  }
  process.exitCode = 1;
  console.error(error);
} finally {
  // Whatever happened, the run's processes end here (by pid, never by name). After a passed run there are none left to end.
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
