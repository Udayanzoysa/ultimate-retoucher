import fs from "node:fs/promises";
import { join } from "node:path";
import { RetouchError } from "../errors.ts";

/** The first bytes of the pictures a result can be, with the extension our engine knows each by. */
const KINDS: [string, string][] = [["ffd8ff", ".jpg"], ["89504e47", ".png"], ["49492a00", ".tif"], ["4d4d002a", ".tif"]];
const UNREADABLE = "Retouch4me Cloud sent a file that can’t be opened. Try again.";

async function extensionOf(path: string): Promise<string | null> {
  const file = await fs.open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4), 0, 4, 0);
    const start = buffer.subarray(0, bytesRead).toString("hex");
    return KINDS.find(([bytes]) => start.startsWith(bytes))?.[1] ?? null;
  } finally {
    await file.close();
  }
}

/** The files a cloud export keeps in its photo's cache folder while it runs: the one made to be sent, and the picture that came back. */
export class CloudFiles {
  readonly #folder: string;
  readonly #result: string;
  /** The JPEG that is sent: a copy of the photo's own file (`copyWithoutMetadata`), or else made by our engine. */
  readonly sent: string;
  /** The copy of a PNG that is sent. */
  readonly sentPng: string;

  constructor(folder: string, exportId: string) {
    this.#folder = folder;
    this.sent = join(folder, `cloud-${exportId}-sent.jpg`);
    this.sentPng = join(folder, `cloud-${exportId}-sent.png`);
    this.#result = join(folder, `cloud-${exportId}-result`);
  }

  async makeFolder(): Promise<void> {
    await fs.mkdir(this.#folder, { recursive: true });
  }

  /** The picture that came back, or null. It has an extension only when it is whole. */
  async result(): Promise<string | null> {
    for (const [, extension] of KINDS) {
      const path = this.#result + extension;
      if (await fs.stat(path).then((s) => s.isFile(), () => false)) return path;
    }
    return null;
  }

  /** Has `fetch` write the picture, and gives it the extension of what it is. */
  async keep(fetch: (path: string) => Promise<void>): Promise<string> {
    await this.makeFolder();
    await fetch(this.#result);
    const extension = await extensionOf(this.#result);
    if (extension === null) {
      await fs.rm(this.#result, { force: true });
      throw new RetouchError("cloud_unreadable", UNREADABLE);
    }
    const path = this.#result + extension;
    await fs.rename(this.#result, path);
    return path;
  }

  /** Deletes the picture that came back, so it is downloaded again. */
  async removeResult(): Promise<void> {
    for (const [, extension] of KINDS) await fs.rm(this.#result + extension, { force: true });
  }

  async removeSent(): Promise<void> {
    for (const path of [this.sent, this.sentPng]) await fs.rm(path, { force: true });
  }

  async remove(): Promise<void> {
    for (const path of [this.sent, this.sentPng, this.#result, `${this.#result}.part`, ...KINDS.map(([, extension]) => this.#result + extension)]) {
      await fs.rm(path, { force: true });
    }
  }
}
