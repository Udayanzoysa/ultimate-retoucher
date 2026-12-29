import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { ChangeInfo, OpenTools, ToolState, ToolStatus } from "../shared/contract.ts";
import { EYE_WORDS, eyeFacts } from "../shared/eyes.ts";
import {
  CHANGE_CHANNELS, EYE_ATLASES, isEyeAtlas, readRetouch, TOOL_ORDER, type ChangeName, type Circle, type Framing,
  type RetouchSettings, type ToolId,
} from "../shared/retouch.ts";
import type { EngineCmd, EngineLike, RequestOptions } from "./engine.ts";
import { RetouchError } from "./errors.ts";
import { changeNameArg, idArg, invalidRequest } from "./ipc-args.ts";
import type { Library } from "./library.ts";
import { awaitingDevelopment, screenOf, sourceOf } from "./sources.ts";
import { rawWorkspaceOf } from "./raw-workspace.ts";
import { urxmKey } from "./urxm-key.ts";
import { openUrxmPhoto } from "./urxm-open.ts";

const PREPARING = "Preparing…";
const HEALING = "Healing…";
const NO_FACE = "No face found in this photo.";
const NO_SPOTS = "No spots found.";
const MARK_CLOTHES = "Mark the clothes to retouch.";
const FAILED = "Couldn’t prepare this tool.";
/** The library setting that lists the photos whose change files are kept, newest first. */
const RECENT = "toolsRecent";
/**
 * What the view engine prepares for the open photo: each tool, and Heal's hand spots (`hand`), which are
 * asked for apart from its automatic heals. The tools come first, in the fixed order.
 */
type Kind = ToolId | "hand";
const KINDS: readonly Kind[] = [...TOOL_ORDER, "hand"];
/** The tools that need a face. */
type FaceTool = "heal" | "skinTone" | "dodgeBurn" | "eyeVessels" | "eyeBrilliance";
const FACE_TOOLS: readonly FaceTool[] = ["heal", "skinTone", "dodgeBurn", "eyeVessels", "eyeBrilliance"];
/** The two eye tools: both list the same three eye atlases (both prepares write the same atlas files). */
const EYE_TOOLS = ["eyeVessels", "eyeBrilliance"] as const;
const isEyeTool = (kind: Kind) => (EYE_TOOLS as readonly Kind[]).includes(kind);
const needsFace = (kind: Kind): kind is FaceTool => (FACE_TOOLS as readonly Kind[]).includes(kind);
/** What a kind says while the engine works on it. */
const waiting = (kind: Kind) => (kind === "hand" ? HEALING : PREPARING);
/** The change pictures each kind makes, in the order the engine lists them. */
const CHANGES: Record<Kind, readonly ChangeName[]> = {
  heal: ["heal", "healScore", "even"],
  skinTone: ["skinTone"],
  dodgeBurn: ["dodgeBurn"],
  volume: ["volume"],
  fabric: ["fabric"],
  eyeVessels: ["eyeVessels", ...EYE_ATLASES],
  eyeBrilliance: ["eyeBrilliance", ...EYE_ATLASES],
  hand: ["hand"],
};
/** The same list of circles, by value. */
const sameCircles = (a: readonly Circle[], b: readonly Circle[]) =>
  a.length === b.length && a.every((circle, i) => circle.every((n, j) => n === b[i]![j]));

/**
 * Whether a change of the settings asks a kind to start again (or to stop): turned on or off, Volume's framing, or a
 * new list of hand spots or Fabric marks, compared by value. The hand spots are "on" while Heal is on and has spots.
 */
function changed(kind: Kind, before: RetouchSettings, after: RetouchSettings): boolean {
  if (kind === "hand") {
    const was = before.heal.on && before.heal.hand.length > 0;
    const now = after.heal.on && after.heal.hand.length > 0;
    return was !== now || (now && !sameCircles(before.heal.hand, after.heal.hand));
  }
  if (before[kind].on !== after[kind].on) return true;
  if (!after[kind].on) return false;
  if (kind === "volume") return before.volume.framing !== after.volume.framing;
  if (kind === "fabric") return !sameCircles(before.fabric.marks, after.fabric.marks);
  return false;
}

const failed = () => new RetouchError("failed", FAILED);

/**
 * The width and height of a JPEG, read from the first baseline (SOF0) or progressive (SOF2) frame header. Anything
 * else (not a JPEG, another kind of frame, a file that ends early) is an error.
 */
export async function jpegSize(file: string): Promise<{ width: number; height: number }> {
  const bytes = await readFile(file);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw failed();
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) throw failed();
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at += 1; continue; } // fill byte
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; } // no length
    if (marker === 0xd9 || marker === 0xda) throw failed(); // the picture starts without a size
    const length = bytes.readUInt16BE(at + 2);
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 8 || at + 9 > bytes.length) throw failed();
      const height = bytes.readUInt16BE(at + 5);
      const width = bytes.readUInt16BE(at + 7);
      if (width < 1 || height < 1) throw failed();
      return { width, height };
    }
    if (length < 2) throw failed();
    at += 2 + length;
  }
  throw failed();
}

export type ToolPrepOptions = {
  library: Library;
  engine: EngineLike;
  cacheDir: string;
  onChange: () => void;
  /** How many recently opened photos keep their change files. */
  keep?: number;
  /** The .urxm key, or null when this build has none (a .urxm photo then fails). This build's own key by default. */
  urxmKey?: () => Buffer | null;
  /** Called with the photo id before a .urxm photo's decrypted TIFF is used, and waited for. */
  onUrxmUsed?: (photoId: string) => void | Promise<void>;
  log?: (...args: unknown[]) => void;
};

type Open = {
  photoId: string;
  source: string;
  dir: string;
  controller: AbortController;
  faces: number | null;
  /** Where each tool stands, and the hand spots. */
  status: Record<Kind, ToolStatus>;
  size: { width: number; height: number } | null;
  /**
   * The one request each kind is waiting for; a reply that is not this one's is ignored. A newer request aborts the
   * older one: the engine drops it while it waits, or lets it finish unheard. So the newest list replaces the queued.
   */
  tokens: Record<Kind, object | null>;
  controllers: Record<Kind, AbortController | null>;
  /** Kinds that have already been prepared again after change files of the wrong size. */
  retried: Set<Kind>;
  /** The photo's settings as they are now: kept up to date by `settingsChanged`, also while the photo is still opening. */
  settings: RetouchSettings;
  /** False until the screen copy's size has been read (or could not be). */
  sized: boolean;
  /** The photo row's status, content and message (and a RAW's recipe key and state) as opened: when one changes, the screen copy may be a new one. */
  screen: string;
  /** Automatic Heal's completed preview while its switch is off on this source. */
  parkedHeal: ToolStatus | null;
};

const blank = (state: ToolState = "off"): ToolStatus => ({ state, message: null, changes: [], facts: {}, stamp: 0 });

/**
 * Prepares the open photo's tools in the view engine and says where each tool stands. One photo is open at a time;
 * everything that arrives for another photo, or for a request that was replaced, is ignored. When the open photo's
 * row changes (read, relinked, a new snapshot), its tools are prepared again for the new screen copy.
 */
export class ToolPrep {
  private readonly o: Required<ToolPrepOptions>;
  private cur: Open | null = null;
  private readonly healPreviews = new Map<string, { source: string; screen: string; status: ToolStatus }>();
  private readonly work = new Set<Promise<unknown>>();
  /** The last stamp given: stamps rise across photos and openings, so a stamp is never given to two sets of changes. */
  private stamps = 0;

  constructor(options: ToolPrepOptions) {
    this.o = { keep: 10, urxmKey, onUrxmUsed: () => undefined, log: (...args) => console.error(...args), ...options };
  }

  /** What the window shows for the open photo: a copy. */
  state(): OpenTools | null {
    const cur = this.cur;
    if (!cur) return null;
    const { hand, ...tools } = cur.status;
    return structuredClone({ photoId: cur.photoId, faces: cur.faces, tools, hand });
  }

  /** Resolves when no request of this class is still waiting for a reply (for tests). */
  async idle(): Promise<void> {
    while (this.work.size > 0) await Promise.allSettled([...this.work]);
  }

  /** Opens a photo (or none): the old photo's requests are dropped, the new photo's tools that are on are prepared. */
  async open(photoId: string | null): Promise<void> {
    const photo = photoId === null ? null : this.o.library.photo(photoId);
    if (photoId !== null && !photo) throw invalidRequest();
    this.cur?.controller.abort();
    this.cur = null;
    if (!photo || rawWorkspaceOf(photo)?.editing) {
      this.o.onChange();
      return;
    }
    const each = <T>(value: () => T) => Object.fromEntries(KINDS.map((kind) => [kind, value()])) as Record<Kind, T>;
    const cur: Open = {
      photoId: photo.id,
      source: sourceOf(photo, this.o.cacheDir),
      dir: join(this.o.cacheDir, photo.id),
      controller: new AbortController(),
      faces: null,
      status: each(() => blank()),
      size: null,
      tokens: each(() => null),
      controllers: each(() => null),
      retried: new Set(),
      settings: readRetouch(photo.settings.retouch).settings,
      sized: false,
      screen: screenOf(photo),
      parkedHeal: null,
    };
    this.cur = cur;
    const remembered = this.healPreviews.get(cur.photoId);
    if (remembered && !awaitingDevelopment(photo) && (remembered.screen !== cur.screen || remembered.source !== cur.source)) {
      this.healPreviews.delete(cur.photoId);
    }
    // Not sized yet: what will be asked shows as preparing (Fabric with no marks asks nothing).
    for (const kind of KINDS) this.start(cur, kind);
    this.o.onChange();
    const dropped = this.remember(photo.id);
    await Promise.all(dropped.map((id) => this.dropChanges(id)));
    if (this.cur !== cur) return;
    // A photo still being read has no screen copy yet: its tools wait (`photoChanged` opens it again once it is read).
    // One that could not be read (left `reading` with its message) fails them below, with Try again.
    if (photo.status === "reading" && photo.message === null) return;
    // A RAW photo still being developed waits the same way: its working copy is not the one its recipe makes yet.
    if (awaitingDevelopment(photo)) return;
    if (photo.status === "ready") {
      try {
        cur.size = await jpegSize(join(cur.dir, "screen.jpg"));
      } catch (error) {
        this.o.log("The screen copy could not be read:", error);
      }
    }
    if (this.cur !== cur) return;
    cur.sized = true;
    if (!cur.size) {
      for (const kind of KINDS) if (this.need(cur, kind) === "ask") this.fail(cur, kind);
      this.o.onChange();
      return;
    }
    this.track(this.request<{ faces: number }>(
      cur, "faces", { source: cur.source, cacheDir: cur.dir }, { priority: "now", dropOnly: true, signal: cur.controller.signal },
    ).then((reply) => {
      if (this.cur !== cur) return;
      if (typeof reply?.faces !== "number") throw failed();
      cur.faces = reply.faces;
      if (reply.faces === 0) this.noFace(cur);
      this.o.onChange();
    }).catch((error: unknown) => {
      if (this.cur !== cur || (error instanceof RetouchError && error.code === "cancelled")) return;
      this.o.log("Faces could not be counted:", error);
    }));
    const cached = this.healPreviews.get(cur.photoId);
    const { width, height } = cur.size;
    if (cached?.source === cur.source && cached.screen === cur.screen &&
        cached.status.changes.every((change) => change.width === width && change.height === height)) {
      cur.parkedHeal = cached.status;
    }
    for (const kind of KINDS) if (this.need(cur, kind) === "ask") this.start(cur, kind);
    if (cur.status.heal.state === "ready") this.o.onChange();
  }

  /**
   * The tools of the open photo changed: prepare what was turned on (or Volume's new framing, or a new list of hand
   * spots or Fabric marks, compared by value), clear what was turned off.
   */
  settingsChanged(photoId: string, before: RetouchSettings, after: RetouchSettings): void {
    const cur = this.cur;
    if (!cur || cur.photoId !== photoId) return;
    cur.settings = structuredClone(after);
    for (const kind of KINDS) if (changed(kind, before, after)) this.start(cur, kind);
    this.o.onChange();
  }

  /**
   * Prepares a tool that failed again; Heal's also asks again for its hand spots when they failed. Anything in another
   * state is left alone. When the screen copy could not be read, the photo is opened again: its row and its screen copy
   * are read again first.
   */
  retry(photoId: string, tool: ToolId): void {
    const cur = this.cur;
    if (!cur || cur.photoId !== photoId) throw invalidRequest();
    const kinds = (tool === "heal" ? ["heal", "hand"] as const : [tool]).filter((kind) => cur.status[kind].state === "failed");
    if (kinds.length === 0) return;
    if (!cur.size) {
      this.reopen(cur);
      return;
    }
    for (const kind of kinds) {
      cur.retried.delete(kind);
      this.start(cur, kind);
    }
    this.o.onChange();
  }

  /**
   * A photo's row changed. When it is the open photo and its status, its content or its file is no longer the one its
   * tools were prepared for, it is opened again at once: the old changes are never shown on another screen copy.
   */
  photoChanged(photoId: string): void {
    const cur = this.cur;
    if (!cur || cur.photoId !== photoId) return;
    const photo = this.o.library.photo(photoId);
    if (!photo || rawWorkspaceOf(photo)?.editing) {
      void this.open(null);
      return;
    }
    if (screenOf(photo) === cur.screen && sourceOf(photo, this.o.cacheDir) === cur.source) return;
    this.reopen(cur);
  }

  /** One change picture of a photo, as the engine wrote it: its size and its float16 bytes. */
  async changeData(photoId: string, name: ChangeName): Promise<{ width: number; height: number; channels: 1 | 3 | 4; data: ArrayBuffer }> {
    const id = idArg(photoId);
    const change = changeNameArg(name);
    if (!this.o.library.photo(id)) throw invalidRequest();
    const base = join(this.o.cacheDir, id, "retouch", `change-${change}`);
    // The kinds whose picture this is, with the stamp each has now. A change belongs to one kind (its owner: the first in
    // KINDS that lists it, which for an eye atlas is Eye Vessels). The eye atlases belong to both eye tools: a read of
    // one is for each eye tool that is on, so a failed read fails each of them (ruling R50).
    const cur = this.cur?.photoId === id ? this.cur : null;
    const owner = KINDS.find((kind) => CHANGES[kind].includes(change))!;
    const kinds: readonly Kind[] = isEyeAtlas(change) && cur ? EYE_TOOLS.filter((tool) => cur.settings[tool].on) : [owner];
    const asked = kinds.map((kind) => [kind, cur ? cur.status[kind].stamp : null] as const);
    try {
      const meta = JSON.parse(await readFile(`${base}.json`, "utf8")) as { width?: unknown; height?: unknown; channels?: unknown };
      const { width, height, channels } = meta;
      if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) < 1 || (height as number) < 1) throw failed();
      if (channels !== 1 && channels !== 3 && channels !== 4) throw failed();
      const bytes = await readFile(`${base}.f16`);
      if (bytes.length !== (width as number) * (height as number) * channels * 2) throw failed();
      const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      return { width: width as number, height: height as number, channels, data };
    } catch (error) {
      if (!(error instanceof RetouchError)) this.o.log("A change picture could not be read:", error);
      for (const [kind, stamp] of asked) this.unreadable(id, kind, stamp);
      throw error instanceof RetouchError ? error : failed();
    }
  }

  // ------------------------------------------------------------ the tools

  private track(promise: Promise<unknown>): void {
    this.work.add(promise);
    void promise.finally(() => this.work.delete(promise));
  }

  /**
   * One request to the view engine for the open photo. A .urxm photo's decrypted TIFF is made again first when it is
   * missing or stale (deleted by hand, or by the copy limit), so every request, also a retry, finds it there.
   */
  private async request<T>(cur: Open, cmd: EngineCmd, args: object, options: RequestOptions): Promise<T> {
    const photo = this.o.library.photo(cur.photoId);
    if (photo?.format === "urxm") {
      await openUrxmPhoto(photo, this.o);
      if (options.signal?.aborted) throw new RetouchError("cancelled", "Cancelled.");
    }
    return this.o.engine.request<T>(cmd, args, options);
  }

  /** Opens the photo again: its row and its screen copy are read again, and its tools that are on are prepared. */
  private reopen(cur: Open): void {
    if (this.cur !== cur) return;
    this.track(this.open(cur.photoId).catch((error: unknown) => this.o.log("The photo's tools could not be opened again:", error)));
  }

  /**
   * A change picture of the open photo could not be read: its tool (or the hand spots) fails, with Try again, when it is
   * still ready with the changes it had when they were asked for, so the window doesn't ask for them again and again.
   */
  private unreadable(photoId: string, kind: Kind, asked: number | null): void {
    const cur = this.cur;
    if (!cur || cur.photoId !== photoId || cur.status[kind].state !== "ready" || cur.status[kind].stamp !== asked) return;
    this.fail(cur, kind);
    this.o.onChange();
  }

  /** Replaces what a tool (or the hand spots) shows. `changes` replaced (or cleared) gives a new stamp. */
  private setStatus(cur: Open, kind: Kind, change: Partial<Omit<ToolStatus, "stamp">>): void {
    const old = cur.status[kind];
    const changes = change.changes ?? old.changes;
    const replaced = change.changes !== undefined && (change.changes.length > 0 || old.changes.length > 0);
    cur.status[kind] = {
      state: change.state ?? old.state,
      message: change.message === undefined ? old.message : change.message,
      changes,
      facts: change.facts ?? old.facts,
      stamp: replaced ? ++this.stamps : old.stamp,
    };
  }

  /** Forgets the kind's request: the engine drops it while it waits; a reply that still comes is not heard. */
  private release(cur: Open, kind: Kind): void {
    cur.tokens[kind] = null;
    cur.controllers[kind]?.abort();
    cur.controllers[kind] = null;
  }

  /** Fails the kind and clears its picture: for a picture that can't be read, or a screen copy that can't be. */
  private fail(cur: Open, kind: Kind): void {
    if (kind === "heal") {
      this.healPreviews.delete(cur.photoId);
      cur.parkedHeal = null;
    }
    this.release(cur, kind);
    this.setStatus(cur, kind, { state: "failed", message: FAILED, changes: [], facts: {} });
  }

  /**
   * A request failed, or its reply was wrong. The hand spots and Fabric keep their last good picture on screen (spec
   * §9): its changes, facts and stamp stay, so the window keeps drawing it and never fetches it again (it fetches only
   * for `ready`). Piece 1's tools clear theirs, as in piece 1.
   */
  private refused(cur: Open, kind: Kind): void {
    if (kind !== "hand" && kind !== "fabric") {
      this.fail(cur, kind);
      return;
    }
    this.release(cur, kind);
    this.setStatus(cur, kind, { state: "failed", message: FAILED });
  }

  /**
   * What a kind needs with the settings as they are now: nothing (`off`); a status but no request (`idle`: Fabric on
   * with no marks); or a request (`ask`). The hand spots are asked for while Heal is on and has spots, at any Amount
   * (so its slider stays instant).
   */
  private need(cur: Open, kind: Kind): "off" | "idle" | "ask" {
    const s = cur.settings;
    if (kind === "hand") return s.heal.on && s.heal.hand.length > 0 ? "ask" : "off";
    if (!s[kind].on) return "off";
    return kind === "fabric" && s.fabric.marks.length === 0 ? "idle" : "ask";
  }

  /**
   * Brings a kind in line with the settings as they are now: off, idle, no face, or asked for. Any request it had is
   * replaced. While the photo is still opening it only shows as preparing: `open` asks once the size is known.
   */
  private start(cur: Open, kind: Kind): void {
    const need = this.need(cur, kind);
    if (need === "off") {
      this.turnOffStatus(cur, kind);
    } else if (need === "idle") {
      this.release(cur, kind);
      this.setStatus(cur, kind, { state: "ready", message: MARK_CLOTHES, changes: [], facts: {} });
    } else if (cur.faces === 0 && needsFace(kind)) {
      this.faceless(cur, kind);
    } else if (kind === "heal" && cur.parkedHeal) {
      const { state, message, changes, facts } = cur.parkedHeal;
      cur.parkedHeal = null;
      this.setStatus(cur, kind, { state, message, changes, facts });
    } else if (!cur.sized) {
      this.setStatus(cur, kind, { state: "preparing", message: waiting(kind), changes: [], facts: {} });
    } else if (!cur.size) {
      // The screen copy could not be read: read it again (opening the photo again prepares everything that is on).
      this.reopen(cur);
    } else {
      this.ask(cur, kind);
    }
  }

  private turnOffStatus(cur: Open, kind: Kind): void {
    // A face tool that has no face to work on keeps saying so.
    if (cur.faces === 0 && needsFace(kind)) {
      this.faceless(cur, kind);
      return;
    }
    if (kind === "heal" && cur.status.heal.state === "ready") cur.parkedHeal = cur.status.heal;
    this.release(cur, kind);
    this.setStatus(cur, kind, { state: "off", message: null, changes: [], facts: {} });
  }

  private setNone(cur: Open, tool: ToolId, message: string): void {
    this.release(cur, tool);
    this.setStatus(cur, tool, { state: "none", message, changes: [], facts: {} });
  }

  /**
   * A face tool on a photo with no face. Heal stays usable for its hand spots: ready, with nothing of its own
   * to draw, saying why. Skin Tone and Dodge & Burn have nothing to do: none, and turned off in the library.
   */
  private faceless(cur: Open, tool: FaceTool): void {
    if (tool === "heal") {
      this.release(cur, tool);
      this.setStatus(cur, tool, { state: "ready", message: NO_FACE, changes: [], facts: { faces: 0 } });
      return;
    }
    this.setNone(cur, tool, NO_FACE);
    this.turnOffInLibrary(cur, tool);
  }

  /** No face: the face tools have nothing of their own to do. The hand spots, Volume and Fabric go on. */
  private noFace(cur: Open): void {
    for (const tool of FACE_TOOLS) this.faceless(cur, tool);
  }

  /** Turns the tool off in the stored settings, with no undo step (undo belongs to the window). */
  private turnOffInLibrary(cur: Open, tool: ToolId): void {
    const photo = this.o.library.photo(cur.photoId);
    if (!photo) return;
    const { settings, newer } = readRetouch(photo.settings.retouch);
    if (newer || !settings[tool].on) return;
    this.o.library.setRetouch(cur.photoId, { ...settings, [tool]: { ...settings[tool], on: false } });
    this.o.onChange();
  }

  /**
   * Asks the view engine for one kind's changes, with the settings as they are now: `prepare` for a tool (Volume with
   * its framing, Fabric with its marks), `hand` for the hand spots. The older request of the same kind is dropped, so
   * only the newest list is ever shown. The kind keeps its last changes while it prepares: the window keeps drawing them
   * (Volume's last framing, the last hand heal) until the new ones come.
   */
  private ask(cur: Open, kind: Kind): void {
    if (!cur.size) return;
    this.release(cur, kind);
    const controller = new AbortController();
    cur.controllers[kind] = controller;
    const stop = () => controller.abort();
    cur.controller.signal.addEventListener("abort", stop, { once: true });
    const token = {};
    cur.tokens[kind] = token;
    this.setStatus(cur, kind, { state: "preparing", message: waiting(kind) });
    const args: Record<string, unknown> = { source: cur.source, cacheDir: cur.dir, size: [cur.size.width, cur.size.height] };
    let cmd: EngineCmd = "prepare";
    if (kind === "hand") {
      cmd = "hand";
      args.spots = cur.settings.heal.hand;
    } else {
      args.tool = kind;
      if (kind === "volume") args.framing = cur.settings.volume.framing;
      if (kind === "fabric") args.marks = cur.settings.fabric.marks;
    }
    const current = () => this.cur === cur && cur.tokens[kind] === token;
    this.track(this.request<unknown>(cur, cmd, args, { priority: "now", dropOnly: true, signal: controller.signal }).then(
      (reply) => {
        cur.controller.signal.removeEventListener("abort", stop);
        if (!current()) return;
        this.arrived(cur, kind, reply);
        this.o.onChange();
      },
      (error: unknown) => {
        cur.controller.signal.removeEventListener("abort", stop);
        if (!current()) return;
        if (!(error instanceof RetouchError && error.code === "cancelled")) this.o.log("A tool could not be prepared:", error);
        this.refused(cur, kind);
        this.o.onChange();
      },
    ));
  }

  private arrived(cur: Open, kind: Kind, raw: unknown): void {
    const reply = raw as { state?: unknown; message?: unknown; changes?: unknown; facts?: unknown } | null;
    cur.tokens[kind] = null;
    cur.controllers[kind] = null;
    // "none" is a tool's "no face". The hand spots and Fabric's marks are never asked for with an empty list (the
    // engine's other "none"), so for them it is a failure, below: Fabric is never shown as no face.
    if (reply?.state === "none" && kind !== "hand" && kind !== "fabric") {
      if (kind === "heal") {
        this.faceless(cur, kind);
      } else {
        this.setNone(cur, kind, typeof reply.message === "string" ? reply.message : NO_FACE);
        this.turnOffInLibrary(cur, kind);
      }
      return;
    }
    const changes = reply?.state === "ready" ? this.checked(cur, kind, reply.changes) : "wrong";
    if (!Array.isArray(changes)) {
      if (changes === "again" && !cur.retried.has(kind)) {
        // Change pictures of another size are never used; the kind is prepared once more.
        cur.retried.add(kind);
        this.ask(cur, kind);
      } else {
        this.refused(cur, kind);
      }
      return;
    }
    const given = (reply!.facts ?? {}) as Record<string, unknown>;
    const facts: ToolStatus["facts"] = {};
    if (typeof given.faces === "number") facts.faces = given.faces;
    if (typeof given.spots === "number") facts.spots = given.spots;
    if (typeof given.marks === "number") facts.marks = given.marks;
    if (typeof given.framing === "string") facts.framing = given.framing as Framing;
    // A malformed eyes list fails an eye tool (its eyes cannot be read), with its own words.
    const eyes = eyeFacts(given.eyes);
    if (eyes) facts.eyes = eyes;
    else if (isEyeTool(kind)) {
      this.release(cur, kind);
      this.setStatus(cur, kind, { state: "failed", message: EYE_WORDS.unreadable, changes: [], facts: {} });
      return;
    }
    let message: string | null = null;
    if (kind === "heal" && facts.spots === 0) message = NO_SPOTS;
    if (isEyeTool(kind) && facts.eyes?.length === 0) message = EYE_WORDS.noEyes;
    this.setStatus(cur, kind, { state: "ready", message, changes, facts });
    if (kind === "heal") this.healPreviews.set(cur.photoId, { source: cur.source, screen: cur.screen, status: cur.status.heal });
  }

  /**
   * The reply's change pictures when they are exactly the kind's, at the screen copy's size. An eye atlas comes at
   * its own size (any whole size, 3 channels) and keeps it. A mismatch of the kind's own pictures (or of the list) is
   * `again`: the kind may be prepared once more. A wrong eye atlas is `wrong`: the reply fails, with no second prepare
   * (its size is its own, so preparing again for the screen copy would not mend it).
   */
  private checked(cur: Open, kind: Kind, value: unknown): ChangeInfo[] | "again" | "wrong" {
    const names = CHANGES[kind];
    if (!Array.isArray(value) || value.length !== names.length || !cur.size) return "again";
    const out: ChangeInfo[] = [];
    for (let i = 0; i < names.length; i++) {
      const item = value[i] as { name?: unknown; width?: unknown; height?: unknown; channels?: unknown } | null;
      const name = names[i]!;
      if (isEyeAtlas(name)) {
        if (!item || item.name !== name || item.channels !== CHANGE_CHANNELS[name]) return "wrong";
        const { width, height } = item;
        if (!Number.isInteger(width) || !Number.isInteger(height) || (width as number) < 1 || (height as number) < 1) return "wrong";
        out.push({ name, width: width as number, height: height as number, channels: CHANGE_CHANNELS[name] });
        continue;
      }
      if (!item || item.name !== name || item.width !== cur.size.width || item.height !== cur.size.height
        || item.channels !== CHANGE_CHANNELS[name]) return "again";
      out.push({ name, width: cur.size.width, height: cur.size.height, channels: CHANGE_CHANNELS[name] });
    }
    return out;
  }

  // ------------------------------------------------------------ housekeeping

  /** Puts the photo first in the recent list. Returns the ids that fell off the end. */
  private remember(photoId: string): string[] {
    let recent: string[] = [];
    try {
      const parsed: unknown = JSON.parse(this.o.library.setting(RECENT) ?? "[]");
      if (Array.isArray(parsed)) recent = parsed.filter((x): x is string => typeof x === "string");
    } catch { /* broken: start again */ }
    const next = [photoId, ...recent.filter((id) => id !== photoId)];
    const kept = [...new Set(next)].slice(0, Math.max(1, this.o.keep));
    const dropped = next.slice(kept.length).filter((id) => id !== photoId);
    try {
      this.o.library.setSetting(RECENT, JSON.stringify(kept));
    } catch (error) {
      this.o.log("The recent photos could not be saved:", error);
    }
    return [...new Set(dropped)];
  }

  /** Deletes a photo's change files and Skin Mask maps. Its analysis records stay. */
  private async dropChanges(id: string): Promise<void> {
    this.healPreviews.delete(id);
    try {
      idArg(id); // the list is read from a setting: only real ids make a path
    } catch {
      return;
    }
    const folder = join(this.o.cacheDir, id, "retouch");
    let names: string[];
    try {
      names = await readdir(folder);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.o.log("Old change files could not be deleted:", error);
      return;
    }
    // The maps come back from the engine's stored record when the section opens again. One that stays does not keep the others.
    for (const name of names) {
      if (!/^(change|skin)-[A-Za-z]+\.(f16|json)$/.test(name)) continue;
      try {
        await rm(join(folder, name), { force: true });
      } catch (error) {
        this.o.log("Old change files could not be deleted:", error);
      }
    }
  }
}
