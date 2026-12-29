import { newIdempotencyKey } from "@founders/api-client";
import { guarded, type KeyStore } from "../key-store.ts";

/** Where the keys are kept: this tab’s storage, or memory when the browser blocks it. */
export const submitStorage = guarded(() => window.sessionStorage);

const entryName = (imageId: string, selection: object, baseJobId?: string) =>
  `studio-submit:${imageId}:${baseJobId ? `${baseJobId}:` : ""}${JSON.stringify(selection)}`;

/**
 * The idempotency key of a photo and selection: the same one until the job is known to be made, so a second click, or
 * the same request after a reload or a lost answer, never makes a second job. A Camera RAW photo's development
 * (`baseJobId`) is part of the request, so a new one gets a new key.
 */
export function submitKey(storage: KeyStore, imageId: string, selection: object, baseJobId?: string): string {
  const name = entryName(imageId, selection, baseJobId);
  const known = storage.getItem(name);
  if (known) return known;
  const key = newIdempotencyKey();
  storage.setItem(name, key);
  return key;
}

export function clearSubmitKey(storage: KeyStore, imageId: string, selection: object, baseJobId?: string): void {
  storage.removeItem(entryName(imageId, selection, baseJobId));
}
