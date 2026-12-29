import { ApiError } from "@founders/api-client";

/** The staff session is over (12 hours up, two-step reset, suspended). */
export const isSignedOut = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 403 && (error.code === "not_authenticated" || error.code === "two_step_required");

/** Signed in, but this role may not use the call. */
export const isNoAccess = (error: unknown): boolean =>
  error instanceof ApiError && error.status === 403 && error.code === "permission_denied";

/** The item is gone (404): trying again can never help. */
export const isNotFound = (error: unknown): boolean =>
  error instanceof ApiError && (error.status === 404 || error.code === "not_found");

export function fieldError(error: unknown, field: string): string | null {
  if (!(error instanceof ApiError)) return null;
  const value = error.fieldErrors?.[field];
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" && first ? first : null;
}

export function errorWords(error: unknown, words: Record<string, string> = {}): string {
  if (!(error instanceof ApiError)) return "Something went wrong. Try again.";
  if (words[error.code]) return words[error.code];
  if (error.code === "validation_error") {
    for (const field of Object.keys(error.fieldErrors ?? {})) {
      const message = fieldError(error, field);
      if (message) return message;
    }
  }
  if (error.code === "network_error") return "Can’t reach the server. Check your connection and try again.";
  if (isNotFound(error)) return "This item no longer exists.";
  if (error.code === "throttled") return "Too many tries. Wait a minute and try again.";
  return error.message || "Something went wrong. Try again.";
}

/** Calls `expire` when the error means the staff session is over; returns whether it did. */
export function endIfSignedOut(error: unknown, expire: (() => void) | undefined): boolean {
  if (!expire || !isSignedOut(error)) return false;
  expire();
  return true;
}
