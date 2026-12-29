import assert from "node:assert/strict";
import { test } from "node:test";
import { findPhotoshop, openInPhotoshop } from "../src/main/photoshop.ts";
import type { Run } from "../src/main/photoshop.ts";

const KEY = "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Photoshop.exe";
const EXE = "C:\\Program Files\\Adobe\\Adobe Photoshop 2026\\Photoshop.exe";
const REG_OUTPUT = [
  "",
  "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Photoshop.exe",
  `    (Default)    REG_SZ    ${EXE}`,
  "",
  "",
].join("\r\n");

type Ran = { command: string; args: string[]; options?: { detached?: boolean } };

/** A fake `run` that answers from a table by command and records every call. Nothing is started. */
function fakeRun(answers: Record<string, { code: number; stdout?: string }>) {
  const ran: Ran[] = [];
  const run: Run = async (command, args, options) => {
    ran.push(options === undefined ? { command, args } : { command, args, options });
    const answer = answers[command] ?? { code: -1 };
    return { code: answer.code, stdout: answer.stdout ?? "" };
  };
  return { run, ran };
}

test("findPhotoshop reads the App Paths value", async () => {
  const found = fakeRun({ reg: { code: 0, stdout: REG_OUTPUT } });
  assert.equal(await findPhotoshop("win32", found.run), EXE);
  assert.deepEqual(found.ran, [{ command: "reg", args: ["query", KEY, "/ve"] }]);

  // Another Windows language names the default value differently; a quoted value loses its quotes.
  const german = fakeRun({ reg: { code: 0, stdout: `\r\nHKEY_LOCAL_MACHINE\\...\r\n    (Standard)    REG_SZ    "${EXE}"\r\n` } });
  assert.equal(await findPhotoshop("win32", german.run), EXE);

  assert.equal(await findPhotoshop("win32", fakeRun({ reg: { code: 1 } }).run), null);
  const unset = fakeRun({ reg: { code: 0, stdout: "\r\nHKEY_LOCAL_MACHINE\\...\r\n    (Default)    REG_SZ    \r\n" } });
  assert.equal(await findPhotoshop("win32", unset.run), null);

  const mac = fakeRun({});
  assert.equal(await findPhotoshop("darwin", mac.run), "com.adobe.Photoshop");
  assert.deepEqual(mac.ran, []);
  assert.equal(await findPhotoshop("linux", fakeRun({}).run), null);
});

test("openInPhotoshop starts Photoshop with the files, or says it is missing", async () => {
  const files = ["C:\\out\\IMG_1_Final.jpg", "C:\\out\\IMG_2_Final.jpg"];

  const windows = fakeRun({ reg: { code: 0, stdout: REG_OUTPUT }, [EXE]: { code: 0 } });
  assert.equal(await openInPhotoshop(files, "win32", windows.run), "opened");
  assert.deepEqual(windows.ran.at(-1), { command: EXE, args: files, options: { detached: true } });

  assert.equal(await openInPhotoshop(files, "win32", fakeRun({ reg: { code: 1 } }).run), "missing");
  // Registered, but the program is not there any more.
  assert.equal(await openInPhotoshop(files, "win32", fakeRun({ reg: { code: 0, stdout: REG_OUTPUT } }).run), "missing");

  const macFiles = ["/Users/a/out/IMG_1_Final.jpg"];
  const mac = fakeRun({ open: { code: 0 } });
  assert.equal(await openInPhotoshop(macFiles, "darwin", mac.run), "opened");
  assert.deepEqual(mac.ran, [{ command: "open", args: ["-b", "com.adobe.Photoshop", ...macFiles] }]);
  assert.equal(await openInPhotoshop(macFiles, "darwin", fakeRun({ open: { code: 1 } }).run), "missing");

  assert.equal(await openInPhotoshop(files, "linux", fakeRun({}).run), "missing");
});
