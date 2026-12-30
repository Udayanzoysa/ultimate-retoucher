import { execFile, spawn } from "node:child_process";
import { win32 } from "node:path";

/** How a program ended: its exit code (-1 when it could not start or was killed) and what it printed. */
export type RunResult = { code: number; stdout: string };

/**
 * Runs a program without a shell and waits for it to end. With `detached` it only starts the program and answers
 * code 0 as soon as it is running (Photoshop keeps running after we are done with it).
 * Tests pass their own `run`, so they never start programs or read the registry.
 */
export type Run = (command: string, args: string[], options?: { detached?: boolean }) => Promise<RunResult>;

export const APP_PATHS_KEY = "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Photoshop.exe";
/** Every Photoshop version for the Mac has this bundle id. */
export const PHOTOSHOP_BUNDLE_ID = "com.adobe.Photoshop";

export const runProgram: Run = (command, args, options = {}) =>
  new Promise((resolve) => {
    if (options.detached) {
      const child = spawn(command, args, { detached: true, stdio: "ignore" });
      child.on("error", () => resolve({ code: -1, stdout: "" }));
      child.once("spawn", () => {
        child.unref();
        resolve({ code: 0, stdout: "" });
      });
      return;
    }
    execFile(command, args, { windowsHide: true, encoding: "utf8", timeout: 10_000 }, (error, stdout) => {
      if (!error) return resolve({ code: 0, stdout });
      const code = (error as { code?: unknown }).code;
      resolve({ code: typeof code === "number" ? code : -1, stdout: stdout ?? "" });
    });
  });

/**
 * Where Photoshop is, or null when it is not installed.
 * - Windows: the default value of Photoshop's App Paths key, which every Photoshop installer writes.
 *   Any line with `REG_SZ` is read, because Windows names the default value in its own language.
 * - Mac: the bundle id, without checking. Looking the app up would need Spotlight or Launch Services
 *   (`open -Ra` also shows Finder), so `openInPhotoshop` lets `open -b` say whether it is there.
 */
export async function findPhotoshop(platform: NodeJS.Platform, run: Run, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  if (platform === "darwin") return PHOTOSHOP_BUNDLE_ID;
  if (platform !== "win32") return null;
  // By full path: a program found by name may come from the current folder.
  const reg = win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe");
  const { code, stdout } = await run(reg, ["query", APP_PATHS_KEY, "/ve"]);
  if (code !== 0) return null;
  const value = /\sREG_SZ[ \t]+(.+?)\s*$/m.exec(stdout)?.[1]?.replace(/^"(.*)"$/, "$1");
  return value && /\.exe$/i.test(value) ? value : null;
}

/** Opens the files in Photoshop. "missing" when Photoshop is not installed or would not start. */
export async function openInPhotoshop(
  files: string[],
  platform: NodeJS.Platform,
  run: Run,
  env: NodeJS.ProcessEnv = process.env,
): Promise<"opened" | "missing"> {
  const photoshop = await findPhotoshop(platform, run, env);
  if (!photoshop) return "missing";
  const { code } = platform === "darwin"
    ? await run("open", ["-b", photoshop, ...files])
    : await run(photoshop, files, { detached: true });
  return code === 0 ? "opened" : "missing";
}
