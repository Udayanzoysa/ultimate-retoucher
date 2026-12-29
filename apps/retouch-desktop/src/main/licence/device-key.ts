import { createPrivateKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { SecretBox } from "./secret-box.ts";

const FILE = "device-key.bin";

/** The Ed25519 key that binds this PC to a licence. The private key lives encrypted on disk, never leaves this class. */
export class DeviceKey {
  #privateKey: KeyObject;
  #publicKey: string;

  private constructor(privateKey: KeyObject) {
    this.#privateKey = privateKey;
    // Derived from the private key, so a file with a swapped public part cannot exist.
    const x = privateKey.export({ format: "jwk" }).x;
    if (typeof x !== "string") throw new Error("device key has no public part");
    this.#publicKey = x;
  }

  /** The saved key, or null when the file is missing, cannot be decrypted or is not an Ed25519 key. */
  static async load(dir: string, box: SecretBox): Promise<DeviceKey | null> {
    try {
      const pem = box.decrypt(await readFile(join(dir, FILE)));
      const key = createPrivateKey(pem);
      return key.asymmetricKeyType === "ed25519" ? new DeviceKey(key) : null;
    } catch {
      return null;
    }
  }

  /** Makes a new key and saves it encrypted (temp file, then rename). */
  static async create(dir: string, box: SecretBox): Promise<DeviceKey> {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    await mkdir(dir, { recursive: true });
    const target = join(dir, FILE);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      const handle = await open(temp, "w", 0o600);
      try {
        await handle.writeFile(box.encrypt(pem));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      throw error;
    }
    return new DeviceKey(privateKey);
  }

  /** The raw 32-byte public key, base64url without padding (43 characters). */
  publicKey(): string {
    return this.#publicKey;
  }

  /** Base64url of the Ed25519 signature over the UTF-8 bytes of `text`. */
  sign(text: string): string {
    return sign(null, Buffer.from(text, "utf8"), this.#privateKey).toString("base64url");
  }
}
