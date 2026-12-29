import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { DecipherGCM } from "node:crypto";
import { open, rm } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

/*
 * The .urxm container, version 1 (integers little-endian):
 *   0  "URXM"   4  version   5  key id   6  nonce (12)   18  header length H (uint32)
 *   22 header (UTF-8 JSON, H bytes), then the ciphertext, then the 16-byte AES-256-GCM tag.
 * Everything before the ciphertext is the additional authenticated data.
 */

export const URXM_EXTENSION = ".urxm";
export const URXM_FORMAT_VERSION = 1;
export const URXM_KEY_ID = 1;

export type UrxmBits = 8 | 16;
/** `sha256` is that of the plaintext file; `app` is the version of the app that wrote it. */
export interface UrxmHeader { profile: string; width: number; height: number; bits: UrxmBits; sha256: string; app: string }

export type UrxmErrorCode = "not-urxm" | "newer-version" | "unknown-key" | "damaged" | "no-key";

const MESSAGES: Record<UrxmErrorCode, string> = {
  "not-urxm": "This file is not an Ultimate Retoucher .urxm file.",
  "newer-version": "This .urxm file was made by a newer version of Ultimate Retoucher.",
  "unknown-key": "This .urxm file needs a different version of Ultimate Retoucher.",
  damaged: "This .urxm file is damaged or was changed, so it cannot be opened.",
  "no-key": "This version of Ultimate Retoucher cannot write or open .urxm files.",
};

/** A .urxm problem with a message that can be shown to the user as it is. */
export class UrxmError extends Error {
  readonly code: UrxmErrorCode;

  constructor(code: UrxmErrorCode) {
    super(MESSAGES[code]);
    this.name = "UrxmError";
    this.code = code;
  }
}

const CIPHER = "aes-256-gcm";
const MAGIC = Buffer.from("URXM", "ascii");
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const FIXED_BYTES = 22;
const MAX_HEADER_BYTES = 65536;
const CHUNK_BYTES = 1024 * 1024;

const PROFILES: readonly unknown[] = ["srgb", "adobe-rgb", "display-p3", "prophoto", "source"];
const HEADER_KEYS = ["profile", "width", "height", "bits", "sha256", "app"];

const isSide = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 2147483647;

/** The name of the first header field with a bad value, or null when all are good. */
function badField(h: Record<string, unknown>): string | null {
  if (!PROFILES.includes(h.profile)) return "profile";
  if (!isSide(h.width)) return "width";
  if (!isSide(h.height)) return "height";
  if (h.bits !== 8 && h.bits !== 16) return "bits";
  if (typeof h.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(h.sha256)) return "sha256";
  if (typeof h.app !== "string" || h.app.length < 1 || h.app.length > 64) return "app";
  return null;
}

function checkKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) throw new TypeError("The .urxm key must be 32 bytes.");
}

/** The 32 key bytes of a base64 text. Throws "no-key" for anything else. */
export function keyFromBase64(text: string): Buffer {
  const clean = typeof text === "string" ? text.trim() : "";
  const key = Buffer.from(clean, "base64");
  // Buffer.from skips characters that are not base64, so compare with the text it stands for.
  if (key.length !== KEY_BYTES || key.toString("base64") !== clean) throw new UrxmError("no-key");
  return key;
}

/** Fills `buffer` from `position` on, as far as the file goes; returns the number of bytes read. */
async function readFully(file: FileHandle, buffer: Buffer, position: number): Promise<number> {
  let done = 0;
  while (done < buffer.length) {
    const { bytesRead } = await file.read(buffer, done, buffer.length - done, position + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return done;
}

/** Creates `path` (it must not exist yet) from `chunks`. A failure removes the file again. */
async function writeNew(path: string, chunks: AsyncIterable<Buffer>): Promise<void> {
  // Outside the try: when the open fails, a file at `path` is not ours to delete.
  const out = await open(path, "wx");
  try {
    try {
      await pipeline(chunks, async (source: AsyncIterable<Buffer>) => {
        for await (const chunk of source) await out.writeFile(chunk);
      });
      await out.sync();
    } finally {
      await out.close();
    }
  } catch (error) {
    await rm(path, { force: true }).catch(() => {});
    throw error;
  }
}

/** Encrypts the file at `plainPath` into a new .urxm file at `urxmPath`. */
export async function encryptFile(plainPath: string, urxmPath: string, options: { key: Buffer; header: UrxmHeader }): Promise<void> {
  const { key, header } = options;
  checkKey(key);
  const bad = badField({ ...header });
  if (bad) throw new TypeError(`Bad .urxm header field: ${bad}.`);

  const { profile, width, height, bits, sha256, app } = header;
  const json = Buffer.from(JSON.stringify({ profile, width, height, bits, sha256, app }), "utf8");
  const nonce = randomBytes(NONCE_BYTES);
  const fixed = Buffer.alloc(FIXED_BYTES);
  MAGIC.copy(fixed, 0);
  fixed.writeUInt8(URXM_FORMAT_VERSION, 4);
  fixed.writeUInt8(URXM_KEY_ID, 5);
  nonce.copy(fixed, 6);
  fixed.writeUInt32LE(json.length, 18);
  const prefix = Buffer.concat([fixed, json]);

  const plain = await open(plainPath, "r");
  try {
    const cipher = createCipheriv(CIPHER, key, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(prefix);
    await writeNew(urxmPath, (async function* () {
      yield prefix;
      const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
      for (let position = 0; ; ) {
        const count = await readFully(plain, buffer, position);
        if (count === 0) break;
        yield cipher.update(buffer.subarray(0, count));
        position += count;
      }
      yield cipher.final();
      yield cipher.getAuthTag();
    })());
  } finally {
    await plain.close();
  }
}

type UrxmLayout = { header: UrxmHeader; keyId: number; aad: Buffer; nonce: Buffer; ciphertextStart: number; ciphertextLength: number; tag: Buffer };

function parseHeader(json: Buffer): UrxmHeader {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(json));
  } catch {
    throw new UrxmError("damaged");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new UrxmError("damaged");
  const fields = value as Record<string, unknown>;
  const names = Object.keys(fields);
  if (names.length !== HEADER_KEYS.length || !HEADER_KEYS.every((k) => names.includes(k)) || badField(fields)) throw new UrxmError("damaged");
  return value as UrxmHeader;
}

async function readLayout(file: FileHandle): Promise<UrxmLayout> {
  const { size } = await file.stat();
  const fixed = Buffer.alloc(FIXED_BYTES);
  if (size < FIXED_BYTES + TAG_BYTES || (await readFully(file, fixed, 0)) < FIXED_BYTES) throw new UrxmError("not-urxm");
  if (!fixed.subarray(0, 4).equals(MAGIC)) throw new UrxmError("not-urxm");
  const version = fixed.readUInt8(4);
  if (version > URXM_FORMAT_VERSION) throw new UrxmError("newer-version");
  if (version !== URXM_FORMAT_VERSION) throw new UrxmError("damaged");
  const keyId = fixed.readUInt8(5);
  if (keyId !== URXM_KEY_ID) throw new UrxmError("unknown-key");

  const headerLength = fixed.readUInt32LE(18);
  const ciphertextStart = FIXED_BYTES + headerLength;
  const ciphertextLength = size - TAG_BYTES - ciphertextStart;
  if (headerLength > MAX_HEADER_BYTES || ciphertextLength < 0) throw new UrxmError("damaged");
  const json = Buffer.alloc(headerLength);
  const tag = Buffer.alloc(TAG_BYTES);
  if ((await readFully(file, json, FIXED_BYTES)) < headerLength) throw new UrxmError("damaged");
  if ((await readFully(file, tag, size - TAG_BYTES)) < TAG_BYTES) throw new UrxmError("damaged");
  return {
    header: parseHeader(json),
    keyId,
    aad: Buffer.concat([fixed, json]),
    nonce: Buffer.from(fixed.subarray(6, 6 + NONCE_BYTES)),
    ciphertextStart,
    ciphertextLength,
    tag,
  };
}

/** Reads the header and the layout. It does not prove that the file is genuine: only verifyFile and decryptFile do. */
export async function readHeader(path: string): Promise<UrxmLayout> {
  const file = await open(path, "r");
  try {
    return await readLayout(file);
  } finally {
    await file.close();
  }
}

/** Yields the plaintext. It is not to be trusted until the generator ends without an error: the checks come last. */
async function* plaintext(file: FileHandle, layout: UrxmLayout, key: Buffer): AsyncGenerator<Buffer> {
  const decipher: DecipherGCM = createDecipheriv(CIPHER, key, layout.nonce, { authTagLength: TAG_BYTES });
  decipher.setAAD(layout.aad);
  decipher.setAuthTag(layout.tag);
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
  for (let done = 0; done < layout.ciphertextLength; ) {
    const want = buffer.subarray(0, Math.min(CHUNK_BYTES, layout.ciphertextLength - done));
    if ((await readFully(file, want, layout.ciphertextStart + done)) < want.length) throw new UrxmError("damaged");
    const chunk = decipher.update(want);
    hash.update(chunk);
    yield chunk;
    done += want.length;
  }
  try {
    decipher.final(); // Checks the tag. GCM has no bytes left to give here.
  } catch {
    throw new UrxmError("damaged");
  }
  if (hash.digest("hex") !== layout.header.sha256) throw new UrxmError("damaged");
}

/** Checks the whole file, tag and plaintext hash, without writing anything to disk. */
export async function verifyFile(urxmPath: string, options: { key: Buffer }): Promise<UrxmHeader> {
  checkKey(options.key);
  const file = await open(urxmPath, "r");
  try {
    const layout = await readLayout(file);
    for await (const _ of plaintext(file, layout, options.key)); // Only the checks matter.
    return layout.header;
  } finally {
    await file.close();
  }
}

/** Decrypts into a new file at `plainPath`; the file stays only when both checks pass. */
export async function decryptFile(urxmPath: string, plainPath: string, options: { key: Buffer }): Promise<UrxmHeader> {
  checkKey(options.key);
  const file = await open(urxmPath, "r");
  try {
    const layout = await readLayout(file);
    await writeNew(plainPath, plaintext(file, layout, options.key));
    return layout.header;
  } finally {
    await file.close();
  }
}
