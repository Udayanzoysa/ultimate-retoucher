import { onSignInEnded } from "@founders/api-client";
import { QueryClient, type DefaultOptions, type QueryKey } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Session } from "./customer-data";

/** Beside the button or list that got no answer. It stays there until the next try, so it is also true after the new sign-in. */
export const signInEndedWords = "Your sign-in ended before this was done. Sign in, then try again.";

/** `waiting`: nobody is signed in, and the page waits for its customer, who has pressed "Sign in" in the message. */
export interface PageSession extends Session { waiting?: true }

/**
 * Many fetch the password from another program or tab, and the page asks for the session when they come back.
 * "Nobody is signed in" is no news then: it must not take the page away, and with it everything that is not saved.
 */
export function sessionNews(answer: Session, signingIn: boolean, known?: PageSession): PageSession {
  return signingIn && known && !answer.user ? { user: known.user, waiting: true } : answer;
}

/** While the page waits, its parts are not asked again at a return to the tab: they would be refused, and a refusal takes a form away. */
export function pageQueries(defaults: DefaultOptions, signingIn: { current: boolean }): QueryClient {
  const ask = () => !signingIn.current;
  return new QueryClient({ defaultOptions: { ...defaults, queries: { ...defaults.queries, refetchOnWindowFocus: ask, refetchOnReconnect: ask } } });
}

/**
 * Whether an answer said that the customer is not signed in any more, until the session itself names somebody again.
 * It never asks for the session: the page would go away, and with it everything that is not saved.
 */
export function useSignInEnded(answeredAt: number, waiting?: boolean): boolean {
  const [ended, setEnded] = useState(false);
  useEffect(() => onSignInEnded({ words: signInEndedWords, tell: () => setEnded(true) }), []);
  useEffect(() => { if (!waiting) setEnded(false); }, [answeredAt, waiting]);
  return ended;
}

/**
 * Signed in again over the page. An answer to what was asked before would take the page away or bring the message back, so all
 * that is given up first. It is waited for: an answer that has just arrived is written a step later. Then the pages ask again.
 */
export async function takeOver(frame: QueryClient, pages: QueryClient, sessionKey: QueryKey, session: Session) {
  const asked = pages.getQueryCache().findAll({ predicate: ({ state }) => state.fetchStatus !== "idle" });
  await Promise.all([frame.cancelQueries(), pages.cancelQueries()]);
  frame.setQueryData(sessionKey, session);
  await pages.refetchQueries({ predicate: (query) => asked.includes(query) });
}

/** Signed in again, here or in another tab: asks for what is old, as every return to the tab does. The press on "Sign in" held it back. */
export function askStaleAgain(pages: QueryClient) {
  return pages.refetchQueries({ type: "active", stale: true }, { cancelRefetch: false });
}

/** Signed in again, the pages ask for what they could not read. What failed while sending stays the customer's to repeat. */
export function askFailedAgain(pages: QueryClient) {
  return pages.refetchQueries({ predicate: ({ state }) => state.status === "error" });
}
