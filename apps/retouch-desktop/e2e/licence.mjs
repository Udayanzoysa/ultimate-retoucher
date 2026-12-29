// End-to-end licence run of the PACKAGED Windows app (release/win-unpacked): the app signs in once online through the
// website, a third device is refused, the app exports a retouched photo with the server unreachable (spending one
// offline credit), and back online the spend is settled with a fresh offline reserve.
//
// Needs the private server (UR_E2E_SERVER, default http://127.0.0.1:8011) and website (UR_E2E_WEBSITE, default
// http://127.0.0.1:5183, proxying /api/v1/ to the server); UR_E2E_LOGIN_FILE (the seed_website_demo login file: one
// "email<TAB>password" line per demo customer, read and never printed) and UR_E2E_LOGIN_EMAIL (the demo customer with an
// active Full licence, both places free, no waiting time, at least 3 credits); UR_LICENCE_KEYS (JSON [{kid, publicKey}]
// from the server's licence_public_key command); UR_E2E_DIR, an empty folder under D:\build\tmp\ur-foundation\ (or under
// UR_E2E_ROOT). Everything the run writes, user data included, goes inside UR_E2E_DIR: the app gets Electron's
// --user-data-dir switch (UR_E2E_DIR/user-data, the folder packaged.mjs then uses signed in).
// The sample portrait gets a per-run marker after its WebP data, so every run exports a photo with a fresh hash (the
// account’s already-paid photos are free by design).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { release } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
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
const UNREACHABLE = "http://127.0.0.1:1";
const SIGNED_TEXT = "ur-licence-v1:";
const TOKEN_LIKE = /[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,}/;
const need = (name) => process.env[name] || assert.fail(`Set ${name}.`);
assert.equal(process.platform, "win32", "This run is for the packaged Windows app.");
const runDir = resolve(need("UR_E2E_DIR"));
const loginFile = need("UR_E2E_LOGIN_FILE");
const email = need("UR_E2E_LOGIN_EMAIL");
const licenceKeys = need("UR_LICENCE_KEYS");
const server = (process.env.UR_E2E_SERVER || "http://127.0.0.1:8011").replace(/\/+$/, "");
const website = (process.env.UR_E2E_WEBSITE || "http://127.0.0.1:5183").replace(/\/+$/, "");
const scratch = resolve(process.env.UR_E2E_ROOT || "D:/build/tmp/ur-foundation");
const below = relative(scratch, runDir);
if (below === "" || isAbsolute(below) || below.split(sep)[0] === "..") assert.fail(`UR_E2E_DIR must be a folder under ${scratch}: ${runDir}`);

const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const unpacked = { dir: join(appDir, "release", "win-unpacked"), exe: "Ultimate Retoucher.exe", engine: join("resources", "engine", "ur-engine.exe") };
const executablePath = join(unpacked.dir, unpacked.exe);
const userData = join(runDir, "user-data");
const portraits = join(runDir, "licence-portrait");
// The repository's generated sample portrait (not a real person), copied into the run folder.
const portraitSource = resolve(appDir, "..", "customer-portal", "public", "studio-preview.webp");
// Where an installed app would keep its data: it must stay untouched by this run.
const realData = join(process.env.APPDATA ?? "", "Ultimate Retoucher");

const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", UR_SERVER_ORIGIN: server, UR_WEBSITE_ORIGIN: website, UR_LICENCE_KEYS: licenceKeys };
for (const name of ["NODE_OPTIONS", "ELECTRON_RUN_AS_NODE", "UR_USER_DATA", "UR_ENGINE_PYTHON", "UR_ENGINE_ROOT", "UR_E2E_LOGIN_FILE", "UR_E2E_LOGIN_EMAIL"]) delete env[name];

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

// ---- the server and the website ----

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One HTTP call; the answer's status, parsed JSON (or null) and text. Never puts a request body in an error. */
async function call(url, { method = "GET", headers = {}, body } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method, redirect: "manual", signal: AbortSignal.timeout(30 * SECOND),
      headers: { Accept: "application/json", ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    assert.fail(`${method} ${new URL(url).pathname} couldn’t be reached: ${error.cause?.code ?? error.message}`);
  }
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: response.status, data, text, response };
}

/** Fails with the status and the server's {code, message} unless the answer is 2xx. */
function ok(answer, what) {
  if (answer.status >= 200 && answer.status < 300) return answer;
  return assert.fail(`${what} answered ${answer.status}: ${JSON.stringify({ code: answer.data?.code ?? null, message: answer.data?.message ?? null })}`);
}

/** An app call straight to the server, as the app makes it: X-App-Version, and AppSession auth when there is a key. */
const appCall = (path, { method = "POST", body, sessionKey, appVersion }) => call(`${server}/api/v1/${path}`, {
  method, body, headers: { "X-App-Version": appVersion, ...(sessionKey ? { Authorization: `AppSession ${sessionKey}` } : {}) },
});
const api = async (path, o) => ok(await appCall(path, o), `${o.method ?? "POST"} /api/v1/${path}`);

/**
 * A browser-like website session: its own cookie jar, a fresh CSRF token (GET /api/v1/auth/csrf/) for every POST, sent
 * as X-CSRFToken with the website's Origin, as the portal's api client does. Every call goes through the website origin.
 */
function websiteSession() {
  const cookies = new Map();
  const send = async (method, path, body) => {
    const headers = {};
    if (method !== "GET") {
      const csrf = ok(await send("GET", "/api/v1/auth/csrf/"), "GET /api/v1/auth/csrf/").data?.csrfToken;
      assert.ok(typeof csrf === "string" && csrf !== "", "the website gave a CSRF token");
      headers["X-CSRFToken"] = csrf;
      headers.Origin = website;
    }
    if (cookies.size > 0) headers.Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const answer = await call(`${website}${path}`, { method, headers, body });
    for (const line of answer.response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(";");
      const at = pair.indexOf("=");
      if (at <= 0) continue;
      const name = pair.slice(0, at).trim();
      const value = pair.slice(at + 1).trim();
      const gone = value === "" || attributes.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a));
      if (gone) cookies.delete(name); else cookies.set(name, value);
    }
    return answer;
  };
  return {
    get: async (path) => ok(await send("GET", path), `GET ${path}`),
    post: async (path, body) => ok(await send("POST", path, body), `POST ${path}`),
    /** The demo login; a refusal names the status and code only, never the email or the password. */
    login: async (password) => {
      const answer = await send("POST", "/api/v1/auth/login/", { email, password });
      if (answer.status !== 200) assert.fail(`The website refused the demo login: ${answer.status} ${answer.data?.code ?? ""}`.trim());
    },
  };
}

/** The demo customer's password from the login file. Nothing from the file is ever printed. */
async function demoPassword() {
  const lines = (await readFile(loginFile, "utf8")).split(/\r?\n/);
  for (const line of lines) {
    const tab = line.indexOf("\t");
    if (tab > 0 && line.slice(0, tab) === email && line.slice(tab + 1) !== "") return line.slice(tab + 1);
  }
  return assert.fail("UR_E2E_LOGIN_EMAIL has no line in the login file.");
}

/**
 * A fake device of the harness, with its own Ed25519 key and machine id: the website approves its sign-in, the code
 * is exchanged with the device key, a challenge is signed over "ur-licence-v1:" + nonce + ":" + computer.id and
 * activate is asked. Returns its computer name and the activate answer (refusals included).
 */
async function fakeDevice(session, label, appVersion) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const devicePublicKey = publicKey.export({ format: "jwk" }).x;
  assert.match(devicePublicKey, /^[A-Za-z0-9_-]{43}$/, "the device key is 43 base64url characters");
  const verifier = b64url(randomBytes(32));
  const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
  const computerName = `E2E fake device ${label} ${randomUUID().slice(0, 8)}`;
  const machineId = `ur1-e2e-${randomUUID()}`;
  const { code } = (await session.post("/api/v1/app/sign-in/approve/", { codeChallenge, computerName })).data;
  assert.ok(typeof code === "string" && code !== "", `fake device ${label}: the approval gave a code`);
  const exchange = (await api("app/sign-in/token/", {
    appVersion, body: { code, codeVerifier: verifier, machineId, computerName, os: "windows", appVersion, devicePublicKey },
  })).data;
  const sessionKey = exchange?.sessionKey;
  const computerId = exchange?.computer?.id;
  assert.ok(typeof sessionKey === "string" && typeof computerId === "string", `fake device ${label}: the token exchange gave a session and a computer`);
  const { nonce } = (await api("app/licence/challenge/", { appVersion, sessionKey, body: {} })).data;
  assert.match(nonce, /^[A-Za-z0-9_-]{43}$/, "the nonce is 43 base64url characters");
  const signature = sign(null, Buffer.from(`${SIGNED_TEXT}${nonce}:${computerId}`, "utf8"), privateKey).toString("base64url");
  assert.match(signature, /^[A-Za-z0-9_-]{86}$/, "the signature is 86 base64url characters");
  const body = { nonce, signature, requestKey: randomUUID(), ledger: [] };
  let answer = await appCall("app/licence/activate/", { appVersion, sessionKey, body });
  // licence_busy (409): wait once and retry the same request key, as the app does.
  if (answer.status === 409 && answer.data?.code === "licence_busy") {
    await sleep(3 * SECOND);
    answer = await appCall("app/licence/activate/", { appVersion, sessionKey, body });
  }
  return { computerName, answer };
}

// ---- the packaged app's processes (as packaged.mjs, Windows only) ----

const OWN_IMAGES = /^(Ultimate Retoucher( Helper.*)?|ur-engine)(\.exe)?$/i;
const inside = (path) => path.toLowerCase().startsWith((unpacked.dir + sep).toLowerCase());
const LIST_TIMEOUT = 20 * SECOND;

/**
 * Processes whose program lives in the unpacked folder: { pid, ppid, created, name }. A query that fails or takes more
 * than 20 seconds throws, and then nothing is ended.
 */
function packagedProcesses() {
  const script = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId;"
    + " ppid = [int]$_.ParentProcessId; created = [string]$_.CreationDate.ToUniversalTime().Ticks; name = [string]$_.Name;"
    + " path = [string]$_.ExecutablePath } } | ConvertTo-Json -Compress";
  const out = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: LIST_TIMEOUT });
  if (out.error || out.status !== 0) throw new Error(`Couldn’t list the processes: ${out.error?.message ?? out.stderr}`);
  return [JSON.parse(out.stdout || "[]")].flat().filter((row) => inside(row.path))
    .map((row) => ({ pid: row.pid, ppid: row.ppid, created: row.created, name: row.name }));
}

const sameProcess = (row, known) => row.pid === known.pid && row.created === known.created;
const since = Date.now();
const handles = new Set();
const alive = (handle) => handle.pid !== undefined && handle.exitCode === null && handle.signalCode === null;
let ours = [];

/** Records the run's own processes: a launched app's (its handle's PID or a child of it) and their own-image children. */
function own() {
  const table = packagedProcesses();
  ours = ours.filter((known) => table.some((row) => sameProcess(row, known)));
  const roots = [...handles].filter(alive).map((handle) => handle.pid);
  const early = BigInt(since - SECOND) * 10000n + 621355968000000000n;
  for (let grew = true; grew;) {
    grew = false;
    for (const row of table) {
      if (!OWN_IMAGES.test(row.name) || ours.some((known) => sameProcess(row, known))) continue;
      const root = (roots.includes(row.pid) || roots.includes(row.ppid)) && BigInt(row.created) >= early;
      const parent = ours.find((known) => known.pid === row.ppid);
      if (root || (parent && BigInt(row.created) >= BigInt(parent.created))) {
        ours.push({ pid: row.pid, created: row.created, name: row.name });
        grew = true;
      }
    }
  }
}

function ownIfPossible() {
  try { own(); } catch (error) { console.error(`clean-up: no listing, nothing new recorded: ${error.message}`); }
}

function endRun() {
  ownIfPossible();
  console.error(`clean-up: recorded before ending the apps: ${ours.map((known) => `${known.name} ${known.pid}`).join(", ") || "none"}`);
  for (const handle of handles) {
    try { handle.kill(); } catch { /* gone already */ }
  }
  for (let i = 0; i < 12 && ours.length > 0; i += 1) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    try {
      const now = packagedProcesses();
      if (!ours.some((known) => now.some((row) => sameProcess(row, known)))) break;
    } catch { break; }
  }
  const ended = [];
  const now = packagedProcesses();
  for (const known of ours) {
    if (!now.some((row) => sameProcess(row, known) && OWN_IMAGES.test(row.name))) continue;
    try { process.kill(known.pid, "SIGKILL"); ended.push(known); } catch { /* gone already */ }
  }
  return ended;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    try { endRun(); } catch { /* nothing more is ended */ }
    process.exit(1);
  });
}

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

const sha256 = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const tiles = (page) => page.getByRole("option").evaluateAll((nodes) =>
  nodes.map((node) => ({ name: node.getAttribute("aria-label"), status: node.dataset.status })));
const queueItems = (page) => page.locator("[aria-label=\"Export queue\"] li.queue-item").evaluateAll((nodes) =>
  nodes.map((node) => ({ status: node.dataset.status, text: node.textContent })));
/** The whole app state (never printed: it holds the email). */
const appState = (page) => page.evaluate(async () => {
  const result = await window.retouch.getState();
  return result.ok ? result.value : null;
});
/** The account without the email, for poll messages. */
const accountFacts = (state) => {
  if (!state) return null;
  const { state: s, devicesUsed, devicesTotal, offlineCredits, balance, pending, lastSyncAt, message } = state.account;
  return { state: s, devicesUsed, devicesTotal, offlineCredits, balance, pending, lastSyncAt, message };
};

/** Starts the packaged app with `extra` env; the dialogs and shell.openExternal answer from the run. */
async function launch(extra = {}) {
  const app = await _electron.launch({ executablePath, args: [...PAINT_COVERED, `--user-data-dir=${userData}`], env: { ...env, ...extra }, timeout: MINUTE });
  handles.add(app.process());
  const shell = app.process();
  const output = [];
  shell.stdout?.on("data", (chunk) => output.push(String(chunk)));
  shell.stderr?.on("data", (chunk) => output.push(String(chunk)));
  own();
  const packaged = await app.evaluate(({ app: electronApp }) => ({ packaged: electronApp.isPackaged, userData: electronApp.getPath("userData") }));
  assert.equal(packaged.packaged, true, "the app runs packaged");
  assert.equal(resolve(packaged.userData).toLowerCase(), userData.toLowerCase(), "the app uses the --user-data-dir folder");
  await app.evaluate(({ dialog }) => {
    globalThis.e2eOpenAnswer = null;
    dialog.showErrorBox = (title, content) => console.error(`E2E error box: ${title}: ${content}`);
    dialog.showOpenDialog = async () => {
      const filePaths = globalThis.e2eOpenAnswer;
      globalThis.e2eOpenAnswer = null;
      return filePaths ? { canceled: false, filePaths } : { canceled: true, filePaths: [] };
    };
  });
  return { app, shell, output };
}

/** Quits the app and waits for every packaged process to end; exit code 0 and no error box. */
async function quit(run, what) {
  own();
  await within(run.app.close(), MINUTE, "The app didn’t quit within a minute.");
  await poll("every packaged process to end", () => packagedProcesses().map((row) => `${row.name} ${row.pid}`), (left) => left.length === 0, 30 * SECOND);
  assert.equal(run.shell.exitCode, 0, `${what}: the app quit with exit code ${run.shell.exitCode}.`);
  const text = run.output.join("");
  assert.ok(!text.includes("E2E error box"), `${what}: the app wrote an error box:\n${text}`);
}

assert.ok(existsSync(executablePath), `The packaged app isn’t built: ${executablePath}`);
assert.ok(existsSync(join(unpacked.dir, unpacked.engine)), `The packaged engine is missing: ${join(unpacked.dir, unpacked.engine)}`);
const realBefore = await listing(realData);
assert.deepEqual(packagedProcesses(), [], "A packaged app is already running.");
await mkdir(runDir, { recursive: true });
assert.deepEqual(await readdir(runDir), [], `UR_E2E_DIR must be an empty folder: ${runDir}`);

let run = null;
try {
  // ---- check 1: preflight ----
  ok(await call(`${server}/health/`), "The server’s GET /health/");
  const session = websiteSession();
  await session.get("/api/v1/auth/csrf/");
  await session.login(await demoPassword());
  const licences = (await session.get("/api/v1/me/licences/")).data;
  const full = Array.isArray(licences) ? licences.find((one) => one.kind === "full" && one.status === "active") : undefined;
  assert.ok(full, "The demo customer has no active Full licence.");
  const usedOf = (licence) => licence.places.filter((place) => place.computer !== null).length;
  const waiting = full.cooldownUntil !== null && Date.parse(full.cooldownUntil) > Date.now();
  if (usedOf(full) !== 0 || waiting) assert.fail(`Free both places of ${email} (support override with the 24-hour wait ended) before this run.`);
  console.log(`check 1 passed: the server and the website answer; the demo customer’s Full licence has devicesUsed 0 of ${full.places.length}`);

  // ---- check 2: online sign-in ----
  run = await launch();
  let page = await run.app.firstWindow();
  await run.app.evaluate(({ shell }) => { shell.openExternal = async (url) => { globalThis.e2eOpened = url; }; });
  await button(page, "Account").click();
  const panel = page.getByRole("dialog", { name: "Account" });
  await button(panel, "Sign in").click();
  const opened = new URL(await poll("the sign-in page to be opened", () => run.app.evaluate(() => globalThis.e2eOpened ?? null), Boolean, 30 * SECOND));
  assert.equal(`${opened.origin}${opened.pathname}`, `${website}/app/sign-in`, "the app opened the website’s sign-in page");
  const asked = Object.fromEntries(["challenge", "computer", "state", "redirect"].map((name) => [name, opened.searchParams.get(name)]));
  assert.ok(Object.values(asked).every((value) => value), "the sign-in link has challenge, computer, state and redirect");
  const { code } = (await session.post("/api/v1/app/sign-in/approve/", { codeChallenge: asked.challenge, computerName: asked.computer })).data;
  const callback = new URL(asked.redirect);
  assert.equal(callback.hostname, "127.0.0.1", "the redirect goes to this computer");
  callback.searchParams.set("code", code);
  callback.searchParams.set("state", asked.state);
  assert.equal((await call(callback.href, { headers: { Accept: "text/html" } })).status, 200, "the app’s sign-in listener took the code");
  const signed = await poll("the app to be signed in with one device used", async () => accountFacts(await appState(page)),
    (seen) => seen?.state === "ok" && seen.devicesUsed === 1, MINUTE);
  await panel.getByText("Devices used: 1 of 2", { exact: true }).waitFor({ timeout: 10 * SECOND });
  const online = await appState(page);
  const N = online.account.offlineCredits?.total;
  const B = online.account.balance;
  assert.ok(Number.isInteger(N) && N > 0, `the offline budget is above 0: ${JSON.stringify(signed)}`);
  assert.ok(Number.isInteger(B), `the balance is known: ${JSON.stringify(signed)}`);
  const appComputer = online.account.devices.find((device) => device.thisDevice)?.name;
  assert.ok(appComputer, "the device list names this PC");
  const appVersion = online.version;
  const shown = JSON.stringify(await page.evaluate(() => window.retouch.getState()));
  assert.ok(!shown.includes("sessionKey"), "getState() has no session key");
  assert.ok(!TOKEN_LIKE.test(shown), "getState() has no 3-part token");
  await quit(run, "check 2");
  run = null;
  console.log(`check 2 passed: signed in through the website; “Devices used: 1 of 2”; offline credits ${N}, balance ${B}; no session key or token in getState(); quit`);

  // ---- check 3: third device ----
  const fake1 = await fakeDevice(session, 1, appVersion);
  ok(fake1.answer, "Fake device 1’s POST /api/v1/app/licence/activate/");
  assert.equal(typeof fake1.answer.data.token, "string", "fake device 1 got a token");
  assert.equal(fake1.answer.data.token.split(".").length, 3, "fake device 1’s token has 3 parts");
  assert.equal(fake1.answer.data.licence.devicesUsed, 2, "fake device 1 takes the second place");
  // The balance after fake device 1's offline reserve: what the account has free when check 4 starts.
  const balanceBefore = fake1.answer.data.balance;
  assert.ok(Number.isInteger(balanceBefore), "fake device 1’s answer gives the balance");
  const fake2 = await fakeDevice(session, 2, appVersion);
  assert.equal(fake2.answer.status, 409, `fake device 2 is refused: ${fake2.answer.status} ${fake2.answer.data?.code}`);
  assert.equal(fake2.answer.data?.code, "no_free_place", "fake device 2 is refused with no_free_place");
  const refusal = JSON.stringify(fake2.answer.data);
  assert.ok(refusal.includes(appComputer), `the refusal names the packaged app’s computer: ${refusal}`);
  assert.ok(refusal.includes(fake1.computerName), `the refusal names fake device 1: ${refusal}`);
  console.log(`check 3 passed: fake device 1 (${fake1.computerName}) got a token, devicesUsed 2; fake device 2 got no_free_place naming “${appComputer}” and “${fake1.computerName}”`);

  // ---- check 4: server unreachable ----
  run = await launch({ UR_SERVER_ORIGIN: UNREACHABLE });
  page = await run.app.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await poll("the licence to be valid with the server unreachable", async () => accountFacts(await appState(page)), (seen) => seen?.state === "ok", 15 * SECOND);
  await mkdir(portraits);
  const original = join(portraits, "portrait.webp");
  // The sample bytes plus a per-run marker after the WebP data (the RIFF size field does not count it, so decoders ignore it):
  // the account’s already-paid photos are free by design, so the photo key (sha256 of the bytes) must differ every run.
  await writeFile(original, Buffer.concat([await readFile(portraitSource), Buffer.from("ur-e2e-run:" + randomUUID())]));
  const originalHash = await sha256(original);
  await run.app.evaluate((_modules, paths) => { globalThis.e2eOpenAnswer = paths; }, [portraits]);
  await button(page, "Choose folder").click();
  await page.getByRole("region", { name: "Last import", exact: true }).getByRole("button", { name: /^Open session/ }).click();
  await page.getByRole("heading", { level: 1, name: basename(portraits), exact: true }).waitFor();
  await page.getByRole("option", { name: "portrait.webp", exact: true }).dblclick();
  await page.getByRole("checkbox", { name: "Dodge & Burn", exact: true }).click();
  await poll("Dodge & Burn to be saved on", async () => (await appState(page))?.current?.photos.find((photo) => photo.name === "portrait.webp")?.retouch.dodgeBurn.on ?? null,
    (on) => on === true, 10 * SECOND);
  const tool = await poll("Dodge & Burn to be ready", async () => (await appState(page))?.tools?.tools.dodgeBurn ?? null,
    (status) => status !== null && ["ready", "failed", "none"].includes(status.state), 5 * MINUTE);
  assert.equal(tool.state, "ready", `Dodge & Burn is ready: ${JSON.stringify(tool)}`);
  const before = (await queueItems(page)).length;
  await button(page, "Export…").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByRole("radio", { name: "Web sRGB 2048 px", exact: true }).check();
  await dialog.getByRole("button", { name: "Export 1 photo", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  const items = await poll("the offline export to finish", async () => (await queueItems(page)).slice(before),
    (list) => list.length === 1 && ["done", "failed", "stopped"].includes(list[0].status), 5 * MINUTE);
  assert.equal(items[0].status, "done", `the offline export is Done: ${JSON.stringify(items)}`);
  const spent = await poll("one offline credit to be spent and kept for the server", async () => accountFacts(await appState(page)),
    (seen) => seen?.offlineCredits?.left === N - 1 && seen.pending === 1, 30 * SECOND);
  const exportedFile = join(portraits, "portrait_Web.jpg");
  assert.ok(existsSync(exportedFile) && (await stat(exportedFile)).size > 0, `portrait_Web.jpg exists in ${portraits}`);
  assert.deepEqual((await readdir(portraits)).filter((name) => name.endsWith(".part")), [], "no part file is left");
  await button(page, "Sessions").click();
  await run.app.evaluate((_modules, paths) => { globalThis.e2eOpenAnswer = paths; }, [exportedFile]);
  await button(page, "Choose files").click();
  // The panel of the earlier import may still show: wait for the one that lists the exported file.
  await page.getByRole("region", { name: "Last import", exact: true }).filter({ hasText: "portrait_Web.jpg" })
    .getByRole("button", { name: /^Open session/ }).click();
  const reopened = await poll("the exported photo to open", () => tiles(page),
    (seen) => seen.some((t) => t.name === "portrait_Web.jpg" && ["ready", "refused", "missing"].includes(t.status)), 2 * MINUTE);
  assert.equal(reopened.find((t) => t.name === "portrait_Web.jpg").status, "ready", `the exported photo opens ready: ${JSON.stringify(reopened)}`);
  assert.equal(await sha256(original), originalHash, "the original is unchanged");
  const offlineSync = spent.lastSyncAt;
  await quit(run, "check 4");
  run = null;
  console.log(`check 4 passed: with the server unreachable the licence is valid, Dodge & Burn is on, the Web sRGB 2048 px export is Done; `
    + `offline credits ${spent.offlineCredits.left} of ${spent.offlineCredits.total}, 1 spend waiting; portrait_Web.jpg opens ready in a new session; the original’s sha256 is unchanged; quit`);

  // ---- check 5: back online ----
  run = await launch();
  page = await run.app.firstWindow();
  const synced = await poll("the waiting spend to be settled", async () => accountFacts(await appState(page)),
    (seen) => seen?.pending === 0 && seen.lastSyncAt !== null && (offlineSync === null || Date.parse(seen.lastSyncAt) > Date.parse(offlineSync)), MINUTE);
  assert.ok(synced.offlineCredits && synced.offlineCredits.left === synced.offlineCredits.total, `a fresh offline reserve: ${JSON.stringify(synced)}`);
  // One credit is gone: the free balance plus this PC's offline reserve is one less than before the offline export.
  // When the fresh reserve is as large as before (the usual case) this is the balance one credit lower.
  const balanceAfter = balanceBefore + (N - 1) - synced.offlineCredits.total;
  assert.equal(synced.balance, balanceAfter, `the balance is one credit lower: ${JSON.stringify(synced)}`);
  await button(page, "Account").click();
  await page.getByRole("dialog", { name: "Account" }).getByText(`Balance: ${plural(balanceAfter, "credit")}`, { exact: true }).waitFor({ timeout: 10 * SECOND });
  await quit(run, "check 5");
  run = null;
  console.log(`check 5 passed: back online the spend is settled (pending 0, last sync ${synced.lastSyncAt}); the panel shows “Balance: ${plural(balanceAfter, "credit")}” `
    + `(${balanceBefore} before, offline reserve ${N} → ${synced.offlineCredits.total}); offline credits ${synced.offlineCredits.left} of ${synced.offlineCredits.total}; quit`);

  assert.equal(await listing(realData), realBefore, `The real user data folder changed: ${realData}`);
  console.log(`${realData} is unchanged (${realBefore === "absent" ? "absent" : "present"}); user data stayed in ${userData}`);

  // The engine's own hello, from the packaged engine (it ends when its input ends).
  const hello = spawnSync(join(unpacked.dir, unpacked.engine), [], {
    input: `${JSON.stringify({ id: "1", cmd: "hello", args: {} })}\n`, encoding: "utf8", windowsHide: true, timeout: 2 * MINUTE,
  });
  const reply = (hello.stdout ?? "").split("\n").map((line) => line.trim()).find((line) => line.startsWith("{"));
  assert.ok(reply, `the packaged engine answered hello: ${hello.error?.message ?? hello.stderr}`);
  console.log(`Windows ${release()}`);
  console.log(`Ultimate Retoucher ${appVersion}`);
  console.log(`engine hello: ${reply}`);
  console.log("licence end-to-end: PASSED");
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
