import { QueryClient } from "@tanstack/react-query";

/** For the public price list: it changes rarely, so coming back to the page does not ask again. */
export function newPublicClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5 * 60_000, refetchOnWindowFocus: false } } });
}
