import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { EnginePool, type PoolEngine } from "../src/main/engine-pool.ts";
import { Engine, type EngineLike } from "../src/main/engine.ts";
import { Exporter, type ExportGate, type ExporterOptions } from "../src/main/exporter.ts";
import { Library, type ExportChange, type ExportRow } from "../src/main/library.ts";
import { READY_MADE } from "../src/main/templates.ts";
import type { Template, TemplateBody } from "../src/shared/contract.ts";

/** Helpers for tests of the export queue: engines on the fake process, a library and an exporter in a temp folder. */

const FAKE = { command: process.execPath, args: [join(import.meta.dirname, "fake-engine.mjs")] };

/** A pool whose one engine is this object: for a test that watches the requests of a stub. */
export function poolOf(engine: EngineLike): EnginePool<PoolEngine> {
  return new EnginePool<PoolEngine>(() => ({
    request: (cmd, args, options) => engine.request(cmd, args, options),
    stop: async () => undefined,
    cancelAll: () => undefined,
  }), 1);
}

/** Makes engines on the fake process, and remembers them and their processes. */
export function fakeEngines(log?: string) {
  const engines: Engine[] = [];
  const children: ChildProcess[] = [];
  const spawnFn = ((command: string, args: string[], options: object) => {
    const child = spawn(command, args, { ...options, env: { ...process.env, ...(log ? { FAKE_LOG: log } : {}) } });
    children.push(child);
    return child;
  }) as typeof spawn;
  const make = () => {
    const engine = new Engine(FAKE, spawnFn);
    engines.push(engine);
    return engine;
  };
  return { make, engines, children };
}

/** A licence that allows everything. */
export const OPEN_GATE: ExportGate = { ensureForExport: async () => {}, recordSpend: async () => {}, batchFinished: () => {} };

/** What a fake export does, written as the photo's bytes. */
export type Orders = { sleep?: number; /** It ends once there is a file of this name. */ hold?: string; crash?: boolean; fail?: { code: string; message: string } };
export type Noted = { event: "start" | "end"; pid: number; source: string; part: string; /** Of a start: what the engine was asked for. */ template?: TemplateBody; retouch?: object };

export type QueueWorld = {
  dir: string;
  folder: string;
  library: Library;
  pool: EnginePool;
  exporter: Exporter;
  sessionId: string;
  engines: Engine[];
  children: ChildProcess[];
  after: [string, string[]][];
  logs: unknown[][];
  /** A ready photo whose fake export follows `orders`. Returns its id. */
  photo(name: string, orders?: Orders, folder?: string): string;
  /** The starts and ends of the fake engines' exports, in time order. */
  noted(): Noted[];
  /** The photos the engines were asked to export, by name, in time order. */
  started(): string[];
  /** Another exporter on the same library, as after a restart (with its own engines). */
  restart(): Exporter;
};

/** Runs `run` with an exporter on fake engine processes; everything is stopped and removed after it. */
export function queueWorld(run: (w: QueueWorld) => Promise<void>, workers = 1, options: Partial<ExporterOptions> = {}) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-queue-"));
    const folder = join(dir, "photos");
    mkdirSync(folder);
    const log = join(dir, "engine.log");
    const library = new Library(join(dir, "sessions.sqlite"));
    const { make, engines, children } = fakeEngines(log);
    const pools: EnginePool[] = [];
    const exporters: Exporter[] = [];
    const after: [string, string[]][] = [];
    const logs: unknown[][] = [];
    const build = () => {
      const pool = new EnginePool(make, workers);
      const exporter = new Exporter({
        library, pool, workers, cacheDir: join(dir, "cache"), licence: OPEN_GATE, onChange: () => {},
        afterExport: async (action, files) => { after.push([action, files]); return "done"; },
        notify: () => {}, log: (...args: unknown[]) => logs.push(args), ...options,
      });
      pools.push(pool);
      exporters.push(exporter);
      return { pool, exporter };
    };
    const sessionId = library.addSession("Test", "folder").id;
    const noted = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Noted) : []);
    try {
      await run({
        dir, folder, library, ...build(), sessionId, engines, children, after, logs, noted,
        photo: (name, orders = {}, where = folder) => {
          mkdirSync(where, { recursive: true });
          const path = join(where, name);
          writeFileSync(path, JSON.stringify({ ...orders, name }));
          const { id } = library.addPhoto(sessionId, path, name);
          library.updatePhoto(id, { status: "ready", format: "jpeg", width: 40, height: 30, bits: 8, sha256: id });
          return id;
        },
        started: () => noted().filter((n) => n.event === "start").map((n) => basename(n.source)),
        restart: () => build().exporter,
      });
    } finally {
      await Promise.all(exporters.map((exporter) => exporter.close(Promise.all(pools.map((pool) => pool.close())))));
      library.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  };
}

export const jpeg = (change: Partial<TemplateBody> = {}): Template => {
  const ready = READY_MADE.find((t) => t.id === "ready-client-jpeg")!; // _Final
  return { ...ready, body: { ...ready.body, ...change } };
};

/** The library while it cannot be written (a full disk, a locked database): `refuse` says which changes of a row fail. */
export function failingWrites(w: QueueWorld) {
  const write = w.library.updateExport.bind(w.library);
  const it = { refuse: (_change: ExportChange): boolean => false, refused: 0 };
  w.library.updateExport = (id, change) => {
    if (it.refuse(change)) {
      it.refused += 1;
      throw new Error("database is locked");
    }
    write(id, change);
  };
  return it;
}

export const statuses = (rows: ExportRow[]) => rows.map((row) => row.status);
export const parts = (folder: string) => readdirSync(folder).filter((name) => name.endsWith(".part"));

/** Waits until `done` is true, for 10 seconds at most. */
export async function until(done: () => boolean): Promise<void> {
  for (const end = Date.now() + 10_000; !done();) {
    if (Date.now() > end) throw new Error("Waited too long.");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A clock that moves only when it is told to, with its timers. */
export function clock() {
  let time = 1000;
  let timers: { at: number; run: () => void }[] = [];
  return {
    now: () => time,
    later: (run: () => void, ms: number) => {
      const timer = { at: time + ms, run };
      timers.push(timer);
      return () => { timers = timers.filter((t) => t !== timer); };
    },
    pass(ms: number) {
      for (const end = time + ms; ;) {
        const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) { time = end; return; }
        time = next.at;
        timers = timers.filter((t) => t !== next);
        next.run();
      }
    },
  };
}
