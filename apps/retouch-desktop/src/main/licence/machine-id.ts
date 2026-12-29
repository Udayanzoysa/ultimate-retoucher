import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { RetouchError } from "../errors.ts";
import { NO_MACHINE_ID } from "./words.ts";

type Run = (file: string, args: string[]) => Promise<string>;

/** Runs a program with no shell and gives its output; used for `reg.exe` and `ioreg` only, by absolute path. */
const runProgram: Run = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: 5_000, maxBuffer: 1_000_000 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });

/** "ur1-" + the OS machine GUID, lower case. The host name is not part of it, so renaming the PC keeps its place. */
export async function machineId(
  platform: NodeJS.Platform,
  run: Run = runProgram,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  let guid: string | undefined;
  try {
    if (platform === "win32") {
      // By full path: a program found by name may come from the current folder.
      const reg = win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe");
      const out = await run(reg, ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"]);
      guid = /MachineGuid\s+REG_SZ\s+(\S+)/i.exec(out)?.[1];
    } else if (platform === "darwin") {
      const out = await run("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"]);
      guid = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(out)?.[1];
    }
  } catch {
    guid = undefined;
  }
  if (!guid) throw new RetouchError("no_machine_id", NO_MACHINE_ID);
  return `ur1-${guid.toLowerCase()}`;
}

/** The host name as the customer sees it in the device list: no control or format characters, at most 100 characters. */
export function computerNameOf(hostname: string): string {
  const clean = hostname.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim();
  return [...clean].slice(0, 100).join("") || "This computer";
}
