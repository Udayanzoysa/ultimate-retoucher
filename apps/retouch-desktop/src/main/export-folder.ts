import { randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import type { TemplateBody } from "../shared/contract.ts";
import { RetouchError } from "./errors.ts";

export type FolderFs = {
  stat(path: string): Promise<{ isDirectory(): boolean }>;
  /** Creates a new file (flag "wx"); it fails if the folder can't be written to. */
  open(path: string, flag: string): Promise<{ close(): Promise<void> }>;
  unlink(path: string): Promise<void>;
};

/** The folder's last part, or the whole path for a drive or root. */
function folderName(path: string): string {
  const windows = /^[A-Za-z]:|^\\\\|\\/.test(path);
  return (windows ? win32 : posix).basename(path) || path;
}

/** The error for a folder that isn't there anymore. */
export const folderGone = (path: string, advice = true): RetouchError =>
  new RetouchError("folder_gone", `The folder “${folderName(path)}” isn’t there anymore.${advice ? " Edit the template or make a new one." : ""}`);

const isCode = (error: unknown, ...codes: string[]) =>
  typeof error === "object" && error !== null && codes.includes((error as { code?: string }).code ?? "");

/** Before anything is queued: a chosen export folder must still be a folder, and Ultimate Retoucher must be able to write in it. */
export async function checkExportFolder(body: TemplateBody, files: FolderFs = fs): Promise<void> {
  if (body.folder.mode !== "chosen") return;
  const { path } = body.folder;
  const name = folderName(path);
  const gone = folderGone(path);
  const blocked = () => new RetouchError("folder_blocked", `Ultimate Retoucher can’t save into the folder “${name}”. Edit the template or make a new one.`);
  let isFolder: boolean;
  try {
    isFolder = (await files.stat(path)).isDirectory();
  } catch (error) {
    if (isCode(error, "ENOENT", "ENOTDIR")) throw gone;
    if (isCode(error, "EACCES", "EPERM")) throw blocked();
    throw error;
  }
  if (!isFolder) throw gone;
  // On Windows an access check never fails for a folder, so the check is a write: a new file that is removed again.
  const probe = join(path, `.ur-write-check-${randomUUID()}.tmp`);
  try {
    await (await files.open(probe, "wx")).close();
  } catch (error) {
    if (isCode(error, "EACCES", "EPERM", "EROFS")) throw blocked();
    throw error;
  } finally {
    await files.unlink(probe).catch(() => undefined);
  }
}
