/** Types shared by the main process, the preload bridge and the renderer. Nothing here may import Electron. */
import type { EngineId } from "./catalogue.ts";
import type { CloudTools } from "./cloud-tools.ts";
import type { EyeFact } from "./eyes.ts";
import type { ChangeName, Framing, RetouchSettings, ToolId } from "./retouch.ts";
import type { RawRecipe, RawSettings, WbValue } from "./raw.ts";
import type { SkinMaskSettings } from "./skin-mask.ts";
import type { Appearance } from "./theme.ts";

export type Result<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

export type PhotoStatus = "reading" | "ready" | "missing" | "refused";
export type ExportStatus = "waiting" | "working" | "done" | "failed" | "stopped";
export type QueueStatus = ExportStatus;
/** The most photos or files one request of the window may name. */
export const MOST_ITEMS = 5000;
/** How many export rows the window gets at once: the newest ones in the state, and a page of a batch. */
export const EXPORT_PAGE = 200;
/** Why nothing can go to Retouch4me Cloud while the server says no price: the customer must see what a photo costs. */
export const NO_PRICE = "The price is not available right now.";
export interface SessionSummary { id: string; name: string; kind: "folder" | "lightroom"; photoCount: number }
export type PremiumPreview = { status: ExportStatus; message: string | null; url: string | null };
export interface PhotoView { id: string; name: string; folder: string; status: PhotoStatus; message: string | null;
  format: string | null; width: number | null; height: number | null; bits: 8 | 16 | null; profile: string | null;
  thumbUrl: string | null; screenUrl: string | null; fromLightroom: boolean;
  cropUrl?: string;
  premiumPreview?: PremiumPreview;
  exportStatus: ExportStatus | null; exportEngine: EngineId | null; // of its newest export, Save backs not counted
  paid: boolean; // exported with tools before: again on our engine costs no credit
  retouch: RetouchSettings; cloudTools: CloudTools; skinMask: SkinMaskSettings;
  /** Whether another photo’s tools can be applied to it: it is ready, and no newer version of the app wrote its tools. */
  takesTools: boolean;
  raw: RawSettings | null;
  rawWorkspace?: { editing: boolean; hasApplied: boolean; dirty?: boolean } }
export type ToolState = "off" | "preparing" | "ready" | "none" | "failed";
export interface ChangeInfo { name: ChangeName; width: number; height: number; channels: 1 | 3 | 4 }
/** A picture of half floats as the engine gives it: `channels` values a pixel, rows from the top. */
export interface ChangeData { width: number; height: number; channels: number; data: ArrayBuffer }
/** One tool of the open photo. `stamp` goes up each time `changes` is replaced (also when cleared). */
export interface ToolStatus { state: ToolState; message: string | null; changes: ChangeInfo[];
  facts: { faces?: number; spots?: number; marks?: number; framing?: Framing; eyes?: EyeFact[] }; stamp: number }
/**
 * The open photo's tools. `hand` is Heal's hand spots, apart from its automatic heals: `off` while Heal is
 * off or has no spots, `preparing` ("Healing…", the last picture kept), `ready` with the `hand` change, or `failed`
 * (the last good picture kept, unless the picture itself can't be read; Heal's Try again asks again). Fabric's status
 * keeps its last good picture the same way.
 */
export interface OpenTools { photoId: string; faces: number | null; tools: Record<ToolId, ToolStatus>; hand: ToolStatus }
/** Skin Mask's two maps: the score (4 channels, see `skinChannel`) and the cut (1 channel). */
export type SkinMapName = "skinScore" | "skinCut";
/**
 * Where finding a photo's skin stands. `ready`: its maps can be read, at the screen copy's size. `working`: the photo is
 * still being read; ask again when its `screenUrl` comes. `stale`: a newer request, or the photo itself, replaced this one.
 */
export type SkinMaskStatus = { photoId: string } & (
  | { state: "working" } | { state: "ready"; width: number; height: number }
  | { state: "none"; message: string } | { state: "failed"; message: string } | { state: "stale" });
/** `place` is where it stands in the queue: a row queued later has a higher number. */
export interface QueueItem { id: string; place: number; batchId: string; batchName: string; photoId: string; photoName: string; kind: "export" | "save-back";
  status: QueueStatus; message: string | null; targetPath: string | null }
/** One batch, with the counts of all its rows. */
export interface BatchSummary { batchId: string; name: string; createdAt: string; engine: EngineId;
  counts: Record<ExportStatus, number>; total: number; canOpenFolder: boolean }
/**
 * The session's rows that changed last, as they are now. Every change has a number, one higher than the last: `upTo` is
 * the newest. A window that has seen the changes up to `from` or later misses none; one that has not reads its rows again.
 */
export interface QueueChanges { from: number; upTo: number; rows: QueueItem[] }
/**
 * The export queue: the open session's batches, newest first, its newest rows (at most 200) and its last changes.
 * `paused`, `workers`, `left` and `leftEngines` are the app's: `left` counts the rows that wait or run in every
 * session, and `leftEngines` are the engines that Resume starts: not Retouch4me Cloud when only other accounts have rows
 * for it. `toCloud` are the signed-in account's photos that Resume will send there, and the most they cost.
 */
export interface ExportsView { batches: BatchSummary[]; paused: boolean; workers: number; left: number; leftEngines: EngineId[];
  toCloud: { photos: number; credits: number }; recent: QueueItem[]; changes: QueueChanges }
export type Plan = "free" | "pro";
/** What the account may use, from the server; `fresh` is false when the server gave no answer, and then the cloud is not allowed. */
export type EngineFacts = {
  plan: Plan;
  cloud: { allowed: boolean; reason: string | null; simulated: boolean };
  /** Credits for one photo on each engine; null when the server gave none. */
  pricing: { version: string; simulated: boolean; credits: { local: number; retouch4me: number } } | null;
  fresh: boolean;
};
export type ImportFileState = "reading" | "ready" | "cant-open" | "not-supported" | "already";
export interface ImportFile { name: string; state: ImportFileState; message: string | null }
export interface ImportReport { sessionId: string | null; sessionName: string | null; files: ImportFile[] }
export interface TemplateView extends Template { summary: string }
export interface AppState { version: string; engine: "starting" | "ready" | "failed" | "crashed"; engineMessage: string | null;
  sessions: SessionSummary[]; current: { id: string; name: string; kind: "folder" | "lightroom"; engine: EngineId; photos: PhotoView[] } | null;
  exports: ExportsView; templates: TemplateView[]; notice: { title: string; lines: string[] } | null;
  lastImport: ImportReport | null; appearance: Appearance; tools: OpenTools | null; account: AccountView }
/** What the app's menus ask the window to do. Appearance and Exit are the main process's own. */
export type MenuCommand = "add-photos" | "export" | "save-back" | "open-account";
/** What the menus can do now, as the screen on show says. */
export interface MenuState { session: boolean; lightroom: boolean; canAddPhotos: boolean; canExport: boolean; canSaveBack: boolean }
/** The menus while no session is open. */
export const NO_SESSION_MENU: MenuState = { session: false, lightroom: false, canAddPhotos: false, canExport: false, canSaveBack: false };
export interface RetouchBridge {
  getState(): Promise<Result<AppState>>; onState(listener: (state: AppState) => void): () => void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
  setMenuState(menu: MenuState): Promise<Result<void>>;                               // enables the menus' items; nothing without menus
  openPhotos(): Promise<Result<boolean>>; openFolder(): Promise<Result<boolean>>;     // each starts a new session
  addPhotos(sessionId: string): Promise<Result<boolean>>;
  dropPaths(sessionId: string | null, paths: string[]): Promise<Result<void>>;        // null: a new session
  pathsFor(files: File[]): string[];                                                  // preload only, webUtils.getPathForFile
  openSession(id: string): Promise<Result<void>>; closeSession(): Promise<Result<void>>;
  renameSession(id: string, name: string): Promise<Result<void>>; removeSession(id: string): Promise<Result<void>>;
  relinkPhoto(photoId: string): Promise<Result<boolean>>;
  setSessionEngine(sessionId: string, engine: EngineId): Promise<Result<void>>;       // checked again with the server for the cloud
  engineFacts(): Promise<Result<EngineFacts>>;                                         // asks the server at most every ten minutes
  /** On the session’s engine, refused when that is not the one shown. `expectedUnitCredits`: the price of one photo that was shown, null when none was. */
  processPremium(photoId: string): Promise<Result<boolean>>;
  exportPhotos(photoIds: string[], templateId: string, expectedEngine: EngineId, expectedUnitCredits: number | null): Promise<Result<void>>;
  saveBack(photoIds: string[]): Promise<Result<void>>;
  retryExport(id: string): Promise<Result<void>>; cancelExport(id: string): Promise<Result<void>>; showExport(id: string): Promise<Result<void>>;
  retryBatch(batchId: string): Promise<Result<void>>;                                // Retry failed: the batch's failed or stopped items
  cancelBatch(batchId: string): Promise<Result<void>>;                               // Cancel all: what waits or runs in the batch
  pauseExports(): Promise<Result<void>>; resumeExports(): Promise<Result<void>>;     // what runs is finished; a pause is kept until Resume
  setExportWorkers(n: number): Promise<Result<void>>;                                // how many photos are exported at once, 1 to 4
  exportRows(batchId: string, offset: number, status?: ExportStatus): Promise<Result<QueueItem[]>>; // 200 rows of a batch in queue order
  openExportFolder(batchId: string): Promise<Result<void>>;                          // the folder of the batch's first finished export
  saveTemplate(t: { id: string | null; name: string; body: TemplateBody }): Promise<Result<string>>;
  deleteTemplate(id: string): Promise<Result<void>>;
  chooseFolder(): Promise<Result<string | null>>;
  dismissNotice(): Promise<Result<void>>;
  dismissImport(): Promise<Result<void>>;
  setRetouch(photoId: string, settings: RetouchSettings): Promise<Result<void>>;       // the tools of one photo, saved with it
  setCloudTools(photoId: string, value: CloudTools): Promise<Result<void>>;            // the cloud-only tools of one photo, saved with it
  applyToPhotos(fromPhotoId: string, toPhotoIds: string[]): Promise<Result<{ changed: number }>>; // asks first; 0: the customer said no
  openTools(photoId: string | null): Promise<Result<void>>;                            // the photo whose tools are prepared; null: none
  retryTool(photoId: string, tool: ToolId): Promise<Result<void>>;                     // "heal" also tries its hand spots again
  toolChange(photoId: string, name: ChangeName): Promise<Result<{ width: number; height: number; channels: 1 | 3 | 4; data: ArrayBuffer }>>;
  saveMask(photoId: string, mask: { width: number; height: number; data: ArrayBuffer }): Promise<Result<string | null>>; // a Volume mask, at the screen copy's size; null: all 255, nothing kept
  loadMask(photoId: string, name: string): Promise<Result<{ width: number; height: number; data: ArrayBuffer }>>;
  skinMask(photoId: string): Promise<Result<SkinMaskStatus>>;                          // finds the skin; a newer call makes the older one `stale`
  skinMaskData(photoId: string, name: SkinMapName): Promise<Result<ChangeData | null>>; // once `ready`; null: no map that can be used
  setSkinMask(photoId: string, settings: SkinMaskSettings): Promise<Result<boolean>>;  // saved with the photo; false: no such photo
  setRaw(photoId: string, recipe: RawRecipe): Promise<Result<void>>;                   // the development recipe of one RAW photo, saved with it and developed at once
  beginRawWorkspace(photoId: string): Promise<Result<void>>;
  finishRawWorkspace(photoId: string, discard: boolean): Promise<Result<void>>;
  rawNeutral(photoId: string, x: number, y: number): Promise<Result<WbValue>>;         // the white balance that makes this point (0..1 of the developed picture) neutral; nothing is stored
  saveSkinMask(photoId: string, settings: SkinMaskSettings): Promise<Result<{ saved: string } | { cancelled: true } | { error: string }>>; // asks where; `error` is the reason only
  accountSignIn(): Promise<Result<void>>;                                              // through the browser; then a first sync
  accountRenew(): Promise<Result<void>>;                                               // Renew now: a sync that says when the server can’t be reached
  accountSignOut(): Promise<Result<boolean>>;                                          // asks first; false: the customer said no
  accountOpenDevices(): Promise<Result<void>>;                                         // the website’s Licences page in the browser
}

/** An export template's settings (Task 10). The Python engine checks the same rules. */
export type TemplateBody = {
  v: 1;
  fileType: "jpeg" | "tiff" | "psd" | "urxm"; // urxm: the TIFF, encrypted; only Ultimate Retoucher opens it
  quality: number; // JPEG only, whole 0–100
  bits: 8 | 16; // jpeg 8; tiff and urxm 8 or 16; psd 16
  compression: "none" | "lzw" | "zip"; // TIFF and URXM only
  layers: "flat" | "layered"; // layered: PSD only, one layer per tool that is on
  colourSpace: "srgb" | "adobe-rgb" | "display-p3" | "prophoto" | "source";
  size: { mode: "full" } | { mode: "long-edge"; pixels: number } | { mode: "megapixels"; megapixels: number };
  ppi: number;
  sharpen: "none" | "screen" | "print";
  metadata: "all" | "copyright-contact" | "none";
  removeLocation: boolean;
  suffix: string;
  addNumber: boolean; // _001, _002 … in batch order
  folder: { mode: "beside" } | { mode: "chosen"; path: string };
  after: "nothing" | "photoshop" | "folder";
};
export type Template = { id: string; name: string; readyMade: boolean; version: number; body: TemplateBody };

/** One device on a licence, as the server lists it. */
export interface DeviceView {
  id: string;
  name: string;
  os: "windows" | "mac";
  activatedAt: string;
  lastSeenAt: string | null;
  licenceUntil: string | null;
  thisDevice: boolean;
}

/** Where this computer's licence stands, as the Account panel shows it. */
export type AccountState = "signedOut" | "ok" | "expiring" | "expired" | "revoked" | "clockBack" | "noKeyStore";
/** The account as the renderer sees it. No token, session key or private key is ever in here. Times are ISO strings. */
export interface AccountView {
  state: AccountState;
  email: string | null;
  /** The licence’s plan; null without a licence. */
  plan: Plan | null;
  licenceUntil: string | null;
  devicesUsed: number | null;
  devicesTotal: number | null;
  devices: DeviceView[];
  offlineCredits: { left: number; total: number } | null;
  balance: number | null;
  lastSyncAt: string | null;
  pending: number;
  message: string | null;
}
