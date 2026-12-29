/** The warnings that stand now, each with its undo. */
const asking = new Set<() => void>();

/** While files are still on their way, leaving the page would lose them, so the browser asks first. Returns the undo. */
export function warnBeforeLeaving(page: EventTarget): () => void {
  const ask = (event: Event) => event.preventDefault();
  const stop = () => {
    page.removeEventListener("beforeunload", ask);
    asking.delete(stop);
  };
  page.addEventListener("beforeunload", ask);
  asking.add(stop);
  return stop;
}

/** For a leaving the customer has already chosen on the page, such as Sign out: the browser doesn’t ask again. */
export function leaveWithoutAsking(): void {
  for (const stop of asking) stop();
}
