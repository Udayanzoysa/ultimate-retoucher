import { ApiError } from "@founders/api-client";
import { modeWords } from "./engine/capabilities.ts";

/** The server's words for a refused request (a field's own first), or `fallback` when it gave none. Processing is named as customers know it. */
export function displayError(error: unknown, fallback: string) {
  if (!(error instanceof ApiError)) return fallback;
  for (const field of Object.values(error.fieldErrors ?? {})) {
    if (typeof field === "string") return modeWords(field);
    if (Array.isArray(field) && typeof field[0] === "string") return modeWords(field[0]);
  }
  return modeWords(error.message);
}
