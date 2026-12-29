import type { EngineId } from "../shared/catalogue.ts";
import type { Result, RetouchBridge } from "../shared/contract.ts";

/**
 * Starts the export with the engine and the price the Export box shows. Null when it is queued, else why it is not: then what the
 * account may use is read again too, because the refusal may mean that it changed.
 *
 * `flush` sends a Camera RAW change that is still waiting or typed, and waits for the ones on their way and for a neutral
 * point that is being read, so an export started right after a slider moved uses that change. When one is refused nothing is
 * queued: the files would lack it.
 */
export async function exportWith(
  start: (...args: Parameters<RetouchBridge["exportPhotos"]>) => Promise<Result<void>>,
  box: { photoIds: string[]; templateId: string; engine: EngineId; unitCredits: number | null },
  refresh: () => void,
  flush: () => Promise<Result<void>>,
): Promise<string | null> {
  const flushed = await flush();
  if (!flushed.ok) return flushed.message;
  const result = await start(box.photoIds, box.templateId, box.engine, box.unitCredits);
  if (result.ok) return null;
  refresh();
  return result.message;
}
