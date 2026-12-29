import { ApiError } from "@founders/api-client";

/** The server's words for a refused request (a field's own first), or `fallback` when it gave none. */
export function displayError(error: unknown, fallback: string) {
  if (!(error instanceof ApiError)) return fallback;
  for (const field of Object.values(error.fieldErrors ?? {})) {
    if (typeof field === "string") return field;
    if (Array.isArray(field) && typeof field[0] === "string") return field[0];
  }
  return error.message;
}
