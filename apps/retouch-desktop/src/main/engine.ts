import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import type { RawCamera, RawProfile, RawRecipe, RawWb, WbValue } from "../shared/raw.ts";
import { RetouchError } from "./errors.ts";

export type EngineCmd = "hello" | "ingest" | "export" | "faces" | "prepare" | "hand" | "skinMask" | "skinMaskSave" | "inspectRaw" | "develop"
  | "neutralPoint" | "forgetRaw";
/**
 * `dropOnly`: an abort removes the request while it waits; once the engine has begun on it the abort is ignored, the
 * reply is delivered and the engine is not ended (for work that cannot be undone half way and is cheap to let finish).
 */
export type RequestOptions = { priority?: "now" | "background"; signal?: AbortSignal; dropOnly?: boolean };

export interface EngineLike {
  request<T>(cmd: EngineCmd, args: object, options?: RequestOptions): Promise<T>;
}

export type IngestResult = {
  format: "jpeg" | "png" | "webp" | "tiff" | "psd";
  width: number;
  height: number;
  bits: 8 | 16;
  profile: string | null;
  sha256: string;
  size: number;
  screen: string;
  thumb: string;
};

export type InspectRawResult = {
  format: "raw"; camera: RawCamera; profiles: RawProfile[]; width: number; height: number; bits: 16; profile: string | null;
  sha256: string; size: number; hasPreview: boolean; provisional: boolean; screen?: string; thumb?: string;
};

export type DevelopResult = Omit<InspectRawResult, "hasPreview" | "provisional" | "screen" | "thumb">
  & { recipe: RawRecipe; recipeKey: string; screen: string; thumb: string; developed: string; developedBytes: number; reused: boolean }
  /** The white balance in use, the camera's own, and for a version 1 recipe only the version 2 exposure that matches it. */
  & { wb: RawWb; asShot: WbValue; upgrade?: { exposure: number }; profileUsed: string; profileFallback: boolean; opticsStatus?: string };

/** A custom white balance that makes the asked point neutral. */
export type NeutralPointResult = RawWb;

/** What an export wrote: `format` is the file type (a layered PSD over 2 GiB is a "psb"); `layers` are a layered file's layer names, bottom first. */
export type ExportResult = {
  width: number; height: number; bits: 8 | 16; bytes: number; sha256: string;
  format?: "jpeg" | "tiff" | "psd" | "psb"; layers?: string[];
};

export type EngineCommand = { command: string; args: string[]; cwd?: string };

/**
 * Protocol 7 added the eye tools (Eye Vessels, Eye Brilliance) and their eye atlases. Protocol 8 adds each eye's scale:
 * an eye longer than 512 px is analysed reduced, and its atlas pictures are enlarged linearly. Protocol 9 adds the
 * version 2 RAW recipe: a develop reports the white balance and the profile it used and takes `keep` (keep this photo in
 * memory for the next change), `neutralPoint` reads a point of the photo, and `forgetRaw` drops the photo kept.
 * Protocol 13 adds selective colour recipe blocks.
 */
const PROTOCOL = 13;
const CRASH_LIMIT = 4;
const CRASH_WINDOW_MS = 60_000;
const STOP_GRACE_MS = 2000;

export function engineCommand(o: {
  packaged: boolean;
  resourcesPath: string;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
}): EngineCommand {
  if (o.packaged) {
    return { command: join(o.resourcesPath, "engine", o.platform === "win32" ? "ur-engine.exe" : "ur-engine"), args: [] };
  }
  const { UR_ENGINE_PYTHON: python, UR_ENGINE_ROOT: root } = o.env;
  if (!python || !root) throw new Error("Set UR_ENGINE_PYTHON and UR_ENGINE_ROOT to run the engine from source.");
  return { command: python, args: ["-m", "desktop.ur_engine.serve"], cwd: root };
}

type Pending = { id: string; resolve: (result: unknown) => void; reject: (error: Error) => void };

/** One running engine process and what we have read from it so far. */
type Proc = {
  child: ChildProcess;
  buffer: string;
  pending: Pending | null;
  /** We ended it ourselves (cancel, stop, wrong protocol): not a crash. */
  intentional: boolean;
  exited: boolean;
  exit: Promise<void>;
};

type Item = {
  cmd: EngineCmd;
  args: object;
  priority: "now" | "background";
  signal?: AbortSignal;
  cancelled: boolean;
  dropOnly: boolean;
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  onAbort?: () => void;
};

const cancelledError = () => new RetouchError("cancelled", "Cancelled.");
const stoppedError = () => new RetouchError("engine_stopped", "The image engine stopped. Try again.");

export class Engine implements EngineLike {
  private readonly command: EngineCommand;
  private readonly spawnFn: typeof spawn;
  private proc: Proc | null = null;
  private queue: Item[] = [];
  private active: Item | null = null;
  private busy = false;
  private crashes: number[] = [];
  private fatal: RetouchError | null = null;
  private stoppedTooOften = false;
  private nextId = 1;

  constructor(command: EngineCommand, spawnFn: typeof spawn = spawn) {
    this.command = command;
    this.spawnFn = spawnFn;
  }

  /** True once the engine has stopped too often to be started again (it did start before). */
  get keepsStopping(): boolean {
    return this.stoppedTooOften;
  }

  request<T>(cmd: EngineCmd, args: object, options: RequestOptions = {}): Promise<T> {
    const { priority = "background", signal, dropOnly = false } = options;
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(cancelledError());
      const item: Item = { cmd, args, priority, signal, cancelled: false, dropOnly, resolve: resolve as (r: unknown) => void, reject };
      if (signal) {
        item.onAbort = () => this.cancel(item);
        signal.addEventListener("abort", item.onAbort, { once: true });
      }
      this.queue.push(item);
      void this.pump();
    });
  }

  /** Closes the engine's input and waits for it to exit; ends it after a short grace period. */
  async stop(): Promise<void> {
    for (const item of this.queue.splice(0)) this.settle(item, () => item.reject(stoppedError()));
    const proc = this.proc;
    if (!proc) return;
    proc.intentional = true;
    proc.child.stdin?.end();
    const timer = setTimeout(() => proc.child.kill(), STOP_GRACE_MS);
    try { await proc.exit; } finally { clearTimeout(timer); }
  }

  /** Cancels every request that waits or runs, as aborting each one's signal would: a running one ends the process. */
  cancelAll(): void {
    for (const item of [...this.queue, ...(this.active ? [this.active] : [])]) this.cancel(item);
  }

  private cancel(item: Item): void {
    const waiting = this.queue.indexOf(item);
    if (waiting >= 0) {
      this.queue.splice(waiting, 1);
      item.cancelled = true;
      this.settle(item, () => item.reject(cancelledError()));
    } else if (item === this.active && this.proc && !item.dropOnly) {
      item.cancelled = true;
      this.proc.intentional = true;
      this.proc.child.kill();
    }
  }

  private settle(item: Item, finish: () => void): void {
    if (item.onAbort) item.signal?.removeEventListener("abort", item.onAbort);
    finish();
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length > 0) {
        const urgent = this.queue.findIndex((i) => i.priority === "now");
        const item = this.queue.splice(urgent >= 0 ? urgent : 0, 1)[0];
        this.active = item;
        try {
          const proc = await this.ensure();
          const result = await this.call(proc, item.cmd, item.args);
          this.settle(item, () => item.resolve(result));
        } catch (error) {
          this.settle(item, () => item.reject(item.cancelled ? cancelledError() : (error as Error)));
        } finally {
          this.active = null;
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private async ensure(): Promise<Proc> {
    if (this.fatal) throw this.fatal;
    if (this.proc) return this.proc;
    const proc = this.start();
    try {
      const hello = await this.call<{ protocol?: number }>(proc, "hello", {});
      if (hello?.protocol !== PROTOCOL) {
        this.fatal = new RetouchError("engine_failed", "This engine doesn’t match this app. Install Ultimate Retoucher again.");
        proc.intentional = true;
        proc.child.kill();
        throw this.fatal;
      }
    } catch (error) {
      // A request that fails during start-up must not leave a half-started engine behind.
      if (!proc.exited) { proc.intentional = true; proc.child.kill(); }
      throw error;
    }
    return proc;
  }

  private start(): Proc {
    const child = this.spawnFn(this.command.command, this.command.args, {
      cwd: this.command.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let finished!: () => void;
    const proc: Proc = {
      child, buffer: "", pending: null, intentional: false, exited: false,
      exit: new Promise<void>((r) => { finished = r; }),
    };
    this.proc = proc;
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => this.read(proc, chunk));
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => console.error(chunk.trimEnd()));
    child.stdin?.on("error", () => { /* the exit handler reports it */ });
    const ended = () => {
      if (proc.exited) return;
      proc.exited = true;
      if (this.proc === proc) this.proc = null;
      if (!proc.intentional) this.noteCrash();
      const pending = proc.pending;
      proc.pending = null;
      pending?.reject(stoppedError());
      finished();
    };
    child.on("exit", ended);
    child.on("error", ended);
    return proc;
  }

  private noteCrash(): void {
    const now = Date.now();
    this.crashes = this.crashes.filter((t) => now - t < CRASH_WINDOW_MS);
    this.crashes.push(now);
    if (this.crashes.length >= CRASH_LIMIT) {
      this.stoppedTooOften = true;
      this.fatal = new RetouchError("engine_failed", "The image engine keeps stopping. Restart Ultimate Retoucher.");
    }
  }

  private read(proc: Proc, chunk: string): void {
    proc.buffer += chunk;
    let newline: number;
    while ((newline = proc.buffer.indexOf("\n")) >= 0) {
      const line = proc.buffer.slice(0, newline).trim();
      proc.buffer = proc.buffer.slice(newline + 1);
      if (!line) continue;
      let reply: { id?: string; ok?: boolean; result?: unknown; code?: string; message?: string };
      try { reply = JSON.parse(line); } catch { console.error("Engine sent a line that is not JSON:", line); continue; }
      if (!reply || typeof reply !== "object") { console.error("Engine sent a line that is not a reply:", line); continue; }
      const pending = proc.pending;
      if (!pending || reply.id !== pending.id) { console.error("Engine sent a reply nobody is waiting for:", line); continue; }
      proc.pending = null;
      if (reply.ok) pending.resolve(reply.result);
      else pending.reject(new RetouchError(reply.code ?? "failed", reply.message ?? "The image engine could not do that."));
    }
  }

  private call<T = unknown>(proc: Proc, cmd: EngineCmd, args: object): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (proc.exited) return reject(stoppedError());
      const id = String(this.nextId++);
      proc.pending = { id, resolve: resolve as (r: unknown) => void, reject };
      proc.child.stdin?.write(JSON.stringify({ id, cmd, args }) + "\n");
    });
  }
}
