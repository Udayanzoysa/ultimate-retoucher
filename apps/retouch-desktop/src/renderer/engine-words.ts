import type { AppState } from "../shared/contract.ts";

/** The engine's state in the sessions screen's footer. */
export const ENGINE_WORDS: Record<AppState["engine"], string> = {
  starting: "The image engine is starting…",
  ready: "The image engine is ready.",
  failed: "The image engine couldn’t start.",
  crashed: "The image engine keeps stopping.",
};

/** The banner's words when the engine can't be used: it couldn't start, or it kept stopping. Null when it can. */
export function engineProblem(state: Pick<AppState, "engine" | "engineMessage">): string | null {
  if (state.engine === "failed") return `${ENGINE_WORDS.failed}${state.engineMessage ? ` ${state.engineMessage}` : ""}`;
  if (state.engine === "crashed") return `${ENGINE_WORDS.crashed} Restart Ultimate Retoucher.`;
  return null;
}
