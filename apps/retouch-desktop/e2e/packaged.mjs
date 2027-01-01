// Short smoke run of the PACKAGED app (release/win-unpacked on Windows, release/mac-arm64 on the Mac): it starts, the
// engine is ready, a folder of generated samples opens and its photos get ready (camera.dng is developed, the fake
// camera.CR3 refused), a Web export finishes "Done", and the sample portrait opens with Dodge & Burn switched on and
// ready, one spot is healed by hand and Fabric is prepared with one mark,
// a layered PSD is exported with the Photoshop layered PSD template, Eye Brilliance finds both eyes of the portrait and
// prepares its change and atlas files, and Skin Mask gets ready on the portrait and its saved mask has the photo's size.
//
// Needs UR_E2E_DIR, an empty folder under D:\build\tmp\ur-foundation\ (or under UR_E2E_ROOT, needed on the Mac), and
// UR_ENGINE_PYTHON and UR_ENGINE_ROOT only to make the sample photos (desktop.ur_engine.make_samples, never a client
// photo). The packaged app runs its own frozen engine. Everything the run writes, user data included, goes inside
// UR_E2E_DIR: the app gets Electron's --user-data-dir switch.
// The tool and export checks need a signed-in user data folder: run this right after e2e/licence.mjs with the same UR_E2E_DIR and UR_LICENCE_KEYS.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
// Chromium stops painting a window that other windows cover, and then screenshots and frames time out while the PC is
// in use. These switches keep the test window painting and its page running as if it were in front.
const PAINT_COVERED = [
  "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
];
const EMPTY = "Drop photos or folders here";
const ENGINE_READY = "The image engine is ready.";
const need = (name) => process.env[name] || assert.fail(`Set ${name}.`);
const python = resolve(need("UR_ENGINE_PYTHON"));
const engineRoot = resolve(need("UR_ENGINE_ROOT"));
const runDir = resolve(need("UR_E2E_DIR"));
// Step 2 runs set UR_E2E_ROOT=D:/build/tmp/ur-raw/e2e; on Windows it defaults to the build PC's scratch folder.
const scratch = resolve(process.platform === "win32" ? process.env.UR_E2E_ROOT || "D:/build/tmp/ur-foundation" : need("UR_E2E_ROOT"));
const below = relative(scratch, runDir);
if (below === "" || isAbsolute(below) || below.split(sep)[0] === "..") assert.fail(`UR_E2E_DIR must be a folder under ${scratch}: ${runDir}`);

const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const unpacked = process.platform === "win32"
  ? { dir: join(appDir, "release", "win-unpacked"), exe: "Ultimate Retoucher.exe", engine: join("resources", "engine", "ur-engine.exe") }
  : { dir: join(appDir, "release", "mac-arm64"), exe: join("Ultimate Retoucher.app", "Contents", "MacOS", "Ultimate Retoucher"),
      engine: join("Ultimate Retoucher.app", "Contents", "Resources", "engine", "ur-engine") };
const executablePath = join(unpacked.dir, unpacked.exe);
const userData = join(runDir, "user-data");
const samples = join(runDir, "samples");
const portraits = join(runDir, "portrait");
const masks = join(runDir, "masks");
// The repository's generated sample portrait (not a real person), copied into the run folder.
const portraitSource = resolve(appDir, "..", "customer-portal", "public", "studio-preview.webp");
/** The notices shipped inside the engine: the face models' own, and rawpy's and LibRaw's (the Camera RAW decoder). */
const NOTICES = [
  ...["LICENSE-MediaPipe.txt", "LICENSE-YuNet.txt"].map((name) => join(dirname(unpacked.engine), "_internal", "jobs", "assets", name)),
  ...["LICENSE", "LICENSE.LibRaw"].map((name) => join(dirname(unpacked.engine), "licenses", "rawpy", name)),
];
/** The licences of what is bundled into the window and of the engine's PyYAML, expat and mpdecimal, one file beside the engine's folder (scripts/third-party-notices.mjs). */
const THIRD_PARTY = { file: join(dirname(dirname(unpacked.engine)), "THIRD-PARTY-NOTICES.txt"), names: ["PyYAML", "expat", "mpdecimal", "react", "react-dom", "scheduler", "vite"] };
// Where an installed app would keep its data: it must stay untouched by this run.
const realData = process.platform === "win32" ? join(process.env.APPDATA ?? "", "Ultimate Retoucher")
  : join(homedir(), "Library", "Application Support", "Ultimate Retoucher");

const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1" };
delete env.NODE_OPTIONS;
delete env.ELECTRON_RUN_AS_NODE;
delete env.UR_USER_DATA;
delete env.UR_ENGINE_PYTHON;
delete env.UR_ENGINE_ROOT;

function within(promise, ms, message) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function poll(what, read, done = Boolean, timeout = 3 * MINUTE) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}. Last seen: ${JSON.stringify(value)}`);
    await sleep(250);
  }
}

const OWN_IMAGES = /^(Ultimate Retoucher( Helper.*)?|ur-engine)(\.exe)?$/i;
const inside = (path) => path.toLowerCase().startsWith((unpacked.dir + sep).toLowerCase());
const LIST_TIMEOUT = 20 * SECOND;
/** A creation time as a number: 100 ns ticks on Windows, the start time to the second (ms) on the Mac. */
const stamp = (created) => (process.platform === "win32" ? BigInt(created) : BigInt(Date.parse(created)));

/**
 * Processes whose program lives in the unpacked folder: { pid, ppid, created, name }. A query that fails or takes more
 * than 20 seconds throws, and then nothing is ended.
 */
function packagedProcesses() {
  if (process.platform === "win32") {
    const script = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId;"
      + " ppid = [int]$_.ParentProcessId; created = [string]$_.CreationDate.ToUniversalTime().Ticks; name = [string]$_.Name;"
      + " path = [string]$_.ExecutablePath } } | ConvertTo-Json -Compress";
    const out = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: LIST_TIMEOUT });
    if (out.error || out.status !== 0) throw new Error(`Couldn’t list the processes: ${out.error?.message ?? out.stderr}`);
    return [JSON.parse(out.stdout || "[]")].flat().filter((row) => inside(row.path))
      .map((row) => ({ pid: row.pid, ppid: row.ppid, created: row.created, name: row.name }));
  }
  const out = spawnSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,lstart=,command="],
    { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, maxBuffer: 64 * 1024 * 1024, timeout: LIST_TIMEOUT });
  if (out.error || out.status !== 0) throw new Error(`Couldn’t list the processes: ${out.error?.message ?? out.stderr}`);
  return out.stdout.split("\n").map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s+(.*)$/))
    .filter((m) => m && inside(m[4])).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), created: m[3], name: basename(m[4].split(" -")[0]) }));
}

const sameProcess = (row, known) => row.pid === known.pid && row.created === known.created;

/** The start of the run (a second early is allowed for in own()). */
const since = Date.now();
/** The launched apps' ChildProcess handles, kept from the moment launch() resolved (app.process() throws once the app is gone). */
const handles = new Set();
const alive = (handle) => handle.pid !== undefined && handle.exitCode === null && handle.signalCode === null;
/** The run's own processes: { pid, created, name }. A record exists only for a process seen created after its live parent. */
let ours = [];

/**
 * Updates the records. A record whose process is gone (or whose PID now belongs to another process) is deleted. A new
 * process is recorded when it is a launched app's own process (its handle's PID, or a child of it, created since `since`), or when
 * it is an own image created after a recorded process that is its live parent.
 */
function own() {
  const table = packagedProcesses();
  ours = ours.filter((known) => table.some((row) => sameProcess(row, known)));
  const roots = [...handles].filter(alive).map((handle) => handle.pid);
  const early = process.platform === "win32" ? BigInt(since - SECOND) * 10000n + 621355968000000000n : BigInt(since - SECOND);
  for (let grew = true; grew;) {
    grew = false;
    for (const row of table) {
      if (!OWN_IMAGES.test(row.name) || ours.some((known) => sameProcess(row, known))) continue;
      // The handle's own process may be a launcher outside the packaged folder (Playwright starts the app through one on
      // Windows): its direct children count as roots too.
      const root = (roots.includes(row.pid) || roots.includes(row.ppid)) && stamp(row.created) >= early;
      const parent = ours.find((known) => known.pid === row.ppid);
      if (root || (parent && stamp(row.created) >= stamp(parent.created))) {
        ours.push({ pid: row.pid, created: row.created, name: row.name });
        grew = true;
      }
    }
  }
}

/** Records what is running now, while the parents are alive. A failed or timed-out listing records nothing. */
function ownIfPossible() {
  try { own(); } catch (error) { console.error(`clean-up: no listing, nothing new recorded: ${error.message}`); }
}

/** Ends the launched apps through their handles. A handle cannot hit a reused PID, and it stops Playwright's tree kill. */
function endHandles() {
  for (const handle of handles) {
    try { handle.kill(); } catch { /* gone already */ }
  }
}

/** Ends the recorded processes that are still the same process (PID, creation time, own image), one by one. */
function endRecorded() {
  const ended = [];
  const now = packagedProcesses();
  for (const known of ours) {
    if (!now.some((row) => sameProcess(row, known) && OWN_IMAGES.test(row.name))) continue;
    try { process.kill(known.pid, "SIGKILL"); ended.push(known); } catch { /* gone already */ }
  }
  return ended;
}

/**
 * The end of the run, also after a failure: first the children are recorded while the parents live, then the apps are
 * ended through their handles, then the verified records. A failed process query ends nothing more.
 * Returns what the verified kill had to end: what did not exit on its own when its parent died.
 */
function endRun() {
  ownIfPossible();
  console.error(`clean-up: recorded before ending the apps: ${ours.map((known) => `${known.name} ${known.pid}`).join(", ") || "none"}`);
  endHandles();
  // Gives the children 3 seconds to leave on their own, so the report tells which ones needed the verified kill.
  for (let i = 0; i < 12 && ours.length > 0; i += 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    try {
      const now = packagedProcesses();
      if (!ours.some((known) => now.some((row) => sameProcess(row, known)))) break;
    } catch { break; }
  }
  return endRecorded();
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    try { endRun(); } catch { /* nothing more is ended */ }
    process.exit(1);
  });
}

/** For testing the clean-up only: UR_E2E_FAIL_AFTER=<step> (launch or engine-ready) fails the run right after that step. */
const failAfter = process.env.UR_E2E_FAIL_AFTER;
const failHere = (step) => { if (failAfter === step) throw new Error(`Forced failure after ${step} (UR_E2E_FAIL_AFTER).`); };

/** What is in a folder: names, sizes and modification times, or "absent". */
async function listing(folder) {
  if (!existsSync(folder)) return "absent";
  const rows = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { rows.push(`${relative(folder, path)}/`); await walk(path); }
      else { const info = await stat(path); rows.push(`${relative(folder, path)} ${info.size} ${info.mtimeMs}`); }
    }
  };
  await walk(folder);
  return rows.sort().join("\n");
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const tiles = (page) => page.getByRole("option").evaluateAll((nodes) =>
  nodes.map((node) => ({ name: node.getAttribute("aria-label"), status: node.dataset.status })));
/**
 * Windows only: closes the Explorer windows whose folder is inside the run folder (the "after export" step opens one when
 * there is no Photoshop). Waits up to 10 seconds for one to appear. No other window and not explorer.exe is touched.
 * Returns the folders it closed.
 */
async function closeRunExplorerWindows() {
  if (process.platform !== "win32") return [];
  const script = "$root = $env:UR_RUN_DIR.TrimEnd([char]92).ToLowerInvariant(); $closed = @();"
    + " foreach ($w in @((New-Object -ComObject Shell.Application).Windows())) { try { $p = [string]$w.Document.Folder.Self.Path } catch { continue };"
    + " if (-not $p) { continue }; $q = $p.TrimEnd([char]92).ToLowerInvariant();"
    + " if ($q -eq $root -or $q.StartsWith($root + [char]92)) { $closed += $p; $w.Quit() } };"
    + " ConvertTo-Json -Compress -InputObject @($closed)";
  const end = Date.now() + 10 * SECOND;
  for (;;) {
    const out = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", windowsHide: true, timeout: LIST_TIMEOUT, env: { ...process.env, UR_RUN_DIR: runDir } });
    if (out.error || out.status !== 0) throw new Error(`Couldn’t close the Explorer window: ${out.error?.message ?? out.stderr}`);
    const closed = JSON.parse(out.stdout.trim() || "[]");
    if (closed.length > 0 || Date.now() > end) return closed;
    await sleep(500);
  }
}
const queueItems = (page) => page.locator("[aria-label=\"Export queue\"] li.queue-item").evaluateAll((nodes) =>
  nodes.map((node) => ({ status: node.dataset.status, text: node.textContent })));

async function filesIn(folder) {
  const files = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) files.push(...(await filesIn(path)));
    else files.push(path);
  }
  return files;
}

assert.ok(existsSync(executablePath), `The packaged app isn’t built: ${executablePath}`);
for (const notice of NOTICES) assert.ok(existsSync(join(unpacked.dir, notice)), `A licence notice is missing from the packaged app: ${notice}`);
assert.ok(existsSync(join(unpacked.dir, THIRD_PARTY.file)), `The third-party notices are missing from the packaged app: ${THIRD_PARTY.file}`);
const thirdParty = await readFile(join(unpacked.dir, THIRD_PARTY.file), "utf8");
for (const name of THIRD_PARTY.names) assert.match(thirdParty, new RegExp(`^${name} \\d`, "m"), `The third-party notices lack ${name}.`);
assert.ok(existsSync(join(unpacked.dir, unpacked.engine)), `The packaged engine is missing: ${join(unpacked.dir, unpacked.engine)}`);
// An installed app may already keep data there: the run must leave it exactly as it was.
const realBefore = await listing(realData);
assert.deepEqual(packagedProcesses(), [], "A packaged app is already running.");
await mkdir(runDir, { recursive: true });
assert.deepEqual(await readdir(runDir), [], `UR_E2E_DIR must be an empty folder: ${runDir}`);

const made = spawnSync(python, ["-m", "desktop.ur_engine.make_samples", samples], { cwd: engineRoot, env: { ...env, UR_ENGINE_PYTHON: python }, encoding: "utf8", windowsHide: true, timeout: 5 * MINUTE });
assert.equal(made.status, 0, `make_samples failed:\n${made.stdout}${made.stderr}`);
console.log(made.stdout.trim());

let app = null;
try {
  app = await _electron.launch({ executablePath, args: [...PAINT_COVERED, `--user-data-dir=${userData}`], env, timeout: MINUTE });
  handles.add(app.process());
  failHere("launch");
  const shell = app.process();
  const output = [];
  shell.stdout?.on("data", (chunk) => output.push(String(chunk)));
  shell.stderr?.on("data", (chunk) => output.push(String(chunk)));
  own();
  const packaged = await app.evaluate(({ app: electronApp }) => ({ packaged: electronApp.isPackaged, userData: electronApp.getPath("userData") }));
  assert.equal(packaged.packaged, true, "the app runs packaged");
  assert.equal(resolve(packaged.userData).toLowerCase(), userData.toLowerCase(), "the app uses the --user-data-dir folder");
  console.log(`check 1 passed: packaged app started, isPackaged=true, userData=${packaged.userData}`);

  await app.evaluate(({ dialog }) => {
    globalThis.e2eOpenAnswer = null;
    dialog.showErrorBox = (title, content) => console.error(`E2E error box: ${title}: ${content}`);
    dialog.showOpenDialog = async () => {
      const filePaths = globalThis.e2eOpenAnswer;
      globalThis.e2eOpenAnswer = null;
      return filePaths ? { canceled: false, filePaths } : { canceled: true, filePaths: [] };
    };
    // A Save dialog answers once with the path the run set for it, and is cancelled otherwise.
    globalThis.e2eSaveAnswer = null;
    dialog.showSaveDialog = async () => {
      const filePath = globalThis.e2eSaveAnswer;
      globalThis.e2eSaveAnswer = null;
      return filePath ? { canceled: false, filePath } : { canceled: true, filePath: "" };
    };
  });
  const page = await app.firstWindow();
  await page.getByText(EMPTY, { exact: true }).waitFor({ timeout: MINUTE });
  await page.getByRole("status").filter({ hasText: ENGINE_READY }).waitFor({ timeout: 2 * MINUTE });
  failHere("engine-ready"); // the engine is running and not yet recorded
  own();
  console.log(`check 2 passed: the frozen engine is ready (${join(unpacked.dir, unpacked.engine)})`);

  await app.evaluate((_modules, paths) => { globalThis.e2eOpenAnswer = paths; }, [samples]);
  await button(page, "Choose folder").click();
  // Importing from the Import screen shows the Last import panel; Open session goes into the new session.
  await page.getByRole("region", { name: "Last import", exact: true }).getByRole("button", { name: /^Open session/ }).click();
  await page.getByRole("heading", { level: 1, name: "samples", exact: true }).waitFor();
  const all = await poll("the photos to leave the working states", () => tiles(page), (seen) => seen.length === 10 && seen.every((t) => ["ready", "refused"].includes(t.status)));
  const ready = all.filter((t) => t.status === "ready").map((t) => t.name).sort();
  assert.equal(ready.length, 7, `7 photos ready: ${JSON.stringify(all)}`);
  // The samples hold one Camera RAW the engine develops (camera.dng) and one it refuses (the fake camera.CR3).
  assert.ok(ready.includes("camera.dng"), `camera.dng is ready: ${JSON.stringify(all)}`);
  assert.equal(all.find((t) => t.name === "camera.CR3")?.status, "refused", `camera.CR3 is refused: ${JSON.stringify(all)}`);
  console.log(`check 3 passed: the sample folder opened, ${ready.length} photos ready (${ready.join(", ")}), ${all.length - ready.length} refused`);

  await button(page, "Export…").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByRole("radio", { name: "Web sRGB 2048 px", exact: true }).check();
  await dialog.getByRole("button", { name: "Export 7 photos", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  const items = await poll("7 finished exports", () => queueItems(page),
    (list) => list.length === 7 && list.every((item) => ["done", "failed", "stopped"].includes(item.status)), 5 * MINUTE);
  assert.deepEqual(items.filter((item) => item.status !== "done"), [], "Not every export is done.");
  const exported = (await readdir(samples)).filter((name) => /_Web\.jpg$/.test(name)).sort();
  assert.equal(exported.length, 7, `7 Web exports exist: ${exported.join(", ")}`);
  for (const name of exported) assert.ok((await stat(join(samples, name))).size > 0, `${name} is not empty`);
  assert.deepEqual((await readdir(samples)).filter((name) => name.endsWith(".part")), [], "no part file is left");
  console.log(`check 4 passed: Web sRGB 2048 px export finished Done for 7 photos, files present: ${exported.join(", ")}`);

  // A tool: the sample portrait opens, Dodge & Burn is switched on and the packaged engine prepares it.
  await mkdir(portraits);
  await copyFile(portraitSource, join(portraits, "portrait.webp"));
  await button(page, "Sessions").click();
  await app.evaluate((_modules, paths) => { globalThis.e2eOpenAnswer = paths; }, [portraits]);
  await button(page, "Choose folder").click();
  await page.getByRole("region", { name: "Last import", exact: true }).getByRole("button", { name: /^Open session/ }).click();
  await page.getByRole("heading", { level: 1, name: "portrait", exact: true }).waitFor();
  await page.getByRole("option", { name: "portrait.webp", exact: true }).dblclick();
  await page.getByRole("checkbox", { name: "Dodge & Burn", exact: true }).click();
  const tool = await poll("Dodge & Burn to be ready", () => page.evaluate(async () => {
    const result = await window.retouch.getState();
    return result.ok ? result.value.tools?.tools.dodgeBurn ?? null : null;
  }), (status) => status !== null && ["ready", "failed", "none"].includes(status.state), 5 * MINUTE);
  assert.equal(tool.state, "ready", `Dodge & Burn is ready: ${JSON.stringify(tool)}`);
  console.log(`check 5 passed: the sample portrait opened, Dodge & Burn is ready (${tool.changes.map((change) => change.name).join(", ")}); the face models' notices are in the packaged app`);

  // The hand tools: Heal by hand heals one spot and Fabric prepares one mark, each reaching ready in the packaged engine.
  const state = () => page.evaluate(async () => {
    const result = await window.retouch.getState();
    return result.ok ? result.value : null;
  });
  const photoPoint = async (fx, fy) => {
    const box = await page.locator(".stage-image").boundingBox();
    return { x: box.x + fx * box.width, y: box.y + fy * box.height };
  };
  const portraitSettings = async () => (await state()).current?.photos.find((photo) => photo.name === "portrait.webp")?.retouch;
  await page.getByRole("checkbox", { name: "Heal", exact: true }).click();
  await poll("Heal to be ready", async () => (await state())?.tools?.tools.heal ?? null, (status) => status !== null && ["ready", "failed", "none"].includes(status.state), 5 * MINUTE);
  const healGroup = page.getByRole("group", { name: "Heal", exact: true });
  if ((await healGroup.getByRole("button", { name: "Heal", exact: true }).getAttribute("aria-expanded")) !== "true") await healGroup.getByRole("button", { name: "Heal", exact: true }).click();
  await button(page, "Heal by hand").click();
  assert.equal(await button(page, "Heal by hand").getAttribute("aria-pressed"), "true", "Heal by hand is on");
  const spot = await photoPoint(0.57, 0.26);
  await page.mouse.click(spot.x, spot.y);
  await poll("the spot to be saved", async () => (await portraitSettings())?.heal.hand.length ?? 0, (count) => count === 1, 10 * SECOND);
  const hand = await poll("the hand heal to be ready", async () => (await state())?.tools?.hand ?? null, (status) => status !== null && ["ready", "failed"].includes(status.state), 5 * MINUTE);
  assert.equal(hand.state, "ready", `the hand heal is ready: ${JSON.stringify(hand)}`);
  console.log(`check 6 passed: Heal by hand healed one spot (${JSON.stringify((await portraitSettings()).heal.hand)}) and the packaged engine made its change`);

  await page.keyboard.press("Escape");
  await page.getByRole("checkbox", { name: "Fabric", exact: true }).click();
  await poll("Mark clothes to turn on", async () => (await button(page, "Mark clothes").getAttribute("aria-pressed")) === "true", Boolean, 10 * SECOND);
  const mark = await photoPoint(0.30, 0.86);
  await page.mouse.click(mark.x, mark.y);
  await poll("the mark to be saved", async () => (await portraitSettings())?.fabric.marks.length ?? 0, (count) => count === 1, 10 * SECOND);
  const fabricFile = async () => join(userData, "photo-cache", (await state()).tools.photoId, "retouch", "change-fabric.json");
  const fabric = await poll("Fabric to be ready", async () => ({ ...((await state())?.tools?.tools.fabric ?? { state: "none" }), written: existsSync(await fabricFile()) }),
    (status) => status.state === "failed" || (status.state === "ready" && status.written), 5 * MINUTE);
  assert.equal(fabric.state, "ready", `Fabric is ready: ${JSON.stringify(fabric)}`);
  console.log(`check 7 passed: Fabric prepared with one mark (${JSON.stringify((await portraitSettings()).fabric.marks)}) in the packaged engine`);

  // The layered PSD: Heal (one spot), Dodge & Burn and Fabric (one mark) are on. The template's "after export" step finds no
  // Photoshop on a test PC; that must not fail the item. It opens the export folder in Explorer, which is closed here.
  const before = (await queueItems(page)).length;
  await button(page, "Export…").click();
  const layeredDialog = page.getByRole("dialog", { name: "Export" });
  await layeredDialog.getByRole("radio", { name: "Photoshop layered PSD", exact: true }).check();
  await layeredDialog.getByRole("button", { name: "Export 1 photo", exact: true }).click();
  await layeredDialog.waitFor({ state: "detached" });
  // The Explorer window is closed also when an assertion below fails, so a failed run leaves no window behind.
  let explorerClosed = null;
  try {
    const layeredItems = await poll("the layered export to finish", async () => (await queueItems(page)).slice(before),
      (list) => list.length === 1 && ["done", "failed", "stopped"].includes(list[0].status), 5 * MINUTE);
    assert.equal(layeredItems[0].status, "done", `the layered export is done: ${JSON.stringify(layeredItems)}`);
    explorerClosed = await closeRunExplorerWindows();
    const layeredFile = join(portraits, "portrait_Layered.psd");
    assert.ok(existsSync(layeredFile), `portrait_Layered.psd exists in ${portraits}`);
    assert.deepEqual((await filesIn(portraits)).filter((file) => file.endsWith(".part")), [], "no part file is left");
    const layered = spawnSync(python, ["-m", "desktop.ur_engine.psd_layers", layeredFile], { cwd: engineRoot, env: { ...env, UR_ENGINE_PYTHON: python }, encoding: "utf8", windowsHide: true, timeout: MINUTE });
    assert.equal(layered.status, 0, `psd_layers failed:\n${layered.stdout}${layered.stderr}`);
    const layout = JSON.parse(layered.stdout.trim());
    assert.equal(layout.format, "psd", "a PSD, not a PSB");
    assert.equal(layout.bits, 16, "16 bits per channel");
    // The engine names its layers itself: Heal's is still "Heal & Blemish".
    assert.deepEqual(layout.layers.map((layer) => layer.name), ["Photo", "Heal & Blemish", "Dodge & Burn", "Fabric"], "the layers, bottom to top");
    console.log(`check 8 passed: the layered PSD export is Done (${layered.stdout.trim()}); Explorer windows closed: ${explorerClosed.length === 0 ? "none appeared" : explorerClosed.join(", ")}`);
  } finally {
    if (explorerClosed === null) await closeRunExplorerWindows().catch(() => []);
  }

  // Eye Brilliance on the portrait: the packaged engine finds both eyes and prepares the tool's change and the eye atlases.
  await page.getByRole("checkbox", { name: "Eye Brilliance", exact: true }).click();
  const brilliance = await poll("Eye Brilliance to be ready", async () => (await state())?.tools?.tools.eyeBrilliance ?? null,
    (status) => status !== null && ["ready", "failed", "none"].includes(status.state), 5 * MINUTE);
  assert.equal(brilliance.state, "ready", `Eye Brilliance is ready: ${JSON.stringify({ state: brilliance.state, message: brilliance.message })}`);
  const brillianceChanges = brilliance.changes.map((change) => change.name);
  assert.deepEqual(brillianceChanges, ["eyeBrilliance", "eyesBase", "eyesEyeVessels", "eyesEyeBrilliance"], "Eye Brilliance's change and the eye atlases");
  const brillianceEyes = brilliance.facts?.eyes;
  assert.ok(Array.isArray(brillianceEyes) && brillianceEyes.length === 2, `facts.eyes lists two eyes: ${JSON.stringify(brillianceEyes)}`);
  console.log(`check 9 passed: Eye Brilliance is ready on the portrait in the packaged engine; 2 eyes (${brillianceEyes.map((eye) => `face ${eye.face} side ${eye.side} box ${JSON.stringify(eye.box)}`).join("; ")}); `
    + `change ${brillianceChanges[0]}, atlases ${brillianceChanges.slice(1).join(", ")}`);

  // Skin Mask on the portrait: the packaged engine finds the skin, and the saved mask is an 8-bit grey PNG of the photo's size.
  const skinRow = page.getByRole("group", { name: "Skin Mask", exact: true });
  await button(page, "Skin Mask").click();
  const skin = await poll("Skin Mask to be ready", () => skinRow.getAttribute("data-skin"),
    (seen) => ["ready", "none", "failed"].includes(seen), 5 * MINUTE);
  assert.equal(skin, "ready", `Skin Mask is ready: ${skin} (${await skinRow.locator(".tool-state").innerText()})`);
  const photo = (await state()).current.photos.find((one) => one.name === "portrait.webp");
  assert.ok(photo?.width > 0 && photo.height > 0, `the photo's size is known: ${JSON.stringify(photo)}`);
  await mkdir(masks);
  const maskFile = join(masks, "portrait_SkinMask.png");
  await app.evaluate((_modules, path) => { globalThis.e2eSaveAnswer = path; }, maskFile);
  await button(page, "Save mask…").click();
  const line = await poll("the mask to be saved", async () => (await skinRow.locator(".tool-state").innerText()).trim(),
    (text) => text === "Mask saved." || text.startsWith("Couldn’t"), 2 * MINUTE);
  assert.equal(line, "Mask saved.", "the mask is saved");
  assert.deepEqual(await readdir(masks), ["portrait_SkinMask.png"], "the folder has the mask and no part file");
  const head = await readFile(maskFile);
  assert.equal(head.subarray(0, 8).toString("latin1"), "\x89PNG\r\n\x1a\n", "the mask is a PNG");
  const saved = { width: head.readUInt32BE(16), height: head.readUInt32BE(20), bits: head[24], colour: head[25] };
  assert.deepEqual(saved, { width: photo.width, height: photo.height, bits: 8, colour: 0 },
    "the mask has the photo's size, 8 bits, grey");
  console.log(`check 10 passed: Skin Mask is ready on the portrait in the packaged engine; “${line}”: ${basename(maskFile)} is `
    + `${saved.width} × ${saved.height} (the photo is ${photo.width} × ${photo.height}), 8-bit grey, ${head.length} bytes; no part file`);

  own();
  await within(app.close(), MINUTE, "The app didn’t quit within a minute.");
  await poll("every packaged process to end", () => packagedProcesses().map((row) => `${row.name} ${row.pid}`), (left) => left.length === 0, 30 * SECOND);
  app = null;
  assert.equal(shell.exitCode, 0, `The app quit with exit code ${shell.exitCode}.`);
  const text = output.join("");
  assert.ok(!text.includes("E2E error box"), `The app wrote an error box:\n${text}`);
  console.log("check 11 passed: the app quit with exit code 0, no Ultimate Retoucher or ur-engine process left");

  assert.equal(await listing(realData), realBefore, `The real user data folder changed: ${realData}`);
  const written = (await filesIn(userData)).map((file) => relative(userData, file).split(sep).join("/"));
  assert.ok(written.some((file) => file.startsWith("photo-cache/")), "photo-cache is in the run's user data");
  console.log(`check 12 passed: ${realData} is unchanged (${realBefore === "absent" ? "absent" : "present"}); user data stayed in ${userData} (${written.length} files, e.g. ${written.filter((f) => !f.startsWith("Cache/") && !f.startsWith("Code Cache/") && !f.startsWith("GPUCache/")).slice(0, 8).join(", ")})`);
  console.log("packaged smoke: PASSED");
} finally {
  try {
    const left = endRun();
    console.error(left.length > 0
      ? `clean-up: not gone on their own, ended by the verified kill: ${left.map((row) => `${row.name} ${row.pid}`).join(", ")}`
      : "clean-up: nothing was left to end");
  } catch (cleanupError) {
    console.error(`clean-up ended nothing more: ${cleanupError.message}`);
  }
}
