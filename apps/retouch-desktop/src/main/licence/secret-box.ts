/** Encrypts small texts for this OS user. Wraps Electron's `safeStorage`; this file does not import `electron`. */
export type SecretBox = {
  available(): boolean;
  encrypt(text: string): Buffer;
  decrypt(data: Buffer): string;
};

export function secretBoxFrom(safe: {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}): SecretBox {
  return {
    available: () => safe.isEncryptionAvailable(),
    encrypt: (text) => safe.encryptString(text),
    decrypt: (data) => safe.decryptString(data),
  };
}
