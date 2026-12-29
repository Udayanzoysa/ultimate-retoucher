import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { hasRawCrop } from "../shared/raw-stage-c.ts";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import { availableParallelism, hostname, totalmem } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, safeStorage, session, shell, type IpcMainInvokeEvent } from "electron";
import { NO_SESSION_MENU, type AppState, type MenuState, type OpenTools, type PhotoView, type Template } from "../shared/contract.ts";
import { isAppearance, PAGE_COLOR, type Appearance } from "../shared/theme.ts";
import { buildMenuTemplate } from "./app-menu.ts";
import { applyToPhotos } from "./apply-to-photos.ts";
import { Capabilities } from "./cloud/capabilities.ts";
import { CloudClient } from "./cloud/cloud-client.ts";
import { EngineChoice } from "./engine-choice.ts";
import { Engine, engineCommand, type EngineCmd, type EngineLike, type RequestOptions } from "./engine.ts";
import { defaultWorkers, EnginePool } from "./engine-pool.ts";
import { RetouchError, toResult } from "./errors.ts";
import { folderGone } from "./export-folder.ts";
import { ExportStart } from "./export-start.ts";
import { exportState, rowsPage } from "./export-view.ts";
import { Exporter, selectionOf } from "./exporter.ts";
import { importReport, type ImportRecord } from "./import-report.ts";
import { classify, Importer, listFolder, PHOTO_EXTENSIONS, refusalsFor, type Refusal } from "./importer.ts";
import { changeNameArg, cloudToolsArg, exportStatusArg, idArg, invalidRequest, maskArg, maskNameArg, menuStateArg, nameArg, offsetArg, pathsArg, rawNeutralArgs, rawRecipeArg, retouchArg, saveBackArg, skinMaskArg, templateArg, toolArg, workersArg } from "./ipc-args.ts";
import { Library, rawOf, takesTools, type ExportRow, type PhotoRow, type TemplateRow } from "./library.ts";
import { PREMIUM_TEMPLATE_PREFIX, premiumPreviewFolder, premiumPreviewOf, premiumResultFile, premiumTemplate, premiumTemplateId } from "./premium-preview.ts";
import { selectionRequest } from "../shared/selection.ts";
import { sameRecipe } from "../shared/raw.ts";
import { rawWorkspaceOf } from "./raw-workspace.ts";
import { deliverArrivals, filesFromArgv, Lightroom } from "./lightroom.ts";
import { openInPhotoshop, runProgram } from "./photoshop.ts";
import { BUILD, licenceKeys, originsFor } from "./licence/config.ts";
import { DeviceKey } from "./licence/device-key.ts";
import { Licence } from "./licence/licence.ts";
import { LicenceStore } from "./licence/licence-store.ts";
import { machineId } from "./licence/machine-id.ts";
import { secretBoxFrom } from "./licence/secret-box.ts";
import { ServerClient } from "./licence/server.ts";
import { signIn } from "./licence/sign-in.ts";
import { leaveGuard, saveBackQuestion, signOutQuestion, type Question } from "./questions.ts";
import { describeTemplate, READY_MADE } from "./templates.ts";
import { readCloudTools, turnsCloudToolOn } from "../shared/cloud-tools.ts";
import { newerSettingsLog, readRetouch, turnsToolOn } from "../shared/retouch.ts";
import { parseSkinMask } from "../shared/skin-mask.ts";
import { RawCopies } from "./raw-copies.ts";
import { hasPicture, mediaVersion } from "./sources.ts";
import { StatePusher } from "./state-pusher.ts";
import { jpegSize, ToolPrep } from "./tools.ts";
import { pruneAllMasks, readMask, saveMaskFor } from "./masks.ts";
import { maskTarget, skinMapArg, skinMaskFileName, SkinMaskPrep } from "./skin-mask.ts";
import { dropOpened, sweepOpened } from "./urxm-open.ts";

const rendererDir = join(__dirname, "renderer");
const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2",
};
const contentSecurityPolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' retouch://media", "font-src 'self'", "worker-src 'self'",
  "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");
/** The window's origin: the only one allowed to read media pixels. */
const APP_ORIGIN = "retouch://app";
/** The only files the media protocol serves, from a photo's own cache folder. */
const MEDIA_FILES: Record<string, string> = { thumb: "thumb.jpg", screen: "screen.jpg", crop: "crop.jpg" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONGEST_SESSION_NAME = 60;
/** The library setting that holds the Appearance choice. */
const APPEARANCE = "appearance";
const LIGHTROOM_SESSION = "Photos come into a Lightroom session from Lightroom’s Edit In. Open other photos in their own session.";
const EXPORT_LEFT = "An export of this session still has a file that couldn’t be deleted. Check that its folder is there and not in use, then try again.";

// corsEnabled: the window reads the screen copy's pixels (the retouched view draws on it), which needs CORS between
// retouch://app and retouch://media; only the app's origin is allowed (see `serve`).
protocol.registerSchemesAsPrivileged([{ scheme: "retouch", privileges: { standard: true, secure: true, corsEnabled: true } }]);
// Lets a test run use its own empty user data. Ignored in an installed app. Set before the single-instance lock,
// which belongs to the user data folder.
if (!app.isPackaged && process.env.UR_USER_DATA) {
  const directory = resolve(process.env.UR_USER_DATA);
  mkdirSync(directory, { recursive: true });
  app.setPath("userData", directory);
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const log = (what: string) => (error: unknown) => console.error(what, error);

/** "Photos 17 Dec 2026", from the local date, in the same form as the Lightroom session names. */
function looseSessionName(date: Date): string {
  return `Photos ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** The folder's own name (the whole path for a drive), cut to the 60 characters a session name may have. */
function folderSessionName(folder: string): string {
  return [...(basename(folder) || folder)].slice(0, LONGEST_SESSION_NAME).join("");
}

/** The dropped files, with each dropped folder replaced by its photos (top level, as Choose folder reads it). */
async function gather(paths: string[]): Promise<{ files: string[]; refused: Refusal[]; folders: string[] }> {
  const files: string[] = [];
  const refused: Refusal[] = [];
  const folders: string[] = [];
  for (const path of paths) {
    const isFolder = await stat(path).then((s) => s.isDirectory(), () => false);
    if (!isFolder) {
      files.push(path);
      continue;
    }
    folders.push(path);
    const listed = await listFolder(path);
    files.push(...listed.photos);
    refused.push(...listed.refused);
  }
  return { files, refused, folders };
}

// ---------------------------------------------------------------- state

/** The saved Appearance. Nothing saved, or a value this version doesn't know, is System. */
function savedAppearance(library: Library): Appearance {
  const value = library.setting(APPEARANCE);
  return isAppearance(value) ? value : "system";
}

/** The page colour of the theme the window shows now: the window's own background, seen before the page paints. */
const pageColour = () => PAGE_COLOR[nativeTheme.shouldUseDarkColors ? "dark" : "light"];

const ownTemplate = (row: TemplateRow): Template =>
  ({ id: row.id, name: row.name, readyMade: false, version: row.version, body: row.body });

/** Says once per photo, in the log, that its settings come from a newer version (its tools are off here). */
const noteNewerSettings = newerSettingsLog((line) => console.warn(line));

function photoView(photo: PhotoRow, cacheDir: string, exported: Pick<ExportRow, "status" | "engine"> | null, paid: boolean): PhotoView {
  noteNewerSettings(photo.id, photo.settings.retouch);
  const sha = photo.status === "ready" ? photo.sha256 : null;
  const media = (kind: "thumb" | "screen" | "crop") => (sha && hasPicture(photo, cacheDir) ? `retouch://media/${kind}/${photo.id}?v=${mediaVersion(photo)}` : null);
  const raw = rawOf(photo);
  const workspace = rawWorkspaceOf(photo);
  const cropUrl = raw?.state === "ready" && hasRawCrop(raw.recipe) ? media("crop") : null;
  return {
    id: photo.id, name: photo.name, folder: dirname(photo.path), status: photo.status, message: photo.message,
    format: photo.format, width: photo.width, height: photo.height,
    bits: photo.bits === 8 || photo.bits === 16 ? photo.bits : null, profile: photo.profile,
    thumbUrl: media("thumb"), screenUrl: media("screen"), fromLightroom: photo.snapshotPath !== null,
    ...(cropUrl ? { cropUrl } : {}),
    exportStatus: exported?.status ?? null, exportEngine: exported?.engine ?? null, paid,
    retouch: readRetouch(photo.settings.retouch).settings, cloudTools: readCloudTools(photo.settings.cloudTools), takesTools: takesTools(photo), skinMask: parseSkinMask(photo.settings.skinMask),
    raw,
    ...(workspace ? { rawWorkspace: { editing: workspace.editing, hasApplied: workspace.applied !== null,
      dirty: workspace.editing && !!workspace.applied && !!raw && !sameRecipe(workspace.applied.recipe, raw.recipe) } } : {}),
  };
}

type Live = Pick<AppState, "engine" | "engineMessage" | "notice"> & { currentId: string | null; lastImport: ImportRecord | null };

/** The names of all templates, by id. */
const templateNames = (library: Library) =>
  new Map([...READY_MADE, ...library.templates()].map((template) => [template.id, template.name]));

/** The whole state the window shows, read from the library. */
function buildState(library: Library, exporter: Exporter, live: Live, tools: OpenTools | null, cacheDir: string, licence: Licence, viewedPhotoId: string | null): AppState {
  const current = live.currentId ? library.session(live.currentId) : null;
  const exported = current ? library.latestExports(current.id) : null;
  const photos = current ? library.photos(current.id).map((photo) => {
    const view = photoView(photo, cacheDir, exported?.get(photo.id) ?? null, photo.sha256 !== null && licence.paid(photo.sha256));
    if (photo.id === viewedPhotoId && library.sessionEngine(current.id) === "retouch4me") {
      view.premiumPreview = premiumPreviewOf(library, photo, licence.accountId, cacheDir);
    }
    return view;
  }) : [];
  return {
    version: app.getVersion(),
    // As the window shows it: also a choice that could not be saved.
    appearance: nativeTheme.themeSource,
    engine: live.engine,
    engineMessage: live.engineMessage,
    sessions: library.sessions().map((s) => ({ id: s.id, name: s.name, kind: s.kind, photoCount: s.photoCount })),
    current: current && { id: current.id, name: current.name, kind: current.kind, engine: library.sessionEngine(current.id), photos },
    exports: exportState(library, exporter, current?.id ?? null, templateNames(library)),
    templates: [...READY_MADE, ...library.templates().map(ownTemplate)].map((t) => ({ ...t, summary: describeTemplate(t.body) })),
    notice: live.notice,
    lastImport: live.lastImport && importReport(live.lastImport, (id) => library.photo(id), (id) => library.session(id)?.name ?? null),
    tools,
    account: licence.state(),
  };
}

// ---------------------------------------------------------------- protocol

/**
 * The file for `/thumb/<photoId>` or `/screen/<photoId>`: that photo's `thumb.jpg` or `screen.jpg` in its cache
 * folder, when the photo is in the library. The path is made from the library's id and a fixed name, never from the URL.
 */
function mediaFile(pathname: string, library: Library, cacheDir: string): string | null {
  const [, kind = "", id, ...rest] = pathname.split("/");
  if (!Object.hasOwn(MEDIA_FILES, kind) || rest.length > 0) return null;
  let photo: PhotoRow | null;
  try {
    photo = library.photo(idArg(id));
  } catch {
    return null;
  }
  return photo && join(cacheDir, photo.id, MEDIA_FILES[kind]!);
}

async function serve(request: Request, library: Library, cacheDir: string, accountId: string | null): Promise<Response> {
  const notFound = () => new Response(null, { status: 404 });
  const url = new URL(request.url);
  try {
    if (url.host === "media") {
      let file: string | null;
      if (url.pathname.startsWith("/premium/")) {
        const row = library.export(idArg(url.pathname.slice("/premium/".length)));
        if (!accountId || row?.remote?.account !== accountId || row.engine !== "retouch4me" ||
            !row.templateId?.startsWith(PREMIUM_TEMPLATE_PREFIX) || !library.photo(row.photoId)) return notFound();
        file = premiumResultFile(row, cacheDir);
      } else {
        file = mediaFile(url.pathname, library, cacheDir);
      }
      if (!file) return notFound();
      return new Response(new Uint8Array(await readFile(file)), {
        headers: {
          "Content-Type": "image/jpeg", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
          // The app's own page may read these pixels; no other origin may.
          "Access-Control-Allow-Origin": APP_ORIGIN,
        },
      });
    }
    if (url.host !== "app") return notFound();
    const path = resolve(rendererDir, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`);
    const type = contentTypes[extname(path)];
    if (!path.startsWith(rendererDir + sep) || !type) return notFound();
    return new Response(new Uint8Array(await readFile(path)), {
      headers: { "Content-Type": type, "Content-Security-Policy": contentSecurityPolicy, "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return notFound();
  }
}

// ---------------------------------------------------------------- arrivals

/** The photos named on the command line. A second launch hands its own to this instance. */
const launchFiles = filesFromArgv(process.argv, process.cwd(), app.isPackaged);
let window: BrowserWindow | null = null;
let lightroom: Lightroom | null = null;
/** Opens RAW and .urxm files from the command line in a normal session. Set once the app has started. */
let openInSession: ((paths: string[]) => void) | null = null;
/** Files that arrive (a second launch, macOS open-file) before the app has started wait here. */
const early: string[] = [];
/** Set when the app has begun to quit (`will-quit`), also while it is still starting. */
let quitting = false;

function focusWindow(): void {
  if (!window || window.isDestroyed() || !window.isVisible()) return;
  if (window.isMinimized()) window.restore();
  window.focus();
}

/** Hands photo files to Lightroom's Edit-in handling (RAW and .urxm files to a normal session), or keeps them until the app has started. */
function arrive(paths: string[]): void {
  const photos = paths.filter((path) => classify(path) === "photo");
  if (photos.length === 0) return;
  if (!lightroom || !openInSession) {
    early.push(...photos);
    return;
  }
  const room = lightroom;
  deliverArrivals(photos, { openInSession, toLightroom: (files) => room.arrive(files) }, (what, error) => console.error(what, error));
}

/** Files from outside this process are checked like any request. */
function arriveChecked(files: unknown): void {
  if (!Array.isArray(files) || files.length === 0) return;
  try {
    arrive(pathsArg(files));
  } catch {
    console.error("Files from another launch were not valid paths.");
  }
}

// ---------------------------------------------------------------- start

async function open(): Promise<void> {
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  // 1. Storage
  const userData = app.getPath("userData");
  // Not "cache": where names ignore case (Windows, macOS) that is Chromium's own "Cache" folder.
  const cacheDir = join(userData, "photo-cache");
  const snapshotsDir = join(userData, "snapshots");
  mkdirSync(cacheDir, { recursive: true });
  mkdirSync(snapshotsDir, { recursive: true });
  const library = new Library(join(userData, "sessions.sqlite"));
  // The saved Appearance applies before the window is made: the window's colour and the page's theme follow it.
  nativeTheme.themeSource = savedAppearance(library);

  const live: Live = { engine: "starting", engineMessage: null, notice: null, currentId: null, lastImport: null };
  const state = () => buildState(library, exporter, live, toolPrep.state(), cacheDir, licence, viewedPhotoId);
  const pusher = new StatePusher({
    busy: () => exporter.busy,
    send: () => {
      if (quitting || !window || window.isDestroyed()) return;
      try {
        window.webContents.send("retouch:state", state());
      } catch (error) {
        console.error("The window could not be updated:", error);
      }
    },
  });
  const changed = () => pusher.changed();
  const setEngine = (engine: AppState["engine"], message: string | null) => {
    if (live.engine === engine && live.engineMessage === message) return;
    live.engine = engine;
    live.engineMessage = message;
    changed();
  };
  const setNotice = (notice: AppState["notice"]) => {
    live.notice = notice;
    changed();
  };

  // Account and licence. Only the main process talks to the server; the renderer sees `licence.state()`.
  const box = secretBoxFrom(safeStorage);
  const origins = originsFor(BUILD, { packaged: app.isPackaged, env: process.env });
  const server = new ServerClient({ origin: origins.server, appVersion: app.getVersion() });
  // The licence logs codes only, never a token, key or e-mail address.
  const licenceLog = (...args: unknown[]) => console.error(...args);
  const licence = new Licence({
    store: new LicenceStore(userData, box, licenceLog),
    box,
    deviceKey: { load: () => DeviceKey.load(userData, box), create: () => DeviceKey.create(userData, box) },
    server,
    keys: licenceKeys(BUILD, { packaged: app.isPackaged, env: process.env }),
    signIn: (devicePublicKey) => signIn({
      websiteOrigin: origins.website, server, devicePublicKey, machineId: () => machineId(process.platform),
      hostname: hostname(), platform: process.platform, appVersion: app.getVersion(),
      // Looked up at call time: the end-to-end run replaces `shell.openExternal`.
      openExternal: (url) => shell.openExternal(url),
    }),
    onChange: () => {
      exporter.accountChanged();
      changed();
    },
    log: licenceLog,
  });
  const capabilities = new Capabilities(server, licence);
  const engineChoice = new EngineChoice({ library, licence, capabilities });
  const cloudClient = new CloudClient({ server, account: licence });

  // 2. The engine
  let engine: Engine | null = null;
  try {
    engine = new Engine(engineCommand({
      packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, env: process.env,
    }));
  } catch (error) {
    setEngine("failed", messageOf(error));
  }
  const running = engine;
  /**
   * The engine as the rest of the app uses it. It keeps the state's `engine` up to date. Once the app is quitting,
   * replies are dropped: nothing changes a row after the library is closed.
   */
  const engineLike: EngineLike = {
    request<T>(cmd: EngineCmd, args: object, options?: RequestOptions): Promise<T> {
      if (quitting) return new Promise<T>(() => undefined);
      if (!running) {
        return Promise.reject(new RetouchError("engine_failed", live.engineMessage ?? "The image engine couldn’t start."));
      }
      return new Promise<T>((resolve, reject) => {
        running.request<T>(cmd, args, options).then(
          (value) => {
            if (quitting) return;
            setEngine("ready", null);
            resolve(value);
          },
          (error: unknown) => {
            if (quitting) return;
            if (error instanceof RetouchError && error.code === "engine_failed") {
              setEngine(running.keepsStopping ? "crashed" : "failed", error.message);
            }
            reject(error);
          },
        );
      });
    },
  };

  /**
   * The view engine: a second process from the same command, started on the first request (the first `openTools`).
   * Its failures never change the state's `engine`, which belongs to the work engine: they show as tools that failed.
   */
  let viewEngine: Engine | null = null;
  const viewEngineLike: EngineLike = {
    request<T>(cmd: EngineCmd, args: object, options?: RequestOptions): Promise<T> {
      if (quitting) return new Promise<T>(() => undefined);
      try {
        viewEngine ??= new Engine(engineCommand({
          packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, env: process.env,
        }));
      } catch (error) {
        return Promise.reject(new RetouchError("engine_failed", messageOf(error)));
      }
      const view = viewEngine;
      return new Promise<T>((resolve, reject) => {
        view.request<T>(cmd, args, options).then(
          (value) => { if (!quitting) resolve(value); },
          (error: unknown) => { if (!quitting) reject(error); },
        );
      });
    },
  };
  /** The working copies of the 20 RAW and .urxm photos used last are kept; older ones are made again when opened. */
  let viewedPhotoId: string | null = null;
  const copies: RawCopies = new RawCopies({ library, cacheDir, pinned: () => viewedPhotoId });
  const rememberCopy = (photoId: string) => copies.remember(photoId).catch(log("The recent photos could not be noted:"));
  const toolPrep = new ToolPrep({ library, engine: viewEngineLike, cacheDir, onChange: changed, onUrxmUsed: rememberCopy });
  const skinMask = new SkinMaskPrep({ library, engine: viewEngineLike, cacheDir, onUrxmUsed: rememberCopy });
  // A row of the open photo that changes (read, relinked, a new snapshot, a development) gives its tools a new screen copy.
  const importer = new Importer({
    library, engine: engineLike, cacheDir, onChange: (photoId) => {
      toolPrep.photoChanged(photoId);
      changed();
    },
    onDeveloped: rememberCopy,
    onUrxmUsed: rememberCopy,
  });
  /**
   * The export engines: processes of their own from the same command, started when exports need them, so an import never
   * holds an export up. Their failures show on the export's row and never change the state's `engine`.
   */
  const exportEngines = new EnginePool(() => {
    try {
      return new Engine(engineCommand({
        packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, env: process.env,
      }));
    } catch (error) {
      throw new RetouchError("engine_failed", messageOf(error));
    }
  }, 1);
  const exporter = new Exporter({
    cacheDir,
    library,
    pool: exportEngines,
    workers: defaultWorkers({ cores: availableParallelism(), memory: totalmem() }),
    licence,
    cloud: { client: cloudClient, onRefused: () => capabilities.forget() },
    onChange: changed,
    onRawUsed: rememberCopy,
    onUrxmUsed: rememberCopy,
    pinUrxm: (photoId) => copies.pin(photoId),
    appVersion: app.getVersion(),
    notify: (title, lines) => setNotice({ title, lines }),
    unnotify: (title) => {
      if (live.notice?.title === title) setNotice(null);
    },
    noticeShown: () => live.notice?.title ?? null,
    afterExport: async (action, files) => {
      if (action === "photoshop") {
        return (await openInPhotoshop(files, process.platform, runProgram)) === "opened" ? "done" : "missing";
      }
      if (files[0]) shell.showItemInFolder(files[0]);
      return "done";
    },
  });
  /** Makes a session the one the window shows. */
  const show = (sessionId: string) => {
    library.touchSession(sessionId);
    live.currentId = sessionId;
    changed();
  };
  const startingLightroom = new Lightroom({
    library, importer, userData, onOpen: (sessionId) => show(sessionId), notify: (title, lines) => setNotice({ title, lines }),
  });

  // Sessions and imports
  const sessionArg = (value: unknown) => {
    const id = idArg(value);
    if (!library.session(id)) throw invalidRequest();
    return id;
  };
  /** A session photos may be added to. A Lightroom session takes photos only from Lightroom, with their snapshots. */
  const importSessionArg = (value: unknown) => {
    const id = sessionArg(value);
    if (library.session(id)?.kind === "lightroom") throw new RetouchError("lightroom_session", LIGHTROOM_SESSION);
    return id;
  };
  const newSession = (name: string, shown: boolean) => {
    const { id } = library.addSession(name, "folder");
    if (shown) show(id);
    else changed();
    return id;
  };
  /**
   * Adds the files to a session, or to a new one made only when there is a photo file. The record of the import is set
   * at once, so the window shows what was set aside straight away. The photos get their rows now and are then read one
   * after another in the background. A new session is shown only when `show` is set; otherwise the Import screen stays.
   */
  const startImport = (
    into: { sessionId: string } | { newName: string; show: boolean },
    paths: string[],
    refusedBefore: Refusal[],
  ) => {
    const others = paths.filter((path) => classify(path) !== "photo");
    const photos = paths.filter((path) => classify(path) === "photo");
    const refusedOthers = refusalsFor(others);
    if (photos.length === 0) {
      live.lastImport = {
        sessionId: "sessionId" in into ? into.sessionId : null, photoIds: [], already: [], refused: [...refusedBefore, ...refusedOthers],
      };
      changed();
      return;
    }
    const sessionId = "sessionId" in into ? into.sessionId : newSession(into.newName, into.show);
    const { fresh, already } = importer.register(sessionId, photos);
    live.lastImport = { sessionId, photoIds: fresh, already, refused: [...refusedBefore, ...refusedOthers] };
    changed();
    void importer.readAll(fresh).catch(log("The import stopped:"));
  };
  openInSession = (paths) => startImport({ newName: looseSessionName(new Date()), show: true }, paths, []);
  const checking = new Set<string>();
  /** Brings a session's photos in step with the files on disk, in the background, one check per session at a time. */
  const check = (sessionId: string) => {
    if (checking.has(sessionId)) return;
    checking.add(sessionId);
    void importer.checkSession(sessionId)
      .catch(log("The session could not be checked:"))
      .finally(() => checking.delete(sessionId));
  };
  /**
   * Our own copies of removed photos: decrypted TIFFs, screen copies and Lightroom snapshots. The photos leave the copy
   * list first, so the next start's sweep deletes a decrypted TIFF that cannot be deleted now.
   */
  const forget = async (photos: PhotoRow[]) => {
    await copies.forget(photos.map((photo) => photo.id)).catch(log("Removed photos could not be taken off the copy list:"));
    for (const photo of photos) {
      // In turn with a decryption still running for this photo. Other photos have no such files.
      await dropOpened(join(cacheDir, photo.id)).catch(log("A removed photo’s decrypted file could not be deleted:"));
      for (const folder of [join(cacheDir, photo.id), join(snapshotsDir, photo.id)]) {
        void rm(folder, { recursive: true, force: true }).catch(log("A removed photo’s files could not be deleted:"));
      }
    }
  };
  const findTemplate = (id: string): Template => {
    const template = READY_MADE.find((t) => t.id === id)
      ?? library.templates().map(ownTemplate).find((t) => t.id === id);
    if (!template) throw invalidRequest();
    return template;
  };

  // Appearance and the menus
  let menuState: MenuState = NO_SESSION_MENU;
  const refreshMenu = () => {
    Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate({ ...menuState, appearance: nativeTheme.themeSource }, {
      command: (command) => {
        if (window && !window.isDestroyed()) window.webContents.send("retouch:menu", command);
      },
      appearance: (appearance) => {
        try {
          chooseAppearance(appearance);
        } catch (error) {
          log("The Appearance could not be saved:")(error);
        }
      },
      quit: () => app.quit(),
    }, { mac: process.platform === "darwin", developer: !app.isPackaged })));
  };
  /** The one way to change Appearance, from the menu. A choice that can't be saved holds until the app quits. */
  const chooseAppearance = (appearance: Appearance) => {
    nativeTheme.themeSource = appearance;
    try {
      library.setSetting(APPEARANCE, appearance);
    } finally {
      refreshMenu();
      changed();
    }
  };
  refreshMenu();

  // The window
  protocol.handle("retouch", (request) => serve(request, library, cacheDir, licence.accountId));
  const main = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, show: false, backgroundColor: pageColour(), title: app.getName(), autoHideMenuBar: false,
    webPreferences: { preload: join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false },
  });
  window = main;
  // The window's own colour follows the theme: Appearance, or the computer's setting while Appearance is System.
  const recolour = () => {
    if (!main.isDestroyed()) main.setBackgroundColor(pageColour());
  };
  nativeTheme.on("updated", recolour);
  main.once("ready-to-show", () => main.show());
  main.on("closed", () => {
    window = null;
    nativeTheme.off("updated", recolour);
  });
  // The title is the app's own name: a test build installed beside the released app is told apart. The page has a title of its own.
  main.on("page-title-updated", (event) => event.preventDefault());
  main.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  main.webContents.on("will-navigate", (event) => event.preventDefault());

  // On quit: start no more exports, stop the engines, end the running exports and remove their part files (they wait for
  // the next start), remove those of masks still being saved, then close the library.
  // (`quitting` is already set by the first will-quit listener.)
  let stopping = false;
  let closed = false;
  app.on("will-quit", (event) => {
    if (closed) return;
    event.preventDefault();
    if (stopping) return;
    stopping = true;
    licence.stop();
    pusher.stop();
    const engines = Promise.allSettled([running?.stop(), viewEngine?.stop(), exportEngines.close()]).then((results) => {
      for (const r of results) if (r.status === "rejected") log("The image engine did not stop cleanly:")(r.reason);
    });
    void exporter.close(engines)
      .catch(log("The running exports could not be ended cleanly:"))
      .then(() => skinMask.discardParts())
      .finally(() => {
        try {
          library.close();
        } catch (error) {
          console.error("The library did not close cleanly:", error);
        }
        closed = true;
        app.quit();
      });
  });

  const handle = (name: string, run: (...args: unknown[]) => unknown) => {
    ipcMain.handle(`retouch:${name}`, (event: IpcMainInvokeEvent, ...args: unknown[]) => toResult(() => {
      const frame = event.senderFrame;
      if (!frame || frame !== main.webContents.mainFrame || !frame.url.startsWith("retouch://app/")) {
        throw new RetouchError("forbidden", "That request isn’t allowed.");
      }
      return run(...args);
    }));
  };
  const photoFilters = [{ name: "Photos", extensions: PHOTO_EXTENSIONS.map((extension) => extension.slice(1)) }];
  const pickPhotos = async (title: string, many: boolean): Promise<string[]> => {
    const { canceled, filePaths } = await dialog.showOpenDialog(main, {
      title, properties: many ? ["openFile", "multiSelections"] : ["openFile"], filters: photoFilters,
    });
    return canceled ? [] : filePaths;
  };
  const pickFolder = async (title: string): Promise<string | null> => {
    const { canceled, filePaths } = await dialog.showOpenDialog(main, { title, properties: ["openDirectory", "createDirectory"] });
    return canceled ? null : filePaths[0] ?? null;
  };
  /** Asks the customer; true only for button 0, the one that goes ahead. */
  const agrees = async (question: Question): Promise<boolean> =>
    (await (main.isDestroyed() ? dialog.showMessageBox(question) : dialog.showMessageBox(main, question))).response === 0;

  // Closing the window or quitting while exports are waiting or working asks first (R40).
  const mayLeave = leaveGuard({
    unfinished: () => (quitting ? 0 : library.unfinishedCount()),
    paused: () => exporter.paused,
    ask: agrees,
    log: (...args) => console.error(...args),
  });
  main.on("close", (event) => mayLeave(event, () => main.close()));
  app.on("before-quit", (event) => mayLeave(event, () => app.quit()));

  handle("getState", () => state());
  handle("openPhotos", async () => {
    const paths = await pickPhotos("Open photos", true);
    if (paths.length === 0) return false;
    startImport({ newName: looseSessionName(new Date()), show: live.currentId !== null }, paths, []);
    return true;
  });
  handle("openFolder", async () => {
    const folder = await pickFolder("Open folder");
    if (!folder) return false;
    const { photos, refused } = await listFolder(folder);
    startImport({ newName: folderSessionName(folder), show: live.currentId !== null }, photos, refused);
    return true;
  });
  handle("addPhotos", async (sessionId) => {
    const id = importSessionArg(sessionId);
    const paths = await pickPhotos("Add photos", true);
    if (paths.length === 0) return false;
    startImport({ sessionId: id }, paths, []);
    return true;
  });
  handle("dropPaths", async (sessionId, paths) => {
    const target = sessionId === null ? null : importSessionArg(sessionId);
    const dropped = pathsArg(paths);
    const { files, refused, folders } = await gather(dropped);
    const oneFolder = dropped.length === 1 && folders.length === 1;
    startImport(
      target !== null
        ? { sessionId: target }
        : { newName: oneFolder ? folderSessionName(folders[0]!) : looseSessionName(new Date()), show: live.currentId !== null },
      files,
      refused,
    );
  });
  handle("openSession", (sessionId) => {
    const id = sessionArg(sessionId);
    show(id);
    check(id);
  });
  handle("closeSession", () => {
    live.currentId = null;
    changed();
  });
  handle("renameSession", (sessionId, name) => {
    const id = sessionArg(sessionId);
    library.renameSession(id, nameArg(name));
    changed();
  });
  handle("removeSession", async (sessionId) => {
    const id = sessionArg(sessionId);
    // The rows go with the session, and only they know where an export's part files are: those are removed first.
    // It throws its own message when the folder of one is not there.
    if (!(await exporter.clearSession(id))) throw new RetouchError("export_left", EXPORT_LEFT);
    const photos = library.removeSession(id);
    if (live.currentId === id) live.currentId = null;
    if (live.lastImport?.sessionId === id) live.lastImport = null;
    changed();
    await forget(photos);
  });
  handle("relinkPhoto", async (photoId) => {
    const id = idArg(photoId);
    const photo = library.photo(id);
    if (!photo) throw invalidRequest();
    // A Lightroom photo is its snapshot and Lightroom's copy: Find… must never point it at another file (R35).
    if (photo.snapshotPath !== null || library.session(photo.sessionId)?.kind === "lightroom") {
      throw new RetouchError("lightroom_session", LIGHTROOM_SESSION);
    }
    const [path] = await pickPhotos("Find the original photo", false);
    if (!path) return false;
    await importer.relink(id, path);
    return true;
  });
  const exportStart = new ExportStart({ exporter, engineChoice, licence, findTemplate });
  handle("exportPhotos", (photoIds, templateId, expectedEngine, expectedUnitCredits) =>
    exportStart.start(photoIds, templateId, expectedEngine, expectedUnitCredits));
  handle("setSessionEngine", async (sessionId, engine) => {
    await engineChoice.choose(sessionId, engine);
    changed();
  });
  const premiumRequests = new Set<string>();
  handle("processPremium", async (photoId) => {
    const id = idArg(photoId);
    if (premiumRequests.has(id)) return false;
    const photo = library.photo(id);
    const accountId = licence.accountId;
    const templateId = photo && premiumTemplateId(photo);
    if (!photo || !templateId || library.sessionEngine(photo.sessionId) !== "retouch4me") {
      throw new RetouchError("premium_selection", "Turn on at least one Premium tool for this photo.");
    }
    premiumRequests.add(id);
    try {
      await engineChoice.requireAllowed("retouch4me");
      if (!accountId || licence.accountId !== accountId) return false;
      const existing = premiumPreviewOf(library, photo, accountId, cacheDir);
      if (existing?.status === "waiting" || existing?.status === "working" || existing?.status === "done") return false;
      const client = cloudClient.forAccount(accountId);
      const quote = await client.quote(selectionRequest(selectionOf(photo, "retouch4me")), 1);
      if (!quote.enough) throw new RetouchError("insufficient_credits", "You do not have enough credits for this Premium result.");
      const facts = await capabilities.get();
      const cost = quote.unitCredits === 1 ? "1 credit" : quote.unitCredits + " credits";
      if (!(await agrees({
        type: "question", title: "Process Premium", message: "Send this photo to Retouch4me for processing?",
        detail: facts.cloud.simulated ? "This server simulates Premium processing." : "This uses " + cost + ". The result will appear in the editor.",
        buttons: ["Process Premium", "Cancel"], defaultId: 1, cancelId: 1, noLink: true,
      }))) return false;
      const current = library.photo(id);
      if (!current || premiumTemplateId(current) !== templateId || licence.accountId !== accountId ||
          library.sessionEngine(current.sessionId) !== "retouch4me") return false;
      const folder = premiumPreviewFolder(cacheDir, id);
      await mkdir(folder, { recursive: true });
      const latest = library.photo(id);
      if (!latest || premiumTemplateId(latest) !== templateId || licence.accountId !== accountId ||
          library.sessionEngine(latest.sessionId) !== "retouch4me") return false;
      exporter.exportPhotos([id], premiumTemplate(templateId, folder), "retouch4me", quote.unitCredits);
      return true;
    } finally {
      premiumRequests.delete(id);
    }
  });
  handle("engineFacts", () => capabilities.get());
  // Save back writes over Lightroom's own copies, so it asks first (R35). Its refusals come before the question.
  handle("saveBack", async (photoIds) => {
    const ids = saveBackArg(photoIds);
    const photos = exporter.saveBackPhotos(ids);
    if (photos.length === 0) return;
    await licence.ensureForQueue(exporter.licenceItems(ids));
    if (!(await agrees(saveBackQuestion(photos.length, exporter.leftOut(photos))))) return;
    exporter.saveBack(ids);
  });
  handle("retryExport", (exportId) => exporter.retry(idArg(exportId)));
  handle("retryBatch", (batchId) => exporter.retryBatch(idArg(batchId)));
  handle("cancelExport", (exportId) => exporter.cancel(idArg(exportId)));
  handle("cancelBatch", (batchId) => exporter.cancelBatch(idArg(batchId)));
  handle("pauseExports", () => {
    exporter.pause();
    changed();
  });
  handle("resumeExports", () => {
    exporter.resume();
    changed();
  });
  handle("setExportWorkers", (n) => {
    exporter.setWorkers(workersArg(n));
    changed();
  });
  handle("exportRows", (batchId, offset, status) =>
    rowsPage(library, templateNames(library), idArg(batchId), offsetArg(offset), exportStatusArg(status)));
  handle("showExport", (exportId) => {
    const row = library.export(idArg(exportId));
    if (row?.status !== "done" || !row.targetPath) throw invalidRequest();
    shell.showItemInFolder(row.targetPath);
  });
  handle("openExportFolder", async (batchId) => {
    const row = library.batchExports(idArg(batchId)).find((r) => r.kind === "export" && r.status === "done" && r.targetPath);
    if (!row?.targetPath) throw invalidRequest();
    const folder = dirname(row.targetPath);
    if (await shell.openPath(folder)) throw folderGone(folder, false);
  });
  handle("saveTemplate", (input) => {
    const { id, name, body } = templateArg(input);
    // A new template always gets an id made here, never one the window chose.
    if (id !== null && !library.templates().some((template) => template.id === id)) throw invalidRequest();
    const saved = library.saveTemplate({ id: id ?? randomUUID(), name, body });
    changed();
    return saved.id;
  });
  handle("deleteTemplate", (templateId) => {
    library.deleteTemplate(idArg(templateId));
    changed();
  });
  handle("chooseFolder", () => pickFolder("Choose a folder"));
  handle("dismissNotice", () => setNotice(null));
  handle("dismissImport", () => {
    live.lastImport = null;
    changed();
  });
  handle("setMenuState", (value) => {
    menuState = menuStateArg(value);
    refreshMenu();
  });

  handle("setRetouch", (photoId, settings) => {
    const id = idArg(photoId);
    const retouch = retouchArg(settings);
    const before = readRetouch(library.photo(id)?.settings.retouch).settings;
    // Only turning a tool on needs the licence; changing or turning off tools that are on is always allowed.
    if (turnsToolOn(before, retouch)) licence.requireValid();
    if (!library.setRetouch(id, retouch)) throw invalidRequest();
    toolPrep.settingsChanged(id, before, retouch);
    changed();
  });

  handle("setCloudTools", (photoId, value) => {
    const id = idArg(photoId);
    const cloudTools = cloudToolsArg(value);
    if (turnsCloudToolOn(readCloudTools(library.photo(id)?.settings.cloudTools), cloudTools)) licence.requireValid();
    if (!library.setCloudTools(id, cloudTools)) throw invalidRequest();
    changed();
  });
  // The photos it writes are not the open one, so no preview is prepared.
  handle("applyToPhotos", async (fromPhotoId, toPhotoIds) => {
    const answer = await applyToPhotos({ library, requireValid: () => licence.requireValid(), agrees }, fromPhotoId, toPhotoIds);
    changed();
    return answer;
  });

  handle("openTools", (photoId) => {
    const id = photoId === null ? null : idArg(photoId);
    viewedPhotoId = id;
    importer.showing(id); // before its develop below, which is then kept in the engine's memory
    const photo = id === null ? null : library.photo(id);
    // The RAW preview uses the same canvas but starts no Retoucher jobs.
    const editingRaw = Boolean(photo && rawWorkspaceOf(photo)?.editing);
    skinMask.showing(editingRaw ? null : id);
    if (editingRaw) void toolPrep.open(null);
    // A RAW photo still waiting for its development goes to the front; one whose working copy is gone (the cache was
    // cleaned, the 20-copy limit) or stale is developed again. This marks the row developing before the tools open, so
    // they wait for the copy (the develop's row change reopens them) instead of failing on a missing one.
    if (id !== null && photo?.format === "raw") {
      void rememberCopy(id);
      void importer.ensureDeveloped(id).catch(log("The photo could not be developed:"));
    }
    // Previews are our own engine's: with Retouch4me Cloud chosen for the session none is prepared.
    if (editingRaw) return;
    return toolPrep.open(photo && library.sessionEngine(photo.sessionId) !== "local" ? null : id);
  });
  handle("retryTool", async (photoId, tool) => {
    const id = idArg(photoId);
    const which = toolArg(tool);
    // A RAW photo's tools may have failed on a working copy that is gone: it is developed again first (its row change reopens them).
    if (library.photo(id)?.format === "raw") await importer.ensureDeveloped(id).catch(log("The photo could not be developed:"));
    return toolPrep.retry(id, which);
  });
  handle("toolChange", (photoId, name) => toolPrep.changeData(idArg(photoId), changeNameArg(name)));
  handle("saveMask", async (photoId, mask) => {
    const id = idArg(photoId);
    const checked = maskArg(mask);
    if (!library.photo(id)) throw invalidRequest();
    const dir = join(cacheDir, id);
    return saveMaskFor(dir, await jpegSize(join(dir, "screen.jpg")), checked);
  });
  handle("loadMask", async (photoId, name) => {
    const id = idArg(photoId);
    const maskName = maskNameArg(name);
    if (!library.photo(id)) throw invalidRequest();
    const { width, height, data } = await readMask(join(cacheDir, id), maskName);
    return { width, height, data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
  });

  handle("skinMask", (photoId) => skinMask.open(idArg(photoId)));
  handle("skinMaskData", (photoId, name) => skinMask.data(idArg(photoId), skinMapArg(name)));
  handle("setSkinMask", (photoId, settings) => {
    const saved = library.setSkinMask(idArg(photoId), skinMaskArg(settings));
    if (saved) changed();
    return saved;
  });
  handle("setRaw", (photoId, recipe) => {
    const id = idArg(photoId);
    const photo = library.photo(id);
    if (!photo || rawWorkspaceOf(photo)?.editing === false || !importer.setRecipe(id, rawRecipeArg(recipe))) throw invalidRequest();
    changed();
  });
  handle("beginRawWorkspace", (photoId) => importer.beginRawWorkspace(idArg(photoId)));
  handle("finishRawWorkspace", (photoId, discard) => {
    if (typeof discard !== "boolean") throw invalidRequest();
    return importer.finishRawWorkspace(idArg(photoId), discard);
  });
  handle("rawNeutral", (photoId, x, y) => {
    const point = rawNeutralArgs(photoId, x, y);
    return importer.neutralPoint(point.photoId, point.x, point.y);
  });
  // The account. Each call ends by sending the state, also when it fails.
  const account = (run: () => Promise<unknown>) => async () => {
    try {
      return await run();
    } finally {
      changed();
    }
  };
  // A second Sign in while one is open in the browser joins it; it never opens a second browser sign-in.
  let signInFlight: Promise<unknown> | null = null;
  handle("accountSignIn", account(() => {
    if (signInFlight) return signInFlight;
    const started = (async () => { await licence.signIn(); })().finally(() => { signInFlight = null; });
    signInFlight = started;
    return started;
  }));
  // A pressed Renew now says when the server can’t be reached; background syncs stay silent.
  handle("accountRenew", account(() => licence.sync({ manual: true })));
  handle("accountSignOut", account(async () => {
    if (!(await agrees(signOutQuestion(exporter.cloudWaits())))) return false;
    await licence.signOutAndFree();
    return true;
  }));
  handle("accountOpenDevices", account(() => {
    return shell.openExternal(`${origins.website}/licences`);
  }));
  handle("saveSkinMask", async (photoId, settings) => {
    const id = idArg(photoId);
    const checked = skinMaskArg(settings);
    const photo = library.photo(id);
    if (!photo) throw invalidRequest();
    licence.requireValid();
    const { canceled, filePath } = await dialog.showSaveDialog(main, {
      title: "Save mask", defaultPath: join(dirname(photo.path), skinMaskFileName(photo.name)), filters: [{ name: "PNG", extensions: ["png"] }],
    });
    if (canceled || !filePath) return { cancelled: true };
    const chosen = await maskTarget(filePath);
    return "error" in chosen ? chosen : skinMask.save(id, checked, chosen.target);
  });

  // 2. (continued) The engine starts now; its hello sets `ready`, or `failed` with the engine's message.
  void engineLike.request("hello", {}, { priority: "now" }).then(
    () => setEngine("ready", null),
    (error: unknown) => setEngine("failed", messageOf(error)),
  );
  // 3. The saved licence, then leftover decrypted files, then exports left unfinished by the last run, then the first sync (in the background).
  await licence.load();
  // Decrypted .urxm TIFFs a crash left behind. Before the exports and the window: nothing opens a photo until this is over.
  try {
    await sweepOpened(cacheDir, copies.kept());
  } catch (error) {
    console.error("Leftover decrypted files could not be cleaned up:", error);
  }
  await exporter.recover();
  licence.start();
  // Old Volume masks: the ones no photo and no export names any more. Nothing is deleted later in the session. It
  // finishes before the window loads, so no stroke can be saved while it lists the folders.
  await pruneAllMasks(cacheDir, {
    photoSettings: (photoId) => library.photo(photoId)?.settings ?? null,
    exportRetouch: (photoId) => library.photoExportRetouch(photoId),
  }, (...args) => console.error(...args));
  // 4. The files Lightroom sent with this launch, and any that came while starting.
  lightroom = startingLightroom;
  arrive([...launchFiles, ...early.splice(0)]);

  try {
    await main.loadURL("retouch://app/");
  } catch (error) {
    if (!main.isDestroyed()) throw error; // Closing the window while it opens is not a failure.
  }
}

if (!app.requestSingleInstanceLock({ files: launchFiles })) app.quit();
else {
  app.on("second-instance", (_event, _argv, _cwd, additionalData) => {
    focusWindow();
    arriveChecked((additionalData as { files?: unknown } | null)?.files);
  });
  // macOS sends opened files as events, also before `ready` when they start the app.
  app.on("open-file", (event, path) => {
    event.preventDefault();
    focusWindow();
    arriveChecked([path]);
  });
  app.on("window-all-closed", () => app.quit());
  // First will-quit listener: from here on, start-up failures and engine replies are part of quitting.
  app.on("will-quit", () => { quitting = true; });
  // Never Electron's own menu while the installed app starts; the app's own menus replace it in `open`.
  if (app.isPackaged && process.platform !== "darwin") Menu.setApplicationMenu(null);
  void app.whenReady().then(open).catch((error: unknown) => {
    // Quitting while starting (the library closed under recover(), say) is not a failure to start.
    if (quitting) {
      console.error("Start-up stopped because the app is quitting:", error);
      return;
    }
    console.error(error);
    dialog.showErrorBox("Ultimate Retoucher couldn’t start", error instanceof Error ? error.message : "Unknown error");
    app.exit(1);
  });
}
