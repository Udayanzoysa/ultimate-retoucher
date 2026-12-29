/**
 * A change that waits for a quiet moment: `soon` (re)starts the wait, `now` sends at once and drops what waited,
 * `flush` sends what waits without waiting more (when the controls go away), `cancel` drops it.
 */
export function pendingChange<T>(waitMs: number, send: (value: T) => void) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting: { value: T } | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    waiting = null;
  };
  return {
    soon(value: T) {
      stop();
      waiting = { value };
      timer = setTimeout(() => {
        const sent = waiting;
        stop();
        if (sent) send(sent.value);
      }, waitMs);
    },
    now(value: T) {
      stop();
      send(value);
    },
    flush() {
      const sent = waiting;
      stop();
      if (sent) send(sent.value);
    },
    cancel: stop,
    isWaiting: () => waiting !== null,
  };
}
