import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { EngineCmd, EngineLike, RequestOptions } from "../src/main/engine.ts";
import { RetouchError } from "../src/main/errors.ts";
import { Library } from "../src/main/library.ts";
import { RawCopies } from "../src/main/raw-copies.ts";
import { jpegSize, ToolPrep } from "../src/main/tools.ts";
import { encryptFile } from "../src/main/urxm.ts";
import type { OpenTools } from "../src/shared/contract.ts";
import { EYE_WORDS, type EyeFact } from "../src/shared/eyes.ts";
import type { ChangeName, Circle, RetouchSettings, ToolId } from "../src/shared/retouch.ts";
import { CHANGE_CHANNELS, DEFAULT_RETOUCH, readRetouch, TOOL_ORDER } from "../src/shared/retouch.ts";
import { DEFAULT_RECIPE, NOTHING_REPORTED, type RawState } from "../src/shared/raw.ts";

const NO_FACE = "No face found in this photo.";
const FAILED = "Couldn’t prepare this tool.";
const HEALING = "Healing…";
const MARK_CLOTHES = "Mark the clothes to retouch.";
const W = 40;
const H = 30;

type Call = {
  cmd: EngineCmd; args: Record<string, unknown>; options?: RequestOptions;
  resolve: (v: unknown) => void; reject: (e: Error) => void;
};

/** An engine whose replies the test gives by hand. */
class Manual implements EngineLike {
  calls: Call[] = [];
  request<T>(cmd: EngineCmd, args: object, options?: RequestOptions): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const call: Call = { cmd, args: args as Call["args"], options, resolve: resolve as Call["resolve"], reject };
      if (options?.signal) {
        if (options.signal.aborted) return reject(new RetouchError("cancelled", "Cancelled."));
        options.signal.addEventListener("abort", () => {
          if (options.dropOnly && !call.args.__running) reject(new RetouchError("cancelled", "Cancelled."));
        }, { once: true });
      }
      this.calls.push(call);
    });
  }
  of(cmd: string, tool?: string) { return this.calls.filter((c) => c.cmd === cmd && (!tool || c.args.tool === tool)); }
}

/** A minimal JPEG: SOI, an APP0 segment, the frame header, EOI. */
function jpeg(width: number, height: number, progressive = false): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const sof = Buffer.from([0xff, progressive ? 0xc2 : 0xc0, 0x00, 0x11, 8, height >> 8, height & 255, width >> 8, width & 255,
    3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

type World = {
  dir: string; cacheDir: string; library: Library; engine: Manual; prep: ToolPrep; changes: number[]; logs: unknown[][];
  /** What the window was told at each change. */
  seen: OpenTools[];
  photo(name?: string, retouch?: Partial<Record<ToolId, boolean>>, more?: (s: RetouchSettings) => void): string;
};

function setup(run: (w: World) => Promise<void>, keep = 10) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), "ur-tools-"));
    const library = new Library(join(dir, "sessions.sqlite"));
    try {
      const cacheDir = join(dir, "cache");
      const engine = new Manual();
      const changes: number[] = [];
      const logs: unknown[][] = [];
      const seen: OpenTools[] = [];
      const prep: ToolPrep = new ToolPrep({
        library, engine, cacheDir, keep, log: (...a) => logs.push(a),
        onChange: () => {
          changes.push(changes.length);
          const state = prep.state();
          if (state) seen.push(state);
        },
      });
      const sessionId = library.addSession("S", "folder").id;
      let n = 0;
      const photo: World["photo"] = (name = `p${++n}.jpg`, on = {}, more) => {
        const path = join(dir, name);
        writeFileSync(path, "x");
        const row = library.addPhoto(sessionId, path, name);
        library.updatePhoto(row.id, { status: "ready", format: "jpeg", width: 400, height: 300, bits: 8 });
        mkdirSync(join(cacheDir, row.id), { recursive: true });
        writeFileSync(join(cacheDir, row.id, "screen.jpg"), jpeg(W, H));
        const s: RetouchSettings = structuredClone(DEFAULT_RETOUCH);
        for (const [tool, v] of Object.entries(on)) s[tool as ToolId].on = v;
        more?.(s);
        library.setRetouch(row.id, s);
        return row.id;
      };
      await run({ dir, cacheDir, library, engine, prep, changes, logs, seen, photo });
    } finally {
      library.close();
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 15));
/** Waits until `ready()` holds (an opening reads files first), for at most about three seconds. */
const until = async (what: string, ready: () => boolean) => {
  for (let i = 0; i < 200 && !ready(); i++) await flush();
  assert.ok(ready(), `waited for ${what}`);
};
const info = (name: ChangeName, width = W, height = H) => ({ name, file: `${name}.f16`, width, height, channels: CHANGE_CHANNELS[name] });
const NAMES: Record<string, ChangeName[]> = {
  heal: ["heal", "healScore", "even"], skinTone: ["skinTone"], dodgeBurn: ["dodgeBurn"], volume: ["volume"], fabric: ["fabric"],
  eyeVessels: ["eyeVessels", "eyesBase", "eyesEyeVessels", "eyesEyeBrilliance"],
  eyeBrilliance: ["eyeBrilliance", "eyesBase", "eyesEyeVessels", "eyesEyeBrilliance"],
};
const ready = (tool: string, extra: object = {}, w = W, h = H) =>
  ({ tool, state: "ready", changes: NAMES[tool]!.map((n) => info(n, w, h)),
    facts: tool === "eyeVessels" || tool === "eyeBrilliance" ? { eyes: TWO_EYES } : {}, ...extra });
/** The `hand` command's reply for a list of `spots` spots. */
const handReady = (spots: number, w = W, h = H) => ({ state: "ready", changes: [info("hand", w, h)], facts: { spots } });
/** `prepare` Fabric's reply for a list of `marks` marks. */
const fabricReady = (marks: number, w = W, h = H) => ({ tool: "fabric", state: "ready", changes: [info("fabric", w, h)], facts: { marks } });
/** Two eyes of one face, each with its own part of a 40 × 24 atlas. */
const eyeFact = (side: 0 | 1): EyeFact => ({
  face: 0, side, box: [side === 0 ? 0.3 : 0.55, 0.4, 0.1, 0.06], ring: [[0.35, 0.43], [0.36, 0.44]], openness: 0.8,
  irisCentre: [side === 0 ? 0.35 : 0.6, 0.43], irisRadius: 0.012, gate: 1, atlas: [side === 0 ? 0 : 20, 0, 20, 24], scale: 1,
});
const TWO_EYES: EyeFact[] = [eyeFact(0), eyeFact(1)];
/** An eye tool's `prepare` reply: its own change at the screen copy's size and the three atlases at their own. */
const eyesReady = (tool: "eyeVessels" | "eyeBrilliance", eyes: unknown, w = W, h = H) => ({
  tool, state: "ready",
  changes: [info(tool, w, h), info("eyesBase", 40, 24), info("eyesEyeVessels", 40, 24), info("eyesEyeBrilliance", 40, 24)],
  facts: { faces: 1, eyes },
});
const on = (w: World, id: string, tool: "heal" | "skinTone" | "dodgeBurn" | "volume" | "eyeVessels" | "eyeBrilliance", value: boolean) => {
  const s = readRetouch(w.library.photo(id)!.settings.retouch).settings;
  s[tool].on = value;
  w.library.setRetouch(id, s);
};
const settingsOf = (w: World, id: string) => readRetouch(w.library.photo(id)!.settings.retouch).settings;
/** Changes the photo's settings as the window does: saved first, then told to the tools. */
const edit = (w: World, id: string, change: (s: RetouchSettings) => void) => {
  const before = settingsOf(w, id);
  const after = structuredClone(before);
  change(after);
  w.library.setRetouch(id, after);
  w.prep.settingsChanged(id, before, after);
};
/** Three hand spot lists, each one click longer, and two lists of Fabric marks. */
const A: Circle[] = [[0.1, 0.1, 0.01]];
const B: Circle[] = [...A, [0.5, 0.5, 0.01]];
const C: Circle[] = [...B, [0.9, 0.9, 0.01]];
const M1: Circle[] = [[0.5, 0.8, 0.02]];
const M2: Circle[] = [...M1, [0.4, 0.8, 0.02]];
/** Opens the photo and answers its face count and every prepare asked so far. */
const openReady = async (w: World, id: string, faces = 1) => {
  await w.prep.open(id);
  w.engine.of("faces").at(-1)!.resolve({ faces });
  for (const call of w.engine.of("prepare")) if (call.args.tool !== "fabric") call.resolve(ready(String(call.args.tool)));
  await flush();
};

test("open queues faces then prepare for each tool that is on, in order", setup(async (w) => {
  const all = Object.fromEntries(TOOL_ORDER.map((tool) => [tool, true]));
  const id = w.photo("a.jpg", all, (s) => { s.fabric.marks = M1; });
  await w.prep.open(id);
  assert.deepEqual(w.engine.calls.map((c) => c.cmd + ":" + (c.args.tool ?? "")), ["faces:", ...TOOL_ORDER.map((tool) => "prepare:" + tool)]);
  assert.deepEqual(TOOL_ORDER.slice(-2), ["eyeVessels", "eyeBrilliance"]);
  const [faces, heal] = w.engine.calls;
  assert.equal(faces!.args.source, join(w.dir, "a.jpg"));
  assert.equal(faces!.args.cacheDir, join(w.cacheDir, id));
  assert.deepEqual(heal!.args.size, [W, H]);
  assert.equal("framing" in heal!.args, false);
  assert.equal(w.engine.of("prepare", "volume")[0]!.args.framing, "auto");
  for (const c of w.engine.calls) {
    assert.equal(c.options?.priority, "now");
    assert.equal(c.options?.dropOnly, true);
    assert.ok(c.options?.signal);
  }
  const s = w.prep.state()!;
  assert.equal(s.photoId, id);
  assert.equal(s.faces, null);
  assert.equal(s.tools.heal.state, "preparing");
  assert.equal(s.tools.heal.message, "Preparing…");
  assert.equal(s.tools.eyeBrilliance.state, "preparing");
  assert.equal(s.tools.eyeBrilliance.message, "Preparing…");
  w.engine.calls[0]!.resolve({ faces: 1 });
  w.engine.of("prepare", "heal")[0]!.resolve(ready("heal", { facts: { spots: 0 } }));
  w.engine.of("prepare", "dodgeBurn")[0]!.resolve(ready("dodgeBurn"));
  await flush();
  const t = w.prep.state()!;
  assert.equal(t.faces, 1);
  assert.equal(t.tools.heal.state, "ready");
  assert.equal(t.tools.heal.message, "No spots found.");
  assert.equal(t.tools.heal.changes.length, 3);
  assert.equal(t.tools.heal.stamp, 1);
  assert.equal(t.tools.dodgeBurn.message, null);
  assert.equal(t.tools.volume.state, "preparing");
}));

test("a reply for a photo no longer open is ignored", setup(async (w) => {
  const a = w.photo("a.jpg", { heal: true });
  const b = w.photo("b.jpg", { heal: true });
  await w.prep.open(a);
  const old = w.engine.of("prepare", "heal")[0]!;
  await w.prep.open(b);
  assert.equal(old.options!.signal!.aborted, true);
  old.resolve(ready("heal"));
  w.engine.calls[0]!.resolve({ faces: 0 }); // a's faces
  await flush();
  const s = w.prep.state()!;
  assert.equal(s.photoId, b);
  assert.equal(s.faces, null);
  assert.equal(s.tools.heal.state, "preparing");
  assert.deepEqual(s.tools.heal.changes, []);
  assert.equal(settingsOf(w, a).heal.on, true);
  await w.prep.open(null);
  assert.equal(w.prep.state(), null);
}));

test("no face: Heal stays on, ready with nothing to draw; skin tone and dodge & burn turn off; volume untouched", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, skinTone: true, volume: true });
  await w.prep.open(id);
  const running = w.engine.of("prepare", "heal")[0]!;
  running.args.__running = true; // the engine has started on it: an abort no longer drops it
  const before = w.changes.length;
  w.engine.calls[0]!.resolve({ faces: 0 });
  await flush();
  const s = w.prep.state()!;
  assert.equal(s.faces, 0);
  assert.deepEqual(s.tools.heal, { state: "ready", message: NO_FACE, changes: [], facts: { faces: 0 }, stamp: 0 });
  assert.equal(running.options!.signal!.aborted, true);
  for (const tool of ["skinTone", "dodgeBurn"] as const) {
    assert.equal(s.tools[tool].state, "none");
    assert.equal(s.tools[tool].message, NO_FACE);
  }
  assert.equal(s.tools.volume.state, "preparing");
  assert.equal(w.engine.of("prepare", "skinTone")[0]!.options!.signal!.aborted, true);
  const settings = settingsOf(w, id);
  assert.equal(settings.heal.on, true); // its switch stays usable, for the hand spots
  assert.equal(settings.skinTone.on, false);
  assert.equal(settings.volume.on, true);
  assert.ok(w.changes.length > before);
  running.resolve(ready("heal")); // a late reply is ignored
  w.engine.of("prepare", "volume")[0]!.resolve(ready("volume"));
  await flush();
  assert.equal(w.prep.state()!.tools.heal.state, "ready");
  assert.deepEqual(w.prep.state()!.tools.heal.changes, []);
  assert.equal(w.prep.state()!.tools.volume.state, "ready");
}));

test("prepare none turns that tool off, but Heal stays on; failure gives failed with the message", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, skinTone: true, volume: true });
  await w.prep.open(id);
  w.engine.of("prepare", "heal")[0]!.resolve({ tool: "heal", state: "none", code: "no_face", message: NO_FACE });
  w.engine.of("prepare", "volume")[0]!.resolve({ tool: "volume", state: "none", code: "no_face", message: NO_FACE });
  w.engine.of("prepare", "skinTone")[0]!.reject(new RetouchError("failed", "boom"));
  await flush();
  const s = w.prep.state()!;
  assert.deepEqual(s.tools.heal, { state: "ready", message: NO_FACE, changes: [], facts: { faces: 0 }, stamp: 0 });
  assert.equal(settingsOf(w, id).heal.on, true);
  assert.equal(s.tools.volume.state, "none");
  assert.equal(s.tools.volume.message, NO_FACE);
  assert.equal(settingsOf(w, id).volume.on, false);
  assert.equal(s.tools.skinTone.state, "failed");
  assert.equal(s.tools.skinTone.message, FAILED);
  assert.equal(settingsOf(w, id).skinTone.on, true);
  // Retry queues it again; other tools' retry is a no-op.
  const n = w.engine.calls.length;
  w.prep.retry(id, "volume");
  assert.equal(w.engine.calls.length, n);
  w.prep.retry(id, "skinTone");
  assert.equal(w.engine.calls.length, n + 1);
  assert.equal(w.prep.state()!.tools.skinTone.state, "preparing");
  assert.throws(() => w.prep.retry(w.photo("z.jpg"), "heal"), { code: "invalid" });
}));

test("change files of another size are not used and the tool prepares again", setup(async (w) => {
  const id = w.photo("a.jpg", { volume: true });
  await w.prep.open(id);
  w.engine.of("prepare", "volume")[0]!.resolve(ready("volume", {}, W + 1, H));
  await flush();
  assert.equal(w.engine.of("prepare", "volume").length, 2);
  let v = w.prep.state()!.tools.volume;
  assert.equal(v.state, "preparing");
  assert.deepEqual(v.changes, []);
  w.engine.of("prepare", "volume")[1]!.resolve(ready("volume", {}, W, H + 1));
  await flush();
  assert.equal(w.engine.of("prepare", "volume").length, 2); // only once
  v = w.prep.state()!.tools.volume;
  assert.equal(v.state, "failed");
  assert.equal(v.message, FAILED);
  assert.deepEqual(v.changes, []);
  // wrong names and channels count as a mismatch too
  const id2 = w.photo("b.jpg", { skinTone: true });
  await w.prep.open(id2);
  w.engine.of("prepare", "skinTone")[0]!.resolve({ tool: "skinTone", state: "ready", changes: [{ ...info("skinTone"), channels: 1 }], facts: {} });
  await flush();
  assert.equal(w.engine.of("prepare", "skinTone").length, 2);
}));

test("Heal reuses automatic results when its amount, another tool, or its on/off state changes", setup(async (w) => {
  const id = w.photo("reuse.jpg", { heal: true });
  await openReady(w, id);
  const first = w.prep.state()!.tools.heal;
  assert.equal(first.state, "ready");
  edit(w, id, (settings) => { settings.heal.amount = 60; settings.volume.on = true; settings.dodgeBurn.on = true; });
  assert.equal(w.engine.of("prepare", "volume").length, 1);
  assert.equal(w.engine.of("prepare", "dodgeBurn").length, 1);
  edit(w, id, (settings) => { settings.dodgeBurn.amount = 40; });
  assert.equal(w.prep.state()!.tools.heal.stamp, first.stamp);
  edit(w, id, (settings) => { settings.heal.on = false; });
  assert.equal(w.prep.state()!.tools.heal.state, "off");
  edit(w, id, (settings) => { settings.heal.on = true; });
  assert.equal(w.engine.of("prepare", "heal").length, 1);
  assert.deepEqual(w.prep.state()!.tools.heal.changes, first.changes);
  assert.equal(w.prep.state()!.tools.heal.state, "ready");
}));

test("reopening a photo reuses Heal until its source changes", setup(async (w) => {
  const id = w.photo("reopen-heal.jpg", { heal: true });
  await openReady(w, id);
  await w.prep.open(null);
  await w.prep.open(id);
  assert.equal(w.engine.of("prepare", "heal").length, 1);
  assert.equal(w.prep.state()!.tools.heal.state, "ready");
  w.library.updatePhoto(id, { sha256: "e".repeat(64) });
  w.prep.photoChanged(id);
  await flush();
  assert.equal(w.engine.of("prepare", "heal").length, 2);
  assert.equal(w.prep.state()!.tools.heal.state, "preparing");
}));

test("draft RAW photos start no Retoucher work until a revision is applied", setup(async (w) => {
  const id = w.photo("draft.CR3", { heal: true });
  const row = w.library.photo(id)!;
  w.library.updatePhoto(id, { format: "raw", settings: { ...row.settings, rawWorkspace: { editing: true, applied: null } } });
  await w.prep.open(id);
  assert.deepEqual(w.engine.calls, []);
  assert.equal(w.prep.state(), null);
}));

test("turning a tool on queues its prepare; changing volume framing queues volume", setup(async (w) => {
  const id = w.photo("a.jpg");
  await w.prep.open(id);
  assert.deepEqual(w.engine.calls.map((c) => c.cmd), ["faces"]);
  const base = settingsOf(w, id);
  const heal = structuredClone(base);
  heal.heal.on = true;
  w.prep.settingsChanged(id, base, heal);
  assert.equal(w.engine.of("prepare", "heal").length, 1);
  assert.equal(w.prep.state()!.tools.heal.state, "preparing");
  const vol = structuredClone(heal);
  vol.volume.on = true;
  w.prep.settingsChanged(id, heal, vol);
  const first = w.engine.of("prepare", "volume")[0]!;
  const framed = structuredClone(vol);
  framed.volume.framing = "portrait";
  w.prep.settingsChanged(id, vol, framed);
  assert.equal(first.options!.signal!.aborted, true);
  const second = w.engine.of("prepare", "volume")[1]!;
  assert.equal(second.args.framing, "portrait");
  first.resolve(ready("volume")); // the older request's reply is ignored
  await flush();
  assert.equal(w.prep.state()!.tools.volume.state, "preparing");
  second.resolve(ready("volume"));
  await flush();
  const s = w.prep.state()!;
  assert.equal(s.tools.volume.state, "ready");
  const stamp = s.tools.volume.stamp;
  // an amount change queues nothing
  const n = w.engine.calls.length;
  const amount = structuredClone(framed);
  amount.volume.amount = 50;
  w.prep.settingsChanged(id, framed, amount);
  assert.equal(w.engine.calls.length, n);
  // off: state off, changes cleared, stamp up
  w.prep.settingsChanged(id, amount, base);
  const off = w.prep.state()!.tools.volume;
  assert.equal(off.state, "off");
  assert.deepEqual(off.changes, []);
  assert.ok(off.stamp > stamp);
  // another photo's change is ignored
  w.prep.settingsChanged(w.photo("z.jpg"), base, heal);
  assert.equal(w.engine.calls.length, n);
}));

test("a photo that is not ready asks the engine nothing; its tools that are on fail", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true });
  w.library.updatePhoto(id, { status: "missing" });
  await w.prep.open(id);
  assert.equal(w.engine.calls.length, 0);
  const s = w.prep.state()!;
  assert.equal(s.faces, null);
  assert.equal(s.tools.heal.state, "failed");
  assert.equal(s.tools.skinTone.state, "off");
  await assert.rejects(w.prep.open("00000000-0000-4000-8000-000000000000"), { code: "invalid" });
}));

test("only the 10 most recent photos keep change files; records stay", setup(async (w) => {
  const ids = [0, 1, 2].map((i) => w.photo(`p${i}.jpg`));
  const folder = (id: string) => join(w.cacheDir, id, "retouch");
  for (const id of ids) {
    mkdirSync(folder(id), { recursive: true });
    for (const f of ["change-volume.f16", "change-volume.json", "record-1.npz"]) writeFileSync(join(folder(id), f), "x");
  }
  await w.prep.open(ids[0]!);
  await w.prep.open(ids[1]!);
  assert.deepEqual(readdirSync(folder(ids[0]!)).sort(), ["change-volume.f16", "change-volume.json", "record-1.npz"]);
  await w.prep.open(ids[2]!); // keep = 2: the first falls off
  assert.deepEqual(readdirSync(folder(ids[0]!)), ["record-1.npz"]);
  assert.equal(readdirSync(folder(ids[1]!)).length, 3);
  assert.equal(readdirSync(folder(ids[2]!)).length, 3);
  assert.deepEqual(JSON.parse(w.library.setting("toolsRecent")!), [ids[2], ids[1]]);
  await w.prep.open(ids[1]!); // moved to the front, nothing falls off
  assert.deepEqual(JSON.parse(w.library.setting("toolsRecent")!), [ids[1], ids[2]]);
}, 2));

test("a photo that leaves the recent list loses its skin maps too; the others, and its records, stay", setup(async (w) => {
  const ids = [0, 1, 2].map((i) => w.photo(`p${i}.jpg`));
  const folder = (id: string) => join(w.cacheDir, id, "retouch");
  const files = ["change-volume.f16", "skin-skinScore.f16", "skin-skinScore.json", "skin-skinCut.f16", "skin-skinCut.json", "record-1.npz", "skinny.f16", "skin-x.png"];
  for (const id of ids) {
    mkdirSync(folder(id), { recursive: true });
    for (const f of files) writeFileSync(join(folder(id), f), "x");
  }
  await w.prep.open(ids[0]!);
  await w.prep.open(ids[1]!);
  assert.deepEqual(readdirSync(folder(ids[0]!)).sort(), [...files].sort(), "inside the list: nothing is removed");
  await w.prep.open(ids[2]!); // keep = 2: the first falls off
  assert.deepEqual(readdirSync(folder(ids[0]!)).sort(), ["record-1.npz", "skin-x.png", "skinny.f16"]);
  for (const id of [ids[1]!, ids[2]!]) assert.deepEqual(readdirSync(folder(id)).sort(), [...files].sort(), "the open photo and the one before keep theirs");
  assert.deepEqual(w.logs, []);
}, 2));

test("a skin map that can't be deleted does not stop the others", setup(async (w) => {
  const ids = [0, 1].map((i) => w.photo(`p${i}.jpg`));
  const folder = join(w.cacheDir, ids[0]!, "retouch");
  mkdirSync(folder, { recursive: true });
  mkdirSync(join(folder, "change-a.f16")); // a folder with this name: removing it as a file fails
  for (const f of ["skin-skinScore.f16", "skin-skinScore.json", "skin-skinCut.f16", "change-volume.f16", "change-volume.json", "record-1.npz"]) {
    writeFileSync(join(folder, f), "x");
  }
  await w.prep.open(ids[0]!);
  await w.prep.open(ids[1]!); // keep = 1: the first falls off
  assert.deepEqual(readdirSync(folder).sort(), ["change-a.f16", "record-1.npz"]);
  assert.equal(w.logs.length, 1);
  assert.equal(w.logs[0]![0], "Old change files could not be deleted:");
}, 1));

test("a broken toolsRecent setting counts as empty", setup(async (w) => {
  const id = w.photo("a.jpg");
  w.library.setSetting("toolsRecent", "{not json");
  await w.prep.open(id);
  assert.deepEqual(JSON.parse(w.library.setting("toolsRecent")!), [id]);
}));

test("changeData returns the bytes and size; an unknown name or photo is refused", setup(async (w) => {
  const id = w.photo("a.jpg");
  const folder = join(w.cacheDir, id, "retouch");
  mkdirSync(folder, { recursive: true });
  const bytes = Buffer.from(Array.from({ length: 2 * 3 * 3 * 2 }, (_, i) => i));
  writeFileSync(join(folder, "change-even.f16"), bytes);
  writeFileSync(join(folder, "change-even.json"), JSON.stringify({ key: "k", width: 2, height: 3, channels: 3 }));
  const got = await w.prep.changeData(id, "even");
  assert.deepEqual([got.width, got.height, got.channels], [2, 3, 3]);
  assert.ok(got.data instanceof ArrayBuffer);
  assert.deepEqual(Buffer.from(got.data), bytes);
  writeFileSync(join(folder, "change-even.f16"), bytes.subarray(0, 10));
  await assert.rejects(w.prep.changeData(id, "even"), { code: "failed", message: FAILED });
  await assert.rejects(w.prep.changeData(id, "volume"), { message: FAILED });
  await assert.rejects(w.prep.changeData(id, "../x" as ChangeName), { code: "invalid" });
  await assert.rejects(w.prep.changeData("00000000-0000-4000-8000-000000000000", "even"), { code: "invalid" });
}));

test("jpegSize reads the width and height of a baseline and a progressive JPEG", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ur-jpeg-"));
  try {
    writeFileSync(join(dir, "a.jpg"), jpeg(1234, 567));
    writeFileSync(join(dir, "b.jpg"), jpeg(300, 4000, true));
    assert.deepEqual(await jpegSize(join(dir, "a.jpg")), { width: 1234, height: 567 });
    assert.deepEqual(await jpegSize(join(dir, "b.jpg")), { width: 300, height: 4000 });
    writeFileSync(join(dir, "c.jpg"), Buffer.from("not a jpeg"));
    await assert.rejects(jpegSize(join(dir, "c.jpg")), RetouchError);
    writeFileSync(join(dir, "d.jpg"), jpeg(5, 5).subarray(0, 12));
    await assert.rejects(jpegSize(join(dir, "d.jpg")), RetouchError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("settings changed while a photo opens are followed: a tool turned on is prepared, one turned off is not", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true });
  const base = settingsOf(w, id);
  const next = structuredClone(base);
  next.heal.on = false;
  next.skinTone.on = true;
  const opening = w.prep.open(id); // the size is not read yet
  w.prep.settingsChanged(id, base, next);
  assert.equal(w.prep.state()!.tools.heal.state, "off");
  assert.equal(w.prep.state()!.tools.skinTone.state, "preparing");
  await opening;
  assert.deepEqual(w.engine.calls.map((c) => c.cmd + ":" + (c.args.tool ?? "")), ["faces:", "prepare:skinTone"]);
  const s = w.prep.state()!;
  assert.equal(s.tools.heal.state, "off");
  assert.equal(s.tools.skinTone.state, "preparing");
}));

test("a photo still being read waits; once it is read its tools are prepared", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true });
  w.library.updatePhoto(id, { status: "reading" });
  await w.prep.open(id);
  assert.equal(w.engine.calls.length, 0);
  assert.equal(w.prep.state()!.tools.heal.state, "preparing");
  w.prep.photoChanged(id); // nothing new yet
  await flush();
  assert.equal(w.engine.calls.length, 0);
  w.library.updatePhoto(id, { status: "ready", sha256: "a".repeat(64) });
  w.prep.photoChanged(id);
  await until("the prepare", () => w.engine.of("prepare").length > 0);
  assert.deepEqual(w.engine.calls.map((c) => c.cmd + ":" + (c.args.tool ?? "")), ["faces:", "prepare:heal"]);
  assert.equal(w.prep.state()!.tools.heal.state, "preparing");
}));

test("a photo that could not be read fails its tools, with Try again, instead of waiting", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true });
  w.library.updatePhoto(id, { status: "reading" });
  await w.prep.open(id);
  assert.equal(w.prep.state()!.tools.heal.state, "preparing");
  // The importer leaves an unreadable photo `reading`, with its message, for its next check.
  w.library.updatePhoto(id, { message: "This photo couldn’t be read." });
  w.prep.photoChanged(id);
  await until("the tool to fail", () => w.prep.state()!.tools.heal.state === "failed");
  assert.equal(w.engine.calls.length, 0);
}));

test("a relinked photo is prepared again from its new file", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true });
  w.library.updatePhoto(id, { sha256: "a".repeat(64) });
  await w.prep.open(id);
  w.engine.of("prepare", "heal")[0]!.resolve(ready("heal"));
  await flush();
  assert.equal(w.prep.state()!.tools.heal.state, "ready");
  const moved = join(w.dir, "moved.jpg");
  writeFileSync(moved, "x");
  w.library.updatePhoto(id, { path: moved, name: "moved.jpg" });
  w.prep.photoChanged(id);
  await until("the second prepare", () => w.engine.of("prepare", "heal").length === 2);
  const again = w.engine.of("prepare", "heal");
  assert.equal(again.length, 2);
  assert.equal(again[1]!.args.source, moved);
  assert.equal(w.engine.of("faces").at(-1)!.args.source, moved);
}));

test("a new screen copy of the same size: the tools are prepared again and never reuse a stamp", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, volume: true });
  w.library.updatePhoto(id, { sha256: "a".repeat(64) });
  await w.prep.open(id);
  w.engine.of("prepare", "heal")[0]!.resolve(ready("heal"));
  w.engine.of("prepare", "volume")[0]!.resolve(ready("volume"));
  await flush();
  const first = w.prep.state()!;
  const stamps = new Set([first.tools.heal.stamp, first.tools.volume.stamp]);
  w.prep.photoChanged(id); // the same row: nothing to do
  await flush();
  assert.equal(w.engine.of("prepare").length, 2);
  w.library.updatePhoto(id, { sha256: "b".repeat(64) });
  const before = w.changes.length;
  w.prep.photoChanged(id);
  // At once, before anything is read: the old changes are never shown on the new screen copy.
  const now = w.prep.state()!;
  assert.equal(now.tools.heal.state, "preparing");
  assert.deepEqual(now.tools.heal.changes, []);
  assert.deepEqual(now.tools.volume.changes, []);
  assert.ok(w.changes.length > before);
  await until("the second prepares", () => w.engine.of("prepare").length === 4);
  w.engine.of("prepare", "heal")[1]!.resolve(ready("heal"));
  w.engine.of("prepare", "volume")[1]!.resolve(ready("volume"));
  await flush();
  const second = w.prep.state()!;
  assert.equal(second.tools.heal.state, "ready");
  assert.equal(stamps.has(second.tools.heal.stamp), false);
  assert.equal(stamps.has(second.tools.volume.stamp), false);
  // Another photo's change is not this one's.
  w.prep.photoChanged(w.photo("z.jpg"));
  await flush();
  assert.equal(w.engine.of("prepare", "heal").length, 2);
}));

test("Try again reads the screen copy again when it could not be read", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true });
  const screen = join(w.cacheDir, id, "screen.jpg");
  writeFileSync(screen, "not a jpeg");
  await w.prep.open(id);
  assert.equal(w.prep.state()!.tools.heal.state, "failed");
  assert.equal(w.engine.calls.length, 0);
  writeFileSync(screen, jpeg(W, H));
  w.prep.retry(id, "heal");
  await until("the prepare", () => w.engine.of("prepare", "heal").length === 1);
  assert.equal(w.prep.state()!.tools.heal.state, "preparing");
}));

test("turning a tool on reads the screen copy again when it could not be read", setup(async (w) => {
  const id = w.photo("a.jpg");
  const screen = join(w.cacheDir, id, "screen.jpg");
  writeFileSync(screen, "not a jpeg");
  await w.prep.open(id);
  writeFileSync(screen, jpeg(W, H));
  const base = settingsOf(w, id);
  const next = structuredClone(base);
  next.heal.on = true;
  next.skinTone.on = true;
  w.library.setRetouch(id, next);
  w.prep.settingsChanged(id, base, next);
  await until("the prepares", () => w.engine.of("prepare").length === 2);
  await flush();
  assert.deepEqual(w.engine.calls.map((c) => c.cmd + ":" + (c.args.tool ?? "")), ["faces:", "prepare:heal", "prepare:skinTone"]);
}));

test("a change picture that can't be read fails its tool once, with Try again", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, volume: true });
  await w.prep.open(id);
  w.engine.of("prepare", "heal")[0]!.resolve(ready("heal"));
  await flush();
  const folder = join(w.cacheDir, id, "retouch");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "change-even.json"), JSON.stringify({ key: "k", width: W, height: H, channels: 3 }));
  writeFileSync(join(folder, "change-even.f16"), Buffer.alloc(10));
  const before = w.changes.length;
  await assert.rejects(w.prep.changeData(id, "even"), { code: "failed", message: FAILED });
  let s = w.prep.state()!;
  assert.equal(s.tools.heal.state, "failed");
  assert.equal(s.tools.heal.message, FAILED);
  assert.deepEqual(s.tools.heal.changes, []);
  assert.ok(w.changes.length > before);
  // A tool that is not ready (volume is preparing) is left alone.
  await assert.rejects(w.prep.changeData(id, "volume"), { message: FAILED });
  s = w.prep.state()!;
  assert.equal(s.tools.volume.state, "preparing");
  w.prep.retry(id, "heal");
  assert.equal(w.engine.of("prepare", "heal").length, 2);
}));

test("while volume prepares a new framing, its last changes stay", setup(async (w) => {
  const id = w.photo("a.jpg", { volume: true });
  await w.prep.open(id);
  w.engine.of("prepare", "volume")[0]!.resolve(ready("volume", { facts: { framing: "portrait" } }));
  await flush();
  const done = w.prep.state()!.tools.volume;
  assert.equal(done.state, "ready");
  const before = settingsOf(w, id);
  const after = structuredClone(before);
  after.volume.framing = "full";
  w.prep.settingsChanged(id, before, after);
  const preparing = w.prep.state()!.tools.volume;
  assert.equal(preparing.state, "preparing");
  assert.deepEqual(preparing.changes, done.changes);
  assert.equal(preparing.stamp, done.stamp);
  w.engine.of("prepare", "volume")[1]!.resolve(ready("volume", { facts: { framing: "full" } }));
  await flush();
  const again = w.prep.state()!.tools.volume;
  assert.equal(again.state, "ready");
  assert.ok(again.stamp > done.stamp);
}));

// ------------------------------------------------------------ hand heals, Fabric and no face (piece 2)

test("open asks for the hand heals and Fabric's marks after the tools, with the screen copy's size", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, fabric: true }, (s) => { s.heal.hand = B; s.fabric.marks = M1; });
  await w.prep.open(id);
  assert.deepEqual(w.engine.calls.map((c) => c.cmd + ":" + (c.args.tool ?? "")), ["faces:", "prepare:heal", "prepare:fabric", "hand:"]);
  const hand = w.engine.of("hand")[0]!;
  assert.deepEqual(hand.args, { source: join(w.dir, "a.jpg"), cacheDir: join(w.cacheDir, id), size: [W, H], spots: B });
  const fabric = w.engine.of("prepare", "fabric")[0]!;
  assert.deepEqual(fabric.args, { source: join(w.dir, "a.jpg"), cacheDir: join(w.cacheDir, id), size: [W, H], tool: "fabric", marks: M1 });
  for (const c of [hand, fabric]) {
    assert.equal(c.options?.priority, "now");
    assert.equal(c.options?.dropOnly, true);
    assert.ok(c.options?.signal);
  }
  let s = w.prep.state()!;
  assert.deepEqual(s.hand, { state: "preparing", message: HEALING, changes: [], facts: {}, stamp: 0 });
  assert.equal(s.tools.fabric.state, "preparing");
  assert.equal(s.tools.fabric.message, "Preparing…");
  hand.resolve(handReady(2));
  fabric.resolve(fabricReady(1));
  await flush();
  s = w.prep.state()!;
  assert.equal(s.hand.state, "ready");
  assert.equal(s.hand.message, null);
  assert.deepEqual(s.hand.changes, [{ name: "hand", width: W, height: H, channels: 4 }]);
  assert.deepEqual(s.hand.facts, { spots: 2 });
  assert.ok(s.hand.stamp > 0);
  assert.equal(s.tools.fabric.state, "ready");
  assert.equal(s.tools.fabric.message, null);
  assert.deepEqual(s.tools.fabric.changes, [{ name: "fabric", width: W, height: H, channels: 4 }]);
  assert.deepEqual(s.tools.fabric.facts, { marks: 1 });
  assert.notEqual(s.tools.fabric.stamp, s.hand.stamp);
  assert.equal(s.tools.heal.state, "preparing"); // the automatic heals are apart from the hand heals
}));

test("quick clicks: only the newest list's heal is ever ready; older replies are ignored (Review Focus 1)", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true });
  await openReady(w, id);
  edit(w, id, (s) => { s.heal.hand = A; });
  const a = w.engine.of("hand")[0]!;
  a.args.__running = true; // the engine has started on A
  assert.deepEqual(a.args.spots, A);
  edit(w, id, (s) => { s.heal.hand = B; });
  const b = w.engine.of("hand")[1]!;
  assert.deepEqual(b.args.spots, B);
  assert.equal(a.options!.signal!.aborted, true);
  b.args.__running = true; // and on B: its reply will come, slower than C's
  edit(w, id, (s) => { s.heal.hand = C; });
  const c = w.engine.of("hand")[2]!;
  assert.deepEqual(c.args.spots, C);
  assert.equal(b.options!.signal!.aborted, true);
  assert.equal(c.options!.signal!.aborted, false);
  assert.equal(w.prep.state()!.hand.state, "preparing");
  assert.equal(w.prep.state()!.hand.message, HEALING);
  w.seen.length = 0;
  const told = w.changes.length;
  a.resolve(handReady(1));
  await flush();
  assert.equal(w.changes.length, told); // A's reply is ignored
  assert.equal(w.prep.state()!.hand.state, "preparing");
  c.resolve(handReady(3));
  await flush();
  const done = w.prep.state()!.hand;
  assert.equal(done.state, "ready");
  assert.deepEqual(done.facts, { spots: 3 });
  const after = w.changes.length;
  b.resolve(handReady(2));
  await flush();
  assert.equal(w.changes.length, after); // B's slower reply is ignored too
  assert.deepEqual(w.prep.state()!.hand, done);
  const readies = w.seen.filter((s) => s.hand.state === "ready");
  assert.ok(readies.length > 0);
  for (const s of readies) assert.deepEqual(s.hand.facts, { spots: 3 });
  assert.equal(w.engine.of("hand").length, 3);
}));

test("a newer list replaces the queued one; a list equal by value asks nothing", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true }, (s) => { s.heal.hand = A; });
  await openReady(w, id);
  const a = w.engine.of("hand")[0]!;
  a.args.__running = true;
  edit(w, id, (s) => { s.heal.hand = B; }); // B waits behind A
  const b = w.engine.of("hand")[1]!;
  edit(w, id, (s) => { s.heal.hand = C; }); // C takes B's place
  assert.equal(b.options!.dropOnly, true);
  assert.equal(b.options!.signal!.aborted, true); // B, still waiting, is dropped (the engine removes it)
  await flush();
  assert.equal(w.prep.state()!.hand.state, "preparing"); // its cancellation fails nothing
  assert.deepEqual(w.engine.of("hand").map((c) => c.args.spots), [A, B, C]);
  // The same list again, a new array of equal circles, and a change of something else: nothing new is asked.
  const asked = w.engine.of("hand").length;
  edit(w, id, (s) => { s.heal.hand = C.map((circle) => [...circle] as Circle); s.heal.amount = 50; s.heal.sensitivity = 20; });
  assert.equal(w.engine.of("hand").length, asked);
  a.resolve(handReady(1));
  w.engine.of("hand").at(-1)!.resolve(handReady(3));
  await flush();
  assert.deepEqual(w.prep.state()!.hand.facts, { spots: 3 });
}));

test("Undo back to list B after C is ready: preparing with C's picture kept, then B's change", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true }, (s) => { s.heal.hand = B; });
  await openReady(w, id);
  w.engine.of("hand")[0]!.resolve(handReady(2));
  await flush();
  edit(w, id, (s) => { s.heal.hand = C; });
  w.engine.of("hand")[1]!.resolve(handReady(3));
  await flush();
  const shownC = w.prep.state()!.hand;
  assert.equal(shownC.state, "ready");
  edit(w, id, (s) => { s.heal.hand = B; }); // Undo
  const undoing = w.engine.of("hand")[2]!;
  assert.deepEqual(undoing.args.spots, B);
  const waiting = w.prep.state()!.hand;
  assert.equal(waiting.state, "preparing");
  assert.equal(waiting.message, HEALING);
  assert.deepEqual(waiting.changes, shownC.changes); // the last picture stays on screen meanwhile
  assert.equal(waiting.stamp, shownC.stamp);
  undoing.resolve(handReady(2));
  await flush();
  const shownB = w.prep.state()!.hand;
  assert.equal(shownB.state, "ready");
  assert.deepEqual(shownB.facts, { spots: 2 });
  assert.ok(shownB.stamp > shownC.stamp);
}));

test("hand heals ask only while Heal is on with spots; Amount 0 still asks; off drops the request", setup(async (w) => {
  const id = w.photo("a.jpg", {}, (s) => { s.heal.hand = A; });
  await openReady(w, id);
  assert.equal(w.engine.of("hand").length, 0); // Heal is off: its spots wait
  assert.equal(w.prep.state()!.hand.state, "off");
  edit(w, id, (s) => { s.heal.hand = []; s.heal.on = true; s.heal.amount = 0; });
  assert.equal(w.engine.of("hand").length, 0); // Heal on with no spots asks nothing
  assert.equal(w.engine.of("prepare", "heal").length, 1);
  assert.deepEqual(w.prep.state()!.hand, { state: "off", message: null, changes: [], facts: {}, stamp: 0 });
  edit(w, id, (s) => { s.heal.hand = A; }); // Amount 0: the picture is still made, so the slider stays instant
  assert.equal(w.engine.of("hand").length, 1);
  w.engine.of("hand")[0]!.resolve(handReady(1));
  await flush();
  const shown = w.prep.state()!.hand;
  assert.equal(shown.state, "ready");
  edit(w, id, (s) => { s.heal.hand = B; });
  const running = w.engine.of("hand")[1]!;
  running.args.__running = true;
  edit(w, id, (s) => { s.heal.on = false; }); // off with the spots kept
  assert.equal(running.options!.signal!.aborted, true);
  const off = w.prep.state()!.hand;
  assert.equal(off.state, "off");
  assert.deepEqual(off.changes, []);
  assert.ok(off.stamp > shown.stamp);
  running.resolve(handReady(2));
  await flush();
  assert.equal(w.prep.state()!.hand.state, "off");
  edit(w, id, (s) => { s.heal.on = true; }); // on again: the kept spots are healed again
  assert.deepEqual(w.engine.of("hand")[2]!.args.spots, B);
  assert.equal(w.prep.state()!.hand.state, "preparing");
  edit(w, id, (s) => { s.heal.hand = []; }); // ✕ removes them all
  assert.equal(w.engine.of("hand")[2]!.options!.signal!.aborted, true);
  assert.equal(w.prep.state()!.hand.state, "off");
}));

test("no face: Heal is ready with faces 0 and the hand heals still run", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, dodgeBurn: true }, (s) => { s.heal.hand = A; });
  await w.prep.open(id);
  const hand = w.engine.of("hand")[0]!;
  w.engine.of("faces")[0]!.resolve({ faces: 0 });
  await flush();
  let s = w.prep.state()!;
  assert.deepEqual(s.tools.heal, { state: "ready", message: NO_FACE, changes: [], facts: { faces: 0 }, stamp: 0 });
  assert.equal(s.tools.dodgeBurn.state, "none");
  assert.equal(settingsOf(w, id).dodgeBurn.on, false);
  assert.equal(settingsOf(w, id).heal.on, true);
  assert.equal(hand.options!.signal!.aborted, false);
  assert.equal(s.hand.state, "preparing");
  hand.resolve(handReady(1));
  await flush();
  assert.equal(w.prep.state()!.hand.state, "ready");
  // Clicks keep healing; Heal off and on again asks nothing of its own, and keeps saying why.
  edit(w, id, (x) => { x.heal.hand = B; });
  assert.equal(w.engine.of("hand").length, 2);
  edit(w, id, (x) => { x.heal.on = false; });
  s = w.prep.state()!;
  assert.equal(s.tools.heal.state, "ready");
  assert.equal(s.tools.heal.message, NO_FACE);
  assert.equal(s.hand.state, "off");
  const prepares = w.engine.of("prepare", "heal").length;
  edit(w, id, (x) => { x.heal.on = true; });
  assert.equal(w.engine.of("prepare", "heal").length, prepares);
  assert.equal(w.engine.of("hand").length, 3);
  s = w.prep.state()!;
  assert.deepEqual(s.tools.heal.facts, { faces: 0 });
  assert.equal(s.tools.heal.message, NO_FACE);
  assert.equal(settingsOf(w, id).heal.on, true);
  // Skin Tone turned on with no face is as in piece 1.
  edit(w, id, (x) => { x.skinTone.on = true; });
  assert.equal(w.engine.of("prepare", "skinTone").length, 0);
  assert.equal(w.prep.state()!.tools.skinTone.state, "none");
  assert.equal(settingsOf(w, id).skinTone.on, false);
}));

test("Fabric with marks prepares; changed marks prepare again; no marks asks nothing; never no face", setup(async (w) => {
  const id = w.photo("a.jpg", { fabric: true });
  await w.prep.open(id);
  assert.equal(w.engine.of("prepare", "fabric").length, 0); // on with no marks: nothing to ask
  assert.deepEqual(w.prep.state()!.tools.fabric, { state: "ready", message: MARK_CLOTHES, changes: [], facts: {}, stamp: 0 });
  w.engine.of("faces")[0]!.resolve({ faces: 0 });
  await flush();
  assert.equal(w.prep.state()!.tools.fabric.state, "ready"); // no face is not Fabric's business
  edit(w, id, (s) => { s.fabric.marks = M1; });
  const first = w.engine.of("prepare", "fabric")[0]!;
  assert.deepEqual(first.args.marks, M1);
  assert.equal(w.prep.state()!.tools.fabric.state, "preparing");
  first.args.__running = true;
  edit(w, id, (s) => { s.fabric.marks = M2; });
  const second = w.engine.of("prepare", "fabric")[1]!;
  assert.deepEqual(second.args.marks, M2);
  assert.equal(first.options!.signal!.aborted, true);
  second.resolve(fabricReady(2));
  first.resolve(fabricReady(1)); // the older list's reply comes last and is ignored
  await flush();
  let fabric = w.prep.state()!.tools.fabric;
  assert.equal(fabric.state, "ready");
  assert.equal(fabric.message, null);
  assert.deepEqual(fabric.facts, { marks: 2 });
  // The same marks by value, or another slider, ask nothing.
  edit(w, id, (s) => { s.fabric.marks = M2.map((m) => [...m] as Circle); s.fabric.creases = 10; s.fabric.amount = 0; });
  assert.equal(w.engine.of("prepare", "fabric").length, 2);
  // Off and on again prepares the kept marks again.
  edit(w, id, (s) => { s.fabric.on = false; });
  assert.equal(w.prep.state()!.tools.fabric.state, "off");
  edit(w, id, (s) => { s.fabric.on = true; });
  assert.deepEqual(w.engine.of("prepare", "fabric")[2]!.args.marks, M2);
  w.engine.of("prepare", "fabric")[2]!.resolve(fabricReady(2));
  await flush();
  const shown = w.prep.state()!.tools.fabric;
  // ✕: no marks, nothing asked, the picture cleared.
  edit(w, id, (s) => { s.fabric.marks = []; });
  assert.equal(w.engine.of("prepare", "fabric").length, 3);
  fabric = w.prep.state()!.tools.fabric;
  assert.equal(fabric.state, "ready");
  assert.equal(fabric.message, MARK_CLOTHES);
  assert.deepEqual(fabric.changes, []);
  assert.ok(fabric.stamp > shown.stamp);
  assert.equal(settingsOf(w, id).fabric.on, true);
  for (const s of w.seen) assert.notEqual(s.tools.fabric.message, NO_FACE);
}));

test("switching photos drops the queued hand and Fabric requests; their late replies are ignored", setup(async (w) => {
  const a = w.photo("a.jpg", { heal: true, fabric: true }, (s) => { s.heal.hand = A; s.fabric.marks = M1; });
  const b = w.photo("b.jpg", { heal: true, fabric: true }, (s) => { s.heal.hand = B; });
  await w.prep.open(a);
  const hand = w.engine.of("hand")[0]!;
  const fabric = w.engine.of("prepare", "fabric")[0]!;
  hand.args.__running = true; // one already running finishes, but no one listens
  await w.prep.open(b);
  assert.equal(hand.options!.signal!.aborted, true);
  assert.equal(fabric.options!.signal!.aborted, true);
  hand.resolve(handReady(1));
  fabric.resolve(fabricReady(1));
  await flush();
  const s = w.prep.state()!;
  assert.equal(s.photoId, b);
  assert.equal(s.hand.state, "preparing");
  assert.deepEqual(s.hand.changes, []);
  assert.deepEqual(w.engine.of("hand")[1]!.args.spots, B);
  assert.equal(s.tools.fabric.state, "ready"); // b has no marks
  assert.deepEqual(s.tools.fabric.changes, []);
  assert.equal(w.engine.of("prepare", "fabric").length, 1);
}));

test("a failed hand heal is tried again by Heal's Try again; a failed Fabric by its own", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, fabric: true }, (s) => { s.heal.hand = A; s.fabric.marks = M1; });
  await openReady(w, id);
  w.engine.of("hand")[0]!.reject(new RetouchError("failed", "boom"));
  w.engine.of("prepare", "fabric")[0]!.reject(new RetouchError("failed", "boom"));
  await flush();
  let s = w.prep.state()!;
  assert.deepEqual(s.hand, { state: "failed", message: FAILED, changes: [], facts: {}, stamp: 0 });
  assert.equal(s.tools.fabric.state, "failed");
  assert.equal(s.tools.fabric.message, FAILED);
  assert.equal(s.tools.heal.state, "ready"); // the automatic heals are not touched
  const heals = w.engine.of("prepare", "heal").length;
  w.prep.retry(id, "heal");
  assert.equal(w.engine.of("hand").length, 2);
  assert.deepEqual(w.engine.of("hand")[1]!.args.spots, A);
  assert.equal(w.engine.of("prepare", "heal").length, heals); // Heal itself was ready: not asked again
  assert.equal(w.prep.state()!.hand.state, "preparing");
  assert.equal(w.prep.state()!.hand.message, HEALING);
  w.prep.retry(id, "fabric");
  assert.equal(w.engine.of("prepare", "fabric").length, 2);
  assert.deepEqual(w.engine.of("prepare", "fabric")[1]!.args.marks, M1);
  w.engine.of("hand")[1]!.resolve(handReady(1));
  w.engine.of("prepare", "fabric")[1]!.resolve(fabricReady(1));
  await flush();
  s = w.prep.state()!;
  assert.equal(s.hand.state, "ready");
  assert.equal(s.tools.fabric.state, "ready");
  // Try again when nothing failed asks nothing.
  w.prep.retry(id, "heal");
  w.prep.retry(id, "fabric");
  assert.equal(w.engine.of("hand").length, 2);
  assert.equal(w.engine.of("prepare", "fabric").length, 2);
  // A new click after a failure asks for the new list.
  w.engine.calls.length = 0;
  edit(w, id, (x) => { x.heal.hand = B; });
  w.engine.of("hand")[0]!.reject(new RetouchError("failed", "boom"));
  await flush();
  assert.equal(w.prep.state()!.hand.state, "failed");
  edit(w, id, (x) => { x.heal.hand = C; });
  assert.deepEqual(w.engine.of("hand")[1]!.args.spots, C);
  assert.equal(w.prep.state()!.hand.state, "preparing");
}));

test("a hand or Fabric reply that isn't its one 4-channel picture at the screen copy's size fails", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, fabric: true }, (s) => { s.heal.hand = A; s.fabric.marks = M1; });
  await openReady(w, id);
  // Wrong size, then wrong channels (each tried once more, as piece 1's changes are), then failed.
  w.engine.of("hand")[0]!.resolve(handReady(1, W + 1, H));
  w.engine.of("prepare", "fabric")[0]!.resolve(fabricReady(1, W, H + 1));
  await flush();
  assert.equal(w.engine.of("hand").length, 2);
  assert.equal(w.engine.of("prepare", "fabric").length, 2);
  assert.equal(w.prep.state()!.hand.state, "preparing");
  w.engine.of("hand")[1]!.resolve({ state: "ready", changes: [{ ...info("hand"), channels: 3 }], facts: { spots: 1 } });
  w.engine.of("prepare", "fabric")[1]!.resolve({ ...fabricReady(1), changes: [info("heal")] });
  await flush();
  let s = w.prep.state()!;
  assert.equal(s.hand.state, "failed");
  assert.equal(s.hand.message, FAILED);
  assert.equal(s.tools.fabric.state, "failed");
  assert.equal(s.tools.fabric.message, FAILED);
  // "none" for a list that isn't empty, and nothing at all, fail too; Fabric is never no face.
  w.prep.retry(id, "heal");
  w.prep.retry(id, "fabric");
  w.engine.of("hand")[2]!.resolve({ state: "none", code: "no_spots", message: "No spots found." });
  w.engine.of("prepare", "fabric")[2]!.resolve({ tool: "fabric", state: "none", code: "no_face_found", message: NO_FACE });
  await flush();
  s = w.prep.state()!;
  assert.equal(s.hand.state, "failed");
  assert.equal(s.tools.fabric.state, "failed");
  assert.equal(s.tools.fabric.message, FAILED);
  assert.equal(settingsOf(w, id).fabric.on, true);
  w.prep.retry(id, "heal");
  w.engine.of("hand")[3]!.resolve(null);
  await flush();
  assert.equal(w.prep.state()!.hand.state, "failed");
}));

test("a hand picture that can't be read fails the hand heals, not Heal; Heal's Try again asks again", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true }, (s) => { s.heal.hand = A; });
  await openReady(w, id);
  w.engine.of("hand")[0]!.resolve(handReady(1));
  await flush();
  const folder = join(w.cacheDir, id, "retouch");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "change-hand.json"), JSON.stringify({ key: "k", width: W, height: H, channels: 4 }));
  writeFileSync(join(folder, "change-hand.f16"), Buffer.alloc(10));
  await assert.rejects(w.prep.changeData(id, "hand"), { code: "failed", message: FAILED });
  const s = w.prep.state()!;
  assert.equal(s.hand.state, "failed");
  assert.deepEqual(s.hand.changes, []);
  assert.equal(s.tools.heal.state, "ready");
  w.prep.retry(id, "heal");
  assert.equal(w.engine.of("hand").length, 2);
  assert.equal(w.engine.of("prepare", "heal").length, 1);
}));

test("toolChange serves the hand and Fabric pictures", setup(async (w) => {
  const id = w.photo("a.jpg");
  const folder = join(w.cacheDir, id, "retouch");
  mkdirSync(folder, { recursive: true });
  const bytes = Buffer.from(Array.from({ length: 2 * 3 * 4 * 2 }, (_, i) => i));
  for (const name of ["hand", "fabric"] as const) {
    writeFileSync(join(folder, `change-${name}.f16`), bytes);
    writeFileSync(join(folder, `change-${name}.json`), JSON.stringify({ key: "k", width: 2, height: 3, channels: 4 }));
    const got = await w.prep.changeData(id, name);
    assert.deepEqual([got.width, got.height, got.channels], [2, 3, 4]);
    assert.deepEqual(Buffer.from(got.data), bytes);
  }
}));

test("a photo read late, or relinked, heals its spots and prepares Fabric again; Try again still works", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, fabric: true }, (s) => { s.heal.hand = A; s.fabric.marks = M1; });
  w.library.updatePhoto(id, { status: "reading" });
  await w.prep.open(id);
  assert.equal(w.engine.calls.length, 0);
  let s = w.prep.state()!;
  assert.equal(s.hand.state, "preparing");
  assert.equal(s.hand.message, HEALING);
  assert.equal(s.tools.fabric.state, "preparing");
  // A click while the photo is still read: the newest list is asked once it is read.
  edit(w, id, (x) => { x.heal.hand = B; });
  assert.equal(w.engine.calls.length, 0);
  w.library.updatePhoto(id, { status: "ready", sha256: "a".repeat(64) });
  w.prep.photoChanged(id);
  await until("the hand heal", () => w.engine.of("hand").length === 1);
  assert.deepEqual(w.engine.of("hand")[0]!.args.spots, B);
  assert.equal(w.engine.of("prepare", "fabric").length, 1);
  w.engine.of("hand")[0]!.reject(new RetouchError("failed", "boom"));
  await flush();
  assert.equal(w.prep.state()!.hand.state, "failed");
  w.prep.retry(id, "heal");
  assert.equal(w.engine.of("hand").length, 2);
  w.engine.of("hand")[1]!.resolve(handReady(2));
  w.engine.of("prepare", "fabric")[0]!.resolve(fabricReady(1));
  await flush();
  s = w.prep.state()!;
  assert.equal(s.hand.state, "ready");
  assert.equal(s.tools.fabric.state, "ready");
  // Relinked: both are asked again from the new file, and the old pictures are not shown meanwhile.
  const moved = join(w.dir, "moved.jpg");
  writeFileSync(moved, "x");
  w.library.updatePhoto(id, { path: moved, name: "moved.jpg" });
  w.prep.photoChanged(id);
  s = w.prep.state()!;
  assert.deepEqual(s.hand.changes, []);
  assert.deepEqual(s.tools.fabric.changes, []);
  await until("the hand heal again", () => w.engine.of("hand").length === 3);
  assert.equal(w.engine.of("hand")[2]!.args.source, moved);
  assert.equal(w.engine.of("prepare", "fabric").at(-1)!.args.source, moved);
  w.engine.of("hand")[2]!.reject(new RetouchError("failed", "boom"));
  await flush();
  w.prep.retry(id, "heal");
  assert.equal(w.engine.of("hand").length, 4);
}));

test("a screen copy that can't be read fails the hand heals and Fabric; Try again reads it again", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true, fabric: true }, (s) => { s.heal.hand = A; s.fabric.marks = M1; });
  const screen = join(w.cacheDir, id, "screen.jpg");
  writeFileSync(screen, "not a jpeg");
  await w.prep.open(id);
  const s = w.prep.state()!;
  assert.equal(s.hand.state, "failed");
  assert.equal(s.tools.fabric.state, "failed");
  assert.equal(w.engine.calls.length, 0);
  writeFileSync(screen, jpeg(W, H));
  w.prep.retry(id, "fabric");
  await until("the hand heal", () => w.engine.of("hand").length === 1);
  assert.equal(w.engine.of("prepare", "fabric").length, 1);
  assert.equal(w.prep.state()!.hand.state, "preparing");
}));

test("Heal's Try again asks again for both its heals and its hand spots when both failed", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true }, (s) => { s.heal.hand = A; });
  await w.prep.open(id);
  w.engine.of("faces")[0]!.resolve({ faces: 1 });
  w.engine.of("prepare", "heal")[0]!.reject(new RetouchError("failed", "boom"));
  w.engine.of("hand")[0]!.reject(new RetouchError("failed", "boom"));
  await flush();
  assert.equal(w.prep.state()!.tools.heal.state, "failed");
  assert.equal(w.prep.state()!.hand.state, "failed");
  w.prep.retry(id, "heal");
  assert.equal(w.engine.of("prepare", "heal").length, 2);
  assert.equal(w.engine.of("hand").length, 2);
  const s = w.prep.state()!;
  assert.equal(s.tools.heal.message, "Preparing…");
  assert.equal(s.hand.message, HEALING);
}));

test("a screen copy that can't be read leaves Fabric with no marks saying so, and spots of a Heal that is off alone", setup(async (w) => {
  const id = w.photo("a.jpg", { fabric: true }, (s) => { s.heal.hand = A; });
  writeFileSync(join(w.cacheDir, id, "screen.jpg"), "not a jpeg");
  await w.prep.open(id);
  const s = w.prep.state()!;
  assert.equal(s.tools.fabric.state, "ready");
  assert.equal(s.tools.fabric.message, MARK_CLOTHES);
  assert.equal(s.hand.state, "off");
  assert.equal(w.engine.calls.length, 0);
}));

// ------------------------------------------------------------ review round 1

test("a failed hand heal, or a wrong reply, keeps the last good picture; Try again then shows the new list's change", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true }, (s) => { s.heal.hand = A; });
  await openReady(w, id);
  w.engine.of("hand")[0]!.resolve(handReady(1));
  await flush();
  const good = w.prep.state()!.hand;
  assert.equal(good.state, "ready");
  edit(w, id, (s) => { s.heal.hand = B; });
  w.engine.of("hand")[1]!.reject(new RetouchError("failed", "boom"));
  await flush();
  assert.deepEqual(w.prep.state()!.hand, { ...good, state: "failed", message: FAILED }); // same changes, facts and stamp
  w.prep.retry(id, "heal");
  const again = w.engine.of("hand")[2]!;
  assert.deepEqual(again.args.spots, B);
  let s = w.prep.state()!.hand;
  assert.equal(s.state, "preparing");
  assert.deepEqual(s.changes, good.changes);
  assert.equal(s.stamp, good.stamp);
  again.resolve(handReady(2));
  await flush();
  s = w.prep.state()!.hand;
  assert.equal(s.state, "ready");
  assert.deepEqual(s.facts, { spots: 2 });
  assert.ok(s.stamp > good.stamp);
  // A wrong reply (asked once more, wrong again) keeps the last good picture too.
  const shown = s;
  edit(w, id, (x) => { x.heal.hand = C; });
  w.engine.of("hand")[3]!.resolve(handReady(3, W + 1, H));
  await flush();
  w.engine.of("hand")[4]!.resolve(handReady(3, W, H + 1));
  await flush();
  assert.deepEqual(w.prep.state()!.hand, { ...shown, state: "failed", message: FAILED });
  // A new click after the failure: preparing with the kept picture, then the newest list's change.
  edit(w, id, (x) => { x.heal.hand = A; });
  assert.equal(w.prep.state()!.hand.stamp, shown.stamp);
  w.engine.of("hand")[5]!.resolve(handReady(1));
  await flush();
  assert.deepEqual(w.prep.state()!.hand.facts, { spots: 1 });
}));

test("a failed Fabric keeps its last good picture; Try again then shows the new marks' change; piece 1's tools still clear", setup(async (w) => {
  const id = w.photo("a.jpg", { fabric: true, volume: true }, (s) => { s.fabric.marks = M1; });
  await openReady(w, id);
  w.engine.of("prepare", "fabric")[0]!.resolve(fabricReady(1));
  await flush();
  const good = w.prep.state()!.tools.fabric;
  assert.equal(good.state, "ready");
  edit(w, id, (s) => { s.fabric.marks = M2; });
  w.engine.of("prepare", "fabric")[1]!.reject(new RetouchError("failed", "boom"));
  await flush();
  assert.deepEqual(w.prep.state()!.tools.fabric, { ...good, state: "failed", message: FAILED });
  w.prep.retry(id, "fabric");
  const again = w.engine.of("prepare", "fabric")[2]!;
  assert.deepEqual(again.args.marks, M2);
  assert.equal(w.prep.state()!.tools.fabric.stamp, good.stamp);
  again.resolve(fabricReady(2));
  await flush();
  const shown = w.prep.state()!.tools.fabric;
  assert.equal(shown.state, "ready");
  assert.deepEqual(shown.facts, { marks: 2 });
  assert.ok(shown.stamp > good.stamp);
  // A wrong reply ("none" for marks that aren't empty) keeps it too.
  edit(w, id, (s) => { s.fabric.marks = M1; });
  w.engine.of("prepare", "fabric")[3]!.resolve({ state: "none", code: "no_marks", message: MARK_CLOTHES });
  await flush();
  assert.deepEqual(w.prep.state()!.tools.fabric, { ...shown, state: "failed", message: FAILED });
  // Portrait Volume (piece 1) keeps piece 1's rule: a failed new framing clears its picture.
  const volume = w.prep.state()!.tools.volume;
  assert.equal(volume.state, "ready");
  edit(w, id, (s) => { s.volume.framing = "full"; });
  w.engine.of("prepare", "volume")[1]!.reject(new RetouchError("failed", "boom"));
  await flush();
  const failedVolume = w.prep.state()!.tools.volume;
  assert.equal(failedVolume.state, "failed");
  assert.deepEqual(failedVolume.changes, []);
  assert.ok(failedVolume.stamp > volume.stamp);
}));

test("Undo while the older list's heal still runs (A → B → A): A's change is ready, never B's (Review Focus 1)", setup(async (w) => {
  const id = w.photo("a.jpg", { heal: true });
  await openReady(w, id);
  w.seen.length = 0;
  // A runs, B waits behind it, Undo goes back to A: B is dropped, A is asked again (the token rule heals A twice).
  edit(w, id, (s) => { s.heal.hand = A; });
  const a1 = w.engine.of("hand")[0]!;
  a1.args.__running = true;
  edit(w, id, (s) => { s.heal.hand = B; });
  const b = w.engine.of("hand")[1]!;
  edit(w, id, (s) => { s.heal.hand = A; });
  assert.equal(b.options!.signal!.aborted, true);
  const a2 = w.engine.of("hand")[2]!;
  assert.deepEqual(a2.args.spots, A);
  a1.resolve(handReady(1)); // the first A request's reply: not the newest request, not heard
  await flush();
  assert.equal(w.prep.state()!.hand.state, "preparing");
  a2.resolve(handReady(1));
  await flush();
  const done = w.prep.state()!.hand;
  assert.equal(done.state, "ready");
  assert.deepEqual(done.facts, { spots: 1 });
  // From A ready: B is clicked and starts running; Undo back to A before B answers. B's late reply is not heard.
  edit(w, id, (s) => { s.heal.hand = B; });
  const b2 = w.engine.of("hand")[3]!;
  b2.args.__running = true;
  edit(w, id, (s) => { s.heal.hand = A; });
  const a3 = w.engine.of("hand")[4]!;
  assert.deepEqual(a3.args.spots, A);
  a3.resolve(handReady(1));
  await flush();
  b2.resolve(handReady(2));
  await flush();
  const end = w.prep.state()!.hand;
  assert.equal(end.state, "ready");
  assert.deepEqual(end.facts, { spots: 1 });
  for (const seen of w.seen) if (seen.hand.state === "ready") assert.deepEqual(seen.hand.facts, { spots: 1 });
}));

/** Makes a photo of the world a RAW photo with this development state (and key, null while it never developed). */
const asRaw = (w: World, id: string, state: RawState, recipeKey: string | null) => {
  w.library.updatePhoto(id, { format: "raw", sha256: "a".repeat(64), bits: 16 });
  w.library.setRaw(id, {
    ...NOTHING_REPORTED, recipe: structuredClone(DEFAULT_RECIPE), recipeKey, camera: { make: "Canon", model: "Canon EOS R6" }, profiles: [], state, message: null,
  });
};

test("a RAW photo whose working copy is not ready waits, and opens when the row says ready", setup(async (w) => {
  const id = w.photo("IMG_1.CR3", { heal: true });
  asRaw(w, id, "developing", null);
  await w.prep.open(id);
  await flush();
  assert.equal(w.engine.of("faces").length, 0);
  assert.equal(w.engine.calls.length, 0);
  assert.equal(w.prep.state()!.tools.heal.state, "preparing");
  w.prep.photoChanged(id); // nothing new yet
  await flush();
  assert.equal(w.engine.calls.length, 0);
  asRaw(w, id, "ready", "0123456789abcdef");
  w.prep.photoChanged(id);
  await until("the faces", () => w.engine.of("faces").length === 1);
  const working = join(w.cacheDir, id, "developed.tif");
  assert.equal(w.engine.of("faces")[0]!.args.source, working);
  await until("the prepare", () => w.engine.of("prepare", "heal").length === 1);
  assert.equal(w.engine.of("prepare", "heal")[0]!.args.source, working);
}));

test("a recipe change reopens the tools", setup(async (w) => {
  const id = w.photo("IMG_1.CR3", { heal: true });
  asRaw(w, id, "ready", "0123456789abcdef");
  await w.prep.open(id);
  const [faces] = w.engine.of("faces");
  const [heal] = w.engine.of("prepare", "heal");
  assert.ok(faces && heal);
  asRaw(w, id, "ready", "fedcba9876543210");
  w.prep.photoChanged(id);
  await until("the faces again", () => w.engine.of("faces").length === 2);
  assert.equal(faces.options?.signal?.aborted, true);
  assert.equal(heal.options?.signal?.aborted, true);
  assert.equal(w.engine.of("faces")[1]!.args.source, join(w.cacheDir, id, "developed.tif"));
}));

test("an eye tool keeps its atlases at their own size and its eyes", setup(async (w) => {
  const id = w.photo("a.jpg", { eyeVessels: true });
  await w.prep.open(id);
  w.engine.of("faces")[0]!.resolve({ faces: 1 });
  w.engine.of("prepare", "eyeVessels")[0]!.resolve(eyesReady("eyeVessels", TWO_EYES));
  await flush();
  const t = w.prep.state()!.tools.eyeVessels;
  assert.equal(t.state, "ready");
  assert.equal(t.message, null);
  assert.equal(t.changes.length, 4);
  assert.deepEqual(t.changes[0], { name: "eyeVessels", width: W, height: H, channels: 3 });
  assert.deepEqual(t.changes[1], { name: "eyesBase", width: 40, height: 24, channels: 3 });
  assert.deepEqual(t.changes[3], { name: "eyesEyeBrilliance", width: 40, height: 24, channels: 3 });
  assert.deepEqual(t.facts, { faces: 1, eyes: TWO_EYES });
  assert.equal(w.engine.of("prepare", "eyeVessels").length, 1);
}));

test("an eye tool’s own change at another size prepares again; a malformed eyes list fails the tool; no open eye says so", setup(async (w) => {
  const id = w.photo("a.jpg", { eyeVessels: true, eyeBrilliance: true });
  await w.prep.open(id);
  w.engine.of("faces")[0]!.resolve({ faces: 1 });
  w.engine.of("prepare", "eyeVessels")[0]!.resolve(eyesReady("eyeVessels", TWO_EYES, W + 1, H));
  w.engine.of("prepare", "eyeBrilliance")[0]!.resolve(eyesReady("eyeBrilliance", [{ face: 0 }]));
  await flush();
  assert.equal(w.engine.of("prepare", "eyeVessels").length, 2);
  assert.equal(w.prep.state()!.tools.eyeVessels.state, "preparing");
  const b = w.prep.state()!.tools.eyeBrilliance;
  assert.equal(b.state, "failed");
  assert.equal(b.message, EYE_WORDS.unreadable);
  assert.equal(b.facts.eyes, undefined);
  w.engine.of("prepare", "eyeVessels")[1]!.resolve(eyesReady("eyeVessels", []));
  await flush();
  const v = w.prep.state()!.tools.eyeVessels;
  assert.equal(v.state, "ready");
  assert.deepEqual(v.facts.eyes, []);
  assert.equal(v.message, EYE_WORDS.noEyes);
  // An atlas with the wrong channel count fails the reply, and is not prepared again.
  const id2 = w.photo("b.jpg", { eyeBrilliance: true });
  await w.prep.open(id2);
  const wrong = eyesReady("eyeBrilliance", TWO_EYES);
  wrong.changes[2] = { ...wrong.changes[2]!, channels: 1 };
  w.engine.of("prepare", "eyeBrilliance").at(-1)!.resolve(wrong);
  await flush();
  assert.equal(w.prep.state()!.tools.eyeBrilliance.state, "failed");
  assert.equal(w.engine.of("prepare", "eyeBrilliance").length, 2); // the first photo's and this one: not asked again
}));

test("the eye tools need a face", setup(async (w) => {
  const id = w.photo("a.jpg", { eyeBrilliance: true });
  await w.prep.open(id);
  w.engine.of("faces")[0]!.resolve({ faces: 0 });
  await flush();
  const t = w.prep.state()!.tools.eyeBrilliance;
  assert.equal(t.state, "none");
  assert.equal(t.message, NO_FACE);
  assert.equal(settingsOf(w, id).eyeBrilliance.on, false);
  assert.equal(w.engine.of("prepare", "eyeBrilliance")[0]!.options!.signal!.aborted, true);
  // Turned on again on the faceless photo, it asks nothing.
  const n = w.engine.of("prepare").length;
  edit(w, id, (s) => { s.eyeBrilliance.on = true; });
  assert.equal(w.engine.of("prepare").length, n);
  assert.equal(w.prep.state()!.tools.eyeBrilliance.state, "none");
}));

/** Writes a broken eyes atlas (its bytes too short) for the photo. */
const brokenAtlas = (w: World, id: string) => {
  const folder = join(w.cacheDir, id, "retouch");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "change-eyesBase.json"), JSON.stringify({ key: "k", width: 40, height: 24, channels: 3 }));
  writeFileSync(join(folder, "change-eyesBase.f16"), Buffer.alloc(10));
};

test("an atlas that can't be read fails Eye Brilliance alone when only it is on (R50)", setup(async (w) => {
  const id = w.photo("a.jpg", { eyeBrilliance: true });
  await openReady(w, id);
  assert.equal(w.prep.state()!.tools.eyeBrilliance.state, "ready");
  brokenAtlas(w, id);
  await assert.rejects(w.prep.changeData(id, "eyesBase"), { code: "failed", message: FAILED });
  const s = w.prep.state()!;
  assert.equal(s.tools.eyeBrilliance.state, "failed");
  assert.equal(s.tools.eyeBrilliance.message, FAILED);
  assert.deepEqual(s.tools.eyeBrilliance.changes, []);
  assert.equal(s.tools.eyeVessels.state, "off");
}));

test("an atlas that can't be read fails Eye Vessels alone when only it is on (R50)", setup(async (w) => {
  const id = w.photo("a.jpg", { eyeVessels: true });
  await openReady(w, id);
  brokenAtlas(w, id);
  await assert.rejects(w.prep.changeData(id, "eyesBase"), { code: "failed", message: FAILED });
  const s = w.prep.state()!;
  assert.equal(s.tools.eyeVessels.state, "failed");
  assert.equal(s.tools.eyeBrilliance.state, "off");
}));

test("an atlas that can't be read fails both eye tools when both are on (R50)", setup(async (w) => {
  const id = w.photo("a.jpg", { eyeVessels: true, eyeBrilliance: true, heal: true });
  await openReady(w, id);
  brokenAtlas(w, id);
  await assert.rejects(w.prep.changeData(id, "eyesBase"), { code: "failed", message: FAILED });
  const s = w.prep.state()!;
  assert.equal(s.tools.eyeVessels.state, "failed");
  assert.equal(s.tools.eyeBrilliance.state, "failed");
  assert.equal(s.tools.heal.state, "ready");
  w.prep.retry(id, "eyeBrilliance");
  assert.equal(w.prep.state()!.tools.eyeBrilliance.state, "preparing");
  assert.equal(w.prep.state()!.tools.eyeVessels.state, "failed");
}));

// ---------------------------------------------------------------- .urxm

const URXM_KEY = Buffer.alloc(32, 7); // A test key, never the real one.

/** Makes a photo of the world a .urxm photo, not decrypted yet; returns the bytes of the TIFF inside. */
const asUrxm = async (w: World, id: string): Promise<Buffer> => {
  const plain = Buffer.concat([Buffer.from("II*\0"), randomBytes(1024)]);
  const tiff = join(w.dir, "plain.tif");
  writeFileSync(tiff, plain);
  const { path } = w.library.photo(id)!;
  rmSync(path);
  await encryptFile(tiff, path, {
    key: URXM_KEY,
    header: { profile: "srgb", width: 400, height: 300, bits: 8, sha256: createHash("sha256").update(plain).digest("hex"), app: "9.9.9-test" },
  });
  w.library.updatePhoto(id, { format: "urxm" });
  return plain;
};

const urxmPrep = (w: World, more: Partial<ConstructorParameters<typeof ToolPrep>[0]> = {}) => new ToolPrep({
  library: w.library, engine: w.engine, cacheDir: w.cacheDir, onChange: () => undefined, log: (...a) => w.logs.push(a), urxmKey: () => URXM_KEY, ...more,
});

test("a .urxm photo's tools read its decrypted TIFF, made again when it is missing, also for a retry", setup(async (w) => {
  const id = w.photo("a.urxm", { volume: true });
  const plain = await asUrxm(w, id);
  const opened = join(w.cacheDir, id, "opened.tif");
  const prep = urxmPrep(w);
  await prep.open(id);
  await until("both requests", () => w.engine.calls.length === 2);
  assert.deepEqual(w.engine.calls.map((c) => c.args.source), [opened, opened]);
  assert.deepEqual(readFileSync(opened), plain);

  rmSync(opened);
  w.engine.of("prepare", "volume")[0]!.reject(new RetouchError("failed", "gone"));
  await until("the failure", () => prep.state()!.tools.volume.state === "failed");
  prep.retry(id, "volume");
  await until("the retry", () => w.engine.of("prepare", "volume").length === 2);
  assert.deepEqual(readFileSync(opened), plain);
}));

test("a .urxm photo whose file is gone, or with no key, fails its tools and asks the engine nothing", setup(async (w) => {
  const id = w.photo("a.urxm", { volume: true });
  await asUrxm(w, id);
  const keyless = urxmPrep(w, { urxmKey: () => null });
  await keyless.open(id);
  await keyless.idle();
  assert.equal(keyless.state()!.tools.volume.state, "failed");
  rmSync(w.library.photo(id)!.path);
  const prep = urxmPrep(w);
  await prep.open(id);
  await prep.idle();
  assert.deepEqual([prep.state()!.tools.volume.state, prep.state()!.tools.volume.message], ["failed", FAILED]);
  assert.equal(w.engine.calls.length, 0);
}));

test("the 21st .urxm photo's TIFF evicts the first one's, and using the first photo again makes it again", setup(async (w) => {
  const copies: RawCopies = new RawCopies({ library: w.library, cacheDir: w.cacheDir, pinned: () => prep.state()?.photoId ?? null, log: (...a) => w.logs.push(a) });
  const prep: ToolPrep = urxmPrep(w, { onUrxmUsed: (id) => copies.remember(id) });
  const ids = Array.from({ length: 21 }, (_, i) => w.photo(`p${i}.urxm`));
  const plains: Buffer[] = [];
  for (const id of ids) plains.push(await asUrxm(w, id));
  const file = (id: string, name: string) => join(w.cacheDir, id, name);
  const use = async (id: string) => {
    const asked = w.engine.calls.length;
    await prep.open(id);
    await until("the faces", () => w.engine.calls.length === asked + 1);
  };
  for (const id of ids.slice(0, 20)) await use(id);
  assert.ok(existsSync(file(ids[0]!, "opened.tif")));
  await use(ids[20]!);
  assert.deepEqual(["opened.tif", "opened.json", "screen.jpg"].map((name) => existsSync(file(ids[0]!, name))), [false, false, true]);
  assert.ok(existsSync(w.library.photo(ids[0]!)!.path), "the .urxm itself stays");
  for (const id of ids.slice(1)) assert.ok(existsSync(file(id, "opened.tif")));
  await use(ids[0]!);
  assert.deepEqual(readFileSync(file(ids[0]!, "opened.tif")), plains[0]);
  assert.equal(existsSync(file(ids[1]!, "opened.tif")), false);
}));
