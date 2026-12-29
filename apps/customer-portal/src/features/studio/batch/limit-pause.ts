import { ApiError } from "@founders/api-client";
import type { Wait } from "./upload-queue.ts";

/** How long the server asks to wait: 15 s when it does not say, never more than 90 s. */
function pauseMs(retryAfterSeconds: number | null): number {
  return Math.min(Math.max(retryAfterSeconds ?? 15, 1), 90) * 1_000;
}

/**
 * Requests that respect the server's limit together. An HTTP 429 means "wait", not "failed": every request waits until
 * the same moment, then the refused ones are sent again. Nothing is sent after `signal` aborts.
 */
export function limitPause({ wait, signal, onChange }: { wait: Wait; signal: AbortSignal; onChange: () => void }) {
  let pause: Promise<void> | null = null;
  const aborted = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));

  function start(ms: number): Promise<void> {
    return Promise.race([wait(ms), aborted]).then(() => {
      pause = null;
      onChange();
    });
  }

  return {
    isOn: () => pause !== null,
    async send<R>(request: () => Promise<R>): Promise<R> {
      for (;;) {
        while (pause) await pause;
        signal.throwIfAborted();
        try {
          return await request();
        } catch (error) {
          if (signal.aborted || !(error instanceof ApiError) || error.status !== 429) throw error;
          // Requests refused together share the pause that the first of them started.
          if (!pause) {
            pause = start(pauseMs(error.retryAfterSeconds));
            onChange();
          }
        }
      }
    },
  };
}
