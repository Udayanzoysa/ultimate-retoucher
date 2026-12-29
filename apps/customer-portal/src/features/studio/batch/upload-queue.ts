import { ApiError } from "@founders/api-client";
import { displayError } from "../display-error.ts";

export type UploadState<T> = {
  waiting: number;
  running: number;
  done: { file: T; imageId: string }[];
  failed: { file: T; message: string }[];
};

export type Wait = (ms: number) => Promise<void>;

/** How long to wait before the second and the third try. */
export const backOff = [1_000, 3_000];

/** The server read the photo and does not take it (not a picture, or too large): another try gets the same answer. */
export function isPhotoRefused(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 400 || error.status === 413);
}

/**
 * Uploads the files in order, `atOnce` at a time. An upload that fails is tried again up to `tries` times in all, unless
 * the photo itself is refused, then listed, and the others go on. An abort starts nothing new: what was cut off counts as waiting again.
 */
export async function runUploads<T>(files: T[], upload: (file: T, attempt: number) => Promise<string>, options: {
  atOnce: number;
  tries: number;
  wait: Wait;
  onChange: (state: UploadState<T>) => void;
  signal?: AbortSignal;
}): Promise<UploadState<T>> {
  const { atOnce, tries, wait, onChange, signal } = options;
  const done: UploadState<T>["done"] = [];
  const failed: UploadState<T>["failed"] = [];
  let next = 0;
  let running = 0;
  const state = (): UploadState<T> => ({
    waiting: files.length - running - done.length - failed.length, running, done: [...done], failed: [...failed],
  });
  const aborted = new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));

  async function uploadOne(file: T) {
    for (let attempt = 1; !signal?.aborted; attempt += 1) {
      try {
        const imageId = await upload(file, attempt);
        if (!signal?.aborted) done.push({ file, imageId });
        return;
      } catch (error) {
        if (signal?.aborted) return;
        if (attempt >= tries || isPhotoRefused(error)) {
          failed.push({ file, message: displayError(error, "The photo couldn’t be uploaded.") });
          return;
        }
        await Promise.race([wait(backOff[Math.min(attempt, backOff.length) - 1]), aborted]);
      }
    }
  }

  async function lane() {
    while (next < files.length && !signal?.aborted) {
      const file = files[next];
      next += 1;
      running += 1;
      onChange(state());
      await uploadOne(file);
      running -= 1;
      onChange(state());
    }
  }

  await Promise.all(Array.from({ length: atOnce }, lane));
  return state();
}
