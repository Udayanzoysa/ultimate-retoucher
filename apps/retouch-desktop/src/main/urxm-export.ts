import { randomUUID } from "node:crypto";
import { basename, dirname, join } from "node:path";
import type { TemplateBody } from "../shared/contract.ts";
import type { ExportResult } from "./engine.ts";
import { RetouchError } from "./errors.ts";
import { encryptFile, UrxmError, verifyFile } from "./urxm.ts";

/*
 * A .urxm export has two part files for a while: the engine's plain TIFF and the encrypted file made from it. The row
 * records one path, so the encrypted part carries the TIFF part's id in its name and can be found from it after a crash.
 */

const ID_IN_PART = /\.([0-9a-f-]{36})\.part$/;

/** The encrypted part for this TIFF part: `.<the TIFF part's uuid>.<new uuid>.part`, beside it. */
export function urxmPartFor(tiffPart: string): string {
  const id = ID_IN_PART.exec(basename(tiffPart))?.[1];
  if (!id) throw new Error("Not a part file name.");
  return join(dirname(tiffPart), `.${id}.${randomUUID()}.part`);
}

/** Whether the file called `name` is the encrypted part made from `tiffPart`. */
export function isUrxmPartOf(tiffPart: string, name: string): boolean {
  const id = ID_IN_PART.exec(basename(tiffPart))?.[1];
  return id !== undefined && name.startsWith(`.${id}.`) && ID_IN_PART.test(name);
}

/**
 * Encrypts the engine's TIFF into `urxmPart` and proves the result: it decrypts with this key to the very bytes the
 * engine reported, and its header says the same size and bits. Neither file is deleted here.
 */
export async function wrapTiff(tiffPart: string, urxmPart: string, options: {
  key: Buffer; app: string; profile: TemplateBody["colourSpace"]; result: ExportResult; signal: AbortSignal;
}): Promise<void> {
  const { key, app, profile, signal } = options;
  const { width, height, bits, sha256 } = options.result;
  await encryptFile(tiffPart, urxmPart, { key, header: { profile, width, height, bits, sha256, app } });
  if (signal.aborted) throw new RetouchError("cancelled", "Cancelled.");
  const header = await verifyFile(urxmPart, { key });
  if (header.sha256 !== sha256 || header.width !== width || header.height !== height || header.bits !== bits) {
    throw new UrxmError("damaged");
  }
}
