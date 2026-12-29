export type SignInRequest = { ok: true; challenge: string; computer: string; redirect: string; state: string } | { ok: false };

const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const statePattern = /^[A-Za-z0-9_-]{1,128}$/;
// Only the PC app on this computer: http, the exact address 127.0.0.1, an explicit port, no user, query or fragment.
const redirectPattern = /^http:\/\/127\.0\.0\.1:(\d{4,5})(\/[^\s?#\\@]*)?$/;
// Control, format (bidi, zero-width), line and paragraph separator characters.
const controlCharacter = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

function safeRedirect(value: string): string | null {
  const match = redirectPattern.exec(value);
  if (!match) return null;
  const port = Number(match[1]);
  if (port < 1024 || port > 65535) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.port !== String(port) || url.username || url.password || url.search || url.hash) return null;
  return url.href;
}

export function parseSignInRequest(search: URLSearchParams): SignInRequest {
  const challenge = search.get("challenge") ?? "";
  const computer = (search.get("computer") ?? "").trim();
  const redirect = search.get("redirect") ?? "";
  const state = search.get("state") ?? "";
  const length = [...computer].length;
  if (!challengePattern.test(challenge) || !statePattern.test(state)) return { ok: false };
  if (length < 1 || length > 100 || controlCharacter.test(computer)) return { ok: false };
  const safe = safeRedirect(redirect);
  if (!safe) return { ok: false };
  return { ok: true, challenge, computer, redirect: safe, state };
}

export function callbackUrl(redirect: string, values: Record<string, string>): string {
  const url = new URL(redirect);
  for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
  return url.toString();
}

export function signInErrorWords(code: string, message: string): string {
  if (code === "throttled") return "Too many tries. Wait a minute, then try again.";
  if (code === "validation_error") return "This sign-in link isn’t valid. Start signing in again from Ultimate Retoucher.";
  return message || "We couldn’t do that. Please try again.";
}

// An invalid request fails the same way every time, so only a new sign-in from the app can help.
export function signInCanRetry(code: string): boolean {
  return code !== "validation_error";
}
