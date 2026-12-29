import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RetouchError } from "../src/main/errors.ts";
import { checkExportFolder, folderGone, type FolderFs } from "../src/main/export-folder.ts";
import type { TemplateBody } from "../src/shared/contract.ts";

const body = (folder: TemplateBody["folder"]): TemplateBody => ({
  v: 1, fileType: "jpeg", quality: 85, bits: 8, compression: "zip", layers: "flat", colourSpace: "srgb",
  size: { mode: "full" }, ppi: 72, sharpen: "none", metadata: "all", removeLocation: false,
  suffix: "", addNumber: false, folder, after: "nothing",
});
const chosen = (path: string) => body({ mode: "chosen", path });

const gone = (name: string) => `The folder “${name}” isn’t there anymore. Edit the template or make a new one.`;
const blocked = (name: string) => `Ultimate Retoucher can’t save into the folder “${name}”. Edit the template or make a new one.`;

const rejects = (promise: Promise<void>, code: string, message: string) =>
  assert.rejects(promise, (error: unknown) => error instanceof RetouchError && error.code === code && error.message === message);

const codeError = (code: string) => Object.assign(new Error("no"), { code });
const fakeFs = (open: () => Promise<{ close(): Promise<void> }>, removed: string[] = []): FolderFs => ({
  stat: async () => ({ isDirectory: () => true }),
  open,
  unlink: async (path) => { removed.push(path); },
});
const nothing = async (): Promise<never> => { throw new Error("touched"); };

test("beside needs no check", async () => {
  const boom = async (): Promise<never> => { throw new Error("touched"); };
  await checkExportFolder(body({ mode: "beside" }), { stat: boom, open: boom, unlink: boom });
});

test("an existing folder passes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ur-export-"));
  try {
    await checkExportFolder(chosen(dir));
    assert.deepEqual(await readdir(dir), [], "no probe file is left behind");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a missing folder is gone", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ur-export-"));
  try {
    await rejects(checkExportFolder(chosen(join(dir, "Exports"))), "folder_gone", gone("Exports"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a file is not a folder", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ur-export-"));
  try {
    const file = join(dir, "Exports");
    await writeFile(file, "x");
    await rejects(checkExportFolder(chosen(file)), "folder_gone", gone("Exports"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("no write access is blocked", async () => {
  for (const code of ["EACCES", "EPERM", "EROFS"]) {
    const fs = fakeFs(async () => { throw codeError(code); });
    await rejects(checkExportFolder(chosen("D:\\Exports"), fs), "folder_blocked", blocked("Exports"));
  }
});

test("a folder that cannot be looked at is blocked", async () => {
  for (const code of ["EACCES", "EPERM"]) {
    const fs: FolderFs = { stat: async () => { throw codeError(code); }, open: nothing, unlink: nothing };
    await rejects(checkExportFolder(chosen("D:\\Exports"), fs), "folder_blocked", blocked("Exports"));
  }
});

test("the probe is a new file that is removed again", async () => {
  const opened: Array<[string, string]> = [];
  const removed: string[] = [];
  let closed = 0;
  const fs: FolderFs = {
    stat: async () => ({ isDirectory: () => true }),
    open: async (path, flag) => { opened.push([path, flag]); return { close: async () => { closed += 1; } }; },
    unlink: async (path) => { removed.push(path); },
  };
  await checkExportFolder(chosen("D:\\Exports"), fs);
  assert.equal(opened.length, 1);
  assert.match(opened[0]![0], /^D:\\Exports[\\/]\.ur-write-check-[0-9a-f-]{36}\.tmp$/);
  assert.equal(opened[0]![1], "wx");
  assert.equal(closed, 1);
  assert.deepEqual(removed, [opened[0]![0]]);
});

test("a failed removal of the probe is ignored", async () => {
  const fs: FolderFs = {
    stat: async () => ({ isDirectory: () => true }),
    open: async () => ({ close: async () => undefined }),
    unlink: async () => { throw codeError("ENOENT"); },
  };
  await checkExportFolder(chosen("D:\\Exports"), fs);
});

test("another probe error is passed on as it is", async () => {
  const fs = fakeFs(async () => { throw Object.assign(new Error("disk"), { code: "EIO" }); });
  await assert.rejects(checkExportFolder(chosen("D:\\Exports"), fs), (error: unknown) => !(error instanceof RetouchError) && (error as Error).message === "disk");
});

test("Open folder's message has no advice", () => {
  assert.equal(folderGone("D:\\Exports", false).message, "The folder “Exports” isn’t there anymore.");
  assert.equal(folderGone("D:\\Exports").message, gone("Exports"));
  assert.equal(folderGone("D:\\Exports", false).code, "folder_gone");
});

test("a drive root uses its whole path", async () => {
  const fs: FolderFs = {
    stat: async () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); },
    open: nothing,
    unlink: nothing,
  };
  await rejects(checkExportFolder(chosen("D:\\"), fs), "folder_gone", gone("D:\\"));
});
