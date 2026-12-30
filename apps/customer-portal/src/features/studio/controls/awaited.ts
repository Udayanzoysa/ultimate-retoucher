import type { MutationKey, QueryClient } from "@tanstack/react-query";

/**
 * Whether the answer to a question of this page is still awaited. React hears of the question only in a timer, so for a
 * moment after the press the page is as it was before; the client knows at once, and for as long as the button waits.
 */
export function isAwaited(client: QueryClient, question: MutationKey) {
  return client.isMutating({ mutationKey: question }) > 0;
}
