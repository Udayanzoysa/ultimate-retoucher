/** The code box lets a pasted sentence in whole; `cleanCode` then keeps the six digits. */
export const codeInputLimit = 200;

export function cleanCode(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}

const words: Record<string, string> = {
  invalid_code: "That code is not right. Check the email and try again.",
  code_expired: "That code has expired. Send a new code.",
  throttled: "Please wait a minute before you ask for another code.",
  validation_error: "Enter the 6-digit code from the email.",
  not_authenticated: "Your sign-in ended before this was done. Sign in, then try again.", // `signInEndedWords`
};

export function verifyErrorWords(code: string): string {
  return words[code] ?? "We could not do that. Please try again.";
}

export function verifyPath(next: string | null): string {
  return next ? `/verify-email?next=${encodeURIComponent(next)}` : "/verify-email";
}
