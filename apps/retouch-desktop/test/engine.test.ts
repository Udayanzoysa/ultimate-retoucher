import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { after, test } from "node:test";
import { Engine, engineCommand, type DevelopResult, type NeutralPointResult } from "../src/main/engine.ts";
import { RetouchError } from "../src/main/errors.ts";
import { DEFAULT_RECIPE, DEFAULT_RECIPE_V1 } from "../src/shared/raw.ts";

const fake = join(import.meta.dirname, "fake-engine.mjs");
const command = { command: process.execPath, args: [fake] };
const engines: Engine[] = [];
after(async () => { await Promise.all(engines.map((e) => e.stop())); });

/** An engine on the fake process, with a record of every process it started. */
function make(env: Record<string, string> = {}) {
  const children: ChildProcess[] = [];
  const spawnFn = ((cmd: string, args: string[], options: object) => {
    const child = spawn(cmd, args, { ...options, env: { ...process.env, ...env } });
    children.push(child);
    return child;
  }) as typeof spawn;
  const engine = new Engine(command, spawnFn);
  engines.push(engine);
  return { engine, children };
}

const rejection = async (promise: Promise<unknown>) => {
  try { await promise; } catch (error) { return error as RetouchError; }
  throw new Error("expected a rejection");
};

test("answers each request with its own reply", async () => {
  const { engine } = make();
  const [a, b] = await Promise.all([
    engine.request<{ echo: string }>("ingest", { echo: "a" }),
    engine.request<{ echo: string }>("ingest", { echo: "b" }),
  ]);
  assert.equal(a.echo, "a");
  assert.equal(b.echo, "b");
});

test("now requests go before waiting background ones", async () => {
  const { engine } = make();
  const order: string[] = [];
  const run = (name: string, args: object, priority: "now" | "background") =>
    engine.request("ingest", args, { priority }).then(() => { order.push(name); });
  const all = [
    run("first", { sleep: 30 }, "background"),
    run("second", {}, "background"),
    run("urgent", {}, "now"),
    run("third", {}, "background"),
  ];
  await Promise.all(all);
  assert.deepEqual(order, ["first", "urgent", "second", "third"]);
});

test("an error reply becomes a RetouchError with its code and message", async () => {
  const { engine } = make();
  const error = await rejection(engine.request("ingest", { fail: { code: "refused", message: "Not this file." } }));
  assert.ok(error instanceof RetouchError);
  assert.equal(error.code, "refused");
  assert.equal(error.message, "Not this file.");
  assert.equal((await engine.request<{ echo: number }>("ingest", { echo: 1 })).echo, 1);
});

test("a crash fails the running request and the next request restarts the engine", async () => {
  const { engine, children } = make();
  const first = await engine.request<{ pid: number }>("ingest", {});
  const error = await rejection(engine.request("ingest", { crash: true }));
  assert.equal(error.code, "engine_stopped");
  assert.equal(error.message, "The image engine stopped. Try again.");
  const second = await engine.request<{ pid: number }>("ingest", {});
  assert.notEqual(second.pid, first.pid);
  assert.equal(children.length, 2);
});

test("a fourth crash within a minute stops restarting", async () => {
  const { engine, children } = make();
  for (let i = 0; i < 4; i++) {
    assert.equal((await rejection(engine.request("ingest", { crash: true }))).code, "engine_stopped");
  }
  for (let i = 0; i < 2; i++) {
    const error = await rejection(engine.request("ingest", {}));
    assert.equal(error.code, "engine_failed");
    assert.equal(error.message, "The image engine keeps stopping. Restart Ultimate Retoucher.");
  }
  assert.equal(children.length, 4);
  assert.equal(engine.keepsStopping, true); // the window says so, not that it couldn't start
});

test("cancel removes a waiting request and stops a running one", async () => {
  const { engine, children } = make();
  await engine.request("hello", {});

  // Waiting: removed from the queue; the running request is not disturbed.
  const running = engine.request<{ echo: string }>("ingest", { sleep: 30, echo: "kept" });
  const waiting = new AbortController();
  const waitingResult = rejection(engine.request("ingest", {}, { signal: waiting.signal }));
  waiting.abort();
  const waitingError = await waitingResult;
  assert.equal(waitingError.code, "cancelled");
  assert.equal(waitingError.message, "Cancelled.");
  assert.equal((await running).echo, "kept");
  assert.equal(children.length, 1);

  // Running: the process is killed; four cancels are not four crashes.
  for (let i = 0; i < 4; i++) {
    const controller = new AbortController();
    const result = rejection(engine.request("ingest", { sleep: 60000 }, { signal: controller.signal }));
    setTimeout(() => controller.abort(), 20);
    const error = await result;
    assert.equal(error.code, "cancelled");
    assert.equal(error.message, "Cancelled.");
  }
  assert.equal((await engine.request<{ echo: string }>("ingest", { echo: "alive" })).echo, "alive");
  for (const child of children.slice(0, -1)) assert.notEqual(child.exitCode ?? child.signalCode, null);

  // A signal that is already aborted never reaches the engine.
  const spent = AbortSignal.abort();
  assert.equal((await rejection(engine.request("ingest", {}, { signal: spent }))).code, "cancelled");
});

test("protocol 13 is accepted", async () => {
  const { engine } = make({ FAKE_PROTOCOL: "13" });
  assert.equal((await engine.request<{ echo: string }>("ingest", { echo: "hi" })).echo, "hi");
});

test("the engine without selective color is refused", async () => {
  const { engine, children } = make({ FAKE_PROTOCOL: "12" });
  const error = await rejection(engine.request("ingest", {}));
  assert.equal(error.code, "engine_failed");
  assert.equal(error.message, "This engine doesn’t match this app. Install Ultimate Retoucher again.");
  assert.equal(children.length, 1);
  if (children[0].exitCode === null && children[0].signalCode === null) await once(children[0], "exit");
});

test("a wrong protocol stops the engine", async () => {
  const { engine, children } = make({ FAKE_PROTOCOL: "7" }); // the engine before each eye's scale
  for (let i = 0; i < 2; i++) {
    const error = await rejection(engine.request("ingest", {}));
    assert.equal(error.code, "engine_failed");
    assert.equal(error.message, "This engine doesn’t match this app. Install Ultimate Retoucher again.");
  }
  assert.equal(children.length, 1);
  assert.equal(engine.keepsStopping, false);
  if (children[0].exitCode === null && children[0].signalCode === null) await once(children[0], "exit");
});

test("the fake engine answers the RAW commands as protocol 13 does", async () => {
  const { engine } = make();
  const develop = (recipe: object, more: object = {}) => engine.request<DevelopResult>("develop", { path: "a.CR3", cacheDir: "c", recipe, ...more });
  const now = await develop(DEFAULT_RECIPE, { keep: true });
  assert.deepEqual(now.recipe, DEFAULT_RECIPE);
  assert.deepEqual([now.wb, now.asShot, now.upgrade, now.profileUsed, now.profileFallback, "keep" in now],
    [{ temp: 5122, tint: -3, source: "camera" }, { temp: 5122, tint: -3 }, undefined, "neutral", false, false]);
  // The only profile it has is Neutral: it stands in for another one.
  const other = await develop({ ...DEFAULT_RECIPE, profile: "studio-x" });
  assert.deepEqual([other.recipe.profile, other.profileUsed, other.profileFallback], ["studio-x", "neutral", true]);
  // A preset and Custom come back with their own numbers.
  assert.deepEqual((await develop({ ...DEFAULT_RECIPE, wb: { mode: "tungsten" } })).wb, { temp: 2850, tint: 0, source: "camera" });
  assert.deepEqual((await develop({ ...DEFAULT_RECIPE, wb: { mode: "custom", temp: 6100, tint: 12 } })).wb, { temp: 6100, tint: 12, source: "camera" });
  assert.deepEqual((await develop({ ...DEFAULT_RECIPE_V1, exposure: 0.3 })).upgrade, { exposure: 0.3 });
  const point = await engine.request<NeutralPointResult>("neutralPoint", { path: "a.CR3", x: 0.5, y: 0.5 });
  assert.deepEqual([point.temp, point.tint, point.source], [4800, 6, "camera"]);
  assert.deepEqual(await engine.request("forgetRaw", {}), {});
  await assert.rejects(engine.request("neutralPoint", { fail: { code: "refused", message: "No." } }), { code: "refused", message: "No." });
});

test("a reply split across chunks is read whole", async () => {
  const { engine } = make();
  assert.equal((await engine.request<{ echo: string }>("ingest", { split: true, echo: "whole" })).echo, "whole");
});

test("lines that are not replies, and replies nobody waits for, are logged and skipped", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const { engine } = make();
  const result = await engine.request<{ echo: string }>("ingest", { noise: true, echo: "real" });
  assert.equal(result.echo, "real");
  const lines = logged.mock.calls.map((c) => String(c.arguments[0]));
  assert.equal(lines.filter((l) => l.includes("not JSON")).length, 1);
  assert.equal(lines.filter((l) => l.includes("not a reply")).length, 2);
  assert.equal(lines.filter((l) => l.includes("nobody is waiting")).length, 1);
});

test("stop ends the process and a later request starts a fresh one", async () => {
  const { engine, children } = make();
  await engine.request("hello", {});
  await engine.stop();
  assert.notEqual(children[0].exitCode ?? children[0].signalCode, null);
  await engine.request("hello", {});
  assert.equal(children.length, 2);
});

test("engineCommand picks the packaged engine, then the source engine", () => {
  assert.deepEqual(engineCommand({ packaged: true, resourcesPath: "R", platform: "win32", env: {} }),
    { command: join("R", "engine", "ur-engine.exe"), args: [] });
  assert.deepEqual(engineCommand({ packaged: true, resourcesPath: "R", platform: "darwin", env: {} }),
    { command: join("R", "engine", "ur-engine"), args: [] });
  assert.deepEqual(engineCommand({ packaged: false, resourcesPath: "R", platform: "win32",
    env: { UR_ENGINE_PYTHON: "py", UR_ENGINE_ROOT: "root" } }),
    { command: "py", args: ["-m", "desktop.ur_engine.serve"], cwd: "root" });
  assert.throws(() => engineCommand({ packaged: false, resourcesPath: "R", platform: "darwin", env: {} }),
    /Set UR_ENGINE_PYTHON and UR_ENGINE_ROOT/);
});

test("dropOnly: a waiting request is removed on abort; a running one finishes and the engine is not killed", async () => {
  const { engine, children } = make();
  await engine.request("hello", {});
  const running = new AbortController();
  const runningResult = engine.request<{ echo: string }>("ingest", { sleep: 60, echo: "kept" }, { signal: running.signal, dropOnly: true });
  const waiting = new AbortController();
  const waitingResult = rejection(engine.request("ingest", {}, { signal: waiting.signal, dropOnly: true }));
  setTimeout(() => running.abort(), 20);
  waiting.abort();
  const error = await waitingResult;
  assert.equal(error.code, "cancelled");
  assert.equal(error.message, "Cancelled.");
  assert.equal((await runningResult).echo, "kept");
  assert.equal(children.length, 1);
  assert.equal(children[0].exitCode, null);
  assert.equal((await engine.request<{ echo: string }>("ingest", { echo: "alive" })).echo, "alive");
  assert.equal(children.length, 1);
});
