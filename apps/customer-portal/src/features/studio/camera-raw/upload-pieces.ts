import { ApiError } from "@founders/api-client";
import type { completeUpload, sendChunk, startUpload, StudioImage } from "../api.ts";

/** The three server calls an upload in pieces makes; the Studio passes the real ones, tests pass fakes. */
export type PieceTransport = { start: typeof startUpload; send: typeof sendChunk; complete: typeof completeUpload };

/** How many times in a row the server may say "out of step" before the upload gives up. */
const MAX_RESYNCS = 3;

/** The server's `received` out of a 409 `upload_out_of_step`, or null for any other error. */
function outOfStepAt(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== "upload_out_of_step") return null;
  const received = error.fieldErrors?.received;
  return typeof received === "number" && Number.isInteger(received) && received >= 0 ? received : null;
}

/**
 * Uploads a file in the pieces the server asks for, in order, starting from what the server holds already. After each
 * piece it reports `(sent, total)`. A 409 `upload_out_of_step` carries the server's `received`: the upload goes on from
 * there, and gives up on the fourth such answer in a row. An abort rejects with the abort reason and sends nothing more.
 */
export async function uploadInPieces(
  file: Blob & { name: string },
  transport: PieceTransport,
  onProgress: (sent: number, total: number) => void,
  signal?: AbortSignal,
): Promise<StudioImage> {
  signal?.throwIfAborted();
  const started = await transport.start(file.name, file.size);
  const total = file.size;
  let offset = started.received;
  let resyncs = 0;
  while (offset < total) {
    signal?.throwIfAborted();
    const piece = file.slice(offset, Math.min(offset + started.chunkSize, total));
    let received: number;
    try {
      received = (await transport.send(started.id, offset, piece, signal)).received;
      // An answer that does not move forward is as out of step as a 409.
      if (received <= offset) received = -1;
    } catch (error) {
      const at = outOfStepAt(error);
      if (at === null) throw error;
      received = -1;
      offset = Math.min(at, total);
    }
    if (received < 0) {
      resyncs += 1;
      if (resyncs > MAX_RESYNCS) {
        throw new ApiError(409, "upload_out_of_step", "The upload got out of step. Please try again.");
      }
      continue;
    }
    resyncs = 0;
    offset = Math.min(received, total);
    onProgress(offset, total);
  }
  signal?.throwIfAborted();
  return transport.complete(started.id, signal);
}
