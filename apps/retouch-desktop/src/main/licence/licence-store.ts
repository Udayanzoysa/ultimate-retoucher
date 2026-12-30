import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { DeviceView } from "../../shared/contract.ts";
import type { ToolId } from "../../shared/retouch.ts";
import type { SecretBox } from "./secret-box.ts";

export type SpendEntry = {
  holdKey: string;
  photoKey: string;
  settingsKey: string;
  exportId: string;
  tools: ToolId[];
  spentAt: string;
};
export type LedgerItem = SpendEntry & { email: string; sub: string; iid: string };
export type LicenceSummary = {
  id: string;
  kind: "full" | "trial";
  devicesUsed: number;
  devicesTotal: number;
  devices: DeviceView[];
};
export type LicenceFile = {
  v: 1;
  token: string | null;
  sessionKey: string | null;
  email: string | null;
  /** The session's computer: the server keeps one per account and machine. */
  computerId: string | null;
  /** By computer id: the id of its account, as a licence that was checked named it. It stays across sign-outs. */
  accounts: Record<string, string>;
  lastTrustedAt: number;
  /** The latest local time this device has seen, for the clock-back check; null in a file from before it was kept. */
  lastLocalAt: number | null;
  ledger: LedgerItem[];
  paidPhotos: string[];
  summary: LicenceSummary | null;
  balance: number | null;
  lastSyncAt: number | null;
  revoked: boolean;
  /** The reason of the last refusal, for the customer. Null while `revoked`: the device was removed from the licence. */
  message: string | null;
  /** `holdKeys`: the ledger entries sent under `key`, so a retry sends exactly those again. */
  requestKey: { op: "activate" | "renew"; key: string; holdKeys?: string[] } | null;
};

const EMPTY: LicenceFile = {
  v: 1,
  token: null,
  sessionKey: null,
  email: null,
  computerId: null,
  accounts: {},
  lastTrustedAt: 0,
  lastLocalAt: null,
  ledger: [],
  paidPhotos: [],
  summary: null,
  balance: null,
  lastSyncAt: null,
  revoked: false,
  message: null,
  requestKey: null,
};

/** Shared, read-only. `read()` hands out fresh copies, never this object. */
export const EMPTY_LICENCE_FILE: LicenceFile = Object.freeze({
  ...EMPTY,
  accounts: Object.freeze({}),
  ledger: Object.freeze([]) as unknown as LedgerItem[],
  paidPhotos: Object.freeze([]) as unknown as string[],
});

function emptyFile(): LicenceFile {
  return structuredClone(EMPTY);
}

const FILE = "licence.bin";
const LEDGER_DAYS = 90;
const PAID_PHOTOS_MAX = 5000;

/** The licence file, encrypted for this OS user and written atomically. */
export class LicenceStore {
  #dir: string;
  #box: SecretBox;
  #log: (...a: unknown[]) => void;
  #rename: typeof rename;
  #readFile: typeof readFile;

  constructor(
    dir: string,
    box: SecretBox,
    log: (...a: unknown[]) => void = () => {},
    fsOps: { rename: typeof rename; readFile?: typeof readFile } = { rename },
  ) {
    this.#dir = dir;
    this.#box = box;
    this.#log = log;
    this.#rename = fsOps.rename;
    this.#readFile = fsOps.readFile ?? readFile;
  }

  /**
   * The saved file; the empty file when it is missing, cannot be decrypted or is not version 1. Throws when the file
   * is there but cannot be read now (busy, locked, no access), so a good file is never taken for "signed out".
   * `accountId`, which `accounts` has replaced, is left out and so never written back: an older build would take it for
   * the account of whichever session is in the file.
   */
  async read(): Promise<LicenceFile> {
    let bytes: Buffer;
    try {
      bytes = await this.#readFile(join(this.#dir, FILE));
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === "ENOENT") return emptyFile();
      // Busy or locked is not "signed out": the caller must not overwrite a good file.
      throw new Error(`licence store unreadable (${typeof code === "string" ? code : "unknown"})`);
    }
    try {
      const parsed: unknown = JSON.parse(this.#box.decrypt(bytes));
      if (typeof parsed !== "object" || parsed === null || (parsed as { v?: unknown }).v !== 1) {
        throw new Error("not a version 1 file");
      }
      const { accountId: _old, ...file } = parsed as LicenceFile & { accountId?: unknown };
      return trim({ ...emptyFile(), ...file });
    } catch {
      this.#log("licence.bin could not be read; starting signed out");
      return emptyFile();
    }
  }

  /** Temp file, then rename: the old file stays whole if anything fails. */
  async write(file: LicenceFile): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
    const target = join(this.#dir, FILE);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await writeSynced(temp, this.#box.encrypt(JSON.stringify(file)));
      await this.#rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  }
}

/** Writes with mode 0600 and flushes to disk before the caller renames. */
async function writeSynced(path: string, data: Buffer): Promise<void> {
  const handle = await open(path, "w", 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function trim(file: LicenceFile): LicenceFile {
  const cutoff = Date.now() - LEDGER_DAYS * 86_400_000;
  return {
    ...file,
    ledger: file.ledger.filter((item) => Date.parse(item.spentAt) >= cutoff),
    paidPhotos: file.paidPhotos.slice(-PAID_PHOTOS_MAX),
  };
}
